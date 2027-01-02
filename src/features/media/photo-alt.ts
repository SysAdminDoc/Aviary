import { isRewrittenXClient } from "../../platform/x-dom-adapter.ts";
import { quotedPost } from "./extract.ts";

/**
 * Whether a post's own photos carry alt text, as X's rebuilt client shows it (signed-in capture,
 * 2026-12-24). A described photo has an ALT button beside its link, `button[aria-haspopup="dialog"]
 * [aria-describedby]`, next to a hidden "read image description" span. An undescribed photo has no
 * such button. Its `alt="Image"` is X's localized default and is never read as evidence on its own.
 *
 * The older client draws no ALT button (signed-in probe, 2027-01-02). There a described photo's own
 * `alt` is its description and an undescribed one keeps the default. The default is translated, so
 * the older client's photos are judged only on an English page and left unjudged elsewhere, never
 * all called undescribed.
 */
const PHOTO = '[data-testid="tweetPhoto"] img[src*="pbs.twimg.com/media"]';
const ALT_BUTTON = 'button[aria-haspopup="dialog"][aria-describedby]';
const ATTACHMENTS = '[id$="-attachments"]';
const DEFAULT_ALT = "Image";

export interface PhotoAlt {
  photo: HTMLImageElement;
  described: boolean;
}

/** One entry per photo the post itself carries; a quoted post's photos belong to its author. */
export function photoAltStates(article: Element): PhotoAlt[] {
  const quote = quotedPost(article);
  const photos = Array.from(article.querySelectorAll<HTMLImageElement>(PHOTO)).filter(
    (photo) => !quote?.contains(photo)
  );
  if (photos.length === 0) return [];
  const doc = article.ownerDocument;
  if (!isRewrittenXClient(doc)) {
    if (!/^en\b/i.test(doc.documentElement.lang)) return [];
    return photos.map((photo) => {
      const alt = photo.getAttribute("alt")?.trim() ?? "";
      return { photo, described: alt !== "" && alt !== DEFAULT_ALT };
    });
  }
  return photos.map((photo) => {
    const boundary = photo.closest(ATTACHMENTS) ?? article;
    // The button sits beside the photo's link, so widen to the largest box that still holds this
    // one photo, never past the post's attachments.
    let slot: Element = photo.parentElement ?? photo;
    while (
      slot.parentElement &&
      slot !== boundary &&
      slot.parentElement !== boundary &&
      slot.parentElement.querySelectorAll(PHOTO).length === 1
    ) {
      slot = slot.parentElement;
    }
    const scope =
      slot.parentElement === boundary && boundary.querySelectorAll(PHOTO).length === 1 ? boundary : slot;
    return { photo, described: scope.querySelector(ALT_BUTTON) !== null };
  });
}

/** True when any of the post's own photos lacks a description, null when it has no photo. */
export function postAltMissing(article: Element): boolean | null {
  const states = photoAltStates(article);
  return states.length === 0 ? null : states.some((state) => !state.described);
}

const BADGE_ATTR = "data-av-alt-missing";
const HOST_ATTR = "data-av-alt-host";

/**
 * Labels each undescribed photo "No description". The label goes after the photo's link rather
 * than inside it: X names the link "Image", which would hide anything inside from a screen reader.
 */
export function syncAltBadges(root: ParentNode, enabled: boolean, label: string): void {
  if (!enabled) {
    clearAltBadges();
    return;
  }
  const posts = root instanceof Element && root.matches('article[data-testid="tweet"]')
    ? [root]
    : Array.from(root.querySelectorAll('article[data-testid="tweet"]'));
  for (const post of posts) {
    for (const { photo, described } of photoAltStates(post)) {
      const link = photo.closest("a");
      const host = link?.parentElement ?? photo.parentElement;
      if (!host) continue;
      const existing = host.querySelector(`:scope > [${BADGE_ATTR}]`);
      if (described) {
        existing?.remove();
        continue;
      }
      if (existing) {
        if (existing.textContent !== label) existing.textContent = label;
        continue;
      }
      const badge = document.createElement("span");
      badge.setAttribute(BADGE_ATTR, "");
      badge.setAttribute("role", "note");
      badge.textContent = label;
      if (getComputedStyle(host).position === "static") host.setAttribute(HOST_ATTR, "");
      if (link && link.parentElement === host) link.after(badge);
      else host.append(badge);
    }
  }
}

export function clearAltBadges(): void {
  for (const badge of Array.from(document.querySelectorAll(`[${BADGE_ATTR}]`))) badge.remove();
  for (const host of Array.from(document.querySelectorAll(`[${HOST_ATTR}]`))) host.removeAttribute(HOST_ATTR);
}

export const ALT_BADGE_CSS = `
[${HOST_ATTR}] { position: relative; }
[${BADGE_ATTR}] {
  position: absolute;
  inset-inline-start: 8px;
  inset-block-end: 8px;
  z-index: 1;
  padding: 2px 6px;
  border-radius: 4px;
  background: rgb(0 0 0 / 0.78);
  color: #fff;
  font: 600 12px/1.4 system-ui, sans-serif;
  pointer-events: none;
}`;
