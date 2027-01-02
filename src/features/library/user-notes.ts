import { openStore, readStored, type StorageGateway } from "../../platform/storage.ts";
import { handleFromProfileHref, normalizeHandle } from "../../platform/handles.ts";
import { mutateStored } from "../../platform/storage-lock.ts";
import type { FeatureContext, FeatureModule } from "../registry.ts";
import { ft } from "../core/feature-i18n.ts";
import { UI_FONT_STACK } from "../../platform/ui-font.ts";
import {
  MENU_CLASS,
  placeMenu,
  releasePostControlStyle,
  usePostControlStyle
} from "../core/post-control.ts";

export const USER_NOTES_KEY = "aviary.userNotes.v1";
const FEATURE_ID = "library.userNotes";
const STYLE_ID = "av-user-notes";
const BADGE_ATTR = "data-av-note-badge";
const ARTICLE_ATTR = "data-av-note-processed";

/**
 * A bounded palette rather than free-form colour: a label has to stay legible against every theme
 * Aviary ships and against X's own light and dark, which an arbitrary hex value cannot promise.
 */
export const USER_COLORS = ["amber", "rose", "violet", "sky", "green", "slate"] as const;
export type UserColor = (typeof USER_COLORS)[number];

interface UserNotesStore {
  notes: Record<string, string>;
  /** Optional colour label per handle. Absent in payloads written before this existed. */
  colors: Record<string, UserColor>;
  updatedAt: string | null;
}

let cache: UserNotesStore | undefined;
let activeStorage: StorageGateway | undefined;
/** One card for every badge on the page, filled in by whichever one is pressed. */
let noteCard: HTMLElement | undefined;
let noteCardTrigger: HTMLButtonElement | undefined;
let fallbackListeners: (() => void) | undefined;
const badgeNotes = new WeakMap<HTMLElement, { handle: string; note: string }>();

export const userNotesFeature: FeatureModule = {
  id: FEATURE_ID,
  title: "Account notes",
  category: "core",

  async init(ctx) {
    activeStorage = ctx.storage;
    ensureStyle();
    await openStore(async () => {
      cache = await load(ctx.storage);
    }, (message, detail) => ctx.diagnostics.warn(message, detail));
    decorate(ctx, document);
    ctx.diagnostics.info("User notes initialized", { count: Object.keys(getUserNotes()).length });
  },

  apply(ctx, root, addedNodes) {
    ensureStyle();
    if (!cache) {
      return;
    }
    if (!addedNodes || addedNodes.length === 0) {
      decorate(ctx, root);
      return;
    }
    for (const node of addedNodes) {
      decorate(ctx, node);
    }
  },

  destroy(ctx) {
    document.getElementById(STYLE_ID)?.remove();
    releasePostControlStyle(FEATURE_ID);
    closeNoteCard(false);
    noteCard?.remove();
    noteCard = undefined;
    noteCardTrigger = undefined;
    for (const article of Array.from(document.querySelectorAll(`[${ARTICLE_ATTR}]`))) {
      article.removeAttribute(ARTICLE_ATTR);
    }
    for (const badge of Array.from(document.querySelectorAll(`[${BADGE_ATTR}]`))) {
      badge.remove();
    }
    cache = undefined;
    activeStorage = undefined;
    ctx.diagnostics.info("User notes destroyed");
  },

  getStatus() {
    return {
      ok: true,
      message: cache ? `${Object.keys(cache.notes).length} notes` : "Notes idle"
    };
  }
};

export function getUserNotes(): Record<string, string> {
  return { ...(cache?.notes ?? {}) };
}

/** Rejects when the note didn't reach storage, and then the old one stays on screen. */
export async function setUserNote(handle: string, note: string): Promise<void> {
  const normalized = normalizeHandle(handle);
  if (!normalized) {
    return;
  }
  const trimmed = note.trim().slice(0, 280);
  await change((next) => {
    if (trimmed.length === 0) {
      delete next.notes[normalized];
    } else {
      next.notes[normalized] = trimmed;
    }
  });
}

export function getUserColors(): Record<string, UserColor> {
  return { ...(cache?.colors ?? {}) };
}

export async function setUserColor(handle: string, color: UserColor | ""): Promise<void> {
  const normalized = normalizeHandle(handle);
  if (!normalized || (color !== "" && !isUserColor(color))) {
    return;
  }
  await change((next) => {
    if (color === "") {
      delete next.colors[normalized];
    } else {
      next.colors[normalized] = color;
    }
  });
}

/** Changes what is stored under the lock. The cache follows only once the write has landed. */
async function change(apply: (next: UserNotesStore) => void): Promise<void> {
  if (!activeStorage) {
    return;
  }
  cache = await mutateStored<UserNotesStore>(
    activeStorage,
    USER_NOTES_KEY,
    { notes: {}, colors: {}, updatedAt: null },
    (stored) => {
      const next: UserNotesStore = {
        notes: { ...(stored?.notes ?? {}) },
        colors: { ...(stored?.colors ?? {}) },
        updatedAt: new Date().toISOString()
      };
      apply(next);
      return next;
    }
  );
}

/** Deletes every note, in every tab. The account colors are their own labels and stay. */
export async function clearUserNotes(): Promise<void> {
  await change((next) => {
    next.notes = {};
  });
}

async function load(storage: StorageGateway): Promise<UserNotesStore> {
  const fallback: UserNotesStore = { notes: {}, colors: {}, updatedAt: null };
  const stored = await readStored<UserNotesStore>(storage, USER_NOTES_KEY, fallback);
  const notes = stored?.notes ?? {};
  const sanitized: Record<string, string> = {};
  for (const [handle, note] of Object.entries(notes)) {
    const normalized = normalizeHandle(handle);
    if (normalized && typeof note === "string" && note.trim().length > 0) {
      sanitized[normalized] = note.slice(0, 280);
    }
  }
  const colors: Record<string, UserColor> = {};
  for (const [handle, color] of Object.entries(stored?.colors ?? {})) {
    const normalized = normalizeHandle(handle);
    if (normalized && isUserColor(color)) {
      colors[normalized] = color;
    }
  }
  return { notes: sanitized, colors, updatedAt: stored?.updatedAt ?? null };
}

export function isUserColor(value: unknown): value is UserColor {
  return typeof value === "string" && (USER_COLORS as readonly string[]).includes(value);
}

function decorate(ctx: FeatureContext, root: ParentNode | Element): void {
  if (!cache) return;
  const articles =
    root instanceof Element && root.matches('article[data-testid="tweet"]')
      ? [root]
      : Array.from(root.querySelectorAll<Element>('article[data-testid="tweet"]'));

  for (const article of articles) {
    reconcileArticle(article, ctx);
  }
}

function reconcileArticle(article: Element, ctx: FeatureContext): void {
  const handle = readHandle(article);
  const note = handle ? cache?.notes[handle] : undefined;
  const color = handle ? cache?.colors[handle] : undefined;
  const userName = article.querySelector('[data-testid="User-Name"]');
  const badges = Array.from(article.querySelectorAll(`[${BADGE_ATTR}]`));

  // A colour with no note is still a label worth showing, so either one earns a badge.
  if (!handle || (!note && !color) || !userName) {
    for (const badge of badges) {
      badge.remove();
    }
    article.setAttribute(ARTICLE_ATTR, "1");
    return;
  }

  const badge = badges.find((candidate) => userName.contains(candidate));
  for (const duplicate of badges) {
    if (duplicate !== badge) {
      duplicate.remove();
    }
  }

  // Only a badge with a note has something to open. A colour tag on its own stays plain text.
  if (badge instanceof HTMLElement && badge instanceof HTMLButtonElement === Boolean(note)) {
    updateBadge(badge, handle, note, color, ctx);
    article.setAttribute(ARTICLE_ATTR, "1");
    return;
  }

  const nextBadge = note ? createNoteButton() : document.createElement("span");
  nextBadge.setAttribute(BADGE_ATTR, "1");
  nextBadge.className = "av-note-badge";
  if (!note) nextBadge.setAttribute("role", "note");
  updateBadge(nextBadge, handle, note, color, ctx);
  if (badge) badge.replaceWith(nextBadge);
  else userName.append(nextBadge);
  article.setAttribute(ARTICLE_ATTR, "1");
}

interface NativePopoverElement {
  showPopover?: () => void;
  hidePopover?: () => void;
}

function supportsNativePopover(card: HTMLElement): boolean {
  const native = card as NativePopoverElement;
  if (typeof native.showPopover !== "function" || typeof native.hidePopover !== "function") {
    return false;
  }
  try {
    card.matches(":popover-open");
    return true;
  } catch {
    return false;
  }
}

function isNoteCardOpen(card: HTMLElement): boolean {
  if (supportsNativePopover(card)) {
    try {
      return card.matches(":popover-open");
    } catch {
      return false;
    }
  }
  return card.classList.contains("av-popover-unavailable") && !card.hidden;
}

function detachFallbackListeners(): void {
  fallbackListeners?.();
  fallbackListeners = undefined;
}

function closeNoteCard(restoreFocus: boolean): void {
  detachFallbackListeners();
  const trigger = noteCardTrigger;
  const card = noteCard;
  noteCardTrigger = undefined;
  if (trigger) {
    trigger.setAttribute("aria-expanded", "false");
  }
  if (card) {
    if (supportsNativePopover(card)) {
      try {
        if (card.matches(":popover-open")) {
          (card as NativePopoverElement).hidePopover?.();
        }
      } catch {
        // Best-effort close if a host drops popover support mid-session.
      }
    }
    card.classList.remove("av-popover-unavailable");
    card.hidden = !supportsNativePopover(card);
  }
  if (restoreFocus && trigger?.isConnected) {
    trigger.focus({ preventScroll: true });
  }
}

function openNoteCard(card: HTMLElement, button: HTMLButtonElement): void {
  noteCardTrigger = button;
  button.setAttribute("aria-expanded", "true");
  if (supportsNativePopover(card)) {
    if ("popoverTargetElement" in button && button.popoverTargetElement !== card) {
      button.popoverTargetElement = card;
    }
    card.hidden = false;
    card.classList.remove("av-popover-unavailable");
    try {
      (card as NativePopoverElement).showPopover?.();
    } catch {
      openNoteCardFallback(card, button);
    }
    placeMenu(card, button);
    return;
  }
  openNoteCardFallback(card, button);
  placeMenu(card, button);
}

function openNoteCardFallback(card: HTMLElement, button: HTMLButtonElement): void {
  detachFallbackListeners();
  card.hidden = false;
  card.classList.add("av-popover-unavailable");
  const onPointerDown = (event: Event) => {
    const target = event.target;
    if (target instanceof Node && (card.contains(target) || button.contains(target))) {
      return;
    }
    closeNoteCard(false);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeNoteCard(true);
    }
  };
  document.addEventListener("click", onPointerDown, true);
  document.addEventListener("keydown", onKeyDown, true);
  fallbackListeners = () => {
    document.removeEventListener("click", onPointerDown, true);
    document.removeEventListener("keydown", onKeyDown, true);
  };
}

/**
 * The note itself is the reason the badge exists, and until it could be pressed only a screen
 * reader or the Control Center could get at it.
 */
function createNoteButton(): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.setAttribute("aria-expanded", "false");
  const initialCard = ensureNoteCard();
  if (supportsNativePopover(initialCard) && "popoverTargetElement" in button) {
    button.popoverTargetElement = initialCard;
  }
  button.addEventListener("click", (event) => {
    // X opens the post on any click that reaches it. Naming the card as this button's target is what
    // tells the browser to announce it as open or closed, and to leave it alone when the press that
    // closes it lands here. Opening it by hand is what lets it be placed before it is first painted.
    event.stopPropagation();
    event.preventDefault();
    const entry = badgeNotes.get(button);
    const card = ensureNoteCard();
    const wasOpen = isNoteCardOpen(card);
    const sameTrigger = noteCardTrigger === button;
    if (wasOpen) closeNoteCard(false);
    if (!entry || (wasOpen && sameTrigger)) return;
    const heading = document.createElement("p");
    heading.className = "av-note-card-handle";
    heading.dir = "ltr";
    heading.textContent = `@${entry.handle}`;
    const text = document.createElement("p");
    text.className = "av-note-card-text";
    text.dir = "auto";
    text.textContent = entry.note;
    card.replaceChildren(heading, text);
    openNoteCard(card, button);
  });
  return button;
}

function ensureNoteCard(): HTMLElement {
  if (noteCard?.isConnected) return noteCard;
  const card = document.createElement("div");
  card.className = `av-note-card ${MENU_CLASS}`;
  card.setAttribute("data-av-ui", "1");
  card.setAttribute("popover", "auto");
  card.setAttribute("role", "note");
  card.hidden = !supportsNativePopover(card);
  card.addEventListener("toggle", (event) => {
    const toggle = event as Event & { newState?: string };
    if (toggle.newState === "closed" && noteCardTrigger) {
      noteCardTrigger.setAttribute("aria-expanded", "false");
      noteCardTrigger = undefined;
    }
  });
  card.addEventListener("click", (event) => event.stopPropagation());
  (document.body ?? document.documentElement).append(card);
  noteCard = card;
  return card;
}

function updateBadge(
  badge: HTMLElement,
  handle: string,
  note: string | undefined,
  color: UserColor | undefined,
  ctx: FeatureContext
): void {
  const label = note ? ft(ctx, "Note") : ft(ctx, "Tag");
  badge.textContent = label;
  badge.removeAttribute("title");
  // Colour is never the only carrier of meaning: the badge keeps its text and its label names the
  // colour, so the tag survives a screen reader and a monochrome display.
  const description = note ? `${label} @${handle}: ${note}` : `${label} @${handle}: ${color}`;
  badge.setAttribute("aria-label", description);
  if (note) badgeNotes.set(badge, { handle, note });
  else badgeNotes.delete(badge);
  if (color) {
    badge.setAttribute("data-av-note-color", color);
  } else {
    badge.removeAttribute("data-av-note-color");
  }
}

function readHandle(article: Element): string | null {
  const userName = article.querySelector('[data-testid="User-Name"]');
  // Every profile link, not only relative ones: the saved captures rewrite hrefs to absolute URLs,
  // so a relative-only selector reads every author as unknown when tested against them.
  const links = userName?.querySelectorAll("a[href]") ?? [];
  for (const link of Array.from(links)) {
    const candidate = handleFromProfileHref(link.getAttribute("href"));
    if (candidate) {
      return candidate;
    }
  }
  return null;
}

function ensureStyle(): void {
  usePostControlStyle(FEATURE_ID);
  if (document.getElementById(STYLE_ID)) {
    return;
  }
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `${NOTE_CSS}\n${COLOR_CSS}`;
  (document.head ?? document.documentElement).append(style);
}

/* One rule per palette entry rather than an inline style, so a colour cannot be injected from
   stored data and every value is one this stylesheet already knows. */
const COLOR_CSS = USER_COLORS.map((color) => {
  const tint = {
    amber: "245, 158, 11",
    rose: "244, 63, 94",
    violet: "139, 92, 246",
    sky: "56, 189, 248",
    green: "34, 197, 94",
    slate: "148, 163, 184"
  }[color];
  return `.av-note-badge[data-av-note-color="${color}"] {
  border-color: rgba(${tint}, 0.85);
  background: color-mix(in srgb, rgb(${tint}) 20%, var(--av-surface-raised, rgb(22, 24, 28)));
}`;
}).join("\n");

const NOTE_CSS = `
.av-note-badge {
  appearance: none;
  box-sizing: border-box;
  position: relative;
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  min-height: 20px;
  margin: 0;
  margin-inline-start: 6px;
  padding: 1px 7px;
  border-radius: 6px;
  /* Opaque, and deliberately so. This was an 18% accent wash straight over whatever X had behind
     it, which on X's light mode composited to near-white under near-white text: 1.08:1, an
     invisible label. Mixing any colour tint onto --av-surface-raised keeps both modes legible. */
  background: var(--av-surface-raised, rgb(22, 24, 28));
  border: 1px solid color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 52%, transparent);
  color: var(--av-text, rgb(239, 243, 244));
  font-weight: 600;
  font-size: 12px;
  line-height: 1.2;
  font-family: ${UI_FONT_STACK};
  letter-spacing: normal;
}

button.av-note-badge {
  cursor: pointer;
  transition: border-color 150ms ease;
}

/* A bigger place to press than the badge looks, so the name line keeps its height. */
button.av-note-badge::after {
  content: "";
  position: absolute;
  inset: -4px;
}

button.av-note-badge:hover {
  border-color: var(--av-accent, rgb(77, 211, 208));
}

button.av-note-badge:focus-visible {
  outline: 2px solid var(--av-accent, rgb(77, 211, 208));
  outline-offset: 1px;
}

.av-note-card {
  width: max-content;
  max-width: min(320px, calc(100vw - 24px));
  padding: 12px 14px;
}

.av-note-card-handle {
  margin: 0 0 4px;
  color: var(--av-muted, rgb(132, 139, 145));
  font-size: 12px;
  font-weight: 600;
}

.av-note-card-text {
  margin: 0;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

@media (hover: none), (pointer: coarse) {
  button.av-note-badge::after {
    inset: -12px -8px;
  }
}

html.av-reduce-motion button.av-note-badge {
  transition: none;
}

@media (forced-colors: active) {
  .av-note-badge {
    background: Canvas;
    color: CanvasText;
    border: 1px solid CanvasText;
  }
}
`;
