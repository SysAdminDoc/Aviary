import { UI_FONT_STACK } from "../../platform/ui-font.ts";

/**
 * The small controls Aviary adds to a post, and the menus they open.
 *
 * Seven features each used to carry their own copy of "a button on a post": three font stacks, four
 * heights, some boxed, some not, two of them in capitals. Side by side in one action row they read
 * as seven different extensions. The look lives here once; a feature supplies the word and the click.
 */
const STYLE_ID = "av-post-control-style";
const SLOT_ATTR = "data-av-post-controls";
const ORDER_ATTR = "data-av-order";

export const POST_CONTROL_CLASS = "av-post-control";
export const MENU_CLASS = "av-floating";
export const MENU_ITEM_CLASS = "av-floating-item";

/** Left to right in the action row, whatever order the features happened to start in. */
export const POST_CONTROL_ORDER = {
  views: 5,
  download: 10,
  helper: 20,
  mute: 30,
  card: 40,
  save: 50,
  ai: 60
} as const;

const SHARED_OWNERS_KEY = "__AVIARY_POST_CONTROL_STYLE_OWNERS__";

type SharedGlobal = typeof globalThis & {
  [SHARED_OWNERS_KEY]?: Set<string>;
};

/**
 * One set for the whole page. The extension's panel chunk has its own copy of this module, and with
 * a set per copy, turning off the last document-start feature that used the stylesheet removed it
 * from under Copy post link and the other buttons the panel chunk draws.
 */
function styleOwners(): Set<string> {
  const g = globalThis as SharedGlobal;
  g[SHARED_OWNERS_KEY] ??= new Set<string>();
  return g[SHARED_OWNERS_KEY];
}

/** Mounts the shared stylesheet for as long as at least one feature is using it. */
export function usePostControlStyle(owner: string): void {
  styleOwners().add(owner);
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = POST_CONTROL_CSS;
  (document.head ?? document.documentElement).append(style);
}

export function releasePostControlStyle(owner: string): void {
  const owners = styleOwners();
  owners.delete(owner);
  if (owners.size === 0) document.getElementById(STYLE_ID)?.remove();
}

/**
 * Puts a control in the post's one Aviary group, creating the group on first use.
 *
 * Loose children of X's row took space from its reply, repost and like buttons one at a time. A
 * single group keeps X's own buttons at a usable width and moves to its own line as a unit when the
 * two no longer fit side by side.
 */
export function addPostControl(bar: Element, control: HTMLElement, order: number): void {
  let slot = Array.from(bar.children).find((child) => child.hasAttribute(SLOT_ATTR));
  if (!slot) {
    slot = document.createElement("div");
    slot.setAttribute(SLOT_ATTR, "1");
    // Tells the page observer this subtree is ours, so filling it never schedules another pass.
    slot.setAttribute("data-av-ui", "1");
    bar.append(slot);
  }
  control.setAttribute(ORDER_ATTR, String(order));
  const next = Array.from(slot.children).find(
    (child) => Number(child.getAttribute(ORDER_ATTR) ?? 0) > order
  );
  slot.insertBefore(control, next ?? null);
}

/** Removes a control and, when it was the last one, the group that held it. */
export function removePostControl(control: Element): void {
  const slot = control.parentElement;
  control.remove();
  if (slot?.hasAttribute(SLOT_ATTR) && slot.childElementCount === 0) slot.remove();
}

/** Opens a menu against its control: below when it fits, above when it doesn't, never off screen. */
export function placeMenu(menu: HTMLElement, trigger: Element): void {
  const at = trigger.getBoundingClientRect();
  const size = menu.getBoundingClientRect();
  // The client box, not innerWidth: that one counts the scrollbar, and the menu would slide under it.
  const { clientWidth, clientHeight } = document.documentElement;
  const alignEnd = getComputedStyle(menu).direction === "rtl";
  const left = alignEnd ? at.right - size.width : at.left;
  const below = at.bottom + 6;
  const top = below + size.height <= clientHeight - 12 ? below : at.top - size.height - 6;
  menu.style.left = `${Math.max(12, Math.min(left, clientWidth - size.width - 12))}px`;
  menu.style.top = `${Math.max(12, top)}px`;
}

/**
 * A resting outline at this strength is what makes an Aviary control read as a button among X's
 * bare icons and text. Without it a muted word beside the timestamp looked like stray text.
 */
const CONTROL_EDGE = "color-mix(in srgb, var(--av-border, rgb(47, 51, 54)) 88%, transparent)";
const CONTROL_ACCENT = "var(--av-accent, rgb(77, 211, 208))";

const POST_CONTROL_CSS = `
html[data-av-page-tone="light"] {
  --av-floating-shadow: 0 12px 28px rgba(15, 20, 25, 0.16);
}

[role="group"]:has(> [${SLOT_ATTR}]) {
  flex-wrap: wrap;
  row-gap: 4px;
}

/* Wrapping is decided on minimum widths, and X's own buttons will shrink to nothing if asked. */
[role="group"]:has(> [${SLOT_ATTR}]) > :not([${SLOT_ATTR}]) {
  min-width: 44px;
}

[${SLOT_ATTR}] {
  display: flex;
  flex: 0 1 auto;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px;
  min-width: 0;
}

.${POST_CONTROL_CLASS} {
  appearance: none;
  box-sizing: border-box;
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-width: 28px;
  min-height: 28px;
  margin: 0;
  padding: 4px 9px;
  border: 1px solid ${CONTROL_EDGE};
  border-radius: 6px;
  background: transparent;
  color: var(--av-muted, rgb(132, 139, 145));
  font-family: ${UI_FONT_STACK};
  font-size: 13px;
  font-weight: 600;
  line-height: 1.2;
  letter-spacing: normal;
  text-transform: none;
  white-space: nowrap;
  cursor: pointer;
  transition: color 150ms ease, border-color 150ms ease, background-color 150ms ease;
}

/* A leading glyph, drawn with the text colour so every state below recolours it too. */
.${POST_CONTROL_CLASS} > svg {
  flex: 0 0 auto;
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.${POST_CONTROL_CLASS}:hover:not(:disabled),
.${POST_CONTROL_CLASS}[aria-expanded="true"] {
  border-color: color-mix(in srgb, ${CONTROL_ACCENT} 55%, transparent);
  background: color-mix(in srgb, ${CONTROL_ACCENT} 12%, transparent);
  color: var(--av-text, rgb(239, 243, 244));
}

.${POST_CONTROL_CLASS}:active:not(:disabled) {
  background: color-mix(in srgb, ${CONTROL_ACCENT} 20%, transparent);
}

.${POST_CONTROL_CLASS}:focus-visible {
  outline: 2px solid ${CONTROL_ACCENT};
  outline-offset: 2px;
}

.${POST_CONTROL_CLASS}[data-tone="accent"],
.${POST_CONTROL_CLASS}[aria-pressed="true"] {
  border-color: color-mix(in srgb, ${CONTROL_ACCENT} 55%, transparent);
  color: ${CONTROL_ACCENT};
}

.${POST_CONTROL_CLASS}.is-success {
  border-color: color-mix(in srgb, var(--av-media-success, rgb(120, 200, 130)) 55%, transparent);
  color: var(--av-media-success-text, rgb(206, 240, 210));
}

.${POST_CONTROL_CLASS}.is-error {
  border-color: color-mix(in srgb, var(--av-danger, rgb(255, 130, 140)) 60%, transparent);
  color: var(--av-danger, rgb(255, 130, 140));
}

.${POST_CONTROL_CLASS}:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.${POST_CONTROL_CLASS}[aria-busy="true"] {
  cursor: progress;
}

/* A number to read, not a button: the same type as its neighbors, with nothing to press. */
.av-post-views {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  min-height: 28px;
  padding: 4px 8px;
  color: var(--av-muted, rgb(132, 139, 145));
  font-family: ${UI_FONT_STACK};
  font-size: 13px;
  font-weight: 500;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.av-post-views > :not([aria-hidden]) {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}

/* Every menu and small dialog a post control opens. */
.${MENU_CLASS} {
  box-sizing: border-box;
  position: fixed;
  inset: auto;
  margin: 0;
  max-width: calc(100vw - 24px);
  max-height: calc(100vh - 24px);
  overflow-y: auto;
  padding: 6px;
  border: 1px solid var(--av-border, rgb(47, 51, 54));
  border-radius: 10px;
  background: var(--av-surface, rgb(15, 20, 25));
  color: var(--av-text, rgb(239, 243, 244));
  box-shadow: var(--av-floating-shadow, 0 12px 32px rgba(0, 0, 0, 0.42));
  font-family: ${UI_FONT_STACK};
  font-size: 14px;
  line-height: 1.35;
}

/* The UA hides a closed popover, but the display each menu sets for its own layout outranks that. */
.${MENU_CLASS}:not(:popover-open):not(.av-popover-unavailable) {
  display: none;
}

.${MENU_CLASS}.av-popover-unavailable {
  z-index: 2147483001;
}

.${MENU_ITEM_CLASS} {
  appearance: none;
  box-sizing: border-box;
  display: block;
  width: 100%;
  min-height: 36px;
  padding: 8px 10px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--av-text, rgb(239, 243, 244));
  font-family: inherit;
  font-size: 14px;
  font-weight: 500;
  line-height: 1.35;
  text-align: start;
  overflow-wrap: anywhere;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.${MENU_ITEM_CLASS}:hover:not(:disabled) {
  background: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 12%, transparent);
}

.${MENU_ITEM_CLASS}:active:not(:disabled) {
  background: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 20%, transparent);
}

.${MENU_ITEM_CLASS}:focus-visible {
  outline: 2px solid var(--av-accent, rgb(77, 211, 208));
  outline-offset: -2px;
}

.${MENU_ITEM_CLASS}:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

html.av-reduce-motion .${POST_CONTROL_CLASS},
html.av-reduce-motion .${MENU_ITEM_CLASS} {
  transition: none;
}

@media (prefers-reduced-motion: reduce) {
  html:not(.av-motion-allow) .${POST_CONTROL_CLASS},
  html:not(.av-motion-allow) .${MENU_ITEM_CLASS} {
    transition: none;
  }
}

@media (hover: none), (pointer: coarse) {
  .${POST_CONTROL_CLASS} {
    min-width: 44px;
    min-height: 44px;
    padding: 8px 10px;
  }
  .${MENU_ITEM_CLASS} {
    min-height: 44px;
  }
}

@media (max-width: 520px) {
  [${SLOT_ATTR}] {
    flex: 1 0 100%;
  }
}

@media (forced-colors: active) {
  .${POST_CONTROL_CLASS},
  .${MENU_ITEM_CLASS} {
    border: 1px solid ButtonBorder;
    background: ButtonFace;
    color: ButtonText;
  }
  .${POST_CONTROL_CLASS}[aria-expanded="true"],
  .${POST_CONTROL_CLASS}[aria-pressed="true"] {
    border-color: Highlight;
    background: Highlight;
    color: HighlightText;
    forced-color-adjust: none;
  }
  .${POST_CONTROL_CLASS}:disabled,
  .${MENU_ITEM_CLASS}:disabled {
    opacity: 1;
    border-color: GrayText;
    color: GrayText;
  }
  .${POST_CONTROL_CLASS}:focus-visible,
  .${MENU_ITEM_CLASS}:focus-visible {
    outline: 2px solid Highlight;
  }
  .${MENU_CLASS} {
    border: 1px solid CanvasText;
    background: Canvas;
    color: CanvasText;
    box-shadow: none;
  }
}
`;
