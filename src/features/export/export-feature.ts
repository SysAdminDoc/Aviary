import type { FeatureContext, FeatureModule } from "../registry.ts";
import { openStore } from "../../platform/storage.ts";
import { errorDetails } from "../../platform/errors.ts";
import { isStorageFenceError } from "../../platform/storage-fence.ts";
import { ft } from "../core/feature-i18n.ts";
import { removeFeatureToast, showFeatureToast } from "../core/feature-toast.ts";
import { storageCapReport } from "../../platform/durable-storage.ts";
import { recordStoredBytes } from "../library/cleanup-preview.ts";
import { sanitizeFolderHint, type AviarySettings } from "../../platform/settings.ts";
import { SemanticIndex } from "../integrations/semantic-search.ts";
import {
  buildExportPackageManifest,
  prepareExportPackage,
  sha256Hex,
  sha256HexAsync,
  type ExportPackageFile
} from "./assets.ts";
import { collectExportRecords } from "./collector.ts";
import { captureExportRecordMedia } from "../media/downloader.ts";
import { mediaState } from "../media/media-buttons.ts";
import { CheckpointStore } from "./jobs.ts";
import { subscribeVanishedPostUpdates } from "../library/vanished-post-feature.ts";
import {
  formatExport,
  formatStandaloneHtmlSnapshot,
  type StandaloneHtmlSnapshotResult
} from "./formatters.ts";
import { discoverQueryIds, type QueryRegistry } from "./query-discovery.ts";
import { reconstructExportOrder, reconstructThreads } from "./thread-reconstruction.ts";
import { buildExportViewer } from "./viewer.ts";
import { ALL_LOCALES, loadTranslations } from "../../platform/i18n-load.ts";
import { buildStaticArchive } from "./static-archive.ts";
import { serializeActivityStreamsOutbox } from "./activitystreams.ts";
import { buildZip, type ZipFileEntry } from "./zip-store.ts";
import type { ExportFormat, ExportRecord } from "./types.ts";
import {
  DEFAULT_EXPORT_AUDIENCE,
  filterShareRecords,
  isShareOrientedFormat,
  normalizeAudience,
  normalizeAudienceSelection,
  summarizeAudience,
  type ExportAudienceSelection,
  type ExportAudienceSummary
} from "./audience.ts";

let checkpointStore: CheckpointStore | undefined;
let queryRegistry: QueryRegistry | undefined;
let activeJobId: string | undefined;
let lastExportEnabled = false;
let lastAutoDiscoverQueryIds = false;
let lifecycleQueue: Promise<void> = Promise.resolve();
let sessionSequence = 0;
let manuallyPausedJobId: string | undefined;
let unsubscribeVanished: (() => void) | undefined;
let captureSavesFailing = false;
/** The session closed because the page looked like it was going. If it stays, that one goes on. */
let leftJobId: string | undefined;
/** Posts that passed by meanwhile. X takes a post off the page again once it scrolls away. */
let passedWhileLeaving: ExportRecord[] = [];

export const exportFeature: FeatureModule = {
  id: "export.core",
  title: "Export core",
  category: "export",

  async init(ctx) {
    // init() is followed by the first apply() pass. Keep the prior capture state explicitly off
    // so a setting that was already enabled at boot opens its session exactly once there.
    activeJobId = undefined;
    queryRegistry = undefined;
    lastExportEnabled = false;
    lastAutoDiscoverQueryIds = false;
    lifecycleQueue = Promise.resolve();
    manuallyPausedJobId = undefined;
    captureSavesFailing = false;
    leftJobId = undefined;
    passedWhileLeaving = [];
    const opened = new CheckpointStore(ctx.storage);
    checkpointStore = opened;
    let retention = { removedJobs: 0, removedRecords: 0 };
    await openStore(async () => {
      retention = await opened.load();
    }, (message, detail) => ctx.diagnostics.warn(message, detail));
    unsubscribeVanished?.();
    unsubscribeVanished = subscribeVanishedPostUpdates((tweetId, observedAt) => {
      checkpointStore?.syncUnavailable(tweetId, observedAt);
    });
    if (retention.removedJobs > 0 || retention.removedRecords > 0) {
      ctx.diagnostics.info("Checkpoint retention sweep", { ...retention });
    }
    if (ctx.settings.export.autoDiscoverQueryIds) {
      await discoverQueryIdsForContext(ctx);
    }
    // Mark the initial value as observed so the first apply does not rediscover it. A user
    // toggle back through false is the explicit retry boundary after a failed discovery.
    lastAutoDiscoverQueryIds = ctx.settings.export.autoDiscoverQueryIds;
  },

  async apply(ctx, root, addedNodes) {
    // Route changes, MutationObserver delivery, and settings saves can all request apply at the
    // same time. Serializing the lifecycle makes each transition observe the latest settings and
    // prevents two callers from opening duplicate jobs or finishing the same one concurrently.
    const next = lifecycleQueue.then(() => reconcileExportState(ctx, root, addedNodes));
    lifecycleQueue = next.catch(() => undefined);
    await next;
  },

  async leave(ctx) {
    lifecycleQueue = lifecycleQueue.then(async () => {
      leftJobId = activeJobId ?? leftJobId;
      await finishCaptureSession(ctx);
    });
    await lifecycleQueue;
  },

  async destroy(ctx) {
    // A queued append must settle before the final finish, otherwise a late mutation can reopen
    // the job after teardown has marked it done.
    await lifecycleQueue;
    await finishCaptureSession(ctx);
    unsubscribeVanished?.();
    unsubscribeVanished = undefined;
    checkpointStore = undefined;
    queryRegistry = undefined;
    activeJobId = undefined;
    lastExportEnabled = false;
    lastAutoDiscoverQueryIds = false;
    manuallyPausedJobId = undefined;
    lifecycleQueue = Promise.resolve();
    captureSavesFailing = false;
    leftJobId = undefined;
    passedWhileLeaving = [];
    removeFeatureToast("export.core");
    ctx.diagnostics.info("Export core destroyed");
  },

  getStatus() {
    if (!checkpointStore) {
      return { ok: true, message: "Export idle" };
    }
    const jobs = checkpointStore.list();
    return {
      ok: true,
      message: `${jobs.length} export jobs tracked`,
      details: { queries: queryRegistry?.queries ? Object.keys(queryRegistry.queries).length : 0 }
    };
  }
};

export function getCheckpointStore(): CheckpointStore | undefined {
  return checkpointStore;
}

export function searchUnavailableCapturedPosts(query: string): ExportRecord[] {
  return checkpointStore?.unavailableRecords(query) ?? [];
}

export function getDiscoveredQueries(): QueryRegistry | undefined {
  return queryRegistry;
}

export interface ExportArtifact {
  data: Uint8Array;
  filename: string;
}

export interface ExportRunResult {
  jobId: string;
  records: number;
  /** One entry per ZIP. `media.zipChunkSize` caps how many records each one carries. */
  artifacts: ExportArtifact[];
  filename: string;
  audience: ExportAudienceSummary;
}

export interface CapturedThreadExportResult {
  data: Uint8Array | null;
  filename: string;
  records: number;
  threads: number;
}

export interface ExportJobActionResult {
  ok: boolean;
  error?: string;
}

/** The job list, read again if it couldn't be read the last time. */
async function openJobs(ctx: FeatureContext): Promise<CheckpointStore> {
  const jobs = checkpointStore ??= new CheckpointStore(ctx.storage);
  await jobs.load();
  return jobs;
}

export async function runExportOfVisibleTweets(ctx: FeatureContext): Promise<ExportRunResult> {
  // Each step below loads the list itself, under `track`.
  const jobs = checkpointStore ??= new CheckpointStore(ctx.storage);
  const jobId = `job-${Date.now()}`;
  const formats = selectSupportedFormats(ctx.settings.export.formats);
  // The file is what was asked for. A browser with no room left can still make one, and that's
  // when someone needs it most, so the job list is allowed to fall behind.
  const track = async (step: () => Promise<unknown>): Promise<void> => {
    try {
      await step();
    } catch (error) {
      ctx.diagnostics.warn("Export job couldn't be saved", errorDetails(error));
      await jobs.fail(jobId, error);
    }
  };
  await track(() => jobs.start(jobId, ctx.route.surface, formats, ctx.settings.export.preserveRawPayloads));
  void ctx.auditLog.record("export.start", { jobId, formats, surface: ctx.route.surface });
  try {
    const initialRecords = collectExportRecords(document, ctx.route.surface, {
      mediaMetadata: mediaState(ctx).capturedMetadata
    });
    let records = initialRecords;
    await track(async () => {
      await jobs.append(jobId, initialRecords);
      const stored = jobs.records(jobId);
      if (stored.length > 0) records = stored;
    });
    records = jobs.fillText(records);
    let packageRecords = reconstructExportOrder(records);
    if (ctx.settings.export.captureMediaBytes) {
      await warnIfCaptureCrossesCap(ctx, records);
      packageRecords = await captureExportMedia(records, ctx.settings.export);
    }
    await track(() => jobs.updateProgress(jobId, { completed: packageRecords.length, total: packageRecords.length }));
    // Handing the user an empty ZIP is worse than telling them nothing was captured.
    const audience = summarizeAudience(packageRecords, {
      includeProtected: ctx.settings.export.includeProtected,
      includeUnknown: ctx.settings.export.includeUnknown
    });
    const artifacts =
      records.length === 0
        ? []
        : await buildExportZipChunks(
            packageRecords,
            formats,
            ctx.settings.media.lastSaveFolder,
            ctx.settings.media.zipChunkSize,
            {
              audience: {
                includeProtected: ctx.settings.export.includeProtected,
                includeUnknown: ctx.settings.export.includeUnknown
              },
              locale: ctx.settings.i18n.locale
            }
          );
    await track(() => jobs.finish(jobId));
    ctx.diagnostics.info("Export completed", { records: packageRecords.length, formats });
    void ctx.auditLog.record("export.complete", { jobId, records: packageRecords.length, formats });
    if (ctx.settings.integrations.semanticSearch.autoIndex) {
      void autoIndexExport(ctx, packageRecords);
    }
    return {
      jobId,
      records: packageRecords.length,
      artifacts,
      filename: artifacts[0]?.filename ?? zipFilename(ctx.settings.media.lastSaveFolder),
      audience
    };
  } catch (error) {
    await jobs.fail(jobId, error);
    ctx.diagnostics.error("Export failed", errorDetails(error));
    void ctx.auditLog.record("export.failed", { jobId, error: String((error as Error)?.message ?? error) });
    throw error;
  }
}

export interface StandaloneHtmlSnapshotRunResult {
  artifact: ExportArtifact | null;
  filename: string;
  records: number;
  includedRecords: number;
  excludedRecords: number;
  inlinedMedia: number;
  omittedMedia: number;
  inlinedBytes: number;
}

export async function exportStandaloneHtmlSnapshot(
  ctx: FeatureContext
): Promise<StandaloneHtmlSnapshotRunResult> {
  // The posts are on the page. Without the job list they only miss what was saved about them.
  const jobs = await openJobs(ctx).catch((error: unknown) => {
    ctx.diagnostics.warn("Saved posts couldn't be read for the snapshot", errorDetails(error));
    return null;
  });

  const initialRecords = collectExportRecords(document, ctx.route.surface, {
    mediaMetadata: mediaState(ctx).capturedMetadata
  });
  const filename = snapshotHtmlFilename(ctx.settings.media.lastSaveFolder);
  if (initialRecords.length === 0) {
    return {
      artifact: null,
      filename,
      records: 0,
      includedRecords: 0,
      excludedRecords: 0,
      inlinedMedia: 0,
      omittedMedia: 0,
      inlinedBytes: 0
    };
  }

  // Merge matching checkpointStore records (which carry GraphQL-verified "public" and
  // "protected" audience) with visible DOM records BEFORE audience stripping so public posts
  // export under default settings and protected posts never downgrade to "unknown".
  const visibleIds = new Set(
    initialRecords.map((record) => record.tweetId).filter((id): id is string => Boolean(id))
  );
  const matchedStored: ExportRecord[] = [];
  if (jobs && visibleIds.size > 0) {
    for (const job of jobs.list()) {
      for (const stored of jobs.records(job.jobId)) {
        if (stored.tweetId && visibleIds.has(stored.tweetId)) {
          matchedStored.push(stored);
        }
      }
    }
  }

  const selection = normalizeAudienceSelection({
    includeProtected: ctx.settings.export.includeProtected,
    includeUnknown: ctx.settings.export.includeUnknown
  });
  const reconstructed = reconstructExportOrder([...matchedStored, ...initialRecords]);
  const eligible = filterShareRecords(reconstructed, selection);
  const preExcludedRecords = Math.max(0, reconstructed.length - eligible.length);

  if (eligible.length === 0) {
    return {
      artifact: null,
      filename,
      records: reconstructed.length,
      includedRecords: 0,
      excludedRecords: preExcludedRecords,
      inlinedMedia: 0,
      omittedMedia: 0,
      inlinedBytes: 0
    };
  }

  // Strip excluded attributed media before any media fetch so protected/unknown quoted or card
  // media never triggers outbound requests.
  let packageRecords = eligible.map((record) => ({
    ...record,
    media: record.media.map((entry) => {
      if (!entry.attribution) return entry;
      const mediaAudience = normalizeAudience(entry.attribution.audience);
      if (
        (mediaAudience === "protected" && !selection.includeProtected) ||
        (mediaAudience === "unknown" && !selection.includeUnknown)
      ) {
        return {
          kind: entry.kind,
          url: "",
          attribution: entry.attribution
        };
      }
      return entry;
    })
  }));

  if (ctx.settings.export.captureMediaBytes) {
    // Only fetch media for eligible records/entries; snapshot exports do not persist bytes into
    // durable local storage, so no storage-cap warning is raised.
    packageRecords = await captureExportMedia(packageRecords, ctx.settings.export);
  }

  const built: StandaloneHtmlSnapshotResult = formatStandaloneHtmlSnapshot(packageRecords, {
    audience: selection,
    locale: ctx.settings.i18n.locale,
    preExcludedRecords
  });

  if (built.includedRecords === 0) {
    return {
      artifact: null,
      filename,
      records: reconstructed.length,
      includedRecords: 0,
      excludedRecords: built.excludedRecords,
      inlinedMedia: 0,
      omittedMedia: 0,
      inlinedBytes: 0
    };
  }

  void ctx.auditLog.record("export.complete", {
    format: "standalone-html",
    records: built.includedRecords,
    excluded: built.excludedRecords,
    inlinedMedia: built.inlinedMedia,
    inlinedBytes: built.inlinedBytes
  });

  return {
    artifact: {
      data: built.artifact.data,
      filename
    },
    filename,
    records: reconstructed.length,
    includedRecords: built.includedRecords,
    excludedRecords: built.excludedRecords,
    inlinedMedia: built.inlinedMedia,
    omittedMedia: built.omittedMedia,
    inlinedBytes: built.inlinedBytes
  };
}

function snapshotHtmlFilename(folderHint: string): string {
  const clean = sanitizeFolderHint(folderHint).replace(/[\\/]+/g, "-");
  const stamp = new Date().toISOString().slice(0, 10);
  return clean ? `${clean}-snapshot-${stamp}.html` : `aviary-snapshot-${stamp}.html`;
}

/** Builds a local-only reader from every captured post already in the checkpoint store. */
export async function rebuildCapturedThreads(ctx: FeatureContext): Promise<CapturedThreadExportResult> {
  const jobs = await openJobs(ctx);
  const byKey = new Map<string, ExportRecord>();
  for (const job of jobs.list()) {
    for (const record of jobs.records(job.jobId)) {
      if (!record.tweetId) continue;
      const key = `tweet:${record.tweetId}`;
      const previous = byKey.get(key);
      if (!previous || record.media.length > previous.media.length || record.text.length > previous.text.length) {
        const chosen = record;
        const audience =
          previous?.audience === "protected" || chosen.audience === "protected"
            ? "protected"
            : previous?.audience === "public" || chosen.audience === "public"
              ? "public"
              : chosen.audience;
        byKey.set(key, audience ? { ...chosen, audience } : chosen);
      } else if (record.audience === "protected" && previous.audience !== "protected") {
        byKey.set(key, { ...previous, audience: "protected" });
      }
    }
  }
  const records = reconstructExportOrder([...byKey.values()]);
  const threads = reconstructThreads(records);
  if (records.length === 0) {
    return { data: null, filename: "aviary-threads.zip", records: 0, threads: 0 };
  }
  return {
    data: await buildExportZip(records, ["json"], "aviary-threads", {
      locale: ctx.settings.i18n.locale
    }),
    filename: "aviary-threads.zip",
    records: records.length,
    threads: threads.length
  };
}

/**
 * Says so before the capture runs, and then runs it.
 *
 * The cap does not stop the capture and never removes anything: it exists so a person notices
 * their library is about to pass a number they chose, in time to change the capture settings or
 * clear something first. A cap that silently refused would leave the reader with an export that
 * quietly lost media, which is worse than a large library.
 */
async function warnIfCaptureCrossesCap(
  ctx: FeatureContext,
  records: readonly ExportRecord[]
): Promise<void> {
  const capBytes = ctx.settings.export.storageCapBytes;
  if (capBytes <= 0) return;
  // A backend that cannot weigh itself says so, and no cap warning is raised at all: guessing a
  // total from the keys Aviary happens to remember would put a number on screen that is not one.
  const breakdown = await ctx.storage.measureCollections?.().catch(() => null);
  if (!breakdown) return;
  const storedBytes = breakdown.totalBytes;
  const incomingBytes = records.reduce((total, record) => total + recordStoredBytes(record), 0);
  const report = storageCapReport({ capBytes, storedBytes, incomingBytes });
  if (report.state === "under" || report.state === "off") return;
  ctx.diagnostics.warn("Library storage cap reached", {
    state: report.state,
    capBytes: report.capBytes,
    storedBytes: report.storedBytes
  });
  showFeatureToast(
    report.state === "over"
      ? ft(ctx, "Your local library is already past the storage cap you set. Nothing was deleted.")
      : ft(ctx, "This capture takes your local library past the storage cap you set. Nothing was deleted."),
    { owner: "export.core", tone: "error", ctx }
  );
}

const MEDIA_CAPTURE_CONCURRENCY = 4;

async function hashPackageBytes(bytes: Uint8Array): Promise<string> {
  if (globalThis.crypto?.subtle) {
    try {
      return await sha256HexAsync(bytes);
    } catch {
      // Fall back to pure-JS SHA-256 in environments where Web Crypto digest is unavailable.
    }
  }
  return sha256Hex(bytes);
}

async function captureExportMedia(
  records: ExportRecord[],
  settings: AviarySettings["export"]
): Promise<ExportRecord[]> {
  // Capture is opt-in because it performs bounded, user-initiated media requests. Each failure
  // remains on the record as a remote-reference or missing item, so a partial run never claims
  // that an interrupted response is inside the package.
  //
  // The size settings apply from here, to this run only. Records already in the library are not
  // reopened: a capture setting decides what the next capture keeps, and rewriting stored bytes
  // to match a preference changed afterwards would destroy the original nobody asked to lose.
  const size = {
    imageScale: settings.captureImageScale,
    posterFrameOnly: settings.capturePosterFramesOnly
  };
  if (records.length === 0) return [];
  const results = new Array<ExportRecord>(records.length);
  let cursor = 0;
  const workerCount = Math.min(MEDIA_CAPTURE_CONCURRENCY, records.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < records.length) {
      const index = cursor;
      cursor += 1;
      const record = records[index];
      if (!record) break;
      results[index] = await captureExportRecordMedia(record, size);
    }
  });
  await Promise.all(workers);
  return results;
}

export async function pauseExportJob(jobId: string): Promise<ExportJobActionResult> {
  if (!checkpointStore) return { ok: false, error: "Aviary is still loading. Try again." };
  const ok = await checkpointStore.pause(jobId);
  if (ok && activeJobId === jobId) {
    activeJobId = undefined;
    manuallyPausedJobId = jobId;
  }
  return actionResult(ok);
}

export async function resumeExportJob(jobId: string): Promise<ExportJobActionResult> {
  if (!checkpointStore) return { ok: false, error: "Aviary is still loading. Try again." };
  const ok = await checkpointStore.resume(jobId);
  if (ok) {
    activeJobId = jobId;
    manuallyPausedJobId = undefined;
  }
  return actionResult(ok);
}

export async function cancelExportJob(jobId: string): Promise<ExportJobActionResult> {
  if (!checkpointStore) return { ok: false, error: "Aviary is still loading. Try again." };
  const ok = await checkpointStore.cancel(jobId);
  if (activeJobId === jobId) {
    activeJobId = undefined;
    lastExportEnabled = false;
  }
  if (manuallyPausedJobId === jobId) {
    manuallyPausedJobId = undefined;
  }
  return actionResult(ok);
}

export async function buildExportZip(
  records: ExportRecord[],
  formats: readonly ExportFormat[],
  folder: string,
  options: { audience?: Partial<ExportAudienceSelection>; locale?: string } = {}
): Promise<Uint8Array> {
  const entries: ZipFileEntry[] = [];
  const safeFolder = sanitizeFolder(folder);
  // One time for the whole package. The manifest and the static site declaring different moments
  // for the same export is the kind of small disagreement that makes an archive hard to trust.
  const generatedAt = new Date();
  const ordered = reconstructExportOrder(records);
  const audience = normalizeAudienceSelection(options.audience ?? DEFAULT_EXPORT_AUDIENCE);
  // When every requested format is share-oriented, filter before packaging assets and manifest so
  // excluded protected/unknown posts never leak media bytes or source URLs into the share ZIP.
  const shareOnly = formats.length > 0 && formats.every(isShareOrientedFormat);
  const prepared = prepareExportPackage(shareOnly ? filterShareRecords(ordered, audience) : ordered);
  const shareRecords = shareOnly ? prepared.records : filterShareRecords(prepared.records, audience);
  const packageFiles: ExportPackageFile[] = [];

  // Every page in the package is written in the reader's language, and the viewer carries its own
  // language picker. Without the catalog they still work, in English.
  await loadTranslations(ALL_LOCALES).catch(() => undefined);

  for (const format of formats) {
    const artifact = formatExport(format, isShareOrientedFormat(format) ? shareRecords : prepared.records, {
      generatedAt,
      ...(options.locale ? { locale: options.locale } : {})
    });
    const filename = packagePath(safeFolder, artifact.filename);
    entries.push({
      filename,
      data: artifact.data
    });
    packageFiles.push({
      path: filename,
      kind: "artifact",
      contentType: artifact.contentType,
      byteLength: artifact.data.byteLength,
      sha256: await hashPackageBytes(artifact.data)
    });
  }

  for (const asset of prepared.assets) {
    const filename = packagePath(safeFolder, asset.path);
    entries.push({ filename, data: asset.data, date: asset.postDate ?? generatedAt });
    packageFiles.push({
      path: filename,
      kind: "media",
      contentType: asset.contentType,
      byteLength: asset.data.byteLength,
      sha256: await hashPackageBytes(asset.data)
    });
  }

  const viewer = buildExportViewer(prepared.records, { audience });
  const viewerPath = packagePath(safeFolder, "viewer.html");
  entries.push({ filename: viewerPath, data: viewer });
  packageFiles.push({
    path: viewerPath,
    kind: "artifact",
    contentType: "text/html",
    byteLength: viewer.byteLength,
    sha256: await hashPackageBytes(viewer)
  });

  // The static site sits beside the viewer and shares the same `media/` folder, so the package
  // carries one set of bytes and two ways to read them: the viewer for searching a library, plain
  // pages and a feed for keeping it.
  for (const entry of buildStaticArchive(prepared.records, {
    audience,
    generatedAt,
    ...(options.locale ? { locale: options.locale } : {})
  })) {
    const filename = packagePath(safeFolder, entry.filename);
    entries.push({ filename, data: entry.data, date: entry.date ?? generatedAt });
    packageFiles.push({
      path: filename,
      kind: "artifact",
      contentType: staticArchiveContentType(entry.filename),
      byteLength: entry.data.byteLength,
      sha256: await hashPackageBytes(entry.data)
    });
  }

  // AS2 beside the rest of it. Nothing imports posts from it today; it is here because it is the
  // one social-post schema with tooling that already parses it, and it costs one mapping.
  const outbox = serializeActivityStreamsOutbox(prepared.records, { audience, generatedAt });
  const outboxPath = packagePath(safeFolder, "outbox.json");
  entries.push({ filename: outboxPath, data: outbox });
  packageFiles.push({
    path: outboxPath,
    kind: "artifact",
    contentType: "application/activity+json",
    byteLength: outbox.byteLength,
    sha256: await hashPackageBytes(outbox)
  });

  const manifestPath = packagePath(safeFolder, "manifest.json");
  const manifest = buildExportPackageManifest(
    prepared.records,
    packageFiles,
    safeFolder,
    generatedAt.toISOString()
  );
  entries.push({
    filename: manifestPath,
    data: new TextEncoder().encode(JSON.stringify(manifest, null, 2))
  });
  return buildZip(entries);
}

/**
 * Splits an export into one ZIP per `chunkSize` records. A single archive of a long profile
 * scrape can reach a size the browser's download path and the user's unzip tool both handle
 * badly, which is what `media.zipChunkSize` was added for -- it just never did anything.
 *
 * A run that fits in one chunk keeps the plain single-file name, so the common case is
 * unchanged; only a split run gets `-part1of3` suffixes.
 */
export async function buildExportZipChunks(
  records: ExportRecord[],
  formats: readonly ExportFormat[],
  folder: string,
  chunkSize: number,
  options: { audience?: Partial<ExportAudienceSelection>; locale?: string } = {}
): Promise<ExportArtifact[]> {
  const orderedRecords = reconstructExportOrder(records);
  if (orderedRecords.length === 0) {
    return [];
  }
  const size = Math.max(1, Math.trunc(chunkSize) || orderedRecords.length);
  const base = zipFilename(folder);
  if (orderedRecords.length <= size) {
    return [{ data: await buildExportZip(orderedRecords, formats, folder, options), filename: base }];
  }

  const total = Math.ceil(orderedRecords.length / size);
  const artifacts: ExportArtifact[] = [];
  for (let index = 0; index < total; index += 1) {
    const slice = orderedRecords.slice(index * size, (index + 1) * size);
    artifacts.push({
      data: await buildExportZip(slice, formats, folder, options),
      filename: base.replace(/\.zip$/, `-part${index + 1}of${total}.zip`)
    });
  }
  return artifacts;
}

export function selectSupportedFormats(input: readonly string[]): ExportFormat[] {
  const allowed: ExportFormat[] = ["json", "csv", "html", "markdown", "xlsx"];
  const result: ExportFormat[] = [];
  for (const candidate of input) {
    if ((allowed as readonly string[]).includes(candidate) && !result.includes(candidate as ExportFormat)) {
      result.push(candidate as ExportFormat);
    }
  }
  return result.length > 0 ? result : ["json"];
}

function sanitizeFolder(folder: string): string {
  // Re-applied here rather than trusting what storage holds: this value also arrives from an
  // imported settings file and from a library restore, and it becomes the ZIP entry prefix.
  return sanitizeFolderHint(folder, 80);
}

/**
 * The manifest describes each file by what it is.
 *
 * `buildStaticArchive` normally emits pages and a feed only, because it reuses the asset paths
 * `prepareExportPackage` already assigned. It still copies bytes of its own when an asset has none
 * of those, and labelling a JPEG `text/html` in the manifest would be a false statement about the
 * package rather than a cosmetic slip.
 */
function staticArchiveContentType(filename: string): string {
  if (filename.endsWith(".xml")) return "application/rss+xml";
  if (filename.endsWith(".html")) return "text/html";
  const extension = /\.([A-Za-z0-9]{1,5})$/.exec(filename)?.[1]?.toLowerCase() ?? "";
  return STATIC_ARCHIVE_MEDIA_TYPES[extension] ?? "application/octet-stream";
}

const STATIC_ARCHIVE_MEDIA_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  mp4: "video/mp4",
  m4a: "audio/mp4",
  mp3: "audio/mpeg",
  vtt: "text/vtt",
  srt: "application/x-subrip"
};

function packagePath(folder: string, path: string): string {
  return folder ? `${folder}/${path}` : path;
}

function zipFilename(folder: string): string {
  const safe = sanitizeFolder(folder);
  const base = safe.length > 0 ? safe.replace(/\//g, "_") : "aviary-export";
  return `${base}-${new Date().toISOString().replace(/[:.]/g, "-")}.zip`;
}

async function reconcileExportState(
  ctx: FeatureContext,
  root: ParentNode,
  addedNodes?: Element[]
): Promise<void> {
  if (!checkpointStore) {
    return;
  }

  const autoDiscover = ctx.settings.export.autoDiscoverQueryIds;
  if (autoDiscover && !lastAutoDiscoverQueryIds) {
    await discoverQueryIdsForContext(ctx);
  }
  lastAutoDiscoverQueryIds = autoDiscover;

  const enabled = ctx.settings.export.enabled;
  if (!enabled) {
    if (lastExportEnabled || activeJobId) {
      await finishCaptureSession(ctx);
    }
    lastExportEnabled = false;
    leftJobId = undefined;
    passedWhileLeaving = [];
    return;
  }

  if (ctx.leaving) {
    if (leftJobId) passedWhileLeaving.push(...collectExportRecords(root, ctx.route.surface));
    return;
  }

  // Capture-as-you-scroll stays open for the enabled session. A missing active id is also a
  // recoverable start failure, so the next apply may retry without duplicating a healthy job.
  if (!lastExportEnabled || !activeJobId) {
    if (manuallyPausedJobId && checkpointStore.list().some((job) => job.jobId === manuallyPausedJobId && job.status === "paused")) {
      lastExportEnabled = true;
      return;
    }
    try {
      await startCaptureSession(ctx);
    } catch (error) {
      noteCaptureSave(ctx, error);
    }
  }
  lastExportEnabled = true;

  if (!activeJobId) {
    return;
  }
  const records = [...passedWhileLeaving, ...collectExportRecords(root, ctx.route.surface)];
  if (records.length === 0) {
    return;
  }
  try {
    if (await checkpointStore.append(activeJobId, records) === 0) {
      // Tabs on the same part of X share a job. The other one closed, which finishes it, or its
      // reader cancelled it there. This tab goes on in a new one.
      activeJobId = undefined;
      await startCaptureSession(ctx);
      if (activeJobId) await checkpointStore.append(activeJobId, records);
    }
  } catch (error) {
    noteCaptureSave(ctx, error);
    return;
  }
  passedWhileLeaving = [];
  noteCaptureSave(ctx);
  if (addedNodes) {
    ctx.diagnostics.info("Export captured nodes", { count: records.length });
  }
}

/**
 * Says once that captured posts aren't being saved, and again only after a save has worked since.
 * Capture runs on every scroll, so a message per failure would never leave the screen.
 */
export function noteCaptureSave(ctx: FeatureContext, error?: unknown): void {
  if (isStorageFenceError(error)) {
    // Another tab was faster, or this page slept. The posts are kept and go in with the next save.
    ctx.diagnostics.info("Captured posts wait for the next save", errorDetails(error));
    return;
  }
  const failed = error !== undefined;
  if (failed && !captureSavesFailing) {
    ctx.diagnostics.warn("Captured posts couldn't be saved", errorDetails(error));
    showFeatureToast(
      ft(ctx, "Aviary couldn't save the posts it just captured. Your browser may be out of space. Aviary will keep trying."),
      { owner: "export.core", tone: "error", timeoutMs: 8000, ctx }
    );
  }
  captureSavesFailing = failed;
}

async function discoverQueryIdsForContext(ctx: FeatureContext): Promise<void> {
  try {
    queryRegistry = await discoverQueryIds(ctx.storage);
    ctx.diagnostics.info("Query IDs discovered", {
      count: Object.keys(queryRegistry.queries).length
    });
  } catch (error) {
    ctx.diagnostics.warn("Query ID discovery failed", errorDetails(error));
  }
}

async function startCaptureSession(ctx: FeatureContext): Promise<void> {
  if (!checkpointStore || activeJobId) {
    return;
  }
  if (leftJobId) {
    const jobId = leftJobId;
    const reopened = await checkpointStore.reopen(jobId);
    leftJobId = undefined;
    if (reopened) {
      activeJobId = jobId;
      return;
    }
  }
  const resumable = checkpointStore.listResumable()
    .filter((job) => job.surface === ctx.route.surface)
    .at(-1);
  if (resumable) {
    const resumed = await checkpointStore.resume(resumable.jobId);
    if (resumed) {
      activeJobId = resumable.jobId;
      ctx.diagnostics.info("Export capture session resumed", {
        jobId: resumable.jobId,
        records: resumable.recordCount
      });
      return;
    }
  }
  const jobId = `session-${Date.now()}-${++sessionSequence}`;
  try {
    await checkpointStore.start(
      jobId,
      ctx.route.surface,
      selectSupportedFormats(ctx.settings.export.formats),
      ctx.settings.export.preserveRawPayloads
    );
    activeJobId = jobId;
    ctx.diagnostics.info("Export capture session started", { jobId });
  } catch (error) {
    // Do not leave a phantom id behind when persistence rejects the start. A later apply retries.
    activeJobId = undefined;
    throw error;
  }
}

async function finishCaptureSession(ctx: FeatureContext): Promise<void> {
  const jobId = activeJobId;
  if (!jobId || !checkpointStore) {
    activeJobId = undefined;
    return;
  }
  try {
    await checkpointStore.finish(jobId);
    ctx.diagnostics.info("Export capture session finished", { jobId });
  } catch (error) {
    // The job stays open in storage and the next start picks it up. Teardown still has to finish.
    ctx.diagnostics.warn("Export capture session couldn't be closed", errorDetails(error));
  } finally {
    if (activeJobId === jobId) {
      activeJobId = undefined;
    }
  }
}

async function autoIndexExport(ctx: FeatureContext, records: readonly ExportRecord[]): Promise<void> {
  try {
    const index = new SemanticIndex(ctx.storage, ctx.integrationUsage);
    await index.load();
    const result = await index.embedAndIndex(ctx.settings.integrations.semanticSearch, records);
    ctx.diagnostics.info("Auto-embedding finished", result);
    void ctx.auditLog.record("export.complete", {
      kind: "auto-semantic-index",
      added: result.added,
      skipped: result.skipped,
      errors: result.errors,
      blocked: result.blocked
    });
  } catch (error) {
    ctx.diagnostics.warn("Auto-embedding failed", errorDetails(error));
  }
}

function actionResult(ok: boolean): ExportJobActionResult {
  return ok ? { ok: true } : { ok: false, error: "The export job is no longer active" };
}
