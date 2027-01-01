import type { FeatureModule } from "../registry.ts";
import { COUNT_METRICS, type AviarySettings } from "../../platform/settings.ts";
import { conversationPosts, focalPostIndex } from "../../platform/conversation.ts";
import { detectPageColorMode, LIGHT_PAGE_VARS, THEME_PALETTE_VARS } from "../../platform/theme-palettes.ts";
import { clearHostPalette, syncHostPalette } from "./host-palette.ts";

const STYLE_ID = "av-theme-foundation";
const ACTIVE_NAV_ATTRIBUTE = "data-av-active-route";
const NAV_ITEM_ATTRIBUTE = "data-av-nav-item";
const CONVERSATION_ROLE_ATTRIBUTE = "data-av-conversation-role";
const CONVERSATION_LINE_ATTRIBUTE = "data-av-conversation-line";
const WIDE_STREAM_ATTRIBUTE = "data-av-wide-stream";
const PROFILE_HEADER_ATTRIBUTE = "data-av-profile-header";
const MEDIA_FRAME_ATTRIBUTE = "data-av-media-frame";
const MEDIA_CONTEXT_ATTRIBUTE = "data-av-media-context";
const MEDIA_ASPECT_PROPERTY = "--av-media-aspect";
const MEDIA_HOST_MAX_PROPERTY = "--av-media-host-max";
const MEDIA_VIEWPORT_MAX_PROPERTY = "--av-media-viewport-max";
const MEDIA_SELECTOR =
  '[data-testid="tweetPhoto"], [data-testid="videoPlayer"], [data-testid="videoComponent"]';
const CARD_BOUNDARY_SELECTOR = '[data-testid="card.wrapper"]';
/** X paints the connector 2px wide. Allow for device-pixel rounding, refuse anything wider. */
const CONVERSATION_LINE_MAX_WIDTH = 3;
/** Below this it is a divider or a spacer, not a connector running down the thread. */
const CONVERSATION_LINE_MIN_HEIGHT = 12;
/** How far the connector's centre may sit from the avatar's centre and still be the same gutter. */
const CONVERSATION_LINE_CENTER_TOLERANCE = 4;
/** Context stays compact; primary media is instead bounded by its aspect ratio and viewport height. */
export const CONTEXT_MEDIA_MAX_WIDTH_PX = 720;
export const MEDIA_MAX_VIEWPORT_HEIGHT_PERCENT = 72;
export const PROFILE_HEADER_MAX_WIDTH_PX = 960;
export const WIDE_COLUMN_MAX_WIDTH_PX = 1180;
/** The rewritten client's right rail at desktop widths (measured 2026-12-16). Comfortable keeps it. */
const COMFORTABLE_RAIL_WIDTH_PX = 352;
/**
 * A post's action row. X's rewritten client also gives its video player `role="group"` (with
 * `data-press-control`), and the action row's sizing rules would squeeze and space out the video.
 */
const POST_ACTION_GROUP = '[role="group"]:not([data-press-control])';
/** Aviary's own controls in that row. post-control.ts and media-buttons.ts own how they look. */
const OWN_POST_CONTROL = ":is([data-av-media-action], .av-post-control)";
export const PRIMARY_MEDIA_MAX_WIDTH_PX = 1040;
export const POST_ACTION_MAX_WIDTH_PX = 760;

let listeningForMediaResize = false;
let lastAppliedSignature: string | null = null;
let mediaFrameCache = new WeakMap<HTMLElement, HTMLElement>();
let checkedConversationLines = new WeakMap<HTMLElement, number>();

function themeApplySignature(settings: AviarySettings): string {
  const metrics = settings.appearance.countMetrics;
  const metricBits = COUNT_METRICS.map((m) => (metrics ? (metrics[m] === true ? "1" : "0") : "1")).join("");
  return [
    settings.appearance.theme,
    settings.appearance.timelineWidth,
    settings.appearance.restoreChirp ? "1" : "0",
    settings.appearance.denseMode ? "1" : "0",
    settings.appearance.hideCounts ? "1" : "0",
    metricBits,
    settings.appearance.hideBorders ? "1" : "0",
    settings.accessibility.highContrast ? "1" : "0",
    settings.accessibility.reduceMotion,
    globalThis.location?.pathname ?? "/"
  ].join("|");
}

function addedNodesAffectChrome(addedNodes: readonly Element[]): boolean {
  for (const node of addedNodes) {
    if (
      node.matches(
        '[data-testid="primaryColumn"], section[role="region"], [data-testid="UserProfileHeader_Items"], nav, header'
      ) ||
      node.closest("nav, header") !== null ||
      node.querySelector(
        '[data-testid="primaryColumn"], section[role="region"], [data-testid="UserProfileHeader_Items"], nav, header'
      ) !== null
    ) {
      return true;
    }
  }
  return false;
}

export const themeFeature: FeatureModule = {
  id: "appearance.theme",
  title: "Theme foundation",
  category: "appearance",

  init(ctx) {
    lastAppliedSignature = null;
    mediaFrameCache = new WeakMap();
    checkedConversationLines = new WeakMap();
    ensureThemeStyle();
    applyTheme(ctx.settings);
    lastAppliedSignature = themeApplySignature(ctx.settings);
    ctx.diagnostics.info("Theme foundation applied", {
      theme: ctx.settings.appearance.theme
    });
  },

  apply(ctx, _root, addedNodes) {
    ensureThemeStyle();
    const signature = themeApplySignature(ctx.settings);
    const wideUnstamped =
      ctx.settings.appearance.timelineWidth === "wide" &&
      document.querySelector(`[${WIDE_STREAM_ATTRIBUTE}]`) === null;
    if (
      addedNodes &&
      addedNodes.length > 0 &&
      lastAppliedSignature === signature &&
      !wideUnstamped &&
      !addedNodesAffectChrome(addedNodes)
    ) {
      const theme = ctx.settings.appearance.theme;
      // X adds rules to its sheet as new kinds of component mount; the mapping follows them.
      syncHostPalette(theme !== "off");
      if (theme !== "off") {
        const rolesChanged =
          document.documentElement.dataset.avSurface === "conversation"
            ? syncConversationStructure(true)
            : false;
        syncMediaStructure(true, rolesChanged ? undefined : addedNodes);
      }
      return;
    }
    applyTheme(ctx.settings);
    lastAppliedSignature = signature;
  },

  destroy(ctx) {
    lastAppliedSignature = null;
    mediaFrameCache = new WeakMap();
    checkedConversationLines = new WeakMap();
    document.getElementById(STYLE_ID)?.remove();
    for (const theme of ["dim", "lightsOut", "graphite", "plum", "midnight", "noir"]) {
      document.documentElement.classList.remove(`av-theme-${theme}`);
    }
    document.documentElement.classList.remove(
      "av-dense",
      "av-hide-counts",
      ...COUNT_METRICS.map((metric) => `av-hide-count-${metric}`),
      "av-hide-borders",
      "av-high-contrast",
      "av-reduce-motion",
      "av-motion-allow",
      "av-chirp"
    );
    delete document.documentElement.dataset.avTheme;
    delete document.documentElement.dataset.avPageTone;
    delete document.documentElement.dataset.avWidth;
    delete document.documentElement.dataset.avSurface;
    syncActiveNavigation(false);
    syncConversationStructure(false);
    syncWideStructure(false);
    syncMediaStructure(false);
    syncMediaResizeListener(false);
    clearHostPalette();
    setColorScheme(document.documentElement, undefined);
    ctx.diagnostics.info("Theme foundation destroyed");
  }
};

export function applyTheme(settings: AviarySettings): void {
  const root = document.documentElement;
  const theme = settings.appearance.theme;

  for (const value of ["dim", "lightsOut", "graphite", "plum", "midnight", "noir"]) {
    root.classList.toggle(`av-theme-${value}`, value === theme);
  }

  // The attribute is the hook for every rule that repaints X itself -- `html[data-av-theme] body`,
  // the primary column, the sidebar. With no theme chosen it must be absent entirely, or "off"
  // would still force X's background black and claim `color-scheme: dark` over its own setting.
  if (theme === "off") {
    delete root.dataset.avTheme;
    delete root.dataset.avSurface;
    if (detectPageColorMode(settings) === "light") {
      setDatasetValue(root, "avPageTone", "light");
    } else {
      delete root.dataset.avPageTone;
    }
  } else {
    delete root.dataset.avPageTone;
    setDatasetValue(root, "avTheme", theme);
    setDatasetValue(root, "avSurface", currentSurface());
  }
  syncActiveNavigation(theme === "noir");
  syncConversationStructure(theme !== "off" && root.dataset.avSurface === "conversation");
  setDatasetValue(root, "avWidth", settings.appearance.timelineWidth);
  syncWideStructure(settings.appearance.timelineWidth === "wide");
  syncMediaStructure(theme !== "off");
  syncMediaResizeListener(theme !== "off");
  syncHostPalette(theme !== "off");
  root.classList.toggle("av-chirp", settings.appearance.restoreChirp);
  root.classList.toggle("av-dense", settings.appearance.denseMode);
  root.classList.toggle("av-hide-counts", settings.appearance.hideCounts);
  // A settings object without countMetrics predates the per-metric split, and its meaning was
  // "hide all four". Absent must keep hiding what it hid, never quietly stop.
  const metrics = settings.appearance.countMetrics;
  for (const metric of COUNT_METRICS) {
    root.classList.toggle(
      `av-hide-count-${metric}`,
      settings.appearance.hideCounts && (metrics ? metrics[metric] === true : true)
    );
  }
  root.classList.toggle("av-hide-borders", settings.appearance.hideBorders);
  root.classList.toggle("av-high-contrast", settings.accessibility.highContrast);
  root.classList.toggle("av-reduce-motion", shouldReduceMotion(settings));
  root.classList.toggle("av-motion-allow", settings.accessibility.reduceMotion === "never");
  setColorScheme(root, theme === "off" ? undefined : "dark");
}

/**
 * Sets the inline `color-scheme`, and clears only what Aviary itself wrote.
 *
 * X sets `color-scheme: dark` inline on `<html>` on its own. Writing `""` unconditionally --
 * which is what "reset it" looks like -- deletes X's value along with ours and flips the page to
 * `normal`, silently overriding the user's own X setting. Measured on the 2026-05-19 capture:
 * clearing the property moves `<html>` from `dark` to `normal`, so the marker is what makes this
 * reversible rather than destructive.
 */
function setColorScheme(root: HTMLElement, value: string | undefined): void {
  if (value === undefined) {
    if (root.dataset.avColorScheme === "1") {
      root.style.colorScheme = "";
      delete root.dataset.avColorScheme;
    }
    return;
  }
  if (root.style.colorScheme !== value) root.style.colorScheme = value;
  setDatasetValue(root, "avColorScheme", "1");
}

function setDatasetValue(root: HTMLElement, key: string, value: string): void {
  if (root.dataset[key] !== value) root.dataset[key] = value;
}

function shouldReduceMotion(settings: AviarySettings): boolean {
  if (settings.accessibility.reduceMotion === "always") return true;
  if (settings.accessibility.reduceMotion === "never") return false;
  return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

function syncActiveNavigation(enabled: boolean): void {
  const currentPath = normalizePath(globalThis.location?.pathname ?? "/");
  const marked = Array.from(
    document.querySelectorAll<HTMLElement>(`[${NAV_ITEM_ATTRIBUTE}], [${ACTIVE_NAV_ATTRIBUTE}]`)
  );
  if (!enabled) {
    for (const candidate of marked) {
      candidate.removeAttribute(NAV_ITEM_ATTRIBUTE);
      candidate.removeAttribute(ACTIVE_NAV_ATTRIBUTE);
    }
    return;
  }

  const nav = document.querySelector<HTMLElement>(
    'nav:has([data-testid="AppTabBar_Home_Link"])'
  );
  const candidates = nav
    ? Array.from(nav.querySelectorAll<HTMLAnchorElement>("a[href]"))
    : Array.from(document.querySelectorAll<HTMLAnchorElement>('a[data-testid^="AppTabBar_"]'));
  const desired = new Set<HTMLElement>();

  for (const anchor of candidates) {
    let active = false;
    try {
      const target = new URL(anchor.href, globalThis.location?.href);
      if (target.origin !== globalThis.location?.origin) continue;
      const targetPath = normalizePath(target.pathname);
      if (targetPath === "/compose/post") continue;
      active = navRouteMatches(currentPath, targetPath);
    } catch {
      continue;
    }

    desired.add(anchor);
    if (anchor.getAttribute(NAV_ITEM_ATTRIBUTE) !== "1") {
      anchor.setAttribute(NAV_ITEM_ATTRIBUTE, "1");
    }
    if (active) {
      if (anchor.getAttribute(ACTIVE_NAV_ATTRIBUTE) !== "1") {
        anchor.setAttribute(ACTIVE_NAV_ATTRIBUTE, "1");
      }
    } else if (anchor.hasAttribute(ACTIVE_NAV_ATTRIBUTE)) {
      anchor.removeAttribute(ACTIVE_NAV_ATTRIBUTE);
    }
  }

  for (const candidate of marked) {
    if (desired.has(candidate)) continue;
    candidate.removeAttribute(NAV_ITEM_ATTRIBUTE);
    candidate.removeAttribute(ACTIVE_NAV_ATTRIBUTE);
  }
}

function navRouteMatches(currentPath: string, targetPath: string): boolean {
  if (
    currentPath === targetPath ||
    (targetPath !== "/" && currentPath.startsWith(`${targetPath}/`))
  ) {
    return true;
  }
  // X treats search as part of Explore even though the two routes do not share a prefix.
  return targetPath === "/explore" && currentPath === "/search";
}

function normalizePath(pathname: string): string {
  return pathname.replace(/\/+$/, "") || "/";
}

function reconcileAttribute(
  attribute: string,
  desired: ReadonlySet<HTMLElement>,
  value = "1"
): void {
  for (const node of Array.from(document.querySelectorAll<HTMLElement>(`[${attribute}]`))) {
    if (!desired.has(node)) node.removeAttribute(attribute);
  }
  for (const node of desired) {
    if (node.getAttribute(attribute) !== value) node.setAttribute(attribute, value);
  }
}

function setStyleProperty(element: HTMLElement, property: string, value: string): void {
  if (element.style.getPropertyValue(property) !== value) {
    element.style.setProperty(property, value);
  }
}

function clearStyleProperty(element: HTMLElement, property: string): void {
  if (element.style.getPropertyValue(property)) element.style.removeProperty(property);
}

/*
 * Repeated observer passes must not remove and immediately restore layout markers. Doing that made
 * a busy timeline recalculate its wide lane and every media box during scrolling, even when X had
 * not changed any of those nodes.
 */
function clearMediaFrame(frame: HTMLElement): void {
  frame.removeAttribute(MEDIA_FRAME_ATTRIBUTE);
  clearStyleProperty(frame, MEDIA_ASPECT_PROPERTY);
  clearStyleProperty(frame, MEDIA_HOST_MAX_PROPERTY);
  clearStyleProperty(frame, MEDIA_VIEWPORT_MAX_PROPERTY);
}

function normalizeMediaAspect(aspect: number): number {
  return Number(aspect.toFixed(4));
}

function setMarkerValue(element: HTMLElement, attribute: string, value: string): void {
  if (element.getAttribute(attribute) !== value) element.setAttribute(attribute, value);
}

function currentSurface(): "conversation" | "timeline" {
  return /(?:^|\/)status\/\d+(?:\/|$)/.test(globalThis.location?.pathname ?? "")
    ? "conversation"
    : "timeline";
}

/**
 * X does not expose a stable conversation-role attribute. Mark the outer timeline cells instead
 * of depending on generated classes, and ignore quoted posts by keeping one article per cell.
 * Route changes and timeline mutations already re-run the feature, so late replies receive the
 * same structure without a second observer.
 */
function syncConversationStructure(enabled: boolean): boolean {
  if (!enabled) {
    for (const node of Array.from(
      document.querySelectorAll<HTMLElement>(`[${CONVERSATION_ROLE_ATTRIBUTE}]`)
    )) {
      node.removeAttribute(CONVERSATION_ROLE_ATTRIBUTE);
    }
    for (const node of Array.from(
      document.querySelectorAll<HTMLElement>(`[${CONVERSATION_LINE_ATTRIBUTE}]`)
    )) {
      node.removeAttribute(CONVERSATION_LINE_ATTRIBUTE);
    }
    return false;
  }

  const primary = document.querySelector<HTMLElement>('[data-testid="primaryColumn"]');
  if (!primary) return false;

  const posts = conversationPosts();
  const focalIndex = focalPostIndex(posts);
  const roles = new Map<HTMLElement, "focal" | "reply">();
  posts.forEach(({ cell, article }, index) => {
    const role = index === focalIndex ? "focal" : "reply";
    roles.set(cell, role);
    roles.set(article, role);
  });

  let rolesChanged = false;
  for (const node of Array.from(
    document.querySelectorAll<HTMLElement>(`[${CONVERSATION_ROLE_ATTRIBUTE}]`)
  )) {
    const role = roles.get(node);
    if (!role) {
      node.removeAttribute(CONVERSATION_ROLE_ATTRIBUTE);
      rolesChanged = true;
    } else if (node.getAttribute(CONVERSATION_ROLE_ATTRIBUTE) !== role) {
      setMarkerValue(node, CONVERSATION_ROLE_ATTRIBUTE, role);
      rolesChanged = true;
    }
  }
  for (const [node, role] of roles) {
    if (node.getAttribute(CONVERSATION_ROLE_ATTRIBUTE) !== role) {
      setMarkerValue(node, CONVERSATION_ROLE_ATTRIBUTE, role);
      rolesChanged = true;
    }
  }

  posts.forEach(({ article }, index) => {
    if (index === focalIndex) {
      checkedConversationLines.delete(article);
      for (const line of Array.from(
        article.querySelectorAll<HTMLElement>(`[${CONVERSATION_LINE_ATTRIBUTE}]`)
      )) {
        line.removeAttribute(CONVERSATION_LINE_ATTRIBUTE);
      }
      return;
    }
    // A connector that remains in the same reply, or a leaf reply whose DOM structure has not
    // changed since it was last measured, needs no repeated geometry pass.
    if (
      !article.querySelector(`[${CONVERSATION_LINE_ATTRIBUTE}]`) &&
      checkedConversationLines.get(article) !== article.childElementCount
    ) {
      stampConversationLines(article);
      checkedConversationLines.set(article, article.childElementCount);
    }
  });
  return rolesChanged;
}

/**
 * Current X keeps the virtualized timeline in a 600px lane inside `primaryColumn`.
 *
 * Widening only the outer column leaves posts at 600px in the middle of an empty canvas. Long text
 * then overflows the article while images and action rows continue to use the old measure. The
 * timeline region is stable and its direct parent is the lane that owns that cap, so stamp that
 * parent instead of depending on X's generated width class.
 */
function syncWideStructure(enabled: boolean): void {
  const streams = new Set<HTMLElement>();
  const profileHeaders = new Set<HTMLElement>();

  if (enabled) {
    for (const primary of Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid="primaryColumn"]')
    )) {
      for (const region of Array.from(primary.querySelectorAll<HTMLElement>('section[role="region"]'))) {
        if (!region.querySelector('[data-testid="cellInnerDiv"]')) continue;
        const lane = region.parentElement;
        if (lane && lane !== primary && lane.closest('[data-testid="primaryColumn"]') === primary) {
          streams.add(lane);
          for (const child of Array.from(lane.children)) {
            if (
              child instanceof HTMLElement &&
              child.querySelector('[data-testid="UserProfileHeader_Items"]')
            ) {
              profileHeaders.add(child);
            }
          }
        }
      }
    }
  }

  reconcileAttribute(WIDE_STREAM_ATTRIBUTE, streams);
  reconcileAttribute(PROFILE_HEADER_ATTRIBUTE, profileHeaders);
}

/**
 * Marks X's real media frames so width caps reshape the box that owns the aspect ratio.
 *
 * Styling `tweetPhoto` alone is not enough. On current X that node is absolutely positioned inside
 * a larger bordered frame, so a cap on the inner node leaves a full-width black box behind it. The
 * frame is found by geometry and stable semantics: an overflow-clipped, bordered, rounded ancestor
 * between the media and its article. A simple fixture can use the media node itself as the frame.
 *
 * Quoted posts and link cards are bounded as one component. Treating each tile in a gallery as an
 * independent frame turns X's horizontal gallery into several full-width columns and creates page
 * overflow. Replies keep a host max-width when X supplied one, then receive Aviary's ceiling.
 */
function syncMediaStructure(enabled: boolean, addedNodes?: readonly Element[]): void {
  if (!enabled) {
    clearMediaStructure();
    return;
  }

  const incremental = Boolean(addedNodes && addedNodes.length > 0);
  const articleSet = new Set<HTMLElement>();
  if (incremental && addedNodes) {
    for (const node of addedNodes) {
      if (node instanceof HTMLElement && node.matches('article[data-testid="tweet"]')) {
        articleSet.add(node);
      } else {
        const ancestor = node.closest<HTMLElement>('article[data-testid="tweet"]');
        if (ancestor) articleSet.add(ancestor);
      }
      for (const found of Array.from(node.querySelectorAll<HTMLElement>('article[data-testid="tweet"]'))) {
        articleSet.add(found);
      }
    }
    if (articleSet.size === 0) return;
  } else {
    for (const found of Array.from(document.querySelectorAll<HTMLElement>('article[data-testid="tweet"]'))) {
      articleSet.add(found);
    }
  }

  const frames = new Map<HTMLElement, { media: HTMLElement[]; kind: "primary" | "reply" }>();
  const embeddedContexts = new Set<HTMLElement>();

  for (const article of articleSet) {
    const roots = Array.from(article.querySelectorAll<HTMLElement>(MEDIA_SELECTOR)).filter(
      (node) =>
        node.closest('article[data-testid="tweet"]') === article &&
        node.parentElement?.closest(MEDIA_SELECTOR) === null
    );
    if (roots.length === 0) continue;

    const own: HTMLElement[] = [];
    const embedded = new Set<HTMLElement>();
    for (const media of roots) {
      const boundary = mediaBoundary(article, media);
      if (boundary) embedded.add(boundary);
      else own.push(media);
    }

    for (const boundary of embedded) embeddedContexts.add(boundary);
    if (own.length === 0) continue;

    const kind = article.dataset.avConversationRole === "reply" ? "reply" : "primary";
    const first = own[0];
    if (!first) continue;
    const shared = own.length > 1 ? commonAncestor(own, article) : null;
    if (shared) {
      frames.set(shared, { media: own, kind });
    } else {
      for (const media of own) {
        frames.set(findMediaFrame(media, article), { media: [media], kind });
      }
    }
  }

  if (!incremental) {
    for (const node of Array.from(
      document.querySelectorAll<HTMLElement>(`[${MEDIA_CONTEXT_ATTRIBUTE}]`)
    )) {
      if (!embeddedContexts.has(node)) node.removeAttribute(MEDIA_CONTEXT_ATTRIBUTE);
    }
    for (const frame of Array.from(
      document.querySelectorAll<HTMLElement>(`[${MEDIA_FRAME_ATTRIBUTE}]`)
    )) {
      if (!frames.has(frame)) clearMediaFrame(frame);
    }
  } else {
    for (const article of articleSet) {
      for (const node of Array.from(article.querySelectorAll<HTMLElement>(`[${MEDIA_CONTEXT_ATTRIBUTE}]`))) {
        if (!embeddedContexts.has(node)) node.removeAttribute(MEDIA_CONTEXT_ATTRIBUTE);
      }
      for (const frame of Array.from(article.querySelectorAll<HTMLElement>(`[${MEDIA_FRAME_ATTRIBUTE}]`))) {
        if (!frames.has(frame)) clearMediaFrame(frame);
      }
    }
  }

  // Batch layout reads before DOM writes so stamping multiple media frames never interleaves
  // forced synchronous layouts.
  const pendingWrites: Array<{
    frame: HTMLElement;
    kind: "primary" | "reply";
    aspect: number;
    hostMax: string | null;
  }> = [];
  for (const [frame, entry] of frames) {
    const plan = planMediaFrameStamp(frame, entry.media, entry.kind);
    if (plan) pendingWrites.push(plan);
  }
  for (const boundary of embeddedContexts) {
    setMarkerValue(boundary, MEDIA_CONTEXT_ATTRIBUTE, "embedded");
  }
  for (const plan of pendingWrites) {
    setMarkerValue(plan.frame, MEDIA_FRAME_ATTRIBUTE, plan.kind);
    setStyleProperty(plan.frame, MEDIA_ASPECT_PROPERTY, String(plan.aspect));
    setMediaViewportMax(plan.frame, plan.aspect);
    if (plan.hostMax) {
      setStyleProperty(plan.frame, MEDIA_HOST_MAX_PROPERTY, plan.hostMax);
    } else {
      clearStyleProperty(plan.frame, MEDIA_HOST_MAX_PROPERTY);
    }
  }
}

function planMediaFrameStamp(
  frame: HTMLElement,
  media: HTMLElement[],
  kind: "primary" | "reply"
): { frame: HTMLElement; kind: "primary" | "reply"; aspect: number; hostMax: string | null } | null {
  const storedAspect = Number.parseFloat(frame.style.getPropertyValue(MEDIA_ASPECT_PROPERTY));
  const intrinsic = intrinsicMediaAspect(media);
  const intrinsicAspect = intrinsic
    ? normalizeMediaAspect(Math.max(0.35, Math.min(3, intrinsic)))
    : 0;
  if (
    frame.getAttribute(MEDIA_FRAME_ATTRIBUTE) === kind &&
    Number.isFinite(storedAspect) &&
    storedAspect > 0 &&
    (intrinsicAspect === 0 || Math.abs(storedAspect - intrinsicAspect) < 0.0001)
  ) {
    return null;
  }

  const hostMax = kind === "reply" ? finiteComputedMax(frame) : null;
  const aspect = intrinsicAspect || normalizeMediaAspect(mediaAspect(frame));
  return { frame, kind, aspect, hostMax };
}

function setMediaViewportMax(frame: HTMLElement, aspect: number): void {
  const max = Math.max(1, Math.round(window.innerHeight * (MEDIA_MAX_VIEWPORT_HEIGHT_PERCENT / 100) * aspect));
  setStyleProperty(frame, MEDIA_VIEWPORT_MAX_PROPERTY, `${max}px`);
}

function refreshMediaViewportMax(): void {
  for (const frame of Array.from(document.querySelectorAll<HTMLElement>(`[${MEDIA_FRAME_ATTRIBUTE}]`))) {
    const aspect = Number.parseFloat(frame.style.getPropertyValue(MEDIA_ASPECT_PROPERTY));
    if (Number.isFinite(aspect) && aspect > 0) setMediaViewportMax(frame, aspect);
  }
}

function syncMediaResizeListener(enabled: boolean): void {
  if (enabled === listeningForMediaResize) return;
  listeningForMediaResize = enabled;
  window[enabled ? "addEventListener" : "removeEventListener"]("resize", refreshMediaViewportMax);
}

function clearMediaStructure(): void {
  for (const node of Array.from(
    document.querySelectorAll<HTMLElement>(`[${MEDIA_FRAME_ATTRIBUTE}], [${MEDIA_CONTEXT_ATTRIBUTE}]`)
  )) {
    node.removeAttribute(MEDIA_CONTEXT_ATTRIBUTE);
    clearMediaFrame(node);
  }
}

function mediaBoundary(article: HTMLElement, media: HTMLElement): HTMLElement | null {
  let card: HTMLElement | null = null;
  for (let node = media.parentElement; node && node !== article; node = node.parentElement) {
    if (isQuoteBoundary(node)) return node;
    if (!card && node.matches(CARD_BOUNDARY_SELECTOR)) card = node;
  }
  return card;
}

function isQuoteBoundary(node: HTMLElement): boolean {
  if (node.matches('[data-testid="quoteTweet"], [aria-labelledby="quoted"]')) return true;
  return (
    node.matches('div[role="link"][tabindex="0"]') &&
    node.querySelector('[data-testid="User-Name"]') !== null
  );
}

function commonAncestor(nodes: HTMLElement[], limit: HTMLElement): HTMLElement | null {
  const first = nodes[0];
  if (!first) return null;
  for (
    let candidate: HTMLElement | null = first;
    candidate && candidate !== limit;
    candidate = candidate.parentElement
  ) {
    if (nodes.every((node) => candidate?.contains(node))) return candidate;
  }
  return null;
}

function findMediaFrame(media: HTMLElement, article: HTMLElement): HTMLElement {
  const cached = mediaFrameCache.get(media);
  if (cached && cached.isConnected && cached.contains(media) && article.contains(cached)) {
    return cached;
  }
  let resolved = media;
  // X's rebuilt client has no rounded, clipped box around media: it sizes the player with an
  // aspect-ratio wrapper instead. Capping the player inside that wrapper leaves the wrapper at its
  // full-width height, an empty band under the media, so the wrapper is the frame there.
  let sizingWrapper: HTMLElement | null = null;
  for (let node = media.parentElement; node && node !== article; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (
      style.overflow === "hidden" &&
      Number.parseFloat(style.borderTopWidth) > 0 &&
      Number.parseFloat(style.borderRadius) > 0
    ) {
      resolved = node;
      break;
    }
    if (!sizingWrapper && style.aspectRatio !== "auto" && wrapsOnlyMedia(node, media)) {
      sizingWrapper = node;
    }
  }
  if (resolved === media && sizingWrapper) resolved = sizingWrapper;
  mediaFrameCache.set(media, resolved);
  return resolved;
}

function wrapsOnlyMedia(node: HTMLElement, media: HTMLElement): boolean {
  if (node.querySelector('[data-testid="tweetText"], [data-testid="User-Name"]')) return false;
  return Array.from(node.querySelectorAll<HTMLElement>(MEDIA_SELECTOR)).every((found) =>
    media.contains(found)
  );
}

function intrinsicMediaAspect(media: HTMLElement[]): number {
  const first = media[0];
  if (media.length === 1 && first) {
    const video = first.querySelector<HTMLVideoElement>("video");
    const image = first.querySelector<HTMLImageElement>("img");
    if (video && video.videoWidth > 0 && video.videoHeight > 0) {
      return video.videoWidth / video.videoHeight;
    } else if (image && image.naturalWidth > 0 && image.naturalHeight > 0) {
      return image.naturalWidth / image.naturalHeight;
    }
  }
  return 0;
}

function mediaAspect(frame: HTMLElement): number {
  const box = frame.getBoundingClientRect();
  const ratio = box.width > 0 && box.height > 0 ? box.width / box.height : 16 / 9;
  return Math.max(0.35, Math.min(3, ratio));
}

function finiteComputedMax(element: HTMLElement): string {
  const value = getComputedStyle(element).maxWidth;
  return /^\d+(?:\.\d+)?px$/.test(value) ? value : "100%";
}

/**
 * Finds X's own reply connector and marks it, by shape rather than by name.
 *
 * The vertical line down a reply's avatar gutter is a real element X renders, not a pseudo-element
 * on the cell, so hiding `::before` on the reply cell changes nothing a reader can see. Its class
 * is generated (`css-*` / `r-*`) and has already been renamed once, so matching on the name would
 * be matching on the one part guaranteed to churn.
 *
 * What does not churn is what the element *is*: an empty absolutely-positioned box about two
 * pixels wide, running down the column the avatar sits in. Every condition here is checked against
 * the live layout, so a node that stops looking like a connector stops being stamped, and anything
 * carrying content or a hit target is left alone.
 */
function stampConversationLines(article: HTMLElement): void {
  const avatar = article.querySelector<HTMLElement>('[data-testid="Tweet-User-Avatar"]');
  if (!avatar) return;
  const avatarBox = avatar.getBoundingClientRect();
  const articleBox = article.getBoundingClientRect();
  if (avatarBox.width === 0) return;
  const avatarCenter = avatarBox.left + avatarBox.width / 2;

  for (const candidate of Array.from(article.querySelectorAll<HTMLElement>("div"))) {
    // Only this post's own gutter. A quoted post nested inside brings its own avatar and line.
    if (candidate.closest('article[data-testid="tweet"]') !== article) continue;
    if (candidate.childElementCount > 0) continue;
    if ((candidate.textContent ?? "").trim().length > 0) continue;
    const style = getComputedStyle(candidate);
    if (style.position !== "absolute" && style.position !== "relative") continue;
    const box = candidate.getBoundingClientRect();
    if (box.width === 0 || box.width > CONVERSATION_LINE_MAX_WIDTH) continue;
    if (box.height < CONVERSATION_LINE_MIN_HEIGHT) continue;
    if (box.top < avatarBox.bottom - CONVERSATION_LINE_CENTER_TOLERANCE) continue;
    if (box.bottom > articleBox.bottom + CONVERSATION_LINE_CENTER_TOLERANCE) continue;
    if (style.backgroundColor === "rgba(0, 0, 0, 0)") continue;
    const center = box.left + box.width / 2;
    if (Math.abs(center - avatarCenter) > CONVERSATION_LINE_CENTER_TOLERANCE) continue;
    candidate.setAttribute(CONVERSATION_LINE_ATTRIBUTE, "1");
  }
}

function ensureThemeStyle(): void {
  if (document.getElementById(STYLE_ID)) {
    return;
  }

  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = THEME_CSS;
  (document.head ?? document.documentElement).append(style);
}

// "off" is absent by construction: it emits no class, so it has no variables. The Control
// Center's own CSS carries fallbacks (`var(--av-surface, ...)`), so the panel stays styled
// while X is left completely alone -- which also means every fallback in this codebase is a real
// production value, not a safety net, and has to be kept correct.
//
// Every name a `var(--av-*)` anywhere in `src/` reads is defined here, in all six palettes. Five
// used to be referenced and defined nowhere (`--av-danger`, the four `--av-media-*`), so a theme
// could not change them and the hard-coded fallback painted in every palette.
/** Exported so tests can mount the real stylesheet rather than a copy of it. */
export const THEME_CSS = `
html.av-theme-dim { ${THEME_PALETTE_VARS.dim} }
html.av-theme-lightsOut { ${THEME_PALETTE_VARS.lightsOut} }
html.av-theme-graphite { ${THEME_PALETTE_VARS.graphite} }
html.av-theme-plum { ${THEME_PALETTE_VARS.plum} }
html.av-theme-midnight { ${THEME_PALETTE_VARS.midnight} }
html.av-theme-noir { ${THEME_PALETTE_VARS.noir} }
html[data-av-page-tone="light"] { ${LIGHT_PAGE_VARS} }

html[data-av-theme] {
  color-scheme: dark;
}

html[data-av-theme] body {
  background: var(--av-bg, rgb(0, 0, 0));
  color: var(--av-text, rgb(239, 243, 244));
}

/* Every authored palette must survive X's own light or dark selection. These semantic anchors
   repaint the shell and readable content without depending on generated atomic classes. Noir
   layers its richer gradients and depth over the same foundation below. */
html[data-av-theme] [data-testid="app-shell"],
html[data-av-theme] nav:has([data-testid="AppTabBar_Home_Link"]),
html[data-av-theme] [data-testid="sidebarColumn"] {
  background-color: var(--av-bg, rgb(0, 0, 0));
  color: var(--av-text, rgb(239, 243, 244));
}

html[data-av-theme] nav:has([data-testid="AppTabBar_Home_Link"]) a,
html[data-av-theme] article[data-testid="tweet"],
html[data-av-theme] article[data-testid="tweet"] [data-testid="User-Name"] a,
html[data-av-theme] article[data-testid="tweet"] [data-testid="tweetText"],
html[data-av-theme] [data-testid="primaryColumn"] [role="tab"],
html[data-av-theme] [data-testid^="tweetTextarea_"],
html[data-av-theme] [data-testid="SearchBox_Search_Input"] {
  color: var(--av-text, rgb(239, 243, 244));
}

html[data-av-theme] article[data-testid="tweet"] ${POST_ACTION_GROUP} button:not(${OWN_POST_CONTROL}),
html[data-av-theme] article[data-testid="tweet"] ${POST_ACTION_GROUP} a {
  color: var(--av-muted, rgb(132, 139, 145));
}

html[data-av-theme] [data-testid="primaryColumn"] {
  background: var(--av-bg, rgb(0, 0, 0));
  border-color: var(--av-border, rgb(47, 51, 54));
  color: var(--av-text, rgb(239, 243, 244));
}

html[data-av-theme] [data-testid="toolBar"],
html[data-av-theme] form[role="search"]:has([data-testid="SearchBox_Search_Input"]),
html[data-av-theme] [data-testid="GrokDrawer"],
html[data-av-theme] [data-testid="chat-drawer-root"] {
  border-color: var(--av-border, rgb(47, 51, 54));
  background-color: var(--av-surface, rgb(15, 20, 25));
  color: var(--av-text, rgb(239, 243, 244));
}

html[data-av-theme] [data-testid="sidebarColumn"] section,
html[data-av-theme] [data-testid="sidebarColumn"] div:has(> [data-testid="news_sidebar"]),
html[data-av-theme] [data-testid="sidebarColumn"] aside[role="complementary"],
html[data-av-theme] [aria-label="Timeline: Trending now"] {
  background-color: color-mix(in srgb, var(--av-surface) 92%, transparent);
  border-color: var(--av-border);
  color: var(--av-text, rgb(239, 243, 244));
}

/* Quiet Stream foundation: authored themes read as one continuous timeline. Row separators carry
   the hierarchy, while posts stay flat and media gets the available width. */
html[data-av-theme] [data-testid="cellInnerDiv"] > div {
  border-bottom-color: color-mix(in srgb, var(--av-border) 64%, transparent);
}

@media (hover: hover) and (pointer: fine) {
  html[data-av-theme]:not(.av-reduce-motion) [data-testid="cellInnerDiv"] > div {
    transition: background-color 110ms ease-out;
  }

  html[data-av-theme] [data-testid="cellInnerDiv"] > div:hover {
    background-color: color-mix(in srgb, var(--av-surface-raised) 24%, transparent);
  }
}

html[data-av-theme] article[data-testid="tweet"] {
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}

html[data-av-theme] article[data-testid="tweet"] [data-testid="tweetText"] {
  max-inline-size: min(72ch, 100%);
  font-size: 16px;
  line-height: 1.5;
}

html[data-av-theme] article[data-testid="tweet"] ${POST_ACTION_GROUP} {
  column-gap: clamp(12px, 2.2vw, 32px);
}

html[data-av-theme] article[data-testid="tweet"] ${POST_ACTION_GROUP} > :not([data-av-post-controls]) {
  min-height: 36px;
}

/* Bounded, but on the same start edge as the text above it. Centred, a 760px row sat visibly
   indented under left-aligned text on every wide post. */
html[data-av-width="wide"] article[data-testid="tweet"] ${POST_ACTION_GROUP} {
  justify-content: space-between;
  width: min(100%, ${POST_ACTION_MAX_WIDTH_PX}px) !important;
  max-width: ${POST_ACTION_MAX_WIDTH_PX}px !important;
  margin-inline: 0 auto;
}

/* Bound the frame that owns media geometry, not the absolutely positioned media child. Primary
   media can use the full post width but its intrinsic aspect ratio prevents it from growing taller
   than 72% of the viewport. Context media stays smaller and a reply also honors any tighter cap X
   already supplied. The frame needs a definite width: X's frames sit in flex columns, where the
   auto inline margins below turn off stretching, and a frame whose content is all absolutely
   positioned (sized by a percentage-padding spacer) would shrink to nothing. */
html[data-av-theme] [${MEDIA_FRAME_ATTRIBUTE}="primary"] {
  --av-media-max-inline: ${PRIMARY_MEDIA_MAX_WIDTH_PX}px;
}

html[data-av-theme] [${MEDIA_FRAME_ATTRIBUTE}="reply"] {
  --av-media-max-inline: ${CONTEXT_MEDIA_MAX_WIDTH_PX}px;
}

html[data-av-theme] [${MEDIA_FRAME_ATTRIBUTE}] {
  inline-size: 100%;
  max-inline-size: min(
    100%,
    var(${MEDIA_HOST_MAX_PROPERTY}, 100%),
    var(--av-media-max-inline),
    var(${MEDIA_VIEWPORT_MAX_PROPERTY})
  ) !important;
  max-block-size: ${MEDIA_MAX_VIEWPORT_HEIGHT_PERCENT}vh !important;
  /* Start edge, like the text: a portrait frame centred in a wide lane floated away from its post. */
  margin-inline: 0 auto !important;
}

html[data-av-theme] [${MEDIA_FRAME_ATTRIBUTE}] [data-testid="tweetPhoto"],
html[data-av-theme] [${MEDIA_FRAME_ATTRIBUTE}] [data-testid="videoPlayer"],
html[data-av-theme] [${MEDIA_FRAME_ATTRIBUTE}] [data-testid="videoComponent"] {
  inline-size: 100% !important;
  max-inline-size: 100% !important;
}

html[data-av-theme] [${MEDIA_CONTEXT_ATTRIBUTE}="embedded"] {
  max-inline-size: min(100%, ${CONTEXT_MEDIA_MAX_WIDTH_PX}px) !important;
}

html[data-av-theme] [data-testid="tweetPhoto"],
html[data-av-theme] [data-testid="videoPlayer"],
html[data-av-theme] [data-testid="videoComponent"] {
  border-radius: 10px;
}

/* X's own reply connector, hidden by the stamp syncConversationStructure puts on it after checking
   its geometry. The stamp is what keeps this independent of X's generated class names, and it is
   removed on teardown, so turning the theme off restores X's element rather than leaving it hidden
   by a selector nothing owns any more. */
html[data-av-theme][data-av-surface="conversation"] [data-av-conversation-line] {
  display: none !important;
}

/* A post detail route has one focal post, then a compact reply stream. The role markers
   are applied by syncConversationStructure so this stays independent of X's generated classes. */
html[data-av-theme][data-av-surface="conversation"] [data-av-conversation-role="focal"]
  [data-testid="tweetText"] {
  max-inline-size: min(52ch, 100%);
  font-size: clamp(20px, 1.5vw, 23px);
  line-height: 1.36;
}

/* The gap above the focal post's media goes on the outermost box only. X's signed-in layout nests
   tweetPhoto, videoPlayer and videoComponent inside each other and inside the clipped frame, so a
   gap on each stacked up as empty strips across the top of the video. */
html[data-av-theme][data-av-surface="conversation"] [data-av-conversation-role="focal"]
  [${MEDIA_FRAME_ATTRIBUTE}],
html[data-av-theme][data-av-surface="conversation"] [data-av-conversation-role="focal"]
  :is(${MEDIA_SELECTOR}):not([${MEDIA_FRAME_ATTRIBUTE}] *, :is(${MEDIA_SELECTOR}) *) {
  margin-block-start: 16px;
}

html[data-av-theme][data-av-surface="conversation"]
  [data-testid="cellInnerDiv"][data-av-conversation-role="reply"] > div {
  padding-block: 14px !important;
}

html[data-av-theme][data-av-surface="conversation"] [data-av-conversation-role="reply"]
  [data-testid="tweetText"] {
  max-inline-size: min(68ch, 100%);
  font-size: 15.5px;
  line-height: 1.52;
}

/* Wide means the post content is wide too. The earlier character caps left a narrow text island
   and short action row inside an otherwise full-width post on ultrawide displays. */
html[data-av-width="wide"] article[data-testid="tweet"] [data-testid="tweetText"] {
  inline-size: 100%;
  max-inline-size: none !important;
}

html[data-av-theme][data-av-surface="conversation"] [data-testid^="tweetTextarea_"] {
  min-height: 40px !important;
}

/* An unread notification on X's rebuilt client shows its entry's ::before tint at full opacity
   (\`before:opacity-100\`, read from X's public scripts on 2027-01-01), and a read one fades it
   out. That tint is a faint grey on X's light palette and a 14% brand wash on its dark one, so
   under a theme an unread row could look read. It keeps a light accent tint and gains an edge
   bar, both on X's own pseudo-element, so they fade with X's state. The bar is a border because
   forced colours keeps borders and drops tints. */
html[data-av-theme] [class~="before:opacity-100"][class~="dark:before:bg-brand/14"]::before {
  background-color: color-mix(in srgb, var(--av-accent) 12%, var(--av-bg));
  border-inline-start: 3px solid var(--av-accent);
}

/* Noir is Aviary's authored premium desktop skin. One canvas colour runs under navigation, the
   reading column and X's own surfaces (host-palette.ts maps those onto it), so regions are told
   apart by their dividers rather than by near-identical blacks that never quite matched. */
html.av-theme-noir {
  --av-focus-ring: color-mix(in srgb, var(--av-accent) 82%, white);
  background-color: var(--av-bg);
  scrollbar-color: color-mix(in srgb, var(--av-muted) 46%, transparent) var(--av-bg);
}

/* X's navigation scrolls once Aviary's launcher joins it on a short window. A thin scrollbar on a
   clear track says so without a grey slab down the side of the menu. */
html[data-av-theme] header[role="banner"] div {
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, var(--av-muted) 36%, transparent) transparent;
}

html.av-theme-noir body {
  background-color: transparent !important;
  background-image: none;
  color: var(--av-text);
}

html.av-theme-noir [data-testid="app-shell"] {
  color: var(--av-text);
}

html.av-theme-noir header[role="banner"] > div > div:has([data-testid="AppTabBar_Home_Link"]) {
  border-inline-end: 1px solid color-mix(in srgb, var(--av-border) 66%, transparent);
  background: var(--av-bg);
}

html.av-theme-noir nav:has([data-testid="AppTabBar_Home_Link"]) {
  border-color: color-mix(in srgb, var(--av-border) 72%, transparent);
  background: var(--av-bg);
  box-shadow: none;
}

html.av-theme-noir nav:has([data-testid="AppTabBar_Home_Link"]) [data-av-nav-item] {
  box-sizing: border-box;
  border-radius: 8px;
  color: var(--av-text);
}

@media (hover: hover) and (pointer: fine) {
  html.av-theme-noir:not(.av-reduce-motion)
    nav:has([data-testid="AppTabBar_Home_Link"]) [data-av-nav-item] {
    transition: color 110ms ease-out, background-color 110ms ease-out;
  }

  html.av-theme-noir nav:has([data-testid="AppTabBar_Home_Link"]) [data-av-nav-item]:hover {
    background-color: color-mix(in srgb, var(--av-accent) 6%, var(--av-surface));
    color: var(--av-text);
  }
}

html.av-theme-noir nav:has([data-testid="AppTabBar_Home_Link"])
  [data-av-nav-item][aria-current="page"],
html.av-theme-noir nav:has([data-testid="AppTabBar_Home_Link"])
  [data-av-nav-item][data-av-active-route="1"] {
  background: color-mix(in srgb, var(--av-accent) 9%, var(--av-surface-raised));
  box-shadow: inset 3px 0 0 color-mix(in srgb, var(--av-accent) 82%, white);
  color: var(--av-text);
}

html[dir="rtl"].av-theme-noir nav:has([data-testid="AppTabBar_Home_Link"])
  [data-av-nav-item][aria-current="page"],
html[dir="rtl"].av-theme-noir nav:has([data-testid="AppTabBar_Home_Link"])
  [data-av-nav-item][data-av-active-route="1"] {
  box-shadow: inset -3px 0 0 color-mix(in srgb, var(--av-accent) 82%, white);
}

html.av-theme-noir nav:has([data-testid="AppTabBar_Home_Link"])
  [data-av-nav-item]:focus-visible {
  outline: 2px solid var(--av-focus-ring);
  outline-offset: -2px;
}

html.av-theme-noir [data-testid="SideNav_NewTweet_Button"],
html.av-theme-noir [data-testid="tweetButtonInline"] {
  border-color: transparent;
  border-radius: 8px;
  background-color: var(--av-accent) !important;
  background-image: none !important;
  color: var(--av-on-accent);
  box-shadow: none;
  font-weight: 750;
}

html.av-theme-noir [data-testid="SideNav_NewTweet_Button"]:hover,
html.av-theme-noir [data-testid="tweetButtonInline"]:hover {
  background-color: color-mix(in srgb, var(--av-accent) 88%, white) !important;
  box-shadow: none;
}

html.av-theme-noir [data-testid="SideNav_AccountSwitcher_Button"] {
  border: 1px solid color-mix(in srgb, var(--av-border) 80%, transparent);
  border-radius: 8px;
  background: var(--av-surface);
}

html.av-theme-noir [data-testid="primaryColumn"] {
  border-color: color-mix(in srgb, var(--av-border) 74%, transparent);
  background: var(--av-bg);
  box-shadow: none;
}

/* Clear, so X's translucent sticky header (mapped onto the canvas) shows evenly behind every tab
   and the timeline control beside them, instead of a painted strip that stopped short of it. */
html.av-theme-noir [data-testid="primaryColumn"] [role="tablist"] {
  border-bottom: 1px solid color-mix(in srgb, var(--av-border) 66%, transparent);
  background: transparent;
}

html.av-theme-noir [data-testid="primaryColumn"] [role="tab"] {
  color: var(--av-muted);
  transition: color 100ms ease-out, background-color 100ms ease-out;
}

html.av-theme-noir [data-testid="primaryColumn"] [role="tab"] * {
  color: inherit !important;
}

html.av-theme-noir [data-testid="primaryColumn"] [role="tab"]:hover {
  background-color: color-mix(in srgb, var(--av-surface-raised) 38%, transparent);
}

html.av-theme-noir [data-testid="primaryColumn"] [role="tab"]:focus-visible {
  outline: 2px solid var(--av-focus-ring);
  outline-offset: -2px;
}

html.av-theme-noir [data-testid="primaryColumn"] [role="tab"][aria-selected="true"] {
  color: var(--av-text);
  text-shadow: none;
}

html.av-theme-noir [data-testid="primaryColumn"] [role="tab"][aria-selected="true"]
  > div > div > div:last-child:empty {
  border-radius: 2px !important;
  background-color: var(--av-accent) !important;
}

html.av-theme-noir [data-testid="cellInnerDiv"] > div {
  border-bottom-color: color-mix(in srgb, var(--av-border) 48%, transparent);
}

html.av-theme-noir article[data-testid="tweet"] {
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}

html.av-theme-noir article[data-testid="tweet"] [data-testid="User-Name"],
html.av-theme-noir article[data-testid="tweet"] [data-testid="User-Name"] a,
html.av-theme-noir article[data-testid="tweet"] [data-testid="tweetText"] {
  color: var(--av-text);
}

html.av-theme-noir article[data-testid="tweet"] ${POST_ACTION_GROUP}
  :is(button, a):not(${OWN_POST_CONTROL}) {
  color: var(--av-muted);
  min-inline-size: 36px;
  min-block-size: 36px;
  border-radius: 6px;
  transition: color 100ms ease-out, background-color 100ms ease-out;
}

html.av-theme-noir article[data-testid="tweet"] ${POST_ACTION_GROUP}
  :is(button, a):not(${OWN_POST_CONTROL}) * {
  color: inherit !important;
}

html.av-theme-noir article[data-testid="tweet"] ${POST_ACTION_GROUP}
  :is(button, a):not(${OWN_POST_CONTROL}) svg,
html.av-theme-noir article[data-testid="tweet"] ${POST_ACTION_GROUP}
  :is(button, a):not(${OWN_POST_CONTROL}) svg path {
  fill: currentColor !important;
}

html.av-theme-noir article[data-testid="tweet"] ${POST_ACTION_GROUP}
  :is(button, a):not(${OWN_POST_CONTROL}):hover {
  background-color: color-mix(in srgb, var(--av-accent) 10%, transparent);
  color: var(--av-accent);
}

html.av-theme-noir article[data-testid="tweet"] ${POST_ACTION_GROUP}
  :is(button, a):not(${OWN_POST_CONTROL}):focus-visible {
  outline: 2px solid var(--av-focus-ring);
  outline-offset: 1px;
}

html.av-theme-noir article[data-testid="tweet"] ${POST_ACTION_GROUP} button[data-testid="unlike"] {
  color: var(--av-danger);
}

html.av-theme-noir article[data-testid="tweet"] ${POST_ACTION_GROUP} button[data-testid="unretweet"] {
  color: var(--av-ok);
}

html.av-theme-noir article[data-testid="tweet"] ${POST_ACTION_GROUP}
  button[data-testid="removeBookmark"] {
  color: var(--av-accent);
}

/* Media gets no border of its own. X already clips every photo and video in a bordered frame,
   and a second 10px box inside that 8px clip drew a double edge, boxed each tile of a photo grid
   separately and left a shadowed seam where the two radii disagreed. The frame's divider colour
   comes from host-palette.ts like every other X edge. */

/* The composer toolbar sits on the page, not in a box. A painted band here started at a different
   edge from the text field above it and left a strip of X's old background between the two. */
html.av-theme-noir [data-testid="toolBar"] {
  border-color: color-mix(in srgb, var(--av-border) 74%, transparent);
  background: transparent;
}

html.av-theme-noir [data-testid="toolBar"] button:not([data-testid="tweetButtonInline"]) {
  color: var(--av-accent);
}

html.av-theme-noir [data-testid="toolBar"] button:not([data-testid="tweetButtonInline"]) * {
  color: inherit !important;
}

html.av-theme-noir [data-testid="toolBar"] button:not([data-testid="tweetButtonInline"]) svg,
html.av-theme-noir [data-testid="toolBar"] button:not([data-testid="tweetButtonInline"]) svg path {
  fill: currentColor !important;
}

html.av-theme-noir [data-testid="toolBar"] button:disabled:not([data-testid="tweetButtonInline"]) {
  color: var(--av-muted);
  opacity: 0.52;
}

html.av-theme-noir [data-testid="toolBar"] button:focus-visible {
  outline: 2px solid var(--av-focus-ring);
  outline-offset: 1px;
}

/* Text colour only. Both of these wrap the same one-line field; each one painted a translucent
   box, the two stacked into a darker slab, and the placeholder sat flush against its edge. */
html.av-theme-noir [data-testid="tweetTextarea_0RichTextInputContainer"],
html.av-theme-noir [data-testid="tweetTextarea_0"] {
  color: var(--av-text);
}

html.av-theme-noir [data-testid="sidebarColumn"] {
  color: var(--av-text);
}

html.av-theme-noir [data-testid="sidebarColumn"] div:has(> [data-testid="news_sidebar"]),
html.av-theme-noir [data-testid="sidebarColumn"] section[data-testid="news_sidebar"],
html.av-theme-noir [data-testid="sidebarColumn"] aside[role="complementary"],
html.av-theme-noir [aria-label="Timeline: Trending now"] {
  border: 1px solid color-mix(in srgb, var(--av-border) 78%, transparent);
  border-radius: 10px;
  background: var(--av-surface);
  box-shadow: none;
}

html.av-theme-noir [aria-label="Timeline: Trending now"] > section {
  border-color: transparent;
  background: transparent;
}

html.av-theme-noir [data-testid="sidebarColumn"] [data-testid="UserCell"] {
  background-color: transparent;
  transition: background-color 140ms ease;
}

html.av-theme-noir [data-testid="sidebarColumn"] [data-testid="UserCell"]:hover {
  background-color: color-mix(in srgb, var(--av-accent) 7%, transparent);
}

/* The search field. Older X wraps it in a search form; the signed-in client of January 2027
   draws a bare rounded box three levels above the input's label, with no role to anchor on. */
html.av-theme-noir form[role="search"]:has([data-testid="SearchBox_Search_Input"]),
html.av-theme-noir div:has(> div > div > [data-testid="SearchBox_Search_Input_label"]) {
  border: 1px solid color-mix(in srgb, var(--av-border) 82%, transparent) !important;
  border-radius: 10px !important;
  background-color: var(--av-surface) !important;
  box-shadow: none;
  transition: border-color 120ms ease-out, box-shadow 120ms ease-out;
}

html.av-theme-noir [data-testid="SearchBox_Search_Input"] {
  border: 0;
  background-color: transparent;
  color: var(--av-text);
  box-shadow: none;
}

html.av-theme-noir [data-testid="editProfileButton"],
html.av-theme-noir button[data-testid$="-unfollow"],
html.av-theme-noir [data-av-profile-header] a[href="/i/premium_sign_up"] {
  min-height: 36px;
  padding-inline: 14px;
  border: 1px solid color-mix(in srgb, var(--av-border) 92%, transparent) !important;
  border-radius: 8px !important;
  background: var(--av-surface-raised) !important;
  color: var(--av-text) !important;
  box-shadow: none !important;
}

html.av-theme-noir [data-av-profile-header]
  div:has(> button[role="button"] + div a[href="/i/premium_sign_up"]) {
  border: 1px solid color-mix(in srgb, var(--av-border) 88%, transparent) !important;
  border-radius: 10px !important;
  background: color-mix(in srgb, var(--av-surface-raised) 92%, black) !important;
  box-shadow: none !important;
}

/* Follow is the profile's one filled button. X's verification upsell used to share this accent
   fill, which made Aviary the thing shouting about a subscription; it now matches Edit profile. */
html.av-theme-noir button[data-testid$="-follow"] {
  min-height: 36px;
  padding-inline: 14px;
  border: 1px solid transparent !important;
  border-radius: 8px !important;
  background: var(--av-accent) !important;
  color: var(--av-on-accent) !important;
  box-shadow: none !important;
}

html.av-theme-noir [data-testid="editProfileButton"] *,
html.av-theme-noir button[data-testid$="-follow"] *,
html.av-theme-noir button[data-testid$="-unfollow"] *,
html.av-theme-noir [data-av-profile-header] a[href="/i/premium_sign_up"] * {
  color: inherit !important;
}

html.av-theme-noir [data-testid="editProfileButton"]:focus-visible,
html.av-theme-noir button[data-testid$="-follow"]:focus-visible,
html.av-theme-noir button[data-testid$="-unfollow"]:focus-visible,
html.av-theme-noir [data-av-profile-header] a[href="/i/premium_sign_up"]:focus-visible {
  outline: 2px solid var(--av-focus-ring);
  outline-offset: 2px;
}

@media (hover: hover) and (pointer: fine) {
  html.av-theme-noir [data-testid="editProfileButton"]:hover,
  html.av-theme-noir button[data-testid$="-unfollow"]:hover,
  html.av-theme-noir [data-av-profile-header] a[href="/i/premium_sign_up"]:hover {
    border-color: color-mix(in srgb, var(--av-accent) 58%, var(--av-border)) !important;
    background: color-mix(in srgb, var(--av-accent) 8%, var(--av-surface-raised)) !important;
  }

  html.av-theme-noir button[data-testid$="-follow"]:hover {
    background: color-mix(in srgb, var(--av-accent) 88%, white) !important;
  }
}

html.av-theme-noir form[role="search"]:has([data-testid="SearchBox_Search_Input"]):focus-within,
html.av-theme-noir div:has(> div > div > [data-testid="SearchBox_Search_Input_label"]):focus-within {
  border-color: color-mix(in srgb, var(--av-accent) 72%, transparent) !important;
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--av-accent) 16%, transparent);
  outline: none;
}

html.av-theme-noir [data-testid="GrokDrawer"],
html.av-theme-noir [data-testid="grokImgGen"] {
  border-color: color-mix(in srgb, var(--av-accent-secondary) 48%, var(--av-border));
  background: var(--av-surface);
  box-shadow: none;
}

/* Wide already exposes Grok and Chat in primary navigation. Their redundant one-button drawers
   float over the rightmost post controls, so remove only that collapsed state. An opened drawer
   gains content and stops matching this rule. */
html.av-theme-noir[data-av-width="wide"] [data-testid="GrokDrawer"]:has(> button:only-child),
html.av-theme-noir[data-av-width="wide"] [data-testid="chat-drawer-root"]:has(> button:only-child) {
  display: none !important;
}

/* The primary column takes its width from its own box, not from a max-width. Current X also keeps
   several flex wrappers around it at the old two-column width after the discovery rail is hidden.
   Comfortable stays capped. Wide expands that wrapper chain, fills ordinary desktop space, and
   stops at a centered reading width on ultrawide displays. */
html[data-av-width="comfortable"] [data-testid="primaryColumn"] {
  flex: 0 1 min(1000px, calc(100vw - 16px)) !important;
  flex-basis: min(1000px, calc(100vw - 16px)) !important;
  width: min(1000px, calc(100vw - 16px)) !important;
  max-width: min(1000px, calc(100vw - 16px)) !important;
  min-width: 0 !important;
}

html[data-av-width="wide"] [data-testid="primaryColumn"] {
  flex: 1 1 min(100vw, ${WIDE_COLUMN_MAX_WIDTH_PX}px) !important;
  flex-basis: min(100vw, ${WIDE_COLUMN_MAX_WIDTH_PX}px) !important;
  width: min(100vw, ${WIDE_COLUMN_MAX_WIDTH_PX}px) !important;
  max-width: ${WIDE_COLUMN_MAX_WIDTH_PX}px !important;
  min-width: 0 !important;
  margin-inline: auto !important;
}

/* Wide is the media-first desktop canvas. It removes the discovery rail, releases every retained
   two-column wrapper, and uses the whole reading area. Comfortable retains the rail for people who
   still want trends and follow suggestions beside the feed. */
html[data-av-width="wide"] [data-testid="sidebarColumn"] {
  display: none !important;
}

html[data-av-width="wide"] [data-testid="timeline-shell"],
html[data-av-width="wide"] main[role="main"] div:has([data-testid="primaryColumn"]) {
  flex: 1 1 0% !important;
  width: 100% !important;
  max-width: none !important;
  min-width: 0 !important;
}

html[data-av-width="wide"] [data-testid="timeline-shell"],
html[data-av-width="wide"] main[role="main"] div:has(> [data-testid="primaryColumn"]) {
  justify-content: center !important;
}

/* X's rewritten client (December 2026) sizes its layout with variables on the app frame:
   --x-main-column-width is both the column's grid track and main's cap, --x-timeline-max-width
   caps the post list inside main, and the frame itself has a max-width. Main is the primary
   column there, so the legacy width rules above would only push it past its grid track. The
   grid around main also keeps a track for the rail, so Wide collapses it to one track. */
html[data-av-width="comfortable"] [data-app-frame] {
  max-width: none !important;
  --x-main-column-width: clamp(600px, calc(100% - ${COMFORTABLE_RAIL_WIDTH_PX}px), 1000px) !important;
  --x-timeline-max-width: 100% !important;
}

html[data-av-width="comfortable"] main[data-testid="primaryColumn"] {
  width: 100% !important;
  max-width: 100% !important;
}

html[data-av-width="wide"] [data-app-frame] {
  max-width: none !important;
  --x-main-column-width: min(${WIDE_COLUMN_MAX_WIDTH_PX}px, 100%) !important;
  --x-timeline-max-width: 100% !important;
}

html[data-av-width="wide"] [data-app-frame] div:has(> [data-testid="primaryColumn"]) {
  grid-template-columns: minmax(0, 1fr) !important;
}

html[data-av-width="wide"] main[data-testid="primaryColumn"] {
  width: 100% !important;
  max-width: ${WIDE_COLUMN_MAX_WIDTH_PX}px !important;
  margin-inline: auto !important;
}

/* X now nests the actual stream in its own 600px lane. The outer primary column can be wide while
   every post remains narrow unless this independently capped inner lane is released too. */
html[data-av-width="wide"] [${WIDE_STREAM_ATTRIBUTE}] {
  flex: 1 1 auto !important;
  align-self: stretch !important;
  width: 100% !important;
  max-width: none !important;
  min-width: 0 !important;
}

/* A profile banner scales from its container width, so making the stream truly wide used to turn
   a 150px avatar into a 384px portrait and a modest banner into half a screen. Keep the profile
   identity block on the same reading lane as post content while the timeline below stays wide. */
html[data-av-width="wide"] [${PROFILE_HEADER_ATTRIBUTE}] {
  --av-profile-gutter: clamp(16px, 4.1vw, 64px);
  width: min(
    ${PROFILE_HEADER_MAX_WIDTH_PX}px,
    calc(100% - var(--av-profile-gutter) - var(--av-profile-gutter))
  ) !important;
  max-width: ${PROFILE_HEADER_MAX_WIDTH_PX}px !important;
  margin-inline: auto !important;
}

html[data-av-width="wide"] [${PROFILE_HEADER_ATTRIBUTE}]
  a[href$="/photo"]:has([data-testid^="UserAvatar-Container-"]),
html[data-av-width="wide"] [${PROFILE_HEADER_ATTRIBUTE}]
  [data-testid^="UserAvatar-Container-"] {
  width: 160px !important;
  height: 160px !important;
  max-width: 160px !important;
  max-height: 160px !important;
}

@media (max-width: 760px) {
  html[data-av-width="wide"] [${PROFILE_HEADER_ATTRIBUTE}] {
    --av-profile-gutter: 0px;
    width: 100% !important;
  }

  html[data-av-width="wide"] [${PROFILE_HEADER_ATTRIBUTE}]
    a[href$="/photo"]:has([data-testid^="UserAvatar-Container-"]),
  html[data-av-width="wide"] [${PROFILE_HEADER_ATTRIBUTE}]
    [data-testid^="UserAvatar-Container-"] {
    width: 112px !important;
    height: 112px !important;
    max-width: 112px !important;
    max-height: 112px !important;
  }
}

/* TwitterChirp is the family X registers the font under -- confirmed in the captured
   stylesheets, which preload Chirp-Regular/Bold/Medium woff2 and declare the stack twice. The
   rule reaches into descendants because X sets font-family per element through generated atomic
   classes, so inheriting from body alone would not reach them. Aviary's own panel is inside a
   shadow root, which document CSS cannot cross, so it keeps its own type. */
html.av-chirp body,
html.av-chirp body * {
  font-family: TwitterChirp, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica,
    Arial, sans-serif !important;
}

html.av-dense article[data-testid="tweet"] {
  padding-top: 8px;
  padding-bottom: 8px;
}

/* Engagement counts inside the action bar only. The buttons themselves stay operable and
   keep their aria-labels, which carry the number for screen readers.

   Split per metric so each can be hidden on its own. The view total is the odd one out: it lives
   in an analytics link rather than an action button, so it is matched by href. Bookmarks are
   absent because no capture shows a bookmark count element to scope a rule to. */
html.av-hide-count-replies article[data-testid="tweet"] [data-testid="reply"] [data-testid="app-text-transition-container"],
html.av-hide-count-reposts article[data-testid="tweet"] [data-testid="retweet"] [data-testid="app-text-transition-container"],
html.av-hide-count-reposts article[data-testid="tweet"] [data-testid="unretweet"] [data-testid="app-text-transition-container"],
html.av-hide-count-likes article[data-testid="tweet"] [data-testid="like"] [data-testid="app-text-transition-container"],
html.av-hide-count-likes article[data-testid="tweet"] [data-testid="unlike"] [data-testid="app-text-transition-container"],
html.av-hide-count-views article[data-testid="tweet"] a[href$="/analytics"] [data-testid="app-text-transition-container"] {
  display: none !important;
}

/* Row dividers live on the first child of the virtualizer cell, styled by a generated atomic
   class (r-qklmqi in the captured CSS). Anchor on the structure, not the generated name. The
   column's own left/right rules are the other half of the "borderless" look. Verified against
   the 2026-05-19 home capture with its stylesheets: 10/10 cells carry a 1px bottom border. */
html.av-hide-borders [data-testid="cellInnerDiv"] > div {
  border-bottom-width: 0 !important;
}

html.av-hide-borders [data-testid="primaryColumn"] {
  border-left-width: 0 !important;
  border-right-width: 0 !important;
}

html.av-high-contrast {
  --av-border: color-mix(in srgb, var(--av-text, rgb(239, 243, 244)) 42%, transparent);
  --av-muted: color-mix(in srgb, var(--av-text, rgb(239, 243, 244)) 76%, transparent);
}

html.av-reduce-motion *,
html.av-reduce-motion *::before,
html.av-reduce-motion *::after {
  animation-duration: 0.001ms !important;
  animation-iteration-count: 1 !important;
  scroll-behavior: auto !important;
  transition-duration: 0.001ms !important;
}

/* Windows High Contrast, and every other forced-colors mode.

   The user agent replaces every colour these palettes paint with, and drops box-shadow,
   text-shadow and non-url() background-image to none outright. Six authored themes expressed
   the states below through exactly those properties: the hovered row was a tint, the selected tab
   was a colour and, under noir, a glow; the active navigation item was a tint plus an inset shadow
   rail; the search field's focus was a border tint plus a shadow ring; the media action was a
   filled accent button with a transparent border. All of that renders as nothing here, so a
   forced-colors user could not tell any of them from the resting state.

   Borders and outlines survive, and a system colour keyword is honoured rather than overridden.
   Every rule below restores one lost state with one of those. opacity and filter are not
   overridden, which is why the dimmed-by-filter state needs nothing here. */
@media (forced-colors: active) {
  html[data-av-theme] [data-testid="cellInnerDiv"] > div:hover {
    outline: 1px solid Highlight;
    outline-offset: -1px;
  }

  html[data-av-theme] [data-testid="primaryColumn"] [role="tab"][aria-selected="true"] {
    border-bottom: 3px solid Highlight;
    text-shadow: none;
  }

  html[data-av-theme] [data-av-nav-item][aria-current="page"],
  html[data-av-theme] [data-av-nav-item][data-av-active-route="1"],
  html[data-av-theme] [data-testid^="AppTabBar_"][aria-current="page"],
  html[data-av-theme] [data-testid^="AppTabBar_"][data-av-active-route="1"] {
    outline: 2px solid Highlight;
    outline-offset: -2px;
  }

  html[data-av-theme] [data-av-media-action] {
    border-color: ButtonText;
  }

  html[data-av-theme] [data-av-media-action]:hover:not(:disabled) {
    border-color: Highlight;
    outline: 2px solid Highlight;
    outline-offset: -3px;
  }

  html[data-av-theme] form[role="search"]:has([data-testid="SearchBox_Search_Input"]):focus-within {
    outline: 2px solid Highlight;
    outline-offset: 1px;
  }

  html[data-av-theme] [data-testid="primaryColumn"],
  html[data-av-theme] [data-testid="sidebarColumn"] aside[role="complementary"],
  html[data-av-theme] [aria-label="Timeline: Trending now"],
  html[data-av-theme] [data-testid="GrokDrawer"],
  html[data-av-theme] [data-testid="grokImgGen"] {
    border: 1px solid CanvasText;
  }

  html[data-av-theme] [data-testid="sidebarColumn"] [data-testid="UserCell"]:hover {
    outline: 1px solid Highlight;
    outline-offset: -1px;
  }

  /* The conversation gutter Aviary redraws: a coloured line is a line the UA repaints, so the
     focal post keeps an explicit edge of its own. */
  html[data-av-theme] article[data-av-conversation-role="focal"] {
    outline: 1px solid CanvasText;
    outline-offset: -1px;
  }

  html[data-av-theme] [class~="before:opacity-100"][class~="dark:before:bg-brand/14"]::before {
    border-inline-start-color: Highlight;
  }
}
`;
