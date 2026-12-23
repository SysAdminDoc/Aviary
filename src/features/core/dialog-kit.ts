import { isolateHandles, localeDirection } from "../../platform/i18n-runtime.ts";
import type { FeatureContext } from "../registry.ts";

/**
 * The frame every Aviary dialog on the page shares: header, toolbar, labeled fields, buttons and the
 * empty state, plus the open, focus and inert handling behind them.
 *
 * Catch-up and the media gallery each carried their own copy, and the two had drifted into different
 * titles, surfaces and paddings. A dialog now supplies its content and its own layout, nothing else.
 */
const STYLE_ID = "av-dialog-kit-style";

const styleOwners = new Set<string>();

/** Mounts the shared stylesheet for as long as at least one dialog is using it. */
export function useDialogStyle(owner: string): void {
  styleOwners.add(owner);
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = DIALOG_CSS;
  (document.head ?? document.documentElement).append(style);
}

export function releaseDialogStyle(owner: string): void {
  styleOwners.delete(owner);
  if (styleOwners.size === 0) document.getElementById(STYLE_ID)?.remove();
}

/** The reader's own language decides first; "auto" follows the page. */
export function dialogDirection(ctx: FeatureContext): "ltr" | "rtl" {
  const locale = ctx.settings?.i18n?.locale;
  if (locale && locale !== "auto") return localeDirection(locale);
  return document.documentElement.dir === "rtl" ? "rtl" : "ltr";
}

/** An account's handle as this dialog should show it, or `fallback` when nobody knows whose it was. */
export function atHandle(ctx: FeatureContext, handle: string | null | undefined, fallback: string): string {
  return handle ? isolateHandles(`@${handle}`, dialogDirection(ctx)) : fallback;
}

/** What has focus right now, looking inside the Control Center's shadow root. */
export function deepActiveElement(): HTMLElement | null {
  let active: Element | null = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active instanceof HTMLElement ? active : null;
}

/**
 * Opens a mounted dialog as a modal and puts focus on the control that dismisses it. The returned
 * function undoes what the fallback did to the page; it's safe to call more than once.
 *
 * A plain `open` attribute is not a modal: it carries no dialog semantics, moves no focus, and leaves
 * the page behind it in the tab order. Both manifest floors ship showModal, so that path only runs in
 * an embedded host, but it still has to be usable rather than a trap. It gets everything a modal owes
 * the reader except Escape, which stays absent because this project registers no keyboard shortcuts
 * (`tests/source-contracts.test.mjs`). Native showModal supplies Escape everywhere it exists.
 */
export function openModal(dialog: HTMLDialogElement, focusTarget: HTMLElement): () => void {
  if (typeof dialog.showModal === "function") {
    dialog.showModal();
    focusTarget.focus({ preventScroll: true });
    return () => undefined;
  }
  dialog.setAttribute("open", "");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  // The dialog's siblings, not <body> itself. A modal opened with showModal is exempt from an inert
  // ancestor; this one is not, so inerting <body> would make the dialog inside it dead too.
  const inerted: Element[] = [];
  for (const sibling of Array.from(document.body?.children ?? [])) {
    if (sibling === dialog || sibling.hasAttribute("inert")) continue;
    sibling.setAttribute("inert", "");
    inerted.push(sibling);
  }
  focusTarget.focus({ preventScroll: true });
  return () => {
    for (const sibling of inerted.splice(0)) sibling.removeAttribute("inert");
  };
}

export interface DialogHeader {
  root: HTMLElement;
  /** Announced when it changes, because filtering a dialog changes nothing else a reader can hear. */
  summary: HTMLElement;
  close: HTMLButtonElement;
}

export function dialogHeader(
  text: { id: string; title: string; close: string; closeLabel?: string },
  onClose: () => void
): DialogHeader {
  const root = document.createElement("header");
  root.className = "av-dialog-header";
  const heading = document.createElement("div");
  heading.className = "av-dialog-heading";
  const title = document.createElement("h2");
  title.id = text.id;
  title.textContent = text.title;
  const summary = document.createElement("p");
  summary.setAttribute("role", "status");
  heading.append(title, summary);
  const close = dialogButton(text.close);
  if (text.closeLabel) close.setAttribute("aria-label", text.closeLabel);
  close.addEventListener("click", onClose);
  root.append(heading, close);
  return { root, summary, close };
}

export function dialogButton(label: string, className = ""): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className ? `av-dialog-button ${className}` : "av-dialog-button";
  button.textContent = label;
  return button;
}

/** A select under a visible label. Two selects that both read "All" don't explain themselves. */
export function dialogSelect(
  label: string,
  options: ReadonlyArray<readonly [value: string, label: string]>,
  value: string,
  onChange: (value: string) => void
): { field: HTMLElement; select: HTMLSelectElement } {
  const field = document.createElement("label");
  field.className = "av-dialog-field";
  const caption = document.createElement("span");
  caption.textContent = label;
  const select = document.createElement("select");
  select.className = "av-dialog-select";
  select.setAttribute("aria-label", label);
  for (const [optionValue, optionLabel] of options) {
    const option = document.createElement("option");
    option.value = optionValue;
    option.textContent = optionLabel;
    option.selected = optionValue === value;
    select.append(option);
  }
  select.addEventListener("change", () => onChange(select.value));
  field.append(caption, select);
  return { field, select };
}

export function dialogCheck(
  label: string,
  checked: boolean,
  onChange: (checked: boolean) => void
): HTMLElement {
  const field = document.createElement("label");
  field.className = "av-dialog-check";
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = checked;
  input.addEventListener("change", () => onChange(input.checked));
  const caption = document.createElement("span");
  caption.textContent = label;
  field.append(input, caption);
  return field;
}

/** Says what's missing and what to do about it, with the way out right there when there is one. */
export function dialogEmpty(title: string, text: string, action?: HTMLElement): HTMLElement {
  const root = document.createElement("div");
  root.className = "av-dialog-empty";
  const heading = document.createElement("strong");
  heading.textContent = title;
  const body = document.createElement("p");
  body.textContent = text;
  root.append(heading, body);
  if (action) root.append(action);
  return root;
}

export function dialogLink(label: string, href: string): HTMLAnchorElement {
  const link = document.createElement("a");
  link.className = "av-dialog-link";
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = label;
  return link;
}

/** Every focusable part of a dialog, spelled once for the normal and the forced-colors ring. */
const FOCUSABLE = ".av-dialog :is(button, select, a, input, video, audio, [tabindex])";

const DIALOG_CSS = `
.av-dialog {
  box-sizing: border-box;
  width: min(var(--av-dialog-width, 760px), calc(100vw - 40px));
  max-width: none;
  max-height: none;
  height: min(860px, calc(100vh - 48px));
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--av-border, rgb(47, 51, 54));
  border-radius: 10px;
  background: var(--av-surface, rgb(15, 20, 25));
  color: var(--av-text, rgb(239, 243, 244));
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.45);
  font-family: TwitterChirp, Inter, ui-sans-serif, system-ui, sans-serif;
  font-size: 14px;
  line-height: 1.45;
}

.av-dialog[open] {
  display: flex;
  flex-direction: column;
}

.av-dialog *,
.av-dialog *::before,
.av-dialog *::after {
  box-sizing: border-box;
}

html[data-av-page-tone="light"] .av-dialog {
  box-shadow: 0 16px 40px rgba(15, 20, 25, 0.2);
}

.av-dialog::backdrop {
  background: rgba(0, 0, 0, 0.58);
}

html[data-av-page-tone="light"] .av-dialog::backdrop {
  background: rgba(15, 20, 25, 0.36);
}

.av-dialog-header {
  display: flex;
  flex: none;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 18px 20px 14px;
}

.av-dialog-heading {
  min-width: 0;
}

.av-dialog-heading h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
  line-height: 1.3;
  overflow-wrap: anywhere;
}

.av-dialog-heading p {
  margin: 4px 0 0;
  color: var(--av-muted, rgb(132, 139, 145));
  font-size: 14px;
  line-height: 1.4;
}

.av-dialog-toolbar {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 12px;
  padding: 0 20px 14px;
  border-bottom: 1px solid var(--av-border, rgb(47, 51, 54));
}

.av-dialog-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  padding: 16px 20px 24px;
}

.av-dialog-field {
  display: grid;
  gap: 4px;
  min-width: 0;
  color: var(--av-muted, rgb(132, 139, 145));
  font-size: 13px;
  line-height: 1.35;
}

.av-dialog-button,
.av-dialog-select {
  min-height: 36px;
  border: 1px solid var(--av-border, rgb(47, 51, 54));
  border-radius: 8px;
  background: transparent;
  color: var(--av-text, rgb(239, 243, 244));
  font-family: inherit;
  font-size: 13px;
  line-height: 1.3;
  cursor: pointer;
  transition: border-color 150ms ease, background-color 150ms ease, color 150ms ease;
}

.av-dialog-button {
  flex: none;
  padding: 7px 14px;
  font-weight: 600;
}

/* Opaque, because the list a select drops down takes its background from the select itself. */
.av-dialog-select {
  min-width: 148px;
  max-width: 100%;
  padding: 7px 10px;
  background-color: var(--av-surface, rgb(15, 20, 25));
  font-weight: 500;
}

.av-dialog-button:hover:not(:disabled),
.av-dialog-select:hover:not(:disabled) {
  border-color: var(--av-accent, rgb(77, 211, 208));
  background-color: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 10%, var(--av-surface, rgb(15, 20, 25)));
}

.av-dialog-button:active:not(:disabled) {
  background-color: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 18%, var(--av-surface, rgb(15, 20, 25)));
}

.av-dialog-button:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.av-dialog-button[aria-pressed="true"] {
  border-color: var(--av-accent, rgb(77, 211, 208));
  background-color: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 14%, var(--av-surface, rgb(15, 20, 25)));
}

.av-dialog-check {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 36px;
  font-size: 13px;
  cursor: pointer;
}

.av-dialog-check input {
  flex: none;
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: var(--av-accent, rgb(77, 211, 208));
  cursor: inherit;
}

.av-dialog-link {
  border-radius: 4px;
  color: var(--av-accent, rgb(77, 211, 208));
  font-size: 13px;
  font-weight: 500;
  text-decoration: none;
}

.av-dialog-link:hover {
  text-decoration: underline;
}

.av-dialog-empty {
  display: grid;
  justify-items: center;
  gap: 6px;
  padding: 64px 16px;
  color: var(--av-muted, rgb(132, 139, 145));
  text-align: center;
}

.av-dialog-empty strong {
  color: var(--av-text, rgb(239, 243, 244));
  font-size: 16px;
  font-weight: 700;
}

.av-dialog-empty p {
  max-width: 44ch;
  margin: 0;
  text-wrap: balance;
}

.av-dialog-empty .av-dialog-button {
  margin-top: 10px;
}

${FOCUSABLE}:focus-visible {
  outline: 2px solid var(--av-accent, rgb(77, 211, 208));
  outline-offset: 2px;
}

html.av-reduce-motion .av-dialog * {
  transition: none;
}

@media (prefers-reduced-motion: reduce) {
  html:not(.av-motion-allow) .av-dialog * {
    transition: none;
  }
}

@media (hover: none), (pointer: coarse) {
  .av-dialog-button,
  .av-dialog-select,
  .av-dialog-check {
    min-height: 44px;
  }
  .av-dialog-link {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
  }
}

@media (max-width: 640px) {
  .av-dialog {
    width: 100vw;
    height: 100vh;
    height: 100dvh;
    margin: 0;
    border: 0;
    border-radius: 0;
  }
  .av-dialog-header,
  .av-dialog-toolbar,
  .av-dialog-body {
    padding-inline: 16px;
  }
  .av-dialog-field {
    flex: 1 1 136px;
  }
  .av-dialog-select {
    width: 100%;
    min-width: 0;
  }
}

@media (forced-colors: active) {
  .av-dialog {
    border: 1px solid CanvasText;
    background: Canvas;
    color: CanvasText;
    box-shadow: none;
  }
  .av-dialog :is(p, span, time, strong) {
    color: inherit;
  }
  .av-dialog-button,
  .av-dialog-select {
    border: 1px solid ButtonBorder;
    background: ButtonFace;
    color: ButtonText;
  }
  .av-dialog-button[aria-pressed="true"] {
    border-color: Highlight;
    background: Highlight;
    color: HighlightText;
    forced-color-adjust: none;
  }
  .av-dialog-button:disabled {
    border-color: GrayText;
    color: GrayText;
    opacity: 1;
  }
  .av-dialog-link {
    color: LinkText;
  }
  ${FOCUSABLE}:focus-visible {
    outline: 2px solid Highlight;
  }
}
`;
