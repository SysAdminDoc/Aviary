import type { FeatureContext } from "../registry.ts";
import { mediaIdentityHash, type MediaFingerprint, type MediaFingerprintKind } from "../export/assets.ts";
import { fingerprintMediaDownload, type DownloadRequest } from "./downloader.ts";
import { expectedMediaId, historyMediaId, prepareSave, type PreparedSave } from "./gif-save.ts";
import type { MediaHistory, MediaMatchKind } from "./history.ts";

export interface SaveItem {
  kind: MediaFingerprintKind;
  mediaId: string | null;
  request: DownloadRequest;
}

/** The file to save, with its place in the history held until `token` is committed or released. */
export interface SaveClaim {
  match: null;
  save: PreparedSave;
  fingerprint: MediaFingerprint;
  token: string | null;
}

/** The history already has the file, and nothing is held. */
export interface SavedAlready {
  match: MediaMatchKind;
  /** It's there as a GIF, not as the MP4 X keeps for it. */
  gif: boolean;
}

/** Whether the history already has what this would be saved as. Asked before any slow work. */
export async function findSaved(
  ctx: FeatureContext,
  history: MediaHistory,
  { kind, mediaId, request: { url } }: SaveItem
): Promise<SavedAlready | null> {
  const expectedAs = expectedMediaId(ctx, url, mediaId);
  const expected = { identityHash: mediaIdentityHash(kind, url, expectedAs) };
  if (!history.findMatch(expected, false)) return null;
  // Another tab may have cleared the history since this one read it, and only a claim looks again.
  const { match, token } = await history.reserve(expected, false);
  if (token) await history.release(token);
  return match && { match, gif: expectedAs !== mediaId };
}

/**
 * Makes the file to save, then claims it in the history. The order matters: a claim outlives the
 * page, so one taken before a GIF was made would call it saved if the page closed meanwhile.
 * Without a history nothing is checked or held. Throws only when `signal` stops it.
 */
export async function claimSave(
  ctx: FeatureContext,
  history: MediaHistory | undefined,
  item: SaveItem,
  signal: AbortSignal
): Promise<SaveClaim | SavedAlready> {
  const saved = history && await findSaved(ctx, history, item);
  if (saved) return saved;
  const { kind, mediaId, request } = item;
  const { url, fallbackUrls } = request;
  const save = await prepareSave(ctx, request, signal);
  const savedAs = historyMediaId(url, mediaId, save.request.quality?.mime);
  if (!history) {
    return { match: null, save, fingerprint: { identityHash: mediaIdentityHash(kind, url, savedAs) }, token: null };
  }
  const includePerceptual = ctx.settings.media.perceptualDedup;
  const fingerprint = await fingerprintMediaDownload({
    kind,
    url,
    ...(fallbackUrls ? { fallbackUrls } : {}),
    mediaId: savedAs,
    includePerceptual
  });
  signal.throwIfAborted();
  const { match, token } = await history.reserve(fingerprint, includePerceptual);
  if (match) return { match, gif: savedAs !== mediaId };
  if (signal.aborted) {
    if (token) await history.release(token);
    throw signal.reason;
  }
  return { match: null, save, fingerprint, token };
}
