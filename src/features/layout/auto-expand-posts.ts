import type { FeatureContext, FeatureModule } from "../registry.ts";
import { collectArticles } from "../../platform/article-dom.ts";
import { errorDetails } from "../../platform/errors.ts";
import { postExpansionControls } from "../../platform/post-expansion.ts";

const SCROLL_IDLE_MS = 180;

let activeContext: FeatureContext | undefined;
let expandedControls = new WeakSet<Element>();
const pendingRoots = new Set<ParentNode>();
let scanTimer: ReturnType<typeof setTimeout> | undefined;
let scrollBusyUntil = 0;
let listenersAttached = false;
let expandedCount = 0;

export const autoExpandPostsFeature: FeatureModule = {
  id: "layout.autoExpandPosts",
  title: "Automatic long-post expansion",
  category: "layout",

  init(ctx) {
    activeContext = ctx;
    reconcile(ctx, document);
  },

  apply(ctx, root, addedNodes) {
    activeContext = ctx;
    if (!ctx.settings.layout.autoExpandPostText) {
      teardown(false);
      return;
    }
    attachListeners();
    if (addedNodes && addedNodes.length > 0) {
      for (const node of addedNodes) pendingRoots.add(node);
    } else {
      pendingRoots.add(root);
    }
    scheduleScan();
  },

  destroy() {
    teardown(true);
  },

  getStatus() {
    return {
      ok: true,
      message: expandedCount === 0
        ? "Automatic long-post expansion idle"
        : `Long posts expanded: ${expandedCount}`
    };
  }
};

function reconcile(ctx: FeatureContext, root: ParentNode): void {
  if (!ctx.settings.layout.autoExpandPostText) {
    teardown(false);
    return;
  }
  attachListeners();
  pendingRoots.add(root);
  scheduleScan();
}

function attachListeners(): void {
  if (listenersAttached) return;
  listenersAttached = true;
  globalThis.addEventListener("scroll", markScrolling, { capture: true, passive: true });
  document.addEventListener("scroll", markScrolling, { capture: true, passive: true });
}

function detachListeners(): void {
  if (!listenersAttached) return;
  listenersAttached = false;
  globalThis.removeEventListener("scroll", markScrolling, true);
  document.removeEventListener("scroll", markScrolling, true);
}

function markScrolling(): void {
  scrollBusyUntil = now() + SCROLL_IDLE_MS;
  if (pendingRoots.size > 0) scheduleScan();
}

function scheduleScan(): void {
  if (scanTimer !== undefined) clearTimeout(scanTimer);
  const wait = Math.max(35, Math.ceil(scrollBusyUntil - now()));
  scanTimer = setTimeout(flushScan, wait);
}

function flushScan(): void {
  scanTimer = undefined;
  const ctx = activeContext;
  if (!ctx?.settings.layout.autoExpandPostText) {
    pendingRoots.clear();
    return;
  }
  const remaining = scrollBusyUntil - now();
  if (remaining > 0) {
    scheduleScan();
    return;
  }

  const roots = [...pendingRoots];
  pendingRoots.clear();
  if (roots.some((root) => root === document)) {
    expandIn(document);
    return;
  }
  for (const root of roots) {
    if (root instanceof Element && !root.isConnected) continue;
    expandIn(root);
  }
}

function expandIn(root: ParentNode): void {
  for (const article of collectArticles(root, { includeClosest: true })) {
    for (const control of postExpansionControls(article)) {
      if (expandedControls.has(control)) continue;
      expandedControls.add(control);
      try {
        (control as HTMLElement).click();
        expandedCount += 1;
      } catch (error) {
        activeContext?.diagnostics.warn("Long post could not be expanded", errorDetails(error));
      }
    }
  }
}

function teardown(resetCount: boolean): void {
  detachListeners();
  if (scanTimer !== undefined) {
    clearTimeout(scanTimer);
    scanTimer = undefined;
  }
  pendingRoots.clear();
  scrollBusyUntil = 0;
  activeContext = undefined;
  if (resetCount) {
    expandedControls = new WeakSet();
    expandedCount = 0;
  }
}

function now(): number {
  return globalThis.performance?.now?.() ?? Date.now();
}

