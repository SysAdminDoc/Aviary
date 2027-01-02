import type { FeatureContext, FeatureModule } from "../registry.ts";
import { collectArticles } from "../../platform/article-dom.ts";
import { errorDetails } from "../../platform/errors.ts";
import { ft } from "../core/feature-i18n.ts";
import { removeFeatureToast, showFeatureToast } from "../core/feature-toast.ts";
import {
  addPostControl,
  POST_CONTROL_CLASS,
  POST_CONTROL_ORDER,
  releasePostControlStyle,
  removePostControl,
  usePostControlStyle
} from "../core/post-control.ts";
import { Aria2History } from "../integrations/aria2.ts";
import { explainServiceError, isUnreachable } from "../integrations/service-error.ts";
import {
  isMediaContextDownloadMessage,
  isMediaContextPermissionDeniedMessage
} from "../../extension/media-context-menu.ts";
import type { CapturedGraphqlPayload } from "../../page/page-agent.ts";
import type { PageBridge } from "../../platform/page-bridge.ts";
import type { VideoDownloadHeight } from "../../platform/settings.ts";
import {
  createDownloader,
  DownloadPermissionError,
  UserscriptDownloadPermissionError,
  queryExtensionDownload,
  requestDownloadPermissionSurface,
  type Downloader
} from "./downloader.ts";
import { mediaIdentityHash } from "../export/assets.ts";
import {
  extractMediaViewer,
  extractTweet,
  mediaIdentity,
  VIEWER_DIALOG_SELECTOR,
  type ExtractedMedia,
  type ExtractedTweet
} from "./extract.ts";
import { MediaMetadataCache, type CapturedMediaMetadata } from "./media-metadata.ts";
import { DOWNLOAD_BUTTON_TIMEOUT_MS, sharedDownloadWatcher } from "./download-watch.ts";
import {
  compareVariantQuality,
  isSaveableVariantUrl,
  pickDownloadVariant,
  postMediaAt,
  VIDEO_CONTAINER_SELECTOR,
  type VideoVariant
} from "./video-extract.ts";
import {
  bestObservedAdaptive,
  buildYtDlpCommand,
  handoffToYtDlp,
  isYtDlpOutdated,
  readYtDlpJob,
  shouldOfferAdaptiveHelper,
  YTDLP_FORMAT_POLICY,
  YTDLP_SAFE_VERSION,
  type ObservedAdaptiveCandidate,
  type YtDlpJobStatus
} from "./yt-dlp-helper.ts";
import { MediaHistory, type MediaMatchKind } from "./history.ts";
import { rememberLastDownload } from "./last-download.ts";
import { claimSave, type SaveItem } from "./claim-save.ts";
import { expectedMediaId, removeGifNotice } from "./gif-save.ts";
import { holdJobs } from "./job-locks.ts";
import { DownloadQueue } from "./queue.ts";
import { renderFilename } from "./template.ts";
import { imageFilename, isOriginalImageUrl } from "./urls.ts";
import { mediaSidecarRequest, saveMediaSidecar } from "./sidecar.ts";
import { imageMetadataFor } from "./xmp.ts";
import {
  normalizeDownloadQuality,
  type DownloadQualityLabel,
  type DownloadQualityReceipt
} from "../../extension/download-state.ts";

const FEATURE_ID = "media.buttons";
const STYLE_ID = "av-media-buttons";
const BUTTON_ATTR = "data-av-media-button";
const ACTION_ATTR = "data-av-media-action";
const COPY_ACTION_ATTR = "data-av-media-copy";
const ACTION_SLOT_ATTR = "data-av-media-action-slot";
const HELPER_SLOT_ATTR = "data-av-media-helper-slot";
const HELPER_ACTION_ATTR = "data-av-media-helper-action";
const PROCESSED_ATTR = "data-av-media-processed";
const DOWNLOADED_ATTR = "data-av-downloaded";
/** The viewer address this Download button was made for. */
const VIEWER_ATTR = "data-av-media-viewer";
const MEDIA_HOST_SELECTOR =
  '[data-testid="tweetPhoto"], [data-testid="videoPlayer"], [data-testid="videoComponent"], audio';
const MEDIA_MUTATION_SELECTOR =
  '[data-testid="tweetPhoto"], [data-testid="tweetPhoto"] img, ' +
  '[data-testid="videoPlayer"], [data-testid="videoComponent"], video, source, ' +
  `audio, track, [role="group"], [data-testid="reply"], ${VIEWER_DIALOG_SELECTOR}`;
const CONTEXT_TARGET_MAX_AGE_MS = 30_000;

type ExtensionMessageListener = (
  message: unknown,
  sender: unknown,
  sendResponse: (response?: unknown) => void
) => boolean | undefined;

interface PendingContextTarget {
  article: Element;
  host: HTMLElement;
  capturedAt: number;
}

interface ResolvedTarget {
  url: string;
  fallbackUrls?: string[];
  quality: DownloadQualityReceipt;
  fallbackQualities?: DownloadQualityReceipt[];
  mediaId: string | null;
  ext: string;
  helperOnly?: boolean;
  adaptive?: ObservedAdaptiveCandidate;
}

interface PrimaryDownloadAsset {
  media: ExtractedMedia;
  index: number;
  target: ResolvedTarget;
}

interface AdaptiveDownloadAsset {
  media: ExtractedMedia;
  index: number;
  candidate: ObservedAdaptiveCandidate;
}

let downloader: Downloader | undefined;
/**
 * One per page: the background reports a download's terminal state to the tab, not to a caller,
 * so the listener has to outlive any single click.
 */
const downloadWatcher = sharedDownloadWatcher();
let history: MediaHistory | undefined;
let aria2History: Aria2History | undefined;
let queue: DownloadQueue | undefined;
let appliedPreferOriginalImages: boolean | undefined;
let appliedVideoDownloadHeight: VideoDownloadHeight | undefined;
let appliedCopyMediaLinks: boolean | undefined;
let appliedConvertGifs: boolean | undefined;
/** The word on the buttons, which changes with the language and when its translations arrive. */
let appliedLabel: string | undefined;
let appliedMetadataVersion: number | undefined;
let appliedIntegrations: FeatureContext["settings"]["integrations"] | undefined;
const mediaMetadataCache = new MediaMetadataCache();
let subscribedBridge: PageBridge | undefined;
/** The grant page is opened once per session, never once per failed button. */
let permissionSurfaceOpened = false;
let pendingContextTarget: PendingContextTarget | undefined;
let contextMenuListener: ((event: MouseEvent) => void) | undefined;
let extensionMessageListener: ExtensionMessageListener | undefined;
let lifecycleGeneration = 0;
/** Stops saves that haven't reached the browser yet. */
let saves = new AbortController();
const buttonResetTimers = new WeakMap<HTMLButtonElement, ReturnType<typeof setTimeout>>();
let viewerButton: HTMLButtonElement | undefined;

export const mediaButtonsFeature: FeatureModule = {
  id: FEATURE_ID,
  title: "One-click media",
  category: "media",

  async init(ctx) {
    if (ctx.settings.media.buttons) {
      subscribeToMediaMetadata(ctx);
    }
    downloadWatcher.start();
    // Only when the feature is on. This used to run unconditionally, so a user with media
    // buttons disabled still got `position: relative` forced onto every tweetPhoto -- which
    // collapses the image to zero height wherever X anchors it to a taller ancestor.
    if (ctx.settings.media.buttons) {
      ensureMediaStyle();
    }
    aria2History = new Aria2History(ctx.storage);
    await aria2History.load();
    // Gated on `enabled`, not merely on a configured endpoint: turning the integration off left
    // the endpoint string in place, so every boot still called the user's aria2. Wrapped as well
    // because reconciling a history is housekeeping -- it must never be able to take the Save
    // buttons down with it (local-only mode made that reachable).
    if (ctx.settings.integrations.aria2.enabled && ctx.settings.integrations.aria2.endpoint) {
      try {
        await aria2History.reconcile({
          endpoint: ctx.settings.integrations.aria2.endpoint,
          secret: ctx.settings.integrations.aria2.secret
        });
      } catch (error) {
        ctx.diagnostics.warn("Aria2 history reconcile skipped", errorDetails(error));
      }
    }
    saves = new AbortController();
    downloader = createDownloader({
      integrations: ctx.settings.integrations,
      aria2History,
      onWarn: (message, details) => ctx.diagnostics.warn(message, details)
    });
    appliedIntegrations = ctx.settings.integrations;
    queue = new DownloadQueue(ctx.storage, (error) => {
      ctx.diagnostics.error("Media queue failed to save", errorDetails(error));
    });
    await queue.load();
    history = new MediaHistory(ctx.storage, undefined, (error) => {
      ctx.diagnostics.error("Media history failed to save", errorDetails(error));
    });
    try {
      await history.load();
    } catch (error) {
      ctx.diagnostics.warn("Media history failed to load", errorDetails(error));
    }
    installContextDownload(ctx);
    applyToggleClass(ctx);
    appliedPreferOriginalImages = ctx.settings.media.preferOriginalImages;
    appliedVideoDownloadHeight = ctx.settings.media.videoDownloadHeight;
    appliedCopyMediaLinks = ctx.settings.media.copyMediaLinks;
    appliedConvertGifs = ctx.settings.media.convertGifs;
    appliedLabel = ft(ctx, "Download");
    appliedMetadataVersion = mediaMetadataCache.version;
    scanArticles(document, ctx);
    decorateMediaViewer(ctx);
    ctx.diagnostics.info("Media buttons initialized", { history: history.size() });
  },

  apply(ctx, root, addedNodes) {
    // Control Center replaces `ctx.settings.integrations` on Save/Preset/Import/Reset. Refresh
    // the downloader whenever that reference changes so disabling or editing Aria2 takes effect
    // immediately without leaking URLs or secrets to the previous endpoint.
    if (appliedIntegrations !== ctx.settings.integrations) {
      downloader = createDownloader({
        integrations: ctx.settings.integrations,
        ...(aria2History ? { aria2History } : {}),
        onWarn: (message, details) => ctx.diagnostics.warn(message, details)
      });
      appliedIntegrations = ctx.settings.integrations;
    }
    applyToggleClass(ctx);
    if (!ctx.settings.media.buttons) {
      unsubscribeFromMediaMetadata();
      // Keep metadata observed during this page session so toggling the controls back on can
      // restore the highest-quality video action without waiting for X to repeat its GraphQL
      // response. The cache is still cleared during destroy, so it never crosses a navigation.
      clearDecorations();
      pendingContextTarget = undefined;
      appliedPreferOriginalImages = undefined;
      appliedVideoDownloadHeight = undefined;
      appliedCopyMediaLinks = undefined;
      appliedConvertGifs = undefined;
      appliedLabel = undefined;
      appliedMetadataVersion = undefined;
      return;
    }
    subscribeToMediaMetadata(ctx);
    let needsFullScan = false;
    if (
      (appliedPreferOriginalImages !== undefined &&
        appliedPreferOriginalImages !== ctx.settings.media.preferOriginalImages) ||
      appliedVideoDownloadHeight !== ctx.settings.media.videoDownloadHeight
    ) {
      // The extracted media object is captured by each button's click handler. Rebuild when the
      // preference changes so an already-rendered Save button cannot keep the old URL choice.
      clearDecorations();
      needsFullScan = true;
    }
    if (
      appliedCopyMediaLinks !== undefined &&
      appliedCopyMediaLinks !== ctx.settings.media.copyMediaLinks
    ) {
      // The copy action shares the post-level slot with Download. Rebuild the slot when its
      // visibility changes so an already-rendered timeline updates without a reload.
      clearDecorations();
      needsFullScan = true;
    }
    if (appliedConvertGifs !== undefined && appliedConvertGifs !== ctx.settings.media.convertGifs) {
      // A GIF saved as MP4 isn't saved as a GIF, so its Downloaded mark changes with the setting.
      clearDecorations();
      needsFullScan = true;
    }
    if (appliedLabel !== undefined && appliedLabel !== ft(ctx, "Download")) {
      clearDecorations();
      needsFullScan = true;
    }
    if (
      appliedMetadataVersion !== undefined &&
      appliedMetadataVersion !== mediaMetadataCache.version
    ) {
      // A GraphQL response can arrive after X has mounted a blob-backed player. Re-extract the
      // article so its closures pick up the direct variant and the real poster from the cache.
      clearDecorations();
      needsFullScan = true;
    }
    if (needsFullScan) {
      applyToggleClass(ctx);
    }
    appliedPreferOriginalImages = ctx.settings.media.preferOriginalImages;
    appliedVideoDownloadHeight = ctx.settings.media.videoDownloadHeight;
    appliedCopyMediaLinks = ctx.settings.media.copyMediaLinks;
    appliedConvertGifs = ctx.settings.media.convertGifs;
    appliedLabel = ft(ctx, "Download");
    appliedMetadataVersion = mediaMetadataCache.version;
    ensureMediaStyle();
    decorateMediaViewer(ctx);
    if (needsFullScan || !addedNodes || addedNodes.length === 0) {
      scanArticles(root, ctx);
      return;
    }
    for (const node of addedNodes) {
      // Our own button insertion is also observed. Skip that one mutation, but reconcile every
      // X-owned addition: virtualized timeline cells keep the article element while replacing
      // its media subtree, so a once-only processed marker cannot prove controls still exist.
      if (
        node.hasAttribute(BUTTON_ATTR) ||
        node.hasAttribute(COPY_ACTION_ATTR) ||
        node.hasAttribute(ACTION_SLOT_ATTR) ||
        node.hasAttribute(HELPER_SLOT_ATTR) ||
        node.hasAttribute(HELPER_ACTION_ATTR)
      ) {
        continue;
      }
      if (needsMutationReconcile(node)) {
        scanArticles(node, ctx, true);
      }
    }
  },

  async destroy(ctx) {
    lifecycleGeneration += 1;
    saves.abort();
    uninstallContextDownload();
    downloadWatcher.stop();
    clearDecorations();
    downloader = undefined;
    history = undefined;
    aria2History = undefined;
    await queue?.flush();
    queue = undefined;
    appliedPreferOriginalImages = undefined;
    appliedVideoDownloadHeight = undefined;
    appliedCopyMediaLinks = undefined;
    appliedConvertGifs = undefined;
    appliedLabel = undefined;
    appliedMetadataVersion = undefined;
    appliedIntegrations = undefined;
    mediaMetadataCache.clear();
    // Same reason as copy-post-link: the toast host is on <html> with a live timer.
    removeFeatureToast(FEATURE_ID);
    removeGifNotice();
    unsubscribeFromMediaMetadata();
    subscribedBridge = undefined;
    ctx.diagnostics.info("Media buttons destroyed");
  },

  getStatus() {
    if (!queue) {
      return { ok: true, message: "Media buttons idle" };
    }
    const snapshot = queue.snapshot();
    return {
      ok: snapshot.failed === 0,
      message: `Downloads: ${snapshot.completed} ok / ${snapshot.duplicate} dup / ${snapshot.failed} fail`,
      details: { ...snapshot }
    };
  }
};

export function getMediaQueue(): DownloadQueue | undefined {
  return queue;
}

export function getMediaHistory(): MediaHistory | undefined {
  return history;
}

export function getAria2History(): Aria2History | undefined {
  return aria2History;
}

/** Rebuilds visible controls so their completed-history marker matches the current index. */
export function refreshMediaDownloadMarkers(ctx: FeatureContext): void {
  clearDecorations();
  if (!ctx.settings.media.buttons) return;
  applyToggleClass(ctx);
  ensureMediaStyle();
  scanArticles(document, ctx);
  decorateMediaViewer(ctx);
}

/**
 * The live queue, histories and captured metadata, handed through `ctx.mediaState` to the panel,
 * the batch downloader and export. In the extension those run in the panel chunk, whose own copy of
 * this module never starts, so a direct import there reads an empty queue.
 */
export interface MediaStateReader {
  queue(): DownloadQueue | undefined;
  history(): MediaHistory | undefined;
  aria2History(): Aria2History | undefined;
  capturedMetadata: typeof getCapturedMediaMetadata;
  refreshMarkers(): void;
}

export function mediaStateReader(ctx: FeatureContext): MediaStateReader {
  return {
    queue: getMediaQueue,
    history: getMediaHistory,
    aria2History: getAria2History,
    capturedMetadata: getCapturedMediaMetadata,
    refreshMarkers: () => refreshMediaDownloadMarkers(ctx)
  };
}

/** What a module outside the media feature reads: the first chunk's state when there's a split. */
export function mediaState(ctx: FeatureContext): MediaStateReader {
  return ctx.mediaState ?? mediaStateReader(ctx);
}

/** Exposed for the headed compatibility lane and for the page bridge contract test. */
export function ingestMediaMetadata(payload: CapturedGraphqlPayload | unknown): number {
  return mediaMetadataCache.ingest(payload);
}

export function mediaMetadataCacheSize(): number {
  return mediaMetadataCache.size;
}

/** Gives local export capture access to the same metadata already observed by the media feature. */
export function getCapturedMediaMetadata(args: {
  tweetId: string | null;
  mediaId: string | null;
  poster: string | null;
  includePhoto?: boolean;
}): ReturnType<MediaMetadataCache["find"]> {
  return mediaMetadataCache.find(args.tweetId, args.mediaId, args.poster, args.includePhoto === true);
}

/** Held so `destroy` can unsubscribe the exact closure this registered. */
let graphqlHandler: ((payload: unknown) => void) | undefined;
let mediaMetadataHandler: ((payload: unknown) => void) | undefined;

function subscribeToMediaMetadata(ctx: FeatureContext): void {
  const bridge = ctx.pageBridge;
  if (!bridge || subscribedBridge === bridge) {
    return;
  }
  unsubscribeFromMediaMetadata();
  subscribedBridge = bridge;
  const onMediaMetadata = (bridge as Partial<PageBridge>).onMediaMetadata;
  const ingest = (payload: unknown): void => {
    const changed = onMediaMetadata
      ? mediaMetadataCache.ingestMetadata([payload as CapturedMediaMetadata])
      : mediaMetadataCache.ingest(payload as CapturedGraphqlPayload);
    if (changed > 0 && ctx.settings.media.buttons) {
      ctx.requestApply();
    }
  };
  if (typeof onMediaMetadata === "function") {
    mediaMetadataHandler = ingest;
    onMediaMetadata.call(bridge, mediaMetadataHandler);
  } else {
    // Compatibility with the small bridge doubles used by older consumers and tests.
    graphqlHandler = ingest;
    bridge.on("graphql", graphqlHandler);
  }
}

/**
 * The bridge has no idea a feature was suspended, so an unsubscribed handler stays live and every
 * later page event is ingested once per accumulated closure.
 */
function unsubscribeFromMediaMetadata(): void {
  if (graphqlHandler) subscribedBridge?.off("graphql", graphqlHandler);
  if (mediaMetadataHandler) subscribedBridge?.offMediaMetadata(mediaMetadataHandler);
  graphqlHandler = undefined;
  mediaMetadataHandler = undefined;
  subscribedBridge = undefined;
}

function applyToggleClass(ctx: FeatureContext): void {
  document.documentElement.classList.toggle(
    "av-media-buttons-enabled",
    ctx.settings.media.buttons
  );
}

function clearDecorations(): void {
  removeViewerButton();
  document.getElementById(STYLE_ID)?.remove();
  releasePostControlStyle(FEATURE_ID);
  document.documentElement.classList.remove("av-media-buttons-enabled");
  for (const article of Array.from(document.querySelectorAll(`[${PROCESSED_ATTR}]`))) {
    article.removeAttribute(PROCESSED_ATTR);
  }
  for (const button of Array.from(document.querySelectorAll(`[${BUTTON_ATTR}]`))) {
    button.remove();
  }
  for (const slot of Array.from(
    document.querySelectorAll(`[${ACTION_SLOT_ATTR}], [${HELPER_SLOT_ATTR}]`)
  )) {
    removePostControl(slot);
  }
}

function installContextDownload(ctx: FeatureContext): void {
  const runtime = globalThis.chrome?.runtime;
  if (!runtime?.id || !runtime.onMessage || contextMenuListener || extensionMessageListener) {
    return;
  }

  contextMenuListener = (event) => {
    pendingContextTarget = ctx.settings.media.buttons
      ? contextTarget(event.target)
      : undefined;
  };
  // On the window, beside browser-context-menu.ts, which stops the event before the document.
  window.addEventListener("contextmenu", contextMenuListener, true);

  extensionMessageListener = (message, sender, sendResponse) => {
    if (isMediaContextPermissionDeniedMessage(message, sender)) {
      showFeatureToast(
        ft(ctx, "Download access wasn't granted. Open Aviary Options to enable browser downloads."),
        { owner: FEATURE_ID, tone: "error", ctx }
      );
      sendResponse({ ok: false, reason: "permission-denied" });
      return false;
    }
    if (!isMediaContextDownloadMessage(message, sender)) {
      return false;
    }

    void downloadContextTarget(ctx).then(
      (ok) => sendResponse({ ok }),
      (error: unknown) => {
        ctx.diagnostics.error("Context media download failed", errorDetails(error));
        showFeatureToast(ft(ctx, "Media download failed. Try the on-post button again."), {
          owner: FEATURE_ID,
          tone: "error",
          ctx
        });
        sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) });
      }
    );
    return true;
  };
  runtime.onMessage.addListener(extensionMessageListener);
}

function uninstallContextDownload(): void {
  if (contextMenuListener) {
    window.removeEventListener("contextmenu", contextMenuListener, true);
    contextMenuListener = undefined;
  }
  const onMessage = globalThis.chrome?.runtime?.onMessage;
  if (extensionMessageListener && onMessage?.removeListener) {
    onMessage.removeListener(extensionMessageListener);
  }
  extensionMessageListener = undefined;
  pendingContextTarget = undefined;
}

function contextTarget(rawTarget: EventTarget | null): PendingContextTarget | undefined {
  // The native context-menu item is registered for all X contexts; this page-side target is what
  // tells it which actual post media the user right-clicked.
  const found = postMediaAt(rawTarget);
  return found ? { ...found, capturedAt: Date.now() } : undefined;
}

async function downloadContextTarget(ctx: FeatureContext): Promise<boolean> {
  const pending = pendingContextTarget;
  pendingContextTarget = undefined;
  if (
    !ctx.settings.media.buttons ||
    !pending ||
    !pending.article.isConnected ||
    !pending.host.isConnected ||
    Date.now() - pending.capturedAt > CONTEXT_TARGET_MAX_AGE_MS
  ) {
    showFeatureToast(ft(ctx, "Right-click an image or video first, then choose Aviary download."), {
      owner: FEATURE_ID,
      tone: "error",
      ctx
    });
    return false;
  }

  const tweet = extractTweetForContext(pending.article, ctx);
  const wantsVideo = pending.host.matches(VIDEO_CONTAINER_SELECTOR);
  const index = tweet.media.findIndex((media) => {
    const target = resolveTarget(media);
    if (wantsVideo) {
      return (
        media.kind === "video" &&
        media.video?.container === pending.host &&
        target !== null &&
        target.helperOnly !== true
      );
    }
    return (
      media.kind === "photo" &&
      media.source.closest('[data-testid="tweetPhoto"]') === pending.host &&
      target !== null &&
      target.helperOnly !== true
    );
  });
  const media = tweet.media[index];
  if (!media) {
    showFeatureToast(
      ft(
        ctx,
        wantsVideo
          ? "The direct video is still loading. Try again in a moment."
          : "This image isn't available to download."
      ),
      { owner: FEATURE_ID, tone: "error", ctx }
    );
    return false;
  }

  const container = resolveContainer(media);
  if (!container) {
    return false;
  }
  let button = container.querySelector<HTMLButtonElement>(
    `[${BUTTON_ATTR}="${media.kind}"]`
  );
  if (!button) {
    button = buildButton(media, index, tweet, ctx);
    container.append(button);
    positionButton(button, container);
  }
  await handleDownload(media, index, tweet, ctx, button);
  return true;
}

function extractTweetForContext(article: Element, ctx: FeatureContext): ExtractedTweet {
  return extractTweet(article, {
    preferOriginalImages: ctx.settings.media.preferOriginalImages,
    mediaMetadata: ({ tweetId, mediaId, poster, includePhoto }) =>
      mediaMetadataCache.find(tweetId, mediaId, poster, includePhoto === true)
  });
}

function scanArticles(
  root: ParentNode | Element,
  ctx: FeatureContext,
  force = false
): void {
  if (!ctx.settings.media.buttons) {
    return;
  }
  const articles = collectArticles(root, { includeClosest: true });
  for (const article of articles) {
    if (!force && article.getAttribute(PROCESSED_ATTR) === "1") {
      if (
        (article.querySelector(`[${BUTTON_ATTR}]`) &&
          (article.querySelector(`[${ACTION_ATTR}]`) || !findActionGroup(article))) ||
        !article.querySelector(MEDIA_HOST_SELECTOR)
      ) {
        continue;
      }
    }
    const tweet = extractTweetForContext(article, ctx);
    if (tweet.media.length === 0) {
      // Mark text-only and still-building shells too. A later media-specific mutation forces a
      // reconciliation, while ordinary reply/count/control churn no longer re-extracts a post.
      article.setAttribute(PROCESSED_ATTR, "1");
      continue;
    }
    decorateArticle(tweet, ctx);
    article.setAttribute(PROCESSED_ATTR, "1");
  }
}

function needsMutationReconcile(node: Element): boolean {
  const closestArticle = node.closest('article[data-testid="tweet"]');
  if (closestArticle && closestArticle.getAttribute(PROCESSED_ATTR) !== "1") {
    return true;
  }
  if (node.matches('article[data-testid="tweet"]')) {
    return (
      node.getAttribute(PROCESSED_ATTR) !== "1" ||
      ((!node.querySelector(`[${BUTTON_ATTR}]`) ||
        (findActionGroup(node) !== null && !node.querySelector(`[${ACTION_ATTR}]`))) &&
        node.querySelector(MEDIA_HOST_SELECTOR) !== null)
    );
  }
  return node.matches(MEDIA_MUTATION_SELECTOR) || node.querySelector(MEDIA_MUTATION_SELECTOR) !== null;
}

/** X may already have detached the whole dialog from the document. */
function removeViewerButton(): void {
  if (!viewerButton) return;
  clearButtonRestore(viewerButton);
  viewerButton.remove();
  viewerButton = undefined;
}

/** The player and action bar can mount separately. Keep one button and re-read the slide on click. */
function decorateMediaViewer(ctx: FeatureContext): void {
  const path = location.pathname;
  const viewer = extractViewerForContext(path, ctx);
  const media = viewer?.tweet.media[0];
  if (!viewer || !media) return removeViewerButton();
  const target = resolveTarget(media, ctx.settings.media.videoDownloadHeight);
  const helperEnabled = ctx.settings.integrations.ytDlp.enabled;
  if (!target && media.kind !== "video") return removeViewerButton();
  if (target?.helperOnly && !helperEnabled) return removeViewerButton();
  const bar = Array.from(viewer.dialog.querySelectorAll<HTMLElement>('[role="group"]'))
    .find((group) =>
      group.closest(VIEWER_DIALOG_SELECTOR) === viewer.dialog &&
      !group.closest(`article, ${VIDEO_CONTAINER_SELECTOR}, [hidden], [aria-hidden="true"]`) &&
      !group.querySelector("video")
    );
  const host = bar ?? viewer.dialog;
  const isHelperAction = Boolean(target?.helperOnly && helperEnabled);
  if (
    viewerButton?.getAttribute(VIEWER_ATTR) === path &&
    viewerButton.parentElement === host &&
    viewerButton.hasAttribute(HELPER_ACTION_ATTR) === isHelperAction &&
    (viewerButton.dataset.pendingVideo === "true") === !target
  ) return;
  removeViewerButton();
  const button = buildButton(media, viewer.index, viewer.tweet, ctx, () => {
    const current = extractViewerForContext(location.pathname, ctx);
    const shown = current?.tweet.media[0];
    return current && shown ? { media: shown, index: current.index, tweet: current.tweet } : null;
  });
  button.setAttribute(VIEWER_ATTR, path);
  button.dataset.avViewerPlacement = bar ? "bar" : "corner";
  if (!target) {
    button.dataset.pendingVideo = "true";
    button.disabled = true;
    button.setAttribute("aria-label", ft(ctx, "The direct video is still loading. Try again in a moment."));
  }
  host.append(button);
  viewerButton = button;
}

function extractViewerForContext(path: string, ctx: FeatureContext): ReturnType<typeof extractMediaViewer> {
  if (!ctx.settings.media.buttons) return null;
  return extractMediaViewer(document, path, {
    preferOriginalImages: ctx.settings.media.preferOriginalImages,
    mediaMetadata: ({ tweetId, mediaId, poster, includePhoto }) =>
      mediaMetadataCache.find(tweetId, mediaId, poster, includePhoto === true)
  });
}

function decorateArticle(tweet: ExtractedTweet, ctx: FeatureContext): void {
  decoratePostAction(tweet, ctx);
  tweet.media.forEach((media, index) => {
    const container = resolveContainer(media);
    if (!container || hasOwnButton(container, media.kind)) {
      return;
    }
    // No button at all when nothing can be saved. X streams timeline video through MediaSource,
    // so the only variant is a `blob:` handle -- offering a control that can never work (and
    // used to report "Saved") is worse than offering none. The poster still gets its Thumbnail
    // button, so a video post is not left bare.
    const target = resolveTarget(media);
    if (!target || target.helperOnly) {
      return;
    }
    const button = buildButton(media, index, tweet, ctx);
    container.append(button);
    positionButton(button, container);
  });
}

function decoratePostAction(tweet: ExtractedTweet, ctx: FeatureContext): void {
  const group = findActionGroup(tweet.article);
  if (group?.querySelector(`[${ACTION_ATTR}], [${HELPER_ACTION_ATTR}]`)) {
    return;
  }
  if (!group) return;

  const limit = ctx.settings.media.videoDownloadHeight;
  const assets = primaryDownloadAssets(tweet, limit);
  const adaptiveAssets = primaryAdaptiveAssets(tweet);
  const hasPendingVideo =
    tweet.media.some((media) => media.kind === "video" && resolveTarget(media) === null) ||
    (tweet.article.querySelector(VIDEO_CONTAINER_SELECTOR) !== null &&
      !tweet.media.some((media) => media.kind === "video"));
  if (assets.length === 0 && adaptiveAssets.length === 0 && !hasPendingVideo) {
    return;
  }

  if (assets.length > 0 || hasPendingVideo) {
    const slot = document.createElement("div");
    slot.className = "av-media-action-slot";
    slot.setAttribute(ACTION_SLOT_ATTR, "1");
    // Do not silently save only the photos from a mixed post while its direct video is still
    // resolving. Metadata arrival rebuilds this control with the complete primary-asset set.
    const button = buildPostAction(tweet, hasPendingVideo ? [] : assets, ctx);
    slot.append(button);
    if (ctx.settings.media.copyMediaLinks && !hasPendingVideo && assets.length > 0) {
      slot.append(buildCopyMediaAction(assets, ctx));
    }
    addPostControl(group, slot, POST_CONTROL_ORDER.download);
  }
  for (const asset of adaptiveAssets) {
    addPostControl(group, buildYtDlpSlot(tweet, asset, ctx), POST_CONTROL_ORDER.helper);
  }
}

function findActionGroup(article: Element): HTMLElement | null {
  const reply = article.querySelector<HTMLElement>('[data-testid="reply"]');
  const group = reply?.closest<HTMLElement>('[role="group"]') ?? null;
  return group && article.contains(group) ? group : null;
}

/**
 * What the post-level Download action saves: the post's own media, and nothing else.
 *
 * A quoted post's photos and a link card's preview are somebody else's assets sitting inside this
 * article's subtree. Saving them from here is what named another author's media after the account
 * that quoted them. Each still carries its own Save control, attributed correctly.
 */
function primaryDownloadAssets(tweet: ExtractedTweet, limit?: VideoDownloadHeight): PrimaryDownloadAsset[] {
  const assets: PrimaryDownloadAsset[] = [];
  tweet.media.forEach((media, index) => {
    if (
      media.kind !== "photo" &&
      media.kind !== "video" &&
      media.kind !== "audio" &&
      media.kind !== "subtitle"
    ) {
      return;
    }
    if (media.owner.scope !== "post") {
      return;
    }
    const target = resolveTarget(media, limit);
    if (target && !target.helperOnly) {
      assets.push({ media, index, target });
    }
  });
  return assets;
}

function primaryAdaptiveAssets(tweet: ExtractedTweet): AdaptiveDownloadAsset[] {
  const assets: AdaptiveDownloadAsset[] = [];
  tweet.media.forEach((media, index) => {
    if (media.kind !== "video" || media.owner.scope !== "post" || !media.video) return;
    const direct = media.video.variants
      .filter((variant) => isSaveableVariantUrl(variant.url, variant.type))
      .sort((left, right) => compareVariantQuality(right, left))[0] ?? null;
    const candidate = bestObservedAdaptive(media.video.variants);
    if (candidate && shouldOfferAdaptiveHelper(direct, media.video.variants)) {
      assets.push({ media, index, candidate });
    }
  });
  return assets;
}

function buildPostAction(
  tweet: ExtractedTweet,
  assets: PrimaryDownloadAsset[],
  ctx: FeatureContext
): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "av-media-action";
  button.setAttribute(ACTION_ATTR, "1");
  const best = (ctx.settings.media.videoDownloadHeight ?? "best") === "best";
  const idleLabel = best && primaryAdaptiveAssets(tweet).length > 0
    ? ft(ctx, "Download · Best direct MP4")
    : ft(ctx, "Download");
  // Say so rather than quietly saving fewer files than the post appears to hold. The excluded
  // assets are a quoted post's or a link card's, and each keeps its own Save control.
  const accessibleLabel = tweet.media.some((media) => media.owner.scope !== "post")
    ? ft(ctx, "Download this post's own media. Quoted and card media has its own Download button.")
    : ft(ctx, "Download all media in this post");
  button.dataset.idleLabel = idleLabel;
  button.dataset.idleIcon = "↓";
  button.dataset.baseIdleAriaLabel = accessibleLabel;
  button.dataset.idleAriaLabel = accessibleLabel;
  button.setAttribute("aria-label", accessibleLabel);
  button.setAttribute("aria-live", "polite");
  button.setAttribute("aria-busy", "false");

  const icon = document.createElement("span");
  icon.className = "av-media-action-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.textContent = "↓ ";
  const label = document.createElement("span");
  label.className = "av-media-action-label";
  label.textContent = idleLabel;
  button.append(icon, label);

  if (assets.length > 0) {
    setDownloadedMarker(
      button,
      assets.every((asset) => wasDownloaded(asset.media.kind, asset.target, ctx)),
      ctx
    );
  }

  if (assets.length === 0) {
    button.dataset.pendingVideo = "true";
    button.setAttribute(
      "aria-label",
      ft(ctx, "The direct video is still loading. Try again in a moment.")
    );
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      event.preventDefault();
      void handlePendingPostDownload(tweet.article, ctx, button);
    });
    return button;
  }

  const completed = new Set<string>();
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    event.preventDefault();
    void handlePostDownload(tweet, assets, completed, ctx, button);
  });
  return button;
}

function buildCopyMediaAction(
  assets: PrimaryDownloadAsset[],
  ctx: FeatureContext
): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `${POST_CONTROL_CLASS} av-media-copy-action`;
  button.setAttribute(ACTION_ATTR, "copy");
  button.setAttribute(COPY_ACTION_ATTR, "1");
  const idleLabel = ft(ctx, "Copy media links");
  const accessibleLabel = ft(ctx, "Copy this post's best direct media links");
  button.dataset.idleLabel = idleLabel;
  button.dataset.baseIdleAriaLabel = accessibleLabel;
  button.dataset.idleAriaLabel = accessibleLabel;
  button.setAttribute("aria-label", accessibleLabel);
  button.setAttribute("aria-live", "polite");
  button.setAttribute("aria-busy", "false");

  const label = document.createElement("span");
  label.className = "av-media-action-label";
  label.textContent = idleLabel;
  button.append(label);

  const urls = [...new Set(assets.map((asset) => asset.target.url))];
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    event.preventDefault();
    void copyMediaLinks(urls, button, ctx);
  });
  return button;
}

async function copyMediaLinks(
  urls: string[],
  button: HTMLButtonElement,
  ctx: FeatureContext
): Promise<void> {
  try {
    const clipboard = globalThis.navigator?.clipboard;
    if (!clipboard?.writeText) throw new Error("This browser exposes no clipboard write.");
    await clipboard.writeText(urls.join("\n"));
    setButtonFeedback(button, {
      label: ft(ctx, "Copied"),
      icon: "✓",
      className: "is-success"
    });
    void ctx.auditLog.record("media.links.copied", { count: urls.length });
  } catch (error) {
    setButtonFeedback(button, {
      label: ft(ctx, "Failed"),
      icon: "!",
      className: "is-error"
    });
    ctx.diagnostics.warn("Media links could not be copied", errorDetails(error));
    showFeatureToast(ft(ctx, "The clipboard refused this copy."), { owner: FEATURE_ID, tone: "error", ctx });
  }
  scheduleButtonRestore(button);
}

function buildYtDlpSlot(
  tweet: ExtractedTweet,
  asset: AdaptiveDownloadAsset,
  ctx: FeatureContext
): HTMLElement {
  const slot = document.createElement("div");
  slot.className = "av-media-helper-slot";
  slot.setAttribute(HELPER_SLOT_ATTR, "1");
  const height = asset.candidate.variant.height;
  const quality = height ? `${height}p` : ft(ctx, "adaptive");
  const request = helperRequest(tweet, asset, ctx);
  const send = document.createElement("button");
  send.type = "button";
  send.className = POST_CONTROL_CLASS;
  send.dataset.tone = "accent";
  send.setAttribute(HELPER_ACTION_ATTR, "send");
  send.textContent = ft(ctx, "Send to yt-dlp");
  send.setAttribute("aria-label", ft(ctx, "Save this video with yt-dlp on your computer"));
  send.dataset.idleLabel = send.textContent;
  send.addEventListener("click", (event) => {
    event.stopPropagation();
    event.preventDefault();
    void sendYtDlp(request, send, ctx);
  });

  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = POST_CONTROL_CLASS;
  copy.setAttribute(HELPER_ACTION_ATTR, "copy");
  copy.textContent = ft(ctx, "Copy yt-dlp command");
  copy.setAttribute("aria-label", ft(ctx, "Copy the yt-dlp command for this video"));
  copy.addEventListener("click", (event) => {
    event.stopPropagation();
    event.preventDefault();
    void copyYtDlpCommand(request, copy, ctx);
  });
  slot.append(send, copy);
  slot.setAttribute("aria-label", ft(ctx, "Higher quality adaptive video") + ` · ${quality}`);
  return slot;
}

function helperRequest(
  tweet: ExtractedTweet,
  asset: AdaptiveDownloadAsset,
  ctx: FeatureContext
) {
  const identity = mediaIdentity(tweet, asset.media);
  const rendered = renderFilename(ctx.settings.media.filenameTemplate, {
    handle: identity.handle,
    authorId: identity.authorId,
    tweetId: identity.tweetId,
    index: asset.index,
    total: tweet.media.length,
    date: new Date(),
    postDate: identity.postDate,
    ext: "mp4",
    text: identity.text,
    mediaId: asset.candidate.variant.url.match(/\/([A-Za-z0-9_-]{6,})\.(?:m3u8|mpd)(?:[?#]|$)/i)?.[1] ?? null
  });
  // Escape literal `%` so untrusted post text cannot inject yt-dlp output-template fields, and
  // strip leading dashes per segment so `-o` values cannot look like CLI options.
  const safeBase = rendered
    .replace(/\.mp4$/i, "")
    .split("/")
    .map((segment) => {
      const cleaned = segment.replace(/^-+/, "") || "item";
      return /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(cleaned) ? `_${cleaned}` : cleaned;
    })
    .join("/")
    .replace(/%/g, "%%");
  const baseFilename = `${safeBase}.%(ext)s`;
  return {
    manifestUrl: asset.candidate.manifestUrl,
    filename: baseFilename,
    formatPolicy: YTDLP_FORMAT_POLICY
  };
}

async function sendYtDlp(
  request: ReturnType<typeof helperRequest>,
  button: HTMLButtonElement,
  ctx: FeatureContext
): Promise<void> {
  const generation = lifecycleGeneration;
  setHelperFeedback(button, ft(ctx, "Sending…"), true, "running");
  try {
    const result = await handoffToYtDlp(ctx.settings.integrations.ytDlp, request);
    if (generation !== lifecycleGeneration) return;
    if (result.state === "refused") {
      setHelperFeedback(button, ft(ctx, "Refused"), false, "refused");
      showFeatureToast(ytDlpFailureToast(ctx, result.error, ft(ctx, "The local yt-dlp helper refused this job.")), { owner: FEATURE_ID, tone: "error", ctx });
      return;
    }
    if (result.state === "failed" || !result.jobId) {
      setHelperFeedback(button, ft(ctx, "Failed"), false, "failed");
      if (isLoopbackNetworkError(result.error)) {
        ctx.diagnostics.warn("yt-dlp handoff failed", { reason: "loopback-network" });
      }
      showFeatureToast(ytDlpFailureToast(ctx, result.error), { owner: FEATURE_ID, tone: "error", ctx });
      return;
    }
    const terminal = await waitForYtDlp(ctx.settings.integrations.ytDlp, result.jobId, generation);
    if (generation !== lifecycleGeneration) return;
    const { ytDlpVersion } = terminal;
    const update = ytDlpVersion && isYtDlpOutdated(ytDlpVersion)
      ? ft(ctx, "Your yt-dlp {version} has a known security hole. Update it to {safe} or newer.")
          .replace("{version}", ytDlpVersion)
          .replace("{safe}", YTDLP_SAFE_VERSION)
      : null;
    // One message, so the outcome isn't replaced before it's read.
    const withUpdate = (outcome: string): string => (update ? `${outcome} ${update}` : outcome);
    if (terminal.state === "completed") {
      setHelperFeedback(button, ft(ctx, "Saved"), false, "completed");
      showFeatureToast(withUpdate(ft(ctx, "Adaptive video saved by yt-dlp.")), { owner: FEATURE_ID, tone: "info", ctx });
    } else if (terminal.state === "running") {
      // 120s poll window elapsed while yt-dlp is still actively remuxing; report Started rather
      // than a false Failed error.
      setHelperFeedback(button, ft(ctx, "Started"), false, "running");
      ctx.diagnostics.info("yt-dlp job is still running", { jobId: result.jobId });
      if (update) showFeatureToast(update, { owner: FEATURE_ID, tone: "info", ctx });
    } else if (terminal.state === "missing") {
      setHelperFeedback(button, ft(ctx, "Missing"), false, "missing");
      showFeatureToast(ft(ctx, "The yt-dlp job is no longer available. Copy the command to retry."), { owner: FEATURE_ID, tone: "error", ctx });
    } else if (terminal.state === "refused") {
      setHelperFeedback(button, ft(ctx, "Refused"), false, "refused");
      showFeatureToast(ytDlpFailureToast(ctx, terminal.error, ft(ctx, "The local yt-dlp helper refused this job.")), { owner: FEATURE_ID, tone: "error", ctx });
    } else {
      setHelperFeedback(button, ft(ctx, "Failed"), false, "failed");
      if (isLoopbackNetworkError(terminal.error)) {
        ctx.diagnostics.warn("yt-dlp handoff failed", { reason: "loopback-network" });
      }
      showFeatureToast(withUpdate(ytDlpFailureToast(ctx, terminal.error)), { owner: FEATURE_ID, tone: "error", ctx });
    }
  } catch (error) {
    if (generation !== lifecycleGeneration) return;
    setHelperFeedback(button, ft(ctx, "Failed"), false, "failed");
    ctx.diagnostics.warn("yt-dlp handoff failed", errorDetails(error));
    showFeatureToast(
      ytDlpFailureToast(
        ctx,
        error instanceof Error ? error.message : undefined,
        ft(ctx, "The local yt-dlp helper couldn't be reached.")
      ),
      { owner: FEATURE_ID, tone: "error", ctx }
    );
  }
}

function isLoopbackNetworkError(message: string | undefined): boolean {
  return typeof message === "string" && message.includes("loopback-network");
}

function ytDlpFailureToast(
  ctx: FeatureContext,
  errorText: string | undefined,
  fallback = ft(ctx, "The local yt-dlp helper failed.")
): string {
  if (isLoopbackNetworkError(errorText)) {
    return ft(
      ctx,
      "Your browser's local network access setting (loopback-network) blocked the yt-dlp helper. Allow it for x.com, or grant helper access in Aviary Options."
    );
  }
  if (errorText === undefined || isUnreachable(errorText)) return fallback;
  return explainServiceError((text) => ft(ctx, text), errorText);
}

async function waitForYtDlp(
  settings: FeatureContext["settings"]["integrations"]["ytDlp"],
  jobId: string,
  generation: number
): Promise<YtDlpJobStatus> {
  const deadline = Date.now() + 120_000;
  let current = await readYtDlpJob(settings, jobId);
  while (current.state === "running" && Date.now() < deadline) {
    if (generation !== lifecycleGeneration) break;
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 500);
    });
    if (generation !== lifecycleGeneration) break;
    current = await readYtDlpJob(settings, jobId);
  }
  return current;
}

async function copyYtDlpCommand(
  request: ReturnType<typeof helperRequest>,
  button: HTMLButtonElement,
  ctx: FeatureContext
): Promise<void> {
  try {
    const clipboard = globalThis.navigator?.clipboard;
    if (!clipboard?.writeText) throw new Error("Clipboard unavailable");
    await clipboard.writeText(buildYtDlpCommand(request));
    setHelperFeedback(button, ft(ctx, "Copied"), false, "copied");
    showFeatureToast(ft(ctx, "yt-dlp command copied."), { owner: FEATURE_ID, tone: "info", ctx });
    setTimeout(() => {
      if (button.isConnected) setHelperFeedback(button, ft(ctx, "Copy yt-dlp command"), false, "idle");
    }, 2200);
  } catch (error) {
    ctx.diagnostics.warn("yt-dlp command copy failed", errorDetails(error));
    showFeatureToast(ft(ctx, "The yt-dlp command couldn't be copied."), { owner: FEATURE_ID, tone: "error", ctx });
  }
}

function setHelperFeedback(
  button: HTMLButtonElement,
  label: string,
  disabled: boolean,
  state: string
): void {
  button.textContent = label;
  button.disabled = disabled;
  button.dataset.state = state;
  button.classList.toggle("is-success", state === "completed" || state === "copied");
  button.classList.toggle("is-error", state === "failed" || state === "refused" || state === "missing");
  button.setAttribute("aria-busy", String(disabled));
}

/**
 * Keeps a late video player actionable while its direct MP4 metadata catches up.
 *
 * X mounts a MediaSource player before the intercepted timeline response has always crossed the
 * page bridge. A disabled Download control looked permanently broken during that gap. The click
 * now waits briefly for the same highest-bitrate metadata used by the normal path, then either
 * starts the save or leaves an explicit retry action.
 */
async function handlePendingPostDownload(
  article: Element,
  ctx: FeatureContext,
  button: HTMLButtonElement
): Promise<void> {
  setButtonFeedback(button, {
    label: ft(ctx, "Downloading…"),
    icon: "↻",
    className: "is-active",
    disabled: true,
    busy: true
  });

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const refreshed = extractTweetForContext(article, ctx);
    const assets = primaryDownloadAssets(refreshed, ctx.settings.media.videoDownloadHeight);
    const stillWaiting =
      refreshed.media.some((media) => media.kind === "video" && resolveTarget(media) === null) ||
      (article.querySelector(VIDEO_CONTAINER_SELECTOR) !== null &&
        !refreshed.media.some((media) => media.kind === "video"));
    if (assets.length > 0 && !stillWaiting) {
      delete button.dataset.pendingVideo;
      await handlePostDownload(refreshed, assets, new Set<string>(), ctx, button);
      return;
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 250);
    });
  }

  setButtonFeedback(button, {
    label: ft(ctx, "Retry"),
    icon: "↻",
    className: "is-error"
  });
  button.setAttribute(
    "aria-label",
    ft(ctx, "The direct video is still loading. Try again in a moment.")
  );
}

/**
 * Places the button at the media's top-right without changing any of X's own styles.
 *
 * The button is `position: absolute`, so it resolves against the nearest positioned ancestor --
 * the same one X's own photo resolves against. Offsets are therefore measured relative to that
 * ancestor rather than assumed to be the media box. An absolutely positioned child is out of
 * flow, so inserting it cannot disturb a flex or grid container either.
 */
function positionButton(button: HTMLElement, container: Element): void {
  const anchor = positionedAncestor(container);
  const media = container.getBoundingClientRect();
  const base = anchor?.getBoundingClientRect();
  const siblings = Array.from(container.querySelectorAll(`[${BUTTON_ATTR}]`));
  const slot = Math.max(0, siblings.indexOf(button));
  const topOffset = 8 + slot * 40;

  // Fall back to the media box's own corner when there is nothing to measure against yet, or
  // nothing positioned above. Never remove the button: the article is marked processed once
  // decorated, so a button dropped here would never be offered again.
  if (!anchor || !base || media.width === 0 || media.height === 0) {
    button.style.top = `${topOffset}px`;
    button.style.right = "8px";
    return;
  }
  button.style.top = `${Math.round(media.top - base.top + topOffset)}px`;
  button.style.right = `${Math.round(base.right - media.right + 8)}px`;
}

function positionedAncestor(node: Element): Element | null {
  let current: Element | null = node;
  while (current && current !== document.body) {
    if (getComputedStyle(current).position !== "static") {
      return current;
    }
    current = current.parentElement;
  }
  return null;
}

function resolveContainer(media: ExtractedMedia): Element | null {
  if (media.kind === "video" && media.video) {
    return media.video.container;
  }
  if (
    media.kind === "thumbnail" &&
    (media.source.matches?.('[data-testid="videoPlayer"], [data-testid="videoComponent"]') ??
      false)
  ) {
    return media.source;
  }
  if (media.kind === "audio" && media.audio) {
    return media.audio.container;
  }
  if (media.kind === "subtitle" && media.subtitle) {
    return media.subtitle.container;
  }
  return media.source.closest('[data-testid="tweetPhoto"]') ?? media.source.parentElement;
}

function hasOwnButton(container: Element, kind: ExtractedMedia["kind"]): boolean {
  return container.querySelector(`[${BUTTON_ATTR}="${kind}"]`) !== null;
}

function buildButton(
  media: ExtractedMedia,
  index: number,
  tweet: ExtractedTweet,
  ctx: FeatureContext,
  /** Re-reads what to save at click time; null means there's nothing on show any more. */
  resolve?: () => { media: ExtractedMedia; index: number; tweet: ExtractedTweet } | null
): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "av-media-button";
  button.setAttribute(BUTTON_ATTR, media.kind);
  button.dataset.kind = media.kind;
  const target = resolveTarget(media, ctx.settings.media.videoDownloadHeight);
  const helperAction = Boolean(target?.helperOnly && ctx.settings.integrations.ytDlp.enabled);
  const accessibleLabel = helperAction
    ? ft(ctx, "Save this video with yt-dlp on your computer")
    : ft(ctx, buttonAriaLabel(media));
  const idleLabel = helperAction
    ? ft(ctx, "Send to yt-dlp")
    : resolve ? ft(ctx, "Download") : ft(ctx, buttonLabel(media));
  if (helperAction) button.setAttribute(HELPER_ACTION_ATTR, "send");
  button.setAttribute("aria-label", accessibleLabel);
  button.setAttribute("aria-live", "polite");
  button.setAttribute("aria-busy", "false");
  button.dataset.idleLabel = idleLabel;
  button.dataset.idleIcon = "↓";
  button.dataset.baseIdleAriaLabel = accessibleLabel;
  button.dataset.idleAriaLabel = accessibleLabel;

  const icon = document.createElement("span");
  icon.className = "av-media-button-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.textContent = "↓ ";
  const label = document.createElement("span");
  label.className = "av-media-button-label";
  label.textContent = idleLabel;
  button.replaceChildren(icon, label);

  if (target && !target.helperOnly) {
    const receipt = downloadReceipt(media.kind, target, ctx);
    setDownloadedMarker(button, receipt !== null, ctx, receipt);
    updateOriginalRetryState(button, media, target, receipt, ctx);
  }

  button.addEventListener("click", (event) => {
    event.stopPropagation();
    event.preventDefault();
    const current = resolve ? resolve() : { media, index, tweet };
    if (!current) return;
    void handleDownload(current.media, current.index, current.tweet, ctx, button);
  });

  return button;
}

function buttonLabel(media: ExtractedMedia): string {
  if (media.kind === "thumbnail") {
    return "Thumbnail";
  }
  if (media.kind === "video") {
    return media.video?.isGif ? "GIF" : "Video";
  }
  if (media.kind === "audio") return "Audio";
  if (media.kind === "subtitle") return "Captions";
  // Returned as a literal: both call sites wrap this in ft(), and the harvester reads literals.
  return "Download";
}

function buttonAriaLabel(media: ExtractedMedia): string {
  if (media.kind === "thumbnail") {
    return "Download thumbnail";
  }
  if (media.kind === "video") {
    return media.video?.isGif ? "Download GIF" : "Download video";
  }
  if (media.kind === "audio") return "Download audio";
  if (media.kind === "subtitle") return "Download captions";
  return "Download image";
}

async function handleDownload(
  media: ExtractedMedia,
  index: number,
  tweet: ExtractedTweet,
  ctx: FeatureContext,
  button: HTMLButtonElement
): Promise<void> {
  if (!downloader || !queue || !history) {
    return;
  }

  const target = resolveTarget(media, ctx.settings.media.videoDownloadHeight, button.hasAttribute(VIEWER_ATTR));
  if (target?.helperOnly) {
    if (target.adaptive && ctx.settings.integrations.ytDlp.enabled) {
      const request = helperRequest(tweet, { media, index, candidate: target.adaptive }, ctx);
      return sendYtDlp(request, button, ctx);
    }
    setButtonFeedback(button, {
      label: ft(ctx, "Unavailable"),
      icon: "!",
      className: "is-error"
    });
    return;
  }
  if (!target) {
    setButtonFeedback(button, {
      label: ft(ctx, "Unavailable"),
      icon: "!",
      className: "is-error",
      disabled: true
    });
    ctx.diagnostics.warn("Media target unavailable", { kind: media.kind });
    return;
  }
  setButtonFeedback(button, {
    label: ft(ctx, "Downloading…"),
    icon: "↻",
    className: "is-active",
    disabled: true,
    busy: true
  });

  try {
    const outcome = await performMediaDownload(
      media,
      index,
      tweet,
      target,
      ctx,
      () => {
        // Distinct from Saved on purpose: the browser has the request and the file is on its way.
        setButtonFeedback(button, {
          label: ft(ctx, "Started"),
          icon: "↓",
          className: "is-active",
          disabled: true,
          busy: true
        });
      },
      button.dataset.retryOriginal === "true"
    );
    setButtonFeedback(button, {
      label: ft(
        ctx,
        outcome.degraded
          ? "Opened"
          : outcome.status === "aria2-duplicate"
            ? "Queued"
            : isUnderWay(outcome)
              ? "Started"
              : successLabel(media, outcome.gif === true)
      ),
      icon: outcome.degraded ? "↗" : isUnderWay(outcome) ? "↓" : "✓",
      className:
        outcome.status === "completed"
          ? "is-success"
          : outcome.status === "opened"
            ? "is-opened"
            : "is-duplicate"
    });
    if (outcome.status === "started") {
      button.setAttribute(
        "aria-label",
        ft(ctx, "The browser is still transferring this file. Check your downloads for the result.")
      );
    }
    if (outcome.status === "being-saved") {
      button.setAttribute("aria-label", ft(ctx, "Another button or tab is already saving this file."));
    }
    if (outcome.matchKind) {
      button.setAttribute("aria-label", duplicateMatchTitle(outcome.matchKind, ctx));
    }
    if (outcome.status === "completed" || outcome.status === "history-duplicate") {
      const receipt = downloadReceipt(media.kind, target, ctx);
      setDownloadedMarker(button, true, ctx, receipt);
      updateOriginalRetryState(button, media, target, receipt, ctx);
    }
    if (outcome.degraded) {
      button.setAttribute(
        "aria-label",
        ft(
          ctx,
          "Your browser opened this file instead of saving it. Grant Aviary the download permission for a real save."
        )
      );
    }
    scheduleButtonRestore(button);
  } catch (error) {
    showDownloadError(button, error, ctx);
  }
}

interface MediaDownloadOutcome {
  /**
   * `started` means the browser took the request and the transfer had not finished by the time
   * the wait gave up. It is deliberately not `completed`: nothing has proved the file is on disk,
   * so it is neither reported as saved nor written to the duplicate history. `being-saved` is the
   * same about a file that another button or tab began.
   */
  status: "completed" | "started" | "opened" | "history-duplicate" | "aria2-duplicate" | "being-saved";
  degraded: boolean;
  matchKind?: MediaMatchKind;
  /** The file is a GIF, not the MP4 X keeps for it. */
  gif?: boolean;
}

function isUnderWay({ status }: MediaDownloadOutcome): boolean {
  return status === "started" || status === "being-saved";
}

async function handlePostDownload(
  tweet: ExtractedTweet,
  assets: PrimaryDownloadAsset[],
  completed: Set<string>,
  ctx: FeatureContext,
  button: HTMLButtonElement
): Promise<void> {
  if (!downloader || !queue || !history) {
    return;
  }
  setButtonFeedback(button, {
    label: ft(ctx, "Downloading…"),
    icon: "↻",
    className: "is-active",
    disabled: true,
    busy: true
  });

  const outcomes: MediaDownloadOutcome[] = [];
  let firstError: unknown;
  for (const asset of assets) {
    const key = primaryAssetKey(asset);
    if (completed.has(key)) {
      continue;
    }
    try {
      outcomes.push(
        await performMediaDownload(asset.media, asset.index, tweet, asset.target, ctx, () => {
          setButtonFeedback(button, {
            label: ft(ctx, "Started"),
            icon: "↓",
            className: "is-active",
            disabled: true,
            busy: true
          });
        })
      );
      completed.add(key);
    } catch (error) {
      firstError ??= error;
      if (
        error instanceof DownloadPermissionError ||
        error instanceof UserscriptDownloadPermissionError ||
        isStalledDownloadError(error)
      ) {
        break;
      }
    }
  }

  if (firstError) {
    showDownloadError(button, firstError, ctx);
    return;
  }

  completed.clear();
  const degraded = outcomes.some((outcome) => outcome.degraded);
  const aria2Duplicate =
    outcomes.length > 0 && outcomes.every((outcome) => outcome.status === "aria2-duplicate");
  const anyStarted = outcomes.some(isUnderWay);
  const allDuplicate =
    outcomes.length > 0 && outcomes.every((outcome) => outcome.status !== "completed");
  setButtonFeedback(button, {
    label: ft(
      ctx,
      degraded ? "Opened" : aria2Duplicate ? "Queued" : anyStarted ? "Started" : "Saved"
    ),
    icon: degraded ? "↗" : anyStarted ? "↓" : "✓",
    className: allDuplicate ? "is-duplicate" : "is-success"
  });
  if (degraded) {
    button.setAttribute(
      "aria-label",
      ft(
        ctx,
        "Your browser opened this file instead of saving it. Grant Aviary the download permission for a real save."
      )
    );
  }
  if (
    outcomes.length > 0 &&
    outcomes.every((outcome) =>
      outcome.status === "completed" || outcome.status === "history-duplicate"
    )
  ) {
    setDownloadedMarker(button, true, ctx);
  }
  scheduleButtonRestore(button);
}

function primaryAssetKey(asset: PrimaryDownloadAsset): string {
  return `${asset.index}:${asset.media.kind}:${asset.target.mediaId ?? asset.target.url}`;
}

async function performMediaDownload(
  media: ExtractedMedia,
  index: number,
  tweet: ExtractedTweet,
  target: ResolvedTarget,
  ctx: FeatureContext,
  onStarted?: () => void,
  allowQualityUpgrade = false
): Promise<MediaDownloadOutcome> {
  const activeDownloader = downloader;
  const activeQueue = queue;
  const activeHistory = history;
  if (!activeDownloader || !activeQueue || !activeHistory) {
    throw new Error("Media downloader is not ready.");
  }
  // `index` and `total` stay article-wide: they describe the position of the asset in the post
  // being looked at, which is what a reader counting thumbnails sees. Only the identity follows
  // the owner.
  const identity = mediaIdentity(tweet, media);
  const filename = renderFilename(ctx.settings.media.filenameTemplate, {
    handle: identity.handle,
    authorId: identity.authorId,
    tweetId: identity.tweetId,
    index,
    total: tweet.media.length,
    date: new Date(),
    postDate: identity.postDate,
    ext: target.ext,
    text: identity.text,
    mediaId: target.mediaId
  });
  const sidecar = mediaSidecarRequest(ctx.settings.media.sidecarFormat, {
    mediaFilename: filename,
    kind: media.kind,
    handle: identity.handle,
    tweetId: identity.tweetId,
    text: identity.text,
    permalink: identity.tweetId
      ? `https://x.com/${identity.handle ?? "i"}/status/${identity.tweetId}`
      : null,
    queuedAt: new Date().toISOString()
  });
  const metadata = imageMetadataFor(ctx.settings.media.embedMetadata, media.kind, identity);
  const { signal } = saves;
  let reservationToken: string | null = null;
  const item: SaveItem = {
    kind: media.kind,
    mediaId: target.mediaId,
    request: {
      url: target.url,
      ...(target.fallbackUrls ? { fallbackUrls: target.fallbackUrls } : {}),
      quality: target.quality,
      ...(target.fallbackQualities ? { fallbackQualities: target.fallbackQualities } : {}),
      filename,
      ...(metadata ? { metadata } : {})
    }
  };
  // Queued before anything slow, so a page that closes halfway can pick it up later.
  const job = activeQueue.enqueue({
    ...item.request,
    kind: media.kind,
    mediaId: target.mediaId,
    ...(sidecar ? { sidecar } : {})
  });
  const held = await holdJobs([job.id], activeQueue);
  try {
    const checked = ctx.settings.media.downloadHistory && !allowQualityUpgrade ? activeHistory : undefined;
    const claim = await claimSave(ctx, checked, activeQueue, { ...item, job: job.id }, signal);
    if (claim.match) {
      const { match, gif, saving } = claim;
      activeQueue.mark(job.id, "duplicate");
      if (saving) {
        ctx.diagnostics.info("Media skipped because another button or tab is saving it", { matchKind: match });
        return { status: "being-saved", degraded: false };
      }
      await activeHistory.noteMatch(match);
      ctx.diagnostics.info("Media skipped because its fingerprint is already in history", { matchKind: match });
      void ctx.auditLog.record("media.download.duplicate", { matchKind: match });
      return { status: "history-duplicate", degraded: false, matchKind: match, gif };
    }
    const { save, fingerprint } = claim;
    reservationToken = claim.token;
    const knownQuality = save.request.quality ?? target.quality;
    save.explain?.();
    activeQueue.mark(job.id, "running");
    const completeConfirmedSave = async (
      via: string,
      quality: DownloadQualityReceipt
    ): Promise<void> => {
      activeQueue.mark(job.id, "completed");
      activeQueue.setQuality(job.id, quality);
      const url = savedUrl(target, quality);
      await rememberLastDownload(ctx.storage, {
        url,
        filename: imageFilename(filename, url),
        kind: media.kind,
        ...(media.altText ? { altText: media.altText } : {})
      });
      if (ctx.settings.media.downloadHistory) {
        if (reservationToken) {
          await activeHistory.commit(reservationToken, fingerprint, quality);
          reservationToken = null;
        } else {
          await activeHistory.record(fingerprint, quality);
        }
      }
      saveSidecarOrWarn(ctx, sidecar, filename, quality);
      const saved = { filename: imageFilename(filename, quality.mime), kind: media.kind };
      ctx.diagnostics.info("Media saved", saved);
      void ctx.auditLog.record("media.download", { ...saved, via });
    };
    const failInterruptedSave = async (): Promise<void> => {
      if (reservationToken) {
        await activeHistory.release(reservationToken);
        reservationToken = null;
      }
      activeQueue.mark(job.id, "failed", "the browser interrupted this transfer");
      ctx.diagnostics.warn("Media transfer was interrupted", { filename, kind: media.kind });
      void ctx.auditLog.record("media.download.failed", { filename, kind: media.kind });
    };

    const result = await activeDownloader(save.request);
    if (result.deduplicated) {
      if (reservationToken) {
        await activeHistory.release(reservationToken);
        reservationToken = null;
      }
      activeQueue.mark(job.id, "duplicate");
      ctx.diagnostics.info("Media skipped: already queued in Aria2 history", {
        url: target.url
      });
      void ctx.auditLog.record("media.download.duplicate", {
        source: "aria2-history"
      });
      return { status: "aria2-duplicate", degraded: false };
    }

    if (result.degraded) {
      if (reservationToken) {
        await activeHistory.release(reservationToken);
        reservationToken = null;
      }
      activeQueue.mark(job.id, "opened", "the browser opened this URL; a saved file was not confirmed");
      ctx.diagnostics.info("Media opened without a confirmed save", {
        filename,
        kind: media.kind,
        via: result.via
      });
      void ctx.auditLog.record("media.download.opened", {
        filename,
        kind: media.kind,
        via: result.via
      });
      return { status: "opened", degraded: true };
    }

    // The extension build answers when the browser accepts the request, not when the bytes land.
    // Reporting Saved there is what let an interrupted transfer both claim success and write the
    // duplicate-history entry that then refused the retry.
    if (result.pending && result.downloadId !== undefined) {
      const downloadId = result.downloadId;
      activeQueue.trackDownload(job.id, downloadId, knownQuality);
      onStarted?.();
      const terminalResult = downloadWatcher.terminal(downloadId);
      const terminal = await downloadWatcher.wait(downloadId, DOWNLOAD_BUTTON_TIMEOUT_MS, {
        probe: async (id) => {
          const queried = await queryExtensionDownload(id);
          if (!queried) return undefined;
          return {
            state: queried.state,
            ...(queried.quality ? { quality: queried.quality } : {})
          };
        }
      });
      if (terminal === "interrupted") {
        await failInterruptedSave();
        throw new Error("The browser interrupted this transfer before it finished.");
      }
      if (terminal === "pending") {
        // The visible button can stop waiting, but the terminal listener and durable download id
        // stay alive so a large transfer cannot become a permanently running orphan.
        void terminalResult.then(async (eventual) => {
          if (eventual === "complete") {
            await completeConfirmedSave(result.via, downloadWatcher.receipt(downloadId) ?? knownQuality);
          } else if (eventual === "interrupted") {
            await failInterruptedSave();
          }
        }).catch((error: unknown) => {
          ctx.diagnostics.warn("Could not reconcile media transfer", errorDetails(error));
        });
        ctx.diagnostics.info("Media transfer still running", { filename, kind: media.kind });
        return { status: "started", degraded: false };
      }
    }

    const resolvedQuality =
      (result.downloadId !== undefined ? downloadWatcher.receipt(result.downloadId) : undefined) ??
      result.quality ??
      knownQuality;
    await completeConfirmedSave(result.via, resolvedQuality);
    return { status: "completed", degraded: false, gif: save.request.file !== undefined };
  } catch (error) {
    if (reservationToken) {
      await activeHistory.release(reservationToken);
      reservationToken = null;
    }
    // Aviary was turned off before the save began. It stays queued, and Resume picks it up.
    if (signal.aborted && error === signal.reason) throw error;
    const needsPermission = error instanceof DownloadPermissionError;
    const userscriptRefusal =
      error instanceof UserscriptDownloadPermissionError ? error.reason : undefined;
    activeQueue.mark(job.id, "failed", String((error as Error)?.message ?? error));
    ctx.diagnostics.error("Media download failed", errorDetails(error));
    void ctx.auditLog.record("media.download.failed", {
      filename,
      kind: media.kind,
      ...(needsPermission
        ? { reason: "downloads-permission-missing" }
        : userscriptRefusal
          ? { reason: userscriptRefusal === "canceled" ? "gm-download-canceled" : "gm-download-not-permitted" }
          : {})
    });
    throw error;
  } finally {
    void held.release();
  }
}

function duplicateMatchTitle(kind: MediaMatchKind, ctx: FeatureContext): string {
  if (kind === "exact") {
    return ft(ctx, "Skipped. You've already saved this file.");
  }
  if (kind === "perceptual") {
    return ft(ctx, "Skipped. It looks like one you've already saved.");
  }
  // Usually the very same file. Only its identity was compared, so it could be another size of it.
  return ft(ctx, "Skipped. You've already saved this one.");
}

function showDownloadError(
  button: HTMLButtonElement,
  error: unknown,
  ctx: FeatureContext
): void {
  const needsPermission = error instanceof DownloadPermissionError;
  if (error instanceof UserscriptDownloadPermissionError) {
    setButtonFeedback(button, {
      label: ft(ctx, error.reason === "canceled" ? "Cancelled" : "Blocked"),
      icon: "!",
      className: "is-error"
    });
    button.setAttribute(
      "aria-label",
      ft(
        ctx,
        error.reason === "canceled"
          ? "The download was cancelled in your userscript manager."
          : "Your userscript manager blocked this download. Allow download permission in its settings and try again."
      )
    );
    return;
  }
  setButtonFeedback(button, {
    label: ft(ctx, needsPermission ? "Allow" : "Retry"),
    icon: needsPermission ? "↗" : "!",
    className: "is-error"
  });
  if (needsPermission) {
    button.setAttribute(
      "aria-label",
      ft(ctx, "Aviary needs the browser download permission. Opening its options page.")
    );
    if (!permissionSurfaceOpened) {
      permissionSurfaceOpened = true;
      void requestDownloadPermissionSurface();
    }
  } else if (isStalledDownloadError(error)) {
    button.setAttribute(
      "aria-label",
      ft(ctx, "The browser blocked or stalled this download. Try again or check browser download settings.")
    );
  }
}

function isStalledDownloadError(error: unknown): boolean {
  return error instanceof Error && /(blocked|stalled|in time|interrupted)/i.test(error.message);
}

interface ButtonFeedback {
  label: string;
  icon: string;
  className: "is-active" | "is-success" | "is-opened" | "is-duplicate" | "is-error";
  disabled?: boolean;
  busy?: boolean;
}

function setButtonFeedback(button: HTMLButtonElement, feedback: ButtonFeedback): void {
  clearButtonRestore(button);
  button.classList.remove("is-active", "is-success", "is-opened", "is-duplicate", "is-error");
  button.classList.add(feedback.className);
  button.dataset.state = feedback.className.slice(3);
  button.disabled = feedback.disabled === true;
  button.setAttribute("aria-busy", String(feedback.busy === true));
  const icon = button.querySelector<HTMLElement>(
    ".av-media-button-icon, .av-media-action-icon"
  );
  const label = button.querySelector<HTMLElement>(
    ".av-media-button-label, .av-media-action-label"
  );
  if (icon) icon.textContent = `${feedback.icon} `;
  if (label) label.textContent = feedback.label;
  button.setAttribute("aria-label", feedback.label);
  button.removeAttribute("title");
}

function scheduleButtonRestore(button: HTMLButtonElement): void {
  clearButtonRestore(button);
  if (!button.isConnected) return;
  const timer = setTimeout(() => {
    buttonResetTimers.delete(button);
    if (button.isConnected) {
      restoreIdleButton(button);
    }
  }, 2200);
  buttonResetTimers.set(button, timer);
}

function clearButtonRestore(button: HTMLButtonElement): void {
  const timer = buttonResetTimers.get(button);
  if (timer !== undefined) {
    clearTimeout(timer);
    buttonResetTimers.delete(button);
  }
}

function restoreIdleButton(button: HTMLButtonElement): void {
  button.classList.remove("is-active", "is-success", "is-opened", "is-duplicate", "is-error");
  delete button.dataset.state;
  button.disabled = false;
  button.setAttribute("aria-busy", "false");
  const icon = button.querySelector<HTMLElement>(
    ".av-media-button-icon, .av-media-action-icon"
  );
  const label = button.querySelector<HTMLElement>(
    ".av-media-button-label, .av-media-action-label"
  );
  if (icon) icon.textContent = `${button.dataset.idleIcon ?? "↓"} `;
  if (label) label.textContent = button.dataset.idleLabel ?? "";
  const accessibleLabel = button.dataset.idleAriaLabel ?? button.dataset.idleLabel ?? "";
  button.setAttribute("aria-label", accessibleLabel);
  button.removeAttribute("title");
}

function wasDownloaded(kind: ExtractedMedia["kind"], target: ResolvedTarget, ctx: FeatureContext): boolean {
  return downloadReceipt(kind, target, ctx) !== null;
}

function updateOriginalRetryState(
  button: HTMLButtonElement,
  media: ExtractedMedia,
  target: ResolvedTarget,
  receipt: DownloadQualityReceipt | null,
  ctx: FeatureContext
): void {
  if (media.kind !== "photo") return;
  if (target.quality.label === "original" && receipt?.label === "fallback") {
    button.dataset.retryOriginal = "true";
    button.dataset.idleLabel = ft(ctx, "Original");
    button.dataset.idleAriaLabel = ft(ctx, "Retry original image");
    const label = button.querySelector<HTMLElement>(".av-media-button-label, .av-media-action-label");
    if (label && !button.dataset.state) label.textContent = button.dataset.idleLabel;
    if (!button.dataset.state) button.setAttribute("aria-label", button.dataset.idleAriaLabel);
    return;
  }
  delete button.dataset.retryOriginal;
  const defaultIdleLabel = ft(ctx, buttonLabel(media));
  button.dataset.idleLabel = defaultIdleLabel;
  const label = button.querySelector<HTMLElement>(".av-media-button-label, .av-media-action-label");
  if (label && !button.dataset.state) label.textContent = defaultIdleLabel;
}

function downloadReceipt(
  kind: ExtractedMedia["kind"],
  target: ResolvedTarget,
  ctx: FeatureContext
): DownloadQualityReceipt | null {
  return history?.findQuality({
    identityHash: mediaIdentityHash(kind, target.url, expectedMediaId(ctx, target.url, target.mediaId))
  }) ?? null;
}

function setDownloadedMarker(
  button: HTMLButtonElement,
  downloaded: boolean,
  ctx: FeatureContext,
  receipt: DownloadQualityReceipt | null = null
): void {
  if (downloaded) {
    button.setAttribute(DOWNLOADED_ATTR, "true");
  } else {
    button.removeAttribute(DOWNLOADED_ATTR);
  }
  const base = button.dataset.baseIdleAriaLabel ?? button.dataset.idleAriaLabel ?? "";
  const qualityLabel = receipt ? qualityReceiptLabel(receipt, ctx) : null;
  const accessibleLabel = downloaded
    ? `${base}. ${ft(ctx, "Previously downloaded")}${qualityLabel ? `. ${qualityLabel}` : ""}.`
    : base;
  button.dataset.idleAriaLabel = accessibleLabel;
  if (!button.dataset.state) {
    button.setAttribute("aria-label", accessibleLabel);
    button.removeAttribute("title");
  }
}

function qualityReceiptLabel(receipt: DownloadQualityReceipt, ctx: FeatureContext): string {
  if (receipt.label === "original") return ft(ctx, "Original quality");
  if (receipt.label === "fallback") return ft(ctx, "Fallback quality. Click to retry original");
  if (receipt.label === "best-direct") return ft(ctx, "Best direct quality");
  if (receipt.label === "adaptive-remux") return ft(ctx, "Rebuilt from the video stream");
  return ft(ctx, "Quality unknown");
}

/** Which of a target's addresses gave the file, since the first is a guess for a photo shown as WebP. */
function savedUrl(target: ResolvedTarget, saved: DownloadQualityReceipt): string {
  const found = [target.quality, ...(target.fallbackQualities ?? [])].findIndex(
    ({ label, mime, height, width, bitrate }) => label === saved.label && mime === saved.mime &&
      height === saved.height && width === saved.width && bitrate === saved.bitrate
  );
  return [target.url, ...(target.fallbackUrls ?? [])][found] ?? target.url;
}

function saveSidecarOrWarn(
  ctx: FeatureContext,
  request: ReturnType<typeof mediaSidecarRequest>,
  filename: string,
  quality: DownloadQualityReceipt
): void {
  const mediaFilename = imageFilename(filename, quality.mime);
  if (!request || saveMediaSidecar({ ...request, mediaFilename: imageFilename(request.mediaFilename, quality.mime) })) return;
  ctx.diagnostics.warn("Media sidecar could not be saved", { mediaFilename });
}

function resolveTarget(
  media: ExtractedMedia,
  limit?: VideoDownloadHeight,
  videoFallbacks = false
): ResolvedTarget | null {
  if (media.kind === "video" && media.video?.preferred) {
    const files = media.video.variants
      .filter((variant) => isSaveableVariantUrl(variant.url, variant.type))
      .sort((left, right) => compareVariantQuality(right, left));
    const direct = files[0];
    const adaptive = bestObservedAdaptive(media.video.variants);
    if (!direct && adaptive) {
      // Not "best-direct": there is no direct file here, and what the optional helper produces is
      // a container this machine wrote from the adaptive streams. Labelling it as a direct save
      // would put a remux into history under the same name as the file X served.
      return {
        url: adaptive.manifestUrl,
        quality: qualityForVariant(adaptive.variant, "adaptive-remux"),
        mediaId: mediaIdFromVideo(adaptive.manifestUrl),
        ext: "mp4",
        helperOnly: true,
        adaptive
      };
    }
    if (!direct) return null;
    const variant = pickDownloadVariant(media.video.variants, direct, limit);
    const url = variant.url;
    const fallbacks = videoFallbacks ? files.filter((file) =>
      file.url !== url && /\.mp4(?:[?#]|$)/i.test(file.url) &&
      (!limit || limit === "best" || (file.height !== null && file.height <= Number(limit)))
    ) : [];
    return {
      url,
      quality: qualityForVariant(variant, "best-direct"),
      ...(fallbacks.length ? {
        fallbackUrls: fallbacks.map((file) => file.url),
        fallbackQualities: fallbacks.map((file) => qualityForVariant(file, "fallback"))
      } : {}),
      mediaId: mediaIdFromVideo(url),
      ext: extensionForVideo(variant.type, url),
      ...(adaptive && shouldOfferAdaptiveHelper(direct, media.video.variants) ? { adaptive } : {})
    };
  }
  if (media.kind === "audio" && media.audio?.preferred) {
    const variant = media.audio.preferred;
    if (!isSaveableVariantUrl(variant.url, variant.type)) return null;
    return {
      url: variant.url,
      quality: qualityForVariant(variant, "best-direct"),
      mediaId: mediaIdFromVideo(variant.url),
      ext: extensionForAudio(variant.type, variant.url)
    };
  }
  if (media.kind === "subtitle" && media.subtitle?.track) {
    const track = media.subtitle.track;
    if (!isSaveableVariantUrl(track.url, track.type)) return null;
    return {
      url: track.url,
      quality: qualityForMime(track.type, "quality-unknown"),
      mediaId: mediaIdFromVideo(track.url),
      ext: extensionForSubtitle(track.type, track.url)
    };
  }
  if (media.image) {
    const fallbackQualities = media.image.fallbackUrls.map((url) => qualityForImageUrl(url, "fallback"));
    return {
      url: media.image.url,
      fallbackUrls: media.image.fallbackUrls,
      quality: qualityForImageUrl(media.image.url, "quality-unknown"),
      ...(fallbackQualities.length > 0 ? { fallbackQualities } : {}),
      mediaId: media.image.mediaId,
      ext: media.image.format
    };
  }
  return null;
}

function qualityForVariant(
  variant: Pick<VideoVariant, "width" | "height" | "bitrate" | "codec" | "codecSource" | "playbackObserved"> & {
    type: string;
  },
  label: DownloadQualityLabel
): DownloadQualityReceipt {
  return normalizeDownloadQuality({
    label,
    width: variant.width,
    height: variant.height,
    bitrate: variant.bitrate,
    mime: variant.type,
    codec: variant.codec ?? null,
    codecSource: variant.codecSource ?? null,
    playbackProven: variant.playbackObserved === true
  });
}

function qualityForMime(
  mime: string,
  label: DownloadQualityLabel
): DownloadQualityReceipt {
  return normalizeDownloadQuality({ label, mime });
}

function qualityForImageUrl(url: string, otherwise: "fallback" | "quality-unknown"): DownloadQualityReceipt {
  const size = /(?:^|[?&])name=(\d{2,5})x(\d{2,5})(?:&|$)/i.exec(url);
  const format = /(?:^|[?&])format=([a-z0-9]+)/i.exec(url)?.[1]?.toLowerCase() ??
    (/\.([a-z0-9]+)(?:\?|$)/i.exec(url)?.[1]?.toLowerCase() ?? "jpg");
  const mime = format === "png" ? "image/png" : format === "webp" ? "image/webp" : "image/jpeg";
  return normalizeDownloadQuality({
    label: isOriginalImageUrl(url) ? "original" : otherwise,
    width: size ? Number(size[1]) : null,
    height: size ? Number(size[2]) : null,
    mime
  });
}

function mediaIdFromVideo(url: string): string | null {
  const match = /\/([A-Za-z0-9_-]{6,})\.(mp4|m4s|m3u8|webm|mov|m4a|mp3|ogg|opus|wav|vtt|srt|ttml|dfxp)(?:[?#]|$)/i.exec(url);
  return match?.[1] ?? null;
}

function extensionForVideo(mime: string, url: string): string {
  if (/mp4/i.test(mime) || /\.mp4(?:[?#]|$)/i.test(url)) return "mp4";
  if (/webm/i.test(mime) || /\.webm(?:[?#]|$)/i.test(url)) return "webm";
  if (/m3u8/i.test(mime) || /\.m3u8(?:[?#]|$)/i.test(url)) return "m3u8";
  if (/mov/i.test(mime) || /\.mov(?:[?#]|$)/i.test(url)) return "mov";
  return "mp4";
}

function extensionForAudio(mime: string, url: string): string {
  if (/mpeg|mp3/i.test(mime) || /\.mp3(?:[?#]|$)/i.test(url)) return "mp3";
  if (/ogg|opus/i.test(mime) || /\.(?:ogg|opus)(?:[?#]|$)/i.test(url)) return "ogg";
  if (/wav/i.test(mime) || /\.wav(?:[?#]|$)/i.test(url)) return "wav";
  return "m4a";
}

function extensionForSubtitle(mime: string, url: string): string {
  if (/srt/i.test(mime) || /\.srt(?:[?#]|$)/i.test(url)) return "srt";
  if (/ttml|dfxp/i.test(mime) || /\.(?:ttml|dfxp)(?:[?#]|$)/i.test(url)) return "ttml";
  return "vtt";
}

function successLabel(media: ExtractedMedia, gif: boolean): string {
  if (gif) return "GIF saved";
  if (media.kind === "thumbnail") return "Got it";
  if (media.kind === "audio") return "Audio saved";
  if (media.kind === "subtitle") return "Captions saved";
  return "Saved";
}

function ensureMediaStyle(): void {
  usePostControlStyle(FEATURE_ID);
  if (document.getElementById(STYLE_ID)) {
    return;
  }
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = MEDIA_CSS;
  (document.head ?? document.documentElement).append(style);
}

const MEDIA_CSS = `
html:not(.av-media-buttons-enabled) [${BUTTON_ATTR}],
html:not(.av-media-buttons-enabled) [${ACTION_SLOT_ATTR}] {
  display: none !important;
}

[${ACTION_SLOT_ATTR}],
[${HELPER_SLOT_ATTR}] {
  display: flex;
  flex: 0 1 auto;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px;
  min-width: 0;
}

/* The one control in the row that saves something. It carries a tint and an outline so it is found
   without hovering, and stops short of a solid block so the post stays the loudest thing here. */
[${ACTION_ATTR}]:not([${COPY_ACTION_ATTR}]) {
  appearance: none;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 96px;
  min-height: 36px;
  margin: 0;
  margin-inline-end: 4px;
  padding: 6px 12px;
  border: 1px solid color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 42%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 14%, transparent);
  color: var(--av-accent, rgb(77, 211, 208));
  font-weight: 700;
  font-size: 13px;
  line-height: 1.2;
  font-family: TwitterChirp, Inter, ui-sans-serif, system-ui, sans-serif;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 150ms ease, border-color 150ms ease, color 150ms ease;
}

[${ACTION_ATTR}][${DOWNLOADED_ATTR}],
[${BUTTON_ATTR}][${DOWNLOADED_ATTR}] {
  position: relative;
}

[${ACTION_ATTR}][${DOWNLOADED_ATTR}]::after,
[${BUTTON_ATTR}][${DOWNLOADED_ATTR}]::after {
  content: "";
  flex: 0 0 auto;
  width: 7px;
  height: 7px;
  border-radius: 4px;
  background: var(--av-media-success, rgb(120, 200, 130));
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--av-media-success, rgb(120, 200, 130)) 20%, transparent);
}

[${ACTION_ATTR}] .av-media-action-icon {
  display: inline-grid;
  place-items: center;
  width: 14px;
  height: 14px;
  font-size: 15px;
  line-height: 1;
}

[${ACTION_ATTR}]:not(.is-success):not(.is-error):not(.is-opened):not(.is-duplicate):not([${COPY_ACTION_ATTR}]):hover:not(:disabled) {
  border-color: var(--av-accent, rgb(77, 211, 208));
  background: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 22%, transparent);
}

[${ACTION_ATTR}]:not(.is-success):not(.is-error):not(.is-opened):not(.is-duplicate):not([${COPY_ACTION_ATTR}]):active:not(:disabled) {
  background: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 30%, transparent);
}

[${ACTION_ATTR}]:focus-visible {
  outline: 2px solid var(--av-accent, rgb(77, 211, 208));
  outline-offset: 2px;
}

[${ACTION_ATTR}]:not([${COPY_ACTION_ATTR}]).is-success {
  border-color: color-mix(in srgb, var(--av-media-success, rgb(120, 200, 130)) 55%, transparent);
  background: color-mix(in srgb, var(--av-media-success, rgb(120, 200, 130)) 18%, transparent);
  color: var(--av-media-success-text, rgb(206, 240, 210));
}

[${ACTION_ATTR}]:not([${COPY_ACTION_ATTR}]).is-opened,
[${ACTION_ATTR}]:not([${COPY_ACTION_ATTR}]).is-duplicate {
  border-color: color-mix(in srgb, var(--av-muted, rgb(132, 139, 145)) 50%, transparent);
  background: color-mix(in srgb, var(--av-muted, rgb(132, 139, 145)) 16%, transparent);
  color: var(--av-text, rgb(239, 243, 244));
}

[${ACTION_ATTR}]:not([${COPY_ACTION_ATTR}]).is-error {
  border-color: color-mix(in srgb, var(--av-media-error, rgb(220, 110, 110)) 60%, transparent);
  background: color-mix(in srgb, var(--av-media-error, rgb(220, 110, 110)) 18%, transparent);
  color: var(--av-media-error-text, rgb(248, 200, 200));
}

[${ACTION_ATTR}].is-active .av-media-action-icon {
  animation: av-media-spin 700ms linear infinite;
}

/* Disabled only while the work it started is running, so it stays readable. */
[${ACTION_ATTR}]:disabled {
  opacity: 0.84;
  cursor: progress;
}

[${BUTTON_ATTR}] {
  position: absolute;
  z-index: 12;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 36px;
  min-height: 36px;
  padding: 6px 10px;
  border: 1px solid color-mix(in srgb, var(--av-border, rgb(47, 51, 54)) 80%, transparent);
  border-radius: 8px;
  background: var(--av-surface-raised, rgb(15, 20, 25));
  color: var(--av-text, rgb(239, 243, 244));
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.3);
  cursor: pointer;
  font-weight: 600;
  font-size: 12px;
  line-height: 1.2;
  font-family: TwitterChirp, Inter, ui-sans-serif, system-ui, sans-serif;
  white-space: nowrap;
  opacity: 1;
  transition: border-color 150ms ease, background-color 150ms ease, color 150ms ease;
}

html[data-av-page-tone="light"] [${BUTTON_ATTR}] {
  box-shadow: 0 2px 8px rgba(15, 20, 25, 0.16);
}

[${VIEWER_ATTR}][data-av-viewer-placement="bar"] {
  position: static;
  align-self: center;
  margin-inline-start: 8px;
  box-shadow: none;
}

[${VIEWER_ATTR}][data-av-viewer-placement="corner"] {
  position: fixed;
  top: 12px;
  inset-inline-end: 64px;
  z-index: 2;
}

[${BUTTON_ATTR}] .av-media-button-icon {
  display: inline-grid;
  place-items: center;
  width: 14px;
  height: 14px;
  font-size: 15px;
  line-height: 1;
}

[${BUTTON_ATTR}] .av-media-button-label {
  min-width: 0;
}

/* Aviary no longer makes X's media containers the positioning context.

   Forcing position:relative onto [data-testid="tweetPhoto"] made a box X keeps at zero height
   -- it is a flex container whose two children are both position:absolute inset:0, with the real
   height carried by an ancestor -- into the containing block for those children. They collapsed
   to zero height, so the photo vanished the moment the Save button was switched on and came back
   the moment it was switched off. positionButton() measures against whatever ancestor X has
   already positioned, which is the same box the photo itself resolves against. */

[${BUTTON_ATTR}]:hover:not(:disabled) {
  border-color: var(--av-accent, rgb(77, 211, 208));
  background: color-mix(in srgb, var(--av-surface-raised, rgb(15, 20, 25)) 86%, var(--av-accent, rgb(77, 211, 208)));
}

[${BUTTON_ATTR}]:active:not(:disabled) {
  background: color-mix(in srgb, var(--av-surface-raised, rgb(15, 20, 25)) 76%, var(--av-accent, rgb(77, 211, 208)));
}

[${BUTTON_ATTR}]:focus-visible {
  outline: 2px solid var(--av-accent, rgb(77, 211, 208));
  outline-offset: 2px;
}

[${BUTTON_ATTR}].is-success {
  color: var(--av-media-success-text, rgb(206, 240, 210));
}

[${BUTTON_ATTR}].is-opened,
[${BUTTON_ATTR}].is-duplicate {
  color: var(--av-muted, rgb(132, 139, 145));
}

[${BUTTON_ATTR}].is-error {
  color: var(--av-media-error-text, rgb(248, 200, 200));
}

[${BUTTON_ATTR}].is-active {
  cursor: progress;
}

[${BUTTON_ATTR}].is-active .av-media-button-icon {
  animation: av-media-spin 700ms linear infinite;
}

[${BUTTON_ATTR}]:disabled:not(.is-active) {
  cursor: not-allowed;
  opacity: 0.68;
}

@keyframes av-media-spin {
  to { transform: rotate(360deg); }
}

@media (pointer: coarse) {
  [${ACTION_ATTR}]:not([${COPY_ACTION_ATTR}]),
  [${BUTTON_ATTR}] {
    min-height: 44px;
  }
}

/* On a phone Aviary's controls sit on their own line, and Download takes whatever the others leave. */
@media (max-width: 520px) {
  [${ACTION_SLOT_ATTR}] {
    flex: 1 1 auto;
  }

  [${ACTION_ATTR}]:not([${COPY_ACTION_ATTR}]) {
    flex: 1 1 auto;
    min-height: 44px;
    padding-inline: 14px;
  }

  [${ACTION_ATTR}]:not([${COPY_ACTION_ATTR}]):last-child {
    margin-inline-end: 0;
  }

  [${BUTTON_ATTR}] {
    min-width: 44px;
    width: 44px;
    min-height: 44px;
    padding: 8px;
    color: var(--av-accent, rgb(77, 211, 208));
  }

  [${BUTTON_ATTR}] .av-media-button-label {
    display: none;
  }
}

html.av-reduce-motion [${BUTTON_ATTR}],
html.av-reduce-motion [${ACTION_ATTR}] {
  transition: none;
}

html.av-reduce-motion [${BUTTON_ATTR}].is-active .av-media-button-icon,
html.av-reduce-motion [${ACTION_ATTR}].is-active .av-media-action-icon {
  animation: none;
}

@media (prefers-reduced-motion: reduce) {
  html:not(.av-motion-allow) [${BUTTON_ATTR}],
  html:not(.av-motion-allow) [${ACTION_ATTR}] {
    transition: none;
  }

  html:not(.av-motion-allow) [${BUTTON_ATTR}].is-active .av-media-button-icon,
  html:not(.av-motion-allow) [${ACTION_ATTR}].is-active .av-media-action-icon {
    animation: none;
  }
}

@media (forced-colors: active) {
  [${ACTION_ATTR}]:not([${COPY_ACTION_ATTR}]),
  [${BUTTON_ATTR}] {
    background: ButtonFace;
    color: ButtonText;
    border: 1px solid ButtonBorder;
    box-shadow: none;
  }

  [${ACTION_ATTR}]:disabled,
  [${BUTTON_ATTR}]:disabled {
    opacity: 1;
    color: GrayText;
    border-color: GrayText;
  }

  [${ACTION_ATTR}]:focus-visible,
  [${BUTTON_ATTR}]:focus-visible {
    outline: 2px solid Highlight;
  }
}
`;
