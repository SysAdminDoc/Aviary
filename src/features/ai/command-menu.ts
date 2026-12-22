import type { FeatureContext, FeatureModule } from "../registry.ts";
import { runAiPrompt, type AiProviderResponse } from "../integrations/ai-provider.ts";
import { aiEndpoint, buildAiDisclosure } from "../integrations/usage.ts";
import { isLocalOnly } from "../integrations/network-policy.ts";
import { removeFeatureToast, showFeatureToast } from "../core/feature-toast.ts";
import { ft } from "../core/feature-i18n.ts";
import { localeDirection } from "../../platform/i18n-runtime.ts";
import { formatSize } from "../../platform/size.ts";
import { postActionBar } from "../../platform/x-dom-adapter.ts";

const STYLE_ID = "av-ai-command-menu";
const TRIGGER_ATTR = "data-av-ai-trigger";
const PROCESSED_ATTR = "data-av-ai-processed";

export type AiCommandId = "translate" | "summarize" | "explain" | "factcheck";

export interface AiCommand {
  id: AiCommandId;
  label: string;
  hint: string;
  promptTemplate: (text: string) => string;
}

export const AI_COMMANDS: AiCommand[] = [
  {
    id: "translate",
    label: "Translate",
    hint: "Puts the post into your language.",
    promptTemplate: (text) => `Translate the following X post. Keep the tone, hashtags, and @mentions intact.\n\n${text}`
  },
  {
    id: "summarize",
    label: "Summarize",
    hint: "Sums up a thread or long post in 3 bullet points.",
    promptTemplate: (text) =>
      `Summarize the following X post (or thread) in 3 short bullet points. Avoid speculation.\n\n${text}`
  },
  {
    id: "explain",
    label: "Explain",
    hint: "Explains the context, jargon and references in a post.",
    promptTemplate: (text) =>
      `Explain the context behind this X post: define jargon, expand acronyms, and note references that might be unfamiliar.\n\n${text}`
  },
  {
    id: "factcheck",
    label: "Fact-check prompt",
    hint: "Writes a prompt for checking what the post claims.",
    promptTemplate: (text) =>
      `Treat this X post as a claim. List the verifiable assertions, the kind of source that would confirm each one, and any obvious counterpoints. Do not invent sources.\n\n${text}`
  }
];

export const aiCommandMenuFeature: FeatureModule = {
  id: "ai.commandMenu",
  title: "AI command menu (local prompt builder)",
  category: "core",

  init(ctx) {
    if (!ctx.settings.ai.commandMenu) {
      return;
    }
    ensureStyle();
    decorate(ctx, document);
    ctx.diagnostics.info("AI command menu ready");
  },

  apply(ctx, root, addedNodes) {
    if (!ctx.settings.ai.commandMenu) {
      clearDecorations();
      return;
    }
    ensureStyle();
    if (!addedNodes || addedNodes.length === 0) {
      decorate(ctx, root);
      return;
    }
    for (const node of addedNodes) {
      decorate(ctx, node);
    }
  },

  destroy(ctx) {
    // The menu lives on <body>, outside anything the selectors below sweep: without this it
    // survived teardown as an unstyled list with a live capture-phase click listener.
    clearDecorations();
    ctx.diagnostics.info("AI command menu destroyed");
  },

  getStatus() {
    return { ok: true, message: `${AI_COMMANDS.length} local AI prompts` };
  }
};

function clearDecorations(): void {
  aiRequestInFlight = false;
  closeAiReview?.(false);
  closeAiReview = undefined;
  closeOpenMenu();
  removeFeatureToast();
  document.getElementById(STYLE_ID)?.remove();
  for (const article of Array.from(document.querySelectorAll(`[${PROCESSED_ATTR}]`))) {
    article.removeAttribute(PROCESSED_ATTR);
  }
  for (const trigger of Array.from(document.querySelectorAll(`[${TRIGGER_ATTR}]`))) {
    trigger.remove();
  }
}

function decorate(ctx: FeatureContext, root: ParentNode | Element): void {
  // Off by default: a button on every post is a visible change to X, and nothing Aviary adds to
  // the timeline appears until it is asked for.
  if (!ctx.settings.ai.commandMenu) {
    return;
  }
  const articles =
    root instanceof Element && root.matches('article[data-testid="tweet"]')
      ? [root]
      : Array.from(root.querySelectorAll<Element>('article[data-testid="tweet"]'));

  for (const article of articles) {
    if (article.getAttribute(PROCESSED_ATTR) === "1") {
      continue;
    }
    const toolbar =
      postActionBar(article) ??
      article.querySelector<HTMLElement>('[role="group"][aria-label]:not([data-press-control])');
    if (!toolbar) {
      article.setAttribute(PROCESSED_ATTR, "1");
      continue;
    }
    if (toolbar.querySelector(`[${TRIGGER_ATTR}]`)) {
      article.setAttribute(PROCESSED_ATTR, "1");
      continue;
    }
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "av-ai-trigger";
    trigger.setAttribute(TRIGGER_ATTR, "1");
    const triggerId = `av-ai-trigger-${++menuSequence}`;
    const menuId = `av-ai-menu-${menuSequence}`;
    trigger.id = triggerId;
    trigger.setAttribute("aria-haspopup", "menu");
    trigger.setAttribute("aria-expanded", "false");
    trigger.setAttribute("aria-controls", menuId);
    trigger.setAttribute("aria-label", ft(ctx, "Open Aviary AI command menu"));
    trigger.textContent = "AI";
    trigger.addEventListener("click", (event) => {
      event.stopPropagation();
      event.preventDefault();
      openMenu(article, trigger, ctx);
    });
    toolbar.append(trigger);
    article.setAttribute(PROCESSED_ATTR, "1");
  }
}

/** The menu is appended to <body>, so destroy() has to be able to reach it. */
let openMenuNode: HTMLElement | undefined;
let openMenuKeydown: ((event: KeyboardEvent) => void) | undefined;
let openMenuTrigger: HTMLElement | undefined;
let closeAiReview: ((approved: boolean) => void) | undefined;
let aiRequestInFlight = false;
let menuSequence = 0;

function closeOpenMenu(restoreFocus = true): void {
  const menu = openMenuNode;
  if (openMenuKeydown && menu) {
    menu.removeEventListener("keydown", openMenuKeydown);
    openMenuKeydown = undefined;
  }
  const trigger = openMenuTrigger;
  trigger?.setAttribute("aria-expanded", "false");
  openMenuTrigger = undefined;
  if (menu) {
    try {
      (menu as HTMLElement & { hidePopover?: () => void }).hidePopover?.();
    } catch {
      // Keep teardown best-effort for embedded hosts without a complete Popover implementation.
    }
    menu.remove();
  }
  openMenuNode = undefined;
  for (const stray of Array.from(document.querySelectorAll(".av-ai-menu"))) {
    stray.remove();
  }
  if (restoreFocus && trigger?.isConnected) {
    trigger.focus({ preventScroll: true });
  }
}

function openMenu(article: Element, trigger: HTMLElement, ctx: FeatureContext): void {
  closeOpenMenu();
  const menu = document.createElement("div");
  menu.className = "av-ai-menu";
  menu.setAttribute("data-av-ui", "1");
  const menuLocale = ctx.settings?.i18n?.locale;
  menu.dir =
    menuLocale && menuLocale !== "auto"
      ? localeDirection(menuLocale)
      : document.documentElement.dir === "rtl"
        ? "rtl"
        : "ltr";
  menu.setAttribute("popover", "auto");
  menu.setAttribute("role", "menu");
  menu.id = trigger.getAttribute("aria-controls") ?? `av-ai-menu-${++menuSequence}`;
  menu.setAttribute("aria-labelledby", trigger.id);
  trigger.setAttribute("aria-expanded", "true");
  openMenuTrigger = trigger;
  const text = (article.querySelector('[data-testid="tweetText"]')?.textContent ?? article.textContent ?? "").trim();
  const aiEnabled = ctx.settings.integrations.ai.enabled && ctx.settings.integrations.ai.apiKey.length > 0;
  // The same four commands either ask a provider or only copy a prompt, so say which before a click.
  const note = document.createElement("p");
  note.className = "av-ai-menu-note";
  note.id = `${menu.id}-note`;
  note.textContent = aiEnabled
    ? ft(ctx, "Sends the post to {host} after you confirm.")
        .replace("{host}", () => endpointHost(aiEndpoint(ctx.settings.integrations.ai)))
    : ft(ctx, "Copies a prompt to paste into your AI assistant.");
  menu.setAttribute("aria-describedby", note.id);
  menu.append(note);
  for (const command of AI_COMMANDS) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "av-ai-option";
    item.setAttribute("role", "menuitem");
    item.tabIndex = -1;
    const description = document.createElement("span");
    description.id = `${menu.id}-description-${command.id}`;
    description.className = "av-ai-option-description";
    description.textContent = ft(ctx, command.hint);
    description.setAttribute("data-av-ai-description", "1");
    item.setAttribute("aria-describedby", description.id);
    item.append(description);
    setOptionLabel(item, ft(ctx, command.label));
    item.addEventListener("click", async (event) => {
      event.stopPropagation();
      event.preventDefault();
      const prompt = command.promptTemplate(text);
      if (aiEnabled) {
        if (aiRequestInFlight) {
          showFeatureToast(ft(ctx, "An AI request is already running. Wait for it to finish."), { ctx });
          closeOpenMenu();
          return;
        }
        if (ctx.integrationUsage) {
          const disclosure = buildAiDisclosure(
            ctx.settings.integrations.ai,
            { prompt },
            ctx.integrationUsage.snapshot(),
            !isLocalOnly()
          );
          const approved = await showAiRequestReview(ctx, disclosure);
          if (!approved) {
            closeOpenMenu();
            return;
          }
        }
        aiRequestInFlight = true;
        const triggerButton = trigger instanceof HTMLButtonElement ? trigger : null;
        if (triggerButton) {
          triggerButton.disabled = true;
          triggerButton.setAttribute("aria-busy", "true");
        }
        item.disabled = true;
        setOptionLabel(item, `${ft(ctx, command.label)} · ${ft(ctx, "running…")}`);
        showFeatureToast(
          ft(ctx, "Running {command}…").replace("{command}", () => ft(ctx, command.label)),
          { ctx }
        );
        try {
          const result = await runAiPrompt(
            ctx.settings.integrations.ai,
            { prompt },
            ctx.integrationUsage ? { usage: ctx.integrationUsage } : {}
          );
          if (result.ok && result.text) {
            try {
              await copyToClipboard(result.text);
              ctx.diagnostics.info("AI result copied", {
                command: command.id,
                length: result.text.length
              });
              void ctx.auditLog.record("diagnostics.copy", {
                kind: "ai-response",
                command: command.id,
                provider: ctx.settings.integrations.ai.provider
              });
              showFeatureToast(`${ft(ctx, command.label)}: ${ft(ctx, "result copied to the clipboard.")}`, { ctx });
            } catch {
              ctx.diagnostics.warn("AI result clipboard failed");
              showFeatureToast(ft(ctx, "The result couldn't be copied. Your browser blocked clipboard access."), {
                tone: "error",
                ctx
              });
            }
          } else {
            ctx.diagnostics.warn("AI provider call failed");
            showFeatureToast(`${ft(ctx, command.label)}: ${aiFailure(ctx, result)}`, { tone: "error", ctx });
          }
        } catch (error) {
          const message = String((error as Error)?.message ?? error);
          ctx.diagnostics.warn("AI provider call failed");
          showFeatureToast(`${ft(ctx, command.label)}: ${message}`, { tone: "error", ctx });
        } finally {
          aiRequestInFlight = false;
          if (triggerButton) {
            triggerButton.disabled = false;
            triggerButton.removeAttribute("aria-busy");
          }
          item.disabled = false;
          setOptionLabel(item, ft(ctx, command.label));
          closeOpenMenu();
        }
      } else {
        try {
          await copyToClipboard(prompt);
          ctx.diagnostics.info("AI prompt copied", { command: command.id, length: prompt.length });
          void ctx.auditLog.record("diagnostics.copy", { kind: "ai", command: command.id });
          showFeatureToast(ft(ctx, "Prompt copied to the clipboard. Paste it into your assistant."), { ctx });
        } catch {
          ctx.diagnostics.warn("AI prompt clipboard failed");
          showFeatureToast(ft(ctx, "The prompt couldn't be copied. Your browser blocked clipboard access."), {
            tone: "error",
            ctx
          });
        }
      }
      closeOpenMenu();
    });
    menu.append(item);
  }
  document.body.append(menu);
  openMenuNode = menu;
  const menuItems = (): HTMLButtonElement[] =>
    Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
  const focusMenuItem = (index: number): void => {
    const items = menuItems();
    if (items.length === 0) return;
    const next = (index + items.length) % items.length;
    items[next]?.focus({ preventScroll: true });
  };
  const keydown = (event: KeyboardEvent): void => {
    const items = menuItems();
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      closeOpenMenu();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      event.preventDefault();
      focusMenuItem(current + 1);
      return;
    }
    if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      event.preventDefault();
      focusMenuItem(current - 1);
      return;
    }
    if (event.key === "Home") {
      event.preventDefault();
      focusMenuItem(0);
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      focusMenuItem(items.length - 1);
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      items[current]?.click();
    }
  };
  openMenuKeydown = keydown;
  menu.addEventListener("keydown", keydown);
  menu.addEventListener("toggle", (event) => {
    const closed = (event as Event & { newState?: string }).newState === "closed";
    if (closed && openMenuNode === menu) {
      // Escape and light-dismiss are handled by the UA. Mirror the state back to the trigger and
      // remove the detached menu so a later post mutation cannot leave stale commands behind.
      closeOpenMenu();
    }
  });
  try {
    (menu as HTMLElement & { showPopover?: () => void }).showPopover?.();
  } catch {
    // Both manifest floors ship the Popover API, and an engine without it drops the
    // `:not(:popover-open)` rule at parse time, so the authored display applies. A host with the
    // selector but no methods would otherwise get an invisible menu; the class restores it.
    menu.classList.add("av-popover-unavailable");
  }
  // Measured after showing, not merely after insertion: a closed popover is display:none, so a
  // height read before showPopover is zero and the flip-above decision never fires.
  positionMenu(menu, trigger);
  focusMenuItem(0);
}

function showAiRequestReview(
  ctx: FeatureContext,
  disclosure: ReturnType<typeof buildAiDisclosure>
): Promise<boolean> {
  const dialog = document.createElement("section");
  dialog.className = "av-ai-review";
  dialog.setAttribute("data-av-ui", "1");
  const dialogLocale = ctx.settings?.i18n?.locale;
  dialog.dir =
    dialogLocale && dialogLocale !== "auto"
      ? localeDirection(dialogLocale)
      : document.documentElement.dir === "rtl"
        ? "rtl"
        : "ltr";
  dialog.setAttribute("popover", "auto");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");

  const title = document.createElement("h2");
  title.id = `av-ai-review-title-${++menuSequence}`;
  title.textContent = ft(ctx, "Send this to {host}?").replace("{host}", () => endpointHost(disclosure.endpoint));
  const intro = document.createElement("p");
  intro.id = `av-ai-review-intro-${menuSequence}`;
  intro.textContent = ft(ctx, "Nothing is sent until you choose Send request.");
  dialog.setAttribute("aria-labelledby", title.id);
  dialog.setAttribute("aria-describedby", intro.id);
  const details = document.createElement("dl");
  const addDetail = (label: string, value: string): void => {
    const name = document.createElement("dt");
    name.textContent = label;
    const content = document.createElement("dd");
    content.textContent = value;
    details.append(name, content);
  };
  const locale = ctx.settings.i18n.locale;
  const count = new Intl.NumberFormat(locale);
  addDetail(ft(ctx, "Goes to"), disclosure.endpoint);
  addDetail(
    ft(ctx, "What's sent"),
    // There is a system instruction only when a caller adds one. The menu itself never does.
    disclosure.fields.includes("system instruction")
      ? ft(ctx, "The post's text, the instructions and your model's name")
      : ft(ctx, "The post's text in a prompt, and your model's name")
  );
  addDetail(
    ft(ctx, "Size"),
    ft(ctx, "{characters} characters, about {tokens} tokens ({size})")
      .replace("{characters}", () => count.format(disclosure.characterCount))
      .replace("{tokens}", () => count.format(disclosure.estimatedTokens))
      .replace("{size}", () => formatSize(disclosure.requestBytes, locale))
  );
  addDetail(
    ft(ctx, "Used today"),
    ft(ctx, "{used} of your {limit} limit")
      .replace("{used}", () => formatSize(disclosure.dailyUsedBytes, locale))
      .replace("{limit}", () => formatSize(disclosure.dailyLimitBytes, locale))
  );
  addDetail(
    ft(ctx, "What's kept"),
    ft(ctx, "Aviary only counts usage. What the provider keeps is up to its policy.")
  );

  // Send is off when one of these applies, so the reason sits right above it.
  const blocked = !disclosure.networkAllowed
    ? ft(ctx, "Local-only mode is on, so this can't be sent. You can turn it off in Privacy & diagnostics.")
    : disclosure.budgetAllowed
      ? ""
      : disclosure.dailyUsedBytes + disclosure.requestBytes > disclosure.dailyLimitBytes
        ? ft(ctx, "This would go over your daily limit. You can raise it in Connections.")
        : ft(ctx, "This is over your limit for one request. You can raise it in Connections.");
  const notice = document.createElement("p");
  notice.className = "av-ai-review-notice";
  notice.id = `av-ai-review-notice-${menuSequence}`;
  notice.textContent = blocked;
  notice.hidden = !blocked;
  if (blocked) dialog.setAttribute("aria-describedby", `${intro.id} ${notice.id}`);

  const actions = document.createElement("div");
  actions.className = "av-ai-review-actions";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "av-ai-review-button av-ai-review-cancel";
  cancel.textContent = ft(ctx, "Cancel");
  const send = document.createElement("button");
  send.type = "button";
  send.className = "av-ai-review-button av-ai-review-send";
  send.textContent = ft(ctx, "Send request");
  send.disabled = !disclosure.networkAllowed || !disclosure.budgetAllowed;
  actions.append(cancel, send);
  dialog.append(title, intro, details, notice, actions);
  const restoreTarget = openMenuTrigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
  closeOpenMenu();
  document.body.append(dialog);

  const inerted: Element[] = [];
  for (const sibling of Array.from(document.body?.children ?? [])) {
    if (sibling === dialog || sibling.hasAttribute("inert")) continue;
    sibling.setAttribute("inert", "");
    inerted.push(sibling);
  }
  const onFocusIn = (event: FocusEvent): void => {
    const target = event.target;
    if (target instanceof Node && dialog.contains(target)) return;
    event.stopPropagation();
    (send.disabled ? cancel : send).focus({ preventScroll: true });
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "Tab") return;
    const focusable = [cancel, send].filter((button) => !button.disabled);
    if (focusable.length === 0) return;
    const active = document.activeElement;
    const index = focusable.indexOf(active as HTMLButtonElement);
    event.preventDefault();
    if (event.shiftKey) {
      const next = index <= 0 ? focusable[focusable.length - 1] : focusable[index - 1];
      next?.focus({ preventScroll: true });
    } else {
      const next = index < 0 || index >= focusable.length - 1 ? focusable[0] : focusable[index + 1];
      next?.focus({ preventScroll: true });
    }
  };
  document.addEventListener("focusin", onFocusIn, true);
  dialog.addEventListener("keydown", onKeyDown);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (approved: boolean): void => {
      if (settled) return;
      settled = true;
      closeAiReview = undefined;
      document.removeEventListener("focusin", onFocusIn, true);
      dialog.removeEventListener("keydown", onKeyDown);
      dialog.removeEventListener("toggle", onToggle);
      for (const sibling of inerted) sibling.removeAttribute("inert");
      try {
        (dialog as HTMLElement & { hidePopover?: () => void }).hidePopover?.();
      } catch {
        // Keep teardown best-effort for embedded hosts without a complete Popover implementation.
      }
      dialog.remove();
      if (restoreTarget?.isConnected) restoreTarget.focus({ preventScroll: true });
      resolve(approved);
    };
    const onToggle = (event: Event): void => {
      if ((event as Event & { newState?: string }).newState === "closed") {
        finish(false);
      }
    };
    cancel.addEventListener("click", () => finish(false));
    send.addEventListener("click", () => finish(true));
    dialog.addEventListener("toggle", onToggle);
    closeAiReview = finish;
    try {
      (dialog as HTMLElement & { showPopover?: () => void }).showPopover?.();
    } catch {
      // Nothing hides this one when it is closed -- there is no `:not(:popover-open)` rule for the
      // review dialog -- so a host without the methods shows it and it stays usable. The catch is
      // only here so a throw cannot leave the caller half-built.
    }
    (send.disabled ? cancel : send).focus({ preventScroll: true });
  });
}

function positionMenu(menu: HTMLElement, trigger: HTMLElement): void {
  const rect = trigger.getBoundingClientRect();
  menu.style.position = "fixed";
  menu.style.maxWidth = "300px";

  const viewportWidth = globalThis.innerWidth || 0;
  const menuWidth = menu.getBoundingClientRect().width || 300;
  const isRtl = menu.dir === "rtl" || document.documentElement.dir === "rtl";
  const rawLeft = isRtl ? rect.right - menuWidth : rect.left;
  const maxLeft = viewportWidth > 0 ? Math.max(12, viewportWidth - menuWidth - 12) : rawLeft;
  menu.style.left = `${Math.max(12, Math.min(rawLeft, maxLeft))}px`;

  // Flip above the trigger when the menu would run past the fold. Clamping the top alone left
  // the lower half of the list unreachable on a post near the bottom of the viewport.
  const viewportHeight = globalThis.innerHeight || 0;
  const height = menu.getBoundingClientRect().height;
  const below = rect.bottom + 6;
  menu.style.top = viewportHeight > 0 && below + height > viewportHeight - 12
    ? `${Math.max(12, rect.top - height - 6)}px`
    : `${Math.max(12, below)}px`;
}

function setOptionLabel(item: HTMLButtonElement, text: string): void {
  let label = item.querySelector<HTMLElement>(".av-ai-option-label");
  if (!label) {
    label = document.createElement("span");
    label.className = "av-ai-option-label";
    item.prepend(label);
  }
  label.textContent = text;
}

/** The host a request goes to. It names the real destination even when the endpoint is custom. */
function endpointHost(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return endpoint;
  }
}

/** What went wrong and what to do about it. Only a refused key or model points at the key. */
function aiFailure(ctx: FeatureContext, result: AiProviderResponse): string {
  if (result.blocked === "budget") {
    return ft(ctx, "this would go over your AI limit. You can raise it in Connections.");
  }
  if (!result.error) return ft(ctx, "the provider sent back an empty answer. Try again.");
  return `${result.error.replace(/[.\s]+$/, "")}. ${ft(ctx, "Check the key and model in Connections.")}`;
}

async function copyToClipboard(text: string): Promise<void> {
  const clipboard = globalThis.navigator?.clipboard;
  if (clipboard?.writeText) {
    await clipboard.writeText(text);
    return;
  }
  throw new Error("Clipboard API unavailable");
}

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID)) {
    return;
  }
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = AI_CSS;
  (document.head ?? document.documentElement).append(style);
}

const AI_CSS = `
.av-ai-trigger {
  margin-inline-start: auto;
  min-height: 30px;
  padding: 4px 9px;
  border: 1px solid color-mix(in srgb, var(--av-muted, rgb(132, 139, 145)) 60%, transparent);
  border-radius: 6px;
  background: transparent;
  color: var(--av-muted, rgb(132, 139, 145));
  font-weight: 700;
  font-size: 12px;
  line-height: 1.2;
  font-family: inherit;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  cursor: pointer;
  opacity: 0.75;
  transition: opacity 150ms ease, color 150ms ease, border-color 150ms ease, background-color 150ms ease;
}

article[data-testid="tweet"]:hover .av-ai-trigger,
article[data-testid="tweet"]:focus-within .av-ai-trigger,
.av-ai-trigger:hover:not(:disabled),
.av-ai-trigger:focus-visible,
.av-ai-trigger[aria-expanded="true"],
.av-ai-trigger[aria-busy="true"] {
  opacity: 1;
  color: var(--av-text, rgb(239, 243, 244));
  border-color: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 64%, transparent);
}

.av-ai-trigger[aria-expanded="true"] {
  background: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 12%, transparent);
}

.av-ai-trigger:active:not(:disabled) {
  background: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 20%, transparent);
}

.av-ai-trigger:disabled {
  cursor: not-allowed;
  opacity: 0.55;
}

.av-ai-trigger[aria-busy="true"] {
  cursor: progress;
}

.av-ai-trigger:focus-visible {
  outline: 2px solid var(--av-accent, rgb(77, 211, 208));
  outline-offset: 2px;
}

@media (hover: none), (pointer: coarse) {
  .av-ai-trigger {
    opacity: 1;
    min-width: 44px;
    min-height: 44px;
    color: var(--av-text, rgb(239, 243, 244));
  }
  .av-ai-option,
  .av-ai-review-button {
    min-height: 44px;
  }
}

.av-ai-menu {
  margin: 0;
  display: grid;
  gap: 4px;
  padding: 8px;
  border: 1px solid var(--av-border, rgb(47, 51, 54));
  border-radius: 10px;
  background: var(--av-surface, rgb(15, 20, 25));
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.4);
}

html[data-av-page-tone="light"] .av-ai-menu {
  box-shadow: 0 12px 28px rgba(15, 20, 25, 0.16);
}

/* Author display: grid outranks the UA's [popover]:not(:popover-open) { display: none }, so a
   menu that never reached showPopover would paint anyway. */
.av-ai-menu:not(:popover-open) {
  display: none;
}

/* See the panel's copy of this: the class is repeated so the rule outweighs the one above rather
   than tying with it and being settled by source order. */
.av-ai-menu.av-popover-unavailable.av-popover-unavailable {
  display: grid;
  z-index: 2147483001;
}

.av-ai-option {
  padding: 7px 10px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--av-text, rgb(239, 243, 244));
  font-weight: 600;
  font-size: 14px;
  line-height: 1.3;
  font-family: inherit;
  text-align: start;
  cursor: pointer;
  transition: border-color 150ms ease, background-color 150ms ease;
}

.av-ai-option-label {
  display: block;
}

.av-ai-option-description {
  display: block;
  margin-top: 2px;
  color: var(--av-muted, rgb(132, 139, 145));
  font-weight: 400;
  font-size: 12px;
  line-height: 1.35;
}

.av-ai-menu-note {
  margin: 0;
  padding: 4px 10px 8px;
  border-bottom: 1px solid var(--av-border, rgb(47, 51, 54));
  color: var(--av-muted, rgb(132, 139, 145));
  font-size: 12px;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.av-ai-option:hover:not(:disabled),
.av-ai-option:focus-visible {
  border-color: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 60%, transparent);
  background: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 12%, transparent);
}

.av-ai-option:active:not(:disabled) {
  background: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 20%, transparent);
}

.av-ai-option:disabled {
  opacity: 0.55;
  cursor: progress;
}

.av-ai-option:focus-visible,
.av-ai-review-button:focus-visible {
  outline: 2px solid var(--av-accent, rgb(77, 211, 208));
  outline-offset: 2px;
}

.av-ai-review {
  position: fixed;
  inset: 0;
  margin: auto;
  width: min(480px, calc(100vw - 32px));
  max-height: min(720px, calc(100vh - 32px));
  overflow: auto;
  padding: 20px;
  border: 1px solid var(--av-border, rgb(47, 51, 54));
  border-radius: 10px;
  background: var(--av-surface, rgb(15, 20, 25));
  color: var(--av-text, rgb(239, 243, 244));
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.45);
}

html[data-av-page-tone="light"] .av-ai-review {
  box-shadow: 0 16px 40px rgba(15, 20, 25, 0.2);
}

.av-ai-review::backdrop {
  background: rgba(0, 0, 0, 0.58);
}

html[data-av-page-tone="light"] .av-ai-review::backdrop {
  background: rgba(15, 20, 25, 0.36);
}

.av-ai-review h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
  line-height: 1.3;
  overflow-wrap: anywhere;
}

.av-ai-review p {
  margin: 6px 0 16px;
  color: var(--av-muted, rgb(132, 139, 145));
  font-size: 14px;
  line-height: 1.4;
}

.av-ai-review .av-ai-review-notice {
  margin: 16px 0 0;
  padding-inline-start: 10px;
  border-inline-start: 3px solid var(--av-danger, rgb(255, 130, 140));
  color: var(--av-text, rgb(239, 243, 244));
}

.av-ai-review .av-ai-review-notice[hidden] {
  display: none;
}

.av-ai-review dl {
  display: grid;
  grid-template-columns: minmax(96px, auto) minmax(0, 1fr);
  gap: 8px 16px;
  margin: 0;
  font-size: 13px;
  line-height: 1.4;
}

.av-ai-review dt {
  color: var(--av-muted, rgb(132, 139, 145));
}

.av-ai-review dd {
  margin: 0;
  overflow-wrap: anywhere;
}

.av-ai-review-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 18px;
}

.av-ai-review-button {
  min-height: 40px;
  padding: 8px 14px;
  border: 1px solid var(--av-border, rgb(47, 51, 54));
  border-radius: 8px;
  background: transparent;
  color: var(--av-text, rgb(239, 243, 244));
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.3;
  cursor: pointer;
  transition: border-color 150ms ease, background-color 150ms ease;
}

.av-ai-review-button:hover:not(:disabled) {
  border-color: var(--av-accent, rgb(77, 211, 208));
  background: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 10%, transparent);
}

.av-ai-review-button:active:not(:disabled) {
  background: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 18%, transparent);
}

.av-ai-review-send {
  border-color: var(--av-accent, rgb(77, 211, 208));
  background: var(--av-accent, rgb(77, 211, 208));
  color: var(--av-on-accent, rgb(4, 16, 22));
  font-weight: 700;
}

.av-ai-review-send:hover:not(:disabled) {
  background: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 88%, white);
}

.av-ai-review-send:active:not(:disabled) {
  background: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 82%, black);
}

.av-ai-review-button:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

html.av-reduce-motion .av-ai-trigger,
html.av-reduce-motion .av-ai-option,
html.av-reduce-motion .av-ai-review-button {
  transition: none;
}

@media (forced-colors: active) {
  .av-ai-trigger,
  .av-ai-menu,
  .av-ai-review {
    background: Canvas;
    color: CanvasText;
    border: 1px solid CanvasText;
  }
  .av-ai-trigger,
  .av-ai-option,
  .av-ai-review-button {
    background: ButtonFace;
    color: ButtonText;
    border: 1px solid ButtonBorder;
  }
  .av-ai-trigger:disabled,
  .av-ai-option:disabled,
  .av-ai-review-button:disabled {
    opacity: 1;
    color: GrayText;
    border-color: GrayText;
  }
  .av-ai-review-send:not(:disabled) {
    background: Highlight;
    color: HighlightText;
    border-color: Highlight;
  }
  .av-ai-trigger:focus-visible,
  .av-ai-option:focus-visible,
  .av-ai-review-button:focus-visible {
    outline: 2px solid Highlight;
  }
}
`;
