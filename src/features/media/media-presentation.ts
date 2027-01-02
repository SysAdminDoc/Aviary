import type { FeatureContext, FeatureModule } from "../registry.ts";
import { ft } from "../core/feature-i18n.ts";
import { ALT_BADGE_CSS, clearAltBadges, syncAltBadges } from "./photo-alt.ts";

const STYLE_ID = "av-media-presentation";

/**
 * Media layout only.
 *
 * This module also carried a `media.sensitive` mode (default / reveal / blur / hide) until
 * v1.13.0. None of its rules could tell sensitive media apart from any other media -- they
 * matched every `tweetPhoto` and video in the timeline -- so "blur" smeared the whole timeline
 * and read as images failing to load. Scoping them needs a capture containing sensitive media,
 * and neither 2026-05-19 capture held a single instance.
 *
 * Rather than keep a control that could not do what it was named for, Aviary now leaves sensitive
 * media entirely to X, whose own filter is the one thing here that actually knows which posts are
 * sensitive. Roadmap_Blocked.md records what a capture would unblock.
 */
function altBadgeLabel(ctx: FeatureContext): string {
  return ctx.settings.media.altBadge === true ? ft(ctx, "No description") : "";
}

export const mediaPresentationFeature: FeatureModule = {
  id: "media.presentation",
  title: "Media presentation",
  category: "media",

  init(ctx) {
    ensurePresentationStyle();
    applyPresentationClasses(ctx);
    syncCarousels(ctx, document);
    syncAltBadges(document, ctx.settings.media.altBadge === true, altBadgeLabel(ctx));
    ctx.diagnostics.info("Media presentation initialized", {
      layout: ctx.settings.media.layout
    });
  },

  apply(ctx, root) {
    ensurePresentationStyle();
    applyPresentationClasses(ctx);
    syncCarousels(ctx, root ?? document);
    syncAltBadges(root ?? document, ctx.settings.media.altBadge === true, altBadgeLabel(ctx));
  },

  destroy(ctx) {
    document.getElementById(STYLE_ID)?.remove();
    clearLayoutClasses();
    unmarkCarousels();
    clearAltBadges();
    ctx.diagnostics.info("Media presentation destroyed");
  }
};

/**
 * X's rebuilt client (2026-12-16) shows a post's photos as one horizontal carousel: a flex
 * scroller marked `data-scroll-fade`, one slide per photo, inside a box whose height comes from an
 * inline `padding-bottom`. No stylesheet rule can reach that box without guessing at X's nesting,
 * so the scroller, the box, the layer between them and the scroller's bleed wrapper are marked
 * here and the layouts below restyle the marked elements. The legacy client has no such scroller,
 * so nothing is marked there and its rules are unchanged.
 */
const CAROUSEL_ATTR = "data-av-carousel";
const CAROUSEL_BOX_ATTR = "data-av-carousel-box";
const CAROUSEL_LAYER_ATTR = "data-av-carousel-layer";
const CAROUSEL_BLEED_ATTR = "data-av-carousel-bleed";
const CAROUSEL_OVERFLOW_ATTR = "data-av-carousel-overflow";
const CAROUSEL_EXPANDED_ATTR = "data-av-carousel-expanded";
const CAROUSEL_MORE_ATTR = "data-av-carousel-more";
const CAROUSEL_FOCUS_ATTR = "data-av-carousel-focus";
const CAROUSEL_ATTRS = [
  CAROUSEL_ATTR,
  CAROUSEL_BOX_ATTR,
  CAROUSEL_LAYER_ATTR,
  CAROUSEL_BLEED_ATTR,
  CAROUSEL_OVERFLOW_ATTR,
  CAROUSEL_EXPANDED_ATTR
];
const CAROUSEL_MEDIA_SELECTOR =
  '[data-testid="tweetPhoto"], [data-testid="videoComponent"], [data-testid="videoPlayer"], video';
const BORROWED_HOST =
  '[data-testid="quoteTweet"], [aria-labelledby="quoted"], div[role="link"][tabindex="0"], [data-av-conversation-role="reply"]';

function moreButtonAriaLabel(ctx: FeatureContext, hiddenCount: number, expanded: boolean): string {
  if (expanded) return ft(ctx, "Show fewer media items");
  if (hiddenCount === 1) return ft(ctx, "Show 1 more media item");
  return ft(ctx, "Show {count} more media items").replace("{count}", () => String(hiddenCount));
}

function focusRevealedSlide(scroller: HTMLElement): void {
  const revealed = scroller.children[4];
  if (!(revealed instanceof HTMLElement)) {
    if (!scroller.hasAttribute("tabindex")) {
      scroller.setAttribute("tabindex", "-1");
      scroller.setAttribute(CAROUSEL_FOCUS_ATTR, "1");
    }
    scroller.focus({ preventScroll: true });
    return;
  }
  const focusable = revealed.querySelector<HTMLElement>(
    'a[href], button:not([disabled]), video[controls], [tabindex]:not([tabindex="-1"])'
  );
  if (focusable) {
    focusable.focus({ preventScroll: true });
    return;
  }
  if (!revealed.hasAttribute("tabindex")) {
    revealed.setAttribute("tabindex", "-1");
    revealed.setAttribute(CAROUSEL_FOCUS_ATTR, "1");
  }
  revealed.focus({ preventScroll: true });
}

function syncCarousels(ctx: FeatureContext, root: ParentNode): void {
  if (ctx.settings.media.layout === "default") {
    unmarkCarousels();
    return;
  }
  for (const scroller of Array.from(
    root.querySelectorAll<HTMLElement>('article[data-testid="tweet"] [data-scroll-fade]')
  )) {
    if (scroller.hasAttribute(CAROUSEL_ATTR) || scroller.closest(BORROWED_HOST)) continue;
    const slides = scroller.children.length;
    if (slides < 2 || !scroller.querySelector(CAROUSEL_MEDIA_SELECTOR)) continue;
    const post = scroller.closest('article[data-testid="tweet"]');
    let layer: HTMLElement = scroller;
    let box: HTMLElement | null = null;
    for (let node = scroller.parentElement; node && node !== post; node = node.parentElement) {
      if (node.style.paddingBottom) {
        box = node;
        break;
      }
      layer = node;
    }
    if (!box) continue;
    scroller.setAttribute(CAROUSEL_ATTR, String(Math.min(slides, 4)));
    box.setAttribute(CAROUSEL_BOX_ATTR, "");
    if (layer !== scroller) layer.setAttribute(CAROUSEL_LAYER_ATTR, "");
    const bleed = scroller.parentElement;
    if (bleed && bleed !== box && bleed !== layer) bleed.setAttribute(CAROUSEL_BLEED_ATTR, "");

    if (slides > 4) {
      const hiddenCount = slides - 4;
      scroller.setAttribute(CAROUSEL_OVERFLOW_ATTR, String(hiddenCount));
      box.setAttribute(CAROUSEL_OVERFLOW_ATTR, String(hiddenCount));
      const button = document.createElement("button");
      button.type = "button";
      button.className = "av-carousel-more";
      button.setAttribute(CAROUSEL_MORE_ATTR, "1");
      button.setAttribute("data-av-ui", "1");
      button.setAttribute("aria-expanded", "false");
      button.textContent = `+${hiddenCount}`;
      button.setAttribute("aria-label", moreButtonAriaLabel(ctx, hiddenCount, false));
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const expanded = !scroller.hasAttribute(CAROUSEL_EXPANDED_ATTR);
        if (expanded) {
          scroller.setAttribute(CAROUSEL_EXPANDED_ATTR, "1");
          box.setAttribute(CAROUSEL_EXPANDED_ATTR, "1");
          if (layer !== scroller) layer.setAttribute(CAROUSEL_EXPANDED_ATTR, "1");
          button.setAttribute("aria-expanded", "true");
          button.textContent = ft(ctx, "Show fewer");
          button.setAttribute("aria-label", moreButtonAriaLabel(ctx, hiddenCount, true));
          focusRevealedSlide(scroller);
        } else {
          scroller.removeAttribute(CAROUSEL_EXPANDED_ATTR);
          box.removeAttribute(CAROUSEL_EXPANDED_ATTR);
          layer.removeAttribute(CAROUSEL_EXPANDED_ATTR);
          button.setAttribute("aria-expanded", "false");
          button.textContent = `+${hiddenCount}`;
          button.setAttribute("aria-label", moreButtonAriaLabel(ctx, hiddenCount, false));
        }
      });
      box.append(button);
    }
  }
}

function unmarkCarousels(): void {
  for (const button of Array.from(document.querySelectorAll(`[${CAROUSEL_MORE_ATTR}]`))) {
    button.remove();
  }
  for (const focused of Array.from(document.querySelectorAll(`[${CAROUSEL_FOCUS_ATTR}]`))) {
    focused.removeAttribute("tabindex");
    focused.removeAttribute(CAROUSEL_FOCUS_ATTR);
  }
  const selector = CAROUSEL_ATTRS.map((name) => `[${name}]`).join(", ");
  for (const node of Array.from(document.querySelectorAll(selector))) {
    for (const name of CAROUSEL_ATTRS) node.removeAttribute(name);
  }
}

function applyPresentationClasses(ctx: FeatureContext): void {
  clearLayoutClasses();
  document.documentElement.classList.add(`av-media-layout-${ctx.settings.media.layout}`);
}

/**
 * Removed by prefix rather than from a list of names.
 *
 * The class is built from the setting, so a fourth layout added to the settings type would be
 * applied by the line above and left behind by a hardcoded removal list -- the same shape as the
 * per-item nav classes in layout/declutter.ts, which have always been cleared this way.
 */
function clearLayoutClasses(): void {
  const root = document.documentElement;
  for (const className of Array.from(root.classList)) {
    if (className.startsWith("av-media-layout-")) {
      root.classList.remove(className);
    }
  }
}

function ensurePresentationStyle(): void {
  if (document.getElementById(STYLE_ID)) {
    return;
  }
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = PRESENTATION_CSS + ALT_BADGE_CSS;
  (document.head ?? document.documentElement).append(style);
}

// `av-media-layout-default` deliberately has no rules: the default is X's own layout, untouched.
//
// Both layouts select photos by X's test id. The grid rule used to key on the English
// `aria-label="Image"` that X puts on the same element, so it did nothing in any other UI language.
//
// Both layouts below reshape the media of the post being read. They exclude a quoted post, and a
// reply under a conversation, because that media belongs to a post the reader is not on: stretched
// to the full column it buried the thread under banners. The exclusions are written as `:not()`
// rather than as a second rule that puts the values back, so X's own layout is never overridden in
// the first place and there is nothing to restore it to. The quote boundary matches the one
// `features/media/extract.ts` documents; the reply half reads the marker the theme stamps, so with
// the theme off these layouts stretch a reply as they always did.
const NOT_BORROWED =
  ':not([data-testid="quoteTweet"] *):not([aria-labelledby="quoted"] *)' +
  ':not(div[role="link"][tabindex="0"] *):not([data-av-conversation-role="reply"] *)';

const PRESENTATION_CSS = `
html.av-media-layout-stacked article[data-testid="tweet"] [data-testid="tweetPhoto"]${NOT_BORROWED} {
  display: block !important;
  width: 100% !important;
  max-width: 100% !important;
  margin: 8px 0 !important;
}

html.av-media-layout-stacked article[data-testid="tweet"] [data-testid="tweetPhoto"]${NOT_BORROWED} img {
  width: 100% !important;
  height: auto !important;
  object-fit: contain !important;
  border-radius: 12px;
}

html.av-media-layout-grid article[data-testid="tweet"] [data-testid="tweetPhoto"]${NOT_BORROWED} {
  display: grid !important;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)) !important;
  gap: 6px !important;
}

html:is(.av-media-layout-grid, .av-media-layout-stacked) [${CAROUSEL_BLEED_ATTR}] {
  margin-inline: 0 !important;
}

html:is(.av-media-layout-grid, .av-media-layout-stacked) [${CAROUSEL_ATTR}] {
  overflow: hidden !important;
  scroll-snap-type: none !important;
  padding-inline: 0 !important;
}

html.av-media-layout-grid [${CAROUSEL_BOX_ATTR}] {
  padding-bottom: 56.25% !important;
}

html.av-media-layout-grid [${CAROUSEL_BOX_ATTR}][${CAROUSEL_EXPANDED_ATTR}] {
  padding-bottom: 0 !important;
  height: auto !important;
}

html.av-media-layout-grid [${CAROUSEL_LAYER_ATTR}][${CAROUSEL_EXPANDED_ATTR}] {
  position: relative !important;
  inset: auto !important;
}

html.av-media-layout-grid [${CAROUSEL_ATTR}] {
  display: grid !important;
  grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
  grid-auto-rows: minmax(0, 1fr) !important;
  gap: 2px !important;
  height: 100% !important;
}

html.av-media-layout-grid [${CAROUSEL_ATTR}][${CAROUSEL_EXPANDED_ATTR}] {
  height: auto !important;
  grid-auto-rows: minmax(160px, auto) !important;
}

html.av-media-layout-grid [${CAROUSEL_ATTR}][${CAROUSEL_OVERFLOW_ATTR}]:not([${CAROUSEL_EXPANDED_ATTR}]) > :nth-child(n + 5) {
  display: none !important;
}

html.av-media-layout-grid [${CAROUSEL_ATTR}] > * {
  width: auto !important;
  height: auto !important;
  min-width: 0 !important;
  min-height: 0 !important;
  aspect-ratio: auto !important;
}

html.av-media-layout-grid [${CAROUSEL_ATTR}][${CAROUSEL_EXPANDED_ATTR}] > * {
  aspect-ratio: 16 / 9 !important;
}

html.av-media-layout-grid [${CAROUSEL_ATTR}] :is([data-testid="videoComponent"], [data-testid="videoPlayer"], video) {
  width: 100% !important;
  height: 100% !important;
  min-height: 120px !important;
  object-fit: contain;
}

html.av-media-layout-grid [${CAROUSEL_ATTR}="3"] > :first-child {
  grid-row: span 2;
}

.av-carousel-more {
  position: absolute;
  right: 8px;
  bottom: 8px;
  z-index: 4;
  min-height: 28px;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.35);
  background: rgba(15, 20, 25, 0.88);
  color: rgb(255, 255, 255);
  font-size: 13px;
  font-weight: 700;
  line-height: 1.2;
  cursor: pointer;
}

.av-carousel-more:focus-visible {
  outline: 2px solid var(--av-accent, rgb(77, 211, 208));
  outline-offset: 2px;
}

html.av-media-layout-grid [${CAROUSEL_BOX_ATTR}][${CAROUSEL_EXPANDED_ATTR}] .av-carousel-more {
  position: static;
  display: inline-flex;
  align-items: center;
  margin-top: 8px;
}

html.av-media-layout-stacked [${CAROUSEL_MORE_ATTR}] {
  display: none !important;
}

@media (forced-colors: active) {
  .av-carousel-more {
    background: ButtonFace;
    color: ButtonText;
    border: 1px solid ButtonText;
  }
}

html.av-media-layout-stacked [${CAROUSEL_BOX_ATTR}] {
  padding-bottom: 0 !important;
  height: auto !important;
}

html.av-media-layout-stacked [${CAROUSEL_LAYER_ATTR}] {
  position: relative !important;
  inset: auto !important;
}

html.av-media-layout-stacked [${CAROUSEL_ATTR}] {
  display: flex !important;
  flex-direction: column !important;
  height: auto !important;
  gap: 8px !important;
}

/* The theme caps a media frame at part of the viewport height, and a stack of photos needs all of
   it. The box in the selector outranks the theme's rule whichever stylesheet loads first. */
html.av-media-layout-stacked [${CAROUSEL_BOX_ATTR}] [${CAROUSEL_ATTR}] {
  max-block-size: none !important;
}

html.av-media-layout-stacked [${CAROUSEL_ATTR}] > * {
  width: 100% !important;
  height: auto !important;
}

html.av-media-layout-stacked [${CAROUSEL_ATTR}] [data-testid="tweetPhoto"] {
  margin: 0 !important;
}
`;
