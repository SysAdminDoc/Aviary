import type { FilterSurface } from "../../platform/settings.ts";
import type { FeatureContext, FeatureModule } from "../registry.ts";
import { collectArticles } from "../../platform/article-dom.ts";
import { errorDetails } from "../../platform/errors.ts";
import { localeDirection } from "../../platform/i18n-runtime.ts";
import { postActionBar } from "../../platform/x-dom-adapter.ts";
import { ft } from "../core/feature-i18n.ts";
import {
  applyQuickMuteAddAtomic,
  applyQuickMuteUndoAtomic,
  buildQuickMuteRule,
  extractQuickMuteSuggestions,
  QUICK_MUTE_MAX_PHRASE_LENGTH
} from "./quick-mute.ts";

const STYLE_ID = "av-quick-mute-style";
const TOAST_HOST_ID = "av-quick-mute-toast";
const PROCESSED_ATTR = "data-av-mute-processed";
const TRIGGER_ATTR = "data-av-mute-trigger";
const POPOVER_ATTR = "data-av-mute-popover";
const TWEET_TEXT_SELECTOR = '[data-testid="tweetText"]';
const NESTED_QUOTE_SELECTOR =
  '[data-testid="card.wrapper"], [data-testid="quoteTweet"], [data-slot="embedded-tweet-frame"], [role="link"][tabindex="0"]';
const TOAST_TIMEOUT_MS = 8000;

interface UndoRecord {
  rule: string;
  phrase: string;
  enabledFilter: boolean;
}

type NativePopover = HTMLElement & {
  showPopover?: () => void;
  hidePopover?: () => void;
};

let openPopover: HTMLElement | undefined;
let openTrigger: HTMLButtonElement | undefined;
let openDismissCleanup: (() => void) | undefined;
let suppressNextClickTrigger: HTMLButtonElement | undefined;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
let toastToken = 0;
let lastUndo: UndoRecord | undefined;
let mutationTail: Promise<void> = Promise.resolve();
let lifecycleGeneration = 0;

function enqueueMutation<T>(task: () => Promise<T>): Promise<T> {
  const run = mutationTail.then(task, task);
  mutationTail = run.then(() => undefined, () => undefined);
  return run;
}

export const quickMuteFeature: FeatureModule = {
  id: "filtering.quickMute",
  title: "Mute word from post",
  category: "filtering",

  init(ctx) {
    if (!ctx.settings.filter.quickMuteAction || !surfaceMatches(ctx)) {
      clearDecorations();
      return;
    }
    ensureStyle();
    decorate(ctx, document);
  },

  apply(ctx, root, addedNodes) {
    if (!ctx.settings.filter.quickMuteAction || !surfaceMatches(ctx)) {
      lifecycleGeneration += 1;
      clearDecorations();
      return;
    }
    ensureStyle();
    if (addedNodes && addedNodes.length > 0) {
      for (const node of addedNodes) {
        decorate(ctx, node);
      }
      return;
    }
    decorate(ctx, root);
  },

  destroy(ctx) {
    lifecycleGeneration += 1;
    clearDecorations();
    ctx.diagnostics.info("Quick mute destroyed");
  },

  getStatus() {
    return {
      ok: true,
      message: `${document.querySelectorAll(`[${TRIGGER_ATTR}]`).length} mute triggers`
    };
  }
};

function surfaceMatches(ctx: FeatureContext): boolean {
  const surfaces = ctx.settings.filter.surfaces as readonly FilterSurface[];
  return surfaces.includes(ctx.route.surface as FilterSurface);
}

function resolveDirection(ctx: FeatureContext): "ltr" | "rtl" {
  const locale = ctx.settings?.i18n?.locale;
  if (locale && locale !== "auto") {
    return localeDirection(locale);
  }
  return document.documentElement.dir === "rtl" ? "rtl" : "ltr";
}

function prefersReducedMotion(ctx: FeatureContext): boolean {
  if (ctx.settings.accessibility.reduceMotion === "always") return true;
  if (ctx.settings.accessibility.reduceMotion === "never") return false;
  return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

function closePopover(restoreFocus = false): void {
  openDismissCleanup?.();
  openDismissCleanup = undefined;
  const trigger = openTrigger;
  openTrigger = undefined;
  if (trigger) {
    trigger.setAttribute("aria-expanded", "false");
  }
  if (openPopover) {
    const node = openPopover;
    openPopover = undefined;
    try {
      (node as NativePopover).hidePopover?.();
    } catch {
      // Ignore hosts without Popover API.
    }
    node.remove();
  }
  if (restoreFocus && trigger?.isConnected) {
    trigger.focus({ preventScroll: true });
  }
}

function removeToast(): void {
  if (toastTimer !== undefined) {
    clearTimeout(toastTimer);
    toastTimer = undefined;
  }
  lastUndo = undefined;
  const host = document.getElementById(TOAST_HOST_ID);
  const card = host?.shadowRoot?.querySelector<HTMLElement>(".av-mute-toast");
  if (card) {
    card.classList.remove("is-open");
    try {
      (card as NativePopover).hidePopover?.();
    } catch {
      // Host is removed immediately below.
    }
  }
  host?.remove();
}

function clearDecorations(): void {
  suppressNextClickTrigger = undefined;
  closePopover(false);
  removeToast();
  document.getElementById(STYLE_ID)?.remove();
  for (const node of Array.from(document.querySelectorAll<Element>(`[${PROCESSED_ATTR}]`))) {
    node.removeAttribute(PROCESSED_ATTR);
  }
  for (const trigger of Array.from(document.querySelectorAll<Element>(`[${TRIGGER_ATTR}]`))) {
    trigger.remove();
  }
}

function readOwnPostText(article: Element): string {
  for (const node of Array.from(article.querySelectorAll<Element>(TWEET_TEXT_SELECTOR))) {
    if (node.closest("article") !== article) continue;
    const nestedCard = node.closest(NESTED_QUOTE_SELECTOR);
    if (nestedCard && nestedCard !== article) continue;
    return (node.textContent ?? "").trim();
  }
  return "";
}

function readSelectionInside(article: Element): string {
  const selection = globalThis.getSelection?.();
  if (!selection || selection.isCollapsed) return "";
  const anchor = selection.anchorNode;
  const focus = selection.focusNode;
  if (!anchor || !focus) return "";
  if (!article.contains(anchor) || !article.contains(focus)) return "";
  return selection.toString().replace(/[\r\n\t]+/g, " ").trim().slice(0, QUICK_MUTE_MAX_PHRASE_LENGTH);
}

function decorate(ctx: FeatureContext, scope: ParentNode | Element): void {
  const label = ft(ctx, "Mute");
  const ariaLabel = ft(ctx, "Mute word from post");

  for (const article of collectArticles(scope, { includeClosest: true })) {
    const bar = postActionBar(article);
    if (!bar) continue;

    const existing = bar.querySelector<HTMLButtonElement>(`[${TRIGGER_ATTR}]`);
    if (existing) {
      existing.textContent = label;
      existing.setAttribute("aria-label", ariaLabel);
      continue;
    }

    bar.setAttribute(PROCESSED_ATTR, "1");
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "av-mute-trigger";
    trigger.setAttribute("data-av-ui", "1");
    trigger.setAttribute(TRIGGER_ATTR, "1");
    trigger.textContent = label;
    trigger.setAttribute("aria-label", ariaLabel);
    trigger.setAttribute("aria-haspopup", "dialog");
    trigger.setAttribute("aria-expanded", "false");

    trigger.addEventListener("pointerdown", () => {
      if (openTrigger === trigger && openPopover?.isConnected) {
        suppressNextClickTrigger = trigger;
        const clearOnEnd = () => {
          globalThis.removeEventListener("pointerup", clearOnEnd, true);
          globalThis.removeEventListener("pointercancel", clearOnEnd, true);
          setTimeout(() => {
            if (suppressNextClickTrigger === trigger) {
              suppressNextClickTrigger = undefined;
            }
          }, 0);
        };
        globalThis.addEventListener("pointerup", clearOnEnd, true);
        globalThis.addEventListener("pointercancel", clearOnEnd, true);
      } else if (suppressNextClickTrigger === trigger) {
        suppressNextClickTrigger = undefined;
      }
    });

    trigger.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      // Keyboard activations (Enter/Space) have event.detail === 0; only suppress pointer clicks
      // that immediately follow a light-dismissing pointerdown on the same trigger.
      if (event.detail !== 0 && suppressNextClickTrigger === trigger) {
        suppressNextClickTrigger = undefined;
        if (openTrigger === trigger && openPopover?.isConnected) {
          closePopover(true);
        } else if (trigger.isConnected) {
          trigger.focus({ preventScroll: true });
        }
        return;
      }
      suppressNextClickTrigger = undefined;
      if (openTrigger === trigger && openPopover?.isConnected) {
        closePopover(true);
        return;
      }
      openMutePopover(ctx, article, trigger);
    });

    bar.append(trigger);
  }
}

function openMutePopover(ctx: FeatureContext, article: Element, trigger: HTMLButtonElement): void {
  closePopover(false);
  const generation = lifecycleGeneration;
  const postText = readOwnPostText(article);
  const selectedText = readSelectionInside(article);
  const suggestions = extractQuickMuteSuggestions(postText, 6);

  const popover = document.createElement("div");
  popover.className = "av-mute-popover";
  popover.setAttribute("data-av-ui", "1");
  popover.setAttribute(POPOVER_ATTR, "1");
  popover.setAttribute("popover", "auto");
  popover.setAttribute("role", "dialog");
  popover.setAttribute("aria-label", ft(ctx, "Mute word from post"));
  popover.dir = resolveDirection(ctx);

  const header = document.createElement("div");
  header.className = "av-mute-header";
  const heading = document.createElement("span");
  heading.className = "av-mute-title";
  heading.textContent = ft(ctx, "Mute word from post");
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "av-mute-close";
  closeBtn.setAttribute("aria-label", ft(ctx, "Close"));
  closeBtn.textContent = "×";
  closeBtn.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    closePopover(true);
  });
  header.append(heading, closeBtn);
  popover.append(header);

  const form = document.createElement("form");
  form.className = "av-mute-form";

  const fieldLabel = document.createElement("label");
  fieldLabel.className = "av-mute-label";
  const inputId = `av-mute-input-${generation}-${Date.now()}`;
  fieldLabel.htmlFor = inputId;
  fieldLabel.textContent = ft(ctx, "Word or phrase to hide");

  const input = document.createElement("input");
  input.type = "text";
  input.id = inputId;
  input.className = "av-mute-input";
  input.maxLength = QUICK_MUTE_MAX_PHRASE_LENGTH;
  input.autocomplete = "off";
  input.spellcheck = false;
  input.placeholder = ft(ctx, "Enter a word or phrase");
  if (selectedText) {
    input.value = selectedText;
  }

  const errorLine = document.createElement("p");
  errorLine.className = "av-mute-error";
  errorLine.id = `${inputId}-error`;
  errorLine.setAttribute("role", "alert");
  errorLine.hidden = true;

  const actions = document.createElement("div");
  actions.className = "av-mute-actions";
  const submitBtn = document.createElement("button");
  submitBtn.type = "submit";
  submitBtn.className = "av-mute-submit";
  submitBtn.textContent = ft(ctx, "Mute phrase");
  actions.append(submitBtn);

  const setError = (message: string | null): void => {
    if (!message) {
      errorLine.textContent = "";
      errorLine.hidden = true;
      input.removeAttribute("aria-invalid");
      input.removeAttribute("aria-describedby");
      return;
    }
    errorLine.textContent = message;
    errorLine.hidden = false;
    input.setAttribute("aria-invalid", "true");
    input.setAttribute("aria-describedby", errorLine.id);
  };

  let submitting = false;
  const chipButtons: HTMLButtonElement[] = [];
  const setControlsDisabled = (disabled: boolean): void => {
    submitBtn.disabled = disabled;
    if (disabled) submitBtn.setAttribute("aria-busy", "true");
    else submitBtn.removeAttribute("aria-busy");
    for (const btn of chipButtons) {
      btn.disabled = disabled;
    }
  };
  input.addEventListener("input", () => {
    if (!errorLine.hidden) setError(null);
  });

  const commitPhrase = async (rawPhrase: string): Promise<void> => {
    if (submitting || generation !== lifecycleGeneration) return;
    const built = buildQuickMuteRule(rawPhrase);
    if (!built.ok) {
      if (built.reason === "empty") {
        setError(ft(ctx, "Enter a word or phrase to mute."));
      } else if (built.reason === "too-long") {
        setError(ft(ctx, "Phrase is too long to add as a quick mute rule."));
      } else {
        setError(ft(ctx, "Could not build a valid mute rule from that phrase."));
      }
      input.focus({ preventScroll: true });
      return;
    }

    submitting = true;
    setControlsDisabled(true);
    setError(null);
    // Invalidate any previous Undo toast immediately so an earlier Undo cannot race with this mute.
    toastToken += 1;
    lastUndo = undefined;
    const existingCard = document
      .getElementById(TOAST_HOST_ID)
      ?.shadowRoot?.querySelector<HTMLElement>(".av-mute-toast");
    if (existingCard) {
      hideToastCard(existingCard);
    }

    try {
      const outcome = await enqueueMutation(() => applyQuickMuteAddAtomic(ctx, built.rule));
      if (generation !== lifecycleGeneration) return;
      if (!outcome.ok) {
        setError(
          outcome.reason === "duplicate"
            ? ft(ctx, "That phrase is already in your filter rules.")
            : ft(ctx, "Filter rule limit reached. Remove an existing rule first.")
        );
        setControlsDisabled(false);
        input.focus({ preventScroll: true });
        return;
      }
      ctx.requestApply();
      void ctx.auditLog?.record?.("filter.quickMute.add");
      closePopover(false);
      showMuteToast(ctx, {
        rule: built.rule,
        phrase: built.phrase,
        enabledFilter: outcome.enabledFilter
      });
    } catch (error) {
      ctx.diagnostics.error("Could not save quick mute rule", errorDetails(error));
      if (generation === lifecycleGeneration && popover.isConnected) {
        setError(ft(ctx, "Could not save the mute rule. Try again."));
        setControlsDisabled(false);
      }
    } finally {
      submitting = false;
    }
  };

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    event.stopPropagation();
    void commitPhrase(input.value);
  });

  form.append(fieldLabel, input, errorLine, actions);
  popover.append(form);

  if (suggestions.length > 0) {
    const chipsLabel = document.createElement("p");
    chipsLabel.className = "av-mute-chips-label";
    chipsLabel.textContent = ft(ctx, "Words from this post");

    const chips = document.createElement("div");
    chips.className = "av-mute-chips";
    for (const word of suggestions) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "av-mute-chip";
      chip.textContent = word;
      chip.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        input.value = word;
        void commitPhrase(word);
      });
      chipButtons.push(chip);
      chips.append(chip);
    }
    popover.append(chipsLabel, chips);
  }

  popover.addEventListener("click", (event) => {
    event.stopPropagation();
  });

  popover.addEventListener("toggle", (event) => {
    if ((event as Event & { newState?: string }).newState === "closed" && openPopover === popover) {
      const focusInside = popover.contains(document.activeElement);
      closePopover(focusInside);
    }
  });

  openPopover = popover;
  openTrigger = trigger;
  trigger.setAttribute("aria-expanded", "true");
  (document.body ?? document.documentElement).append(popover);

  const showPopover = (popover as NativePopover).showPopover;
  let popoverShown = false;
  if (typeof showPopover === "function") {
    try {
      showPopover.call(popover);
      popoverShown = true;
    } catch {
      popoverShown = false;
    }
  }
  if (!popoverShown) {
    popover.classList.add("av-popover-unavailable");
    const onOutsidePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && (popover.contains(target) || trigger.contains(target))) return;
      closePopover(false);
    };
    document.addEventListener("pointerdown", onOutsidePointerDown, true);
    openDismissCleanup = () => {
      document.removeEventListener("pointerdown", onOutsidePointerDown, true);
    };
  }

  const rect = trigger.getBoundingClientRect();
  const popRect = popover.getBoundingClientRect();
  const viewportWidth = globalThis.innerWidth || 800;
  const viewportHeight = globalThis.innerHeight || 600;
  const popWidth = popRect.width || 280;
  const popHeight = popRect.height || 180;
  const preferredLeft = popover.dir === "rtl" ? rect.right - popWidth : rect.left;
  popover.style.left = `${Math.max(12, Math.min(preferredLeft, viewportWidth - popWidth - 12))}px`;
  const fitsBelow = rect.bottom + 6 + popHeight <= viewportHeight - 12;
  popover.style.top = `${fitsBelow ? rect.bottom + 6 : Math.max(12, rect.top - popHeight - 6)}px`;
  input.focus({ preventScroll: true });
}

function ensureToastShadow(ctx: FeatureContext): ShadowRoot {
  const existing = document.getElementById(TOAST_HOST_ID);
  if (existing?.shadowRoot) {
    existing.dir = resolveDirection(ctx);
    existing.dataset.avMotion = prefersReducedMotion(ctx) ? "reduce" : "full";
    return existing.shadowRoot;
  }

  const host = document.createElement("div");
  host.id = TOAST_HOST_ID;
  host.dataset.avOwned = "true";
  host.dataset.avMotion = prefersReducedMotion(ctx) ? "reduce" : "full";
  host.dir = resolveDirection(ctx);
  const shadow = host.attachShadow({ mode: "open" });

  const style = document.createElement("style");
  style.textContent = TOAST_CSS;

  const card = document.createElement("div");
  card.className = "av-mute-toast";
  card.setAttribute("popover", "manual");
  card.setAttribute("role", "status");
  card.setAttribute("aria-live", "polite");

  const text = document.createElement("span");
  text.className = "av-mute-toast-text";

  const undoBtn = document.createElement("button");
  undoBtn.type = "button";
  undoBtn.className = "av-mute-toast-undo";

  card.append(text, undoBtn);
  shadow.append(style, card);
  (document.body ?? document.documentElement).append(host);
  return shadow;
}

function showMuteToast(ctx: FeatureContext, record: UndoRecord): void {
  const generation = lifecycleGeneration;
  toastToken += 1;
  const myToken = toastToken;
  lastUndo = record;
  const shadow = ensureToastShadow(ctx);
  const card = shadow.querySelector<HTMLElement>(".av-mute-toast");
  const text = shadow.querySelector<HTMLElement>(".av-mute-toast-text");
  const undoBtn = shadow.querySelector<HTMLButtonElement>(".av-mute-toast-undo");
  if (!card || !text || !undoBtn) return;

  const preview = record.phrase.length > 36 ? `${record.phrase.slice(0, 35)}...` : record.phrase;
  text.textContent = ft(ctx, "Muted {phrase}.").replace("{phrase}", () => `"${preview}"`);
  undoBtn.textContent = ft(ctx, "Undo");
  undoBtn.hidden = false;
  undoBtn.disabled = false;

  undoBtn.onclick = () => {
    const pending = lastUndo;
    if (!pending || pending !== record || myToken !== toastToken || generation !== lifecycleGeneration) return;
    lastUndo = undefined;
    undoBtn.disabled = true;
    if (toastTimer !== undefined) {
      clearTimeout(toastTimer);
      toastTimer = undefined;
    }

    void enqueueMutation(() => applyQuickMuteUndoAtomic(ctx, pending.rule, pending.enabledFilter)).then(
      () => {
        if (generation !== lifecycleGeneration) return;
        ctx.requestApply();
        void ctx.auditLog?.record?.("filter.quickMute.undo");
        if (myToken !== toastToken) return;
        text.textContent = ft(ctx, "Mute rule undone.");
        undoBtn.hidden = true;
        toastTimer = setTimeout(() => hideToastCard(card), 2400);
      },
      (error) => {
        ctx.diagnostics.error("Could not undo quick mute rule", errorDetails(error));
        if (generation !== lifecycleGeneration || myToken !== toastToken) return;
        lastUndo = pending;
        text.textContent = ft(ctx, "Could not undo the mute rule.");
        undoBtn.disabled = false;
        toastTimer = setTimeout(() => hideToastCard(card), TOAST_TIMEOUT_MS);
      }
    );
  };

  card.classList.add("is-open");
  try {
    if (!card.matches(":popover-open")) {
      (card as NativePopover).showPopover?.();
    }
  } catch {
    // Class fallback handles hosts without Popover API methods.
  }

  if (toastTimer !== undefined) {
    clearTimeout(toastTimer);
  }
  toastTimer = setTimeout(() => hideToastCard(card), TOAST_TIMEOUT_MS);
}

function hideToastCard(card: HTMLElement): void {
  card.classList.remove("is-open");
  try {
    (card as NativePopover).hidePopover?.();
  } catch {
    // Best-effort teardown.
  }
  toastTimer = undefined;
  lastUndo = undefined;
}

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = QUICK_MUTE_CSS;
  (document.head ?? document.documentElement).append(style);
}

const QUICK_MUTE_CSS = `
.av-mute-trigger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 28px;
  padding: 0 10px;
  margin-inline-start: 6px;
  border: 1px solid var(--av-border, #2f3336);
  border-radius: 6px;
  background: transparent;
  color: var(--av-muted, #8b949e);
  font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: border-color 150ms ease, color 150ms ease, background-color 150ms ease;
}

.av-mute-trigger:hover:not(:disabled),
.av-mute-trigger[aria-expanded="true"] {
  color: var(--av-text, #eff3f4);
  border-color: var(--av-accent, #4dd3d0);
  background: color-mix(in srgb, var(--av-accent, #4dd3d0) 10%, transparent);
}

.av-mute-trigger:active:not(:disabled) {
  background: color-mix(in srgb, var(--av-accent, #4dd3d0) 18%, transparent);
}

.av-mute-trigger:focus-visible,
.av-mute-close:focus-visible,
.av-mute-input:focus-visible,
.av-mute-submit:focus-visible,
.av-mute-chip:focus-visible {
  outline: 2px solid var(--av-accent, #4dd3d0);
  outline-offset: 2px;
}

.av-mute-popover {
  position: fixed;
  inset: auto;
  margin: 0;
  padding: 12px;
  width: min(300px, calc(100vw - 24px));
  border: 1px solid var(--av-border, #2f3336);
  border-radius: 12px;
  background: var(--av-surface, #16181c);
  color: var(--av-text, #eff3f4);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.42);
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
  font-size: 13px;
}

html[data-av-page-tone="light"] .av-mute-popover {
  box-shadow: 0 12px 28px rgba(15, 20, 25, 0.16);
}

.av-mute-popover.av-popover-unavailable {
  z-index: 2147483001;
}

.av-mute-popover:not(:popover-open):not(.av-popover-unavailable) {
  display: none;
}

.av-mute-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.av-mute-title {
  font-size: 13px;
  font-weight: 700;
}

.av-mute-close {
  min-width: 28px;
  min-height: 28px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--av-muted, #8b949e);
  font-family: inherit;
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
  transition: color 150ms ease, border-color 150ms ease, background-color 150ms ease;
}

.av-mute-close:hover {
  color: var(--av-text, #eff3f4);
  border-color: var(--av-border, #2f3336);
}

.av-mute-close:active {
  background: color-mix(in srgb, var(--av-border, #2f3336) 35%, transparent);
}

.av-mute-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.av-mute-label {
  font-size: 12px;
  color: var(--av-muted, #8b949e);
}

.av-mute-input {
  width: 100%;
  box-sizing: border-box;
  min-height: 34px;
  padding: 6px 10px;
  border: 1px solid var(--av-border, #2f3336);
  border-radius: 8px;
  background: var(--av-bg, #0f1115);
  color: var(--av-text, #eff3f4);
  font-family: inherit;
  font-size: 13px;
  transition: border-color 150ms ease;
}

.av-mute-input[aria-invalid="true"] {
  border-color: var(--av-danger, #f87171);
}

.av-mute-error {
  margin: 0;
  font-size: 12px;
  color: var(--av-danger, #f87171);
}

.av-mute-actions {
  display: flex;
  justify-content: flex-end;
}

.av-mute-submit {
  min-height: 32px;
  padding: 6px 12px;
  border: 1px solid var(--av-accent, #4dd3d0);
  border-radius: 8px;
  background: color-mix(in srgb, var(--av-accent, #4dd3d0) 18%, transparent);
  color: var(--av-text, #eff3f4);
  font-family: inherit;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  transition: background-color 150ms ease, border-color 150ms ease;
}

.av-mute-submit:hover:not(:disabled) {
  background: color-mix(in srgb, var(--av-accent, #4dd3d0) 28%, transparent);
}

.av-mute-submit:active:not(:disabled) {
  background: color-mix(in srgb, var(--av-accent, #4dd3d0) 36%, transparent);
}

.av-mute-submit:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.av-mute-submit[aria-busy="true"] {
  cursor: progress;
}

.av-mute-chips-label {
  margin: 0;
  font-size: 11px;
  font-weight: 600;
  color: var(--av-muted, #8b949e);
}

.av-mute-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.av-mute-chip {
  min-height: 28px;
  padding: 4px 9px;
  border: 1px solid var(--av-border, #2f3336);
  border-radius: 6px;
  background: var(--av-surface-raised, rgba(255, 255, 255, 0.06));
  color: var(--av-text, #eff3f4);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
  transition: border-color 150ms ease, background-color 150ms ease;
}

.av-mute-chip:hover:not(:disabled) {
  border-color: var(--av-accent, #4dd3d0);
  background: color-mix(in srgb, var(--av-accent, #4dd3d0) 12%, var(--av-surface-raised, rgba(255, 255, 255, 0.06)));
}

.av-mute-chip:active:not(:disabled) {
  background: color-mix(in srgb, var(--av-accent, #4dd3d0) 20%, var(--av-surface-raised, rgba(255, 255, 255, 0.06)));
}

.av-mute-chip:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

html.av-reduce-motion .av-mute-trigger,
html.av-reduce-motion .av-mute-close,
html.av-reduce-motion .av-mute-input,
html.av-reduce-motion .av-mute-submit,
html.av-reduce-motion .av-mute-chip {
  transition: none;
}

@media (pointer: coarse) {
  .av-mute-trigger,
  .av-mute-close,
  .av-mute-submit,
  .av-mute-chip {
    min-height: 44px;
  }
  .av-mute-close {
    min-width: 44px;
  }
}

@media (forced-colors: active) {
  .av-mute-trigger,
  .av-mute-popover,
  .av-mute-input {
    background: Canvas;
    color: CanvasText;
    border: 1px solid ButtonBorder;
  }
  .av-mute-input[aria-invalid="true"] {
    border: 2px dashed Highlight;
  }
  .av-mute-submit,
  .av-mute-chip,
  .av-mute-close {
    background: ButtonFace;
    color: ButtonText;
    border: 1px solid ButtonBorder;
  }
  .av-mute-submit:disabled,
  .av-mute-chip:disabled {
    opacity: 1;
    color: GrayText;
    border-color: GrayText;
  }
  .av-mute-trigger:focus-visible,
  .av-mute-close:focus-visible,
  .av-mute-input:focus-visible,
  .av-mute-submit:focus-visible,
  .av-mute-chip:focus-visible {
    outline: 2px solid Highlight;
  }
}
`;

const TOAST_CSS = `
:host {
  direction: ltr;
}

:host([dir="rtl"]) {
  direction: rtl;
}

.av-mute-toast {
  position: fixed;
  inset: auto;
  inset-inline-end: 16px;
  bottom: 192px;
  margin: 0;
  display: flex;
  align-items: center;
  gap: 12px;
  max-width: min(340px, calc(100vw - 32px));
  padding: 10px 12px;
  border: 1px solid var(--av-border, rgb(47, 51, 54));
  border-radius: 10px;
  background: var(--av-surface-raised, rgb(22, 24, 28));
  color: var(--av-text, rgb(239, 243, 244));
  font-family: TwitterChirp, Inter, ui-sans-serif, system-ui, sans-serif;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.35;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.34);
  opacity: 0;
  pointer-events: none;
  transform: translateY(8px);
  transition: opacity 150ms ease, transform 150ms ease;
}

.av-mute-toast:not(.is-open):not(:popover-open) {
  display: none;
}

.av-mute-toast.is-open,
.av-mute-toast:popover-open {
  opacity: 1;
  pointer-events: auto;
  transform: translateY(0);
}

.av-mute-toast-text {
  flex: 1 1 auto;
}

.av-mute-toast-undo {
  flex: 0 0 auto;
  min-height: 32px;
  padding: 4px 12px;
  border: 1px solid var(--av-accent, rgb(77, 211, 208));
  border-radius: 6px;
  background: transparent;
  color: var(--av-accent, rgb(77, 211, 208));
  cursor: pointer;
  font-family: inherit;
  font-size: 12px;
  font-weight: 700;
  line-height: 1.1;
  transition: background-color 150ms ease;
}

.av-mute-toast-undo:hover:not(:disabled) {
  background: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 14%, transparent);
}

.av-mute-toast-undo:active:not(:disabled) {
  background: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 24%, transparent);
}

.av-mute-toast-undo:focus-visible {
  outline: 2px solid var(--av-accent, rgb(77, 211, 208));
  outline-offset: 2px;
}

.av-mute-toast-undo:disabled {
  border-color: var(--av-border, rgb(47, 51, 54));
  color: var(--av-muted, rgb(132, 139, 145));
  cursor: not-allowed;
}

@media (pointer: coarse) {
  .av-mute-toast-undo {
    min-height: 44px;
    padding: 8px 16px;
  }
}

:host([data-av-motion="reduce"]) .av-mute-toast,
:host([data-av-motion="reduce"]) .av-mute-toast-undo {
  transition: none;
  transform: none;
}

@media (forced-colors: active) {
  .av-mute-toast {
    background: Canvas;
    color: CanvasText;
    border: 1px solid CanvasText;
  }
  .av-mute-toast-undo {
    background: ButtonFace;
    color: ButtonText;
    border: 1px solid ButtonBorder;
  }
  .av-mute-toast-undo:disabled {
    color: GrayText;
    border-color: GrayText;
  }
  .av-mute-toast-undo:focus-visible {
    outline: 2px solid Highlight;
  }
}
`;
