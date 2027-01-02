import { prepareExportPackage } from "../export/assets.ts";
import { buildStoreZip, type ZipFileEntry } from "../export/zip-store.ts";
import type { ExportMedia, ExportRecord } from "../export/types.ts";
import type { BookmarkRecord } from "../library/bookmarks.ts";
import { captureMediaBytes, type CaptureMediaOptions, type CapturedMediaBytes } from "./downloader.ts";

/** Concrete ZIP byte ceiling (250 MB) to prevent browser memory exhaustion on large folders. */
export const LIBRARY_MEDIA_ZIP_MAX_BYTES = 250 * 1024 * 1024;
const DEFAULT_CONCURRENCY = 2;
const MAX_CONCURRENCY = 3;
const DETERMINISTIC_ZIP_DATE = new Date("2026-01-01T00:00:00.000Z");

export type LibraryMediaZipBlockReason = "local-only" | "offline" | "media-host-permission";

export class LibraryMediaZipBlockedError extends Error {
  readonly reason: LibraryMediaZipBlockReason;

  constructor(reason: LibraryMediaZipBlockReason) {
    super(
      reason === "local-only"
        ? "Packaging remote media into a ZIP is unavailable in Local-only mode."
        : reason === "offline"
          ? "Packaging remote media into a ZIP is unavailable while offline."
          : "Packaging remote media into a ZIP requires media-host access in Aviary Options."
    );
    this.name = "LibraryMediaZipBlockedError";
    this.reason = reason;
  }
}

export interface JoinedLibraryMediaRecord {
  record: ExportRecord;
  folder: string | null;
  folderAccount: string | null;
  tags: string[];
}

export interface LibraryMediaZipFailure {
  tweetId: string | null;
  url: string;
  reason: string;
  httpStatus?: number;
  folder: string | null;
  folderAccount: string | null;
}

export interface LibraryMediaZipManifestEntry {
  tweetId: string | null;
  handle: string | null;
  folder: string | null;
  folderAccount: string | null;
  tags: string[];
  url: string;
  kind: ExportMedia["kind"];
  assetPath: string;
  byteLength: number;
}

export interface LibraryMediaZipManifest {
  format: 1;
  generatedAt: string;
  maxBytes: number;
  packagedCount: number;
  failedCount: number;
  skippedOverLimitCount: number;
  totalBytes: number;
  cancelled: boolean;
  items: LibraryMediaZipManifestEntry[];
  failures: LibraryMediaZipFailure[];
}

export interface PackageLibraryMediaZipOptions {
  records: readonly ExportRecord[];
  bookmarks?: readonly BookmarkRecord[];
  allCapturedRecords?: readonly ExportRecord[];
  localOnly: boolean;
  offline?: boolean;
  hasMediaHostAccess?: boolean;
  maxBytes?: number;
  concurrency?: number;
  signal?: AbortSignal;
  fetchMedia?: (url: string, options?: CaptureMediaOptions) => Promise<CapturedMediaBytes>;
  generatedAt?: string;
}

export interface PackageLibraryMediaZipResult {
  zip: Uint8Array;
  filename: string;
  packagedCount: number;
  failedCount: number;
  skippedOverLimitCount: number;
  totalBytes: number;
  cancelled: boolean;
  manifest: LibraryMediaZipManifest;
}

/**
 * Joins bookmark records to captured export records by `tweetId`, preserving `folder`,
 * `folderAccount`, and `tags` while deduplicating by `tweetId` so a post present in both
 * captured records and bookmarks is packaged once.
 */
export function joinBookmarkMediaRecords(
  bookmarks: readonly BookmarkRecord[],
  allCapturedRecords: readonly ExportRecord[],
  directRecords: readonly ExportRecord[] = []
): JoinedLibraryMediaRecord[] {
  const capturedByTweetId = new Map<string, ExportRecord>();
  const rankRecord = (record: ExportRecord): number => {
    const withBytes = record.media.filter((item) => item.bytes instanceof Uint8Array).length;
    return withBytes * 100 + record.media.length;
  };
  for (const record of [...allCapturedRecords, ...directRecords]) {
    if (!record.tweetId || record.media.length === 0) continue;
    const existing = capturedByTweetId.get(record.tweetId);
    if (!existing || rankRecord(record) > rankRecord(existing)) {
      capturedByTweetId.set(record.tweetId, record);
    }
  }

  const bookmarksByTweetId = new Map<string, BookmarkRecord>();
  for (const bookmark of bookmarks) {
    if (!bookmark.tweetId) continue;
    if (!bookmarksByTweetId.has(bookmark.tweetId)) {
      bookmarksByTweetId.set(bookmark.tweetId, bookmark);
    }
  }

  const joined: JoinedLibraryMediaRecord[] = [];
  const seenTweetIds = new Set<string>();

  for (const bookmark of bookmarks) {
    const tweetId = bookmark.tweetId;
    if (!tweetId || seenTweetIds.has(tweetId)) continue;
    const captured = capturedByTweetId.get(tweetId);
    if (!captured || captured.media.length === 0) continue;
    seenTweetIds.add(tweetId);
    joined.push({
      record: captured,
      folder: bookmark.folder ?? null,
      folderAccount: bookmark.folderAccount ?? null,
      tags: [...bookmark.tags]
    });
  }

  for (const record of directRecords) {
    if (record.media.length === 0) continue;
    if (record.tweetId && seenTweetIds.has(record.tweetId)) continue;
    if (record.tweetId) seenTweetIds.add(record.tweetId);
    const bookmark = record.tweetId ? bookmarksByTweetId.get(record.tweetId) : undefined;
    joined.push({
      record,
      folder: bookmark?.folder ?? null,
      folderAccount: bookmark?.folderAccount ?? null,
      tags: bookmark ? [...bookmark.tags] : []
    });
  }

  return joined;
}

function parseHttpStatus(error: unknown): number | undefined {
  const message = error instanceof Error ? error.message : String(error ?? "");
  const match = /\bHTTP\s+(\d{3})\b/i.exec(message);
  if (match) {
    const code = Number(match[1]);
    if (Number.isInteger(code) && code >= 100 && code <= 599) return code;
  }
  const direct = (error as { status?: unknown; httpStatus?: unknown } | null | undefined);
  const candidate = typeof direct?.httpStatus === "number" ? direct.httpStatus : direct?.status;
  if (typeof candidate === "number" && Number.isInteger(candidate) && candidate >= 100 && candidate <= 599) {
    return candidate;
  }
  return undefined;
}

function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      }
    );
  });
}

export async function packageLibraryMediaZip(
  options: PackageLibraryMediaZipOptions
): Promise<PackageLibraryMediaZipResult> {
  const joined = joinBookmarkMediaRecords(
    options.bookmarks ?? [],
    options.allCapturedRecords ?? options.records,
    options.records
  );
  const maxBytes = Math.max(1, Math.trunc(options.maxBytes ?? LIBRARY_MEDIA_ZIP_MAX_BYTES));
  const concurrency = Math.max(1, Math.min(Math.trunc(options.concurrency ?? DEFAULT_CONCURRENCY), MAX_CONCURRENCY));
  const fetchMedia = options.fetchMedia ?? captureMediaBytes;
  const signal = options.signal;
  const generatedAt = options.generatedAt ?? new Date().toISOString();

  const needsRemoteFetch = joined.some((entry) =>
    entry.record.media.some((media) => !(media.bytes instanceof Uint8Array))
  );
  if (needsRemoteFetch) {
    if (options.localOnly) throw new LibraryMediaZipBlockedError("local-only");
    if (options.offline) throw new LibraryMediaZipBlockedError("offline");
    if (options.hasMediaHostAccess === false) {
      throw new LibraryMediaZipBlockedError("media-host-permission");
    }
  }

  interface MediaJob {
    recordIndex: number;
    mediaIndex: number;
    joined: JoinedLibraryMediaRecord;
    media: ExportMedia;
  }

  const jobs: MediaJob[] = [];
  joined.forEach((item, recordIndex) => {
    item.record.media.forEach((media, mediaIndex) => {
      jobs.push({ recordIndex, mediaIndex, joined: item, media });
    });
  });

  const hydratedByRecord: ExportMedia[][] = joined.map((item) => item.record.media.map((m) => ({ ...m })));
  const failures: LibraryMediaZipFailure[] = [];
  let totalBytes = 0;
  let skippedOverLimitCount = 0;
  let cancelled = false;
  let cursor = 0;

  const worker = async (): Promise<void> => {
    while (true) {
      if (signal?.aborted) {
        cancelled = true;
        return;
      }
      const index = cursor++;
      if (index >= jobs.length) return;
      const job = jobs[index]!;
      const existingBytes = job.media.bytes instanceof Uint8Array ? job.media.bytes : null;

      if (existingBytes) {
        if (totalBytes + existingBytes.byteLength > maxBytes) {
          skippedOverLimitCount += 1;
          const stripped: ExportMedia = { ...job.media };
          delete stripped.bytes;
          hydratedByRecord[job.recordIndex]![job.mediaIndex] = stripped;
          failures.push({
            tweetId: job.joined.record.tweetId,
            url: job.media.url,
            reason: "zip-byte-limit",
            folder: job.joined.folder,
            folderAccount: job.joined.folderAccount
          });
        } else {
          totalBytes += existingBytes.byteLength;
          hydratedByRecord[job.recordIndex]![job.mediaIndex] = { ...job.media, bytes: existingBytes };
        }
        continue;
      }

      const remainingBudget = maxBytes - totalBytes;
      if (remainingBudget <= 0) {
        skippedOverLimitCount += 1;
        failures.push({
          tweetId: job.joined.record.tweetId,
          url: job.media.url,
          reason: "zip-byte-limit",
          folder: job.joined.folder,
          folderAccount: job.joined.folderAccount
        });
        continue;
      }

      try {
        const captured = await raceWithAbort(
          fetchMedia(job.media.url, { maxBytes: remainingBudget }),
          signal
        );
        if (signal?.aborted) {
          cancelled = true;
          return;
        }
        if (totalBytes + captured.bytes.byteLength > maxBytes) {
          skippedOverLimitCount += 1;
          failures.push({
            tweetId: job.joined.record.tweetId,
            url: job.media.url,
            reason: "zip-byte-limit",
            folder: job.joined.folder,
            folderAccount: job.joined.folderAccount
          });
          continue;
        }
        totalBytes += captured.bytes.byteLength;
        hydratedByRecord[job.recordIndex]![job.mediaIndex] = {
          ...job.media,
          bytes: captured.bytes,
          type: captured.contentType,
          byteLength: captured.byteLength,
          sha256: captured.sha256,
          httpStatus: captured.httpStatus,
          capturedAt: captured.capturedAt
        };
      } catch (error) {
        if (signal?.aborted) {
          cancelled = true;
          return;
        }
        const httpStatus = parseHttpStatus(error);
        const reason =
          error instanceof RangeError
            ? "zip-byte-limit"
            : error instanceof Error
              ? error.message
              : String(error ?? "Media fetch failed");
        if (reason === "zip-byte-limit") {
          skippedOverLimitCount += 1;
        }
        failures.push({
          tweetId: job.joined.record.tweetId,
          url: job.media.url,
          reason,
          ...(httpStatus !== undefined ? { httpStatus } : {}),
          folder: job.joined.folder,
          folderAccount: job.joined.folderAccount
        });
      }
    }
  };

  const workers: Promise<void>[] = [];
  for (let i = 0; i < Math.min(concurrency, Math.max(1, jobs.length)); i += 1) {
    workers.push(worker());
  }
  await Promise.all(workers);

  const hydratedRecords: ExportRecord[] = joined.map((item, idx) => ({
    ...item.record,
    media: hydratedByRecord[idx]!
  }));
  const prepared = prepareExportPackage(hydratedRecords);

  const manifestItems: LibraryMediaZipManifestEntry[] = [];
  prepared.records.forEach((record, idx) => {
    const meta = joined[idx]!;
    for (const media of record.media) {
      if (!media.assetPath || !(media.bytes instanceof Uint8Array)) continue;
      manifestItems.push({
        tweetId: record.tweetId,
        handle: record.handle,
        folder: meta.folder,
        folderAccount: meta.folderAccount,
        tags: meta.tags,
        url: media.url,
        kind: media.kind,
        assetPath: media.assetPath,
        byteLength: media.bytes.byteLength
      });
    }
  });

  failures.sort((a, b) => (a.tweetId ?? "").localeCompare(b.tweetId ?? "") || a.url.localeCompare(b.url));

  const manifest: LibraryMediaZipManifest = {
    format: 1,
    generatedAt,
    maxBytes,
    packagedCount: prepared.assets.length,
    failedCount: failures.length,
    skippedOverLimitCount,
    totalBytes,
    cancelled,
    items: manifestItems,
    failures
  };

  const entries: ZipFileEntry[] = [
    ...prepared.assets.map((asset) => ({
      filename: asset.path,
      data: asset.data,
      date: asset.postDate ?? DETERMINISTIC_ZIP_DATE
    })),
    {
      filename: "manifest.json",
      data: new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`),
      date: DETERMINISTIC_ZIP_DATE
    }
  ];
  entries.sort((left, right) => (left.filename < right.filename ? -1 : left.filename > right.filename ? 1 : 0));

  const zip = buildStoreZip(entries);
  const stamp = generatedAt.slice(0, 10).replace(/[^0-9-]/g, "") || "archive";
  return {
    zip,
    filename: `aviary-library-media-${stamp}.zip`,
    packagedCount: prepared.assets.length,
    failedCount: failures.length,
    skippedOverLimitCount,
    totalBytes,
    cancelled,
    manifest
  };
}
