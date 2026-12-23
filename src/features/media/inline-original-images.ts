import type { FeatureContext, FeatureModule } from "../registry.ts";
import { getCapturedMediaMetadata } from "./media-buttons.ts";
import { isOriginalImageUrl, normalizeImageUrl } from "./urls.ts";

const PROCESSED_ATTR = "data-av-orig-image";
const ORIGINAL_SRC = "avOriginalSrc";
const ORIGINAL_SRCSET = "avOriginalSrcset";
const UPGRADED_SRC = "avUpgradedSrc";

const IMAGE_SELECTOR = 'img[src*="pbs.twimg.com/media"]';
const MARKER_SELECTOR =
  `img[${PROCESSED_ATTR}], img[data-av-original-src], img[data-av-original-srcset], img[data-av-upgraded-src]`;

/**
 * Serves timeline photos at `name=orig` instead of the size X picked for the slot.
 *
 * The same normalisation the downloader uses, pointed at the displayed `src`. Off by default:
 * an original-quality image is several times the bytes of the `900x900` X serves, and that is
 * the viewer's bandwidth to spend.
 */
export function upgradeImage(img: HTMLImageElement): boolean {
  const current = img.getAttribute("src");
  if (!current) {
    return false;
  }
  const shown = normalizeImageUrl(current, { preferOriginal: true });
  if (!shown || shown.url === current) {
    return false;
  }
  const captured = getCapturedMediaMetadata({ tweetId: null, mediaId: shown.mediaId, poster: current, includePhoto: true });
  const normalized = normalizeImageUrl(current, { uploadedAs: captured?.poster ?? null }) ?? shown;

  if (img.dataset[ORIGINAL_SRC] === undefined) {
    img.dataset[ORIGINAL_SRC] = current;
    // Captured even though X does not currently set it: if that changes, a stale srcset would
    // silently out-rank the src we just upgraded, and the feature would look like it did nothing.
    img.dataset[ORIGINAL_SRCSET] = img.getAttribute("srcset") ?? "";
  }
  // X does not hold an `orig` rendition for every media item -- some 404, and a broken <img> in
  // the timeline is far worse than a slightly softer one. Revert that image the moment its
  // upgraded URL fails, so the failure mode is "no change", never "no picture".
  img.removeAttribute("srcset");
  otherOriginals.set(img, normalized.fallbackUrls.filter(isOriginalImageUrl));
  showOriginal(img, normalized.url);
  return true;
}

/** The same photo in the other format it may have been uploaded in. */
const otherOriginals = new WeakMap<HTMLImageElement, string[]>();

function showOriginal(img: HTMLImageElement, url: string): void {
  img.addEventListener("error", onUpgradeError, { once: true });
  img.dataset[UPGRADED_SRC] = url;
  img.setAttribute("src", url);
}

function onUpgradeError(event: Event): void {
  const img = event.currentTarget as HTMLImageElement;
  if (img.dataset[ORIGINAL_SRC] === undefined) {
    return;
  }
  const current = img.getAttribute("src");
  const upgraded = img.dataset[UPGRADED_SRC];
  if (upgraded !== undefined && current !== upgraded) {
    // X recycled this <img> to a different photo before the error event fired; do not clobber it.
    clearUpgradeMetadata(img);
    return;
  }
  const other = otherOriginals.get(img)?.shift();
  if (other) {
    showOriginal(img, other);
    return;
  }
  restoreImage(img);
  // Left marked as processed: retrying would fail again on every mutation batch.
  img.setAttribute(PROCESSED_ATTR, "1");
}

function clearUpgradeMetadata(img: HTMLImageElement): void {
  img.removeEventListener("error", onUpgradeError);
  delete img.dataset[ORIGINAL_SRC];
  delete img.dataset[ORIGINAL_SRCSET];
  delete img.dataset[UPGRADED_SRC];
  img.removeAttribute(PROCESSED_ATTR);
}

export function restoreImage(img: HTMLImageElement): void {
  img.removeEventListener("error", onUpgradeError);
  const current = img.getAttribute("src");
  const upgraded = img.dataset[UPGRADED_SRC];
  const stillHoldingUpgrade = upgraded === undefined || current === upgraded;
  const original = img.dataset[ORIGINAL_SRC];
  if (original !== undefined) {
    if (stillHoldingUpgrade) {
      img.setAttribute("src", original);
    }
    delete img.dataset[ORIGINAL_SRC];
  }
  const srcset = img.dataset[ORIGINAL_SRCSET];
  if (srcset !== undefined) {
    if (srcset.length > 0 && stillHoldingUpgrade) {
      img.setAttribute("srcset", srcset);
    }
    delete img.dataset[ORIGINAL_SRCSET];
  }
  delete img.dataset[UPGRADED_SRC];
  img.removeAttribute(PROCESSED_ATTR);
}

export const inlineOriginalImagesFeature: FeatureModule = {
  id: "media.inlineOriginalImages",
  title: "Show images at original quality",
  category: "media",

  init(ctx: FeatureContext) {
    if (!ctx.settings.media.inlineOriginalImages) {
      return;
    }
    scan(document);
    ctx.diagnostics.info("Original-quality images initialized");
  },

  apply(ctx: FeatureContext, root: ParentNode, addedNodes?: Element[]) {
    if (!ctx.settings.media.inlineOriginalImages) {
      restoreProcessedImages();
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

  destroy(ctx: FeatureContext) {
    restoreProcessedImages();
    ctx.diagnostics.info("Original-quality images destroyed");
  }
};

function restoreProcessedImages(): void {
  for (const img of Array.from(document.querySelectorAll<HTMLImageElement>("img"))) {
    if (
      img.hasAttribute(PROCESSED_ATTR) ||
      img.dataset[ORIGINAL_SRC] !== undefined ||
      img.dataset[ORIGINAL_SRCSET] !== undefined
    ) {
      restoreImage(img);
    }
  }
}

function scan(root: ParentNode | Element): void {
  restoreStaleImages(root);

  const rootElement = root instanceof Element ? root : null;
  const images: HTMLImageElement[] =
    rootElement?.matches(IMAGE_SELECTOR)
      ? [root as HTMLImageElement]
      : Array.from(root.querySelectorAll<HTMLImageElement>(IMAGE_SELECTOR));

  for (const img of images) {
    if (img.getAttribute(PROCESSED_ATTR) === "1") {
      const current = img.getAttribute("src");
      const upgraded = img.dataset[UPGRADED_SRC];
      const original = img.dataset[ORIGINAL_SRC];
      if (upgraded && current !== upgraded && current !== original) {
        // React recycled this <img> to a different pbs.twimg.com/media URL. Clear stale metadata
        // and upgrade the new URL cleanly.
        clearUpgradeMetadata(img);
      } else {
        continue;
      }
    }
    // Marked before the upgrade is attempted: an image whose URL is already `name=orig` needs no
    // rewrite, and re-testing it on every mutation batch is pure work.
    img.setAttribute(PROCESSED_ATTR, "1");
    upgradeImage(img);
  }
}

function restoreStaleImages(root: ParentNode | Element): void {
  const rootElement = root instanceof Element ? root : null;
  const markedImages: HTMLImageElement[] = [];

  if (rootElement?.matches(MARKER_SELECTOR)) {
    markedImages.push(rootElement as HTMLImageElement);
  }
  markedImages.push(...Array.from(root.querySelectorAll<HTMLImageElement>(MARKER_SELECTOR)));

  for (const img of markedImages) {
    if (!img.matches(IMAGE_SELECTOR)) {
      restoreImage(img);
    }
  }
}
