import { ft } from "../core/feature-i18n.ts";
import type { FeatureContext, FeatureModule } from "../registry.ts";
import { readTweetId } from "../../platform/article-dom.ts";
import { UI_FONT_STACK } from "../../platform/ui-font.ts";
import {
  compareTweetIds,
  isReadingMarkerSurface,
  ReadingMarkerStore,
  type ReadingMarkerSurface
} from "./seen-posts.ts";

const STYLE_ID = "av-reading-marker";
const SEPARATOR_ATTR = "data-av-reading-separator";
const NEW_ATTR = "data-av-reading-new";
const ARTICLE_SELECTOR = 'article[data-testid="tweet"]';
const FLUSH_DELAY_MS = 900;

interface ArticleState {
  id: string;
  wasVisible: boolean;
}

let store: ReadingMarkerStore | undefined;
let storeLoading: Promise<void> | undefined;
let activeSurface: ReadingMarkerSurface | undefined;
let activeContext: FeatureContext | undefined;
let articleStates = new Map<Element, ArticleState>();
let flushTimer: ReturnType<typeof setTimeout> | undefined;
let scrollTimer: ReturnType<typeof setTimeout> | undefined;
let listenersAttached = false;

async function ensureStore(ctx: FeatureContext): Promise<void> {
  if (store) return;
  if (!storeLoading) {
    const pending = new ReadingMarkerStore(ctx.storage);
    storeLoading = pending.load().then(
      () => {
        store = pending;
      },
      (error) => {
        storeLoading = undefined;
        throw error;
      }
    );
  }
  await storeLoading;
}

export const readingMarkerFeature: FeatureModule = {
  id: "filtering.readingMarkers",
  title: "Read markers",
  category: "filtering",

  async init(ctx) {
    if (!enabled(ctx)) {
      teardown();
      return;
    }
    await ensureStore(ctx);
    switchSurface(ctx);
    ensureStyle();
    attachListeners();
    scanArticles();
    renderSeparator(ctx, false);
  },

  async apply(ctx) {
    if (!enabled(ctx)) {
      teardown();
      return;
    }
    await ensureStore(ctx);
    switchSurface(ctx);
    activeContext = ctx;
    ensureStyle();
    attachListeners();
    scanArticles();
    renderSeparator(ctx, true);
  },

  leave: saveWaiting,

  async destroy() {
    await saveWaiting();
    teardown();
  },

  getStatus() {
    return {
      ok: true,
      message: store ? `Read markers stored: ${Object.keys(store.snapshot().markers).length}` : "Read markers idle"
    };
  }
};

async function saveWaiting(): Promise<void> {
  store?.flush();
  await store?.settled();
}

function enabled(ctx: FeatureContext): boolean {
  const surface = ctx.route.surface;
  return Boolean(
    ctx.settings.layout.readMarker &&
      isReadingMarkerSurface(surface) &&
      ctx.settings.layout.readMarkerSurfaces.includes(surface)
  );
}

function switchSurface(ctx: FeatureContext): void {
  const next = isReadingMarkerSurface(ctx.route.surface) ? ctx.route.surface : undefined;
  if (activeSurface === next) {
    activeContext = ctx;
    return;
  }
  removeSeparator();
  articleStates = new Map();
  activeSurface = next;
  activeContext = ctx;
}

function scanArticles(): void {
  const live = new Set<Element>();
  const height = globalThis.innerHeight || document.documentElement.clientHeight || 0;
  for (const article of Array.from(document.querySelectorAll<Element>(ARTICLE_SELECTOR))) {
    const id = readTweetId(article);
    if (!id) continue;
    live.add(article);
    const existing = articleStates.get(article);
    if (existing && existing.id === id) continue;
    const rect = article.getBoundingClientRect();
    articleStates.set(article, {
      id,
      // This is observation only. A marker is never advanced from this render pass.
      wasVisible: height > 0 && rect.bottom > 0 && rect.top < height
    });
  }
  for (const article of articleStates.keys()) {
    if (!live.has(article)) articleStates.delete(article);
  }
}

function attachListeners(): void {
  if (listenersAttached) return;
  listenersAttached = true;
  globalThis.addEventListener("scroll", scheduleScrollScan, { passive: true });
  document.addEventListener("scroll", scheduleScrollScan, { capture: true, passive: true });
}

function detachListeners(): void {
  if (!listenersAttached) return;
  listenersAttached = false;
  globalThis.removeEventListener("scroll", scheduleScrollScan);
  document.removeEventListener("scroll", scheduleScrollScan, true);
  if (scrollTimer !== undefined) {
    clearTimeout(scrollTimer);
    scrollTimer = undefined;
  }
}

function scheduleScrollScan(): void {
  if (scrollTimer !== undefined) return;
  scrollTimer = setTimeout(() => {
    scrollTimer = undefined;
    observeUpwardExit();
  }, 0);
}

function observeUpwardExit(): void {
  if (!activeSurface || !store || !activeContext) return;
  const height = globalThis.innerHeight || document.documentElement.clientHeight || 0;
  if (height <= 0) return;
  let changed = false;
  const now = Date.now();
  for (const [article, state] of articleStates) {
    if (!article.isConnected) {
      articleStates.delete(article);
      continue;
    }
    const rect = article.getBoundingClientRect();
    const visible = rect.bottom > 0 && rect.top < height;
    if (visible) {
      state.wasVisible = true;
      continue;
    }
    if (state.wasVisible && rect.bottom <= 0) {
      state.wasVisible = false;
      changed = store.advance(activeSurface, state.id, now) || changed;
    }
  }
  if (changed) {
    scheduleFlush();
    renderSeparator(activeContext, true);
  }
}

function scheduleFlush(): void {
  if (flushTimer !== undefined) return;
  flushTimer = setTimeout(() => {
    flushTimer = undefined;
    store?.flush();
  }, FLUSH_DELAY_MS);
}

function renderSeparator(ctx: FeatureContext, preservePosition: boolean): void {
  if (!activeSurface || !store) return;
  const marker = store.get(activeSurface);
  const articles = Array.from(document.querySelectorAll<Element>(ARTICLE_SELECTOR))
    .map((article) => ({ article, id: readTweetId(article) }))
    .filter((entry): entry is { article: Element; id: string } => entry.id !== null);

  if (!marker) {
    const hasChanges = articles.some(({ article }) => article.hasAttribute(NEW_ATTR)) ||
      document.querySelector(`[${SEPARATOR_ATTR}]`) !== null;
    if (!hasChanges) return;
    const anchor = preservePosition ? readingAnchor() : null;
    for (const { article } of articles) {
      if (article.hasAttribute(NEW_ATTR)) article.removeAttribute(NEW_ATTR);
    }
    removeSeparator();
    restoreReadingAnchor(anchor);
    return;
  }

  const newEntries = articles.filter(({ id }) => compareTweetIds(id, marker.lastReadId) > 0);
  const newSet = new Set(newEntries.map((entry) => entry.article));
  for (const { article } of articles) {
    const shouldMark = newSet.has(article);
    const isMarked = article.hasAttribute(NEW_ATTR);
    if (shouldMark && !isMarked) article.setAttribute(NEW_ATTR, "1");
    else if (!shouldMark && isMarked) article.removeAttribute(NEW_ATTR);
  }

  if (newEntries.length === 0) {
    if (document.querySelector(`[${SEPARATOR_ATTR}]`) === null) return;
    const anchor = preservePosition ? readingAnchor() : null;
    removeSeparator();
    restoreReadingAnchor(anchor);
    return;
  }

  const firstOldIndex = articles.findIndex(({ id }) => compareTweetIds(id, marker.lastReadId) <= 0);
  const lastArticle = articles.at(-1)?.article ?? null;
  const targetParent = firstOldIndex >= 0
    ? articles[firstOldIndex]!.article.parentElement
    : lastArticle?.parentElement ?? null;
  const existing = document.querySelector<HTMLElement>(`[${SEPARATOR_ATTR}]`);
  const afterLast = lastArticle?.nextSibling ?? null;
  const targetBefore: ChildNode | null = firstOldIndex >= 0
    ? articles[firstOldIndex]!.article
    : existing !== null && afterLast === existing
      ? existing.nextSibling
      : afterLast;

  const signature = `${marker.lastReadId}:${newEntries.length}:${ctx.settings.i18n.locale}`;
  const inExactPlace =
    existing !== null &&
    existing.dataset.avReadingSig === signature &&
    existing.parentElement === targetParent &&
    (firstOldIndex >= 0
      ? existing.nextSibling === targetBefore
      : existing.previousSibling === lastArticle);
  if (inExactPlace) {
    return;
  }

  const anchor = preservePosition ? readingAnchor() : null;
  removeSeparator();
  const separator = buildSeparator(ctx, newEntries);
  separator.dataset.avReadingSig = signature;
  if (targetParent) {
    targetParent.insertBefore(separator, targetBefore);
  }
  restoreReadingAnchor(anchor);
}

function buildSeparator(
  ctx: FeatureContext,
  newEntries: Array<{ article: Element; id: string }>
): HTMLElement {
  const separator = document.createElement("div");
  separator.className = "av-reading-separator";
  separator.setAttribute(SEPARATOR_ATTR, "1");
  separator.setAttribute("role", "region");
  separator.setAttribute("aria-label", ft(ctx, "New posts above"));
  const label = document.createElement("span");
  label.textContent = ft(ctx, "New posts above");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "av-reading-mark-button";
  button.textContent = ft(ctx, "Mark as read");
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    // Pick the maximum snowflake ID across all new entries so non-chronological ("For You") or
    // pinned-post timelines mark the entire visible group above the line as read in one click.
    let newestId: string | null = null;
    for (const entry of newEntries) {
      if (newestId === null || compareTweetIds(entry.id, newestId) > 0) {
        newestId = entry.id;
      }
    }
    if (!activeSurface || !newestId || !store) return;
    if (store.set(activeSurface, newestId, Date.now())) {
      store.flush();
      void store.settled();
      renderSeparator(ctx, true);
    }
  });
  separator.append(label, button);
  return separator;
}

interface ReadingAnchor {
  article: Element;
  top: number;
}

function readingAnchor(): ReadingAnchor | null {
  for (const article of Array.from(document.querySelectorAll<Element>(ARTICLE_SELECTOR))) {
    const rect = article.getBoundingClientRect();
    if (rect.bottom > 0 && rect.top < (globalThis.innerHeight || document.documentElement.clientHeight || 0)) {
      return { article, top: rect.top };
    }
  }
  return null;
}

function restoreReadingAnchor(anchor: ReadingAnchor | null): void {
  if (!anchor?.article.isConnected) return;
  const delta = anchor.article.getBoundingClientRect().top - anchor.top;
  if (!delta) return;
  const scroller = document.scrollingElement;
  if (scroller) {
    scroller.scrollTop += delta;
  } else {
    globalThis.scrollBy?.(0, delta);
  }
}

function removeSeparator(): void {
  document.querySelector(`[${SEPARATOR_ATTR}]`)?.remove();
}

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
.av-reading-separator {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 40px;
  margin: 8px 0;
  padding: 0 16px;
  border-block: 1px solid color-mix(in srgb, var(--av-accent, #4dd3d0) 32%, transparent);
  background: color-mix(in srgb, var(--av-accent, #4dd3d0) 8%, transparent);
  color: var(--av-accent, #4dd3d0);
  font-family: ${UI_FONT_STACK};
  font-size: 13px;
  font-weight: 700;
  line-height: 1.25;
}
.av-reading-mark-button {
  min-height: 28px;
  padding: 4px 10px;
  border: 1px solid currentColor;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  font-family: inherit;
  font-style: inherit;
  font-size: 12px;
  font-weight: inherit;
  line-height: inherit;
  transition: background-color 150ms ease;
}
.av-reading-mark-button:hover,
.av-reading-mark-button:focus-visible {
  background: color-mix(in srgb, currentColor 14%, transparent);
}
.av-reading-mark-button:active {
  background: color-mix(in srgb, currentColor 22%, transparent);
}
.av-reading-mark-button:focus-visible {
  outline: 2px solid var(--av-accent, #4dd3d0);
  outline-offset: 2px;
}
html.av-reduce-motion .av-reading-mark-button {
  transition: none;
}
@media (pointer: coarse) {
  .av-reading-mark-button {
    min-height: 44px;
    padding: 8px 14px;
  }
}
@media (forced-colors: active) {
  .av-reading-separator {
    background: Canvas;
    color: CanvasText;
    border-block: 1px solid CanvasText;
  }
  .av-reading-mark-button {
    background: ButtonFace;
    color: ButtonText;
    border: 1px solid ButtonBorder;
  }
  .av-reading-mark-button:focus-visible {
    outline: 2px solid Highlight;
  }
}
`;
  (document.head ?? document.documentElement).append(style);
}

function teardown(): void {
  if (flushTimer !== undefined) {
    clearTimeout(flushTimer);
    flushTimer = undefined;
  }
  detachListeners();
  removeSeparator();
  for (const article of articleStates.keys()) article.removeAttribute(NEW_ATTR);
  document.getElementById(STYLE_ID)?.remove();
  articleStates = new Map();
  activeSurface = undefined;
  activeContext = undefined;
}

export function getReadingMarkerStore(): ReadingMarkerStore | undefined {
  return store;
}

export function resetReadingMarkerState(): void {
  teardown();
  store = undefined;
  storeLoading = undefined;
}
