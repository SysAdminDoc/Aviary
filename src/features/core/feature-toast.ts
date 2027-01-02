import type { FeatureContext } from "../registry.ts";
import { isolateHandles, localeDirection } from "../../platform/i18n-runtime.ts";

const TOAST_HOST_ID = "av-feature-toast";
const DEFAULT_TIMEOUT_MS = 4000;
/** Long enough to read the message, decide, and reach the button. */
const ACTION_TIMEOUT_MS = 8000;

export type ToastTone = "info" | "error";

export interface ToastUpdate {
  tone?: ToastTone;
  timeoutMs?: number;
  /** Leaves the button in place and pressable, for an action that failed and can be tried again. */
  keepAction?: boolean;
}

export interface ToastHandle {
  /** False once another message has taken this one's place. */
  isCurrent(): boolean;
  /** Rewrites this message where it stands. Does nothing once it has been replaced. */
  update(message: string, options?: ToastUpdate): void;
  dismiss(): void;
}

export interface ToastOptions {
  /** The feature raising it, so another feature shutting down can't take the message with it. */
  owner: string;
  tone?: ToastTone;
  ctx?: FeatureContext;
  timeoutMs?: number;
  action?: { label: string; onClick: (toast: ToastHandle) => void } | undefined;
}

let dismissTimer: ReturnType<typeof setTimeout> | undefined;
let currentOwner: string | undefined;
let currentToken = 0;
let remainingMs = DEFAULT_TIMEOUT_MS;

type NativePopover = HTMLElement & {
  showPopover?: () => void;
  hidePopover?: () => void;
};

/**
 * The one message Aviary shows on X, with an optional button such as Undo.
 *
 * Hiding a post and muting a word each used to bring their own copy of this, parked at a different
 * height so the three wouldn't cover each other. Now there is one place to look and the newest
 * message wins.
 *
 * Lives in its own shadow root so X's stylesheets cannot reach it, and reads its colours from the
 * custom properties the theme sets on `<html>`, which do inherit through a shadow boundary.
 */
export function showFeatureToast(message: string, options: ToastOptions): ToastHandle {
  const token = ++currentToken;
  const handle: ToastHandle = {
    isCurrent: () => token === currentToken,
    update(next, update = {}) {
      if (token !== currentToken || typeof document === "undefined") return;
      render(next, { ...options, ...update, action: update.keepAction ? options.action : undefined }, handle);
    },
    dismiss() {
      if (token === currentToken) hide();
    }
  };
  if (typeof document === "undefined") {
    return handle;
  }
  currentOwner = options.owner;
  render(message, options, handle);
  return handle;
}

/**
 * Takes the message down and removes its host, so nothing survives a feature's teardown.
 *
 * Pass the owner to leave another feature's message alone. Several features tidy up on every page
 * change while they are switched off, and without this each of those passes wiped whatever message
 * was on screen.
 */
export function removeFeatureToast(owner?: string): void {
  if (owner !== undefined && owner !== currentOwner) {
    return;
  }
  stopTimer();
  currentToken += 1;
  currentOwner = undefined;
  // A feature's `destroy` runs in contexts with no document -- a worker, a unit test -- and taking
  // down a toast that could never have been shown is not an error worth throwing out of teardown.
  if (typeof document === "undefined") {
    return;
  }
  hide();
  document.getElementById(TOAST_HOST_ID)?.remove();
}

function render(message: string, options: Omit<ToastOptions, "owner">, handle: ToastHandle): void {
  const shadow = ensureHost(options.ctx);
  const host = document.getElementById(TOAST_HOST_ID);
  if (host && options.ctx) {
    // The page-level reduced-motion class cannot cross into this shadow tree.
    host.dataset.avMotion = prefersReducedMotion(options.ctx) ? "reduce" : "full";
  }
  const card = shadow.querySelector<HTMLElement>(".av-ftoast");
  const text = shadow.querySelector<HTMLElement>(".av-ftoast-text");
  if (!card || !text) {
    return;
  }

  text.textContent = isolateHandles(message, resolveToastDirection(options.ctx));
  card.dataset.tone = options.tone ?? "info";
  shadow.querySelector(".av-ftoast-action")?.remove();
  const { action } = options;
  if (action) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "av-ftoast-action";
    button.textContent = action.label;
    button.addEventListener("click", () => {
      button.disabled = true;
      // The result replaces this message, so it must not time out while the work is still running.
      stopTimer();
      action.onClick(handle);
    });
    card.append(button);
  }

  card.classList.add("is-open");
  try {
    if (!card.matches(":popover-open")) {
      (card as NativePopover).showPopover?.();
    }
  } catch {
    // Chrome 111-113 sits below Popover API (114); the class state remains a safe fallback
    // for older browsers and embedded test hosts that lack the methods or :popover-open.
  }
  remainingMs = options.timeoutMs ?? (action ? ACTION_TIMEOUT_MS : DEFAULT_TIMEOUT_MS);
  startTimer();
}

function startTimer(): void {
  stopTimer();
  dismissTimer = setTimeout(hide, remainingMs);
}

function stopTimer(): void {
  if (dismissTimer !== undefined) {
    clearTimeout(dismissTimer);
    dismissTimer = undefined;
  }
}

function hide(): void {
  stopTimer();
  const card = document
    .getElementById(TOAST_HOST_ID)
    ?.shadowRoot?.querySelector<HTMLElement>(".av-ftoast");
  if (!card) return;
  card.classList.remove("is-open");
  try {
    (card as NativePopover).hidePopover?.();
  } catch {
    // Keep teardown best-effort if a host removes the popover implementation mid-toast.
  }
}

function prefersReducedMotion(ctx: FeatureContext): boolean {
  if (ctx.settings.accessibility.reduceMotion === "always") return true;
  if (ctx.settings.accessibility.reduceMotion === "never") return false;
  return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

function resolveToastDirection(ctx?: FeatureContext): "ltr" | "rtl" {
  const locale = ctx?.settings?.i18n?.locale;
  if (locale && locale !== "auto") return localeDirection(locale);
  return document.documentElement.dir === "rtl" ? "rtl" : "ltr";
}

function ensureHost(ctx?: FeatureContext): ShadowRoot {
  const existing = document.getElementById(TOAST_HOST_ID);
  if (existing?.shadowRoot) {
    existing.dir = resolveToastDirection(ctx);
    return existing.shadowRoot;
  }

  const host = document.createElement("div");
  host.id = TOAST_HOST_ID;
  host.dataset.avOwned = "true";
  host.dir = resolveToastDirection(ctx);
  document.documentElement.append(host);

  const shadow = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = TOAST_CSS;

  const card = document.createElement("div");
  card.className = "av-ftoast";
  card.setAttribute("popover", "manual");
  card.setAttribute("role", "status");
  card.setAttribute("aria-live", "polite");
  // Someone reading the message or reaching for its button is given the time to do it.
  for (const type of ["pointerenter", "focusin"]) card.addEventListener(type, stopTimer);
  for (const type of ["pointerleave", "focusout"]) {
    card.addEventListener(type, () => {
      const busy = card.querySelector<HTMLButtonElement>(".av-ftoast-action")?.disabled === true;
      if (card.classList.contains("is-open") && !busy) startTimer();
    });
  }

  const text = document.createElement("span");
  text.className = "av-ftoast-text";

  card.append(text);
  shadow.append(style, card);
  return shadow;
}

const TOAST_CSS = `
:host {
  direction: ltr;
}

:host([dir="rtl"]) {
  direction: rtl;
}

.av-ftoast {
  box-sizing: border-box;
  position: fixed;
  inset: auto;
  inset-inline-end: 16px;
  bottom: 88px;
  margin: 0;
  display: flex;
  /* A short message keeps its button beside it. A long one takes the whole width instead. */
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 2px 12px;
  max-width: min(360px, calc(100vw - 32px));
  min-height: 48px;
  padding: 8px 14px;
  border: 1px solid var(--av-border, rgb(47, 51, 54));
  border-radius: 10px;
  background: var(--av-surface-raised, rgb(22, 24, 28));
  color: var(--av-text, rgb(239, 243, 244));
  font-weight: 500;
  font-size: 14px;
  line-height: 1.4;
  font-family: TwitterChirp, Inter, ui-sans-serif, system-ui, sans-serif;
  box-shadow: var(--av-floating-shadow, 0 8px 24px rgba(0, 0, 0, 0.34));
  opacity: 0;
  pointer-events: none;
  transform: translateY(8px);
  transition: opacity 150ms ease, transform 150ms ease;
}

.av-ftoast:not(.is-open):not(:popover-open) {
  display: none;
}

/* The wording says what failed. The mark only makes it quicker to spot. */
.av-ftoast[data-tone="error"] .av-ftoast-text::before {
  content: "!";
  content: "!" / "";
  position: absolute;
  inset-inline-start: 0;
  top: 0;
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--av-danger, rgb(255, 130, 140)) 20%, transparent);
  color: var(--av-danger, rgb(255, 130, 140));
  font-weight: 700;
  line-height: 1;
}

.av-ftoast.is-open,
.av-ftoast:popover-open {
  opacity: 1;
  pointer-events: auto;
  transform: translateY(0);
}

@starting-style {
  .av-ftoast:popover-open {
    opacity: 0;
    transform: translateY(8px);
  }
}

.av-ftoast-text {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  overflow-wrap: anywhere;
}

.av-ftoast[data-tone="error"] .av-ftoast-text {
  padding-inline-start: 30px;
}

.av-ftoast-action {
  appearance: none;
  flex: 0 0 auto;
  min-height: 32px;
  margin-inline-end: -6px;
  padding: 4px 10px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--av-accent, rgb(77, 211, 208));
  font-family: inherit;
  font-size: 14px;
  font-weight: 700;
  line-height: 1.2;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.av-ftoast-action:hover:not(:disabled) {
  background: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 14%, transparent);
}

.av-ftoast-action:active:not(:disabled) {
  background: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 24%, transparent);
}

.av-ftoast-action:focus-visible {
  outline: 2px solid var(--av-accent, rgb(77, 211, 208));
  outline-offset: 1px;
}

.av-ftoast-action:disabled {
  color: var(--av-muted, rgb(132, 139, 145));
  cursor: progress;
}

:host([data-av-motion="reduce"]) .av-ftoast,
:host([data-av-motion="reduce"]) .av-ftoast-action {
  transition: none;
  transform: none;
}

@media (pointer: coarse) {
  .av-ftoast-action {
    min-width: 44px;
    min-height: 44px;
  }
}

@media (max-width: 520px) {
  .av-ftoast {
    inset-inline: 12px;
    max-width: none;
    bottom: calc(72px + env(safe-area-inset-bottom, 0px));
  }
}

@media (forced-colors: active) {
  .av-ftoast {
    background: Canvas;
    color: CanvasText;
    border: 1px solid CanvasText;
  }
  .av-ftoast[data-tone="error"] .av-ftoast-text::before {
    border: 1px solid CanvasText;
    background: Canvas;
    color: CanvasText;
  }
  .av-ftoast-action {
    border-color: ButtonBorder;
    background: ButtonFace;
    color: ButtonText;
  }
  .av-ftoast-action:disabled {
    border-color: GrayText;
    color: GrayText;
  }
  .av-ftoast-action:focus-visible {
    outline: 2px solid Highlight;
  }
}
`;
