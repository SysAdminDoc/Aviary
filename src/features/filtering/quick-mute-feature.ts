import type { FilterSurface } from "../../platform/settings.ts";
import type { FeatureContext, FeatureModule } from "../registry.ts";
import { collectArticles } from "../../platform/article-dom.ts";
import { errorDetails } from "../../platform/errors.ts";
import { localeDirection } from "../../platform/i18n-runtime.ts";
import { readInlineDisplayRaw } from "../../platform/inline-text.ts";
import { postActionBar, postOf } from "../../platform/x-dom-adapter.ts";
import { ft } from "../core/feature-i18n.ts";
import { removeFeatureToast, showFeatureToast, type ToastHandle } from "../core/feature-toast.ts";
import {
  addPostControl,
  MENU_CLASS,
  placeMenu,
  POST_CONTROL_CLASS,
  POST_CONTROL_ORDER,
  releasePostControlStyle,
  removePostControl,
  usePostControlStyle
} from "../core/post-control.ts";
import {
  applyQuickMuteAddAtomic,
  applyQuickMuteUndoAtomic,
  buildQuickMuteRule,
  extractQuickMuteSuggestions,
  QUICK_MUTE_MAX_PHRASE_LENGTH
} from "./quick-mute.ts";

const STYLE_ID = "av-quick-mute-style";
const FEATURE_ID = "filtering.quickMute";
const PROCESSED_ATTR = "data-av-mute-processed";
const TRIGGER_ATTR = "data-av-mute-trigger";
const POPOVER_ATTR = "data-av-mute-popover";
const TWEET_TEXT_SELECTOR = '[data-testid="tweetText"]';
const NESTED_QUOTE_SELECTOR =
  '[data-testid="card.wrapper"], [data-testid="quoteTweet"], [data-slot="embedded-tweet-frame"], [role="link"][tabindex="0"]';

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
let openToast: ToastHandle | undefined;
let mutationTail: Promise<void> = Promise.resolve();
let lifecycleGeneration = 0;

function enqueueMutation<T>(task: () => Promise<T>): Promise<T> {
  const run = mutationTail.then(task, task);
  mutationTail = run.then(() => undefined, () => undefined);
  return run;
}

export const quickMuteFeature: FeatureModule = {
  id: FEATURE_ID,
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

function clearDecorations(): void {
  suppressNextClickTrigger = undefined;
  closePopover(false);
  openToast = undefined;
  removeFeatureToast(FEATURE_ID);
  releasePostControlStyle(FEATURE_ID);
  document.getElementById(STYLE_ID)?.remove();
  for (const node of Array.from(document.querySelectorAll<Element>(`[${PROCESSED_ATTR}]`))) {
    node.removeAttribute(PROCESSED_ATTR);
  }
  for (const trigger of Array.from(document.querySelectorAll<Element>(`[${TRIGGER_ATTR}]`))) {
    removePostControl(trigger);
  }
}

function readOwnPostText(article: Element): string {
  for (const node of Array.from(article.querySelectorAll<Element>(TWEET_TEXT_SELECTOR))) {
    if (postOf(node) !== article) continue;
    const nestedCard = node.closest(NESTED_QUOTE_SELECTOR);
    if (nestedCard && nestedCard !== article) continue;
    return readInlineDisplayRaw(node).trim();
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
  const range = selection.getRangeAt(0);
  const holder = range.commonAncestorContainer;
  const inPost = (holder instanceof Element ? holder : holder.parentElement)?.closest(TWEET_TEXT_SELECTOR);
  const words = inPost ? readInlineDisplayRaw(range.cloneContents()) : selection.toString();
  return words.replace(/[\r\n\t]+/g, " ").trim().slice(0, QUICK_MUTE_MAX_PHRASE_LENGTH);
}

function decorate(ctx: FeatureContext, scope: ParentNode | Element): void {
  const label = ft(ctx, "Mute");
  const ariaLabel = ft(ctx, "Mute a word from this post");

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
    trigger.className = `av-mute-trigger ${POST_CONTROL_CLASS}`;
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

    addPostControl(bar, trigger, POST_CONTROL_ORDER.mute);
  }
}

function openMutePopover(ctx: FeatureContext, article: Element, trigger: HTMLButtonElement): void {
  closePopover(false);
  const generation = lifecycleGeneration;
  const postText = readOwnPostText(article);
  const selectedText = readSelectionInside(article);
  const suggestions = extractQuickMuteSuggestions(postText, 6);

  const popover = document.createElement("div");
  popover.className = `av-mute-popover ${MENU_CLASS}`;
  popover.setAttribute("data-av-ui", "1");
  popover.setAttribute(POPOVER_ATTR, "1");
  popover.setAttribute("popover", "auto");
  popover.setAttribute("role", "dialog");
  popover.setAttribute("aria-labelledby", `av-mute-title-${generation}`);
  popover.dir = resolveDirection(ctx);

  const header = document.createElement("div");
  header.className = "av-mute-header";
  const heading = document.createElement("span");
  heading.className = "av-mute-title";
  heading.id = `av-mute-title-${generation}`;
  heading.textContent = ft(ctx, "Mute a word from this post");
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

  const entry = document.createElement("div");
  entry.className = "av-mute-entry";
  const submitBtn = document.createElement("button");
  submitBtn.type = "submit";
  submitBtn.className = "av-mute-submit";
  submitBtn.textContent = ft(ctx, "Mute");
  entry.append(input, submitBtn);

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
        setError(ft(ctx, "That phrase is too long to mute. Try a shorter one."));
      } else {
        setError(ft(ctx, "That phrase can't be muted. Try a plain word."));
      }
      input.focus({ preventScroll: true });
      return;
    }

    submitting = true;
    setControlsDisabled(true);
    setError(null);
    // An earlier Undo must not race with this mute, so its offer goes away first.
    openToast?.dismiss();
    openToast = undefined;

    try {
      const outcome = await enqueueMutation(() => applyQuickMuteAddAtomic(ctx, built.rule));
      if (generation !== lifecycleGeneration) return;
      if (!outcome.ok) {
        setError(
          outcome.reason === "duplicate"
            ? ft(ctx, "You've already muted that.")
            : ft(ctx, "You've reached the limit for filter rules. Remove one first.")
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
        setError(ft(ctx, "That didn't save. Try again."));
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

  form.append(fieldLabel, entry, errorLine);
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

  placeMenu(popover, trigger);
  input.focus({ preventScroll: true });
}

function showMuteToast(ctx: FeatureContext, record: UndoRecord): void {
  const generation = lifecycleGeneration;
  const preview = record.phrase.length > 36 ? `${record.phrase.slice(0, 35)}…` : record.phrase;
  const undo = async (toast: ToastHandle): Promise<void> => {
    if (generation !== lifecycleGeneration) return;
    try {
      await enqueueMutation(() => applyQuickMuteUndoAtomic(ctx, record.rule, record.enabledFilter));
    } catch (error) {
      ctx.diagnostics.error("Could not undo quick mute rule", errorDetails(error));
      toast.update(ft(ctx, "Couldn't undo that. Try again."), { tone: "error", keepAction: true });
      return;
    }
    if (generation !== lifecycleGeneration) return;
    ctx.requestApply();
    void ctx.auditLog?.record?.("filter.quickMute.undo");
    toast.update(ft(ctx, "Mute undone."), { timeoutMs: 2500 });
  };
  openToast = showFeatureToast(
    ft(ctx, "Muted {phrase}.").replace("{phrase}", () => `"${preview}"`),
    { owner: FEATURE_ID, ctx, action: { label: ft(ctx, "Undo"), onClick: (toast) => void undo(toast) } }
  );
}

function ensureStyle(): void {
  usePostControlStyle(FEATURE_ID);
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = QUICK_MUTE_CSS;
  (document.head ?? document.documentElement).append(style);
}

const QUICK_MUTE_CSS = `
.av-mute-popover {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: min(320px, calc(100vw - 24px));
  padding: 14px;
}

.av-mute-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-block-start: -4px;
}

.av-mute-title {
  font-size: 15px;
  font-weight: 700;
}

.av-mute-close {
  min-width: 32px;
  min-height: 32px;
  margin-inline-end: -8px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--av-muted, rgb(132, 139, 145));
  font-family: inherit;
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
  transition: color 150ms ease, background-color 150ms ease;
}

.av-mute-close:hover {
  background: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 12%, transparent);
  color: var(--av-text, rgb(239, 243, 244));
}

.av-mute-close:active {
  background: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 20%, transparent);
}

.av-mute-form {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.av-mute-label,
.av-mute-chips-label {
  margin: 0;
  color: var(--av-muted, rgb(132, 139, 145));
  font-size: 13px;
  font-weight: 400;
}

.av-mute-entry {
  display: flex;
  gap: 8px;
}

.av-mute-input {
  box-sizing: border-box;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 36px;
  padding: 6px 10px;
  border: 1px solid var(--av-border, rgb(47, 51, 54));
  border-radius: 6px;
  background: var(--av-bg, rgb(15, 17, 21));
  color: var(--av-text, rgb(239, 243, 244));
  font-family: inherit;
  font-size: 14px;
  transition: border-color 150ms ease;
}

.av-mute-input::placeholder {
  color: var(--av-muted, rgb(132, 139, 145));
  opacity: 1;
}

.av-mute-input[aria-invalid="true"] {
  border-color: var(--av-danger, rgb(255, 130, 140));
}

.av-mute-error {
  margin: 0;
  color: var(--av-danger, rgb(255, 130, 140));
  font-size: 13px;
}

.av-mute-submit {
  flex: 0 0 auto;
  min-height: 36px;
  padding: 6px 14px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: var(--av-accent, rgb(77, 211, 208));
  color: var(--av-on-accent, rgb(4, 16, 22));
  font-family: inherit;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.av-mute-submit:hover:not(:disabled) {
  background: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 88%, var(--av-text, white));
}

.av-mute-submit:active:not(:disabled) {
  background: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 80%, var(--av-text, white));
}

.av-mute-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-block-start: -6px;
}

.av-mute-chip {
  max-width: 100%;
  min-height: 32px;
  padding: 4px 10px;
  border: 1px solid var(--av-border, rgb(47, 51, 54));
  border-radius: 6px;
  background: transparent;
  color: var(--av-text, rgb(239, 243, 244));
  font-family: inherit;
  font-size: 13px;
  overflow-wrap: anywhere;
  cursor: pointer;
  transition: border-color 150ms ease, background-color 150ms ease;
}

.av-mute-chip:hover:not(:disabled) {
  border-color: var(--av-accent, rgb(77, 211, 208));
  background: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 12%, transparent);
}

.av-mute-chip:active:not(:disabled) {
  background: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 20%, transparent);
}

.av-mute-submit:disabled,
.av-mute-chip:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.av-mute-submit[aria-busy="true"] {
  cursor: progress;
}

.av-mute-close:focus-visible,
.av-mute-input:focus-visible,
.av-mute-submit:focus-visible,
.av-mute-chip:focus-visible {
  outline: 2px solid var(--av-accent, rgb(77, 211, 208));
  outline-offset: 1px;
}

html.av-reduce-motion .av-mute-close,
html.av-reduce-motion .av-mute-input,
html.av-reduce-motion .av-mute-submit,
html.av-reduce-motion .av-mute-chip {
  transition: none;
}

@media (pointer: coarse) {
  .av-mute-close,
  .av-mute-input,
  .av-mute-submit,
  .av-mute-chip {
    min-height: 44px;
  }
  .av-mute-close {
    min-width: 44px;
  }
  /* iOS zooms the whole page into any field set smaller than this. */
  .av-mute-input {
    font-size: 16px;
  }
}

@media (forced-colors: active) {
  .av-mute-input {
    border: 1px solid ButtonBorder;
    background: Canvas;
    color: CanvasText;
  }
  .av-mute-input[aria-invalid="true"] {
    border: 2px dashed Highlight;
  }
  .av-mute-submit,
  .av-mute-chip,
  .av-mute-close {
    border: 1px solid ButtonBorder;
    background: ButtonFace;
    color: ButtonText;
  }
  .av-mute-submit:disabled,
  .av-mute-chip:disabled {
    opacity: 1;
    border-color: GrayText;
    color: GrayText;
  }
  .av-mute-close:focus-visible,
  .av-mute-input:focus-visible,
  .av-mute-submit:focus-visible,
  .av-mute-chip:focus-visible {
    outline: 2px solid Highlight;
  }
}
`;
