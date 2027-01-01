import type { FeatureContext } from "../registry.ts";
import { normalizeDownloadQuality } from "../../extension/download-state.ts";
import { errorDetails } from "../../platform/errors.ts";
import { ft } from "../core/feature-i18n.ts";
import { removeFeatureToast, showFeatureToast } from "../core/feature-toast.ts";
import { captureMediaBytes, type DownloadRequest } from "./downloader.ts";
import type { ConvertedGif, GifLimits } from "./gif-convert.ts";
import { convertGifOffThread } from "./gif-worker-client.ts";
import { imageFilename } from "./urls.ts";
import { embedImageMetadata, type ImageMetadata } from "./xmp.ts";

const TOAST_OWNER = "media.gif";
const GIF = "image/gif";
/** X takes a GIF of up to 15 MB back, and few other places take more. */
const LIMITS: GifLimits = { maxSide: 640, maxBytes: 15 * 1024 * 1024, tolerance: 4 };

export interface PreparedSave {
  request: DownloadRequest;
  /** Says why the MP4 is saved after all. Call it once that save goes ahead. */
  explain?(): void;
}

/** X keeps each GIF post as an MP4 here. */
function isGifPost(url: string): boolean {
  return /^https:\/\/video\.twimg\.com\/tweet_video\/[^/?#]+\.mp4(?:[?#]|$)/.test(url);
}

function wantsGif(ctx: FeatureContext, url: string): boolean {
  return ctx.settings.media.convertGifs && isGifPost(url);
}

/**
 * What the download history knows a saved file by. A GIF and the MP4 it's made from are two files,
 * so someone who saved one before can still save the other.
 */
export function historyMediaId(url: string, mediaId: string | null, mime: string | null | undefined): string | null {
  return mediaId !== null && mime === GIF && isGifPost(url) ? `${mediaId}.gif` : mediaId;
}

/** The same for a file that isn't made yet, if its GIF can be. */
export function expectedMediaId(ctx: FeatureContext, url: string, mediaId: string | null): string | null {
  return historyMediaId(url, mediaId, wantsGif(ctx, url) ? GIF : null);
}

/** The name a file will have once it's saved, if its GIF can be made. */
export function expectedFilename(ctx: FeatureContext, url: string, filename: string): string {
  return wantsGif(ctx, url) ? imageFilename(filename, GIF) : filename;
}

/**
 * The save to make for a request: the GIF in place of a GIF post's MP4, or the request itself. It
 * can take seconds, so claim nothing in the history before it. Throws only when it's stopped.
 */
export async function prepareSave(
  ctx: FeatureContext,
  request: DownloadRequest,
  signal: AbortSignal
): Promise<PreparedSave> {
  if (!wantsGif(ctx, request.url)) {
    return request.metadata && ctx.settings.media.embedMetadata
      ? withMetadata(ctx, request, request.metadata, signal)
      : { request };
  }
  try {
    const gif = await untilStopped(makeGif(request.url, signal), signal);
    return {
      request: {
        url: request.url,
        file: new Blob([new Uint8Array(gif.data)], { type: GIF }),
        filename: imageFilename(request.filename, GIF),
        quality: normalizeDownloadQuality({
          label: request.quality?.label,
          width: gif.width,
          height: gif.height,
          mime: GIF
        })
      }
    };
  } catch (error) {
    signal.throwIfAborted();
    ctx.diagnostics.warn("GIF not converted, saving the MP4", errorDetails(error));
    return {
      request,
      explain: () => showFeatureToast(
        (error as Error | null)?.name === "GifTooLargeError"
          ? ft(ctx, "This GIF is too large to convert. Saving the MP4 instead.")
          : ft(ctx, "This GIF couldn't be converted. Saving the MP4 instead."),
        { owner: TOAST_OWNER, ctx }
      )
    };
  }
}

/**
 * The photo with the post's details written in, saved as a file made on this page. It walks the
 * same candidates the browser would, best first. A format XMP can't go into, or a photo that
 * can't be read here, is saved as X serves it.
 */
async function withMetadata(
  ctx: FeatureContext,
  request: DownloadRequest,
  metadata: ImageMetadata,
  signal: AbortSignal
): Promise<PreparedSave> {
  const candidates = [
    { url: request.url, quality: request.quality },
    ...(request.fallbackUrls ?? []).map((url, index) => ({ url, quality: request.fallbackQualities?.[index] }))
  ];
  for (const [index, { url, quality }] of candidates.entries()) {
    let bytes: Uint8Array;
    try {
      ({ bytes } = await untilStopped(captureMediaBytes(url), signal));
    } catch (error) {
      signal.throwIfAborted();
      ctx.diagnostics.info("Photo not read for its metadata, trying the next size", errorDetails(error));
      continue;
    }
    const made = embedImageMetadata(bytes, metadata);
    if (!made) break;
    return {
      request: {
        url,
        file: new Blob([made.bytes], { type: made.type }),
        filename: index === 0 ? request.filename : imageFilename(request.filename, url),
        ...(quality ? { quality } : {})
      }
    };
  }
  ctx.diagnostics.info("Photo saved without its details written in");
  return { request };
}

async function makeGif(url: string, signal: AbortSignal): Promise<ConvertedGif> {
  const { bytes } = await captureMediaBytes(url);
  return convertGifOffThread(bytes, LIMITS, signal);
}

/** Neither the clip's transfer nor its place in the line ends early, so the wait for them does. */
function untilStopped<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = (): void => reject(signal.reason);
    if (signal.aborted) stop();
    signal.addEventListener("abort", stop, { once: true });
    void work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

export function removeGifNotice(): void {
  removeFeatureToast(TOAST_OWNER);
}
