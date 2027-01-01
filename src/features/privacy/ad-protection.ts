import type { FeatureContext, FeatureModule, FeatureStatus } from "../registry.ts";
import type { PageBridge } from "../../platform/page-bridge.ts";
import { foldedRowCss } from "../../platform/folded-row.ts";
import {
  POST_TIME_SELECTOR,
  TIMELINE_ROW_SELECTOR,
  X_DOM_STAMP_ATTRIBUTE,
  adaptXDom,
  postOf,
  postStatusId
} from "../../platform/x-dom-adapter.ts";
import { AD_LABELS, VIDEO_AD_LINES, endsLikePromotedTrend, hasAdLabels, isPromotedTrendLine } from "./ad-labels.ts";

const STYLE_ID = "av-ad-protection";
const HIDDEN_ATTRIBUTE = "data-av-ad-hidden";
const ARTICLE_SELECTOR = 'article[data-testid="tweet"]';
const TREND_SELECTOR = '[data-testid="trend"]';
const PLACEMENT_SELECTOR = '[data-testid="placementTracking"]';
const VIDEO_SELECTOR = '[data-testid="videoPlayer"], [data-testid="videoComponent"]';
/** Where X's Grok Bot offer sends you: Grok itself, xAI, or the Premium page it names as the referrer. */
const GROK_OFFER_LINK =
  ':is(a[href*="grok.com"], a[href^="https://x.ai"], a[href*=".x.ai/"], a[href*="referring_page=grok-bot-offer"])';
const HOUSE_PROMOS = [
  'aside[aria-label="Subscribe to Premium"]',
  // The rewritten client's rail card: a section whose action links to the Premium sign-up.
  '[data-testid="sidebarColumn"] section:has(> * > a[href^="/i/premium_sign_up"])',
  '[data-testid^="super-upsell"]',
  'aside[role="complementary"]:has(a[href*="grok.com"])',
  // The Grok Bot offer, known by where it links: its rail box is an aside with no label. Stevo's
  // AI Blocklist found its return (Stevoisiak/Stevos-AI-Blocklist@9910eaf).
  '[data-testid="sidebarColumn"] aside:has(a[href*="referring_page=grok-bot-offer"])'
];
/** The same offer as a timeline prompt. A prompt that links anywhere else is X's own and stays. */
const GROK_OFFER_CELL = `[data-testid="cellInnerDiv"]:has([data-testid="inlinePrompt"] ${GROK_OFFER_LINK})`;
const HOUSE_PROMO_SELECTOR = [...HOUSE_PROMOS, GROK_OFFER_CELL].join(", ");

/** The X UI language, from the document element X itself sets. */
export function documentLanguage(): string {
  const raw = document.documentElement.getAttribute("lang") ?? "";
  return raw.trim().toLowerCase().split("-")[0] ?? "";
}

/**
 * In a language without labels the label test can never match and sponsored posts stay, silently.
 * The settings panel reads this to say so out loud.
 */
export function adLabelLanguageSupported(language = documentLanguage()): boolean {
  // An absent lang attribute is not evidence of an unsupported language; do not cry wolf.
  return language.length === 0 || hasAdLabels(language);
}

/** The older client and the countdowns; see VIDEO_AD_LINES for every other language. */
const VIDEO_AD_MARKERS = [
  /Video will play after ad/i,
  /Skip Ad(?: in \d+ seconds?)?/i,
  /Ad will end in \d+ seconds?/i
];

let hiddenPlacements = 0;
let suppressedVideoAds = 0;

let marks: PageBridge | undefined;
/** Premium offers and app sheets already dismissed, so each opening gets one click. */
let dismissedUpsells = new WeakSet<Element>();
let marksObserver: MutationObserver | undefined;

export interface AdMarkerCounts {
  native: number;
  trend: number;
  housePromo: number;
  video: number;
}

/**
 * Installs the paint-time half before storage or the feature registry can yield.
 *
 * Structural links and placement metadata are available in the same DOM insertion as the ad, so
 * modern :has() selectors can collapse those nodes in the first style calculation. The runtime
 * scanner below handles exact localized labels, counters, SPA reinsertion, and reversible opt-out.
 */
export function installEarlyAdShield(bridge?: PageBridge): void {
  if (typeof document === "undefined") return;
  document.documentElement.classList.add("av-block-ads");
  ensureStyle();
  if (bridge) readMarks(bridge);
}

export const adProtectionFeature: FeatureModule = {
  id: "privacy.adProtection",
  title: "Ad protection",
  category: "privacy",

  init(ctx) {
    ensureStyle();
    applyAdProtection(ctx, document);
  },

  apply(ctx, root, addedNodes) {
    ensureStyle();
    applyAdProtection(ctx, root, addedNodes);
  },

  destroy(ctx) {
    stopReadingMarks();
    document.documentElement.classList.remove("av-block-ads");
    clearMarked(document);
    document.getElementById(STYLE_ID)?.remove();
    hiddenPlacements = 0;
    suppressedVideoAds = 0;
    dismissedUpsells = new WeakSet();
    ctx.diagnostics.info("Ad protection destroyed");
  },

  getStatus(): FeatureStatus {
    const parts = [`${hiddenPlacements} placement${hiddenPlacements === 1 ? "" : "s"} removed`];
    if (suppressedVideoAds > 0) {
      parts.push(`${suppressedVideoAds} pre-roll${suppressedVideoAds === 1 ? "" : "s"} suppressed`);
    }
    return { ok: true, message: parts.join(" · ") };
  }
};

export function adProtectionCounters(): {
  hiddenPlacements: number;
  suppressedVideoAds: number;
} {
  return { hiddenPlacements, suppressedVideoAds };
}

/**
 * Counts only the structural markers the blocker itself trusts.
 *
 * This deliberately returns numbers rather than matched nodes or evidence strings. Selector
 * health can retain the result locally without retaining post text, handles, destination URLs,
 * response bodies, or any other account content.
 */
export function observeAdMarkers(root: ParentNode = document): AdMarkerCounts {
  const detected = detectPlacements(root);
  return {
    native: detected.native.length,
    trend: detected.trend.length,
    housePromo: detected.housePromo.length,
    video: detected.video.length
  };
}

function applyAdProtection(
  ctx: FeatureContext,
  root: ParentNode,
  addedNodes?: Element[]
): void {
  const enabled = ctx.settings.privacy.blockAds;
  document.documentElement.classList.toggle("av-block-ads", enabled);
  if (!enabled) {
    stopReadingMarks();
    clearMarked(document);
    return;
  }
  readMarks(ctx.pageBridge);
  dismissPostingUpsell();
  dismissAppSheet();

  const scopes: ParentNode[] = addedNodes && addedNodes.length > 0 ? addedNodes : [root];
  for (const scope of scopes) {
    const detected = detectPlacements(scope);
    for (const article of detected.native) {
      hidePlacement(article, isMarkedArticle(article) ? "marked" : "post");
    }
    for (const trend of detected.trend) {
      hidePlacement(trend, "trend");
    }
    for (const promo of detected.housePromo) {
      hidePlacement(promo, "house");
    }
    for (const video of detected.video) {
      hidePlacement(video, "video");
    }
    for (const video of candidates(scope, VIDEO_SELECTOR)) {
      if (!detected.video.includes(video) && video.getAttribute(HIDDEN_ATTRIBUTE) === "video") {
        video.removeAttribute(HIDDEN_ATTRIBUTE);
      }
    }
  }
}

/**
 * Hides the ads X names in its own responses, the one test that needs no label or language.
 *
 * The shared observer batches its work and can deliver after a paint, which shows the ad and then
 * collapses it. A mutation callback runs before the browser paints, so an ad a response has already
 * named is never drawn.
 */
function readMarks(bridge: PageBridge | undefined): void {
  if (marks === bridge) {
    showUnmarkedPosts();
    return;
  }
  stopReadingMarks();
  marks = bridge;
  if (!bridge) return;
  bridge.onAdMarks(hideMarkedPosts);
  marksObserver = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of Array.from(record.addedNodes)) {
        if (node instanceof Element && node.isConnected) hideMarkedIn(node);
      }
    }
  });
  marksObserver.observe(document.documentElement, { childList: true, subtree: true });
  hideMarkedPosts();
}

function stopReadingMarks(): void {
  marks?.offAdMarks(hideMarkedPosts);
  marks = undefined;
  marksObserver?.disconnect();
  marksObserver = undefined;
}

function hideMarkedPosts(): void {
  hideMarkedIn(document.documentElement);
  showUnmarkedPosts();
}

const MODAL_SURFACE = '[data-slot="xds-modal-surface"]';

/**
 * X opens a Premium offer after a post goes out, for accounts without Premium. It is a modal whose
 * own footer holds the sign-up link and a secondary "later" button, and that button is X's own way
 * to close it, so Aviary presses it once per opening (as sort-order and force-following press X's
 * own controls). A modal inside another dialog, a Premium link anywhere but the footer, or a missing
 * or disabled button leaves the modal alone. Adapted from Control Panel for Twitter's
 * `dismissPremiumUpsellModal` (https://github.com/insin/control-panel-for-twitter, d2aa335).
 */
function dismissPostingUpsell(): void {
  for (const surface of Array.from(document.querySelectorAll(`${MODAL_SURFACE}[role="dialog"][data-open]`))) {
    if (dismissedUpsells.has(surface) || surface.parentElement?.closest('[role="dialog"]')) continue;
    const actions = surface.querySelector('[data-slot="xds-modal-footer-actions"]');
    if (!actions || actions.closest(MODAL_SURFACE) !== surface) continue;
    const upgrade = actions.querySelector(':scope > a[data-slot="xds-button"][href^="/i/premium_sign_up"]');
    const later = actions.querySelector<HTMLButtonElement>(':scope > button[data-slot="xds-button"].bg-btn-secondary');
    if (!upgrade || !later || later.disabled) continue;
    dismissedUpsells.add(surface);
    later.click();
    focusAfterDismiss(surface, 30, true);
  }
}

/**
 * The phone layout covers the post and its replies with a sheet pushing X's app. It has its own
 * dismiss button, which works before the page hydrates, and pressing it lets X undo its own scroll
 * lock and inert background; hiding the sheet would leave those behind. Same selector as AdGuard's
 * rule for it (AdguardFilters 21ebefe, https://github.com/AdguardTeam/AdguardFilters).
 */
const APP_SHEET_DISMISS =
  'main > div[role="dialog"]:has(a[href^="https://m.x.com/"][href*="?launch_app_store=true"]) > button[data-dismiss-before-hydration]';

function dismissAppSheet(): void {
  for (const button of Array.from(document.querySelectorAll<HTMLButtonElement>(APP_SHEET_DISMISS))) {
    const sheet = button.parentElement;
    if (!sheet || dismissedUpsells.has(sheet) || button.disabled) continue;
    dismissedUpsells.add(sheet);
    button.click();
    focusAfterDismiss(sheet, 30, false);
  }
}

/** Once the modal has gone, focus goes back to the composer if asked, else to the main column. */
function focusAfterDismiss(surface: Element, frames: number, composerFirst: boolean): void {
  if (surface.isConnected && frames > 0) {
    requestAnimationFrame(() => focusAfterDismiss(surface, frames - 1, composerFirst));
    return;
  }
  const composer = composerFirst ? document.querySelector<HTMLElement>("[data-composer] textarea") : null;
  if (composer) {
    composer.focus({ preventScroll: true });
    return;
  }
  const main = document.querySelector<HTMLElement>("main");
  if (!main) return;
  if (!main.hasAttribute("tabindex")) {
    main.setAttribute("tabindex", "-1");
    main.addEventListener("blur", () => main.removeAttribute("tabindex"), { once: true });
  }
  main.focus({ preventScroll: true });
}

const EMBEDDED_POST_PARENT = 'article, [data-testid="quoteTweet"], [data-slot="embedded-tweet-frame"]';
/** The rewritten client's ad label has a part of its own, whatever language it's in. */
const NAMED_AD_LABEL = `[${X_DOM_STAMP_ATTRIBUTE}="placementTracking"]`;
const STATUS_LINK_SELECTOR = 'a[href*="/status/"], [data-href*="/status/"]';

function hideMarkedIn(root: Element): void {
  const links = Array.from(root.querySelectorAll(STATUS_LINK_SELECTOR));
  if (root.matches(STATUS_LINK_SELECTOR)) links.push(root);
  const articles = new Set<Element>();
  for (const link of links) {
    const id = statusId(link.getAttribute("href") ?? link.getAttribute("data-href"));
    if (!id || !marks?.adPlacement(id)) continue;
    const article = postOf(link) ?? link.querySelector("article");
    if (article) articles.add(article);
  }
  for (const article of articles) {
    // On X's rewritten client the row and the time are only known once they've been stamped.
    adaptXDom(document, [article.closest(TIMELINE_ROW_SELECTOR) ?? article]);
    if (isMarkedArticle(article)) hidePlacement(article, "marked");
  }
}

/**
 * A post X turns out to show normally too, or a row it reused for another post, comes back. Runs
 * before each pass's detection, so a row still holding an ad is hidden again in the same pass.
 */
function showUnmarkedPosts(): void {
  for (const hidden of Array.from(
    document.querySelectorAll(`[${HIDDEN_ATTRIBUTE}="marked"], [${HIDDEN_ATTRIBUTE}="post"]`)
  )) {
    const article = hidden.matches("article") ? hidden : hidden.querySelector("article");
    if (!article || !isSponsoredArticle(article)) hidden.removeAttribute(HIDDEN_ATTRIBUTE);
  }
}

function isMarkedArticle(article: Element): boolean {
  // Somebody quoting an ad has written a post of their own.
  if (article.parentElement?.closest(EMBEDDED_POST_PARENT)) return false;
  const id = marks ? articleStatusId(article) : null;
  const placement = id ? marks?.adPlacement(id) : undefined;
  // Opening an advertiser's post is asking to see it.
  if (!placement || id === statusId(location.pathname)) return false;
  return (
    placement === "ad" ||
    article.querySelector(POST_TIME_SELECTOR) === null ||
    article.querySelector(NAMED_AD_LABEL) !== null
  );
}

/** An ad has no timestamp to link from, but its photo and its view count still lead to it. */
function articleStatusId(article: Element): string | null {
  const own = postStatusId(article);
  if (own) return own;
  for (const link of Array.from(article.querySelectorAll('a[href*="/status/"]'))) {
    const nearest = link.closest('article, [data-testid="tweetText"], [data-testid="quoteTweet"], div[role="link"]');
    const id = nearest === article ? statusId(link.getAttribute("href")) : null;
    if (id) return id;
  }
  return null;
}

function statusId(path: string | null): string | null {
  return path?.match(/\/status\/(\d+)/)?.[1] ?? null;
}

function detectPlacements(root: ParentNode): {
  native: Element[];
  trend: Element[];
  housePromo: Element[];
  video: Element[];
} {
  return {
    native: candidates(root, ARTICLE_SELECTOR).filter(isSponsoredArticle),
    trend: candidates(root, TREND_SELECTOR).filter(isPromotedTrend),
    housePromo: candidates(root, HOUSE_PROMO_SELECTOR),
    video: candidates(root, VIDEO_SELECTOR).filter(containsVideoAdMarker)
  };
}

function candidates(root: ParentNode, selector: string): Element[] {
  const found = new Set<Element>();
  if (root instanceof Element) {
    try {
      if (root.matches(selector)) found.add(root);
      const ancestor = root.closest(selector);
      if (ancestor) found.add(ancestor);
    } catch {
      // A browser without :has() still gets every non-house detector below.
    }
  }
  try {
    for (const element of Array.from(root.querySelectorAll(selector))) found.add(element);
  } catch {
    // Selector support is best-effort; an unsupported house-promo selector must not stop posts.
  }
  return [...found];
}

function isSponsoredArticle(article: Element): boolean {
  if (isMarkedArticle(article)) return true;
  if (
    article.querySelector(
      'a[href*="twclid="], a[href*="ad.doubleclick.net"], a[href*="/rules-and-policies/paid-partnerships-policy"]'
    )
  ) {
    return true;
  }
  const structuralPlacement = article.querySelector(PLACEMENT_SELECTOR) !== null;
  // X's rewritten client has no `<time>`; the DOM adapter marks the permalink in its place.
  const lacksTimestamp = article.querySelector(POST_TIME_SELECTOR) === null;
  return (structuralPlacement || lacksTimestamp) && containsExactLabel(article, AD_LABELS);
}

function isPromotedTrend(trend: Element): boolean {
  // The rewritten client's trend row links with `src=promoted_trend_click` when it's paid for, in
  // every language (seen 2026-12-28); an ordinary one says `src=trend_click`.
  if (/[?&]src=promoted_trend_click(?:&|#|$)/.test(trend.getAttribute("data-href") ?? "")) return true;
  const lines = textLines(trend);
  if (lines.some(isPromotedTrendLine)) return true;
  const last = lines.at(-1);
  return (
    last !== undefined &&
    lines.length > 1 &&
    endsLikePromotedTrend(last) &&
    (trend.closest(PLACEMENT_SELECTOR) !== null || trend.querySelector(PLACEMENT_SELECTOR) !== null)
  );
}

/** What someone wrote never counts: a post can say nothing but "Ad". */
function containsExactLabel(root: Element, labels: ReadonlySet<string>): boolean {
  for (const node of Array.from(root.querySelectorAll("span, div"))) {
    if (labels.has(squash(node.textContent ?? "")) && !node.closest('[data-testid="tweetText"]')) return true;
  }
  return false;
}

function squash(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function containsVideoAdMarker(video: Element): boolean {
  return textLines(video).some(
    (line) => VIDEO_AD_LINES.has(line) || VIDEO_AD_MARKERS.some((pattern) => pattern.test(line))
  );
}

function textLines(root: Element): string[] {
  return ((root as HTMLElement).innerText || root.textContent || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function hidePlacement(element: Element, kind: "post" | "marked" | "trend" | "house" | "video"): void {
  const target =
    kind === "post" || kind === "marked" ? element.closest('[data-testid="cellInnerDiv"]') ?? element : element;
  if (target.hasAttribute(HIDDEN_ATTRIBUTE)) return;
  target.setAttribute(HIDDEN_ATTRIBUTE, kind);
  if (kind === "video") suppressedVideoAds += 1;
  else hiddenPlacements += 1;
}

function clearMarked(root: ParentNode): void {
  if (root instanceof Element && root.hasAttribute(HIDDEN_ATTRIBUTE)) {
    root.removeAttribute(HIDDEN_ATTRIBUTE);
  }
  for (const element of Array.from(root.querySelectorAll(`[${HIDDEN_ATTRIBUTE}]`))) {
    element.removeAttribute(HIDDEN_ATTRIBUTE);
  }
}

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = AD_PROTECTION_CSS;
  (document.head ?? document.documentElement).append(style);
}

const AD_ROWS = [
  `html.av-block-ads [data-testid="cellInnerDiv"]:has(${ARTICLE_SELECTOR} a[href*="twclid="])`,
  `html.av-block-ads [data-testid="cellInnerDiv"]:has(${ARTICLE_SELECTOR} a[href*="ad.doubleclick.net"])`,
  `html.av-block-ads [data-testid="cellInnerDiv"]:has(${ARTICLE_SELECTOR} a[href*="/rules-and-policies/paid-partnerships-policy"])`,
  `html.av-block-ads [data-testid="cellInnerDiv"]:has(${ARTICLE_SELECTOR} [data-testid="placementTracking"]):not(:has(${ARTICLE_SELECTOR} :is(${POST_TIME_SELECTOR})))`,
  `html.av-block-ads ${GROK_OFFER_CELL}`
];

export const AD_PROTECTION_CSS = `
html.av-block-ads [${HIDDEN_ATTRIBUTE}] {
  display: none !important;
}

/* Collapse the virtualizer cell, not just its article, so an ad cannot leave a feed-sized gap. */
${AD_ROWS.join(",\n")},
html.av-block-ads ${ARTICLE_SELECTOR}:has(a[href*="twclid="]),
html.av-block-ads ${ARTICLE_SELECTOR}:has(a[href*="ad.doubleclick.net"]),
html.av-block-ads ${ARTICLE_SELECTOR}:has(a[href*="/rules-and-policies/paid-partnerships-policy"]),
html.av-block-ads ${ARTICLE_SELECTOR}:not(:has(${POST_TIME_SELECTOR})):has([data-testid="placementTracking"]),
${HOUSE_PROMOS.map((promo) => `html.av-block-ads ${promo}`).join(",\n")} {
  display: none !important;
}

${foldedRowCss(`html.av-block-ads [${HIDDEN_ATTRIBUTE}]`, ...AD_ROWS)}
`;
