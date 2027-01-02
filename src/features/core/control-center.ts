import { supportedLocales } from "../../platform/i18n.ts";
import { errorDetails } from "../../platform/errors.ts";
import type { DurableStorageBreakdown } from "../../platform/durable-storage.ts";
import { AVIARY_VERSION } from "../../platform/build-version.ts";
import { redactDiagnosticEvent, type DiagnosticEvent } from "../../platform/diagnostics.ts";
import { detectXClient } from "../../platform/x-client.ts";
import type { ProfileStatus } from "../../platform/profile.ts";
import {
  normalizeSettings,
  SETTINGS_KEY,
  startingSettings,
  type AviarySettings
} from "../../platform/settings.ts";
import {
  type ControlCenterHandle,
  type ExportStatus,
  type HiddenPostsStatus,
  type MediaStatus,
  type IntegrationUsageStatus as ControlCenterUsageStatus,
  mountControlCenter
} from "../../ui/control-center.ts";
import { pageHookCounters } from "../privacy/page-hooks.ts";
import {
  adLabelLanguageSupported,
  adProtectionCounters,
  documentLanguage
} from "../privacy/ad-protection.ts";
import {
  clearAdObservations as clearSelectorAdObservations,
  getSelectorHealthSnapshot,
  selectorHealthHasBreak
} from "./selector-health.ts";
import { getSelectorFeatureIds } from "../../platform/selectors.ts";
import { applyPreset, describePresetDelta, getPreset, listPresets } from "./presets.ts";
import { describeBisectResult, FeatureBisect, type BisectVerdict } from "./feature-bisect.ts";
import { switchedOffFeatures } from "./feature-switch.ts";
import { observeStructure } from "./structural-observation.ts";
import {
  exportStandaloneHtmlSnapshot,
  getCheckpointStore,
  getDiscoveredQueries,
  searchUnavailableCapturedPosts,
  cancelExportJob,
  pauseExportJob,
  rebuildCapturedThreads,
  resumeExportJob,
  runExportOfVisibleTweets
} from "../export/export-feature.ts";
import {
  DEFAULT_RETENTION_POLICY,
  loadRetentionPolicy,
  normalizeRetentionPolicy,
  saveRetentionPolicy,
  type RetentionPolicy
} from "../export/jobs.ts";
import { renderForExternalTarget } from "../export/external-targets.ts";
import { summarizeAudience, type ExportAudienceSelection } from "../export/audience.ts";
import { captureHealth } from "../export/capture-health.ts";
import { filterExpiredRules } from "../filtering/filter-engine.ts";
import { regexLineProblems } from "../filtering/predicates.ts";
import { applyFilterRuleImportAtomic, changeRuleSetAtomic } from "../filtering/rule-import.ts";
import { compileRules, exportRuleSet, previewRuleSetImport, renewRuleLine } from "../filtering/rules.ts";
import { seenPostsReader } from "../filtering/seen-posts-feature.ts";
import { closeCatchUpDigest, openCatchUpDigest } from "../filtering/catch-up-ui.ts";
import { hiddenPostsReader } from "../filtering/hidden-posts-feature.ts";
import { buildWarcArchive } from "../export/warc.ts";
import { estimateWaczBytes } from "../export/wacz.ts";
import {
  buildWaczArchiveOffThread,
  buildSignedWaczArchiveOffThread,
  type WaczWorkerBuildOptions
} from "../export/wacz-worker-client.ts";
import { WaczSigningKeyStore } from "../export/wacz-signing.ts";
import { pingAria2Version, removeAria2Download, tellActiveAria2 } from "../integrations/aria2.ts";
import { crosspost, readComposerText, type CrosspostRequest } from "../integrations/crosspost.ts";
import { SemanticIndex } from "../integrations/semantic-search.ts";
import { isLocalOnly } from "../integrations/network-policy.ts";
import { defaultAiBudget, defaultEmbeddingBudget, hasRequiredKey } from "../integrations/usage.ts";
import { recentIntegrationErrors } from "./integration-errors.ts";
import {
  archiveDataFiles,
  importOfficialArchiveFromSource,
  type ArchiveVintage
} from "../library/archive-import.ts";
import { ArchiveRefusal } from "../library/archive-refusal.ts";
import { blobByteSource, listZipSource } from "../export/zip-reader.ts";
import {
  ArchiveImportJobStore,
  type ArchiveImportJobActionResult
} from "../library/archive-import-jobs.ts";
import { ARCHIVE_COLLECTION_LIMIT, ArchiveLibraryStore } from "../library/archive-library.ts";
import {
  classifyScrollmarkSource,
  importScrollmarkBundle,
  previewScrollmarkBundle
} from "../library/scrollmark-import.ts";
import { previewCleanup } from "../library/cleanup-preview.ts";
import { CleanupQueue } from "../library/cleanup-queue.ts";
import {
  checkDeletedPostsAgainNow,
  clearDeletedPostsRecord,
  getAccountCleanupStatus,
  pauseAccountCleanup,
  resumeAccountCleanup,
  startAccountCleanup,
  stopAccountCleanup
} from "../account-cleanup/account-cleanup-feature.ts";
import {
  cancelMediaBatch,
  countCapturedMedia,
  getMediaBatchStatus,
  pauseMediaBatch,
  resumeMediaBatch,
  resumePendingMediaJobs,
  retryFailedMediaJobs,
  previewCapturedMediaBatch,
  runCapturedMediaBatch,
  runMediaBatch,
  suspendMediaBatch
} from "../media/batch-downloader.ts";
import {
  LIBRARY_MEDIA_ZIP_MAX_BYTES,
  joinBookmarkMediaRecords,
  packageLibraryMediaZip
} from "../media/zip-batch.ts";
import { LocalSearchIndex } from "../library/local-search.ts";
import { buildMarkdownReport } from "../library/reports.ts";
import { captureSnapshotFromDom, getSnapshotStore } from "../library/snapshots-feature.ts";
import {
  clearUserNotes,
  getUserColors,
  getUserNotes,
  isUserColor,
  setUserColor,
  setUserNote
} from "../library/user-notes.ts";
import {
  bookmarkStatus,
  clearBookmarks,
  exportBookmarkArtifacts,
  exportBookmarkManagerArtifacts,
  getBookmarks,
  getBookmarkStore,
  removeBookmark,
  removeBookmarks,
  searchBookmarks,
  updateBookmark
} from "../library/bookmarks-feature.ts";
import {
  AUTOTAG_MAX_BOOKMARKS_PER_BATCH,
  isOnDeviceAutotagAvailable,
  normalizeTagAllowlist,
  runBookmarkAutotagBatch
} from "../library/bookmark-autotag.ts";
import {
  documentFromBookmark,
  documentFromExportRecord,
  documentFromNote,
  documentFromSemanticEntry,
  documentFromSnapshot,
  documentsFromArchiveLibrary,
  fuseOfflineHits,
  hasOfflineQueryFilters,
  OfflineQueryIndex,
  parseOfflineQuery,
  type OfflineQueryHit
} from "../library/query-model.ts";
import {
  mediaState
} from "../media/media-buttons.ts";
import {
  closeProfileMediaGallery,
  openProfileMediaGallery,
  parseProfileMediaRoute
} from "../media/profile-gallery.ts";
import { getLastDownload } from "../media/last-download.ts";
import { createDownloader, queryExtensionDownload } from "../media/downloader.ts";
import { DOWNLOAD_TERMINAL_TIMEOUT_MS, sharedDownloadWatcher } from "../media/download-watch.ts";
import { forgetObsidianExports, saveObsidianExport } from "../export/obsidian-record.ts";
import { buildMediaHistoryExportArtifacts, countDownloadQualities } from "../media/history.ts";
import type { FeatureContext, FeatureModule } from "../registry.ts";
import { openStore } from "../../platform/storage.ts";
import type { PerformanceMetricsSnapshot } from "../../platform/performance-diagnostics.ts";
import {
  buildSettingsExport,
  parseSettingsImport,
  type SettingsImportReport
} from "./settings-migration.ts";
import {
  createLibraryBackup,
  previewLibraryRestore,
  restoreLibraryBackup,
  type LibraryBackupCollection,
  type LibraryBackupPreview,
  type LibraryBackupRestoreResult
} from "./library-backup.ts";
import { backupStorage, countEveryProfile, dateAfterRestore } from "./backup-reminder.ts";
import {
  backupSummary,
  countStoredItems,
  readBackupStatus,
  recordBackup,
  type BackupSummary,
  type LibraryItemCounts
} from "./backup-status.ts";
import {
  UnderTheHoodStore,
  type UnderTheHoodParseResult,
  type UnderTheHoodStatus
} from "../library/under-the-hood.ts";

let controlCenter: ControlCenterHandle | undefined;
/** `undefined` until the first measurement returns; `null` when the backend cannot weigh itself. */
let libraryStorage: DurableStorageBreakdown | null | undefined;
/** `undefined` until the first count returns; `null` when the library couldn't be read. */
let backupState: BackupSummary | null | undefined;
let backupStateReadAt = 0;
let backupStateLoading = false;
/** Counting reads every saved post, so a page redrawn on each switch reuses the last answer. */
const BACKUP_STATE_FRESH_MS = 60_000;
const searchIndex = new LocalSearchIndex();
/** What the saved posts looked like when the search index was last built. */
let searchIndexRevision = "";
let cleanupQueue: CleanupQueue | undefined;
let semanticIndex: SemanticIndex | undefined;
let retentionPolicy: RetentionPolicy | undefined;
let archiveImportJobs: ArchiveImportJobStore | undefined;
let archiveLibrary: ArchiveLibraryStore | undefined;
let underTheHoodStore: UnderTheHoodStore | undefined;
// One search per page, so the panel can be closed and reopened mid-round without losing it.
const bisect = new FeatureBisect();

// Live state of document-start features, read through the context first. In the extension this
// file runs in the panel chunk, whose own copies of those modules never start.
const seenPosts = (ctx: FeatureContext) => ctx.seenPosts ?? seenPostsReader(ctx);
const hiddenPosts = (ctx: FeatureContext) => ctx.hiddenPosts ?? hiddenPostsReader(ctx);
const expiredRules = (ctx: FeatureContext) => (ctx.getExpiredFilterRules ?? filterExpiredRules)();

export const controlCenterFeature: FeatureModule = {
  id: "core.controlCenter",
  title: "Control Center",
  category: "core",

  async init(ctx) {
    // The panel is where someone would come to find out what's wrong, so a store that can't be
    // read must never keep it from opening.
    const open = (store: { load(): Promise<unknown> }): Promise<void> =>
      openStore(() => store.load(), (message, detail) => ctx.diagnostics.warn(message, detail));
    const waczSigning = new WaczSigningKeyStore(ctx.storage);
    await open(waczSigning);
    if (!cleanupQueue) {
      cleanupQueue = new CleanupQueue(ctx.storage);
      await open(cleanupQueue);
    }
    if (!semanticIndex) {
      semanticIndex = new SemanticIndex(ctx.storage, ctx.integrationUsage);
      await open(semanticIndex);
    }
    retentionPolicy = await loadRetentionPolicy(ctx.storage);
    if (!archiveImportJobs) {
      archiveImportJobs = new ArchiveImportJobStore(ctx.storage);
      await open(archiveImportJobs);
    }
    if (!archiveLibrary) {
      archiveLibrary = new ArchiveLibraryStore(ctx.storage);
      await open(archiveLibrary);
    }
    if (!underTheHoodStore) {
      underTheHoodStore = new UnderTheHoodStore(ctx.storage);
      await open(underTheHoodStore);
    }
    const refreshLibraryStorage = (): void => {
      void Promise.resolve(ctx.storage.measureCollections?.())
        .then((measured) => {
          libraryStorage = measured ?? null;
          controlCenter?.refresh?.();
        })
        .catch(() => {
          libraryStorage = null;
          controlCenter?.refresh?.();
        });
    };
    refreshLibraryStorage();
    const refreshBackupState = (now = false): void => {
      if (backupStateLoading || (!now && Date.now() - backupStateReadAt < BACKUP_STATE_FRESH_MS)) return;
      backupStateLoading = true;
      void (async () => {
        const before = JSON.stringify(backupState);
        try {
          const status = await readBackupStatus(backupStorage(ctx));
          const { items, newer } = await countEveryProfile(ctx, status.last?.at);
          backupState = backupSummary(status, items, newer);
        } catch {
          backupState = null;
        }
        backupStateReadAt = Date.now();
        backupStateLoading = false;
        if (JSON.stringify(backupState) !== before) controlCenter?.refresh?.();
      })();
    };
    if (!ctx.loadControlCenter) {
      ctx.loadControlCenter = openInstalledPanel;
    }
    controlCenter = mountControlCenter({
      settings: ctx.settings,
      diagnostics: () => ctx.diagnostics.snapshot(),
      getPerformanceMetrics: () => ctx.registry?.performanceMetrics() ?? emptyPerformanceMetrics(),
      resetPerformanceMetrics: () => ctx.registry?.resetPerformanceMetrics(),
      // Measured once when the panel mounts and again after a save, because a row builder cannot
      // await. `undefined` until the first measurement returns, which the row renders as such.
      getLibraryStorage: () => libraryStorage,
      getStorageStatus: () => ctx.storage.getStatus?.() ?? {
        backend: "legacy",
        schemaVersion: 0,
        migratedKeys: 0,
        usageBytes: null,
        quotaBytes: null,
        persistence: "unknown",
        pendingWrites: 0,
        lastError: null
      },
      async onChange() {
        await ctx.saveSettings();
        refreshLibraryStorage();
        // Keep the panel's committed state aligned with live features before reporting the save
        // complete. Async feature applies otherwise leave a short window where a just-enabled
        // diagnostic still renders as disabled.
        await ctx.requestApply();
      },
      onError(message, error) {
        ctx.diagnostics.error(message, errorDetails(error));
      },
      onTranslated() {
        ctx.requestApply();
      },
      getProfileStatus(): ProfileStatus {
        return ctx.profile?.status() ?? {
          activeId: "offline-default",
          activeLabel: "Offline library",
          profiles: [],
          legacyDataAvailable: false
        };
      },
      async createProfile(label) {
        const profile = await ctx.profile?.create(label);
        if (!profile) return { ok: false, error: "Profiles are still loading. Try again." };
        await ctx.profile?.switchTo(profile.id);
        reloadPage();
        return { ok: true };
      },
      async switchProfile(profileId) {
        const switched = await ctx.profile?.switchTo(profileId);
        if (!switched) return { ok: false, error: "Profile was not found" };
        reloadPage();
        return { ok: true };
      },
      async adoptLegacyProfileData() {
        if (!ctx.profile) {
          return { moved: 0, skipped: 0, completedAfterRetry: 0, conflicted: 0, failed: 0 };
        }
        const result = await ctx.profile.adoptLegacyIntoActive();
        if (result.moved > 0 || result.completedAfterRetry > 0) {
          ctx.diagnostics.info("Legacy data assigned to profile", { ...result });
          reloadPage();
        }
        return result;
      },
      getMediaStatus(): MediaStatus {
        const media = mediaState(ctx);
        const queue = media.queue();
        const history = media.history();
        const historySnapshot = history?.snapshot();
        const snapshot = queue?.snapshot();
        const batch = getMediaBatchStatus();
        const qualityReceipts = countDownloadQualities(historySnapshot?.entries ?? []);
        return {
          historySize: history?.size() ?? 0,
          historyMatches: historySnapshot?.matches ?? { identity: 0, exact: 0, perceptual: 0 },
          lastHistoryMatch: historySnapshot?.lastMatch?.kind ?? null,
          qualityReceipts,
          completed: snapshot?.completed ?? 0,
          failed: snapshot?.failed ?? 0,
          opened: snapshot?.opened ?? 0,
          duplicate: snapshot?.duplicate ?? 0,
          running: snapshot?.running ?? 0,
          queued: snapshot?.queued ?? 0,
          paused: snapshot?.paused ?? 0,
          cancelled: snapshot?.cancelled ?? 0,
          ...(batch ? { batch } : {})
        };
      },
      async clearMediaHistory() {
        const media = mediaState(ctx);
        await media.history()?.clear();
        media.refreshMarkers();
      },
      async exportMediaHistory(options) {
        const history = mediaState(ctx).history();
        if (!history) throw new Error("Media history is not loaded");
        const artifacts = buildMediaHistoryExportArtifacts(history.snapshot(), options);
        for (const artifact of artifacts) {
          downloadBlob(artifact.data, artifact.filename, artifact.contentType);
        }
        const records = artifacts.length > 0
          ? JSON.parse(new TextDecoder().decode(artifacts[0]!.data)).count
          : 0;
        void ctx.auditLog.record("media.history.export", {
          records,
          files: artifacts.length,
          from: options.from,
          to: options.to
        });
        return {
          records,
          files: artifacts.length,
          filenames: artifacts.map((artifact) => artifact.filename)
        };
      },
      getExportStatus(): ExportStatus {
        const store = getCheckpointStore();
        const queries = getDiscoveredQueries();
        return {
          jobCount: store?.list().length ?? 0,
          knownQueries: queries ? Object.keys(queries.queries).length : 0,
          audience: summarizeAudience(collectAllRecords(store), exportAudienceSelection(ctx)),
          captures: captureHealth(collectAllRecords(store)),
          jobs: (store?.list() ?? []).map((job) => ({
            jobId: job.jobId,
            status: job.status,
            recordCount: job.recordCount,
            surface: job.surface,
            startedAt: job.startedAt,
            ...(job.error ? { error: job.error } : {})
          }))
        };
      },
      pauseExportJob,
      resumeExportJob,
      cancelExportJob,
      async runExport() {
        const result = await runExportOfVisibleTweets(ctx);
        for (const artifact of result.artifacts) {
          downloadBlob(artifact.data, artifact.filename);
        }
        return {
          records: result.records,
          filename: result.filename,
          files: result.artifacts.length,
          audience: result.audience
        };
      },
      async exportStandaloneHtml() {
        const result = await exportStandaloneHtmlSnapshot(ctx);
        if (result.artifact) {
          downloadBlob(result.artifact.data, result.artifact.filename, "text/html;charset=utf-8");
        }
        return {
          records: result.records,
          includedRecords: result.includedRecords,
          excludedRecords: result.excludedRecords,
          inlinedMedia: result.inlinedMedia,
          omittedMedia: result.omittedMedia,
          filename: result.filename
        };
      },
      async rebuildThreads() {
        const result = await rebuildCapturedThreads(ctx);
        if (result.data) downloadBlob(result.data, result.filename, "application/zip");
        return {
          records: result.records,
          threads: result.threads,
          filename: result.filename
        };
      },
      async exportBookmarks() {
        const artifacts = exportBookmarkArtifacts();
        for (const artifact of artifacts) {
          downloadBlob(artifact.data, artifact.filename, artifact.contentType);
        }
        const records = getBookmarks().length;
        void ctx.auditLog.record("export.complete", {
          format: "bookmarks",
          records,
          files: artifacts.length
        });
        return {
          records,
          files: artifacts.length,
          filenames: artifacts.map((artifact) => artifact.filename)
        };
      },
      async exportBookmarksForManagers() {
        const artifacts = exportBookmarkManagerArtifacts();
        for (const artifact of artifacts) {
          downloadBlob(artifact.data, artifact.filename, artifact.contentType);
        }
        const records = getBookmarks().length;
        void ctx.auditLog.record("export.complete", {
          format: "bookmark-managers",
          records,
          files: artifacts.length
        });
        return {
          records,
          files: artifacts.length,
          filenames: artifacts.map((artifact) => artifact.filename)
        };
      },
      getUnderTheHoodStatus(): UnderTheHoodStatus {
        return underTheHoodStore?.status() ?? {
          reportCount: 0,
          latest: null,
          previous: null,
          comparison: null
        };
      },
      async importUnderTheHood(payload: string): Promise<UnderTheHoodParseResult> {
        if (!underTheHoodStore) {
          return {
            report: null,
            warnings: [],
            errors: ["Aviary is still loading. Try again."]
          };
        }
        const result = await underTheHoodStore.importPayload(payload);
        if (result.report) {
          void ctx.auditLog.record("library.under-the-hood.import", {
            period: result.report.period.startDate.slice(0, 7),
            warnings: result.warnings.length,
            errors: result.errors.length
          });
        }
        return result;
      },
      async exportUnderTheHood() {
        if (!underTheHoodStore) throw new Error("Aviary is still loading. Try again.");
        const artifact = underTheHoodStore.exportArtifact();
        downloadBlob(artifact.data, artifact.filename, artifact.contentType);
        void ctx.auditLog.record("library.under-the-hood.export", {
          reports: artifact.reports,
          bytes: artifact.bytes
        });
        return {
          filename: artifact.filename,
          reports: artifact.reports,
          bytes: artifact.bytes
        };
      },
      async copyDiagnostics() {
        const payload = buildDiagnosticsPayload({
          ...ctx,
          performance: ctx.registry?.performanceMetrics() ?? null
        });
        await writeClipboard(payload);
        void ctx.auditLog.record("diagnostics.copy");
      },
      async copySelectorBreakReport() {
        const health = ctx.getSelectorHealth?.() ?? getSelectorHealthSnapshot();
        if (!selectorHealthHasBreak(health)) {
          throw new Error("No selector break is active");
        }
        await writeClipboard(buildSelectorBreakReport(ctx, health));
        void ctx.auditLog.record("diagnostics.selectorBreak.copy");
      },
      canCheckForUpdates: Boolean(globalThis.chrome?.runtime?.id),
      switchedOffFeatures: ctx.getSwitchedOffFeatures ?? switchedOffFeatures,
      async copyStructuralObservation() {
        const observation = observeStructure(document, window, {
          now: new Date(),
          build: AVIARY_VERSION,
          pathname: ctx.route.path
        });
        await writeClipboard(`${JSON.stringify(observation, null, 2)}\n`);
        void ctx.auditLog.record("diagnostics.structure.copy");
      },
      async resetSettings() {
        // Replace in place: every feature holds a reference to this same object, and swapping it
        // out would leave them reading the old one. Data stores are untouched -- resetting a
        // preference must never be a way to lose saved posts or notes.
        const live = ctx.settings as unknown as Record<string, unknown>;
        for (const key of Object.keys(live)) {
          delete live[key];
        }
        Object.assign(ctx.settings, startingSettings());
        await ctx.saveSettings();
        ctx.requestApply();
        void ctx.auditLog.record("settings.reset");
      },
      async exportSettings() {
        const envelope = buildSettingsExport(ctx.settings);
        const text = JSON.stringify(envelope, null, 2);
        const bytes = new TextEncoder().encode(text);
        downloadBlob(bytes, settingsFilename(), "application/json");
        void ctx.auditLog.record("settings.export");
      },
      async importSettings(payload: string): Promise<SettingsImportReport> {
        const report = parseSettingsImport(payload, ctx.settings);
        if (report.applied) {
          Object.assign(ctx.settings, report.settings);
          await ctx.saveSettings();
          ctx.requestApply();
          void ctx.auditLog.record("settings.import", {
            warnings: report.warnings.length,
            errors: report.errors.length
          });
        }
        return report;
      },
      getBackupStatus() {
        refreshBackupState();
        return backupState;
      },
      async exportLibraryBackup(exportOptions: { includeCredentials?: boolean } = {}) {
        const profile = ctx.profile?.status();
        const includeCredentials = exportOptions.includeCredentials === true;
        const result = await createLibraryBackup(
          ctx.profile ? ctx.profile.baseStorage : ctx.storage,
          {
            includeCredentials,
            includeRawResponses: ctx.settings.export.backupRawResponses,
            profile: profile
              ? { id: profile.activeId, label: profile.activeLabel }
              : null,
            ...(profile
              ? {
                profiles: profile.profiles.map((entry) => ({ id: entry.id, label: entry.label })),
                activeProfileId: profile.activeId
              }
              : {})
          }
        );
        downloadBlob(result.artifact.data, result.artifact.filename, result.artifact.contentType);
        void ctx.auditLog.record("library.backup.export", {
          collections: result.artifact.collections,
          bytes: result.artifact.bytes,
          credentialsRedacted: !includeCredentials
        });
        try {
          await recordBackup(backupStorage(ctx), itemsInBackup(result.envelope.collections), result.envelope.createdAt);
        } catch (error) {
          // The file is already on disk, so a date that couldn't be saved is not a failed backup.
          ctx.diagnostics.warn("Could not save the date of the last backup", errorDetails(error));
        }
        refreshBackupState(true);
        return {
          filename: result.artifact.filename,
          collections: result.artifact.collections,
          bytes: result.artifact.bytes
        };
      },
      async previewLibraryRestore(payload: string): Promise<LibraryBackupPreview> {
        return previewLibraryRestore(
          ctx.profile ? ctx.profile.baseStorage : ctx.storage,
          payload,
          ctx.profile ? { profileId: ctx.profile.activeId } : {}
        );
      },
      async restoreLibraryBackup(
        payload: string,
        restoreOptions: { dryRun: boolean; signal: AbortSignal; replaceSigningIdentity?: boolean }
      ): Promise<LibraryBackupRestoreResult> {
        const result = await restoreLibraryBackup(
          ctx.profile ? ctx.profile.baseStorage : ctx.storage,
          payload,
          {
            dryRun: restoreOptions.dryRun,
            signal: restoreOptions.signal,
            ...(restoreOptions.replaceSigningIdentity === undefined
              ? {}
              : { replaceSigningIdentity: restoreOptions.replaceSigningIdentity }),
            ...(ctx.profile ? { profileId: ctx.profile.activeId } : {})
          }
        );
        if (result.applied) {
          if (result.restoredKeys.includes(SETTINGS_KEY)) {
            const restoredSettings = await ctx.storage.get(SETTINGS_KEY, ctx.settings);
            replaceSettings(ctx.settings, normalizeSettings(restoredSettings));
            await ctx.saveSettings();
            ctx.requestApply();
          }
          void ctx.auditLog.record("library.backup.restore", {
            collections: result.restoredKeys.length,
            dryRun: false,
            rolledBack: result.rolledBack
          });
          try {
            // What's saved here now is what that file holds, so it isn't new since the last backup.
            const status = await readBackupStatus(backupStorage(ctx));
            await recordBackup(
              backupStorage(ctx),
              (await countEveryProfile(ctx)).items,
              dateAfterRestore(status.last?.at, result.preview.createdAt)
            );
          } catch (error) {
            ctx.diagnostics.warn("Could not save the date of the last backup", errorDetails(error));
          }
          // Stores hold in-memory snapshots, so a reload is the only way to make every feature
          // observe the restored transaction rather than a mixture of old and new state.
          reloadPage();
        }
        return result;
      },
      getAuditSize() {
        return ctx.auditLog.size();
      },
      getPageHooks() {
        const bridge = ctx.pageBridge;
        const hooks = ctx.getPageHookCounters?.() ?? pageHookCounters();
        const ads = ctx.getAdProtectionCounters?.() ?? adProtectionCounters();
        return {
          reachable: bridge ? bridge.status() !== "unavailable" : false,
          reason: bridge?.reason() ?? "",
          blockedBeacons: hooks.blockedBeacons,
          blockedAdRequests: hooks.blockedAdRequests,
          hiddenPlacements: ads.hiddenPlacements,
          suppressedVideoAds: ads.suppressedVideoAds,
          rewrittenPlaylists: hooks.rewrittenPlaylists
        };
      },
      getSelectorHealth() {
        return ctx.getSelectorHealth?.() ?? getSelectorHealthSnapshot();
      },
      getBisectStatus() {
        return bisect.status();
      },
      async startBisect() {
        return bisect.start(ctx);
      },
      async answerBisect(verdict: BisectVerdict) {
        return bisect.answer(ctx, verdict);
      },
      async cancelBisect() {
        return bisect.cancel(ctx);
      },
      describeBisect() {
        return describeBisectResult(bisect.status());
      },
      featureTitle(featureId: string) {
        return ctx.registry?.title(featureId) ?? featureId;
      },
      async clearAdObservations() {
        if (ctx.clearSelectorAdObservations) {
          await ctx.clearSelectorAdObservations();
          return;
        }
        await clearSelectorAdObservations(ctx.storage);
      },
      async exportFilterRules() {
        const text = exportRuleSet(ctx.settings.filter.rules);
        const filename = filterRulesFilename();
        downloadBlob(new TextEncoder().encode(text), filename, "text/plain;charset=utf-8");
        void ctx.auditLog.record("settings.export", {
          kind: "filter-rules",
          rules: ctx.settings.filter.rules.filter((line) => !line.trim().startsWith("#")).length
        });
        return { filename, rules: ctx.settings.filter.rules.length };
      },
      previewFilterRuleImport(payload, currentRules, currentSets) {
        return previewRuleSetImport(payload, currentRules, Date.now(), currentSets ?? ctx.settings.filter.ruleSets);
      },
      async applyFilterRuleImport(payload, mode) {
        const plan = await applyFilterRuleImportAtomic(ctx, payload, mode);
        if (plan.errors.length > 0) return plan;
        ctx.requestApply();
        void ctx.auditLog.record("settings.import", {
          kind: "filter-rules",
          mode,
          rules: plan.total
        });
        return plan;
      },
      async changeFilterRuleSet(id, change) {
        const outcome = await changeRuleSetAtomic(ctx, id, change);
        // A set another tab removed has left this tab's settings too, so the page filters again
        // either way.
        ctx.requestApply();
        return outcome;
      },
      checkFilterLines(kind, lines) {
        return kind === "regex" ? regexLineProblems(lines) : compileRules(lines).errors;
      },
      getExpiredFilterRules() {
        return expiredRules(ctx).map((rule) => ({
          title: rule.title,
          source: rule.source,
          expiredAt: rule.expiresAt ?? 0
        }));
      },
      async renewFilterRules() {
        const expired = new Set(expiredRules(ctx).map((rule) => rule.source));
        if (expired.size === 0) {
          return 0;
        }
        const now = Date.now();
        const renew = (lines: string[]): string[] =>
          lines.map((line) => (expired.has(line.trim()) ? renewRuleLine(line.trim(), now) : line));
        ctx.settings.filter.rules = renew(ctx.settings.filter.rules);
        // An expired rule can sit in an imported set too, and renewing it keeps it in that set.
        ctx.settings.filter.ruleSets = ctx.settings.filter.ruleSets.map((set) => ({ ...set, lines: renew(set.lines) }));
        await ctx.saveSettings();
        ctx.requestApply();
        return expired.size;
      },
      getAdLabelLanguage() {
        const language = documentLanguage();
        return { language, supported: adLabelLanguageSupported(language) };
      },
      getUserColors() {
        return getUserColors();
      },
      async setUserColor(handle: string, color: string) {
        // An unknown colour clears rather than storing a value no stylesheet can render.
        await setUserColor(handle, isUserColor(color) ? color : "");
        // Badges already on the page repaint only on a full pass, as after a note change.
        ctx.requestApply();
      },
      async clearSeenPosts() {
        await seenPosts(ctx).forget();
        ctx.requestApply();
      },
      getCatchUpStatus() {
        return seenPosts(ctx).catchUpStatus();
      },
      openCatchUp() {
        controlCenter?.close();
        return openCatchUpDigest(ctx, seenPosts(ctx).catchUpRecords());
      },
      getSavedDiagnostics() {
        const saved = ctx.diagnosticsStore?.snapshot() ?? [];
        return {
          total: saved.length,
          errors: saved.filter((entry) => entry.level === "error").length,
          newestAt: saved.length > 0 ? (saved[saved.length - 1]?.at ?? null) : null
        };
      },
      async clearSavedDiagnostics() {
        await ctx.diagnosticsStore?.clear();
        void ctx.auditLog.record("diagnostics.clear");
      },
      async clearAuditLog() {
        await ctx.auditLog.clear();
      },
      getRetentionPolicy() {
        return retentionPolicy ?? DEFAULT_RETENTION_POLICY;
      },
      async saveRetentionPolicy(next) {
        const normalized = await saveRetentionPolicy(ctx.storage, normalizeRetentionPolicy(next));
        retentionPolicy = normalized;
        const sweep = await getCheckpointStore()?.sweep(normalized);
        if (sweep && (sweep.removedJobs > 0 || sweep.removedRecords > 0)) {
          void ctx.auditLog.record("export.complete", {
            kind: "checkpoint-retention",
            removedJobs: sweep.removedJobs,
            removedRecords: sweep.removedRecords
          });
        }
        ctx.requestApply();
      },
      getHiddenPostsStatus(): HiddenPostsStatus {
        const hiddenStore = hiddenPosts(ctx).store();
        const entries = hiddenStore?.list() ?? [];
        return {
          total: entries.length,
          updatedAt: hiddenStore?.updatedAt() ?? null,
          recent: entries.slice(0, 8).map((entry) => ({
            key: entry.key,
            handle: entry.handle,
            text: entry.text,
            hiddenAt: entry.hiddenAt
          }))
        };
      },
      async undoLastHide() {
        const entry = await hiddenPosts(ctx).undoLast();
        return { restored: entry !== null, handle: entry?.handle ?? null };
      },
      async unhidePost(key: string) {
        const entry = await hiddenPosts(ctx).store()?.unhide(key);
        if (entry) {
          ctx.requestApply();
          void ctx.auditLog.record("post.unhide", { key });
        }
        return entry !== null && entry !== undefined;
      },
      async clearHiddenPosts() {
        return await hiddenPosts(ctx).clear();
      },
      getUserNotes() {
        return getUserNotes();
      },
      async setUserNote(handle, note) {
        await setUserNote(handle, note);
        ctx.requestApply();
      },
      async clearUserNotes() {
        await clearUserNotes();
        ctx.requestApply();
      },
      // Through the context, because the extension loads this panel as a separate bundle and its
      // own copy of the muted-accounts module would never have seen a capture.
      getMutedAccountLists() {
        return ctx.getMutedAccountLists?.() ?? [];
      },
      async exportMutedAccounts(handle: string) {
        const file = await ctx.exportMutedAccounts?.(handle);
        if (!file) return null;
        downloadBlob(file.data, file.filename, "text/csv;charset=utf-8");
        void ctx.auditLog.record("export.complete", {
          format: "muted-accounts",
          records: file.records,
          files: 1
        });
        return { records: file.records, filename: file.filename };
      },
      async clearMutedAccounts(handle: string) {
        await ctx.clearMutedAccounts?.(handle);
      },
      getBookmarkStatus() {
        return bookmarkStatus();
      },
      searchBookmarks(query) {
        return searchBookmarks(query);
      },
      searchUnavailableCapturedPosts(query) {
        return searchUnavailableCapturedPosts(query);
      },
      offlineSearch(query) {
        return searchOfflineLibrary(query);
      },
      getCapturedMediaCount(query, filterKind = "all") {
        return countCapturedMedia(
          matchingCapturedRecords(query),
          ctx.settings.media.preferOriginalImages,
          filterKind
        );
      },
      previewCapturedMediaBatch(query, filterKind = "all") {
        // Reads stored records and nothing else: no request, no queue write, no history write.
        return previewCapturedMediaBatch(ctx, matchingCapturedRecords(query), { filterKind });
      },
      async runCapturedMediaBatch(query, filterKind = "all", selectedIds) {
        const records = matchingCapturedRecords(query);
        const result = await runCapturedMediaBatch(ctx, records, {
          filterKind,
          ...(selectedIds ? { selectedIds } : {})
        });
        void ctx.auditLog.record("media.batch", {
          batch: true,
          source: "captured-library",
          query: query.slice(0, 512),
          total: result.total,
          downloaded: result.downloaded,
          started: result.started,
          opened: result.opened,
          duplicate: result.duplicate,
          failed: result.failed,
          cancelled: result.cancelled
        });
        return {
          total: result.total,
          downloaded: result.downloaded,
          started: result.started,
          opened: result.opened,
          duplicate: result.duplicate,
          failed: result.failed,
          cancelled: result.cancelled
        };
      },
      async packageLibraryMediaZip(query, signal) {
        const inputs = matchingLibraryMediaInputs(query);
        const result = await packageLibraryMediaZip({
          records: inputs.records,
          bookmarks: inputs.bookmarks,
          allCapturedRecords: inputs.allCapturedRecords,
          localOnly: ctx.settings.privacy.localOnly,
          offline: globalThis.navigator?.onLine === false,
          maxBytes: LIBRARY_MEDIA_ZIP_MAX_BYTES,
          ...(signal ? { signal } : {})
        });
        if (!result.cancelled && (result.packagedCount > 0 || result.failedCount > 0)) {
          downloadBlob(result.zip, result.filename, "application/zip");
        }
        void ctx.auditLog.record("export.complete", {
          format: "library-media-zip",
          query: query.slice(0, 512),
          packaged: result.packagedCount,
          failed: result.failedCount,
          skippedOverLimit: result.skippedOverLimitCount,
          bytes: result.totalBytes,
          cancelled: result.cancelled
        });
        return {
          filename: result.filename,
          packagedCount: result.packagedCount,
          failedCount: result.failedCount,
          skippedOverLimitCount: result.skippedOverLimitCount,
          totalBytes: result.totalBytes,
          cancelled: result.cancelled
        };
      },
      async offlineSemanticSearch(query, ask) {
        const lexicalHits = searchOfflineLibrary(query, 60);
        const parsed = parseOfflineQuery(query);
        if (
          !semanticIndex ||
          semanticIndex.size() === 0 ||
          isLocalOnly() ||
          parsed.errors.length > 0 ||
          parsed.terms.length === 0
        ) {
          return lexicalHits.slice(0, 30);
        }
        // A service that doesn't answer throws, and the panel says why next to the words' matches.
        const hits = await semanticIndex.search(
          ctx.settings.integrations.semanticSearch,
          parsed.text,
          60,
          { allowProviderRequest: ask }
        );
        if (hits.length === 0) return lexicalHits.slice(0, 30);
        const semanticHits = hits.map((hit) => ({
          document: documentFromSemanticEntry(hit.entry),
          score: hit.score,
          matchedTerms: [],
          snippet: hit.entry.text.slice(0, 220),
          mode: "semantic" as const
        }));
        return fuseOfflineHits(lexicalHits, semanticHits, {
          limit: 30,
          includeSemanticOnly: parsed.phrases.length === 0 && !hasOfflineQueryFilters(parsed.filters)
        });
      },
      async updateBookmark(id, input) {
        const entry = await updateBookmark(id, input);
        if (entry) {
          void ctx.auditLog.record("bookmark.update", { id: entry.id, tweetId: entry.tweetId });
          ctx.requestApply();
        }
        return entry;
      },
      async removeBookmark(id) {
        const removed = await removeBookmark(id);
        if (removed) {
          void ctx.auditLog.record("bookmark.remove", { id });
          ctx.requestApply();
        }
        return removed;
      },
      async removeBookmarks(ids) {
        const count = await removeBookmarks(ids);
        if (count > 0) {
          void ctx.auditLog.record("bookmark.remove", { count });
          ctx.requestApply();
        }
        return count;
      },
      async clearBookmarks() {
        await clearBookmarks();
        void ctx.auditLog.record("bookmark.clear");
        ctx.requestApply();
      },
      async autoTagBookmarks(rawTags, mode, signal) {
        const store = getBookmarkStore();
        if (!store) {
          return {
            mode,
            processed: 0,
            cappedFrom: 0,
            applied: [],
            skippedConcurrent: [],
            skippedMissing: [],
            failed: 0,
            stoppedReason: null
          };
        }
        const allowlist = normalizeTagAllowlist(rawTags);
        const bookmarks = store.list();
        const isUserscript = typeof globalThis.chrome?.runtime?.id !== "string";
        const result = await runBookmarkAutotagBatch({
          store,
          bookmarks,
          allowlist,
          mode,
          maxPerBatch: AUTOTAG_MAX_BOOKMARKS_PER_BATCH,
          ...(signal ? { signal } : {}),
          aiConfig: ctx.settings.integrations.ai,
          ...(ctx.integrationUsage ? { aiOptions: { usage: ctx.integrationUsage } } : {}),
          isUserscript
        });
        if (result.applied.length > 0) {
          void ctx.auditLog.record("bookmark.update", {
            action: "autotag",
            mode,
            tagged: result.applied.length,
            processed: result.processed
          });
          ctx.requestApply();
        }
        return result;
      },
      async undoAutoTagBookmarks(batch) {
        const store = getBookmarkStore();
        if (!store) return { reverted: 0, tagsRemoved: 0 };
        const result = await store.undoAddedTags(batch);
        if (result.reverted > 0) {
          void ctx.auditLog.record("bookmark.update", {
            action: "autotag-undo",
            reverted: result.reverted,
            tagsRemoved: result.tagsRemoved
          });
          ctx.requestApply();
        }
        return result;
      },
      isOnDeviceAutotagAvailable() {
        return isOnDeviceAutotagAvailable();
      },
      async captureSnapshot(kind) {
        const handle = inferProfileHandle(ctx.route.path) ?? "self";
        const result = await captureSnapshotFromDom(ctx, kind, handle);
        if (!result) return null;
        return { count: result.totalAccounts, handle: result.entry.handle, reachedEnd: result.reachedEnd };
      },
      getSnapshotStatus() {
        const store = getSnapshotStore();
        const entries = store?.list() ?? [];
        const latest = entries[entries.length - 1];
        return {
          total: entries.length,
          latestAt: latest?.capturedAt ?? null,
          latestKind: latest?.kind ?? null,
          latestCount: latest?.accounts.length ?? 0
        };
      },
      diffLatestSnapshot(kind, handle) {
        const diff = getSnapshotStore()?.diffLatest(kind, handle);
        if (!diff) return null;
        return {
          onlyLater: diff.onlyLater.length,
          onlyEarlier: diff.onlyEarlier.length,
          renamed: diff.renamed.length,
          recycled: diff.recycled.length,
          inBoth: diff.inBoth,
          partial: diff.partial
        };
      },
      async clearSnapshots() {
        await getSnapshotStore()?.clear();
      },
      async importArchive(file) {
        // A Scrollmark bundle and an X archive are both ZIPs, and its SQLite companion is neither.
        // The head of the file settles which before anything is staged, so the person who picked
        // the wrong file is told which file they picked rather than watching an import find
        // nothing.
        const scrollmark = await readScrollmarkBundle(ctx, file);
        if (scrollmark) return scrollmark;

        const jobs = archiveImportJobs ?? new ArchiveImportJobStore(ctx.storage);
        archiveImportJobs = jobs;
        const { data, skippedFiles } = await archiveDataFiles(file);
        const job = await jobs.startBlob(file.name, data, skippedFiles);
        return processArchiveImport(ctx, jobs, job.jobId);
      },
      getArchiveImportStatus() {
        const jobs = archiveImportJobs?.list() ?? [];
        return {
          jobs: jobs.slice(-3).map((job) => ({
            jobId: job.jobId,
            filename: job.filename,
            status: job.status,
            filesParsed: job.filesParsed,
            recordCount: job.recordCount,
            warningCount: job.warningCount,
            errorCount: job.errorCount,
            ...(job.error ? { error: job.error } : {})
          }))
        };
      },
      getArchiveLibraryStatus() {
        const snapshot = archiveLibrary?.snapshot();
        return {
          hasImport: Boolean(snapshot?.updatedAt),
          authoredPosts: countRecordsForSurface(getCheckpointStore(), "archive"),
          likes: countRecordsForSurface(getCheckpointStore(), "archive.likes"),
          directMessages: snapshot?.directMessages.length ?? 0,
          media: snapshot?.media.length ?? 0,
          followers: snapshot?.followers.length ?? 0,
          following: snapshot?.following.length ?? 0,
          lists: snapshot?.lists.length ?? 0,
          limit: ARCHIVE_COLLECTION_LIMIT,
          profile: snapshot?.profile ? 1 : 0,
          account: snapshot?.account ? 1 : 0,
          repairs: snapshot?.lastRepair ?? {
            archiveLinksExpanded: 0,
            corpusLinksExpanded: 0,
            participantIdsResolved: 0,
            participantIdsUnresolved: 0
          }
        };
      },
      async resumeArchiveImport(jobId) {
        const jobs = archiveImportJobs;
        if (!jobs) return { ok: false, error: "Aviary is still loading. Try again." };
        const resumed = await jobs.resume(jobId);
        if (!resumed.ok) return resumed;
        return processArchiveImportAction(ctx, jobs, jobId);
      },
      async pauseArchiveImport(jobId): Promise<ArchiveImportJobActionResult> {
        return (await archiveImportJobs?.pause(jobId)) ?? {
          ok: false,
          error: "Aviary is still loading. Try again."
        };
      },
      async cancelArchiveImport(jobId): Promise<ArchiveImportJobActionResult> {
        return (await archiveImportJobs?.cancel(jobId)) ?? {
          ok: false,
          error: "Aviary is still loading. Try again."
        };
      },
      async retryArchiveImport(jobId): Promise<ArchiveImportJobActionResult> {
        const jobs = archiveImportJobs;
        if (!jobs) return { ok: false, error: "Aviary is still loading. Try again." };
        const retried = await jobs.retry(jobId);
        if (!retried.ok) return retried;
        return processArchiveImportAction(ctx, jobs, jobId);
      },
      searchArchive(query) {
        if (query.length === 0) return [];
        // A miss used to rebuild the whole index, so every keystroke that matched nothing
        // re-tokenized every captured record. Rebuild only when the saved posts changed: a count
        // alone stays the same once a full library drops its oldest post for each new one.
        if (checkpointRevision(getCheckpointStore()) !== searchIndexRevision) {
          rebuildSearchIndex();
        }
        return searchIndex.search(query, { limit: 20 }).map(formatHit);
      },
      listPresets() {
        return listPresets().map((preset) => ({
          id: preset.id,
          label: preset.label,
          description: preset.description,
          highlights: preset.highlights.map((highlight) => ({ ...highlight }))
        }));
      },
      async applyPreset(id) {
        const preset = getPreset(id as Parameters<typeof getPreset>[0]);
        if (!preset) return { applied: false, changes: [] };
        const changes = describePresetDelta(ctx.settings, preset);
        const next = applyPreset(ctx.settings, preset);
        replaceSettings(ctx.settings, next);
        await ctx.saveSettings();
        ctx.requestApply();
        void ctx.auditLog.record("preset.apply", { preset: preset.id, changes: changes.length });
        return { applied: changes.length > 0, changes };
      },
      listLocales() {
        return supportedLocales().map((entry) => ({
          code: entry.code,
          label: entry.label,
          direction: entry.direction
        }));
      },
      async setLocale(code) {
        ctx.settings.i18n.locale = code;
        await ctx.saveSettings();
        ctx.requestApply();
      },
      getCleanupQueueSize() {
        const items = cleanupQueue?.list() ?? [];
        return {
          total: items.length,
          queued: items.filter((item) => item.status === "queued").length,
          approved: items.filter((item) => item.status === "approved").length,
          skipped: items.filter((item) => item.status === "skipped").length
        };
      },
      async enqueueCleanupReview() {
        rebuildSearchIndex();
        const store = getCheckpointStore();
        const records = collectAllRecords(store);
        const preview = previewCleanup(records, {
          whitelistHandles: ctx.settings.filter.whitelist
        });
        const candidates = preview.candidates;
        const protectedCount = candidates.filter((candidate) => candidate.protected).length;
        const added = (await cleanupQueue?.enqueue(candidates)) ?? 0;
        void ctx.auditLog.record("cleanup.enqueue", {
          enqueued: added,
          protected: protectedCount
        });
        return { added, protected: protectedCount };
      },
      async clearCleanupQueue() {
        await cleanupQueue?.clear();
      },
      getAccountCleanupStatus,
      startAccountCleanup,
      pauseAccountCleanup,
      resumeAccountCleanup,
      stopAccountCleanup,
      checkDeletedPostsAgain: checkDeletedPostsAgainNow,
      clearDeletedPostsRecord,
      getCleanupArchiveIds: (handle) => collectArchiveCleanupIds(getCheckpointStore(), handle),
      openProfileMediaGallery(handle) {
        controlCenter?.close();
        const route = typeof location !== "undefined" ? parseProfileMediaRoute(location.pathname) : null;
        const resolvedHandle = handle ?? route?.handle ?? null;
        const kind =
          route?.tab === "photos"
            ? "photo"
            : route?.tab === "videos"
              ? "video"
              : "all";
        return openProfileMediaGallery(ctx, collectAllRecords(getCheckpointStore()), {
          handle: resolvedHandle,
          kind
        });
      },
      async crosspost(target, options) {
        const text = readComposerText();
        if (!text) {
          return { ok: false, error: "Composer is empty" };
        }
        const request: CrosspostRequest = {
          text,
          target,
          asThread: options.asThread
        };
        if (ctx.settings.integrations.crosspost.attachLastDownload) {
          const lastDownload = await getLastDownload(ctx.storage);
          if (lastDownload && (lastDownload.kind === "photo" || lastDownload.kind === "video" || lastDownload.kind === "thumbnail")) {
            request.attachment = {
              url: lastDownload.url,
              filename: lastDownload.filename,
              kind: lastDownload.kind,
              ...(lastDownload.altText ? { altText: lastDownload.altText } : {})
            };
          }
        }
        const result = await crosspost(ctx.settings.integrations, request);
        void ctx.auditLog.record("crosspost", {
          target,
          ok: result.ok,
          asThread: options.asThread,
          posts: result.posts ?? 0,
          error: result.error ?? null
        });
        return {
          ok: result.ok,
          ...(result.url ? { url: result.url } : {}),
          ...(result.error ? { error: result.error } : {}),
          ...(result.posts !== undefined ? { posts: result.posts } : {})
        };
      },
      async listAria2Active() {
        const active = await tellActiveAria2({
          endpoint: ctx.settings.integrations.aria2.endpoint,
          secret: ctx.settings.integrations.aria2.secret
        });
        return active.map((job) => ({
          gid: job.gid,
          status: job.status,
          totalLength: job.totalLength,
          completedLength: job.completedLength,
          path: job.files[0]?.path ?? ""
        }));
      },
      async cancelAria2(gid) {
        const result = await removeAria2Download(
          {
            endpoint: ctx.settings.integrations.aria2.endpoint,
            secret: ctx.settings.integrations.aria2.secret
          },
          gid
        );
        if (result.ok) {
          void ctx.auditLog.record("aria2.cancel", { gid });
          return { ok: true };
        }
        return { ok: false, ...(result.error ? { error: result.error } : {}) };
      },
      recentIntegrationErrors() {
        return recentIntegrationErrors(ctx.auditLog.snapshot().entries);
      },
      async rebuildSemanticIndex() {
        if (!semanticIndex) {
          semanticIndex = new SemanticIndex(ctx.storage, ctx.integrationUsage);
          await semanticIndex.load();
        }
        rebuildSearchIndex();
        const store = getCheckpointStore();
        const records = collectAllRecords(store);
        const result = await semanticIndex.embedAndIndex(
          ctx.settings.integrations.semanticSearch,
          records
        );
        void ctx.auditLog.record("semantic.index", {
          added: result.added,
          skipped: result.skipped,
          errors: result.errors,
          dropped: result.dropped,
          blocked: result.blocked
        });
        return { ...result, total: semanticIndex.size() };
      },
      async semanticSearchQuery(query) {
        if (!semanticIndex) return [];
        const hits = await semanticIndex.search(
          ctx.settings.integrations.semanticSearch,
          query,
          12
        );
        return hits.map((hit) => ({
          tweetId: hit.entry.tweetId,
          handle: hit.entry.handle,
          text: hit.entry.text,
          score: hit.score
        }));
      },
      async clearSemanticIndex() {
        await semanticIndex?.clear();
      },
      getIntegrationUsage(): ControlCenterUsageStatus | undefined {
        if (!ctx.integrationUsage) return undefined;
        return ctx.integrationUsage.status(
          defaultAiBudget(ctx.settings.integrations.ai),
          defaultEmbeddingBudget(ctx.settings.integrations.semanticSearch),
          isLocalOnly()
        );
      },
      async clearIntegrationUsage() {
        await ctx.integrationUsage?.clear();
      },
      async pingAria2() {
        const result = await pingAria2Version({
          endpoint: ctx.settings.integrations.aria2.endpoint,
          secret: ctx.settings.integrations.aria2.secret
        });
        if (result.ok) return { ok: true };
        return { ok: false, ...(result.error ? { error: result.error } : {}) };
      },
      getIntegrationStatus() {
        const integrations = ctx.settings.integrations;
        return {
          aria2: { enabled: integrations.aria2.enabled, configured: integrations.aria2.endpoint.length > 0 },
          ytDlp: {
            enabled: integrations.ytDlp.enabled,
            configured: integrations.ytDlp.endpoint.length > 0 && integrations.ytDlp.secret.length > 0
          },
          bluesky: {
            enabled: integrations.bluesky.enabled,
            configured:
              integrations.bluesky.handle.length > 0 && integrations.bluesky.appPassword.length > 0
          },
          mastodon: {
            enabled: integrations.mastodon.enabled,
            configured:
              integrations.mastodon.instance.length > 0 && integrations.mastodon.token.length > 0
          },
          ai: {
            enabled: integrations.ai.enabled,
            configured: hasRequiredKey(integrations.ai) && integrations.ai.model.length > 0
          },
          semanticSearch: {
            enabled: integrations.semanticSearch.enabled,
            configured:
              integrations.semanticSearch.endpoint.length > 0 &&
              hasRequiredKey(integrations.semanticSearch) &&
              integrations.semanticSearch.model.length > 0,
            indexed: semanticIndex?.size() ?? 0
          }
        };
      },
      async runMediaBatch() {
        const result = await runMediaBatch(ctx, { maxItems: 100, surface: ctx.route.surface });
        void ctx.auditLog.record("media.batch", {
          batch: true,
          total: result.total,
          downloaded: result.downloaded,
          started: result.started,
          opened: result.opened,
          duplicate: result.duplicate,
          failed: result.failed,
          cancelled: result.cancelled
        });
        return {
          total: result.total,
          downloaded: result.downloaded,
          started: result.started,
          opened: result.opened,
          duplicate: result.duplicate,
          failed: result.failed,
          cancelled: result.cancelled
        };
      },
      pauseMediaBatch,
      resumeMediaBatch,
      cancelMediaBatch,
      async resumePendingMediaJobs() {
        const result = await resumePendingMediaJobs(ctx);
        return {
          total: result.total,
          downloaded: result.downloaded,
          started: result.started,
          opened: result.opened,
          duplicate: result.duplicate,
          failed: result.failed,
          cancelled: result.cancelled
        };
      },
      async retryFailedMediaJobs() {
        const result = await retryFailedMediaJobs(ctx);
        return {
          total: result.total,
          downloaded: result.downloaded,
          started: result.started,
          opened: result.opened,
          duplicate: result.duplicate,
          failed: result.failed,
          cancelled: result.cancelled
        };
      },
      async downloadWarc() {
        rebuildSearchIndex();
        const store = getCheckpointStore();
        const records = collectAllRecords(store);
        const artifact = buildWarcArchive(records, { audience: exportAudienceSelection(ctx) });
        downloadBlob(artifact.data, artifact.filename, artifact.contentType);
        void ctx.auditLog.record("export.complete", { format: "warc", records: records.length });
        return { records: records.length };
      },
      getWaczEstimate() {
        return estimateWaczBytes(collectAllRecords(getCheckpointStore()), {
          audience: exportAudienceSelection(ctx)
        });
      },
      async downloadWacz(options?: WaczWorkerBuildOptions) {
        rebuildSearchIndex();
        const records = collectAllRecords(getCheckpointStore());
        const artifact = await buildWaczArchiveOffThread(records, {
          ...options,
          audience: exportAudienceSelection(ctx)
        });
        downloadBlob(artifact.data, artifact.filename, artifact.contentType);
        void ctx.auditLog.record("export.complete", {
          format: "wacz",
          records: records.length,
          bytes: artifact.data.length
        });
        return {
          records: records.length,
          bytes: artifact.data.length,
          filename: artifact.filename
        };
      },
      getWaczSigningStatus() {
        return waczSigning.status();
      },
      async downloadSignedWacz(options?: WaczWorkerBuildOptions) {
        rebuildSearchIndex();
        const records = collectAllRecords(getCheckpointStore());
        const artifact = await buildSignedWaczArchiveOffThread(records, waczSigning, {
          ...options,
          audience: exportAudienceSelection(ctx)
        });
        downloadBlob(artifact.data, artifact.filename, artifact.contentType);
        void ctx.auditLog.record("export.complete", {
          format: "wacz",
          signed: true,
          records: records.length,
          bytes: artifact.data.length
        });
        return {
          records: records.length,
          bytes: artifact.data.length,
          filename: artifact.filename,
          fingerprint: waczSigning.status().fingerprint ?? ""
        };
      },
      async exportWaczSigningKey() {
        const artifact = await waczSigning.exportKeypair();
        downloadBlob(artifact.data, artifact.filename, artifact.contentType);
        void ctx.auditLog.record("export.complete", { format: "wacz-keypair" });
        return {
          filename: artifact.filename,
          fingerprint: waczSigning.status().fingerprint ?? ""
        };
      },
      async replaceWaczSigningKey() {
        return waczSigning.replace();
      },
      async exportToTarget(target, exportOptions = {}) {
        rebuildSearchIndex();
        const store = getCheckpointStore();
        const records = collectAllRecords(store);
        if (target === "obsidian") {
          const outcome = await saveObsidianExport(
            ctx.storage,
            records,
            { onlyNew: exportOptions.onlyNew === true, audience: exportAudienceSelection(ctx) },
            {
              save: (file, filename) => createDownloader()({ url: "", file, filename }),
              settle: (id) => {
                const watcher = sharedDownloadWatcher();
                watcher.start();
                return watcher.wait(id, DOWNLOAD_TERMINAL_TIMEOUT_MS, {
                  probe: async (queriedId) => (await queryExtensionDownload(queriedId))?.state
                });
              }
            }
          );
          if (outcome.records > 0) {
            void ctx.auditLog.record("export.complete", { format: target, records: outcome.records });
          }
          void outcome.recorded.catch((error: unknown) => {
            ctx.diagnostics.warn("Could not save which posts the Obsidian export held", errorDetails(error));
          });
          return { target, records: outcome.records, onlyNew: outcome.onlyNew, tracked: outcome.tracked };
        }
        const rendered = renderForExternalTarget(target, records, { audience: exportAudienceSelection(ctx) });
        if (rendered.payload !== undefined) {
          await writeClipboard(rendered.payload);
          void ctx.auditLog.record("diagnostics.copy", { kind: "external", target });
          return { target, records: records.length, copied: true };
        }
        if (rendered.artifact) {
          downloadBlob(rendered.artifact.data, rendered.artifact.filename, rendered.artifact.contentType);
          void ctx.auditLog.record("export.complete", { format: target, records: records.length });
          return { target, records: records.length };
        }
        return { target, records: records.length };
      },
      async forgetObsidianExports() {
        await forgetObsidianExports(ctx.storage);
      },
      async downloadReport() {
        rebuildSearchIndex();
        const store = getCheckpointStore();
        const records = collectAllRecords(store);
        const cleanup = previewCleanup(records, {
          whitelistHandles: ctx.settings.filter.whitelist
        });
        const snapshotStore = getSnapshotStore();
        const latest = snapshotStore?.list().at(-1);
        const diff = latest ? snapshotStore?.diffLatest(latest.kind, latest.handle) ?? undefined : undefined;
        const reportInput: import("../library/reports.ts").ReportInputs = {
          audit: ctx.auditLog.snapshot().entries,
          cleanup
        };
        if (latest) {
          reportInput.snapshots = diff ? { latest, diff } : { latest };
        }
        reportInput.version = AVIARY_VERSION;
        const markdown = buildMarkdownReport(reportInput);
        const bytes = new TextEncoder().encode(markdown);
        downloadBlob(bytes, reportFilename(), "text/markdown");
      }
    });
    ctx.refreshControlCenter = () => controlCenter?.refresh();
    ctx.diagnostics.info("Control Center mounted");
  },

  apply() {
    controlCenter?.refresh();
  },

  destroy(ctx) {
    // A search in flight is dropped rather than resumed: the registry holding its suspended
    // features is being torn down in the same pass, so putting them back would leave features
    // running that nothing is left to destroy.
    bisect.forget();
    suspendMediaBatch();
    // The digest is opened from this panel and lives on <body> with its own stylesheet, so this is
    // the teardown that owns it.
    closeCatchUpDigest();
    closeProfileMediaGallery();
    controlCenter?.destroy();
    controlCenter = undefined;
    delete ctx.refreshControlCenter;
    if (ctx.loadControlCenter === openInstalledPanel) delete ctx.loadControlCenter;
    backupState = undefined;
    backupStateReadAt = 0;
    cleanupQueue = undefined;
    semanticIndex = undefined;
    retentionPolicy = undefined;
    archiveImportJobs = undefined;
    archiveLibrary = undefined;
    underTheHoodStore = undefined;
    ctx.diagnostics.info("Control Center destroyed");
  }
};

/** Panel-chunk entry point used by the extension launcher. */
export async function startControlCenter(ctx: FeatureContext): Promise<void> {
  await controlCenterFeature.init(ctx);
}

/** Teardown for the panel chunk when the host app is destroyed. */
export async function stopControlCenter(ctx: FeatureContext): Promise<void> {
  await controlCenterFeature.destroy(ctx);
}

/** The userscript's panel is mounted at boot, so there is nothing to fetch before opening it. */
async function openInstalledPanel(options?: {
  focusSelectorHealth?: boolean;
  section?: string;
  row?: string;
  libraryQuery?: string;
}): Promise<void> {
  openMountedControlCenter(options);
}

function itemsInBackup(collections: readonly LibraryBackupCollection[]): LibraryItemCounts {
  const byProfile = new Map<string, Record<string, unknown>>();
  for (const { key, profileId, value } of collections) {
    const id = profileId ?? "";
    byProfile.set(id, { ...byProfile.get(id), [key]: value });
  }
  return Object.fromEntries([...byProfile].map(([id, values]) => [id, countStoredItems(values)]));
}

/** Opens the mounted panel from the lightweight extension launcher. */
export function openMountedControlCenter(
  options: { focusSelectorHealth?: boolean; section?: string; row?: string; libraryQuery?: string } = {}
): void {
  const host = document.getElementById("av-control-center");
  const shadow = host?.shadowRoot;
  const handle = controlCenter;
  if (options.focusSelectorHealth && handle) {
    handle.openSelectorHealth();
    return;
  }
  if (options.section && handle) {
    handle.openSection(
      options.section,
      options.row,
      typeof options.libraryQuery === "string" ? { libraryQuery: options.libraryQuery } : undefined
    );
    return;
  }
  const launcher = shadow?.querySelector<HTMLButtonElement>(".av-nav-launcher, .av-launcher");
  launcher?.click();
}

/**
 * Reads a Scrollmark portable bundle, or answers `null` when the file is not one.
 *
 * `null` means "this is something else, carry on with the X archive path". A refusal that names
 * the file the person actually picked -- the SQLite companion, most often -- comes back as a
 * result with the reason on it rather than as a silent zero.
 */
async function readScrollmarkBundle(
  ctx: FeatureContext,
  file: File
): Promise<Awaited<ReturnType<typeof processArchiveImport>> | null> {
  const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  const classified = classifyScrollmarkSource(head);

  // A ZIP head is ambiguous: an X archive is one too. Only a ZIP that actually holds a bundle
  // manifest is treated as one, so an ordinary archive still takes the ordinary path.
  if (classified.kind === "canonical-zip") {
    // Names first. An X archive can be several gigabytes, and this used to read all of it into
    // memory to find out it wasn't a bundle.
    const names = (await listZipSource(blobByteSource(file))).map((entry) => entry.filename);
    if (!names.some((name) => /^(?:\.\/)?manifest\.json$/i.test(name))) return null;
    const bytes = new Uint8Array(await file.arrayBuffer());
    // Preview first: it settles whether this ZIP is a bundle at all, and it is what reports the
    // counts and the fields that will not survive before anything is written.
    const preview = await previewScrollmarkBundle(bytes);
    if (preview.errors.length > 0) return null;
    return finishScrollmarkImport(ctx, preview, await importScrollmarkBundle(bytes));
  }
  if (classified.kind === "legacy-json") {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const preview = await previewScrollmarkBundle(bytes);
    return finishScrollmarkImport(ctx, preview, await importScrollmarkBundle(bytes));
  }
  if (classified.reason?.includes("SQLite")) {
    throw new ArchiveRefusal("scrollmark-database", classified.reason);
  }
  return null;
}

/** Puts an imported bundle's records where every other import puts them. */
async function finishScrollmarkImport(
  ctx: FeatureContext,
  preview: Awaited<ReturnType<typeof previewScrollmarkBundle>>,
  result: Awaited<ReturnType<typeof importScrollmarkBundle>>
): Promise<Awaited<ReturnType<typeof processArchiveImport>>> {
  // The bundle's own format number and the release that wrote it are recorded separately, because
  // one schema has shipped from several releases and reading either as the other misdates a record.
  ctx.diagnostics.info("Scrollmark bundle read", {
    kind: preview.kind,
    schemaVersion: preview.schemaVersion,
    appVersion: preview.appVersion,
    posts: preview.counts.posts,
    mediaReferences: preview.counts.mediaReferences,
    unknown: preview.counts.unknown,
    unsupportedFields: preview.unsupportedFields.join(", ")
  });

  const store = getCheckpointStore();
  let saved = 0;
  if (result.records.length > 0 && store) {
    const jobId = `scrollmark-${Date.now()}`;
    await store.start(jobId, "archive", ["json"], false);
    try {
      // The checkpoint store dedupes by tweet identity, so a second import of the same bundle
      // cannot double the library.
      saved = await store.append(jobId, result.records);
      await store.finish(jobId);
    } catch (error) {
      await store.fail(jobId, error);
      throw error;
    }
    rebuildSearchIndex();
    void ctx.auditLog.record("settings.import", {
      archive: "scrollmark-bundle",
      records: saved,
      collections: 0,
      warnings: result.warnings.length,
      repairs: {
        archiveLinksExpanded: 0,
        corpusLinksExpanded: 0,
        participantIdsResolved: 0,
        participantIdsUnresolved: 0
      }
    });
  }
  return {
    layout: "Scrollmark",
    records: saved,
    warnings: result.warnings.length,
    errors: result.errors.length,
    // A bundle is one file with one record stream, so "files" is one of each rather than a walk.
    recognizedFiles: result.records.length > 0 ? 1 : 0,
    skippedFiles: 0,
    malformedFiles: result.malformedRows,
    archiveLinksExpanded: 0,
    corpusLinksExpanded: 0,
    participantIdsResolved: 0,
    participantIdsUnresolved: 0
  };
}

async function processArchiveImport(
  ctx: FeatureContext,
  jobs: ArchiveImportJobStore,
  jobId: string
): Promise<{
  /** Set when the user paused or cancelled the run, so nothing reports it as a completion. */
  stopped?: "cancelled" | "paused";
  layout?: string;
  /** Which archive layout this file set was, so the reader knows what it could have contained. */
  vintage?: ArchiveVintage | null;
  /** Collections that layout has no place for, reported as impossible rather than as empty. */
  collectionsAbsent?: readonly string[];
  records: number;
  warnings: number;
  errors: number;
  recognizedFiles: number;
  skippedFiles: number;
  malformedFiles: number;
  archiveLinksExpanded: number;
  corpusLinksExpanded: number;
  participantIdsResolved: number;
  participantIdsUnresolved: number;
}> {
  const source = await jobs.sourceReader(jobId);
  if (!source) {
    const message = "The durable archive source is unavailable or corrupted.";
    await jobs.fail(jobId, message);
    return {
      records: 0,
      warnings: 0,
      errors: 1,
      recognizedFiles: 0,
      skippedFiles: 0,
      malformedFiles: 0,
      archiveLinksExpanded: 0,
      corpusLinksExpanded: 0,
      participantIdsResolved: 0,
      participantIdsUnresolved: 0
    };
  }
  await jobs.markRunning(jobId);
  const leftBehind = jobs.get(jobId)?.skippedFiles ?? 0;
  try {
    const result = await importOfficialArchiveFromSource(
      source,
      "archive",
      collectAllRecords(getCheckpointStore()),
      {
        shouldContinue: () => {
          const current = jobs.get(jobId);
          return current?.status !== "cancelled" && current?.status !== "paused";
        }
      }
    );
    await jobs.updateProgress(jobId, {
      filesParsed: result.filesParsed.length,
      recordCount: 0,
      warningCount: result.warnings.length,
      errorCount: result.errors.length
    });
    const state = jobs.get(jobId);
    // Pause/cancel is checked after parsing because ZIP inflation is a single asynchronous
    // operation. No records are committed when the user changes the job state while it runs, in
    // this tab or another.
    if (state?.status === "cancelled" || state?.status === "paused") {
      // Said out loud, because a well-formed archive reports zero errors here and the panel then
      // rendered the ordinary completion sentence with zeros in it -- which reads as "the archive
      // was empty", not "your cancel took effect". The file counts describe files that were parsed
      // and then deliberately discarded, so they are not a result either.
      return {
        stopped: state.status,
        records: 0,
        warnings: result.warnings.length,
        errors: result.errors.length,
        vintage: result.vintage,
        collectionsAbsent: result.collectionsAbsent,
        recognizedFiles: result.recognizedFiles.length,
        skippedFiles: result.skippedFiles.length + leftBehind,
        malformedFiles: result.malformedFiles.length,
        archiveLinksExpanded: result.repairs.archiveLinksExpanded,
        corpusLinksExpanded: result.repairs.corpusLinksExpanded,
        participantIdsResolved: result.repairs.participantIdsResolved,
        participantIdsUnresolved: result.repairs.participantIdsUnresolved
      };
    }

    if (result.errors.length > 0) {
      await jobs.fail(jobId, result.errors.join("; "));
      return {
        records: 0,
        warnings: result.warnings.length,
        errors: result.errors.length,
        vintage: result.vintage,
        collectionsAbsent: result.collectionsAbsent,
        recognizedFiles: result.recognizedFiles.length,
        skippedFiles: result.skippedFiles.length + leftBehind,
        malformedFiles: result.malformedFiles.length,
        archiveLinksExpanded: result.repairs.archiveLinksExpanded,
        corpusLinksExpanded: result.repairs.corpusLinksExpanded,
        participantIdsResolved: result.repairs.participantIdsResolved,
        participantIdsUnresolved: result.repairs.participantIdsUnresolved
      };
    }

    if (archiveLibrary && (result.records.length > 0 || hasArchiveCollections(result.collections))) {
      await archiveLibrary.merge(result.collections, jobId, result.repairs);
    }
    const store = getCheckpointStore();
    let saved = 0;
    if (result.records.length > 0 && store) {
      const previous = store.list().find((job) => job.jobId === jobId);
      // A run that failed is over, and a finished job takes no more posts. Trying again starts over.
      if (!previous || previous.done) {
        await store.start(jobId, "archive", ["json"], false);
      } else {
        await store.resume(jobId);
      }
      // CheckpointStore dedupes records by tweet identity, so a restart after append but before
      // finish cannot duplicate the imported library.
      saved = await store.append(jobId, result.records);
      await store.finish(jobId);
      rebuildSearchIndex();
    }
    if (result.records.length > 0 || hasArchiveCollections(result.collections)) {
      void ctx.auditLog.record("settings.import", {
        archive: jobs.get(jobId)?.filename ?? "archive.zip",
        records: saved,
        collections: result.recognizedFiles.length,
        warnings: result.warnings.length,
        repairs: result.repairs
      });
    }
    await jobs.updateProgress(jobId, {
      filesParsed: result.filesParsed.length,
      recordCount: saved,
      warningCount: result.warnings.length,
      errorCount: result.errors.length
    });
    await jobs.complete(jobId, {
      filesParsed: result.filesParsed.length,
      recordCount: saved,
      warningCount: result.warnings.length,
      errorCount: result.errors.length
    });
    return {
      records: saved,
      warnings: result.warnings.length,
      errors: result.errors.length,
      vintage: result.vintage,
      collectionsAbsent: result.collectionsAbsent,
      recognizedFiles: result.recognizedFiles.length,
      skippedFiles: result.skippedFiles.length + leftBehind,
      malformedFiles: result.malformedFiles.length,
      archiveLinksExpanded: result.repairs.archiveLinksExpanded,
      corpusLinksExpanded: result.repairs.corpusLinksExpanded,
      participantIdsResolved: result.repairs.participantIdsResolved,
      participantIdsUnresolved: result.repairs.participantIdsUnresolved
    };
  } catch (error) {
    await jobs.fail(jobId, error);
    const store = getCheckpointStore();
    if (store?.list().some((job) => job.jobId === jobId)) {
      await store.fail(jobId, error);
    }
    throw error;
  }
}

async function processArchiveImportAction(
  ctx: FeatureContext,
  jobs: ArchiveImportJobStore,
  jobId: string
): Promise<ArchiveImportJobActionResult> {
  const result = await processArchiveImport(ctx, jobs, jobId);
  if (result.stopped) {
    // A run the user stopped is not a run that succeeded, and resume/retry must not report one.
    return {
      ok: false,
      error:
        result.stopped === "cancelled"
          ? "Import cancelled. No records were saved."
          : "Import paused. No records were saved yet."
    };
  }
  if (result.errors > 0 && result.records === 0) {
    return { ok: false, error: "Archive import produced no records" };
  }
  return { ok: true };
}

function replaceSettings(target: AviarySettings, next: AviarySettings): void {
  for (const key of Object.keys(next) as Array<keyof AviarySettings>) {
    (target as unknown as Record<string, unknown>)[key as string] = (next as unknown as Record<string, unknown>)[key as string];
  }
}

function settingsFilename(): string {
  return `aviary-settings-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
}

function filterRulesFilename(): string {
  return `aviary-filter-rules-${new Date().toISOString().replace(/[:.]/g, "-")}.txt`;
}

function reportFilename(): string {
  return `aviary-report-${new Date().toISOString().replace(/[:.]/g, "-")}.md`;
}

function reloadPage(): void {
  if (typeof globalThis.location?.reload === "function") {
    globalThis.location.reload();
  }
}

function inferProfileHandle(path: string): string | null {
  const match = /^\/([A-Za-z0-9_]{1,15})(?:\/(?:followers|following|verified_followers))?/.exec(path);
  return match?.[1]?.toLowerCase() ?? null;
}

function countRecordsForSurface(
  store: ReturnType<typeof getCheckpointStore>,
  surface: string
): number {
  if (!store) return 0;
  let total = 0;
  for (const job of store.list()) {
    total += store.records(job.jobId).filter((record) => record.surface === surface).length;
  }
  return total;
}

function hasArchiveCollections(collections: import("../library/archive-types.ts").ArchiveCollections): boolean {
  return Boolean(
    collections.profile ||
      collections.account ||
      collections.directMessages.length > 0 ||
      collections.media.length > 0 ||
      collections.followers.length > 0 ||
      collections.following.length > 0 ||
      collections.lists.length > 0
  );
}

function rebuildSearchIndex(): void {
  const store = getCheckpointStore();
  searchIndex.rebuild(collectAllRecords(store));
  searchIndexRevision = checkpointRevision(store);
}

const offlineQueryIndex = new OfflineQueryIndex();
let offlineQuerySignature = "";
const capturedMediaQueryIndex = new OfflineQueryIndex();
let capturedMediaQuerySignature = "";

function checkpointRevision(store: ReturnType<typeof getCheckpointStore>): string {
  if (!store) return "0";
  const jobs = store.list();
  let total = 0;
  let latest = "";
  let unavailable = 0;
  for (const job of jobs) {
    const records = store.records(job.jobId);
    total += records.length;
    if (job.updatedAt > latest) latest = job.updatedAt;
    for (const record of records) {
      if (record.lastSeenUnavailableAt) unavailable += 1;
    }
  }
  return `${jobs.length}:${total}:${unavailable}:${latest}`;
}

function offlineLibraryRevision(): string {
  const cp = checkpointRevision(getCheckpointStore());
  const bookmarks = getBookmarks();
  let bmUnavailable = 0;
  let bmLatest = "";
  for (const entry of bookmarks) {
    if (entry.lastSeenUnavailableAt) bmUnavailable += 1;
    const stamp = entry.updatedAt || entry.capturedAt;
    if (stamp > bmLatest) bmLatest = stamp;
  }
  const notes = getUserNotes();
  const noteEntries = Object.entries(notes);
  let noteHash = 2166136261;
  for (const [handle, note] of noteEntries) {
    for (let i = 0; i < handle.length; i += 1) {
      noteHash = Math.imul(noteHash ^ handle.charCodeAt(i), 16777619);
    }
    noteHash = Math.imul(noteHash ^ 58, 16777619);
    for (let i = 0; i < note.length; i += 1) {
      noteHash = Math.imul(noteHash ^ note.charCodeAt(i), 16777619);
    }
    noteHash = Math.imul(noteHash ^ 10, 16777619);
  }
  const snapshots = getSnapshotStore()?.list() ?? [];
  const snapLatest = snapshots.at(-1)?.capturedAt ?? "";
  const archive = archiveLibrary?.snapshot();
  const archiveSig = archive
    ? `${archive.updatedAt ?? ""}:${archive.importedJobs.length}:${archive.followers.length}:${archive.following.length}:${archive.lists.length}:${archive.directMessages.length}:${archive.media.length}`
    : "0";
  return `${cp}|${bookmarks.length}:${bmUnavailable}:${bmLatest}|${noteEntries.length}:${noteHash >>> 0}|${snapshots.length}:${snapLatest}|${archiveSig}`;
}

function searchOfflineLibrary(query: string, limit = 30): OfflineQueryHit[] {
  const signature = offlineLibraryRevision();
  if (signature !== offlineQuerySignature) {
    offlineQueryIndex.rebuild(collectOfflineDocuments());
    offlineQuerySignature = signature;
  }
  return offlineQueryIndex.search(query, { limit });
}

function collectOfflineDocuments() {
  return [
    ...collectAllRecords(getCheckpointStore()).map(documentFromExportRecord),
    ...getBookmarks().map(documentFromBookmark),
    ...Object.entries(getUserNotes()).map(([handle, note]) => documentFromNote(handle, note)),
    ...(getSnapshotStore()?.list() ?? []).map(documentFromSnapshot),
    ...(archiveLibrary ? documentsFromArchiveLibrary(archiveLibrary.snapshot()) : [])
  ];
}

function collectAllRecords(
  store: ReturnType<typeof getCheckpointStore>
): Array<import("../export/types.ts").ExportRecord> {
  return store?.allRecords() ?? [];
}

function collectArchiveCleanupIds(
  store: ReturnType<typeof getCheckpointStore>,
  handle: string
): string[] {
  if (!store) return [];
  const targetHandle = handle.trim().replace(/^@/, "").toLocaleLowerCase();
  if (!targetHandle) return [];
  const lastRun = getAccountCleanupStatus().run;
  const alreadyDone = new Set<string>();
  if (lastRun && lastRun.account.toLocaleLowerCase() === targetHandle) {
    for (const id of lastRun.deletedIds ?? []) alreadyDone.add(id);
    for (const [id, outcome] of Object.entries(lastRun.archiveOutcomes ?? {})) {
      if (outcome === "deleted" || outcome === "already_gone") alreadyDone.add(id);
    }
  }
  const ids = new Set<string>();
  for (const job of store.list()) {
    if (job.surface !== "archive") continue;
    for (const record of store.records(job.jobId)) {
      if (record.surface !== "archive") continue;
      if (!record.tweetId || !/^\d{1,25}$/.test(record.tweetId)) continue;
      if (!record.handle || record.handle.replace(/^@/, "").toLocaleLowerCase() !== targetHandle) {
        continue;
      }
      if (/^RT\s+@/i.test(record.text ?? "")) continue;
      if (!alreadyDone.has(record.tweetId)) ids.add(record.tweetId);
    }
  }
  return [...ids];
}

function exportAudienceSelection(ctx: { settings: AviarySettings }): ExportAudienceSelection {
  return {
    includeProtected: ctx.settings.export.includeProtected,
    includeUnknown: ctx.settings.export.includeUnknown
  };
}

function matchingLibraryMediaInputs(query: string): {
  records: Array<import("../export/types.ts").ExportRecord>;
  bookmarks: Array<import("../library/bookmarks.ts").BookmarkRecord>;
  allCapturedRecords: Array<import("../export/types.ts").ExportRecord>;
} {
  const store = getCheckpointStore();
  const allCapturedRecords = collectAllRecords(store).filter((record) => record.media.length > 0);
  const allBookmarks = getBookmarks();
  const trimmed = query.trim();
  if (trimmed.length === 0) {
    return { records: allCapturedRecords, bookmarks: allBookmarks, allCapturedRecords };
  }
  const hits = searchOfflineLibrary(trimmed, 5_000);
  const records: Array<import("../export/types.ts").ExportRecord> = [];
  const bookmarks: Array<import("../library/bookmarks.ts").BookmarkRecord> = [];
  for (const hit of hits) {
    const payload = hit.document.payload;
    if (hit.document.collection === "bookmarks" && payload && typeof payload === "object") {
      bookmarks.push(payload as import("../library/bookmarks.ts").BookmarkRecord);
    } else if (
      payload &&
      typeof payload === "object" &&
      Array.isArray((payload as { media?: unknown }).media)
    ) {
      records.push(payload as import("../export/types.ts").ExportRecord);
    }
  }
  return { records, bookmarks, allCapturedRecords };
}

function matchingCapturedRecords(query: string): Array<import("../export/types.ts").ExportRecord> {
  const inputs = matchingLibraryMediaInputs(query);
  if (query.trim().length === 0) {
    return inputs.allCapturedRecords;
  }
  const joined = joinBookmarkMediaRecords(inputs.bookmarks, inputs.allCapturedRecords, inputs.records);
  if (joined.length > 0) {
    return joined.map((entry) => entry.record);
  }
  const store = getCheckpointStore();
  const signature = checkpointRevision(store);
  if (signature !== capturedMediaQuerySignature) {
    capturedMediaQueryIndex.rebuild(inputs.allCapturedRecords.map(documentFromExportRecord));
    capturedMediaQuerySignature = signature;
  }
  return capturedMediaQueryIndex
    .search(query, { limit: 5_000 })
    .map((hit) => hit.document.payload)
    .filter((payload): payload is import("../export/types.ts").ExportRecord =>
      Boolean(payload && typeof payload === "object" && Array.isArray((payload as { media?: unknown }).media))
    );
}

function formatHit(hit: import("../library/local-search.ts").SearchHit): {
  handle: string | null;
  tweetId: string | null;
  at: string | null;
  text: string;
  score: number;
} {
  return {
    handle: hit.record.handle,
    tweetId: hit.record.tweetId,
    at: hit.record.createdAt ?? hit.record.capturedAt,
    text: hit.record.text,
    score: hit.score
  };
}

function downloadBlob(data: Uint8Array, filename: string, contentType = "application/zip"): void {
  if (typeof document === "undefined") {
    return;
  }
  // See saveMediaSidecar: a throw between createObjectURL and the revoke timer leaks the blob for
  // the lifetime of the document. This one has no catch of its own and must not grow one -- the
  // caller's error path is what tells the user the export failed -- so the release goes in a
  // finally and the error still propagates.
  let url: string | null = null;
  try {
    const blob = new Blob([new Uint8Array(data)], { type: contentType });
    url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = "noopener noreferrer";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    const handed = url;
    url = null;
    setTimeout(() => URL.revokeObjectURL(handed), 4000);
  } finally {
    if (url !== null) URL.revokeObjectURL(url);
  }
}

interface DiagnosticsContext {
  diagnostics: { snapshot(): DiagnosticEvent[] };
  diagnosticsStore?: { snapshot(): unknown[] };
  route: { surface: string; href: string };
  settings: { i18n: { locale: string } };
  performance?: PerformanceMetricsSnapshot | null;
}

function buildDiagnosticsPayload(ctx: DiagnosticsContext): string {
  const events = ctx.diagnostics.snapshot().map(redactDiagnosticEvent);
  const payload = {
    generator: "Aviary",
    generatedAt: new Date().toISOString(),
    surface: ctx.route.surface,
    // Which of X's two web clients this tab has. Each event below also names the one it fired on.
    client: detectXClient(globalThis.document),
    locale: ctx.settings.i18n.locale,
    userAgent: globalThis.navigator?.userAgent ?? "unknown",
    // One content-free line naming the feature the bisect landed on, so a report carries the
    // answer to "which feature" alongside the warnings that led to the question.
    featureBisect: describeBisectResult(bisect.status()),
    events,
    // Warnings and errors from earlier page loads, which the in-memory ring above cannot hold.
    persisted: ctx.diagnosticsStore?.snapshot() ?? [],
    // Timing contains only bounded feature IDs and durations. It is never persisted by the
    // diagnostics store, and it deliberately excludes selectors, routes, post text, and DOM data.
    performance: ctx.performance ?? null
  };
  return JSON.stringify(payload, null, 2);
}

function emptyPerformanceMetrics(): PerformanceMetricsSnapshot {
  return {
    version: 1,
    features: [],
    recentPasses: [],
    longFrames: {
      supported: false,
      observed: 0,
      totalDurationMs: 0,
      maxDurationMs: 0,
      correlatedFrames: 0,
      reason: "Long Animation Frame timing is unavailable in this browser."
    }
  };
}

/**
 * Exported so a test can assert on the report the product actually builds.
 *
 * It was private, so the dashboard test stubbed `copySelectorBreakReport` with a hand-written
 * string and then asserted against that string: the assertion checked the fixture, not the
 * report, and it went stale on a version bump rather than on a regression.
 */
export function buildSelectorBreakReport(
  ctx: FeatureContext,
  health: ReturnType<typeof getSelectorHealthSnapshot>
): string {
  const missing = health.surfaces.filter(
    (surface) => surface.relevance === "required" && !surface.healthy
  );
  const featureIds = [...new Set(missing.flatMap((surface) => getSelectorFeatureIds(surface.feature)))];
  return [
    "Aviary selector break report",
    `Build: ${AVIARY_VERSION}`,
    `Route: ${ctx.route.surface}`,
    `X client: ${detectXClient(globalThis.document)}`,
    "Missing surfaces:",
    ...missing.map((surface) => `- ${surface.surface} (${surface.feature})`),
    "Feature IDs:",
    ...featureIds.map((featureId) => `- ${featureId}`)
  ].join("\n");
}

async function writeClipboard(payload: string): Promise<void> {
  const clipboard = globalThis.navigator?.clipboard;
  if (clipboard?.writeText) {
    await clipboard.writeText(payload);
    return;
  }
  throw new Error("Clipboard API unavailable in this context");
}
