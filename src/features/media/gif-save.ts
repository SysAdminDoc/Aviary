import type { FeatureContext } from "../registry.ts";
import { normalizeDownloadQuality } from "../../extension/download-state.ts";
import { errorDetails } from "../../platform/errors.ts";
import { ft } from "../core/feature-i18n.ts";
import { removeFeatureToast, showFeatureToast } from "../core/feature-toast.ts";
import { captureMediaBytes, type DownloadRequest } from "./downloader.ts";
import type { GifLimits } from "./gif-convert.ts";
import { convertGifOffThread } from "./gif-worker-client.ts";
import { imageFilename } from "./urls.ts";

const TOAST_OWNER = "media.gif";
/** X takes a GIF of up to 15 MB back, and few other places take more. */
const LIMITS: GifLimits = { maxSide: 640, maxBytes: 15 * 1024 * 1024, tolerance: 4 };
/** Long enough for the browser to have started the save. */
const KEEP_FILE_MS = 60_000;

/** Whether a save of this address should come out as a GIF: X keeps each GIF post as an MP4 here. */
function wantsGif(ctx: FeatureContext, url: string): boolean {
  return ctx.settings.media.convertGifs && /^https:\/\/video\.twimg\.com\/tweet_video\/[^/?#]+\.mp4(?:[?#]|$)/.test(url);
}

/**
 * What the download history knows a file by. A GIF and the MP4 it's made from are two files, so
 * someone who saved one before can still save the other.
 */
export function historyMediaId(ctx: FeatureContext, url: string, mediaId: string | null): string | null {
  return mediaId !== null && wantsGif(ctx, url) ? `${mediaId}.gif` : mediaId;
}

/** The name a file will have once it's saved, if its GIF can be made. */
export function expectedFilename(ctx: FeatureContext, url: string, filename: string): string {
  return wantsGif(ctx, url) ? imageFilename(filename, "image/gif") : filename;
}

/** The GIF to save in place of a GIF post's MP4, or null when the MP4 is the file to save. */
export async function gifInstead(ctx: FeatureContext, request: DownloadRequest): Promise<DownloadRequest | null> {
  if (!wantsGif(ctx, request.url)) return null;
  try {
    const { bytes } = await captureMediaBytes(request.url);
    const gif = await convertGifOffThread(bytes, LIMITS);
    const url = URL.createObjectURL(new Blob([new Uint8Array(gif.data)], { type: "image/gif" }));
    setTimeout(() => URL.revokeObjectURL(url), KEEP_FILE_MS);
    return {
      url,
      filename: imageFilename(request.filename, "image/gif"),
      quality: normalizeDownloadQuality({
        label: request.quality?.label,
        width: gif.width,
        height: gif.height,
        mime: "image/gif"
      })
    };
  } catch (error) {
    ctx.diagnostics.warn("GIF not converted, saving the MP4", errorDetails(error));
    showFeatureToast(
      (error as Error | null)?.name === "GifTooLargeError"
        ? ft(ctx, "This GIF is too large to convert. Saving the MP4 instead.")
        : ft(ctx, "This GIF couldn't be converted. Saving the MP4 instead."),
      { owner: TOAST_OWNER, ctx }
    );
    return null;
  }
}

export function removeGifNotice(): void {
  removeFeatureToast(TOAST_OWNER);
}
