import type { FeatureContext, FeatureModule } from "../registry.ts";

/**
 * X's viewport tag tells touch browsers not to zoom at all. This takes out the two entries that
 * say so and leaves the rest of the tag alone.
 */
const LIMIT = /^\s*(maximum-scale|user-scalable)\s*(=|$)/i;

let observer: MutationObserver | undefined;
let watched: HTMLHeadElement | undefined;
const changed = new Map<HTMLMetaElement, { original: string; written: string }>();

export const pinchZoomFeature: FeatureModule = {
  id: "accessibility.pinchZoom",
  title: "Pinch to zoom",
  category: "accessibility",

  init(ctx) {
    applyPinchZoom(ctx);
  },

  apply(ctx) {
    applyPinchZoom(ctx);
  },

  destroy() {
    restore();
  }
};

function applyPinchZoom(ctx: FeatureContext): void {
  if (!ctx.settings.accessibility.pinchZoom) {
    restore();
    return;
  }
  const head = document.head;
  if (!head || (observer && watched === head)) {
    return;
  }
  observer?.disconnect();
  removeLimits();
  // X's router can put its own tag back, or a second one beside it, when the page changes.
  observer = new MutationObserver(removeLimits);
  observer.observe(head, { childList: true, subtree: true, attributes: true, attributeFilter: ["content"] });
  watched = head;
}

function removeLimits(): void {
  for (const meta of changed.keys()) {
    if (!meta.isConnected) changed.delete(meta);
  }
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="viewport" i]')) {
    const original = meta.content;
    const entries = original.split(/[,;]/);
    const kept = entries.filter((entry) => !LIMIT.test(entry));
    if (kept.length === entries.length) continue;
    const written = kept.join(",");
    changed.set(meta, { original, written });
    meta.content = written;
  }
}

function restore(): void {
  observer?.disconnect();
  observer = undefined;
  watched = undefined;
  for (const [meta, { original, written }] of changed) {
    if (meta.content === written) meta.content = original;
  }
  changed.clear();
}
