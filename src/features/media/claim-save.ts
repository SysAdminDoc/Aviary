import type { FeatureContext } from "../registry.ts";
import { mediaIdentityHash, type MediaFingerprint, type MediaFingerprintKind } from "../export/assets.ts";
import { fingerprintMediaDownload, queryExtensionDownload, type DownloadRequest } from "./downloader.ts";
import { expectedMediaId, historyMediaId, prepareSave, type PreparedSave } from "./gif-save.ts";
import type { MediaHistory, MediaHistoryReservationResult, MediaMatchKind } from "./history.ts";
import { heldJobIds } from "./job-locks.ts";
import { isHeldElsewhere, type DownloadQueue } from "./queue.ts";

const NO_ANSWER_MS = 10 * 60 * 1000;

export interface SaveItem {
  kind: MediaFingerprintKind;
  mediaId: string | null;
  request: DownloadRequest;
  /** Its place in the queue. */
  job?: string;
}

/** The file to save, with its place in the history held until `token` is committed or released. */
export interface SaveClaim {
  match: null;
  save: PreparedSave;
  fingerprint: MediaFingerprint;
  token: string | null;
}

/** The history already has the file, or a place for it, and nothing is held for this one. */
export interface SavedAlready {
  match: MediaMatchKind;
  /** Another button or tab is still at it, so it may yet fail. */
  saving: boolean;
  /** It's there as a GIF, not as the MP4 X keeps for it. */
  gif: boolean;
}

/** Whether the history already has what this would be saved as. Asked before any slow work. */
export async function findSaved(
  ctx: FeatureContext,
  history: MediaHistory,
  queue: DownloadQueue | undefined,
  { kind, mediaId, request: { url }, job }: SaveItem
): Promise<SavedAlready | null> {
  const expectedAs = expectedMediaId(ctx, url, mediaId);
  const expected = { identityHash: mediaIdentityHash(kind, url, expectedAs) };
  if (!history.findMatch(expected, false)) return null;
  // Another tab may have cleared the history since this one read it, and only a claim looks again.
  const { match, token, saving } = await claimPlace(history, queue, expected, false, job);
  if (token) await history.release(token);
  return match && { match, saving, gif: expectedAs !== mediaId };
}

/**
 * Makes the file to save, then claims it in the history. The order matters: a claim outlives the
 * page, so one taken before a GIF was made would call it saved if the page closed meanwhile.
 * Without a history nothing is checked or held. Throws only when `signal` stops it.
 */
export async function claimSave(
  ctx: FeatureContext,
  history: MediaHistory | undefined,
  queue: DownloadQueue | undefined,
  item: SaveItem,
  signal: AbortSignal
): Promise<SaveClaim | SavedAlready> {
  const saved = history && await findSaved(ctx, history, queue, item);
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
  const { match, token, saving } = await claimPlace(history, queue, fingerprint, includePerceptual, item.job);
  if (match) return { match, saving, gif: savedAs !== mediaId };
  if (signal.aborted) {
    if (token) await history.release(token);
    throw signal.reason;
  }
  return { match: null, save, fingerprint, token };
}

/**
 * A page that closes in the middle of a save leaves its place in the history held. With nobody
 * saving that file any more, it isn't one that's "already saved".
 */
async function claimPlace(
  history: MediaHistory,
  queue: DownloadQueue | undefined,
  fingerprint: MediaFingerprint,
  allowPerceptual: boolean,
  job: string | undefined
): Promise<MediaHistoryReservationResult & { saving: boolean }> {
  const gone = job ? [job] : [];
  while (true) {
    const place = await history.reserve(fingerprint, allowPerceptual, job, gone);
    if (!place.heldFor) return { ...place, saving: false };
    const now = await howItGoes(queue, place.heldFor);
    if (now !== "stopped") return { ...place, saving: now === "saving" };
    gone.push(place.heldFor);
  }
}

async function howItGoes(queue: DownloadQueue | undefined, id: string): Promise<"saving" | "saved" | "stopped"> {
  if ((await heldJobIds()).has(id)) return "saving";
  // With the queue out of reach nobody knows, and a second copy can't be taken back.
  if (queue && !(await queue.refresh())) return "saving";
  const job = queue?.get(id);
  if (!job) return "stopped";
  if (job.status === "completed") return "saved";
  if (isHeldElsewhere(job)) return "saving";
  if (job.downloadId === undefined) return "stopped";
  const state = (await queryExtensionDownload(job.downloadId))?.state;
  if (state === "complete") return "saved";
  if (state === "interrupted" || state === "missing") return "stopped";
  if (state) return "saving";
  // No answer. That can be a moment's trouble, but it can't block the file for good.
  return Date.now() - Date.parse(job.startedAt ?? "") < NO_ANSWER_MS ? "saving" : "stopped";
}
