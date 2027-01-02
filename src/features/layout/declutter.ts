import { ft } from "../core/feature-i18n.ts";
import type { FeatureContext, FeatureModule } from "../registry.ts";
import { collectArticles, readTweetId } from "../../platform/article-dom.ts";
import { PHOTO_GROK_OVERLAY_SELECTOR, POST_GROK_BUTTON_SELECTOR } from "../../platform/selectors.ts";
import { HOVER_CARD_SELECTOR, postOf } from "../../platform/x-dom-adapter.ts";
import { UI_FONT_STACK } from "../../platform/ui-font.ts";

const STYLE_ID = "av-layout-declutter";
/** Where a removed native `title` is parked so teardown can put X's own text back. */
const TITLE_STASH_ATTRIBUTE = "data-av-title";
const LONG_POST_ATTR = "data-av-long-post";
const LONG_POST_ID_ATTR = "data-av-long-post-id";
const LONG_POST_TOGGLE_ATTR = "data-av-long-post-toggle";
const LONG_POST_TABINDEX_ATTR = "data-av-long-post-tabindex";
const LONG_POST_CLAMP_PX = 240;
const LONG_POST_THRESHOLD_PX = 272;
const LONG_POST_FALLBACK_CHARS = 420;
const LONG_POST_FALLBACK_NEWLINES = 6;
const TWEET_TEXT_SELECTOR = '[data-testid="tweetText"]';
const NESTED_QUOTE_SELECTOR =
  '[data-testid="card.wrapper"], [data-testid="quoteTweet"], [data-slot="embedded-tweet-frame"], [role="link"][tabindex="0"]';
const FOCUSABLE_IN_TEXT_SELECTOR = 'a[href], button, [tabindex]';

let longPostIdCounter = 0;
let longPostSignatures = new WeakMap<Element, string>();

/**
 * Writer mode watches the composer through focus events only. Key events are banned by policy
 * (preflight and the source contracts both reject them), and they would be the wrong signal
 * anyway — focus is what says "the user is composing", whether they arrived by pointer,
 * touch or Tab.
 */
const COMPOSER_SELECTOR = [
  '[data-testid^="tweetTextarea_"]',
  '[data-testid="toolBar"]',
  '[data-testid="tweetButtonInline"]',
  '[data-testid="tweetButton"]'
].join(", ");

let writerListenersBound = false;
let writerFrame = 0;

export const layoutDeclutterFeature: FeatureModule = {
  id: "layout.declutter",
  title: "Layout declutter",
  category: "layout",

  init(ctx) {
    ensureLayoutStyle();
    applyLayoutClasses(ctx);
    if (ctx.settings.layout.collapseLongPosts === true) {
      reconcileLongPosts(ctx, document);
    } else {
      clearCollapsedLongPosts();
    }
    ctx.diagnostics.info("Layout declutter initialized");
  },

  apply(ctx, root) {
    ensureLayoutStyle();
    const becameHoverSuppressed = applyLayoutClasses(ctx);
    const scope = root instanceof Element || root instanceof Document ? root : document;
    // Runs on every mutation batch, so a hover portal or a titled control X inserts later is
    // covered without this feature holding a pointer listener of its own. Suppression is CSS plus
    // an attribute swap; nothing here reacts to the pointer, which is also why a touch-only
    // session gains no listeners.
    if (ctx.settings.layout.suppressHoverPreviews && !becameHoverSuppressed) {
      stripNativeTitles(scope);
    }
    if (ctx.settings.layout.collapseLongPosts === true) {
      longPostsCollapsedActive = true;
      reconcileLongPosts(ctx, scope);
    } else if (longPostsCollapsedActive) {
      longPostsCollapsedActive = false;
      clearCollapsedLongPosts();
    }
  },

  destroy(ctx) {
    document.getElementById(STYLE_ID)?.remove();
    if (hoverSuppressedActive) {
      restoreNativeTitles();
      hoverSuppressedActive = false;
    }
    if (longPostsCollapsedActive) {
      clearCollapsedLongPosts();
      longPostsCollapsedActive = false;
    }
    unbindWriterListeners();
    document.documentElement.classList.remove(
      "av-hide-right-sidebar",
      "av-hide-trends",
      "av-hide-follow-suggestions",
      "av-hide-home-composer",
      "av-hide-grok",
      "av-hide-live-broadcasts",
      "av-hide-chat-drawer-badge",
      "av-collapse-long-posts",
      "av-suppress-hover",
      "av-writer-mode",
      "av-writing"
    );
    for (const className of Array.from(document.documentElement.classList)) {
      if (className.startsWith("av-hide-nav-")) {
        document.documentElement.classList.remove(className);
      }
    }
    ctx.diagnostics.info("Layout declutter destroyed");
  }
};

/**
 * Removes native `title` bubbles, keeping the text so the removal is reversible.
 *
 * A `title` is the one hover surface CSS cannot reach: the bubble is drawn by the browser, not by
 * the page. The value is parked on the element rather than dropped, because turning the setting
 * off has to give X back exactly what it wrote. Nothing else about the control changes, so
 * `aria-label`, `aria-describedby`, visible text and focus treatment are all untouched.
 */
function stripNativeTitles(scope: ParentNode): void {
  const roots: Element[] = [];
  if (scope instanceof Element && scope.hasAttribute("title")) roots.push(scope);
  for (const node of Array.from(scope.querySelectorAll<HTMLElement>("[title]"))) {
    roots.push(node);
  }
  for (const node of roots) {
    const title = node.getAttribute("title");
    if (title === null || node.hasAttribute(TITLE_STASH_ATTRIBUTE)) continue;
    node.setAttribute(TITLE_STASH_ATTRIBUTE, title);
    node.removeAttribute("title");
  }
}

function restoreNativeTitles(): void {
  for (const node of Array.from(
    document.querySelectorAll<HTMLElement>(`[${TITLE_STASH_ATTRIBUTE}]`)
  )) {
    const title = node.getAttribute(TITLE_STASH_ATTRIBUTE);
    if (title !== null) node.setAttribute("title", title);
    node.removeAttribute(TITLE_STASH_ATTRIBUTE);
  }
}

let hoverSuppressedActive = false;
let longPostsCollapsedActive = false;

function applyLayoutClasses(ctx: FeatureContext): boolean {
  const root = document.documentElement;
  root.classList.toggle("av-hide-right-sidebar", ctx.settings.layout.hideRightSidebar);
  root.classList.toggle("av-hide-trends", ctx.settings.layout.hideTrends);
  root.classList.toggle("av-hide-follow-suggestions", ctx.settings.layout.hideFollowSuggestions === true);
  root.classList.toggle(
    "av-hide-home-composer",
    ctx.settings.layout.hideHomeComposer === true && ctx.route?.surface === "home"
  );
  root.classList.toggle("av-hide-grok", ctx.settings.layout.hideGrok);
  root.classList.toggle("av-hide-live-broadcasts", ctx.settings.layout.hideLiveBroadcastBar === true);
  root.classList.toggle("av-hide-chat-drawer-badge", ctx.settings.layout.hideChatDrawerBadge === true);
  root.classList.toggle("av-collapse-long-posts", ctx.settings.layout.collapseLongPosts === true);

  const suppressHover = ctx.settings.layout.suppressHoverPreviews === true;
  root.classList.toggle("av-suppress-hover", suppressHover);
  let becameHoverSuppressed = false;
  if (suppressHover && !hoverSuppressedActive) {
    hoverSuppressedActive = true;
    becameHoverSuppressed = true;
    stripNativeTitles(document);
  } else if (!suppressHover && hoverSuppressedActive) {
    hoverSuppressedActive = false;
    restoreNativeTitles();
  }

  root.classList.toggle("av-writer-mode", ctx.settings.layout.writerMode);
  if (ctx.settings.layout.writerMode) {
    bindWriterListeners();
    syncWritingClass();
  } else {
    unbindWriterListeners();
  }

  const desiredNavClasses = new Set<string>();
  for (const item of ctx.settings.layout.hideNavItems) {
    const safe = item.replace(/[^a-z0-9_-]/gi, "").toLowerCase();
    if (safe.length > 0) {
      desiredNavClasses.add(`av-hide-nav-${safe}`);
    }
  }
  if (ctx.settings.layout.hideMoneyNav === true) desiredNavClasses.add("av-hide-nav-money");
  if (ctx.settings.layout.hideCallsNav === true) desiredNavClasses.add("av-hide-nav-calls");
  if (ctx.settings.layout.hideArticlesNav === true) desiredNavClasses.add("av-hide-nav-articles");
  if (ctx.settings.layout.hideAccountSwitcher === true) desiredNavClasses.add("av-hide-nav-account-switcher");

  for (const className of Array.from(root.classList)) {
    if (className.startsWith("av-hide-nav-") && !desiredNavClasses.has(className)) {
      root.classList.remove(className);
    }
  }
  for (const className of desiredNavClasses) {
    if (!root.classList.contains(className)) {
      root.classList.add(className);
    }
  }
  return becameHoverSuppressed;
}

function isComposerNode(node: unknown): boolean {
  if (!(node instanceof Element)) {
    return false;
  }
  return node.closest(COMPOSER_SELECTOR) !== null;
}

function syncWritingClass(): void {
  const writing = isComposerNode(document.activeElement);
  document.documentElement.classList.toggle("av-writing", writing);
}

/** focusout fires before focus lands, so re-read on the next frame. */
function onFocusOut(): void {
  if (writerFrame !== 0) {
    return;
  }
  const schedule = globalThis.requestAnimationFrame ?? ((cb: FrameRequestCallback) => globalThis.setTimeout(() => cb(0), 16));
  writerFrame = schedule(() => {
    writerFrame = 0;
    syncWritingClass();
  }) as unknown as number;
}

function bindWriterListeners(): void {
  if (writerListenersBound) {
    return;
  }
  document.addEventListener("focusin", syncWritingClass, true);
  document.addEventListener("focusout", onFocusOut, true);
  writerListenersBound = true;
}

function unbindWriterListeners(): void {
  if (!writerListenersBound) {
    document.documentElement.classList.remove("av-writing");
    return;
  }
  document.removeEventListener("focusin", syncWritingClass, true);
  document.removeEventListener("focusout", onFocusOut, true);
  if (writerFrame !== 0) {
    globalThis.cancelAnimationFrame?.(writerFrame);
    writerFrame = 0;
  }
  writerListenersBound = false;
  document.documentElement.classList.remove("av-writing");
}

function ensureLayoutStyle(): void {
  if (document.getElementById(STYLE_ID)) {
    return;
  }

  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = LAYOUT_CSS;
  (document.head ?? document.documentElement).append(style);
}

function textSignature(node: Element): string {
  const raw = node.textContent ?? "";
  return `${raw.length}:${raw.slice(0, 80)}`;
}

function isTallPostBody(node: Element): boolean {
  const height = (node as HTMLElement).scrollHeight ?? 0;
  if (height > 0) {
    return height > LONG_POST_THRESHOLD_PX;
  }
  const raw = node.textContent ?? "";
  if (raw.length >= LONG_POST_FALLBACK_CHARS) return true;
  let breaks = 0;
  for (let i = 0; i < raw.length; i += 1) {
    if (raw.charCodeAt(i) === 10) {
      breaks += 1;
      if (breaks >= LONG_POST_FALLBACK_NEWLINES) return true;
    }
  }
  return false;
}

function findOwnTweetText(article: Element): Element | null {
  for (const node of Array.from(article.querySelectorAll<Element>(TWEET_TEXT_SELECTOR))) {
    // A quote in the rewritten client is an `<article>` with no test id, so ask who owns the text
    // rather than looking for the nearest post.
    if (postOf(node) !== article) continue;
    const nestedCard = node.closest(NESTED_QUOTE_SELECTOR);
    if (nestedCard && nestedCard !== article) continue;
    return node;
  }
  return null;
}

function collectClippedTabTargets(textEl: Element): HTMLElement[] {
  const containerRect = textEl.getBoundingClientRect();
  if (containerRect.height <= 0) return [];
  const foldBottom = containerRect.top + LONG_POST_CLAMP_PX;
  const clipped: HTMLElement[] = [];
  for (const focusable of Array.from(textEl.querySelectorAll<HTMLElement>(FOCUSABLE_IN_TEXT_SELECTOR))) {
    const rect = focusable.getBoundingClientRect();
    if (rect.top >= foldBottom || rect.bottom > foldBottom + 2) {
      clipped.push(focusable);
    }
  }
  return clipped;
}

function applyClippedTabTargets(targets: readonly HTMLElement[]): void {
  for (const focusable of targets) {
    if (!focusable.hasAttribute(LONG_POST_TABINDEX_ATTR)) {
      const previous = focusable.getAttribute("tabindex");
      focusable.setAttribute(LONG_POST_TABINDEX_ATTR, previous === null ? "__none__" : previous);
    }
    focusable.setAttribute("tabindex", "-1");
  }
}

function suppressClippedTabTargets(textEl: Element): void {
  applyClippedTabTargets(collectClippedTabTargets(textEl));
}

function restoreClippedTabTargets(scope: ParentNode | Element): void {
  for (const node of Array.from(scope.querySelectorAll<Element>(`[${LONG_POST_TABINDEX_ATTR}]`))) {
    const previous = node.getAttribute(LONG_POST_TABINDEX_ATTR);
    if (previous === "__none__" || previous === null) {
      node.removeAttribute("tabindex");
    } else {
      node.setAttribute("tabindex", previous);
    }
    node.removeAttribute(LONG_POST_TABINDEX_ATTR);
  }
}

function removeArticleToggleButtons(article: Element): void {
  for (const btn of Array.from(article.querySelectorAll<Element>(`[${LONG_POST_TOGGLE_ATTR}]`))) {
    if (postOf(btn) === article) {
      btn.remove();
    }
  }
}

function removeLongPostArtifacts(article: Element, textEl: Element | null): void {
  removeArticleToggleButtons(article);
  if (!textEl) return;
  restoreClippedTabTargets(textEl);
  textEl.removeAttribute(LONG_POST_ATTR);
  if (textEl.hasAttribute(LONG_POST_ID_ATTR)) {
    textEl.removeAttribute("id");
    textEl.removeAttribute(LONG_POST_ID_ATTR);
  }
  longPostSignatures.delete(textEl);
}

function clearCollapsedLongPosts(): void {
  restoreClippedTabTargets(document);
  for (const button of Array.from(document.querySelectorAll<Element>(`[${LONG_POST_TOGGLE_ATTR}]`))) {
    button.remove();
  }
  for (const node of Array.from(document.querySelectorAll<Element>(`[${LONG_POST_ATTR}]`))) {
    node.removeAttribute(LONG_POST_ATTR);
  }
  for (const node of Array.from(document.querySelectorAll<Element>(`[${LONG_POST_ID_ATTR}]`))) {
    node.removeAttribute("id");
    node.removeAttribute(LONG_POST_ID_ATTR);
  }
  longPostSignatures = new WeakMap();
}

function reconcileLongPosts(ctx: FeatureContext, scope: ParentNode): void {
  const showLabel = ft(ctx, "Show full post");
  const collapseLabel = ft(ctx, "Collapse post");
  const focalId = ctx.route?.surface === "status"
    ? /\/status\/(\d+)/.exec(ctx.route.path)?.[1]
    : undefined;

  // Phase 1: clean up unchanged/focal/stale articles and batch all height reads before DOM writes.
  const candidates: Array<{ article: Element; textEl: Element; sig: string }> = [];
  for (const article of collectArticles(scope, { includeClosest: true })) {
    const textEl = findOwnTweetText(article);
    if (!textEl) {
      // Clean up any orphaned toggle button if X recycled this article into a media-only post.
      removeArticleToggleButtons(article);
      continue;
    }

    if (focalId && readTweetId(article) === focalId) {
      if (textEl.hasAttribute(LONG_POST_ATTR) || article.querySelector(`[${LONG_POST_TOGGLE_ATTR}]`)) {
        removeLongPostArtifacts(article, textEl);
      }
      continue;
    }

    const sig = textSignature(textEl);
    const ownButtons = Array.from(article.querySelectorAll<HTMLButtonElement>(`[${LONG_POST_TOGGLE_ATTR}]`))
      .filter((btn) => postOf(btn) === article);
    const existingBtn =
      ownButtons.length === 1 && textEl.nextElementSibling === ownButtons[0]
        ? ownButtons[0]
        : null;

    if (longPostSignatures.get(textEl) === sig && existingBtn && textEl.hasAttribute(LONG_POST_ATTR)) {
      const expanded = textEl.getAttribute(LONG_POST_ATTR) === "expanded";
      existingBtn.textContent = expanded ? collapseLabel : showLabel;
      existingBtn.setAttribute("aria-expanded", expanded ? "true" : "false");
      continue;
    }

    if (textEl.hasAttribute(LONG_POST_ATTR) || ownButtons.length > 0) {
      removeLongPostArtifacts(article, textEl);
    }

    candidates.push({ article, textEl, sig });
  }

  // Batch layout height measurements before mutating attributes or inserting buttons.
  const tallCandidates = candidates.filter(({ textEl }) => isTallPostBody(textEl));
  const pendingToggleMounts: Array<{ textEl: Element; controlTargetId: string; sig: string }> = [];
  for (const { textEl, sig } of tallCandidates) {
    let controlTargetId = textEl.getAttribute("id");
    if (!controlTargetId) {
      longPostIdCounter += 1;
      controlTargetId = `av-long-post-${longPostIdCounter}`;
      textEl.setAttribute("id", controlTargetId);
      textEl.setAttribute(LONG_POST_ID_ATTR, "1");
    }
    textEl.setAttribute(LONG_POST_ATTR, "collapsed");
    longPostSignatures.set(textEl, sig);
    pendingToggleMounts.push({ textEl, controlTargetId, sig });
  }
  // Read clipped focusable rects for all newly collapsed posts in one pass before mutating
  // tabindex or inserting toggle buttons so layout is not interleaved per post.
  const clippedByMount = pendingToggleMounts.map(({ textEl }) => collectClippedTabTargets(textEl));
  for (let i = 0; i < pendingToggleMounts.length; i += 1) {
    const { textEl, controlTargetId } = pendingToggleMounts[i]!;
    applyClippedTabTargets(clippedByMount[i]!);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "av-long-post-toggle";
    button.setAttribute(LONG_POST_TOGGLE_ATTR, "1");
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-controls", controlTargetId);
    button.textContent = showLabel;
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      const currentlyCollapsed = textEl.getAttribute(LONG_POST_ATTR) !== "expanded";
      if (currentlyCollapsed) {
        textEl.setAttribute(LONG_POST_ATTR, "expanded");
        restoreClippedTabTargets(textEl);
        button.setAttribute("aria-expanded", "true");
        button.textContent = ft(ctx, "Collapse post");
      } else {
        textEl.setAttribute(LONG_POST_ATTR, "collapsed");
        suppressClippedTabTargets(textEl);
        button.setAttribute("aria-expanded", "false");
        button.textContent = ft(ctx, "Show full post");
      }
    });
    textEl.after(button);
  }
}

const LAYOUT_CSS = `
/* Hover-only surfaces. X opens a profile card or a visual tooltip when the pointer rests on a
   name, avatar or control; both are portals it inserts near the end of the body, so hiding them
   by role and test id reaches every one without this feature listening for the pointer at all.
   Click-opened menus and dialogs use different roles and are deliberately left alone. */
html.av-suppress-hover [data-testid="hoverCardParent"],
html.av-suppress-hover [role="tooltip"] {
  display: none !important;
}

/* X's rewritten client portals its hover card with Base UI. This hides it at paint time, before
   the DOM adapter labels it; a separate rule so an engine without :has() keeps the one above. */
html.av-suppress-hover ${HOVER_CARD_SELECTOR} {
  display: none !important;
}

html.av-hide-right-sidebar [data-testid="sidebarColumn"] {
  display: none !important;
}

/* X's rewritten client lays main and the rail out as two grid tracks. With the rail gone, one
   track lets main center itself (it carries mx-auto) instead of sitting in the left track. */
html.av-hide-right-sidebar [data-app-frame] div:has(> [data-testid="primaryColumn"]) {
  grid-template-columns: minmax(0, 1fr) !important;
}

/* Once the discovery rail is gone, current X leaves its 820px reading column pinned to the
   rail's old edge inside a wider main canvas. Center it on full desktop layouts so the empty
   space becomes an intentional gutter on both sides instead of a stranded right-hand void. */
@media (min-width: 1200px) {
  html.av-hide-right-sidebar main[role="main"] div:has(> [data-testid="primaryColumn"]) {
    justify-content: center !important;
  }
}

/* Current X puts a zero-height news_sidebar marker beside the visible news card and nests
   trends inside an unlabelled region. Collapse the semantic module boundaries so headings and
   empty card chrome do not survive after their rows disappear. Keep the leaf selectors as a
   compatibility path for older markup. */
html.av-hide-trends [data-testid="sidebarColumn"] div:has(> [data-testid="news_sidebar"]),
html.av-hide-trends [data-testid="sidebarColumn"] section:has(> [data-testid="news_sidebar"]),
html.av-hide-trends [data-testid="sidebarColumn"] section:has([data-testid="trend"]),
html.av-hide-trends [data-testid="news_sidebar"],
html.av-hide-trends [data-testid^="news_sidebar_article_"],
html.av-hide-trends [data-testid="trend"] {
  display: none !important;
}

html.av-hide-follow-suggestions [data-testid="sidebarColumn"] aside[role="complementary"]:has(a[href^="/i/connect_people"]),
html.av-hide-follow-suggestions [data-testid="sidebarColumn"] section:has(a[href^="/i/connect_people"]),
html.av-hide-follow-suggestions [data-testid="sidebarColumn"] [data-testid="whoToFollowSspAd"] {
  display: none !important;
}

/* Home's quick composer is the direct child of its labelled timeline shell in current X. The
   direct toolbar selector keeps the sanitized/legacy fixture covered without reaching reply
   composers on status pages. The route-aware root class is only present on Home. */
html.av-hide-home-composer [data-testid="primaryColumn"] > [data-testid="toolBar"],
html.av-hide-home-composer [data-testid="primaryColumn"] > * > *:has([data-testid^="tweetTextarea_"]) {
  display: none !important;
}

/* Collapsed by features/layout/thread-recommendations.ts, which stamps the owning
   timeline cells only after a bounded heading label matched on a conversation route. */
[data-av-thread-recommendation="1"] {
  display: none !important;
}

html.av-hide-grok [data-testid="GrokDrawer"],
html.av-hide-grok [data-testid="GrokDrawerHeader"],
html.av-hide-grok [data-testid="chat-drawer-root"],
html.av-hide-grok [data-testid="chat-drawer-main"],
html.av-hide-grok [data-testid="grokImgGen"],
html.av-hide-grok [data-testid="sidebarColumn"] aside[role="complementary"]:has(a[href*="grok.com/"]),
html.av-hide-grok [data-testid="sidebarColumn"] section:has(a[href*="grok.com/"]),
html.av-hide-grok a[href="/i/grok"],
html.av-hide-grok button[aria-label="Grok actions"],
html.av-hide-grok ${POST_GROK_BUTTON_SELECTOR},
html.av-hide-grok ${PHOTO_GROK_OVERLAY_SELECTOR} {
  display: none !important;
}

/* Writer mode: only active while focus is inside the composer, so the timeline is untouched
   the rest of the time. Nothing is display:none'd here. The surroundings recede and come
   straight back on blur, which keeps the effect reversible mid-scroll. */
html.av-writer-mode.av-writing [data-testid="sidebarColumn"],
html.av-writer-mode.av-writing [data-testid="news_sidebar"] {
  opacity: 0.12;
  pointer-events: none;
}

html.av-writer-mode.av-writing [data-testid="cellInnerDiv"] {
  opacity: 0.28;
}

html.av-writer-mode:not(.av-reduce-motion) [data-testid="sidebarColumn"],
html.av-writer-mode:not(.av-reduce-motion) [data-testid="news_sidebar"],
html.av-writer-mode:not(.av-reduce-motion) [data-testid="cellInnerDiv"] {
  transition: opacity 150ms ease;
}

html.av-writer-mode.av-writing [data-testid="cellInnerDiv"]:hover {
  opacity: 1;
}

html.av-hide-live-broadcasts [data-testid="LiveBroadcastBar"],
html.av-hide-live-broadcasts [data-testid="broadcastBar"],
html.av-hide-live-broadcasts [data-testid="spaces-bar"],
html.av-hide-live-broadcasts [data-testid="primaryColumn"] [data-testid="fleetline"] {
  display: none !important;
}

/* Collapsed Chat drawer badge only: never match buttons or unread rows inside an expanded drawer. */
html.av-hide-chat-drawer-badge [data-testid="av-chat-drawer-badge"] {
  display: none !important;
}

/* Isolated :has() rule so engines without :has() still keep the adapter-stamped rule above. */
html.av-hide-chat-drawer-badge [data-testid="DMDrawer"]:not(:has([data-testid="DMDrawerBody"])):not(:has([data-testid="conversation"])) [data-testid="badge"],
html.av-hide-chat-drawer-badge [data-testid="DMDrawer"]:not(:has([data-testid="DMDrawerBody"])):not(:has([data-testid="conversation"])) [role="status"],
html.av-hide-chat-drawer-badge [data-testid="chat-drawer-root"]:not(:has([data-testid="chat-drawer-main"])):not(:has([data-slot="xds-dock-window"])) [data-testid="badge"],
html.av-hide-chat-drawer-badge [data-testid="chat-drawer-root"]:not(:has([data-testid="chat-drawer-main"])):not(:has([data-slot="xds-dock-window"])) [role="status"] {
  display: none !important;
}

html.av-hide-nav-premium [data-testid="premium-signup-tab"],
html.av-hide-nav-home [data-testid="AppTabBar_Home_Link"],
html.av-hide-nav-explore [data-testid="AppTabBar_Explore_Link"],
html.av-hide-nav-notifications [data-testid="AppTabBar_Notifications_Link"],
html.av-hide-nav-follow [data-testid="AppTabBar_Follow_Link"],
html.av-hide-nav-messages [data-testid="AppTabBar_DirectMessage_Link"],
html.av-hide-nav-chat [data-testid="AppTabBar_DirectMessage_Link"],
html.av-hide-nav-grok a[href="/i/grok"],
html.av-hide-nav-history a[href="/i/history"],
html.av-hide-nav-studio a[href="/i/jf/creators/studio"],
html.av-hide-nav-money [data-testid="AppTabBar_Money_Link"],
html.av-hide-nav-money header[role="banner"] a[href="/i/money"],
html.av-hide-nav-money nav a[href="/i/money"],
html.av-hide-nav-money [data-app-frame-nav] a[href="/i/money"],
html.av-hide-nav-money header[role="banner"] a[href^="/i/money/"],
html.av-hide-nav-money nav a[href^="/i/money/"],
html.av-hide-nav-money [data-app-frame-nav] a[href^="/i/money/"],
html.av-hide-nav-money header[role="banner"] a[href^="/i/money?"],
html.av-hide-nav-money nav a[href^="/i/money?"],
html.av-hide-nav-money [data-app-frame-nav] a[href^="/i/money?"],
html.av-hide-nav-calls [data-testid="AppTabBar_Calls_Link"],
html.av-hide-nav-calls header[role="banner"] a[href="/i/calls"],
html.av-hide-nav-calls nav a[href="/i/calls"],
html.av-hide-nav-calls [data-app-frame-nav] a[href="/i/calls"],
html.av-hide-nav-calls header[role="banner"] a[href^="/i/calls/"],
html.av-hide-nav-calls nav a[href^="/i/calls/"],
html.av-hide-nav-calls [data-app-frame-nav] a[href^="/i/calls/"],
html.av-hide-nav-calls header[role="banner"] a[href^="/i/calls?"],
html.av-hide-nav-calls nav a[href^="/i/calls?"],
html.av-hide-nav-calls [data-app-frame-nav] a[href^="/i/calls?"],
html.av-hide-nav-calls header[role="banner"] a[href="https://call.x.com"],
html.av-hide-nav-calls nav a[href="https://call.x.com"],
html.av-hide-nav-calls [data-app-frame-nav] a[href="https://call.x.com"],
html.av-hide-nav-calls header[role="banner"] a[href^="https://call.x.com/"],
html.av-hide-nav-calls nav a[href^="https://call.x.com/"],
html.av-hide-nav-calls [data-app-frame-nav] a[href^="https://call.x.com/"],
html.av-hide-nav-calls header[role="banner"] a[href^="https://call.x.com?"],
html.av-hide-nav-calls nav a[href^="https://call.x.com?"],
html.av-hide-nav-calls [data-app-frame-nav] a[href^="https://call.x.com?"],
html.av-hide-nav-articles [data-testid="AppTabBar_Articles_Link"],
html.av-hide-nav-articles header[role="banner"] a[href="/compose/articles"],
html.av-hide-nav-articles nav a[href="/compose/articles"],
html.av-hide-nav-articles [data-app-frame-nav] a[href="/compose/articles"],
html.av-hide-nav-articles header[role="banner"] a[href="/i/articles"],
html.av-hide-nav-articles nav a[href="/i/articles"],
html.av-hide-nav-articles [data-app-frame-nav] a[href="/i/articles"],
html.av-hide-nav-articles header[role="banner"] a[href^="/i/articles/"],
html.av-hide-nav-articles nav a[href^="/i/articles/"],
html.av-hide-nav-articles [data-app-frame-nav] a[href^="/i/articles/"],
html.av-hide-nav-articles header[role="banner"] a[href^="/i/articles?"],
html.av-hide-nav-articles nav a[href^="/i/articles?"],
html.av-hide-nav-articles [data-app-frame-nav] a[href^="/i/articles?"],
html.av-hide-nav-account-switcher [data-testid="SideNav_AccountSwitcher_Button"],
html.av-hide-nav-profile [data-testid="AppTabBar_Profile_Link"],
html.av-hide-nav-more [data-testid="AppTabBar_More_Menu"] {
  display: none !important;
}

html.av-collapse-long-posts [data-av-long-post="collapsed"] {
  max-height: ${LONG_POST_CLAMP_PX}px !important;
  overflow: clip !important;
  position: relative;
  mask-image: linear-gradient(to bottom, #000 72%, transparent 100%);
  -webkit-mask-image: linear-gradient(to bottom, #000 72%, transparent 100%);
}

.av-long-post-toggle {
  display: inline-flex;
  align-items: center;
  margin-top: 6px;
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid var(--av-border, rgba(239, 243, 244, 0.28));
  background: var(--av-surface-raised, rgba(255, 255, 255, 0.08));
  color: var(--av-text, rgb(239, 243, 244));
  font-family: ${UI_FONT_STACK};
  font-size: 0.85em;
  font-weight: 600;
  line-height: 1.4;
  cursor: pointer;
  transition: border-color 150ms ease, background-color 150ms ease;
}

.av-long-post-toggle:hover {
  border-color: var(--av-accent, rgb(77, 211, 208));
  background: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 10%, var(--av-surface-raised, rgba(255, 255, 255, 0.08)));
}

.av-long-post-toggle:active {
  background: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 18%, var(--av-surface-raised, rgba(255, 255, 255, 0.08)));
}

.av-long-post-toggle:focus-visible {
  outline: 2px solid var(--av-accent, rgb(77, 211, 208));
  outline-offset: 2px;
}

html.av-reduce-motion .av-long-post-toggle {
  transition: none;
}

@media (pointer: coarse) {
  .av-long-post-toggle {
    min-height: 44px;
    padding: 8px 14px;
  }
}

@media (forced-colors: active) {
  html.av-collapse-long-posts [data-av-long-post="collapsed"] {
    mask-image: none;
    -webkit-mask-image: none;
    border-bottom: 1px dashed CanvasText;
  }
  .av-long-post-toggle {
    background: ButtonFace;
    color: ButtonText;
    border: 1px solid ButtonBorder;
  }
  .av-long-post-toggle:focus-visible {
    outline: 2px solid Highlight;
  }
}
`;
