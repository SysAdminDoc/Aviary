import {
  type AviarySettings,
  type FilterAction,
  type FilterRuleSet,
  type MediaLayout,
  type ReduceMotionMode,
  FILTER_SURFACES,
  isThemeId,
  cloneSettings
} from "../platform/settings.ts";
import { formatCount, formatSize } from "../platform/size.ts";
import { detectPageColorMode } from "../platform/theme-palettes.ts";
import { findTabMenu, floatAboveBar, isBottomBar } from "../platform/x-menu.ts";
import { detectXClient, type XClient } from "../platform/x-client.ts";
import { CONTROL_CENTER_CSS } from "./control-center/styles.ts";
import { appendNavLauncherContent, NAV_LAUNCHER_CSS } from "./control-center/nav-launcher.ts";
import { FILTER_SURFACE_LABELS } from "./control-center/constants.ts";
import { AFFECTED_FEATURE_NAMES, PAGE_PART_NAMES, ROUTE_NAMES } from "./control-center/page-part-names.ts";
import { buildAppearanceRows, buildFilterRows, buildLayoutRows } from "./control-center/sections/reading.ts";
import { buildPresetRows } from "./control-center/sections/presets.ts";
import {
  deferredGroupFor,
  getDeferredSectionBuilder,
  loadDeferredSectionGroup,
  type DeferredSectionGroup,
  type DeferredSectionId
} from "./control-center/deferred-sections.ts";
import type {
  DraftCommit,
  DraftRollback,
  LineProblem,
  LocalizedCopy,
  PanelContext,
  PanelState,
  RowCommitMode
} from "./control-center/panel-context.ts";
import {
  asQuestion,
  hasTranslation,
  isolateHandles,
  labelled,
  localeDirection,
  separateParts,
  translateText
} from "../platform/i18n.ts";
import { loadTranslations, translationsReady } from "../platform/i18n-load.ts";
import {
  CONTROL_CENTER_SECTION_MANIFEST,
  type ControlCenterSectionId,
  type SectionIcon
} from "./control-center/section-manifest.ts";
import type { RuleProblem } from "../features/filtering/rule-problem.ts";
import type { RetentionPolicy } from "../features/export/jobs.ts";
import type { ExportRecord } from "../features/export/types.ts";
import type { WaczSigningStatus } from "../features/export/wacz-signing.ts";
import type { BookmarkInput, BookmarkRecord } from "../features/library/bookmarks.ts";
import type { OfflineQueryHit } from "../features/library/query-model.ts";
import type {
  UnderTheHoodParseResult,
  UnderTheHoodStatus
} from "../features/library/under-the-hood.ts";
import type { RuleSetImportMode, RuleSetImportPlan, RuleSetImportPreview } from "../features/filtering/rules.ts";

/**
 * Stamped in by `tools/build.mjs` so a reload shows at a glance which build is running.
 * Both artifacts get it: the extension could read `chrome.runtime.getManifest()`, but the
 * userscript has no such API, and one define keeps the two in step.
 */
declare const __AVIARY_VERSION__: string;

const AVIARY_VERSION = typeof __AVIARY_VERSION__ === "undefined" ? "dev" : __AVIARY_VERSION__;
const MORE_TOOLS_GROUP = "More tools";


import type { DiagnosticEvent } from "../platform/diagnostics.ts";
import type { PerformanceMetricsSnapshot } from "../platform/performance-diagnostics.ts";
import type { StorageStatus } from "../platform/storage.ts";
import type { DurableStorageBreakdown } from "../platform/durable-storage.ts";
import type { MediaBatchPreview } from "../features/media/batch-downloader.ts";
import type { LegacyAdoptionResult, ProfileStatus } from "../platform/profile.ts";
import type { LibraryBackupPreview, LibraryBackupRestoreResult } from "../features/core/library-backup.ts";
import type { IntegrationUsageStatus } from "../features/integrations/usage.ts";
import type { ExportAudienceSummary } from "../features/export/audience.ts";
import type { CaptureHealth } from "../features/export/capture-health.ts";
import type { BisectStatus, BisectVerdict } from "../features/core/feature-bisect.ts";
import type { SwitchedOffFeature } from "../extension/broken-features.ts";
import {
  defaultAccountCleanupCategories,
  defaultAccountCleanupKeepRules,
  normalizeAccountCleanupKeepRules,
  type AccountCleanupCommandResult,
  type AccountCleanupStartOptions,
  type AccountCleanupStatus
} from "../features/account-cleanup/state.ts";

export interface MediaStatus {
  historySize: number;
  historyMatches: {
    identity: number;
    exact: number;
    perceptual: number;
  };
  lastHistoryMatch: "identity" | "exact" | "perceptual" | null;
  qualityReceipts?: {
    original: number;
    fallback: number;
    bestDirect: number;
    /** Put together on this machine from X's adaptive streams by the optional helper. */
    remux: number;
    unknown: number;
  };
  completed: number;
  failed: number;
  opened?: number;
  duplicate: number;
  running: number;
  queued?: number;
  paused?: number;
  cancelled?: number;
  batch?: {
    id: string;
    status: "running" | "paused" | "cancelling";
    total: number;
    enqueued: number;
    downloaded: number;
    started: number;
    opened: number;
    duplicate: number;
    failed: number;
  };
}

export interface ExportStatus {
  jobCount: number;
  knownQueries: number;
  audience?: ExportAudienceSummary;
  /** How complete the latest posts read from X are, leaving imported archives out. */
  captures?: CaptureHealth;
  jobs?: Array<{
    jobId: string;
    status: "queued" | "running" | "paused" | "cancelled" | "failed" | "completed";
    recordCount: number;
    surface: string;
    startedAt: string;
    error?: string;
  }>;
}

export interface ExportResultSummary {
  records: number;
  filename: string;
  /** How many ZIPs the run produced; more than one when media.zipChunkSize split it. */
  files?: number;
  audience?: ExportAudienceSummary;
}

export interface StandaloneHtmlSnapshotSummary {
  records: number;
  includedRecords: number;
  excludedRecords: number;
  inlinedMedia: number;
  omittedMedia: number;
  filename: string;
}

export interface CapturedThreadResultSummary {
  records: number;
  threads: number;
  filename: string;
}

export type { IntegrationUsageStatus };

export interface ArchiveImportStatus {
  jobs: Array<{
    jobId: string;
    filename: string;
    status: "queued" | "running" | "paused" | "cancelled" | "failed" | "completed";
    filesParsed: number;
    recordCount: number;
    warningCount: number;
    errorCount: number;
    error?: string;
  }>;
}

export interface SelectorHealthStatus {
  enabled: boolean;
  route: string;
  state: "healthy" | "degraded";
  required: number;
  requiredMatched: number;
  optional: number;
  optionalMatched: number;
  missingRequired: string[];
  optionalMissing: string[];
  fallbackMatches: Array<{ surface: string; selector: string }>;
  affectedFeatures: string[];
  surfaces: Array<{
    surface: string;
    feature: string;
    relevance: "required" | "optional" | "inapplicable";
    healthy: boolean;
    matched: "stable" | "fallback" | "missing";
    matchedSelector: string | null;
  }>;
  lastTransition: {
    at: string;
    from: "healthy" | "degraded" | null;
    to: "healthy" | "degraded";
    route: string;
  } | null;
  adObservations: {
    lastObservedAt: string | null;
    lastRoute: string | null;
    counts: {
      native: number;
      trend: number;
      housePromo: number;
      video: number;
    };
    retained: number;
    missingContracts: Array<"native" | "trend" | "housePromo" | "video">;
    degradedReason: string | null;
  };
}

export interface ControlCenterOptions {
  settings: AviarySettings;
  diagnostics: () => DiagnosticEvent[];
  getPerformanceMetrics?: () => PerformanceMetricsSnapshot;
  resetPerformanceMetrics?: () => void;
  getStorageStatus?: () => StorageStatus;
  /**
   * The measured library breakdown, or `null` where the backend cannot weigh itself.
   *
   * Read synchronously from a value the panel refreshes, because a row builder cannot await.
   * `undefined` means "not measured yet" and `null` means "this backend does not know"; the two
   * render differently on purpose.
   */
  getLibraryStorage?: () => DurableStorageBreakdown | null | undefined;
  onChange: () => Promise<void>;
  onError: (message: string, error: unknown) => void;
  /** A language's translations arrived, and what's on the page may still be in English. */
  onTranslated?: () => void;
  getProfileStatus?: () => ProfileStatus;
  createProfile?: (label: string) => Promise<{ ok: boolean; error?: string }>;
  switchProfile?: (profileId: string) => Promise<{ ok: boolean; error?: string }>;
  adoptLegacyProfileData?: () => Promise<LegacyAdoptionResult>;
  getMediaStatus?: () => MediaStatus;
  clearMediaHistory?: () => Promise<void>;
  exportMediaHistory?: (options: { from: string | null; to: string | null }) => Promise<{
    records: number;
    files: number;
    filenames: string[];
  }>;
  getExportStatus?: () => ExportStatus;
  pauseExportJob?: (jobId: string) => Promise<{ ok: boolean; error?: string }>;
  resumeExportJob?: (jobId: string) => Promise<{ ok: boolean; error?: string }>;
  cancelExportJob?: (jobId: string) => Promise<{ ok: boolean; error?: string }>;
  runExport?: () => Promise<ExportResultSummary>;
  exportStandaloneHtml?: () => Promise<StandaloneHtmlSnapshotSummary>;
  rebuildThreads?: () => Promise<CapturedThreadResultSummary>;
  copyDiagnostics?: () => Promise<void>;
  copySelectorBreakReport?: () => Promise<void>;
  copyStructuralObservation?: () => Promise<void>;
  /** Only the extension: a userscript manager updates by itself. */
  canCheckForUpdates?: boolean;
  /** What the broken-feature list has switched off on this page. */
  switchedOffFeatures?: () => readonly SwitchedOffFeature[];
  exportSettings?: () => Promise<void>;
  /** `undefined` while it's being counted, `null` when the library couldn't be read. */
  getBackupStatus?: () => { lastAt: string | null; added: number; total: number } | null | undefined;
  exportLibraryBackup?: (
    options?: { includeCredentials?: boolean }
  ) => Promise<{ filename: string; collections: number; bytes: number }>;
  previewLibraryRestore?: (payload: string) => Promise<LibraryBackupPreview>;
  restoreLibraryBackup?: (
    payload: string,
    options: { dryRun: boolean; signal: AbortSignal; replaceSigningIdentity?: boolean }
  ) => Promise<LibraryBackupRestoreResult>;
  /** Restores Aviary's defaults without touching saved local collections. */
  resetSettings?: () => Promise<void>;
  importSettings?: (payload: string) => Promise<{ applied: boolean; warnings: string[]; errors: string[] }>;
  getAuditSize?: () => number;
  /**
   * Reports whether Aviary actually reached the page's own network layer, and what it has done
   * there. The counts matter as much as the toggle: an installed hook that never fires looks
   * exactly like a hook that does not work.
   */
  getPageHooks?: () => {
    reachable: boolean;
    reason: string;
    blockedBeacons: number;
    blockedAdRequests: number;
    hiddenPlacements: number;
    suppressedVideoAds: number;
    rewrittenPlaylists: number;
  };
  getSelectorHealth?: () => SelectorHealthStatus;
  clearAdObservations?: () => Promise<void>;
  clearSeenPosts?: () => Promise<void>;
  getCatchUpStatus?: () => { records: number; tracking: boolean };
  openCatchUp?: () => { count: number };
  getAdLabelLanguage?: () => { language: string; supported: boolean };
  getUserColors?: () => Record<string, string>;
  setUserColor?: (handle: string, color: string) => Promise<void>;
  exportFilterRules?: () => Promise<{ filename: string; rules: number }>;
  previewFilterRuleImport?: (
    payload: string,
    currentRules: readonly string[],
    currentSets?: readonly FilterRuleSet[]
  ) => RuleSetImportPreview;
  applyFilterRuleImport?: (payload: string, mode: RuleSetImportMode) => Promise<RuleSetImportPlan>;
  /** Switches a kept rule set on or off, or removes it, against the stored sets; resolves to them as stored. */
  changeFilterRuleSet?: (
    id: string,
    change: { enabled: boolean } | { remove: true }
  ) => Promise<{ sets: readonly FilterRuleSet[]; found: boolean }>;
  /** The lines of a rule list that won't run, checked as written whether or not filters are on. */
  checkFilterLines?: (
    kind: "rules" | "regex",
    lines: readonly string[]
  ) => ReadonlyArray<{ line: number; problem: RuleProblem }>;
  getExpiredFilterRules?: () => Array<{ title: string | null; source: string; expiredAt: number }>;
  /** Restarts every expired rule's own window from now. Resolves with how many were renewed. */
  renewFilterRules?: () => Promise<number>;
  getSavedDiagnostics?: () => { total: number; errors: number; newestAt: string | null };
  clearSavedDiagnostics?: () => Promise<void>;
  clearAuditLog?: () => Promise<void>;
  getRetentionPolicy?: () => RetentionPolicy;
  saveRetentionPolicy?: (policy: RetentionPolicy) => Promise<void>;
  getUserNotes?: () => Record<string, string>;
  setUserNote?: (handle: string, note: string) => Promise<void>;
  clearUserNotes?: () => Promise<void>;
  /** One line per X account whose muted-accounts list Aviary kept, newest first. */
  getMutedAccountLists?: () => Array<{ handle: string; count: number; capturedAt: string }>;
  /** Downloads that account's list as CSV. Null when nothing is kept for it any more. */
  exportMutedAccounts?: (handle: string) => Promise<{ records: number; filename: string } | null>;
  clearMutedAccounts?: (handle: string) => Promise<void>;
  getBookmarkStatus?: () => BookmarkStatus;
  exportBookmarks?: () => Promise<{ records: number; files: number; filenames: string[] }>;
  exportBookmarksForManagers?: () => Promise<{ records: number; files: number; filenames: string[] }>;
  getUnderTheHoodStatus?: () => UnderTheHoodStatus;
  importUnderTheHood?: (payload: string) => Promise<UnderTheHoodParseResult>;
  exportUnderTheHood?: () => Promise<{ filename: string; reports: number; bytes: number }>;
  searchBookmarks?: (query: string) => BookmarkRecord[];
  searchUnavailableCapturedPosts?: (query: string) => ExportRecord[];
  offlineSearch?: (query: string) => OfflineQueryHit[];
  /** Without `ask`, nothing is sent: it answers from the last question, or by words alone. */
  offlineSemanticSearch?: (query: string, ask: boolean) => Promise<OfflineQueryHit[]>;
  getCapturedMediaCount?: (query: string, filterKind?: "all" | "photo" | "video" | "thumbnail" | "audio" | "subtitle") => number;
  previewCapturedMediaBatch?: (
    query: string,
    filterKind?: "all" | "photo" | "video" | "thumbnail" | "audio" | "subtitle"
  ) => MediaBatchPreview;
  runCapturedMediaBatch?: (
    query: string,
    filterKind?: "all" | "photo" | "video" | "thumbnail" | "audio" | "subtitle",
    /** When present, only these preview ids are queued. */
    selectedIds?: readonly string[]
  ) => Promise<{
    total: number;
    downloaded: number;
    started: number;
    opened: number;
    duplicate: number;
    failed: number;
    cancelled?: boolean;
  }>;
  packageLibraryMediaZip?: (
    query: string,
    signal?: AbortSignal
  ) => Promise<{
    filename: string;
    packagedCount: number;
    failedCount: number;
    skippedOverLimitCount: number;
    totalBytes: number;
    cancelled: boolean;
  }>;
  updateBookmark?: (id: string, input: BookmarkInput) => Promise<BookmarkRecord | null>;
  removeBookmark?: (id: string) => Promise<boolean>;
  removeBookmarks?: (ids: readonly string[]) => Promise<number>;
  clearBookmarks?: () => Promise<void>;
  autoTagBookmarks?: (
    rawTags: string,
    mode: "on-device" | "byok",
    signal?: AbortSignal
  ) => Promise<{
    mode: "on-device" | "byok";
    processed: number;
    cappedFrom: number;
    applied: Array<{ id: string; addedTags: string[] }>;
    skippedConcurrent: string[];
    skippedMissing: string[];
    failed: number;
    stoppedReason: "refused" | "rate-limited" | "budget" | "cancelled" | null;
  }>;
  undoAutoTagBookmarks?: (
    batch: readonly { id: string; addedTags: readonly string[] }[]
  ) => Promise<{ reverted: number; tagsRemoved: number }>;
  isOnDeviceAutotagAvailable?: () => Promise<boolean>;
  listPresets?: () => Array<{
    id: string;
    label: string;
    description: string;
    highlights?: Array<{ label: string; value: string }>;
  }>;
  applyPreset?: (id: string) => Promise<{ applied: boolean; changes: string[] }>;
  listLocales?: () => Array<{ code: string; label: string; direction: "ltr" | "rtl" }>;
  setLocale?: (code: string) => Promise<void>;
  getCleanupQueueSize?: () => { total: number; queued: number; approved: number; skipped: number };
  enqueueCleanupReview?: () => Promise<{ added: number; protected: number }>;
  clearCleanupQueue?: () => Promise<void>;
  getAccountCleanupStatus?: () => AccountCleanupStatus;
  startAccountCleanup?: (
    options: AccountCleanupStartOptions
  ) => Promise<AccountCleanupCommandResult>;
  pauseAccountCleanup?: () => Promise<AccountCleanupCommandResult>;
  resumeAccountCleanup?: () => Promise<AccountCleanupCommandResult>;
  stopAccountCleanup?: () => Promise<AccountCleanupCommandResult>;
  /** Looks through the signed-in account's posts and replies for deleted ones that came back. */
  checkDeletedPostsAgain?: () => Promise<AccountCleanupCommandResult>;
  clearDeletedPostsRecord?: () => Promise<AccountCleanupCommandResult>;
  getCleanupArchiveIds?: (handle: string) => string[];
  openProfileMediaGallery?: (handle?: string) => { count: number; duplicates: number };
  pauseMediaBatch?: () => { ok: boolean; error?: string };
  resumeMediaBatch?: () => { ok: boolean; error?: string };
  cancelMediaBatch?: () => { ok: boolean; error?: string };
  resumePendingMediaJobs?: () => Promise<{
    total: number;
    downloaded: number;
    started: number;
    opened: number;
    duplicate: number;
    failed: number;
    cancelled: boolean;
  }>;
  retryFailedMediaJobs?: () => Promise<{
    total: number;
    downloaded: number;
    started: number;
    opened: number;
    duplicate: number;
    failed: number;
    cancelled: boolean;
  }>;
  runMediaBatch?: () => Promise<{
    total: number;
    downloaded: number;
    started: number;
    opened: number;
    duplicate: number;
    failed: number;
    cancelled?: boolean;
  }>;
  getIntegrationUsage?: () => IntegrationUsageStatus | undefined;
  clearIntegrationUsage?: () => Promise<void>;
  downloadWarc?: () => Promise<{ records: number }>;
  getWaczEstimate?: () => { records: number; estimatedBytes: number };
  downloadWacz?: (options?: {
    signal?: AbortSignal;
    onProgress?: (progress: number) => void;
  }) => Promise<{ records: number; bytes: number; filename: string }>;
  getWaczSigningStatus?: () => WaczSigningStatus;
  downloadSignedWacz?: (options?: {
    signal?: AbortSignal;
    onProgress?: (progress: number) => void;
  }) => Promise<{
    records: number;
    bytes: number;
    filename: string;
    fingerprint: string;
  }>;
  exportWaczSigningKey?: () => Promise<{ filename: string; fingerprint: string }>;
  replaceWaczSigningKey?: () => Promise<WaczSigningStatus>;
  exportToTarget?: (
    target: "clipboard-markdown" | "obsidian" | "notion" | "raw-json",
    options?: { onlyNew?: boolean }
  ) => Promise<{ target: string; records: number; copied?: boolean; onlyNew?: boolean; tracked?: boolean }>;
  /** Forgets which posts Obsidian exports held, so the next one holds every post. */
  forgetObsidianExports?: () => Promise<void>;
  crosspost?: (target: "bluesky" | "mastodon", options: { asThread: boolean }) => Promise<{ ok: boolean; url?: string; error?: string; posts?: number }>;
  listAria2Active?: () => Promise<Array<{ gid: string; status: string; totalLength: number; completedLength: number; path: string }>>;
  cancelAria2?: (gid: string) => Promise<{ ok: boolean; error?: string }>;
  recentIntegrationErrors?: () => Array<{ at: string; kind: string; message: string }>;
  rebuildSemanticIndex?: () => Promise<{
    added: number;
    skipped: number;
    errors: number;
    total: number;
    dropped: number;
    blocked?: number;
    failure?: string;
  }>;
  semanticSearchQuery?: (
    query: string
  ) => Promise<Array<{ tweetId: string | null; handle: string | null; text: string; score: number }>>;
  clearSemanticIndex?: () => Promise<void>;
  pingAria2?: () => Promise<{ ok: boolean; error?: string }>;
  getIntegrationStatus?: () => {
    aria2: { enabled: boolean; configured: boolean };
    ytDlp: { enabled: boolean; configured: boolean };
    bluesky: { enabled: boolean; configured: boolean };
    mastodon: { enabled: boolean; configured: boolean };
    ai: { enabled: boolean; configured: boolean };
    semanticSearch: { enabled: boolean; configured: boolean; indexed: number };
  };
  captureSnapshot?: (
    kind: "followers" | "following"
  ) => Promise<{ count: number; handle: string; reachedEnd: boolean } | null>;
  getSnapshotStatus?: () => { total: number; latestAt: string | null; latestKind: string | null; latestCount: number };
  diffLatestSnapshot?: (
    kind: "followers" | "following",
    handle: string
  ) => {
    onlyLater: number;
    onlyEarlier: number;
    renamed?: number;
    recycled?: number;
    inBoth: number;
    partial: boolean;
  } | null;
  clearSnapshots?: () => Promise<void>;
  importArchive?: (file: File) => Promise<{
    stopped?: "cancelled" | "paused";
    /** Set when the file wasn't an X archive but another export Aviary reads. */
    layout?: string;
    vintage?: "current" | "tweet-js" | "grailbird" | null;
    collectionsAbsent?: readonly string[];
    records: number;
    warnings: number;
    errors: number;
    recognizedFiles?: number;
    skippedFiles?: number;
    malformedFiles?: number;
    archiveLinksExpanded?: number;
    corpusLinksExpanded?: number;
    participantIdsResolved?: number;
    participantIdsUnresolved?: number;
  }>;
  getArchiveImportStatus?: () => ArchiveImportStatus;
  getArchiveLibraryStatus?: () => {
    hasImport: boolean;
    authoredPosts: number;
    likes: number;
    directMessages: number;
    media: number;
    followers: number;
    following: number;
    lists: number;
    /** The most entries any one of these lists keeps. Posts and likes have no such limit. */
    limit?: number;
    profile: number;
    account: number;
    repairs: {
      archiveLinksExpanded: number;
      corpusLinksExpanded: number;
      participantIdsResolved: number;
      participantIdsUnresolved: number;
    };
  };
  pauseArchiveImport?: (jobId: string) => Promise<{ ok: boolean; error?: string }>;
  resumeArchiveImport?: (jobId: string) => Promise<{ ok: boolean; error?: string }>;
  cancelArchiveImport?: (jobId: string) => Promise<{ ok: boolean; error?: string }>;
  retryArchiveImport?: (jobId: string) => Promise<{ ok: boolean; error?: string }>;
  searchArchive?: (
    query: string
  ) => Array<{ handle: string | null; tweetId: string | null; at?: string | null; text: string; score: number }>;
  downloadReport?: () => Promise<void>;
  /**
   * The feature bisect: turn features off in halves until the one breaking the page is named.
   * Absent when the host cannot reach the registry, in which case the Trust section says nothing
   * about it rather than offering an action that cannot run.
   */
  getBisectStatus?: () => BisectStatus;
  startBisect?: () => Promise<BisectStatus>;
  answerBisect?: (verdict: BisectVerdict) => Promise<BisectStatus>;
  cancelBisect?: () => Promise<BisectStatus>;
  describeBisect?: () => string;
  featureTitle?: (featureId: string) => string;
  getHiddenPostsStatus?: () => HiddenPostsStatus;
  undoLastHide?: () => Promise<{ restored: boolean; handle: string | null }>;
  unhidePost?: (key: string) => Promise<boolean>;
  clearHiddenPosts?: () => Promise<number>;
}

export interface HiddenPostSummary {
  key: string;
  handle: string | null;
  text: string;
  hiddenAt: string;
}

export interface HiddenPostsStatus {
  total: number;
  updatedAt: string | null;
  recent: HiddenPostSummary[];
}

export interface BookmarkStatus {
  total: number;
  due: number;
  tags: string[];
  folders: string[];
  mirrored?: number;
  limit?: number;
  /** Set once the limit has pushed saved posts out of the library. */
  trimmed?: { count: number; at: string } | null;
}

/** One entry in the settings rail: a heading group, a title, and the rows it owns. */
interface PanelSection {
  id: ControlCenterSectionId;
  title: string;
  group: string;
  summary: string;
  icon: SectionIcon;
  accent: string;
  build: () => HTMLElement[];
}

type DraftControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

interface DraftHooks {
  update(control: DraftControl, label: string, dirty: boolean): void;
  register(control: DraftControl, label: string, commit: () => DraftCommit): void;
  stage(change: () => Promise<void>): void;
  guard(): boolean;
}

/** English row labels are stable identifiers; visible group titles still pass through t(). */
const SECTION_GROUP_BREAKS: Record<string, Array<{ before: string; title: string; note?: string }>> = {
  presets: [
    { before: "Common tasks", title: "Common tasks" },
    { before: "Quiet Reader", title: "Ready-made setups" },
    { before: "Language", title: "This panel" }
  ],
  appearance: [
    { before: "Theme", title: "Look & layout" },
    { before: "Show view counts", title: "Post details" },
    { before: "High contrast", title: "Accessibility" },
    {
      before: "Posts CSS",
      title: "Custom CSS",
      note: "Your own styles for five parts of X. They stay on this device, and a bad rule can break the page, so try them off before you report a bug."
    }
  ],
  layout: [
    { before: "Ad-free mode", title: "Ad protection" },
    { before: "Hide right sidebar", title: "Page layout" },
    { before: "Open Following instead of For you", title: "Home timeline" },
    { before: "Expand long posts automatically", title: "Reading flow" },
    { before: "Focus mode", title: "Focus" },
    { before: "Hide navigation items", title: "Navigation" }
  ],
  filtering: [
    { before: "Enable filters", title: "Filters" },
    { before: "Filter rules", title: "Rules" },
    { before: "Premium / verified posts", title: "Content types" },
    { before: "Active on", title: "Where filters run" }
  ],
  catchup: [],
  hidden: [
    { before: "Hide dismissed posts", title: "Status" },
    { before: "Active on", title: "Where hiding applies" },
    { before: "Maximum remembered posts", title: "Stored posts" }
  ],
  performance: [{ before: "Pause video that scrolls out of view", title: "Playback" }],
  media: [
    { before: "Show download buttons", title: "On-post controls" },
    { before: "Filename template", title: "File naming" },
    { before: "Match visually similar images", title: "Duplicate matching" },
    { before: "Concurrent downloads", title: "Speed" },
    { before: "Download all visible media", title: "Download queue" },
    { before: "History entries", title: "Download history" }
  ],
  export: [
    { before: "Capture visible posts", title: "Capture and export" },
    { before: "Copy as Markdown", title: "Other formats" },
    { before: "Export formats", title: "What goes in the file" },
    { before: "Preservation archive", title: "Web archive" },
    { before: "Export status", title: "Jobs" },
    { before: "No export jobs yet", title: "Jobs" },
    { before: "Records per ZIP", title: "Limits" }
  ],
  library: [
    { before: "Search all local collections", title: "Search" },
    { before: "Local bookmarks", title: "Bookmarks" },
    { before: "Show the AI button on posts", title: "Post tools" },
    { before: "Composer snippets", title: "Writing tools" },
    { before: "Library storage", title: "Storage & reports" }
  ],
  account: [
    { before: "Run", title: "Review and run" }
  ],
  snapshots: [
    // Whichever of the two is drawn: the count, or the row that says how to make the first one.
    { before: "Snapshots stored", title: "Live snapshots" },
    { before: "No snapshots yet", title: "Live snapshots" },
    { before: "Imported collections", title: "Official archive" },
    { before: "Search captured records", title: "Search & reports" },
    {
      before: "Cleanup review queue",
      title: "Cleanup review",
      note: "A list to work through at your own pace. Nothing is deleted from here."
    }
  ],
  integrations: [
    { before: "Aria2 handoff", title: "Aria2 downloads" },
    { before: "Local yt-dlp handoff", title: "yt-dlp helper" },
    { before: "Bluesky crosspost", title: "Crossposting" },
    { before: "Use an AI provider", title: "AI provider" },
    { before: "Semantic search", title: "Search by meaning" },
    { before: "Integration status", title: "Status" },
    { before: "Recent integration errors", title: "Status" }
  ],
  backup: [
    { before: "Reset all preferences", title: "Preferences" },
    { before: "Last backup", title: "Library backup" },
    { before: "Keep a local action log", title: "Action log" }
  ],
  trust: [
    { before: "Storage", title: "Storage and profiles" },
    { before: "Local-only mode", title: "Privacy" },
    { before: "Monitor selector health", title: "How Aviary reads X" },
    { before: "Find the feature breaking this page", title: "Troubleshooting" },
    { before: "Panel language", title: "Language" }
  ]
};

/**
 * Settings that only matter while another one is on, by section: child label to parent label.
 * `section()` indents them and rests them while the parent is off, so a page never shows five
 * equal switches where one of them silently decides the other four.
 */
const SECTION_NESTING: Record<string, Record<string, string>> = {
  appearance: {
    "Hide reply counts": "Hide engagement counts",
    "Hide repost counts": "Hide engagement counts",
    "Hide like counts": "Hide engagement counts",
    "Hide view counts": "Hide engagement counts"
  },
  layout: {
    "Refuse X's ad logging call": "Ad-free mode",
    "Reading hours start": "Focus mode",
    "Reading hours end": "Focus mode",
    "Show the marker on": "Show read marker"
  },
  filtering: {
    "Dim seen posts on": "Dim posts you have already seen",
    "Engagement measured in": "Low-engagement posts",
    "Minimum engagement": "Low-engagement posts"
  },
  media: {
    "Show Copy media links": "Show download buttons"
  },
  hidden: {
    "Show hide buttons": "Hide dismissed posts"
  },
  integrations: {
    "Aria2 endpoint": "Aria2 handoff",
    "Aria2 RPC secret": "Aria2 handoff",
    "Hand off files larger than (MB)": "Aria2 handoff",
    "yt-dlp helper endpoint": "Local yt-dlp handoff",
    "yt-dlp helper secret": "Local yt-dlp handoff",
    "Bluesky service URL": "Bluesky crosspost",
    "Bluesky handle": "Bluesky crosspost",
    "Bluesky app password": "Bluesky crosspost",
    "Mastodon instance": "Mastodon crosspost",
    "Mastodon access token": "Mastodon crosspost",
    "Mastodon post visibility": "Mastodon crosspost",
    "Test Aria2 connection": "Aria2 handoff",
    "AI provider": "Use an AI provider",
    "AI model": "Use an AI provider",
    "AI endpoint (optional)": "Use an AI provider",
    "AI API key": "Use an AI provider",
    "Largest AI request (KB)": "Use an AI provider",
    "AI daily limit (KB)": "Use an AI provider",
    "Embedding endpoint": "Semantic search",
    "Embedding model": "Semantic search",
    "Embedding API key": "Semantic search",
    "Largest record to embed (KB)": "Semantic search",
    "Embedding daily limit (KB)": "Semantic search"
  }
};

/** Fields whose value is a rule, a pattern, a template or a stylesheet rather than prose. */
const CODE_FIELDS = new Set([
  "Filter rules",
  "Regex rules",
  "Filename template",
  "Import settings (JSON)",
  "Posts CSS",
  "Media actions CSS",
  "Navigation CSS",
  "Sidebar CSS",
  "Composer CSS"
]);

/** The one thing each of these pages is for. Everything else on them stays quiet. */
const PRIMARY_ACTIONS = new Set(["Download all visible media", "Export visible posts"]);

/**
 * What an action row's button says. The row title already names the whole action, so repeating it
 * on the button only made the button wrap; the full title stays as its accessible name. A label
 * missing here is short enough to be its own button.
 */
const ACTION_BUTTON_LABELS: Record<string, string> = {
  "Move older data here": "Move",
  "Cancel archive import": "Cancel",
  "Cancel export job": "Cancel",
  "Cancel restore": "Cancel",
  "Capture followers from this view": "Capture",
  "Capture following from this view": "Capture",
  "Clear AI and embedding usage": "Clear",
  "Clear all account notes": "Clear",
  "Clear all snapshots": "Clear",
  "Clear action log": "Clear",
  "Clear cleanup queue": "Clear",
  "Clear download history": "Clear",
  "Clear hidden posts": "Clear",
  "Clear local bookmarks": "Clear",
  "Clear saved warnings": "Clear",
  "Clear semantic index": "Clear",
  "Clear the result": "Clear",
  "Copy as Markdown": "Copy",
  "Copy diagnostics": "Copy",
  "Copy page structure": "Copy",
  "Post to Bluesky": "Post",
  "Post to Mastodon": "Post",
  "Download all visible media": "Download all",
  "Download captured audio": "Download",
  "Download captured captions": "Download",
  "Download Markdown report": "Download",
  "Preview this restore": "Check",
  "Add cleanup candidates": "Add",
  "Export backup including credentials": "Export",
  "Export for bookmark managers": "Export",
  "Export full library backup": "Export",
  "Export local bookmarks": "Export",
  "Export saved Under the Hood reports": "Export",
  "Export settings": "Export",
  "Export standalone HTML snapshot": "Export",
  "Export visible posts": "Export",
  "Find the feature breaking this page": "Start",
  "Forget seen posts": "Forget",
  "Open catch-up digest": "Open",
  "Open profile media gallery": "Open",
  "Pause archive import": "Pause",
  "Pause export job": "Pause",
  "Rebuild captured threads": "Rebuild",
  "Rebuild semantic index": "Rebuild",
  "Renew expired rules": "Renew",
  "Reset ad observations": "Reset",
  "Reset all preferences": "Reset",
  "Reset performance metrics": "Reset",
  "Restore this library backup": "Restore",
  "Resume archive import": "Resume",
  "Resume export job": "Resume",
  "Resume queued media": "Resume",
  "Retry archive import": "Retry",
  "Retry failed media": "Retry",
  "Retry loading section": "Retry",
  "Save Notion Markdown": "Save",
  "Save new posts for Obsidian": "Save new",
  "Save Obsidian Markdown": "Save",
  "Save records JSON": "Save",
  "Search again": "Search",
  "Start Obsidian exports over": "Start over",
  "Stop the search": "Stop",
  "Switched off for now": "Turn on anyway",
  "Test Aria2 connection": "Test",
  "Undo last hide": "Undo"
};

export interface ControlCenterHandle {
  destroy(): void;
  close(): void;
  refresh(): void;
  openSelectorHealth(): void;
  /** Opens a page, and puts the focus on one of its rows when that row's label is given. */
  openSection(sectionId: string, row?: string, options?: { libraryQuery?: string }): void;
}

export function mountControlCenter(options: ControlCenterOptions): ControlCenterHandle {
  const existing = document.getElementById("av-control-center");
  existing?.remove();
  document.getElementById("av-control-center-nav")?.remove();

  // Set before any chrome is built, so the header is localized on the very first paint.
  panelLocale = options.settings.i18n.locale;
  resetCoverageTally();

  const host = document.createElement("div");
  host.id = "av-control-center";
  host.dataset.avOwned = "true";
  host.dir = localeDirection(panelLocale);
  document.documentElement.append(host);

  const shadow = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = CONTROL_CENTER_CSS;

  const shell = el("div", "av-shell");
  const launcher = button("Aviary", "av-launcher");
  launcher.type = "button";
  launcher.setAttribute("aria-expanded", "false");
  launcher.setAttribute("aria-controls", "av-control-panel");
  launcher.setAttribute("aria-haspopup", "dialog");
  // Avoid a bottom-corner flash while the current X navigation is being discovered.
  launcher.hidden = true;

  const navLauncherHost = document.createElement("div");
  navLauncherHost.id = "av-control-center-nav";
  navLauncherHost.dataset.avOwned = "true";
  navLauncherHost.dir = localeDirection(panelLocale);
  const navLauncherShadow = navLauncherHost.attachShadow({ mode: "open" });
  const navLauncherStyle = document.createElement("style");
  navLauncherStyle.textContent = NAV_LAUNCHER_CSS;
  const navLauncher = document.createElement("button");
  navLauncher.type = "button";
  navLauncher.className = "av-nav-launcher";
  navLauncher.setAttribute("aria-expanded", "false");
  navLauncher.setAttribute("aria-haspopup", "dialog");
  navLauncher.setAttribute("aria-label", t("Aviary settings"));
  const navLauncherLabel = appendNavLauncherContent(navLauncher, t("Aviary"));
  navLauncherShadow.append(navLauncherStyle, navLauncher);

  const overlay = el("div", "av-overlay");
  overlay.setAttribute("aria-hidden", "true");
  // The wrapper remains the accessibility state marker used by the surrounding X chrome. The
  // dialog itself owns the native top layer and light-dismiss behavior.
  overlay.toggleAttribute("inert", true);

  const panel = el("section", "av-panel");
  panel.id = "av-control-panel";
  panel.setAttribute("popover", "auto");
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", t("Aviary settings"));
  panel.setAttribute("aria-modal", "true");
  panel.tabIndex = -1;

  const header = el("header", "av-panel-header");
  const titleWrap = el("div", "av-title-wrap");
  const titleRow = el("div", "av-title-row");
  const title = el("h2", "av-title", t("Aviary settings"));
  title.id = "av-control-title";
  panel.setAttribute("aria-labelledby", title.id);
  // Data, not copy: never routed through t(), and never counted against locale coverage.
  const version = el("span", "av-version", `v${AVIARY_VERSION}`);
  titleRow.append(title, version);
  const subtitle = el("p", "av-subtitle", t("Quieter X. Local data."));
  titleWrap.append(titleRow, subtitle);

  const close = button("Close", "av-button av-button-secondary");
  close.type = "button";

  const status = el("div", "av-status", t("Saved locally"));
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  status.dataset.state = "saved";
  host.dataset.avSaveState = "saved";

  const transactionBar = el("footer", "av-transaction-bar");
  const transactionStatus = el("div", "av-transaction-status");
  const transactionActions = el("div", "av-transaction-actions");
  const revertDraftButton = button("Revert", "av-button av-button-secondary av-transaction-revert");
  revertDraftButton.type = "button";
  revertDraftButton.disabled = true;
  const saveDraftButton = button("Save", "av-button av-button-primary av-transaction-save");
  saveDraftButton.type = "button";
  saveDraftButton.disabled = true;
  transactionActions.append(revertDraftButton, saveDraftButton);
  const transactionHint = el(
    "span",
    "av-transaction-hint",
    t("Switches and fields wait for Save. Buttons run right away.")
  );
  transactionStatus.append(status, transactionHint);
  transactionBar.append(transactionStatus, transactionActions);

  /**
   * The search field lives in the chrome rather than the body. `render()` replaces the body
   * wholesale, so a field inside it would lose focus and its caret on every keystroke; keeping
   * it out here means typing survives a re-render with no restoration logic at all.
   */
  const searchBar = el("div", "av-searchbar");
  const search = document.createElement("input");
  search.type = "search";
  search.className = "av-search-input";
  search.placeholder = t("Search ads, downloads, filters, and more");
  search.setAttribute("aria-label", t("Search settings"));
  search.spellcheck = false;
  searchBar.append(searchIcon(), search);
  header.append(titleWrap, searchBar, close);

  const body = el("div", "av-panel-body");
  panel.append(header, body, transactionBar);
  overlay.append(panel);
  shell.append(launcher, overlay);
  shadow.append(style, shell);

  let open = false;
  let dirtyWhileBusy = false;
  /** Which section the content pane is showing. Survives a re-render via the closure. */
  let activeSectionId = "presets";
  /** Specialist destinations stay one click away without making the first view feel like a sitemap. */
  let moreToolsExpanded = false;
  /** Non-empty means the content pane shows matches from every section instead of one. */
  let searchQuery = "";
  /** Search, backup, and restore state survives section rebuilds and settings saves. */
  const savedAccountCleanup = options.getAccountCleanupStatus?.().run?.settings;
  const panelState: PanelState = {
    bookmarkQuery: "",
    bookmarkReviewHandleless: false,
    bookmarksOpen: new Set<string>(),
    bookmarkFilterUnavailable: false,
    libraryQuery: "",
    unifiedSemantic: false,
    meaningQuestion: null,
    localOnlyHeldOffBy: new Set(),
    localOnlySwitch: null,
    pendingFilterRuleImport: "",
    pendingFilterRulePreview: null,
    pendingLibraryBackupPayload: null,
    pendingLibraryBackupPreview: null,
    libraryRestoreRunning: false,
    libraryRestoreAbort: null,
    accountCleanupCategories: savedAccountCleanup
      ? { ...savedAccountCleanup.categories }
      : defaultAccountCleanupCategories(),
    accountCleanupPacing: savedAccountCleanup?.pacing ?? "balanced",
    accountCleanupMaxActions: savedAccountCleanup?.maxActions ?? 0,
    accountCleanupArchiveBeforeDelete: savedAccountCleanup?.archiveBeforeDelete ?? true,
    accountCleanupKeepRules: savedAccountCleanup?.keepRules
      ? normalizeAccountCleanupKeepRules(savedAccountCleanup.keepRules)
      : defaultAccountCleanupKeepRules(),
    accountCleanupKeepListDraft: null,
    accountCleanupAdvancedOpen: false
  };
  const draftSettings = cloneSettings(options.settings);
  const panelOptions: ControlCenterOptions = { ...options, settings: draftSettings };
  const dirtyControls = new Set<DraftControl>();
  const draftCommits = new Map<DraftControl, { label: string; commit: () => DraftCommit }>();
  let stagingDepth = 0;
  let transactionSaving = false;
  let closeWarned = false;
  let lastDraftMessage = "Saved locally";
  let lastDraftMessageValues: Record<string, string | number> | null = null;
  /** What was keeping Local-only mode off at the last save, for Revert to go back to. */
  let heldOffWhenSaved = new Set<string>();
  let lastChangedLabel: string | null = null;
  /** English source of whatever the status line shows, so a locale change can re-translate it. */
  let lastStatusEnglish = "Saved locally";
  let lastStatusValues: Record<string, string | number> = {};
  let bodyWasInert = false;
  let focusTrapAttached = false;
  let mountedPrimaryNav: HTMLElement | null = null;
  /** X's bottom bar while the button floats above it, so each page change needn't measure it again. */
  let bottomBar: HTMLElement | null = null;
  let launcherMountDestroyed = false;
  let launcherReconcileQueued = false;

  const syncNavLauncherLayout = (nav: HTMLElement): void => {
    const width = nav.getBoundingClientRect().width;
    navLauncherHost.dataset.avCompact = String(width > 0 && width < 120);
  };

  const navResizeObserver = typeof ResizeObserver === "undefined"
    ? undefined
    : new ResizeObserver(() => {
      const nav = bottomBar ?? mountedPrimaryNav;
      if (!nav?.isConnected) return;
      if (isBottomBar(nav) !== (nav === bottomBar)) {
        // X turned the menu into a bar or back, when the phone was turned or its styles arrived.
        bottomBar = null;
        reconcileLauncherMount();
      } else if (bottomBar) {
        floatAboveBar(launcher, bottomBar);
      } else {
        syncNavLauncherLayout(nav);
      }
    });

  const destroyLauncherMount = (): void => {
    if (launcherMountDestroyed) return;
    launcherMountDestroyed = true;
    launcherObserver?.disconnect();
    navResizeObserver?.disconnect();
    navLauncherHost.remove();
    mountedPrimaryNav = null;
  };

  const reconcileLauncherMount = (): void => {
    if (launcherMountDestroyed || !host.isConnected) return;
    const nav = findTabMenu();
    if (nav && nav === bottomBar) return;
    bottomBar = nav && isBottomBar(nav) ? nav : null;
    floatAboveBar(launcher, bottomBar);
    if (!nav || bottomBar) {
      navResizeObserver?.disconnect();
      navLauncherHost.remove();
      mountedPrimaryNav = null;
      launcher.hidden = false;
      if (bottomBar) navResizeObserver?.observe(bottomBar);
      return;
    }

    launcher.hidden = true;
    if (navLauncherHost.parentElement !== nav) {
      navResizeObserver?.disconnect();
      nav.append(navLauncherHost);
      mountedPrimaryNav = nav;
      navResizeObserver?.observe(nav);
    }
    syncNavLauncherLayout(nav);
  };

  const queueLauncherReconcile = (): void => {
    if (launcherReconcileQueued || launcherMountDestroyed) return;
    launcherReconcileQueued = true;
    queueMicrotask(() => {
      launcherReconcileQueued = false;
      reconcileLauncherMount();
    });
  };

  const launcherObserver = new MutationObserver(() => {
    if (!host.isConnected) {
      destroyLauncherMount();
      return;
    }
    if (!navLauncherHost.isConnected) queueLauncherReconcile();
  });
  launcherObserver.observe(document.documentElement, { childList: true, subtree: true });

  const launcherForFocus = (): HTMLButtonElement =>
    navLauncherHost.isConnected ? navLauncher : launcher;

  const selectorHealthDegraded = (): boolean => {
    try {
      const health = options.getSelectorHealth?.();
      return Boolean(health?.enabled && health.missingRequired.length > 0);
    } catch {
      return false;
    }
  };

  const syncSelectorHealthIndicator = (): void => {
    const degraded = selectorHealthDegraded();
    const state = degraded ? "degraded" : "healthy";
    host.dataset.avSelectorHealth = state;
    navLauncherHost.dataset.avSelectorHealth = state;
    launcher.dataset.avSelectorHealth = state;
    navLauncher.dataset.avSelectorHealth = state;
    const baseLabel = t("Aviary settings");
    const label = degraded ? `${baseLabel}: ${t("Selector health")}` : baseLabel;
    launcher.setAttribute("aria-label", label);
    navLauncher.setAttribute("aria-label", label);
  };

  const modalFocusables = (): HTMLElement[] =>
    Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((node) => {
      if (node.hasAttribute("disabled") || node.getAttribute("aria-hidden") === "true") {
        return false;
      }
      return node.getClientRects().length > 0;
    });

  const handlePanelKeyDown = (event: KeyboardEvent): void => {
    if (!open) return;
    if (event.key !== "Tab") return;

    const focusables = modalFocusables();
    if (focusables.length === 0) {
      event.preventDefault();
      panel.focus({ preventScroll: true });
      return;
    }

    const active = shadow.activeElement as HTMLElement | null;
    const index = active ? focusables.indexOf(active) : -1;
    if (event.shiftKey && (active === panel || index <= 0)) {
      event.preventDefault();
      focusables[focusables.length - 1]!.focus({ preventScroll: true });
    } else if (!event.shiftKey && (active === panel || index === focusables.length - 1 || index < 0)) {
      event.preventDefault();
      focusables[0]!.focus({ preventScroll: true });
    }
  };

  const handleModalFocusIn = (event: FocusEvent): void => {
    if (!open) return;
    const target = event.target;
    // Document-level focus events are retargeted to the shadow host. Use the composed path so
    // focusing a rebuilt action inside the modal is not mistaken for focus leaving the dialog.
    if (event.composedPath().includes(panel) || (target instanceof Node && panel.contains(target))) return;
    event.stopPropagation();
    panel.focus({ preventScroll: true });
  };

  panel.addEventListener("keydown", handlePanelKeyDown);
  type NativePopover = HTMLElement & {
    showPopover?: () => void;
    hidePopover?: () => void;
  };
  const nativePanel = panel as NativePopover;
  const setOpen = (value: boolean, fromNative = false): void => {
    if (open === value) {
      if (value) panel.focus({ preventScroll: true });
      return;
    }
    open = value;
    if (open && selectorHealthDegraded()) {
      activeSectionId = "trust";
      moreToolsExpanded = true;
    }
    launcher.setAttribute("aria-expanded", String(open));
    navLauncher.setAttribute("aria-expanded", String(open));
    overlay.setAttribute("aria-hidden", String(!open));
    const firstRunNotice = document.getElementById("av-first-run");
    if (firstRunNotice) firstRunNotice.hidden = open;
    // The panel's own `:not(:popover-open)` rule hides it; `inert` is what keeps the closed
    // panel's ~137 controls out of the tab order rather than merely invisible.
    overlay.toggleAttribute("inert", !open);
    panel.toggleAttribute("inert", !open);
    if (!fromNative) {
      try {
        if (open) nativePanel.showPopover?.();
        else nativePanel.hidePopover?.();
      } catch {
        // Both manifest floors ship the Popover API, and an engine without it drops the
        // `:not(:popover-open)` rule at parse time, so the authored display applies and the panel
        // works. The only shape this covers is a host that has the selector but not the methods,
        // which no shipping engine does -- and that shape is the bad one: the rule would hide the
        // panel while `inert` is on <body> and focus is inside, leaving nothing visible and no way
        // out. The class is what makes that state recoverable rather than a lockout.
        panel.classList.toggle("av-popover-unavailable", open);
      }
    }
    if (open) {
      closeWarned = false;
      bodyWasInert = document.body?.hasAttribute("inert") ?? false;
      document.body?.setAttribute("inert", "");
      document.addEventListener("focusin", handleModalFocusIn, true);
      focusTrapAttached = true;
      // Repaint anything that went stale while the panel was closed.
      if (dirtyWhileBusy && !transactionDirty() && !transactionSaving) {
        dirtyWhileBusy = false;
        render();
      }
      if (selectorHealthDegraded() && !transactionDirty() && !transactionSaving) {
        activeSectionId = "trust";
        render();
      }
      panel.focus({ preventScroll: true });
    } else {
      closeWarned = false;
      if (activeRenderCleanups.size > 0) {
        runRenderCleanups();
        dirtyWhileBusy = true;
      }
      if (document.body) {
        if (bodyWasInert) document.body.setAttribute("inert", "");
        else document.body.removeAttribute("inert");
      }
      if (focusTrapAttached) {
        document.removeEventListener("focusin", handleModalFocusIn, true);
        focusTrapAttached = false;
      }
      launcherForFocus().focus({ preventScroll: true });
    }
  };

  panel.addEventListener("toggle", (event) => {
    const nextState = (event as Event & { newState?: string }).newState === "open";
    if (!nextState && open && transactionDirty() && !closeWarned) {
      closeWarned = true;
      holdDirtyDraft();
      try {
        (panel as HTMLElement & { showPopover?: () => void }).showPopover?.();
      } catch {
        // Keep open state if the host lacks popover re-show support.
      }
      return;
    }
    if (nextState !== open) {
      setOpen(nextState, true);
    }
  });

  /**
   * A rebuild replaces every row, which destroys half-typed input and moves focus. Page
   * mutations must never do that to someone mid-edit, so a refresh requested while the
   * panel is closed or focused is deferred until it is safe.
   */
  const transactionDirty = (): boolean => dirtyControls.size > 0;

  const updateTransactionButtons = (): void => {
    const disabled = !transactionDirty() || transactionSaving;
    saveDraftButton.disabled = disabled;
    revertDraftButton.disabled = disabled;
    // ARIA booleans are the strings "true"/"false"; an empty value falls back to the default, so
    // `toggleAttribute` here meant the save never announced itself as busy to assistive technology.
    if (transactionSaving) {
      transactionBar.setAttribute("aria-busy", "true");
    } else {
      transactionBar.removeAttribute("aria-busy");
    }
    host.dataset.avDraftState = transactionSaving ? "saving" : transactionDirty() ? "dirty" : "clean";
  };

  const isBusy = (): boolean => {
    if (transactionDirty() || transactionSaving) {
      return true;
    }
    const active = shadow.activeElement;
    if (!active) {
      return false;
    }
    return active !== panel;
  };

  const setStatus = (message: string): void => {
    lastStatusEnglish = message;
    lastStatusValues = {};
    status.textContent = t(message);
    status.dataset.state = statusState(message);
    host.dataset.avSaveState = status.dataset.state;
    updateTransactionButtons();
  };

  const setStatusCopy = (source: string, values: Record<string, string | number>): void => {
    lastStatusEnglish = source;
    lastStatusValues = { ...values };
    status.textContent = formatCopy(t(source), lastStatusValues);
    status.dataset.state = statusState(source);
    host.dataset.avSaveState = status.dataset.state;
    updateTransactionButtons();
  };

  const statusState = (source: string): "saved" | "dirty" | "saving" | "error" => {
    if (
      source === "Saving..." ||
      source.endsWith("…") ||
      source.endsWith("...") ||
      /…\s*\{percent\}%/.test(source)
    ) {
      return "saving";
    }
    if (source === "Unsaved changes" || source.startsWith("Save or revert")) return "dirty";
    if (/could not|couldn't|wasn't saved|failed|error|invalid/i.test(source)) return "error";
    return "saved";
  };

  const draftHooks: DraftHooks = {
    update(control, label, dirty) {
      closeWarned = false;
      if (dirty) {
        dirtyControls.add(control);
        lastChangedLabel = label;
      } else {
        dirtyControls.delete(control);
      }
      setStatus(transactionDirty() ? "Unsaved changes" : "Saved locally");
    },
    register(control, label, commit) {
      draftCommits.set(control, { label, commit });
    },
    stage(change) {
      stagingDepth += 1;
      void change()
        .catch((error: unknown) => {
          try {
            options.onError("Control Center could not stage settings", error);
          } catch {
            // A diagnostic sink cannot be allowed to strand the transaction controls.
          }
          setStatus("Couldn't save settings. Try again.");
        })
        .finally(() => {
          stagingDepth = Math.max(0, stagingDepth - 1);
          updateTransactionButtons();
        });
    },
    guard() {
      return holdDirtyDraft();
    }
  };

  const holdDirtyDraft = (): boolean => {
    if (!transactionDirty() && !transactionSaving) return false;
    setStatus("Save or revert your changes before leaving this section.");
    const firstDirty = [...dirtyControls].find((control) => control.isConnected);
    (firstDirty ?? saveDraftButton).focus({ preventScroll: true });
    return true;
  };

  /** Disabled buttons lose focus in Chromium, so remember the action row across a refresh. */
  let pendingActionFocus: string | null = null;
  let pendingActionLabel: string | null = null;

  /**
   * A row's identity across rebuilds: its section title, its label, and its position among the
   * focusable controls of that row. Every row is rebuilt from the same settings object in the
   * same order, so this survives a render even though the nodes do not.
   */
  const focusIdentity = (node: Element | null): string | null => {
    if (!node || !body.contains(node)) {
      return null;
    }
    const row = node.closest(".av-row");
    const sectionTitle = node.closest(".av-section")?.querySelector(".av-section-title")?.textContent ?? "";
    const label = row?.querySelector(".av-row-label")?.textContent ?? "";
    const scope: ParentNode = row ?? body;
    const index = Array.from(scope.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).indexOf(
      node as HTMLElement
    );
    if (label) {
      return `row|${sectionTitle}|${label}|${node.tagName}|${index}`;
    }
    return `path|${positionalPath(body, node)}`;
  };

  const findByIdentity = (identity: string): HTMLElement | null => {
    for (const candidate of Array.from(body.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))) {
      if (candidate.hidden) continue;
      if (focusIdentity(candidate) === identity) {
        return candidate;
      }
    }
    return null;
  };

  const findActionButton = (label: string): HTMLButtonElement | null => {
    return (
      Array.from(body.querySelectorAll<HTMLButtonElement>("button[data-av-action]")).find(
        (candidate) => candidate.dataset.avAction === label && !candidate.disabled
      ) ?? null
    );
  };

  const rememberActionFocus = (label: string, button: HTMLButtonElement): void => {
    pendingActionFocus = focusIdentity(button);
    pendingActionLabel = label;
  };

  /**
   * Hands focus back to the button that ran. Clearing a list leaves that button with nothing to do,
   * so it comes back disabled and can't take focus; the page's heading takes it instead of the page
   * behind the panel.
   */
  const settleActionFocus = (label: string, button: HTMLButtonElement): void => {
    if (pendingActionFocus && (!shadow.activeElement || shadow.activeElement === panel)) {
      const target = button.isConnected
        ? button
        : findByIdentity(pendingActionFocus) ?? (pendingActionLabel ? findActionButton(pendingActionLabel) : null);
      if (target && !(target as HTMLButtonElement).disabled) {
        target.focus({ preventScroll: true });
      } else {
        body.querySelector<HTMLElement>(".av-section-title")?.focus({ preventScroll: true });
      }
    }
    if (pendingActionLabel === label) {
      pendingActionFocus = null;
      pendingActionLabel = null;
    }
  };

  /**
   * All action rows share one rejection boundary. A handler may still catch an expected failure
   * itself when it has more useful copy, but a new action cannot leak an unhandled rejection or
   * leave its button disabled just because its first implementation forgot that boundary.
   */
  const actionRow = (
    label: string,
    description: LocalizedCopy,
    onClick: () => Promise<void>,
    failureMessage = "Action failed."
  ): HTMLElement =>
    buildActionRow(
      label,
      description,
      async () => {
        if (holdDirtyDraft()) return;
        await onClick();
      },
      (error) => {
        try {
          options.onError(`${label} failed`, error);
        } catch {
          // Error reporting is diagnostic plumbing; it must never create a second rejected action.
        }
        setStatus(failureMessage);
      },
      (button) => rememberActionFocus(label, button),
      (button) => settleActionFocus(label, button)
    );

  const activeRenderCleanups = new Set<() => void>();
  const runRenderCleanups = (): void => {
    for (const cleanup of activeRenderCleanups) {
      try {
        cleanup();
      } catch {
        // Best-effort cleanup across torn-down rows.
      }
    }
    activeRenderCleanups.clear();
  };
  const registerCleanup = (cleanup: () => void): void => {
    activeRenderCleanups.add(cleanup);
  };

  const confirmActionRow = (
    label: string,
    description: LocalizedCopy,
    onClick: () => Promise<void>,
    failureMessage = "Action failed."
  ): HTMLElement =>
    buildConfirmActionRow(
      label,
      description,
      () => holdDirtyDraft(),
      async () => {
        if (holdDirtyDraft()) return;
        await onClick();
      },
      (error) => {
        try {
          options.onError(`${label} failed`, error);
        } catch {
          // Error reporting is diagnostic plumbing; it must never create a second rejected action.
        }
        setStatus(failureMessage);
      },
      (button) => rememberActionFocus(label, button),
      (button) => settleActionFocus(label, button),
      registerCleanup
    );

  // The extension fetches the translation catalog on demand. This render shows English until it
  // lands, then paints again; one request per language, so a failed fetch can't loop.
  let translationsRequestedFor = "";
  const requestTranslations = (locale: string): void => {
    if (translationsReady(locale) || translationsRequestedFor === locale) {
      return;
    }
    translationsRequestedFor = locale;
    loadTranslations(locale).then(
      () => {
        if (!host.isConnected) return;
        render();
        options.onTranslated?.();
      },
      () => {
        setStatus("Couldn't load this language. Reload the page to try again.");
      }
    );
  };

  let renderedPage = "";

  const render = (): void => {
    runRenderCleanups();
    if (!transactionDirty()) {
      replaceSettings(draftSettings, options.settings);
      draftCommits.clear();
      dirtyWhileBusy = false;
    }
    // Every render replaces every row, so the caret has to be put back deliberately —
    // otherwise saving a setting drops focus to the document.
    const active = shadow.activeElement as HTMLElement | null;
    const activeNeedsActionFallback =
      !active ||
      active.hidden ||
      (active as HTMLButtonElement).disabled === true ||
      active.classList.contains("av-confirm-button") ||
      active.classList.contains("av-confirm-cancel");
    const identity = activeNeedsActionFallback
      ? pendingActionFocus ?? focusIdentity(active)
      : focusIdentity(active) ?? pendingActionFocus;
    const selection = captureSelection(active);
    // `body` is the grid that holds the rail and the content pane; it is `overflow: hidden` and
    // never scrolls, so reading its scrollTop restored nothing. Both children scroll, and both
    // are replaced below, so both have to be measured here and put back afterwards.
    const contentScrollTop = body.querySelector(".av-content")?.scrollTop ?? 0;
    const navScroll = body.querySelector(".av-nav");
    const navScrollTop = navScroll?.scrollTop ?? 0;
    const navScrollLeft = navScroll?.scrollLeft ?? 0;
    // Every dirty control is carried across the rebuild on the same row identity the focus restore
    // below already relies on, because the rebuild replaces the nodes `dirtyControls` points at.
    //
    // The two kinds need different handling. A registered control (text, secret, integer,
    // textarea) holds the typed value only on the node, so the value travels with it and its
    // rebuilt row re-registers the commit closure. A toggle or select already wrote itself into
    // `draftSettings` and its rebuilt row renders from there, so only its membership of the dirty
    // set has to be restored -- without that the transaction looks empty and the save is refused.
    const pendingDrafts = [...dirtyControls]
      .filter((control) => control.isConnected)
      .map((control) => ({
        identity: focusIdentity(control),
        value: control.value,
        registered: draftCommits.has(control)
      }))
      .filter(
        (entry): entry is { identity: string; value: string; registered: boolean } =>
          entry.identity !== null
      );
    // Anything that cannot be re-found below is genuinely gone; starting from empty is what stops a
    // detached node keeping the Save button lit over an edit that no longer exists.
    dirtyControls.clear();

    panelLocale = draftSettings.i18n.locale;
    requestTranslations(panelLocale);
    host.dir = localeDirection(panelLocale);
    resetCoverageTally();
    // Chrome is built once at mount, so a locale change has to repaint it explicitly.
    title.textContent = t("Aviary settings");
    subtitle.textContent = t("Quieter X. Local data.");
    close.textContent = t("Close");
    launcher.textContent = t("Aviary");
    navLauncherLabel.textContent = t("Aviary");
    navLauncher.setAttribute("aria-label", t("Aviary settings"));
    navLauncherHost.dir = localeDirection(panelLocale);
    panel.setAttribute("aria-label", t("Aviary settings"));
    // Chrome outside `body` survives the re-render, which is the point — but that also means
    // nothing repaints it on a locale change unless it is done here.
    search.placeholder = t("Search ads, downloads, filters, and more");
    search.setAttribute("aria-label", t("Search settings"));
    revertDraftButton.textContent = t("Revert");
    saveDraftButton.textContent = t("Save");
    transactionHint.textContent = t("Switches and fields wait for Save. Buttons run right away.");
    // The status line keeps its English source so a locale change can re-translate whatever it
    // is currently showing, rather than stranding the last toast in the previous language.
    status.textContent = formatCopy(t(lastStatusEnglish), lastStatusValues);

    // Mirrored onto the host because shadow content cannot see the page-level motion class.
    host.dataset.avMotion = prefersReducedMotion(draftSettings) ? "reduce" : "full";
    navLauncherHost.dataset.avMotion = host.dataset.avMotion;
    const colorMode = controlCenterColorMode(draftSettings);
    host.dataset.avColorMode = colorMode;
    navLauncherHost.dataset.avColorMode = colorMode;
    if (draftSettings.appearance.theme === "off") {
      delete host.dataset.avTheme;
      delete navLauncherHost.dataset.avTheme;
    } else {
      host.dataset.avTheme = draftSettings.appearance.theme;
      navLauncherHost.dataset.avTheme = draftSettings.appearance.theme;
    }
    host.dataset.avHighContrast = draftSettings.accessibility.highContrast ? "true" : "false";
    navLauncherHost.dataset.avHighContrast = host.dataset.avHighContrast;
    syncSelectorHealthIndicator();
    reconcileLauncherMount();
    const registry = sectionRegistry();
    if (!registry.some((entry) => entry.id === activeSectionId)) {
      activeSectionId = registry[0]?.id ?? "presets";
    }
    const activeEntry = registry.find((entry) => entry.id === activeSectionId) ?? registry[0];
    panel.style.setProperty(
      "--av-page-accent",
      activeEntry?.accent ?? (colorMode === "light" ? "rgb(0, 108, 114)" : "rgb(77, 211, 208)")
    );
    body.replaceChildren(buildNav(registry), buildContent(registry));

    // Filled after the body exists so the number counts the render that just happened,
    // including the rows drawn after this one.
    const coverage = body.querySelector(`.${COVERAGE_ROW_CLASS} .av-row-description`);
    if (coverage) {
      coverage.textContent = coverageSummary();
    }

    // Restored onto the freshly built panes, not the container: saving a setting halfway down a
    // long section used to throw the reader back to its first row. Another section or another
    // search is a new page, so it starts at its top.
    const pageShown = `${activeSectionId}|${searchQuery.trim()}`;
    const samePage = pageShown === renderedPage;
    renderedPage = pageShown;
    const content = body.querySelector(".av-content");
    if (content && samePage) content.scrollTop = contentScrollTop;
    const rail = body.querySelector<HTMLElement>(".av-nav");
    if (rail) {
      rail.scrollTop = navScrollTop;
      rail.scrollLeft = navScrollLeft;
      if (!samePage) revealActiveNavItem(rail);
    }
    for (const pending of pendingDrafts) {
      const control = findByIdentity(pending.identity) as DraftControl | null;
      if (!control) continue;
      // Only a registered control needs its value put back, and only onto a row that registered a
      // commit closure of its own -- re-finding a different kind of control at the same identity
      // would otherwise write a value the row does not mean.
      if (pending.registered) {
        if (!draftCommits.has(control)) continue;
        control.value = pending.value;
      }
      dirtyControls.add(control);
    }
    if (identity || pendingActionLabel) {
      const target = (identity ? findByIdentity(identity) : null) ?? (pendingActionLabel ? findActionButton(pendingActionLabel) : null);
      if (target && !(target as HTMLButtonElement).disabled) {
        target.focus({ preventScroll: true });
        restoreSelection(target, selection);
        pendingActionFocus = null;
        pendingActionLabel = null;
      }
    }
  };

  const openSection = (section: ControlCenterSectionId): void => {
    if (holdDirtyDraft()) return;
    activeSectionId = section;
    if (CONTROL_CENTER_SECTION_MANIFEST.find((entry) => entry.id === section)?.group === MORE_TOOLS_GROUP) {
      moreToolsExpanded = true;
    }
    searchQuery = "";
    search.value = "";
    render();
  };

  const panelContext: PanelContext = {
    options: panelOptions,
    settings: draftSettings,
    state: panelState,
    t,
    formatCopy,
    localizedCopy,
    setStatus,
    setStatusCopy,
    save: (message) => save(message),
    saveCopy: (source, values) => saveCopy(source, values),
    render,
    openSection: (section) => openSection(section),
    guardDraft: holdDirtyDraft,
    syncFieldValidity,
    registerCleanup,
    actionRow,
    confirmActionRow,
    restWhenEmpty,
    toggleRow: (label, description, checked, onChange) =>
      toggleRow(label, description, checked, onChange, draftHooks),
    selectRow: (label, value, rowOptions, onChange, description, translateOptions, mode) =>
      selectRow(label, value, rowOptions, onChange, description, translateOptions, draftHooks, mode),
    readonlyRow,
    emptyRow,
    dataRow,
    textInputRow: (label, description, value, onChange, mode, actionLabel) =>
      textInputRow(label, description, value, onChange, draftHooks, mode, actionLabel),
    secretInputRow: (label, description, value, onChange, mode) =>
      secretInputRow(label, description, value, onChange, draftHooks, mode),
    integerInputRow: (label, description, value, onChange, bounds, mode, actionLabel) =>
      integerInputRow(label, description, value, onChange, bounds, draftHooks, mode, actionLabel),
    checkLines,
    lineProblemList,
    textareaRow: (label, description, lines, onChange, actionLabel, mode, preserveLines) =>
      textareaRow(label, description, lines, onChange, actionLabel, draftHooks, mode, preserveLines),
    chipRow: (label, description, choices, selected, onChange, lastChoice) =>
      chipRow(label, description, choices, selected, onChange, draftHooks, lastChoice),
    surfaceRow: (label, description, selected, onChange, exclude) =>
      chipRow(
        label,
        description,
        FILTER_SURFACES.filter((surface) => !exclude?.includes(surface)).map((surface) => [
          surface,
          FILTER_SURFACE_LABELS[surface]
        ]),
        selected,
        onChange,
        draftHooks
      ),
    bookmarkField,
    splitBookmarkTags,
    toDatetimeLocal,
    fromDatetimeLocal,
    coerceReduceMotion,
    coerceFilterAction,
    coerceLayout,
    formatBytes,
    formatWhen,
    defaultAiEndpoint,
    isThemeId,
    el,
    button,
    presetIcon,
    coverageRow: () => coverageRow(),
    libraryStorage: () => options.getLibraryStorage?.(),
    storageHealthRow: () => storageHealthRow(),
    storageStatusRow: () => storageStatusRow(),
    beaconRows: () => beaconRows(),
    pageScopeReason: (code) => pageScopeReason(code),
    selectorHealthRows: () => selectorHealthRows(),
    selectorSummary: () => selectorSummary()
  };

  /**
   * The panel used to render all twelve sections into one column: 144 controls and roughly
   * nineteen screens of scrolling, with nothing to jump by. The registry lets the nav list the
   * sections and the content pane build only the one being looked at, so opening the panel
   * costs one section's worth of DOM instead of all of it.
   *
   * `group` is the heading a section sits under in the rail. Everyday reading controls come
   * first; the things most people touch once, if ever, sit under Advanced.
   */
  const panelSection = (id: ControlCenterSectionId, build: () => HTMLElement[]): PanelSection => {
    const metadata = CONTROL_CENTER_SECTION_MANIFEST.find((entry) => entry.id === id);
    if (!metadata) throw new Error(`Missing Control Center section metadata: ${id}`);
    const accent =
      controlCenterColorMode(draftSettings) === "light" ? "rgb(0, 108, 114)" : "rgb(77, 211, 208)";
    return { ...metadata, accent, build };
  };

  const sectionRegistry = (): PanelSection[] => [
    panelSection("presets", () => buildPresetRows(panelContext)),
    panelSection("appearance", () => buildAppearanceRows(panelContext)),
    panelSection("layout", () => buildLayoutRows(panelContext)),
    panelSection("filtering", () => buildFilterRows(panelContext)),
    panelSection("media", () => buildDeferredRows("media")),
    panelSection("library", () => buildDeferredRows("library")),
    panelSection("export", () => buildDeferredRows("export")),
    panelSection("account", () => buildDeferredRows("account")),
    panelSection("catchup", () => buildDeferredRows("catchup")),
    panelSection("hidden", () => buildDeferredRows("hidden")),
    panelSection("performance", () => buildDeferredRows("performance")),
    panelSection("snapshots", () => buildDeferredRows("snapshots")),
    panelSection("integrations", () => buildDeferredRows("integrations")),
    panelSection("backup", () => buildDeferredRows("backup")),
    panelSection("trust", () => buildDeferredRows("trust"))
  ];

  const deferredLoadFailed = new Set<DeferredSectionGroup>();
  const deferredLoadPending = new Set<DeferredSectionGroup>();
  const renderAfterDeferredLoad = (): void => {
    if (transactionDirty() || transactionSaving) {
      dirtyWhileBusy = true;
      return;
    }
    render();
  };
  const ensureDeferredGroup = (group: DeferredSectionGroup): void => {
    const probeId: DeferredSectionId = group === "data" ? "media" : "trust";
    if (getDeferredSectionBuilder(probeId) || deferredLoadPending.has(group)) return;
    deferredLoadPending.add(group);
    deferredLoadFailed.delete(group);
    void loadDeferredSectionGroup(group).then(
      () => {
        deferredLoadPending.delete(group);
        deferredLoadFailed.delete(group);
        renderAfterDeferredLoad();
      },
      (error: unknown) => {
        deferredLoadPending.delete(group);
        deferredLoadFailed.add(group);
        try {
          options.onError(`Control Center could not load ${group} sections`, error);
        } catch {
          // Keep the failure recoverable even without diagnostics.
        }
        renderAfterDeferredLoad();
      }
    );
  };

  const buildDeferredRows = (id: DeferredSectionId): HTMLElement[] => {
    const builder = getDeferredSectionBuilder(id);
    if (builder) return builder(panelContext);
    const group = deferredGroupFor(id);
    if (deferredLoadFailed.has(group)) {
      return [
        actionRow(
          "Retry loading section",
          "Couldn't load this section. Try again.",
          async () => {
            deferredLoadFailed.delete(group);
            ensureDeferredGroup(group);
            render();
          }
        )
      ];
    }
    ensureDeferredGroup(group);
    const loadingRow = readonlyRow("Loading", "Loading section…");
    loadingRow.setAttribute("role", "status");
    loadingRow.setAttribute("aria-busy", "true");
    return [loadingRow];
  };

  const buildNav = (registry: PanelSection[]): HTMLElement => {
    const nav = el("nav", "av-nav");
    nav.setAttribute("aria-label", t("Settings sections"));
    const moreToolsCount = registry.filter((entry) => entry.group === MORE_TOOLS_GROUP).length;

    let currentGroup = "";
    for (const entry of registry) {
      if (entry.group !== currentGroup) {
        currentGroup = entry.group;
        if (currentGroup === MORE_TOOLS_GROUP) {
          const groupToggle = el("button", "av-nav-group av-nav-group-toggle") as HTMLButtonElement;
          groupToggle.type = "button";
          groupToggle.setAttribute("aria-expanded", String(moreToolsExpanded));
          const count = el("span", "av-nav-group-count", String(moreToolsCount));
          groupToggle.append(el("span", "av-nav-group-label", t(MORE_TOOLS_GROUP)), count);
          groupToggle.addEventListener("click", () => {
            moreToolsExpanded = !moreToolsExpanded;
            if (moreToolsExpanded) ensureDeferredGroup("more");
            groupToggle.setAttribute("aria-expanded", String(moreToolsExpanded));
            for (const secondary of nav.querySelectorAll<HTMLElement>("[data-av-secondary='true']")) {
              secondary.hidden = !moreToolsExpanded;
            }
          });
          nav.append(groupToggle);
        } else {
          nav.append(el("p", "av-nav-group", t(currentGroup)));
        }
      }
      const item = el("button", "av-nav-item", t(entry.title)) as HTMLButtonElement;
      item.type = "button";
      item.dataset.avSection = entry.id;
      if (entry.group === MORE_TOOLS_GROUP) {
        item.dataset.avSecondary = "true";
        item.hidden = !moreToolsExpanded;
      }
      item.style.setProperty("--av-page-accent", entry.accent);
      const selected = searchQuery.trim().length === 0 && entry.id === activeSectionId;
      item.classList.toggle("is-active", selected);
      // Expose aria-current="true" on the active rail item and omit it on inactive items.
      if (selected) {
        item.setAttribute("aria-current", "true");
      } else {
        item.removeAttribute("aria-current");
      }
      item.addEventListener("click", () => {
        openSection(entry.id);
      });
      nav.append(item);
    }
    return nav;
  };

  /**
   * Builds one section's rows, and turns a builder that throws into a row saying so.
   *
   * `FeatureRegistry` has always isolated per-feature failures; the panel did not isolate
   * per-section ones. A builder that threw took the whole render with it, so the rail item
   * appeared to do nothing: `activeSectionId` had already moved, the previous section stayed on
   * screen, and the status line still read "Saved locally". A destination that cannot be reached
   * and does not say why is worse than one that is visibly broken.
   */
  const buildSection = (entry: PanelSection): HTMLElement => {
    try {
      return section(entry, entry.build());
    } catch (error) {
      try {
        options.onError(`Control Center could not draw the ${entry.title} section`, error);
      } catch {
        // A diagnostic sink must never be the reason the panel cannot report a broken section.
      }
      const message = error instanceof Error ? error.message : String(error);
      return section(entry, [
        dataRow(
          "This section couldn't be drawn",
          `${t("The rest of the panel still works. Reported to diagnostics.")} ${message}`
        )
      ]);
    }
  };

  const buildContent = (registry: PanelSection[]): HTMLElement => {
    const content = el("div", "av-content");
    // Trimmed, because `searchResults` matches on the trimmed needle: a query of only spaces
    // passed this gate with an empty needle, `includes("")` matched every row, and all fourteen
    // sections were built at once -- per keystroke, and with the rail's aria-current cleared.
    if (searchQuery.trim().length > 0) {
      content.append(...searchResults(registry));
      return content;
    }
    const entry = registry.find((candidate) => candidate.id === activeSectionId) ?? registry[0]!;
    content.append(buildSection(entry));
    return content;
  };

  /**
   * Case and accents folded away, so a query typed the way people actually type finds the row.
   *
   * Matching is over the *translated* row text, which is the right call and is not changing here:
   * a reader searches for what they can see. But without folding, `es` needed `tema` to find a row
   * labelled "Tema" and `busqueda` found nothing at all against "Búsqueda" -- and typing accents is
   * exactly what a search box is used to avoid.
   */
  const foldForSearch = (value: string): string =>
    value
      .trim()
      .toLowerCase()
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "");

  /**
   * Matching happens on the rendered row text rather than a separate keyword table, so a row
   * added later is searchable the moment it exists and a label edit cannot desynchronise from
   * its search terms. Sections are built once each here, which is the one render where paying
   * for the whole panel is the point.
   */
  const searchResults = (registry: PanelSection[]): HTMLElement[] => {
    ensureDeferredGroup("data");
    ensureDeferredGroup("more");
    const needle = foldForSearch(searchQuery);
    const out: HTMLElement[] = [];
    let matches = 0;

    for (const entry of registry) {
      let rows: HTMLElement[];
      try {
        rows = entry.build();
      } catch {
        // Reported when the section is opened; a search must not be the thing that surfaces it,
        // and must not stop at the first section that cannot be built.
        continue;
      }
      const hits = rows.filter((row) => foldForSearch(row.textContent ?? "").includes(needle));
      if (hits.length === 0) {
        continue;
      }
      matches += hits.length;
      out.push(section(entry, hits));
    }

    if (matches === 0) {
      const empty = el("div", "av-empty");
      empty.append(
        el("p", "av-empty-title", t("Nothing matches that search.")),
        el("p", "av-empty-hint", t("Try a shorter word, or pick a section on the left."))
      );
      return [empty];
    }
    return out;
  };











  const save = async (message: string): Promise<void> => {
    if (stagingDepth > 0 || transactionSaving) {
      lastDraftMessage = message;
      lastDraftMessageValues = null;
      return;
    }
    const liveBefore = cloneSettings(options.settings);
    setStatus("Saving...");
    try {
      replaceSettings(options.settings, draftSettings);
      await options.onChange();
      replaceSettings(draftSettings, options.settings);
      render();
      setStatus(message);
    } catch (error) {
      replaceSettings(options.settings, liveBefore);
      replaceSettings(draftSettings, liveBefore);
      try {
        options.onError("Control Center could not save settings", error);
      } catch {
        // Keep the action recoverable even if diagnostics are unavailable.
      }
      render();
      setStatus("Couldn't save settings. Try again.");
    }
  };

  const saveCopy = async (source: string, values: Record<string, string | number>): Promise<void> => {
    if (stagingDepth > 0 || transactionSaving) {
      lastDraftMessage = source;
      lastDraftMessageValues = { ...values };
      return;
    }
    const liveBefore = cloneSettings(options.settings);
    setStatus("Saving...");
    try {
      replaceSettings(options.settings, draftSettings);
      await options.onChange();
      replaceSettings(draftSettings, options.settings);
      render();
      setStatusCopy(source, values);
    } catch (error) {
      replaceSettings(options.settings, liveBefore);
      replaceSettings(draftSettings, liveBefore);
      try {
        options.onError("Control Center could not save settings", error);
      } catch {
        // Keep the action recoverable even if diagnostics are unavailable.
      }
      render();
      setStatus("Couldn't save settings. Try again.");
    }
  };

  const focusChangedRow = (label: string | null, scroll = false): void => {
    if (!label) return;
    const row = Array.from(body.querySelectorAll<HTMLElement>(".av-row")).find(
      (candidate) => candidate.dataset.avLabel === label
    );
    if (scroll) row?.scrollIntoView({ block: "center" });
    row?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR)?.focus({ preventScroll: true });
  };

  const commitDraft = async (): Promise<void> => {
    if (!transactionDirty() || transactionSaving) return;

    const controls = [...dirtyControls].filter((control) => control.isConnected);
    if (controls.length === 0) {
      // Every dirty control was detached and could not be recovered. Committing here would write
      // an unchanged draft and report "Saved locally" over an edit that no longer exists, which is
      // the one outcome worse than losing it.
      dirtyControls.clear();
      setStatus("That change couldn't be saved. Make it again and save.");
      return;
    }
    let firstInvalid: DraftControl | null = null;
    for (const control of controls) {
      const valid = syncFieldValidity(control);
      if (!valid && !firstInvalid) firstInvalid = control;
    }
    if (firstInvalid) {
      setStatus("Fix invalid values before saving.");
      firstInvalid.focus({ preventScroll: true });
      firstInvalid.reportValidity();
      return;
    }

    const liveBefore = cloneSettings(options.settings);
    const focusLabel = lastChangedLabel;
    const rollbacks: DraftRollback[] = [];
    transactionSaving = true;
    setStatus("Saving...");

    try {
      for (const control of controls) {
        const entry = draftCommits.get(control);
        if (!entry) continue;
        const rollback = await entry.commit();
        if (typeof rollback === "function") rollbacks.push(rollback);
      }

      replaceSettings(options.settings, draftSettings);
      await options.onChange();

      dirtyControls.clear();
      draftCommits.clear();
      transactionSaving = false;
      replaceSettings(draftSettings, options.settings);
      heldOffWhenSaved = new Set(panelState.localOnlyHeldOffBy);
      render();
      if (lastDraftMessageValues) {
        setStatusCopy(lastDraftMessage, lastDraftMessageValues);
      } else {
        setStatus(lastDraftMessage);
      }
      focusChangedRow(focusLabel);
      lastChangedLabel = null;
      lastDraftMessage = "Saved locally";
      lastDraftMessageValues = null;
    } catch (error) {
      replaceSettings(options.settings, liveBefore);
      for (const rollback of rollbacks.reverse()) {
        try {
          await rollback();
        } catch (rollbackError) {
          try {
            options.onError("Control Center could not roll back a failed page save", rollbackError);
          } catch {
            // Keep the original save failure visible even if diagnostic reporting also fails.
          }
        }
      }
      transactionSaving = false;
      try {
        options.onError("Control Center could not save settings", error);
      } catch {
        // The retry controls must recover even when diagnostic reporting is unavailable.
      }
      setStatus("Couldn't save settings. Try again.");
      focusChangedRow(focusLabel);
    }
  };

  const revertDraft = (): void => {
    if (!transactionDirty() || transactionSaving) return;
    const focusLabel = lastChangedLabel;
    replaceSettings(draftSettings, options.settings);
    panelState.localOnlyHeldOffBy = new Set(heldOffWhenSaved);
    dirtyControls.clear();
    draftCommits.clear();
    lastChangedLabel = null;
    lastDraftMessage = "Saved locally";
    lastDraftMessageValues = null;
    render();
    setStatus("Saved locally");
    focusChangedRow(focusLabel);
  };

  saveDraftButton.addEventListener("click", () => {
    void commitDraft();
  });
  revertDraftButton.addEventListener("click", revertDraft);

  const coverageRow = (): HTMLElement => {
    const row = dataRow("Panel language", "");
    row.classList.add(COVERAGE_ROW_CLASS);
    return row;
  };

  const coverageSummary = (): string => {
    const label =
      options.listLocales?.().find((entry) => entry.code === panelLocale)?.label ?? panelLocale;
    // Every string is written in English, so "fully translated" says nothing there.
    if (renderedStrings === 0 || panelLocale === "en") {
      return label;
    }
    const percent = Math.round((translatedStrings / renderedStrings) * 100);
    if (translatedStrings === renderedStrings) {
      return localizedCopy("{label} is fully translated.", { label });
    }
    return localizedCopy("{label}: {translated} of {total} panel strings translated ({percent}%). The rest fall back to English.", {
      label,
      translated: translatedStrings,
      total: renderedStrings,
      percent
    });
  };

  /**
   * A full storage backend used to degrade to "changes quietly stop sticking", which reads as a
   * bug rather than a full disk. The stores now report failed writes to diagnostics; this row
   * is where that becomes visible without asking the user to copy a diagnostics blob.
   */
  const storageHealthRow = (): HTMLElement => {
    const failures = options
      .diagnostics()
      .filter((event) => event.level === "error" && event.message.includes("failed to save"));
    if (failures.length === 0) {
      return readonlyRow("Saving", "Working. Every change has been written.");
    }
    const last = failures[failures.length - 1]?.message ?? "";
    return dataRow(
      "Saving",
      `${t("Some changes couldn't be saved. The browser store may be full.")} ${last} (${failures.length})`
    );
  };

  const storageStatusRow = (): HTMLElement => {
    const status = options.getStorageStatus?.();
    if (!status) {
      return readonlyRow("Storage", "Settings stay in this browser.");
    }
    const backend =
      status.backend === "indexeddb"
        ? "IndexedDB"
        : status.backend === "indexeddb-fallback"
          ? t("IndexedDB fallback")
          : status.backend === "userscript-manager"
            ? t("Userscript manager")
          : t("Browser storage");
    const usage =
      status.usageBytes === null
        ? t("usage unavailable")
        : localizedCopy("{bytes} used", { bytes: formatBytes(status.usageBytes) });
    const quota =
      status.quotaBytes === null
        ? t("quota unavailable")
        : localizedCopy("{bytes} available", { bytes: formatBytes(status.quotaBytes) });
    const error = status.lastError ? ` · ${status.lastError}` : "";
    // A fallback session's writes live only in the legacy store until the next healthy boot
    // folds them in. Saying so is the difference between "storage looks odd" and knowing
    // that this session's changes are waiting on a reload.
    const pending =
      status.pendingWrites > 0
        ? ` · ${
            status.pendingWrites === 1
              ? localizedCopy("{count} change waiting for the next reload", { count: status.pendingWrites })
              : localizedCopy("{count} changes waiting for the next reload", { count: status.pendingWrites })
          }`
        : "";
    // Usage and quota alone answered "how much have I stored" while leaving out "and can the
    // browser delete it". Best-effort is the default state, so the sentence has to be plain
    // rather than a status word nobody outside the spec knows the consequence of.
    const persistence =
      status.persistence === "persisted"
        ? t("Kept: the browser won't clear this library to reclaim space.")
        : status.persistence === "best-effort"
          ? t("Best effort: the browser may clear this library when disk space runs low. Keep a backup.")
          : t("The browser didn't say whether it will keep this library. Keep a backup.");
    const migrated = status.migratedKeys > 0
      ? ` · ${localizedCopy("{count} stores migrated", { count: status.migratedKeys })}`
      : "";
    return dataRow(
      "Storage",
      `${backend} · ${usage} · ${quota}${migrated}${pending}${error}\n${persistence}`
    );
  };

  /**
   * The honest readout for the page-world hooks.
   *
   * Two things can go wrong that a toggle alone would hide: the browser or userscript manager may
   * not give Aviary the page's own network layer at all, and the hook may be live but idle. The
   * first is reported as a failure with its reason, the second as a plain count.
   */
  const beaconRows = (): HTMLElement[] => {
    if (!options.getPageHooks) {
      return [];
    }
    const hooks = options.getPageHooks();
    const rows = [
      dataRow(
        "Page access",
        hooks.reachable ? t("Connected to the page") : pageScopeReason(hooks.reason)
      )
    ];
    if (hooks.reachable && options.settings.privacy.blockAnalyticsBeacons) {
      rows.push(dataRow("Beacons refused", String(hooks.blockedBeacons)));
    }
    if (options.settings.privacy.blockAds) {
      const prerolls =
        hooks.suppressedVideoAds > 0
          ? ` · ${localizedCopy("{count} video ads skipped", { count: hooks.suppressedVideoAds })}`
          : "";
      rows.push(
        dataRow(
          "Ad protection",
          `${localizedCopy("{hidden} ads removed · {blocked} logging requests refused", {
            hidden: hooks.hiddenPlacements,
            blocked: hooks.blockedAdRequests
          })}${prerolls}`
        )
      );
    }
    return rows;
  };

  /**
   * Turns the bridge's reason code into a sentence.
   *
   * The bridge reports a code rather than prose because it lives in the platform layer, which has
   * no locale — a sentence built there would render in English in every translated build.
   */
  const pageScopeReason = (code: string): string => {
    if (code === "no-page-scope") {
      return t("This userscript manager doesn't give Aviary access to the page itself.");
    }
    if (code === "agent-absent") {
      return t("This browser didn't load Aviary's page script.");
    }
    if (code === "agent-taken") {
      return t(
        "Aviary's page script is loaded, but something else answered it first, most likely another extension. Network-level ad protection isn't under Aviary's control on this page."
      );
    }
    return t("Unavailable in this browser.");
  };

  const selectorSummary = (): string => {
    const last = [...options.diagnostics()].reverse().find((event) => event.message.includes("Selector"));
    // Translated like every other sentence the panel shows. A diagnostics message that has one
    // is passed through as it came; this fallback is authored copy and was leaking English.
    return last?.message ?? t("Monitoring active");
  };

  const selectorHealthRows = (): HTMLElement[] => {
    const health = options.getSelectorHealth?.();
    if (!health) {
      return [dataRow("Selector health", selectorSummary())];
    }
    if (!health.enabled) {
      return [dataRow("Selector health", t("Disabled"))];
    }
    if (health.required === 0) {
      return [dataRow("Selector health", selectorSummary())];
    }

    // These labels are conditional on the structured callback, so register them for the catalog
    // even in the extractor's capability-minimal render.
    t("Selector matches");
    t("X client");
    t("Newer web client");
    t("Older web client");
    t("Not detected on this page");
    t("Required parts missing");
    t("Optional parts missing");
    t("Fallback selectors in use");
    t("Affected features");
    t("Last selector transition");
    t("Ad observations");
    t("Ad marker counts");
    t("Changes to X's ad markers");
    t("Saved ad observations");
    t("Promoted posts");
    t("Promoted trends");
    t("X's own promos");
    t("Video ads");

    const named = (names: Record<string, string>, key: string): string => t(names[key] ?? key);
    const listed = (names: Record<string, string>, keys: string[]): string =>
      keys.map((key) => named(names, key)).join(", ");
    const stateName = (state: "healthy" | "degraded"): string =>
      state === "healthy" ? t("Healthy") : t("Degraded");
    const matchedSurfaces = (matched: string): number =>
      health.surfaces.filter(
        (surface) => surface.relevance !== "inapplicable" && surface.matched === matched
      ).length;
    const rows = [
      dataRow(
        "Selector health",
        `${stateName(health.state)} · ${named(ROUTE_NAMES, health.route)} · ${health.requiredMatched}/${health.required} ${t("required")} · ${health.optionalMatched}/${health.optional} ${t("optional")}`
      ),
      // X moves accounts between its two web clients, so the row says which one this tab has.
      dataRow("X client", t(X_CLIENT_NAMES[detectXClient(globalThis.document)])),
      dataRow(
        "Selector matches",
        // The rows below name what's missing or on a fallback, so the rest only needs counting.
        localizedCopy("{stable} as expected · {fallback} on a fallback · {missing} missing", {
          stable: matchedSurfaces("stable"),
          fallback: matchedSurfaces("fallback"),
          missing: matchedSurfaces("missing")
        })
      ),
      dataRow(
        "Required parts missing",
        health.missingRequired.length > 0
          ? listed(PAGE_PART_NAMES, health.missingRequired)
          : t("None")
      )
    ];
    if (health.missingRequired.length > 0 && options.copySelectorBreakReport) {
      rows.push(
        actionRow(
          "Copy diagnostics",
          "Copies the version and recent log for a bug report.",
          async () => {
            await options.copySelectorBreakReport!();
            setStatus("Diagnostics copied to clipboard.");
          },
          "Couldn't copy diagnostics."
        )
      );
    }
    if (health.optionalMissing.length > 0) {
      rows.push(dataRow("Optional parts missing", listed(PAGE_PART_NAMES, health.optionalMissing)));
    }
    if (health.fallbackMatches.length > 0) {
      rows.push(
        dataRow(
          "Fallback selectors in use",
          health.fallbackMatches
            .map((entry) => `${named(PAGE_PART_NAMES, entry.surface)}: ${entry.selector}`)
            .join(" · ")
        )
      );
    }
    if (health.affectedFeatures.length > 0) {
      rows.push(dataRow("Affected features", listed(AFFECTED_FEATURE_NAMES, health.affectedFeatures)));
    }
    if (health.lastTransition) {
      rows.push(
        dataRow(
          "Last selector transition",
          `${stateName(health.lastTransition.to)} · ${named(ROUTE_NAMES, health.lastTransition.route)} · ${formatWhen(health.lastTransition.at)}`
        )
      );
    }
    const ads = health.adObservations;
    rows.push(
      dataRow(
        "Ad observations",
        ads.lastObservedAt && ads.lastRoute
          ? `${named(ROUTE_NAMES, ads.lastRoute)} · ${formatWhen(ads.lastObservedAt)}`
          : t("None")
      ),
      dataRow(
        "Ad marker counts",
        [
          labelled(t("Promoted posts"), formatCount(ads.counts.native, panelLocale), panelLocale),
          labelled(t("Promoted trends"), formatCount(ads.counts.trend, panelLocale), panelLocale),
          labelled(t("X's own promos"), formatCount(ads.counts.housePromo, panelLocale), panelLocale),
          labelled(t("Video ads"), formatCount(ads.counts.video, panelLocale), panelLocale)
        ].join(" · ")
      ),
      dataRow("Saved ad observations", String(ads.retained))
    );
    if (ads.missingContracts.length > 0) {
      const labels = {
        native: t("Promoted posts"),
        trend: t("Promoted trends"),
        housePromo: t("X's own promos"),
        video: t("Video ads")
      };
      rows.push(
        dataRow(
          "Changes to X's ad markers",
          localizedCopy("X stopped using these ad markers: {markers}.", {
            markers: ads.missingContracts.map((kind) => labels[kind]).join(", ")
          })
        )
      );
    }
    return rows;
  };

  const requestClose = (): void => {
    if (transactionDirty() && !closeWarned) {
      closeWarned = true;
      holdDirtyDraft();
      return;
    }
    closeWarned = false;
    setOpen(false);
  };

  launcher.addEventListener("click", () => {
    if (open) requestClose();
    else setOpen(true);
  });
  navLauncher.addEventListener("click", () => {
    if (open) requestClose();
    else setOpen(true);
  });
  close.addEventListener("click", () => {
    requestClose();
  });
  // `input` covers typing and the native clear affordance alike. The field is outside `body`,
  // so the re-render below cannot steal the caret back.
  search.addEventListener("input", () => {
    if (holdDirtyDraft()) {
      search.value = searchQuery;
      return;
    }
    searchQuery = search.value;
    render();
  });
  render();
  updateTransactionButtons();

  /** Opens on one page. Set after opening, because opening on its own may pick a page to show. */
  const showSection = (sectionId: string): void => {
    if (!open) setOpen(true);
    if (isBusy()) return;
    if (searchQuery !== "") {
      searchQuery = "";
      search.value = "";
    }
    activeSectionId = sectionId;
    moreToolsExpanded = true;
    render();
  };

  return {
  destroy() {
      runRenderCleanups();
      if (open) setOpen(false);
      if (focusTrapAttached) {
        document.removeEventListener("focusin", handleModalFocusIn, true);
        focusTrapAttached = false;
      }
      destroyLauncherMount();
      host.remove();
    },
    close() {
      if (open) setOpen(false);
    },
    refresh() {
      reconcileLauncherMount();
      syncSelectorHealthIndicator();
      if (!open || isBusy()) {
        dirtyWhileBusy = true;
        return;
      }
      render();
    },
    openSelectorHealth() {
      showSection("trust");
    },
    openSection(sectionId, row, sectionOptions) {
      if (sectionId === "library" && typeof sectionOptions?.libraryQuery === "string") {
        panelState.libraryQuery = sectionOptions.libraryQuery;
        panelState.meaningQuestion = null;
      }
      showSection(sectionId);
      focusChangedRow(row ?? null, true);
    }
  };
}

/**
 * Aviary themes own a dark canvas. With the theme turned off, the panel follows X's actual
 * reading surface so opening settings never drops a dark modal onto a light timeline.
 */
function controlCenterColorMode(settings: AviarySettings): "dark" | "light" {
  return detectPageColorMode(settings);
}

const FOCUSABLE_SELECTOR = "button, input, select, textarea, a[href], summary, [tabindex]:not([tabindex='-1'])";
const COVERAGE_ROW_CLASS = "av-locale-coverage";

function replaceSettings(target: AviarySettings, source: AviarySettings): void {
  Object.assign(target, cloneSettings(source));
}

/**
 * Only one panel is mounted at a time, so the active locale can live at module scope. Every
 * row helper below runs its user-visible copy through `t()`, which means a new row is
 * localized the moment it is added — there is no second place to remember to update.
 */
let panelLocale = "en";

/**
 * Coverage is measured from the render that just happened, not from a hand-kept list — a row
 * added tomorrow is counted the moment it is drawn, so the Trust readout cannot drift into
 * claiming a locale is more complete than it is.
 */
const seenStrings = new Set<string>();
let renderedStrings = 0;
let translatedStrings = 0;

function resetCoverageTally(): void {
  seenStrings.clear();
  renderedStrings = 0;
  translatedStrings = 0;
}

/**
 * Every English string the last render passed through `t()`. This is the ground truth the
 * checked-in `PANEL_STRINGS` manifest is generated from, and what the drift check compares
 * against — a row added without a catalog entry shows up here immediately.
 */
export function renderedPanelStrings(): string[] {
  return [...seenStrings];
}

function t(text: string): string {
  if (text.length > 0 && !seenStrings.has(text)) {
    seenStrings.add(text);
    renderedStrings += 1;
    if (hasTranslation(panelLocale, text)) {
      translatedStrings += 1;
    }
  }
  return translateText(panelLocale, text);
}

function formatCopy(template: string, values: Record<string, string | number>): string {
  const direction = localeDirection(panelLocale);
  const filled = Object.entries(values).reduce(
    (result, [key, value]) =>
      (value === 1 && panelLocale === "en" ? singularAfter(result, key) : result).replaceAll(
        `{${key}}`,
        typeof value === "number" ? formatCount(value, panelLocale) : value
      ),
    separateParts(template, direction)
  );
  return isolateHandles(filled, direction);
}

const COUNTED_NOUN =
  "accounts|actions|ads|bookmarks|bytes|changes|collections|duplicates|entries|exports|features|files|folders|followers|frames|IDs|items|likes|lines|links|lists|messages|minutes|posts|records|refs|reports|requests|rounds|rules|runs|seconds|stores|strings|tags|warnings|ZIPs";

/** "1 entries" reads as a mistake, so the noun right after a count of one drops its plural. */
function singularAfter(template: string, key: string): string {
  return template.replace(
    new RegExp(`(\\{${key}\\} (?:[a-z]+ )?)(${COUNTED_NOUN})\\b( weren't| that are)?`, "g"),
    (_match, lead: string, noun: string, verb?: string) =>
      lead +
      (noun === "entries" ? "entry" : noun.slice(0, -1)) +
      (verb === " weren't" ? " wasn't" : verb === " that are" ? " that is" : "")
  );
}

function localizedCopy(source: string, values: Record<string, string | number>): string {
  return formatCopy(t(source), values);
}

interface CapturedSelection {
  start: number | null;
  end: number | null;
}

/** Text fields keep their caret across a rebuild; everything else only needs focus back. */
function captureSelection(node: Element | null): CapturedSelection | null {
  if (!isTextField(node)) {
    return null;
  }
  return { start: node.selectionStart, end: node.selectionEnd };
}

function restoreSelection(node: Element, selection: CapturedSelection | null): void {
  if (!selection || !isTextField(node) || selection.start === null || selection.end === null) {
    return;
  }
  try {
    node.setSelectionRange(selection.start, selection.end);
  } catch {
    // Input types such as email/number reject setSelectionRange; focus alone is enough.
  }
}

function isTextField(node: Element | null): node is HTMLInputElement | HTMLTextAreaElement {
  if (node instanceof HTMLTextAreaElement) {
    return true;
  }
  return node instanceof HTMLInputElement && node.type !== "checkbox" && node.type !== "radio";
}

/** Fallback identity for controls that sit outside a labelled row. */
function positionalPath(root: Element, node: Element): string {
  const steps: number[] = [];
  let current: Element | null = node;
  while (current && current !== root) {
    const parent: Element | null = current.parentElement;
    if (!parent) break;
    steps.unshift(Array.prototype.indexOf.call(parent.children, current));
    current = parent;
  }
  return steps.join(".");
}

function prefersReducedMotion(settings: AviarySettings): boolean {
  if (settings.accessibility.reduceMotion === "always") return true;
  if (settings.accessibility.reduceMotion === "never") return false;
  return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

function section(entry: PanelSection, rows: HTMLElement[]): HTMLElement {
  const node = el("section", "av-section");
  node.dataset.avSection = entry.id;
  node.style.setProperty("--av-page-accent", entry.accent);

  const heading = el("div", "av-page-header");
  const headingCopy = el("div", "av-page-heading-copy");
  const title = el("h3", "av-section-title", t(entry.title));
  title.tabIndex = -1;
  headingCopy.append(
    el("p", "av-page-kicker", t(entry.group)),
    title,
    el("p", "av-page-summary", t(entry.summary))
  );
  heading.append(sectionIcon(entry.icon), headingCopy);

  const grid = el("div", "av-page-grid");
  const breaks = new Map((SECTION_GROUP_BREAKS[entry.id] ?? []).map((group) => [group.before, group]));
  nestDependentRows(rows, SECTION_NESTING[entry.id] ?? {});
  let openGroup = "";
  for (const row of rows) {
    const group = row.dataset.avLabel ? breaks.get(row.dataset.avLabel) : undefined;
    // Two rows can share a heading, so whichever is drawn first opens the group.
    if (group && group.title !== openGroup) {
      openGroup = group.title;
      grid.append(el("h4", "av-group-title", t(group.title)));
      if (group.note) grid.append(el("p", "av-group-note", t(group.note)));
    }
    grid.append(row);
  }
  node.append(heading, grid);
  return node;
}

/** Marks each dependent row and keeps its resting state in step with the parent control. */
function nestDependentRows(rows: HTMLElement[], parents: Record<string, string>): void {
  const byLabel = new Map(rows.map((row) => [row.dataset.avLabel, row]));
  for (const [child, parent] of Object.entries(parents)) {
    const row = byLabel.get(child);
    const control = byLabel.get(parent)?.querySelector<HTMLInputElement | HTMLSelectElement>(
      "input[type='checkbox'], select"
    );
    if (!row || !control) continue;
    row.dataset.avNested = "";
    const sync = (): void => {
      const on = control instanceof HTMLInputElement ? control.checked : control.value !== "off";
      if (on) row.removeAttribute("data-av-inactive");
      else row.setAttribute("data-av-inactive", "");
    };
    control.addEventListener("change", sync);
    sync();
  }
}

function searchIcon(): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.classList.add("av-search-icon");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
  circle.setAttribute("cx", "11");
  circle.setAttribute("cy", "11");
  circle.setAttribute("r", "6");
  const handle = document.createElementNS("http://www.w3.org/2000/svg", "path");
  handle.setAttribute("d", "m16 16 4 4");
  svg.append(circle, handle);
  return svg;
}

function sectionIcon(icon: SectionIcon): SVGSVGElement {
  const paths: Record<SectionIcon, string[]> = {
    presets: ["M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4"],
    appearance: ["M12 3a9 9 0 1 0 0 18V3Z"],
    layout: ["M4 4h16v16H4zM4 9h16M9 9v11"],
    filtering: ["M4 5h16l-6 7v5l-4 2v-7L4 5Z"],
    catchup: ["M4 5h16v14H4z", "M8 9h8M8 13h5"],
    hidden: ["M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6Z", "M4 4l16 16"],
    performance: ["M4 17a8 8 0 0 1 16 0", "M12 17l4-6"],
    media: ["M4 5h16v14H4z", "M7 16l3-4 3 3 2-2 3 3", "M9 9h.01"],
    export: ["M12 3v12", "M7 10l5 5 5-5", "M5 21h14"],
    library: ["M5 4h14v16H5z", "M8 8h8M8 12h8M8 16h5"],
    account: ["M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6l7-3Z", "M8 12h8M12 8v8"],
    snapshots: ["M12 7v5l3 2", "M4.9 4.9A10 10 0 1 1 2 12", "M2 5v7h7"],
    integrations: ["M8 3v4M16 3v4", "M6 7h12v5a6 6 0 0 1-12 0V7Z", "M12 18v3"],
    backup: ["M4 4v5h5", "M4.8 8.8A8 8 0 1 1 6.3 17.7", "M12 8v5l3 2"],
    trust: ["M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6l7-3Z", "M9 12l2 2 4-4"]
  };
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.classList.add("av-page-icon");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  for (const data of paths[icon]) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", data);
    svg.append(path);
  }
  return svg;
}

function presetIcon(id: string): SVGSVGElement {
  const paths: Record<string, string[]> = {
    "quiet-reader": ["M4 5.5c2.8-.8 5.5-.3 8 1.5v13c-2.5-1.8-5.2-2.3-8-1.5v-13Z", "M20 5.5c-2.8-.8-5.5-.3-8 1.5v13c2.5-1.8 5.2-2.3 8-1.5v-13Z"],
    "media-archivist": ["M3 7h7l2 2h9l-2 10H5L3 7Z", "M5 7l1-3h5l2 3"],
    creator: ["M4 20l4.5-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20Z", "M13.5 7.5l3 3"],
    researcher: ["M10.5 18a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15Z", "M16 16l5 5"],
    classic: ["M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z"],
    minimal: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z", "M8 12h8"]
  };
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.classList.add("av-preset-icon");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  for (const data of paths[id] ?? paths["quiet-reader"]!) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", data);
    svg.append(path);
  }
  return svg;
}

/** A row's name and the sentence under it. A name that says everything goes without the sentence. */
function rowCopy(label: string, description: string): HTMLElement {
  const copy = el("span", "av-row-copy");
  copy.append(el("span", "av-row-label", t(label)));
  if (description.length > 0) copy.append(el("span", "av-row-description", t(description)));
  return copy;
}

function toggleRow(
  label: string,
  description: string,
  checked: boolean,
  onChange: (checked: boolean) => Promise<void>,
  drafts?: DraftHooks,
  mode: RowCommitMode = "page"
): HTMLElement {
  const row = el("label", "av-row");
  row.dataset.avLabel = label;
  const copy = rowCopy(label, description);

  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = checked;
  input.addEventListener("change", () => {
    if (mode === "page" && drafts) {
      drafts.update(input, label, input.checked !== checked);
      drafts.stage(() => onChange(input.checked));
    } else {
      if (drafts?.guard()) return;
      void onChange(input.checked);
    }
  });

  const toggleControl = el("span", "av-toggle-control");
  const toggle = el("span", "av-toggle");
  toggle.setAttribute("aria-hidden", "true");
  toggleControl.append(input, toggle);
  row.append(copy, toggleControl);
  return row;
}

function selectRow(
  label: string,
  value: string,
  options: Array<[string, string]>,
  onChange: (value: string) => Promise<void>,
  description?: string,
  /**
   * Set false when the option labels are already in their own language — the locale picker
   * lists endonyms (Español, 日本語), which must never be translated and must never count
   * against a locale's coverage.
   */
  translateOptions = true,
  drafts?: DraftHooks,
  mode: RowCommitMode = "page"
): HTMLElement {
  const row = el("label", "av-row");
  row.dataset.avLabel = label;
  if (description) {
    const copy = rowCopy(label, description);
    row.append(copy);
  } else {
    row.append(el("span", "av-row-label", t(label)));
  }

  const select = document.createElement("select");
  select.className = "av-select";
  for (const [optionValue, optionLabel] of options) {
    const option = document.createElement("option");
    option.value = optionValue;
    option.textContent = translateOptions ? t(optionLabel) : optionLabel;
    option.selected = optionValue === value;
    select.append(option);
  }
  select.addEventListener("change", () => {
    if (mode === "page" && drafts) {
      drafts.update(select, label, select.value !== value);
      drafts.stage(() => onChange(select.value));
    } else {
      if (drafts?.guard()) {
        select.value = value;
        return;
      }
      void onChange(select.value);
    }
  });

  row.append(select);
  return row;
}

function readonlyRow(label: string, value: string): HTMLElement {
  const row = el("div", "av-row av-row-readonly");
  row.dataset.avLabel = label;
  row.append(el("span", "av-row-label", t(label)), el("span", "av-row-description", t(value)));
  return row;
}

/** Nothing stored yet: a short title and what fills it, with no control pretending otherwise. */
function emptyRow(title: string, hint: string): HTMLElement {
  const row = el("div", "av-row av-row-empty");
  row.dataset.avLabel = title;
  row.append(el("span", "av-row-label", t(title)), el("span", "av-row-description", t(hint)));
  return row;
}

function actionButton(label: string): HTMLButtonElement {
  const short = ACTION_BUTTON_LABELS[label];
  const tone = PRIMARY_ACTIONS.has(label) ? "av-button-primary" : "av-button-secondary";
  const node = el("button", `av-button ${tone}`, t(short ?? label)) as HTMLButtonElement;
  node.type = "button";
  node.dataset.avAction = label;
  if (short) node.setAttribute("aria-label", t(label));
  return node;
}

/**
 * A readonly row whose value is runtime data — counts, timestamps, endpoint summaries — rather
 * than copy. The label is translated and the value is left alone. Sending data through `t()`
 * would put strings no catalog can ever contain into the coverage tally, which would then
 * under-report a fully translated locale forever.
 */
const X_CLIENT_NAMES: Record<XClient, string> = {
  xweb: "Newer web client",
  rweb: "Older web client",
  unknown: "Not detected on this page"
};

function dataRow(label: string, value: string): HTMLElement {
  const row = el("div", "av-row av-row-readonly");
  row.dataset.avLabel = label;
  row.append(
    el("span", "av-row-label", t(label)),
    el("span", "av-row-description", separateParts(value, localeDirection(panelLocale)))
  );
  return row;
}

/** A stored timestamp the way a person reads one. Anything that isn't a date comes back untouched. */
function formatWhen(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  return new Intl.DateTimeFormat(panelLocale, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function formatBytes(value: number): string {
  return formatSize(value, panelLocale);
}

function defaultAiEndpoint(provider: string): string {
  return provider === "anthropic"
    ? "https://api.anthropic.com/v1/messages"
    : "https://api.openai.com/v1/chat/completions";
}

let fieldErrorIdSeq = 0;
const fieldValidators = new WeakMap<Element, () => boolean>();

function describeInvalidField(control: HTMLInputElement | HTMLTextAreaElement): string {
  if (control instanceof HTMLInputElement && control.type === "number") {
    const min = control.min.trim();
    const max = control.max.trim();
    if (min.length > 0 && max.length > 0) {
      return localizedCopy("Enter a whole number between {min} and {max}.", { min, max });
    }
    if (min.length > 0) {
      return localizedCopy("Enter a whole number of at least {min}.", { min });
    }
    if (max.length > 0) {
      return localizedCopy("Enter a whole number up to {max}.", { max });
    }
    return t("Enter a whole number.");
  }
  return control.validationMessage || t("Enter a valid value.");
}

function attachFieldValidation(
  _row: HTMLElement,
  control: HTMLInputElement | HTMLTextAreaElement
): HTMLElement {
  const errorNode = el("span", "av-field-error");
  errorNode.id = `av-field-error-${++fieldErrorIdSeq}`;
  errorNode.hidden = true;
  const sync = (): boolean => {
    const valid = control.checkValidity();
    const existing = (control.getAttribute("aria-describedby") ?? "")
      .split(/\s+/)
      .filter((token) => token.length > 0 && token !== errorNode.id);
    if (valid) {
      control.removeAttribute("aria-invalid");
      if (existing.length > 0) control.setAttribute("aria-describedby", existing.join(" "));
      else control.removeAttribute("aria-describedby");
      errorNode.textContent = "";
      errorNode.hidden = true;
      return true;
    }
    control.setAttribute("aria-invalid", "true");
    control.setAttribute("aria-describedby", [...existing, errorNode.id].join(" "));
    errorNode.textContent = describeInvalidField(control);
    errorNode.hidden = false;
    return false;
  };
  fieldValidators.set(control, sync);
  return errorNode;
}

function syncFieldValidity(control: DraftControl): boolean {
  const validator = fieldValidators.get(control);
  if (validator) return validator();
  return control.checkValidity();
}

function textInputRow(
  label: string,
  description: string,
  value: string,
  onChange: (value: string) => DraftCommit,
  drafts?: DraftHooks,
  mode: RowCommitMode = "page",
  actionLabel = "Apply"
): HTMLElement {
  const row = el("div", "av-row av-row-stack");
  row.dataset.avLabel = label;
  const copy = rowCopy(label, description);
  row.append(copy);

  if (CODE_FIELDS.has(label)) row.dataset.avCode = "";
  const input = document.createElement("input");
  input.type = "text";
  input.className = "av-text-input";
  input.value = value;
  input.spellcheck = false;
  input.setAttribute("aria-label", t(label));
  const errorNode = attachFieldValidation(row, input);
  if (mode === "page" && drafts) {
    drafts.register(input, label, () => onChange(input.value.trim()));
    input.addEventListener("input", () => {
      syncFieldValidity(input);
      drafts.update(input, label, input.value !== value);
    });
    row.append(input, errorNode);
  } else {
    input.addEventListener("input", () => {
      if (input.getAttribute("aria-invalid") === "true") syncFieldValidity(input);
    });
    const apply = el("button", "av-button av-button-secondary", t(actionLabel)) as HTMLButtonElement;
    apply.type = "button";
    apply.addEventListener("click", () => {
      if (drafts?.guard()) return;
      if (!syncFieldValidity(input)) {
        input.focus({ preventScroll: true });
        return;
      }
      void onChange(input.value.trim());
    });
    row.append(input, apply, errorNode);
  }
  return row;
}

/**
 * Credentials get a masked field: the panel opens over a page the user may well be
 * screen-sharing, and these values are API keys and app passwords. Reveal is explicit.
 */
function secretInputRow(
  label: string,
  description: string,
  value: string,
  onChange: (value: string) => DraftCommit,
  drafts?: DraftHooks,
  mode: RowCommitMode = "page"
): HTMLElement {
  const row = el("div", "av-row av-row-stack");
  row.dataset.avLabel = label;
  const copy = rowCopy(label, description);
  row.append(copy);

  const input = document.createElement("input");
  input.type = "password";
  input.className = "av-text-input";
  input.value = value;
  input.spellcheck = false;
  input.autocomplete = "off";
  input.setAttribute("aria-label", t(label));
  const errorNode = attachFieldValidation(row, input);
  if (mode === "page" && drafts) {
    drafts.register(input, label, () => onChange(input.value.trim()));
    input.addEventListener("input", () => {
      syncFieldValidity(input);
      drafts.update(input, label, input.value !== value);
    });
  }

  const controls = el("div", "av-inline-controls av-field-actions");

  const reveal = el("button", "av-button av-button-secondary", t("Show")) as HTMLButtonElement;
  reveal.type = "button";
  reveal.setAttribute("aria-label", `${t("Show")} ${t(label)}`);
  reveal.setAttribute("aria-pressed", "false");
  reveal.addEventListener("click", () => {
    const masked = input.type === "password";
    input.type = masked ? "text" : "password";
    reveal.textContent = masked ? t("Hide") : t("Show");
    reveal.setAttribute("aria-pressed", String(masked));
    reveal.setAttribute("aria-label", `${masked ? t("Hide") : t("Show")} ${t(label)}`);
  });

  controls.append(reveal);
  if (mode === "action") {
    input.addEventListener("input", () => {
      if (input.getAttribute("aria-invalid") === "true") syncFieldValidity(input);
    });
    const apply = el("button", "av-button av-button-secondary", t("Apply")) as HTMLButtonElement;
    apply.type = "button";
    apply.addEventListener("click", () => {
      if (drafts?.guard()) return;
      if (!syncFieldValidity(input)) {
        input.focus({ preventScroll: true });
        return;
      }
      void onChange(input.value.trim());
    });
    controls.append(apply);
  }
  row.append(input, controls, errorNode);
  return row;
}

function integerInputRow(
  label: string,
  description: string,
  value: number,
  onChange: (value: number) => DraftCommit,
  bounds: { min?: number; max?: number } = {},
  drafts?: DraftHooks,
  mode: RowCommitMode = "page",
  actionLabel = "Apply"
): HTMLElement {
  const row = el("div", "av-row av-row-stack");
  row.dataset.avLabel = label;
  const copy = rowCopy(label, description);
  row.append(copy);

  const input = document.createElement("input");
  input.type = "number";
  input.required = true;
  input.min = String(bounds.min ?? 0);
  if (bounds.max !== undefined) {
    input.max = String(bounds.max);
  }
  input.step = "1";
  input.className = "av-text-input";
  input.value = String(value);
  input.setAttribute("aria-label", t(label));
  const errorNode = attachFieldValidation(row, input);
  const commit = (): DraftCommit => {
    const parsed = Number.parseInt(input.value, 10);
    return onChange(Number.isFinite(parsed) ? parsed : 0);
  };
  if (mode === "page" && drafts) {
    drafts.register(input, label, commit);
    input.addEventListener("input", () => {
      syncFieldValidity(input);
      drafts.update(input, label, input.value !== String(value));
    });
    row.append(input, errorNode);
  } else {
    input.addEventListener("input", () => {
      if (input.getAttribute("aria-invalid") === "true") syncFieldValidity(input);
    });
    const apply = el("button", "av-button av-button-secondary", t(actionLabel)) as HTMLButtonElement;
    apply.type = "button";
    apply.addEventListener("click", () => {
      if (drafts?.guard()) return;
      if (!syncFieldValidity(input)) {
        input.focus({ preventScroll: true });
        return;
      }
      void commit();
    });
    row.append(input, apply, errorNode);
  }
  return row;
}

function buildActionRow(
  label: string,
  description: LocalizedCopy,
  onClick: () => Promise<void>,
  onReject?: (error: unknown) => void,
  onStart?: (button: HTMLButtonElement) => void,
  onFinish?: (button: HTMLButtonElement) => void
): HTMLElement {
  const row = el("div", "av-row");
  row.dataset.avLabel = label;
  const copy = el("span", "av-row-copy");
  copy.append(
    el("span", "av-row-label", t(label)),
    el(
      "span",
      "av-row-description",
      typeof description === "string" ? t(description) : localizedCopy(description.source, description.values)
    )
  );
  row.append(copy);

  const button = actionButton(label);
  button.addEventListener("click", () => {
    onStart?.(button);
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    void Promise.resolve()
      .then(onClick)
      .catch((error: unknown) => {
        try {
          onReject?.(error);
        } catch {
          // The rejection boundary must remain terminal even if diagnostic UI code fails.
        }
      })
      .finally(() => {
        button.disabled = false;
        button.removeAttribute("aria-busy");
        onFinish?.(button);
      });
  });
  row.append(button);
  return row;
}

/** Turns an action off while its list is empty, so the button never promises to clear nothing. */
function restWhenEmpty(row: HTMLElement, empty: boolean): HTMLElement {
  if (empty) {
    for (const button of row.querySelectorAll<HTMLButtonElement>("button[data-av-action]")) {
      button.disabled = true;
    }
  }
  return row;
}

function buildConfirmActionRow(
  label: string,
  description: LocalizedCopy,
  guard: () => boolean,
  onClick: () => Promise<void>,
  onReject?: (error: unknown) => void,
  onStart?: (button: HTMLButtonElement) => void,
  onFinish?: (button: HTMLButtonElement) => void,
  registerCleanup?: (cleanup: () => void) => void
): HTMLElement {
  const row = el("div", "av-row");
  row.dataset.avLabel = label;
  const copy = el("span", "av-row-copy");
  copy.append(
    el("span", "av-row-label", t(label)),
    el(
      "span",
      "av-row-description",
      typeof description === "string" ? t(description) : localizedCopy(description.source, description.values)
    )
  );
  row.append(copy);

  const controls = el("div", "av-inline-controls");
  const trigger = actionButton(label);
  const confirm = el("button", "av-button av-button-danger av-confirm-button", asQuestion(t(label), panelLocale)) as HTMLButtonElement;
  confirm.type = "button";
  confirm.hidden = true;
  const cancel = el("button", "av-button av-button-secondary av-confirm-cancel", t("Cancel")) as HTMLButtonElement;
  cancel.type = "button";
  cancel.hidden = true;

  let disarmTimer: ReturnType<typeof setTimeout> | undefined;
  const clearDisarmTimer = (): void => {
    if (disarmTimer !== undefined) {
      clearTimeout(disarmTimer);
      disarmTimer = undefined;
    }
  };
  registerCleanup?.(clearDisarmTimer);

  const disarm = (focusTrigger = false): void => {
    clearDisarmTimer();
    const root = row.getRootNode();
    const activeEl = root instanceof ShadowRoot || root instanceof Document ? root.activeElement : null;
    const hadFocus = activeEl === confirm || activeEl === cancel;
    trigger.hidden = false;
    confirm.hidden = true;
    cancel.hidden = true;
    row.removeAttribute("data-av-confirm-armed");
    if ((focusTrigger || hadFocus) && trigger.isConnected) trigger.focus({ preventScroll: true });
  };

  trigger.addEventListener("click", () => {
    if (guard()) return;
    trigger.hidden = true;
    confirm.hidden = false;
    cancel.hidden = false;
    row.setAttribute("data-av-confirm-armed", "true");
    confirm.focus({ preventScroll: true });
    clearDisarmTimer();
    disarmTimer = setTimeout(() => disarm(false), 8000);
  });

  cancel.addEventListener("click", () => disarm(true));

  confirm.addEventListener("click", () => {
    clearDisarmTimer();
    onStart?.(trigger);
    confirm.disabled = true;
    confirm.setAttribute("aria-busy", "true");
    cancel.disabled = true;
    void Promise.resolve()
      .then(onClick)
      .catch((error: unknown) => {
        try {
          onReject?.(error);
        } catch {
          // The rejection boundary must remain terminal even if diagnostic UI code fails.
        }
      })
      .finally(() => {
        confirm.disabled = false;
        confirm.removeAttribute("aria-busy");
        cancel.disabled = false;
        disarm(false);
        onFinish?.(trigger);
      });
  });

  controls.append(trigger, confirm, cancel);
  row.append(controls);
  return row;
}

const MAX_LINE_PROBLEMS = 5;

/**
 * On a narrow panel the rail is a strip that scrolls sideways, so opening a section from search or a
 * link could leave its tab out of sight. Measured by rectangles so it works in both directions.
 */
function revealActiveNavItem(rail: HTMLElement): void {
  const item = rail.querySelector<HTMLElement>(".av-nav-item.is-active");
  if (!item || item.hidden) return;
  const strip = rail.getBoundingClientRect();
  const box = item.getBoundingClientRect();
  if (box.left < strip.left || box.right > strip.right) {
    rail.scrollLeft += box.left + box.width / 2 - (strip.left + strip.width / 2);
  }
  if (box.top < strip.top || box.bottom > strip.bottom) {
    rail.scrollTop += box.top + box.height / 2 - (strip.top + strip.height / 2);
  }
}

/** The lines of a list that won't work, each named by its number. */
function lineProblemList(problems: LineProblem[]): HTMLElement {
  const list = el("ul", "av-line-problems");
  for (const { line, text } of problems.slice(0, MAX_LINE_PROBLEMS)) {
    const item = el("li", "");
    if (line !== null) item.append(el("strong", "", localizedCopy("Line {line}", { line })), " ");
    item.append(text);
    list.append(item);
  }
  if (problems.length > MAX_LINE_PROBLEMS) {
    list.append(el("li", "", localizedCopy("And {count} more.", { count: problems.length - MAX_LINE_PROBLEMS })));
  }
  return list;
}

/**
 * Says under a list which of its lines won't work, without stopping the save.
 *
 * It checks the saved lines when the row is drawn and the written ones when the reader leaves the
 * box, so a half-typed line isn't called wrong. Once something is flagged it rechecks on every
 * keystroke, so the message goes away the moment the line is fixed.
 */
function checkLines(row: HTMLElement, check: (lines: string[]) => LineProblem[]): HTMLElement {
  const textarea = row.querySelector("textarea");
  if (!textarea) return row;
  const notice = el("div", "av-line-notice");
  notice.id = `av-line-notice-${++fieldErrorIdSeq}`;
  notice.setAttribute("role", "status");
  const sync = (): void => {
    const problems = check(textarea.value.split(/\r?\n/));
    notice.replaceChildren(...(problems.length > 0 ? [lineProblemList(problems)] : []));
    const others = (textarea.getAttribute("aria-describedby") ?? "")
      .split(/\s+/)
      .filter((token) => token.length > 0 && token !== notice.id);
    if (problems.length > 0) others.push(notice.id);
    if (others.length > 0) textarea.setAttribute("aria-describedby", others.join(" "));
    else textarea.removeAttribute("aria-describedby");
  };
  textarea.addEventListener("change", sync);
  textarea.addEventListener("input", () => {
    if (notice.childElementCount > 0) sync();
  });
  sync();
  row.append(notice);
  return row;
}

function textareaRow(
  label: string,
  description: string,
  lines: string[],
  onChange: (lines: string[]) => DraftCommit,
  actionLabel = "Save list",
  drafts?: DraftHooks,
  mode: RowCommitMode = "page",
  preserveLines = false
): HTMLElement {
  const row = el("div", "av-row av-row-stack");
  row.dataset.avLabel = label;
  const copy = rowCopy(label, description);
  row.append(copy);

  if (CODE_FIELDS.has(label)) row.dataset.avCode = "";
  const textarea = document.createElement("textarea");
  textarea.className = "av-textarea";
  textarea.value = lines.join("\n");
  textarea.spellcheck = false;
  textarea.rows = 4;
  textarea.setAttribute("aria-label", t(label));
  const initialValue = lines.join("\n");
  const errorNode = attachFieldValidation(row, textarea);
  const commit = (): DraftCommit => {
    const rawLines = textarea.value.split(/\r?\n/);
    const next = preserveLines
      ? rawLines
      : rawLines
          .map((line) => line.trim())
          .filter((line, index, array) => line.length > 0 && array.indexOf(line) === index);
    return onChange(next);
  };
  if (mode === "page" && drafts) {
    drafts.register(textarea, label, commit);
    textarea.addEventListener("input", () => {
      syncFieldValidity(textarea);
      drafts.update(textarea, label, textarea.value !== initialValue);
    });
    row.append(textarea, errorNode);
  } else {
    textarea.addEventListener("input", () => {
      if (textarea.getAttribute("aria-invalid") === "true") syncFieldValidity(textarea);
    });
    const apply = el("button", "av-button av-button-secondary", t(actionLabel)) as HTMLButtonElement;
    apply.type = "button";
    apply.addEventListener("click", () => {
      if (drafts?.guard()) return;
      if (!syncFieldValidity(textarea)) {
        textarea.focus({ preventScroll: true });
        return;
      }
      void commit();
    });
    row.append(textarea, apply, errorNode);
  }
  return row;
}

/** The input of a field drawn as `caption` over a box. Its label is `parentElement`. */
function bookmarkField(caption: string, value: string): HTMLInputElement {
  const input = document.createElement("input");
  input.type = "text";
  input.className = "av-text-input av-bookmark-field";
  input.value = value;
  input.spellcheck = false;
  el("label", "av-bookmark-caption", caption).append(input);
  return input;
}

function splitBookmarkTags(value: string): string[] {
  return value
    .split(/[\s,]+/)
    .map((tag) => tag.trim())
    .filter((tag, index, all) => tag.length > 0 && all.indexOf(tag) === index);
}

function toDatetimeLocal(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const pad = (part: number): string => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

function fromDatetimeLocal(value: string): string | null {
  if (value.trim().length === 0) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

/**
 * A fixed set of choices drawn as checkboxes side by side. `lastChoice` is the message shown, in
 * place of the change, when unticking a box would leave none.
 */
function chipRow<Id extends string>(
  label: string,
  description: string,
  choices: ReadonlyArray<readonly [Id, string]>,
  selected: readonly Id[],
  onChange: (next: Id[]) => Promise<void>,
  drafts?: DraftHooks,
  lastChoice?: string
): HTMLElement {
  const row = el("div", "av-row av-row-stack");
  row.dataset.avLabel = label;
  const copy = rowCopy(label, description);
  row.append(copy);

  const group = el("div", "av-chip-group");
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", t(label));
  const problem = el("span", "av-field-error");
  problem.setAttribute("role", "status");
  problem.hidden = true;

  // Kept in the order the choices are listed, whatever order they were picked in. A stored value
  // this build no longer offers is carried through instead of being dropped by an unrelated tick.
  const offered = new Set<Id>(choices.map(([id]) => id));
  const retired = selected.filter((id) => !offered.has(id));
  const picked = new Set<Id>(selected);

  for (const [id, text] of choices) {
    const chip = document.createElement("label");
    chip.className = "av-chip";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = picked.has(id);
    input.value = id;
    input.addEventListener("change", () => {
      if (!input.checked && lastChoice && picked.size === 1) {
        input.checked = true;
        problem.textContent = lastChoice;
        problem.hidden = false;
        return;
      }
      problem.hidden = true;
      if (input.checked) picked.add(id);
      else picked.delete(id);
      // Putting a set back the way it was stored hands back the stored order, so nothing reads as
      // changed.
      const unchanged = picked.size === selected.length && selected.every((choice) => picked.has(choice));
      const next = unchanged
        ? [...selected]
        : [...choices.map(([choice]) => choice).filter((choice) => picked.has(choice)), ...retired];
      const commit = (): Promise<void> => onChange(next);
      if (drafts) {
        drafts.update(input, label, input.checked !== selected.includes(id));
        drafts.stage(commit);
      } else {
        void commit();
      }
    });
    chip.append(input, el("span", "av-chip-label", t(text)));
    group.append(chip);
  }

  row.append(group, problem);
  return row;
}

function coerceReduceMotion(value: string): ReduceMotionMode {
  return value === "always" || value === "never" ? value : "system";
}

function coerceFilterAction(value: string): FilterAction {
  return value === "hide" || value === "dim" ? value : "off";
}

function coerceLayout(value: string): MediaLayout {
  return value === "stacked" || value === "grid" ? value : "default";
}

function button(label: string, className: string): HTMLButtonElement {
  const node = document.createElement("button");
  node.className = className;
  node.textContent = t(label);
  return node;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) {
    node.textContent = isolateHandles(text, localeDirection(panelLocale));
  }
  return node;
}

