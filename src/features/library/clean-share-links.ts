import type { FeatureModule } from "../registry.ts";
import { cleanUrl } from "../../platform/clean-url.ts";

export { cleanUrl };

const PROCESSED_ATTR = "data-av-share-clean";
const ORIGINAL_HREF = "avOriginalHref";
const CLEANED_HREF = "avCleanedHref";

export const cleanShareLinksFeature: FeatureModule = {
  id: "library.cleanShareLinks",
  title: "Clean share links",
  category: "core",

  init(ctx) {
    if (!ctx.settings.links.cleanShareButtons) {
      return;
    }
    scan(document);
    ctx.diagnostics.info("Share link cleaning initialized");
  },

  apply(ctx, root, addedNodes) {
    if (!ctx.settings.links.cleanShareButtons) {
      restoreProcessedLinks();
      return;
    }
    if (!addedNodes || addedNodes.length === 0) {
      scan(root);
      return;
    }
    for (const node of addedNodes) {
      scan(node);
    }
  },

  destroy(ctx) {
    restoreProcessedLinks();
    ctx.diagnostics.info("Share link cleaning destroyed");
  }
};

function restoreProcessedLinks(): void {
    for (const anchor of Array.from(
      document.querySelectorAll<HTMLAnchorElement>(`a[${PROCESSED_ATTR}]`)
    )) {
      const original = anchor.dataset[ORIGINAL_HREF];
      const cleaned = anchor.dataset[CLEANED_HREF];
      // Only restore the saved original URL if React has not recycled this anchor to a new post.
      if (original !== undefined && (cleaned === undefined || anchor.getAttribute("href") === cleaned)) {
        anchor.setAttribute("href", original);
      }
      delete anchor.dataset[ORIGINAL_HREF];
      delete anchor.dataset[CLEANED_HREF];
      anchor.removeAttribute(PROCESSED_ATTR);
    }
}

function scan(root: ParentNode | Element): void {
  const anchors: HTMLAnchorElement[] =
    root instanceof HTMLAnchorElement
      ? [root]
      : Array.from(root.querySelectorAll<HTMLAnchorElement>("a[href]"));

  for (const anchor of anchors) {
    const href = anchor.getAttribute("href");
    if (!href) {
      continue;
    }
    if (anchor.getAttribute(PROCESSED_ATTR) === "1") {
      const known = anchor.dataset[CLEANED_HREF];
      if (known === href) {
        continue;
      }
      // React recycled this anchor to a new href; clear stale metadata before re-evaluating.
      delete anchor.dataset[ORIGINAL_HREF];
      delete anchor.dataset[CLEANED_HREF];
    }
    const cleaned = cleanUrl(href);
    anchor.setAttribute(PROCESSED_ATTR, "1");
    if (cleaned === null || cleaned === href) {
      anchor.dataset[CLEANED_HREF] = href;
      continue;
    }
    anchor.dataset[ORIGINAL_HREF] = href;
    anchor.dataset[CLEANED_HREF] = cleaned;
    anchor.setAttribute("href", cleaned);
  }
}
