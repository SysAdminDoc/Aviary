import type { IntegrationSettings } from "../../platform/settings.ts";
import {
  mediaIdentityHash,
  perceptualImageHash,
  sha256HexAsync,
  type MediaFingerprint,
  type MediaFingerprintKind
} from "../export/assets.ts";
import type { ExportMedia, ExportRecord, MediaCaptureReduction } from "../export/types.ts";
import { isActiveDocumentMime } from "../export/text-safety.ts";
import {
  addUriToAria2,
  Aria2History,
  shouldHandoffToAria2
} from "../integrations/aria2.ts";
import { NETWORK_TIMEOUTS, withNetworkTimeout } from "../../platform/network.ts";
import {
  DOWNLOAD_QUERY_MESSAGE,
  type DownloadQualityReceipt,
  type DownloadQueryResponse,
  type DownloadQueryState,
  normalizeDownloadQuality
} from "../../extension/download-state.ts";
import { imageFilename, isOriginalImageUrl, normalizeImageUrl } from "./urls.ts";
import type { ImageMetadata } from "./xmp.ts";

export interface DownloadRequest {
  url: string;
  /** A file made on this page. It's saved in place of what's at `url`. */
  file?: Blob;
  /** Ordered lower-quality candidates used only when the preferred transfer fails. */
  fallbackUrls?: string[];
  filename: string;
  estimatedBytes?: number | null;
  quality?: DownloadQualityReceipt;
  fallbackQualities?: DownloadQualityReceipt[];
  /** The post's details to write into a photo. `prepareSave` does it, when the option is on. */
  metadata?: ImageMetadata;
}

export interface DownloaderResult {
  ok: true;
  via: "gm" | "extension" | "anchor" | "aria2";
  gid?: string;
  deduplicated?: boolean;
  /** True when the file was handed to the browser without a guaranteed save (cross-origin anchor). */
  degraded?: boolean;
  /**
   * The browser accepted the request but has not finished the transfer. Callers must not report a
   * save, or write duplicate history, until the terminal state arrives for `downloadId`.
   */
  pending?: boolean;
  downloadId?: number;
  quality?: DownloadQualityReceipt;
}

export interface CapturedMediaBytes {
  sourceUrl: string;
  capturedAt: string;
  bytes: Uint8Array;
  byteLength: number;
  sha256: string;
  contentType: string;
  httpStatus: number;
  httpHeaders: Record<string, string>;
}

export interface CaptureMediaOptions {
  maxBytes?: number;
  timeoutMs?: number;
}

export interface MediaFingerprintRequest {
  kind: MediaFingerprintKind;
  url: string;
  fallbackUrls?: string[];
  mediaId: string | null;
  includePerceptual: boolean;
  timeoutMs?: number;
}

/** A duplicate check must stay much shorter than the download it precedes. */
export const MEDIA_FINGERPRINT_TIMEOUT_MS = 1_500;
/** Bounds a userscript `GM_download` whose callbacks are silently dropped by a browser blocker. */
const GM_DOWNLOAD_TIMEOUT_MS = 30_000;
/** Bounds an extension `AVIARY_DOWNLOAD` handoff when the worker stalls or the browser blocks it. */
const EXTENSION_HANDOFF_TIMEOUT_MS = 15_000;
/** Long enough for the browser to have started saving a file made on this page. */
const MADE_FILE_LIFETIME_MS = 60_000;

/** Code shared with the background worker so both sides agree on the failure. */
export const DOWNLOAD_PERMISSION_CODE = "downloads-permission-missing";

/**
 * Reads a media response into the export model. Browser download APIs only acknowledge a
 * handoff; they cannot prove that an offline package contains the body, so package capture uses
 * this explicit, bounded path instead.
 */
export async function captureMediaBytes(
  url: string,
  options: CaptureMediaOptions = {}
): Promise<CapturedMediaBytes> {
  const sourceUrl = url.trim();
  if (!/^https?:\/\//i.test(sourceUrl)) {
    throw new TypeError("Only HTTP(S) media URLs can be captured into an archive.");
  }
  const maxBytes = Math.max(1, Math.trunc(options.maxBytes ?? 50 * 1024 * 1024));
  const captured = await withNetworkTimeout(async (signal) => {
    let response: Response;
    try {
      response = await fetch(sourceUrl, { signal });
    } catch (primaryError) {
      if (signal.aborted) {
        throw primaryError;
      }
      // Firefox First-Party Isolation (FPI) can drop an uncached cross-origin fetch; retry once
      // from the partitioned browser cache without credentials before failing.
      response = await fetch(sourceUrl, { signal, cache: "force-cache", credentials: "omit" });
    }
    if (!response.ok) {
      throw new Error(`Media request failed with HTTP ${response.status}.`);
    }
    const declaredLength = Number(response.headers.get("content-length"));
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      throw new RangeError(`Media response exceeds the ${maxBytes}-byte capture limit.`);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > maxBytes) {
      throw new RangeError(`Media response exceeds the ${maxBytes}-byte capture limit.`);
    }
    // A deadline cannot interrupt the hash, and it never even got the chance to try. `fetch` and
    // `arrayBuffer` resolve through microtasks, which drain before any timer runs, so a one
    // millisecond budget against a 48 MB response copied and digested the whole payload and only
    // then reported that the budget had run out. Yielding once lets an expired timer actually
    // fire, and the check then happens before anything is paid for.
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    if (signal.aborted) {
      throw signal.reason;
    }
    const sha256 = await sha256HexAsync(bytes);
    return {
      bytes,
      contentType: response.headers.get("content-type")?.split(";", 1)[0]?.trim() || "application/octet-stream",
      httpStatus: response.status,
      httpHeaders: safeResponseHeaders(response.headers),
      sha256
    };
  }, options.timeoutMs ?? NETWORK_TIMEOUTS.mediaTransfer);
  return {
    sourceUrl,
    capturedAt: new Date().toISOString(),
    bytes: captured.bytes,
    byteLength: captured.bytes.byteLength,
    sha256: captured.sha256,
    contentType: captured.contentType,
    httpStatus: captured.httpStatus,
    httpHeaders: captured.httpHeaders
  };
}

/**
 * Builds the strongest fingerprint available without making a save depend on the fingerprint
 * request. Videos retain their stable X identity because reading a multi-gigabyte file merely to
 * decide whether to download it would double the transfer. Images add exact bytes and, when the
 * user opts in, a visual signature.
 */
export async function fingerprintMediaDownload(
  request: MediaFingerprintRequest
): Promise<MediaFingerprint> {
  const identityHash = mediaIdentityHash(request.kind, request.url, request.mediaId);
  if (request.kind === "video") {
    return { identityHash };
  }

  const timeoutMs = Math.max(
    1,
    Math.min(MEDIA_FINGERPRINT_TIMEOUT_MS, Math.trunc(request.timeoutMs ?? MEDIA_FINGERPRINT_TIMEOUT_MS))
  );
  const deadline = Date.now() + timeoutMs;
  for (const url of downloadCandidates(request)) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    try {
      const captured = await captureMediaBytes(url, { timeoutMs: remaining });
      let perceptualHash: string | null = null;
      if (request.includePerceptual && captured.contentType.startsWith("image/")) {
        const decodeBudget = deadline - Date.now();
        if (decodeBudget <= 0) {
          return { identityHash, exactHash: captured.sha256 };
        }
        try {
          perceptualHash = await withNetworkTimeout(async (signal) => {
            const hash = await perceptualImageHash(captured.bytes, captured.contentType);
            if (signal.aborted) throw signal.reason;
            return hash;
          }, decodeBudget);
        } catch {
          // Exact matching still works when an image decoder refuses an otherwise downloadable file.
        }
      }
      return {
        identityHash,
        exactHash: captured.sha256,
        ...(perceptualHash ? { perceptualHash } : {})
      };
    } catch {
      // The downloader walks the same ordered candidates. A fingerprint miss must never block it.
    }
  }
  return { identityHash };
}

/**
 * How much of each asset to keep. Both default to keeping everything the host served.
 *
 * They apply from here on and never touch a record that is already stored: a capture setting is a
 * decision about the next capture, not a retroactive edit of a library.
 */
export interface CaptureSizeOptions {
  /** Fraction of the original pixel dimensions to keep for an image. `1` keeps the original. */
  imageScale?: number;
  /** Store a video's poster frame instead of its bytes. */
  posterFrameOnly?: boolean;
}

/** An original photo's address holds a guess at its format, and records saved earlier hold a wrong one. */
async function captureFirstAvailable(url: string, options: CaptureMediaOptions): Promise<CapturedMediaBytes> {
  const image = isOriginalImageUrl(url) ? normalizeImageUrl(url) : null;
  let failure: unknown;
  for (const candidate of image ? [image.url, ...image.fallbackUrls] : [url]) {
    try {
      return await captureMediaBytes(candidate, options);
    } catch (error) {
      failure ??= error;
      // Only a "not here" is worth asking again. Anything else would fail the same way.
      if (!/HTTP 404/.test(String((error as Error)?.message))) break;
    }
  }
  throw failure;
}

/** Captures each asset explicitly and retains a retryable remote-reference on failure. */
export async function captureExportRecordMedia(
  record: ExportRecord,
  options: CaptureMediaOptions & CaptureSizeOptions = {}
): Promise<ExportRecord> {
  const media = await Promise.all(record.media.map(async (entry): Promise<ExportMedia> => {
    const wantsPosterOnly = options.posterFrameOnly === true && entry.kind === "video";
    // The poster is a still the host already serves, so this is a different asset rather than a
    // shrunken version of the same one. Saying so on the record is what stops a later export from
    // presenting a thumbnail as the video.
    const posterUrl = wantsPosterOnly ? (entry.poster ?? "").trim() : "";
    const videoUrl = (entry.sourceUrl ?? entry.url).trim();
    // A video with no poster cannot honour the setting. Storing the whole file with nothing on the
    // record saying so is the failure: a person who turned this on to stay under a storage cap
    // would get the full video and no trace of why.
    if (wantsPosterOnly && !posterUrl) {
      return {
        ...entry,
        sourceUrl: videoUrl,
        capturedAt: entry.capturedAt ?? new Date().toISOString(),
        captureStatus: "remote-reference",
        captureError: "Poster frames only is on and this video has no poster, so nothing was stored.",
        reduction: { posterFrameOnly: true, posterMissing: true }
      };
    }
    const posterOnly = wantsPosterOnly && Boolean(posterUrl);
    const sourceUrl = posterOnly ? posterUrl : videoUrl;
    try {
      const captured = await captureFirstAvailable(sourceUrl, options);
      const reduced = await applyCaptureSize(
        captured,
        options,
        posterOnly,
        posterOnly ? (typeof entry.byteLength === "number" ? entry.byteLength : null) : null
      );
      // The previous reduction is dropped from the base rather than carried through the spread: a
      // re-capture with the setting off must not keep claiming a reduction that did not happen.
      const { reduction: _previousReduction, ...base } = entry;
      return {
        ...base,
        // A poster is a photo. Leaving `kind: "video"` on it made the ZIP write a still under a
        // video name and let any consumer keying off `kind` or `url` read it as the video.
        ...(posterOnly ? { kind: "thumbnail" as const, url: posterUrl } : {}),
        // The address a photo was really found at, so a link in the export opens it.
        ...(entry.kind === "photo" ? { url: captured.sourceUrl } : {}),
        sourceUrl: captured.sourceUrl,
        capturedAt: captured.capturedAt,
        byteLength: reduced.bytes.byteLength,
        sha256: reduced.sha256,
        bytes: reduced.bytes,
        httpStatus: captured.httpStatus,
        httpHeaders: captured.httpHeaders,
        // Only a re-encode changes the type. Otherwise the DOM-observed type wins over the response
        // header, which matters because `captureMediaBytes` defaults a missing `Content-Type` to
        // `application/octet-stream` -- and that value goes straight into the ZIP entry and the
        // WARC record. The exception is a poster capture: the entry's declared type describes the
        // video that was left out, and the bytes on disk are a still.
        type: reduced.reencodedType ??
          (posterOnly || !entry.type?.includes("/")
            ? (isActiveDocumentMime(captured.contentType) ? "application/octet-stream" : captured.contentType)
            : (isActiveDocumentMime(entry.type) ? "application/octet-stream" : entry.type)),
        captureStatus: "captured-bytes",
        ...(reduced.reduction ? { reduction: reduced.reduction } : {})
      };
    } catch (error) {
      return {
        ...entry,
        sourceUrl,
        capturedAt: entry.capturedAt ?? new Date().toISOString(),
        captureStatus: /^https?:\/\//i.test(sourceUrl) ? "remote-reference" : "missing",
        captureError: error instanceof Error ? error.message : String(error)
      };
    }
  }));
  return { ...record, media };
}

/**
 * Applies the capture-size settings to bytes that were already fetched.
 *
 * A downscale that cannot run -- no `createImageBitmap`, no `OffscreenCanvas`, a format the
 * decoder refuses -- keeps the original bytes and records no reduction. Claiming a reduction that
 * did not happen would put a wrong number on the record, which is worse than storing the original.
 */
async function applyCaptureSize(
  captured: CapturedMediaBytes,
  options: CaptureSizeOptions,
  posterFrameOnly: boolean,
  replacedByteLength: number | null
): Promise<{
  bytes: Uint8Array;
  sha256: string;
  /** Set only when the bytes were re-encoded into a different format. */
  reencodedType?: string;
  reduction?: MediaCaptureReduction;
}> {
  const scale = options.imageScale ?? 1;
  const isImage = captured.contentType.startsWith("image/");
  const wantsScale = isImage && Number.isFinite(scale) && scale > 0 && scale < 1;

  const reduction: MediaCaptureReduction = {};
  if (posterFrameOnly) {
    reduction.posterFrameOnly = true;
    // The size of the thing that was left out, not the size of the still that replaced it.
    // Recording the poster's own length here understated the reduction by orders of magnitude
    // and made the receipt read as though almost nothing had been dropped.
    if (replacedByteLength !== null) reduction.replacedByteLength = replacedByteLength;
  }

  if (!wantsScale) {
    return {
      bytes: captured.bytes,
      sha256: captured.sha256,
      ...(posterFrameOnly ? { reduction } : {})
    };
  }

  const rescaled = await downscaleImageBytes(captured.bytes, captured.contentType, scale);
  if (!rescaled) {
    return {
      bytes: captured.bytes,
      sha256: captured.sha256,
      ...(posterFrameOnly ? { reduction } : {})
    };
  }
  return {
    bytes: rescaled.bytes,
    sha256: await sha256HexAsync(rescaled.bytes),
    reencodedType: rescaled.contentType,
    reduction: { ...reduction, imageScale: scale, originalByteLength: captured.byteLength }
  };
}

/** Decodes, redraws at a fraction of the size, and re-encodes. Returns null if any step is absent. */
async function downscaleImageBytes(
  bytes: Uint8Array,
  contentType: string,
  scale: number
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  const decode = globalThis.createImageBitmap;
  const Canvas = globalThis.OffscreenCanvas;
  if (typeof decode !== "function" || typeof Canvas !== "function") return null;
  try {
    const source = new Blob([new Uint8Array(bytes)], { type: contentType });
    const bitmap = await decode(source);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new Canvas(width, height);
    const context = canvas.getContext("2d");
    if (!context) {
      bitmap.close?.();
      return null;
    }
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.();
    // PNG keeps a lossless re-encode lossless. A JPEG source stays JPEG so a photo does not grow.
    const type = contentType === "image/png" ? "image/png" : "image/jpeg";
    const blob = await canvas.convertToBlob({ type, quality: 0.92 });
    return { bytes: new Uint8Array(await blob.arrayBuffer()), contentType: type };
  } catch {
    return null;
  }
}

function safeResponseHeaders(headers: Headers): Record<string, string> {
  const output: Record<string, string> = {};
  headers.forEach((value, name) => {
    const normalized = name.toLowerCase();
    if (/^(?:accept-ranges|cache-control|content-disposition|content-range|content-type|etag|expires|last-modified)$/.test(normalized)) {
      output[normalized] = value;
    }
  });
  return output;
}

/**
 * Thrown when running as an extension without the optional `downloads` permission.
 * The anchor fallback cannot save a cross-origin `pbs.twimg.com` URL — the browser
 * ignores `download` and navigates instead — so reporting success there is a lie.
 */
export class DownloadPermissionError extends Error {
  readonly code = DOWNLOAD_PERMISSION_CODE;

  constructor(message = "Aviary needs the browser download permission to save this file.") {
    super(message);
    this.name = "DownloadPermissionError";
  }
}

export type UserscriptDownloadRefusalReason = "not_permitted" | "canceled";

/**
 * Thrown when the userscript manager's `GM_download` explicitly refuses the transfer (for example
 * Tampermonkey 5.5's `not_permitted` when the user declined its optional download permission) or
 * reports an explicit user cancellation. Unlike `DownloadPermissionError`, the browser extension's
 * Options page cannot fix a userscript manager setting, and retrying fallback URLs or navigating
 * with `<a download>` would only repeat the prompt or open the media tab.
 */
export class UserscriptDownloadPermissionError extends Error {
  readonly code = "gm-download-refused";
  readonly reason: UserscriptDownloadRefusalReason;

  constructor(reason: UserscriptDownloadRefusalReason) {
    super(
      reason === "canceled"
        ? "The download was cancelled in your userscript manager."
        : "Your userscript manager blocked this download. Allow download permission in its settings and try again."
    );
    this.name = "UserscriptDownloadPermissionError";
    this.reason = reason;
  }
}

type ExtensionAttempt =
  | { status: "ok"; id?: number; pending?: boolean }
  | { status: "unavailable" }
  | { status: "needs-permission" }
  /** `unanswered`: the browser may have the request, and still be about to save the file. */
  | { status: "failed"; error: string; unanswered?: true };

const UNANSWERED: ExtensionAttempt = {
  status: "failed",
  error: "The browser did not respond to the download request in time.",
  unanswered: true
};

export interface DownloaderOptions {
  integrations?: IntegrationSettings;
  aria2History?: Aria2History;
  /**
   * Reports a handoff that was configured but refused. Without it, an unreachable aria2 or a
   * wrong secret silently fell through to a browser download -- the one place a
   * misconfiguration actually matters, and the only place it was invisible.
   */
  onWarn?: (message: string, details?: Record<string, unknown>) => void;
  /** Optional override for `GM_download` stall timeout (ms). */
  gmTimeoutMs?: number;
  /** Optional override for extension download handoff timeout (ms). */
  handoffTimeoutMs?: number;
}

export type Downloader = (request: DownloadRequest) => Promise<DownloaderResult>;

/**
 * Reconciles a browser download id retained by the durable media queue. A missing response means
 * this page is running without Aviary's extension background, so callers can use their normal
 * downloader fallback instead of treating the query itself as a failed save.
 */
export async function queryExtensionDownload(
  id: number
): Promise<Extract<DownloadQueryResponse, { ok: true }> | undefined> {
  if (!Number.isSafeInteger(id) || id < 0) {
    return undefined;
  }
  const runtime = globalThis.chrome?.runtime;
  if (!runtime?.sendMessage) {
    return undefined;
  }
  try {
    const response = (await runtime.sendMessage({
      type: DOWNLOAD_QUERY_MESSAGE,
      id
    })) as {
      ok?: unknown;
      id?: unknown;
      state?: unknown;
      error?: unknown;
      quality?: unknown;
    } | undefined;
    if (
      response?.ok !== true ||
      response.id !== id ||
      !isDownloadQueryState(response.state)
    ) {
      return undefined;
    }
    return {
      ok: true,
      id,
      state: response.state,
      ...(typeof response.error === "string" ? { error: response.error } : {}),
      ...(response.quality ? { quality: normalizeDownloadQuality(response.quality) } : {})
    };
  } catch {
    return undefined;
  }
}

type GlobalWithDownload = typeof globalThis & {
  GM_download?: (options: GmDownloadOptions) => unknown;
};

interface GmDownloadOptions {
  url: string;
  name: string;
  onload?: () => void;
  onerror?: (error: unknown) => void;
  ontimeout?: () => void;
}

export function createDownloader(options: DownloaderOptions = {}): Downloader {
  return async (request: DownloadRequest) => {
    if (request.file) return saveMadeFile(request, request.file, options.handoffTimeoutMs);
    if (options.integrations) {
      const aria = options.integrations.aria2;
      const originals = [request.url, ...(request.fallbackUrls ?? []).filter(isOriginalImageUrl)];
      if (originals.some((url) => options.aria2History?.hasUrl(url))) {
        return { ok: true, via: "aria2", deduplicated: true };
      }
      // Without a size, shouldHandoffToAria2 sends everything -- so the 50 MB default threshold
      // routed 40 KB thumbnails to aria2 too. No caller had a size to give, so one is measured
      // here with a HEAD request, and a failed probe keeps the old send-anyway behaviour.
      let url = request.url;
      let estimatedBytes = request.estimatedBytes ?? null;
      // Aria2 gets one address, so a photo in one of two formats is looked up before it's handed over.
      for (const candidate of aria.enabled && aria.endpoint && estimatedBytes === null ? originals : []) {
        estimatedBytes = await estimateBytes(candidate);
        if (estimatedBytes === null) continue;
        url = candidate;
        break;
      }
      const filename = url === request.url ? request.filename : imageFilename(request.filename, url);
      if (shouldHandoffToAria2(aria, estimatedBytes)) {
        const result = await addUriToAria2(
          { endpoint: aria.endpoint, secret: aria.secret },
          { url, filename }
        );
        if (result.ok) {
          if (result.gid && options.aria2History) {
            await options.aria2History.rememberQueued({
              gid: result.gid,
              url,
              filename
            });
          }
          return { ok: true, via: "aria2", ...(result.gid ? { gid: result.gid } : {}) };
        }
        options.onWarn?.("Aria2 refused the handoff, saving through the browser instead", {
          error: result.error ?? "unknown",
          filename: request.filename
        });
      }
    }

    const gmResult = await tryGmDownload(request, options.gmTimeoutMs);
    if (gmResult?.status === "ok") {
      return { ok: true, via: "gm", ...(gmResult.quality ? { quality: gmResult.quality } : {}) };
    }
    if (gmResult?.status === "refused") {
      throw new UserscriptDownloadPermissionError(gmResult.reason);
    }
    if (gmResult?.status === "stalled") {
      throw new Error("The browser blocked or stalled this download before it started.");
    }

    const extResult = await tryExtensionDownload(request, options.handoffTimeoutMs);
    if (extResult.status === "ok") {
      return acceptedByExtension(extResult);
    }
    if (extResult.status === "needs-permission") {
      throw new DownloadPermissionError();
    }
    if (extResult.status === "failed") {
      throw new Error(extResult.error);
    }

    triggerAnchor(request);
    return isCrossOrigin(request.url)
      ? { ok: true, via: "anchor", degraded: true }
      : { ok: true, via: "anchor" };
  };
}

function acceptedByExtension(attempt: Extract<ExtensionAttempt, { status: "ok" }>): DownloaderResult {
  return {
    ok: true,
    via: "extension",
    ...(attempt.pending && attempt.id !== undefined ? { pending: true, downloadId: attempt.id } : {})
  };
}

/**
 * Saves a file made on this page. The browser's download API can put it in a folder and say when
 * it's done, but Firefox won't take a page's file there, and a link needs no permission.
 */
async function saveMadeFile(
  { filename, quality }: DownloadRequest,
  file: Blob,
  timeoutMs?: number
): Promise<DownloaderResult> {
  const url = URL.createObjectURL(file);
  const made: DownloadRequest = { url, filename, ...(quality ? { quality } : {}) };
  try {
    const attempt = await tryExtensionDownload(made, timeoutMs);
    const receipt = quality ? { quality } : {};
    if (attempt.status === "ok") return { ...acceptedByExtension(attempt), ...receipt };
    // A link as well could make two.
    if (attempt.status === "failed" && attempt.unanswered) throw new Error(attempt.error);
    triggerAnchor(made);
    return { ok: true, via: "anchor", ...receipt };
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), MADE_FILE_LIFETIME_MS);
  }
}

/**
 * `<a download>` is honoured only for same-origin (or blob/data) URLs. Anywhere else the
 * attribute is dropped and the click navigates, so callers must not claim the file was saved.
 */
export function isCrossOrigin(url: string): boolean {
  if (/^(blob|data):/i.test(url)) {
    return false;
  }
  const base = typeof location === "undefined" ? undefined : location.href;
  try {
    const parsed = new URL(url, base);
    return base === undefined ? true : parsed.origin !== new URL(base).origin;
  } catch {
    return false;
  }
}

/**
 * Content-Length via HEAD, or null when the server will not say.
 *
 * Null preserves the previous behaviour (hand off regardless), because a threshold that silently
 * blocked handoffs on a server that hides its size would be worse than one that over-sends.
 */
async function estimateBytes(url: string): Promise<number | null> {
  if (typeof fetch !== "function") {
    return null;
  }
  try {
    const response = await withNetworkTimeout(
      (signal) => fetch(url, { method: "HEAD", signal }),
      NETWORK_TIMEOUTS.mediaProbe
    );
    if (!response.ok) {
      return null;
    }
    const length = Number(response.headers.get("content-length"));
    return Number.isFinite(length) && length > 0 ? length : null;
  } catch {
    return null;
  }
}

function classifyGmDownloadRefusal(detail: unknown): UserscriptDownloadRefusalReason | null {
  const code =
    typeof detail === "string"
      ? detail
      : detail && typeof detail === "object" && typeof (detail as { error?: unknown }).error === "string"
        ? (detail as { error: string }).error
        : "";
  const normalized = code.trim().toLowerCase();
  if (normalized === "not_permitted") {
    return "not_permitted";
  }
  if (
    normalized === "user_canceled" ||
    normalized === "user_cancelled" ||
    normalized === "canceled" ||
    normalized === "cancelled" ||
    normalized === "aborted"
  ) {
    return "canceled";
  }
  const details =
    detail && typeof detail === "object" && typeof (detail as { details?: unknown }).details === "string"
      ? (detail as { details: string }).details
      : "";
  if (/\buser_cancel(?:ed|led)\b/i.test(details)) {
    return "canceled";
  }
  return null;
}

async function tryGmDownload(
  request: DownloadRequest,
  timeoutMs = GM_DOWNLOAD_TIMEOUT_MS
): Promise<
  | { status: "ok"; quality?: DownloadQualityReceipt }
  | { status: "stalled" }
  | { status: "refused"; reason: UserscriptDownloadRefusalReason }
  | undefined
> {
  const globals = globalThis as GlobalWithDownload;
  if (typeof globals.GM_download !== "function") {
    return undefined;
  }

  const candidates = [
    { url: request.url, quality: request.quality },
    ...(request.fallbackUrls ?? []).map((url, index) => ({
      url,
      quality: request.fallbackQualities?.[index]
    }))
  ]
    .filter((candidate, index, all) =>
      /^https?:\/\//i.test(candidate.url) &&
      all.findIndex((entry) => entry.url === candidate.url) === index
    )
    .slice(0, 4);
  const boundedTimeoutMs = Math.max(10, Math.trunc(timeoutMs));
  type GmOutcome =
    | { kind: "ok" }
    | { kind: "error" }
    | { kind: "timeout" }
    | { kind: "refused"; reason: UserscriptDownloadRefusalReason };
  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index]!;
    const outcome = await new Promise<GmOutcome>((resolve) => {
      let settled = false;
      let handle: unknown;
      const finish = (result: GmOutcome) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(result);
      };
      const timer = setTimeout(() => {
        // Lock the timeout outcome before aborting so a synchronous `onerror` inside `abort()`
        // cannot overwrite the stall signal with a generic error.
        finish({ kind: "timeout" });
        if (handle && typeof (handle as { abort?: unknown }).abort === "function") {
          try {
            (handle as { abort: () => void }).abort();
          } catch {
            // Best-effort abort of a stalled manager download.
          }
        }
      }, boundedTimeoutMs);
      try {
        handle = globals.GM_download?.({
          url: candidate.url,
          name: index === 0 ? request.filename : imageFilename(request.filename, candidate.url),
          onload: () => finish({ kind: "ok" }),
          onerror: (error) => {
            const reason = classifyGmDownloadRefusal(error);
            finish(reason ? { kind: "refused", reason } : { kind: "error" });
          },
          ontimeout: () => finish({ kind: "timeout" })
        });
      } catch {
        finish({ kind: "error" });
      }
    });
    if (outcome.kind === "ok") {
      return candidate.quality ? { status: "ok", quality: candidate.quality } : { status: "ok" };
    }
    if (outcome.kind === "refused") {
      return { status: "refused", reason: outcome.reason };
    }
    if (outcome.kind === "timeout") {
      // Stop immediately rather than multiplying the stall timeout across fallback URLs.
      return { status: "stalled" };
    }
  }
  return undefined;
}

async function tryExtensionDownload(
  request: DownloadRequest,
  timeoutMs = EXTENSION_HANDOFF_TIMEOUT_MS
): Promise<ExtensionAttempt> {
  const runtime = globalThis.chrome?.runtime;
  if (!runtime?.sendMessage) {
    return { status: "unavailable" };
  }

  const boundedTimeoutMs = Math.max(10, Math.trunc(timeoutMs));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sent = false;
  try {
    const answer = runtime.sendMessage({
      type: "AVIARY_DOWNLOAD",
      url: request.url,
      ...(request.fallbackUrls ? { fallbackUrls: request.fallbackUrls } : {}),
      ...(request.quality ? { quality: request.quality } : {}),
      ...(request.fallbackQualities ? { fallbackQualities: request.fallbackQualities } : {}),
      filename: request.filename
    }) as Promise<{ ok?: boolean; id?: number; pending?: boolean; code?: string; error?: string } | undefined>;
    sent = true;
    const raced = await Promise.race([
      answer,
      new Promise<"__timeout__">((resolve) => {
        timer = setTimeout(() => resolve("__timeout__"), boundedTimeoutMs);
      })
    ]);
    if (raced === "__timeout__") return UNANSWERED;
    const response = raced;
    if (response?.ok === true) {
      return {
        status: "ok",
        ...(typeof response.id === "number" ? { id: response.id } : {}),
        ...(response.pending === true ? { pending: true } : {})
      };
    }
    if (response?.code === DOWNLOAD_PERMISSION_CODE) {
      return { status: "needs-permission" };
    }
    if (response === undefined) {
      // No listener answered — this page is not running the extension build.
      return { status: "unavailable" };
    }
    return { status: "failed", error: response.error ?? "download failed" };
  } catch (error) {
    // Only these say the request never got there. Any other error can come from a background that
    // took it and then stopped: Chrome names that one, and Firefox calls it unexpected.
    const lost = /receiving end does not exist|extension context invalidated/i.test(String((error as Error | null)?.message));
    return sent && !lost ? UNANSWERED : { status: "unavailable" };
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

function downloadCandidates(request: Pick<DownloadRequest, "url" | "fallbackUrls">): string[] {
  return [request.url, ...(request.fallbackUrls ?? [])]
    .filter((url, index, all) => /^https?:\/\//i.test(url) && all.indexOf(url) === index)
    .slice(0, 4);
}

function isDownloadQueryState(value: unknown): value is DownloadQueryState {
  return value === "in_progress" || value === "complete" || value === "interrupted" || value === "missing";
}

/** Asks the background worker to open the options page, where the grant button lives. */
export async function requestDownloadPermissionSurface(): Promise<boolean> {
  const runtime = globalThis.chrome?.runtime;
  if (!runtime?.sendMessage) {
    return false;
  }
  try {
    const response = (await runtime.sendMessage({ type: "AVIARY_OPEN_OPTIONS" })) as
      | { ok?: boolean }
      | undefined;
    return response?.ok === true;
  } catch {
    return false;
  }
}

function triggerAnchor(request: DownloadRequest): void {
  if (typeof document === "undefined") {
    return;
  }
  const anchor = document.createElement("a");
  anchor.href = request.url;
  anchor.download = request.filename;
  anchor.rel = "noopener noreferrer";
  anchor.target = "_blank";
  anchor.style.display = "none";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
}
