import { themeFeature } from "./features/appearance/theme.ts";
import { titleBadgeFeature } from "./features/appearance/title-badge.ts";
import { absoluteTimeFeature } from "./features/appearance/absolute-time.ts";
import { faviconFeature } from "./features/appearance/favicon.ts";
import { customCssFeature } from "./features/appearance/custom-css.ts";
import { backupReminderFeature } from "./features/core/backup-reminder.ts";
import { updateNoticeFeature } from "./features/core/update-notice.ts";
import { featureSwitchFeature, switchedOffFeatures } from "./features/core/feature-switch.ts";
import { controlCenterFeature } from "./features/core/control-center.ts";
import { controlCenterLauncherFeature } from "./extension/control-center-launcher.ts";
import { optionalFeatureModules } from "./features/core/optional-features.ts";
import {
  ACCOUNT_CLEANUP_KEY,
  accountCleanupNeedsResume,
  deletedPostsCheckPending
} from "./features/account-cleanup/state.ts";
import { ft } from "./features/core/feature-i18n.ts";
import { removeFeatureToast, showFeatureToast } from "./features/core/feature-toast.ts";
import { firstRunFeature } from "./features/core/first-run.ts";
import {
  clearAdObservations as clearSelectorAdObservations,
  getSelectorHealthSnapshot,
  selectorHealthFeature
} from "./features/core/selector-health.ts";
import { filterEngineFeature, filterExpiredRules } from "./features/filtering/filter-engine.ts";
import { replyMediaFeature } from "./features/filtering/reply-media.ts";
import { seenPostsFeature, seenPostsReader } from "./features/filtering/seen-posts-feature.ts";
import { readingMarkerFeature } from "./features/filtering/reading-marker-feature.ts";
import { vanishedPostFeature } from "./features/library/vanished-post-feature.ts";
import { hiddenPostsFeature, hiddenPostsReader } from "./features/filtering/hidden-posts-feature.ts";
import { quickMuteFeature } from "./features/filtering/quick-mute-feature.ts";
import { viewCountsFeature } from "./features/layout/view-counts-feature.ts";
import { relationshipBadgesFeature } from "./features/layout/relationship-badges.ts";
import {
  clearMutedAccounts,
  exportMutedAccounts,
  getMutedAccountLists,
  mutedAccountsFeature
} from "./features/library/muted-accounts.ts";
import { layoutDeclutterFeature } from "./features/layout/declutter.ts";
import { threadRecommendationsFeature } from "./features/layout/thread-recommendations.ts";
import { focusModeFeature } from "./features/layout/focus-mode.ts";
import { AuditLog } from "./features/core/audit-log.ts";
import { i18nFeature } from "./features/core/i18n-feature.ts";
import { mobileTouchFeature } from "./features/core/mobile-touch.ts";
import { xDomAdapterFeature } from "./features/core/x-dom-adapter.ts";
import { errorDetails } from "./platform/errors.ts";
import { pauseOffscreenVideoFeature } from "./features/performance/pause-offscreen-video.ts";
import { videoPlaybackFeature } from "./features/performance/video-playback.ts";
import { forceFollowingFeature } from "./features/layout/force-following.ts";
import { pinchZoomFeature } from "./features/layout/pinch-zoom.ts";
import { postOpenGuardFeature } from "./features/layout/post-open-guard.ts";
import { timelinePaginationFeature } from "./features/layout/timeline-pagination.ts";
import { autoExpandPostsFeature } from "./features/layout/auto-expand-posts.ts";
import { originalTextFeature } from "./features/layout/original-text.ts";
import { sortOrderFeature } from "./features/layout/sort-order.ts";
import { timelinePositionFeature } from "./features/layout/timeline-position.ts";
import { inlineOriginalImagesFeature } from "./features/media/inline-original-images.ts";
import { mediaButtonsFeature, mediaStateReader } from "./features/media/media-buttons.ts";
import { browserContextMenuFeature } from "./features/media/browser-context-menu.ts";
import { postCardFeature } from "./features/media/post-card-feature.ts";
import { mediaPresentationFeature } from "./features/media/media-presentation.ts";
import { FeatureRegistry, type FeatureContext } from "./features/registry.ts";
import { setLocalOnlyPolicy } from "./features/integrations/network-policy.ts";
import { adBlockerNoticeFeature } from "./features/privacy/ad-blocker-notice.ts";
import { pageHookCounters, pageHooksFeature } from "./features/privacy/page-hooks.ts";
import {
  adProtectionCounters,
  adProtectionFeature,
  installEarlyAdShield
} from "./features/privacy/ad-protection.ts";
import { Diagnostics } from "./platform/diagnostics.ts";
import { DiagnosticsStore } from "./platform/diagnostics-store.ts";
import { detectXClient } from "./platform/x-client.ts";
import { showAlreadyRunningNotice, showBootFailureNotice } from "./platform/boot-notice.ts";
import { claimPage } from "./platform/page-claim.ts";
import { createPageBridge, type PageBridge } from "./platform/page-bridge.ts";
import { loadTranslations } from "./platform/i18n-load.ts";
import { observeAddedElements } from "./platform/observer.ts";
import { TokenBucket } from "./platform/rate-limit.ts";
import { readRoute, watchRoute } from "./platform/route.ts";
import {
  type AviarySettings,
  cloneSettings,
  DEFAULT_SETTINGS,
  applyKnownSettingsPatch,
  diffKnownSettings,
  normalizeSettings,
  readSettingsEnvelope,
  SETTINGS_KEY,
  SETTINGS_SCHEMA_VERSION,
  startingSettings
} from "./platform/settings.ts";
import { createStorageGateway, readStored, setStorageErrorSink, tryRead } from "./platform/storage.ts";
import { createDurableStorageGateway, DURABLE_STORAGE_KEYS } from "./platform/durable-storage.ts";
import { ProfileManager } from "./platform/profile.ts";
import { mutateStored, withStorageLock } from "./platform/storage-lock.ts";
import { createTrustedHtmlPolicy } from "./platform/trusted-types.ts";
import { IntegrationUsageLedger } from "./features/integrations/usage.ts";
import { requestExtensionAdRuleSync } from "./extension/ad-rule.ts";
import {
  createExtensionDurableStorageBackend,
  migrateLegacyHostDurableStorage
} from "./extension/durable-storage-api.ts";

declare const __AVIARY_EXTENSION_LAZY__: boolean;

const EXTENSION_LAZY =
  typeof __AVIARY_EXTENSION_LAZY__ === "boolean" && __AVIARY_EXTENSION_LAZY__;
const EXTENSION_PANEL_RESOURCE = "chunks/extension-panel.js";
const TRANSLATIONS_WAIT_MS = 2000;
/** Longer than X takes to answer a reload, so a page that is really going has gone by then. */
const STAYS_AFTER_MS = 3000;

interface ExtensionPanelModule {
  optionalFeatureModules: typeof optionalFeatureModules;
  loadTranslations(locale: string): Promise<void>;
  startControlCenter(ctx: FeatureContext): Promise<void>;
  stopControlCenter(ctx: FeatureContext): Promise<void>;
  openControlCenter(options?: {
    focusSelectorHealth?: boolean;
    section?: string;
    row?: string;
    libraryQuery?: string;
  }): void;
}

async function importExtensionPanel(): Promise<ExtensionPanelModule> {
  const runtime = globalThis.chrome?.runtime as {
    sendMessage?: (message: unknown, callback?: (response: unknown) => void) => unknown;
    lastError?: { message?: string };
  } | undefined;
  if (!runtime?.sendMessage) {
    throw new Error("Aviary panel chunk cannot load: extension messaging unavailable");
  }
  const response = await new Promise<unknown>((resolve, reject) => {
    let settled = false;
    const finish = (value: unknown, error?: unknown) => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve(value);
    };
    try {
      const pending = runtime.sendMessage?.(
        { type: "AVIARY_LOAD_PANEL", resource: EXTENSION_PANEL_RESOURCE },
        (value) => {
          const message = runtime.lastError?.message;
          finish(value, message ? new Error(`Aviary panel message failed: ${message}`) : undefined);
        }
      );
      if (pending && typeof (pending as PromiseLike<unknown>).then === "function") {
        (pending as PromiseLike<unknown>).then((value) => finish(value), (error) => finish(undefined, error));
      }
    } catch (error) {
      finish(undefined, error);
    }
  }) as {
    ok?: unknown;
    error?: unknown;
  } | undefined;
  if (response?.ok !== true) {
    const detail = typeof response?.error === "string" ? response.error : "injection failed";
    throw new Error(`Aviary panel chunk could not load: ${detail}`);
  }
  const readPanel = () => (globalThis as typeof globalThis & {
    AviaryExtensionPanelChunk?: ExtensionPanelModule;
  }).AviaryExtensionPanelChunk;
  let panel = readPanel();
  const deadline = Date.now() + 15_000;
  while (!panel && Date.now() < deadline) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 25);
    });
    panel = readPanel();
  }
  if (!panel?.optionalFeatureModules || typeof panel.startControlCenter !== "function") {
    throw new Error("Aviary panel chunk loaded without its entry points");
  }
  return panel;
}

function settingsNeedPanelChunk(settings: AviarySettings, resumeAccountCleanup = false): boolean {
  return resumeAccountCleanup ||
    settings.export.enabled ||
    settings.export.preserveRawPayloads ||
    settings.links.cleanShareButtons ||
    settings.links.expandTco ||
    settings.links.copyLinkHost !== "" ||
    settings.links.profileLibraryIndicator ||
    settings.ai.commandMenu ||
    settings.composer.snippets.length > 0;
}

export interface BootOptions {
  source: "userscript" | "extension";
}

export interface AviaryApp {
  context: FeatureContext;
  registry: FeatureRegistry;
  destroy(): Promise<void>;
}

let activeApp: AviaryApp | undefined;
let bootingApp: Promise<AviaryApp | undefined> | undefined;
/**
 * The page bridge, from the moment it is created until boot either finishes or cleans it up.
 *
 * `bootInternal` opens its own guard at the first feature, so everything before that -- storage
 * initialization, the profile load, the settings read, the audit log -- used to reject straight out
 * of `boot()`. Both entrypoints call `boot()` as `void boot(...)`, so the rejection went nowhere: no
 * failure notice, `data-av-ready` stuck on "booting", and this bridge left patching the page's
 * fetch and XHR for the life of the tab. Holding it here is what lets the outer guard finish the
 * teardown the inner one would have done.
 */
let pendingBridge: PageBridge | undefined;
/** Lets another copy of Aviary start on this page. */
let releasePage = (): void => undefined;

export function boot(options: BootOptions): Promise<AviaryApp | undefined> {
  if (typeof document === "undefined") {
    return Promise.resolve(undefined);
  }

  if (activeApp) {
    return Promise.resolve(activeApp);
  }

  if (bootingApp) {
    return bootingApp;
  }

  const claim = claimPage(options.source);
  if (!claim.granted) {
    // The extension's page script starts on its own, before this does.
    if (options.source === "extension") {
      createPageBridge({ source: "extension", diagnostics: new Diagnostics() }).destroy();
    }
    showAlreadyRunningNotice(claim.running, options.source);
    return Promise.resolve(undefined);
  }

  releasePage = claim.release;
  bootingApp = bootInternal(options)
    .catch((error: unknown) => {
      // `bootInternal` reports and cleans up anything that fails once features are starting. This
      // covers the awaited prelude before that, which otherwise fails silently.
      if (document.documentElement.dataset.avReady !== "error") {
        document.documentElement.dataset.avReady = "error";
        showBootFailureNotice(error instanceof Error ? error.message : String(error));
      }
      pendingBridge?.destroy();
      pendingBridge = undefined;
      releasePage();
      throw error;
    })
    .finally(() => {
      bootingApp = undefined;
    });

  return bootingApp;
}

async function bootInternal(options: BootOptions): Promise<AviaryApp | undefined> {
  // Stamp the authored default before storage opens. The theme stylesheet reads the same hook once
  // features start, which prevents X's canvas from flashing through on a fresh install. Persisted
  // settings replace this value after the awaited storage prelude.
  if (DEFAULT_SETTINGS.appearance.theme !== "off") {
    document.documentElement.dataset.avTheme = DEFAULT_SETTINGS.appearance.theme;
  }
  document.documentElement.dataset.avWidth = DEFAULT_SETTINGS.appearance.timelineWidth;
  document.documentElement.dataset.avReady = "booting";

  const diagnostics = new Diagnostics();
  // Connect while the document is still starting, before storage opens. The page agent itself
  // starts with the same default-on ad guard, then this config is replaced by persisted settings.
  const pageBridge = createPageBridge({ source: options.source, diagnostics });
  pendingBridge = pageBridge;
  // Install default-on ad protection before the first await so sponsored cells cannot win the
  // first paint.
  installEarlyAdShield(pageBridge);
  pageBridge.configure({
    blockAds: DEFAULT_SETTINGS.privacy.blockAds && DEFAULT_SETTINGS.privacy.networkShield,
    blockBeacons: false,
    captureGraphql: false,
    // Media controls are on by default, so direct video variants must be captured from the first
    // timeline response. Waiting for storage to open misses the response that built the visible
    // MediaSource players; all the DOM can expose afterward is a tab-local `blob:` handle.
    captureMediaMetadata: DEFAULT_SETTINGS.media.buttons,
    captureAdMarks: DEFAULT_SETTINGS.privacy.blockAds,
    // Opened straight from the address bar, the muted-accounts page answers before storage opens.
    captureMutedAccounts: true,
    forceVideoQuality: false
  }, { provisional: true });
  const extensionBackend =
    options.source === "extension" ? createExtensionDurableStorageBackend() : null;
  if (options.source === "extension" && globalThis.chrome?.runtime?.id && !extensionBackend) {
    throw new Error("The extension background storage API is unavailable");
  }
  if (extensionBackend) {
    const migration = await migrateLegacyHostDurableStorage(extensionBackend);
    if (migration.databaseFound) {
      diagnostics.info("Legacy host storage migrated", {
        records: migration.recordsCopied,
        deleted: migration.databaseDeleted
      });
    }
  }

  // Production entrypoints are fail-closed: neither an extension nor a userscript may fall
  // through to x.com's localStorage. Test harnesses without an extension id or GM grants retain
  // auto mode so they can exercise feature behavior without pretending to be a packaged build.
  //
  // A *partial* grant is the case worth refusing rather than degrading. A manager that exposes
  // GM_getValue but not GM_listValues fails `hasUserscriptManager`, falls to auto mode, and then
  // still reads and writes through GM -- so nothing looks wrong, while the cross-origin lock
  // register (which enumerates keys) silently has no backend and every x.com/twitter.com pair
  // stops coordinating. Refusing names the missing grant instead.
  const userscriptGrants = {
    GM_getValue: typeof globalThis.GM_getValue === "function",
    GM_setValue: typeof globalThis.GM_setValue === "function",
    GM_deleteValue: typeof globalThis.GM_deleteValue === "function",
    GM_listValues: typeof globalThis.GM_listValues === "function"
  };
  const missingGrants = Object.entries(userscriptGrants)
    .filter(([, granted]) => !granted)
    .map(([grant]) => grant);
  const hasUserscriptManager = missingGrants.length === 0;
  if (
    options.source === "userscript" &&
    !hasUserscriptManager &&
    missingGrants.length < Object.keys(userscriptGrants).length
  ) {
    throw new Error(
      `Aviary cannot start: this userscript manager did not grant ${missingGrants.join(", ")}. ` +
        "Aviary stores your library through the manager and coordinates writes across x.com, " +
        "twitter.com and pro.x.com by listing those keys, so it will not fall back to page storage."
    );
  }
  const storageMode =
    options.source === "extension" && globalThis.chrome?.runtime?.id
      ? "extension"
      : options.source === "userscript" && hasUserscriptManager
        ? "userscript"
        : "auto";
  const legacyStorage = createStorageGateway("aviary", { mode: storageMode });
  const durableStorage = createDurableStorageGateway(legacyStorage, {
    backend: extensionBackend,
    legacyBackend: storageMode === "userscript" ? "userscript-manager" : "legacy"
  });
  // Every failed write reaches diagnostics, including the ones individual stores swallow.
  setStorageErrorSink((key, error, op) => {
    diagnostics.error(
      op === "read" ? `Storage could not read ${key}` : `Storage write failed to save ${key}`,
      errorDetails(error)
    );
  });
  const storageStatus = await durableStorage.initialize(DURABLE_STORAGE_KEYS);
  diagnostics.info("Durable storage initialized", {
    backend: storageStatus.backend,
    schemaVersion: storageStatus.schemaVersion,
    migratedKeys: storageStatus.migratedKeys
  });
  const profileManager = new ProfileManager(durableStorage);
  await profileManager.load();
  const storage = profileManager.activeStorage();
  // Warnings and errors outlive the page from here on; the in-memory ring is lost on reload,
  // which is exactly when a user needs to report what failed.
  const diagnosticsStore = new DiagnosticsStore(storage);
  await diagnosticsStore.load();
  diagnostics.setClientProbe(() => detectXClient(document));
  diagnostics.setSink((event) => diagnosticsStore.record(event));
  const integrationUsage = new IntegrationUsageLedger(storage);
  await integrationUsage.load();
  // A profile with no stored settings has never run Aviary. That is what distinguishes a fresh
  // install from an upgrade, and an upgrade must not be shown a "here is what changed" first run.
  const { value: storedSettings, ok: settingsRead } = await tryRead<unknown>(storage, SETTINGS_KEY, undefined);
  const freshInstall = settingsRead && storedSettings === undefined;
  const settingsEnvelope = readSettingsEnvelope(storedSettings ?? startingSettings());
  const settings = settingsEnvelope.settings;
  // A run this tab owns, or a Check again that sent this tab here, needs the cleanup code now.
  const resumeAccountCleanup = EXTENSION_LAZY && (
    accountCleanupNeedsResume(await storage.get<unknown>(ACCOUNT_CLEANUP_KEY, null)) ||
    deletedPostsCheckPending(location.pathname)
  );
  let lastSavedSettings = cloneSettings(settings);
  if (settingsEnvelope.applied.length > 0) {
    diagnostics.info("Settings schema upgraded", {
      from: settingsEnvelope.fromVersion,
      to: SETTINGS_SCHEMA_VERSION,
      steps: settingsEnvelope.applied
    });
  }
  // Custom CSS is the one setting whose stored value can be refused outright rather than clamped,
  // and normalization happens before any feature runs. Losing a user's rules without a word is not
  // an option, so the drop is reported where the rest of the boot's decisions are.
  reportDroppedCustomCss(storedSettings, settings, diagnostics);
  if (settingsEnvelope.fromFuture) {
    // Written by a newer Aviary. Run with normalized values, but never write this build's
    // narrower shape back over settings it cannot represent.
    diagnostics.warn("Settings were written by a newer Aviary", {
      found: settingsEnvelope.fromVersion,
      supported: SETTINGS_SCHEMA_VERSION
    });
  }
  await reconcileExtensionAdRule(options.source, networkShieldActive(settings), diagnostics);
  // Read fresh on every outbound call, so toggling local-only mode applies at once.
  setLocalOnlyPolicy(() => settings.privacy.localOnly);
  // Burst covers an ordinary page of media without any wait; the refill rate is what paces a
  // long batch. 0.5/s was low enough that a 200-item batch would have looked hung.
  const limiter =
    settings.jobs.rateLimitMode === "conservative"
      ? new TokenBucket(4, 1)
      : new TokenBucket(8, 4);
  let appliedRateLimitMode = settings.jobs.rateLimitMode;
  const reconcileRateLimit = (): void => {
    if (settings.jobs.rateLimitMode === appliedRateLimitMode) {
      return;
    }
    const conservative = settings.jobs.rateLimitMode === "conservative";
    limiter.configure(conservative ? 4 : 8, conservative ? 1 : 4);
    appliedRateLimitMode = settings.jobs.rateLimitMode;
    diagnostics.info("Rate limit mode reconciled", { mode: appliedRateLimitMode });
  };
  const registry = new FeatureRegistry();
  let panelModule: ExtensionPanelModule | undefined;
  let panelLoading: Promise<ExtensionPanelModule> | undefined;
  let panelRegistration: Promise<ExtensionPanelModule> | undefined;
  let panelOpenPromise: Promise<void> | undefined;
  let panelFeaturesRegistered = false;
  let panelStarted = false;
  let registryInitialized = false;
  let appDestroyed = false;

  const loadPanelFeatures = async (ctx: FeatureContext): Promise<ExtensionPanelModule> => {
    if (!EXTENSION_LAZY) {
      throw new Error("Aviary panel loading is only needed by the extension build");
    }
    if (panelFeaturesRegistered && panelModule) {
      return panelModule;
    }
    panelRegistration ??= (async () => {
      panelLoading ??= importExtensionPanel().catch((error) => {
        panelLoading = undefined;
        throw error;
      });
      const loaded = await panelLoading;
      if (appDestroyed) return loaded;
      // Before any feature starts, so its first render is already in the chosen language. A
      // catalog that won't load costs the translation, never the panel.
      await loaded.loadTranslations(ctx.settings.i18n.locale).catch((error: unknown) => {
        ctx.diagnostics.warn("Translations did not load", {
          locale: ctx.settings.i18n.locale,
          error: error instanceof Error ? error.message : String(error)
        });
      });
      if (appDestroyed) return loaded;
      panelModule = loaded;
      if (!panelFeaturesRegistered) {
        let completed = true;
        for (const feature of loaded.optionalFeatureModules) {
          if (appDestroyed) {
            completed = false;
            break;
          }
          if (registry.ids().includes(feature.id)) continue;
          registry.register(feature);
          if (registryInitialized) {
            await registry.initFeature(ctx, feature.id);
            if (appDestroyed) {
              completed = false;
              await registry.destroyAll(ctx);
              break;
            }
          }
        }
        if (completed && !appDestroyed) {
          panelFeaturesRegistered = true;
        }
      }
      return loaded;
    })().catch((error) => {
      panelRegistration = undefined;
      throw error;
    });
    return panelRegistration;
  };

  const openControlCenter = async (
    ctx: FeatureContext,
    options: { focusSelectorHealth?: boolean; section?: string; row?: string; libraryQuery?: string } = {}
  ): Promise<void> => {
    const panel = await loadPanelFeatures(ctx);
    if (appDestroyed) return;
    if (!panelStarted) {
      panelOpenPromise ??= (async () => {
        await registry.suspend(ctx, [controlCenterLauncherFeature.id]);
        if (appDestroyed) return;
        document.getElementById("av-control-center")?.remove();
        await panel.startControlCenter(ctx);
        if (appDestroyed) {
          await panel.stopControlCenter(ctx);
          return;
        }
        panelStarted = true;
      })().finally(() => {
        panelOpenPromise = undefined;
      });
      await panelOpenPromise;
    }
    if (!appDestroyed) {
      panel.openControlCenter(options);
    }
  };

  const policy = createTrustedHtmlPolicy();
  const auditLog = new AuditLog(
    storage,
    undefined,
    (error) => {
      diagnostics.error("Audit log failed to save", errorDetails(error));
    },
    () => settings.privacy.auditLog
  );
  await auditLog.load();

  // First: it labels X's rewritten markup with the ids every later feature and stylesheet reads.
  registry.register(xDomAdapterFeature);
  registry.register(themeFeature);
  registry.register(titleBadgeFeature);
  registry.register(absoluteTimeFeature);
  registry.register(faviconFeature);
  registry.register(pinchZoomFeature);
  registry.register(i18nFeature);
  // Ad protection goes first so a diagnostic storage read/write can never delay a placement
  // collapse. Its markers remain in the DOM, so the health sample immediately after still sees
  // the exact structural contracts without retaining any content.
  registry.register(adProtectionFeature);
  // Right after ad protection, so the broken-feature list is read before the features it names start.
  if (options.source === "extension") registry.register(featureSwitchFeature);
  registry.register(selectorHealthFeature);
  registry.register(layoutDeclutterFeature);
  registry.register(threadRecommendationsFeature);
  registry.register(focusModeFeature);
  registry.register(filterEngineFeature);
  registry.register(replyMediaFeature);
  registry.register(seenPostsFeature);
  registry.register(readingMarkerFeature);
  registry.register(vanishedPostFeature);
  registry.register(hiddenPostsFeature);
  registry.register(quickMuteFeature);
  registry.register(viewCountsFeature);
  registry.register(relationshipBadgesFeature);
  // In the first chunk, not the panel's: X answers the muted-accounts page whether or not the
  // panel has ever been opened in this tab.
  registry.register(mutedAccountsFeature);
  registry.register(mediaButtonsFeature);
  registry.register(postCardFeature);
  registry.register(browserContextMenuFeature);
  registry.register(mediaPresentationFeature);
  if (!EXTENSION_LAZY) {
    for (const feature of optionalFeatureModules) {
      if (feature.id !== "export.networkCapture" && feature.id !== "ai.commandMenu") {
        registry.register(feature);
      }
    }
  }
  registry.register(pauseOffscreenVideoFeature);
  registry.register(videoPlaybackFeature);
  registry.register(forceFollowingFeature);
  registry.register(sortOrderFeature);
  registry.register(postOpenGuardFeature);
  registry.register(timelinePaginationFeature);
  registry.register(autoExpandPostsFeature);
  registry.register(originalTextFeature);
  registry.register(timelinePositionFeature);
  registry.register(inlineOriginalImagesFeature);
  registry.register(mobileTouchFeature);
  // Registered before networkCapture: it owns the page-side config that switches capture on.
  registry.register(pageHooksFeature);
  registry.register(adBlockerNoticeFeature);
  if (!EXTENSION_LAZY) {
    for (const feature of optionalFeatureModules) {
      if (feature.id === "export.networkCapture" || feature.id === "ai.commandMenu") {
        registry.register(feature);
      }
    }
  }
  // The extension keeps the launcher in the first chunk. Its panel and archive features are
  // registered from the web-accessible panel chunk only after the user opens it. Userscripts keep
  // the original single-file order and mount the full panel during boot.
  if (EXTENSION_LAZY) {
    registry.register(controlCenterLauncherFeature);
  } else {
    // Registered last so its first paint reads stores that are already loaded. Features
    // initialize in registration order, and the panel reports their counts.
    registry.register(controlCenterFeature);
  }
  // Last: the notice points at the navigation row the Control Center feature mounts.
  registry.register(firstRunFeature);
  registry.register(backupReminderFeature);
  if (options.source === "extension") registry.register(updateNoticeFeature);
  // Custom CSS is last so a user's scoped declarations win over Aviary's authored styles.
  registry.register(customCssFeature);

  let saveTail: Promise<void> = Promise.resolve();
  const context: FeatureContext = {
    route: readRoute(),
    settings,
    storage,
    integrationUsage,
    profile: profileManager,
    limiter,
    diagnostics,
    diagnosticsStore,
    freshInstall,
    auditLog,
    pageBridge,
    registry,
    saveSettings() {
      // Serialize concurrent saves so each call diffs against the previous save's updated
      // `lastSavedSettings` snapshot instead of producing an empty delta on rapid A->B->A toggles.
      const run = saveTail.then(async () => {
        // Normalized here so persistence has one choke point with one guarantee. Panel handlers
        // wrote whatever was in memory while import/preset/locale wrote normalized values.
        //
        // When the stored payload came from a newer Aviary, this build's shape is merged onto it
        // rather than replacing it: `fromFuture` used to be a diagnostics line and nothing else, so
        // downgrading and toggling any single setting silently deleted every key the newer schema
        // had added.
        const normalized = normalizeSettings(cloneSettings(settings));
        const patch = diffKnownSettings(lastSavedSettings, normalized);
        await mutateStored<unknown>(storage, SETTINGS_KEY, undefined, (current) => {
          if (current === undefined) {
            // A missing key can mean another tab explicitly cleared settings. Rebuild from defaults
            // and apply only this tab's changed leaves, so a stale snapshot cannot resurrect the
            // cleared values or unrelated settings that were edited elsewhere.
            return normalizeSettings(applyKnownSettingsPatch(startingSettings(), patch));
          }
          const envelope = readSettingsEnvelope(current);
          if (envelope.fromFuture && envelope.future) {
            return applyKnownSettingsPatch(envelope.future, patch);
          }
          return normalizeSettings(
            applyKnownSettingsPatch(envelope.settings, patch)
          );
        });
        // Keep the caller's live object untouched. Controls may still be showing a value that the
        // normalizer rejected, and existing callers rely on seeing what they entered until they
        // explicitly change it again. The normalized snapshot is only the baseline for the next
        // delta, so a later save cannot replay an unrelated tab's merged values.
        lastSavedSettings = cloneSettings(normalized);
        await reconcileExtensionAdRule(options.source, networkShieldActive(settings), diagnostics);
        diagnostics.info("Settings saved", { key: SETTINGS_KEY });
      });
      saveTail = run.then(() => undefined, () => undefined);
      return run;
    },
    mutateSettings<T>(
      mutator: (latest: AviarySettings) => {
        next?: AviarySettings;
        result: T;
        sync?: (target: AviarySettings, committed: AviarySettings) => void;
      }
    ): Promise<T> {
      const run = saveTail.then(async () => {
        let outcome!: T;
        let committed: AviarySettings | undefined;
        let syncFn: ((target: AviarySettings, committed: AviarySettings) => void) | undefined;
        await withStorageLock(SETTINGS_KEY, async (fence) => {
          const current = await readStored<unknown>(storage, SETTINGS_KEY, undefined, "write");
          const envelope =
            current === undefined
              ? { settings: startingSettings(), fromFuture: false, future: undefined }
              : readSettingsEnvelope(current);
          const decision = mutator(cloneSettings(envelope.settings));
          outcome = decision.result;
          if (!decision.next) {
            // Nothing to write, but what's stored can still be newer than this tab: a sync the
            // mutator asked for brings the live settings and the save baseline up to it.
            if (decision.sync) {
              decision.sync(settings, envelope.settings);
              decision.sync(lastSavedSettings, envelope.settings);
            }
            return;
          }
          const normalizedNext = normalizeSettings(cloneSettings(decision.next));
          const delta = diffKnownSettings(envelope.settings, normalizedNext);
          const payloadToStore =
            envelope.fromFuture && envelope.future
              ? applyKnownSettingsPatch(envelope.future, delta)
              : normalizedNext;
          await storage.set(SETTINGS_KEY, payloadToStore, fence);
          committed = normalizedNext;
          syncFn = decision.sync;
          if (syncFn) {
            syncFn(settings, normalizedNext);
            syncFn(lastSavedSettings, normalizedNext);
          } else if (Object.keys(delta).length > 0) {
            Object.assign(settings, applyKnownSettingsPatch(settings, delta));
            Object.assign(lastSavedSettings, applyKnownSettingsPatch(lastSavedSettings, delta));
          }
        });
        if (committed) {
          await reconcileExtensionAdRule(options.source, networkShieldActive(settings), diagnostics);
          diagnostics.info("Settings saved", { key: SETTINGS_KEY });
        }
        return outcome;
      });
      saveTail = run.then(() => undefined, () => undefined);
      return run;
    },
    requestApply() {
      reconcileRateLimit();
      if (EXTENSION_LAZY && settingsNeedPanelChunk(settings, resumeAccountCleanup)) {
        return loadPanelFeatures(context).then(() => registry.applyAll(context, document));
      }
      return registry.applyAll(context, document);
    },
  };

  if (EXTENSION_LAZY) {
    context.loadControlCenter = (options) => openControlCenter(context, options);
  }
  context.getPageHookCounters = pageHookCounters;
  context.getAdProtectionCounters = adProtectionCounters;
  context.getSelectorHealth = getSelectorHealthSnapshot;
  context.clearSelectorAdObservations = () => clearSelectorAdObservations(context.storage);
  context.getMutedAccountLists = getMutedAccountLists;
  context.exportMutedAccounts = (handle) => exportMutedAccounts(context.storage, handle);
  context.clearMutedAccounts = (handle) => clearMutedAccounts(context.storage, handle);
  context.seenPosts = seenPostsReader(context);
  context.hiddenPosts = hiddenPostsReader(context);
  context.mediaState = mediaStateReader(context);
  context.getExpiredFilterRules = filterExpiredRules;
  context.getSwitchedOffFeatures = switchedOffFeatures;

  // Before the first button is drawn, so it's already in the reader's language. English and the
  // userscript have nothing to wait for, and a slow or missing catalog only costs the translation.
  let translated = false;
  const translations = loadTranslations(settings.i18n.locale).then(
    () => {
      translated = true;
    },
    (error: unknown) => {
      diagnostics.warn("Translations did not load", {
        locale: settings.i18n.locale,
        error: error instanceof Error ? error.message : String(error)
      });
    }
  );
  await Promise.race([
    translations,
    new Promise<void>((resolve) => {
      setTimeout(resolve, TRANSLATIONS_WAIT_MS);
    })
  ]);
  const drawnInEnglish = !translated;

  // An explicitly enabled export or integration feature must begin observing the page before its
  // first response arrives. The default path leaves the panel, archive, WACZ worker, and catalog
  // unloaded until the launcher is clicked.
  if (EXTENSION_LAZY && settingsNeedPanelChunk(settings, resumeAccountCleanup)) {
    await loadPanelFeatures(context);
  }

  const stops: Array<() => void> = [];

  document.documentElement.dataset.avSource = options.source;
  policy.html("");

  try {
    await registry.initAll(context);
    await registry.applyAll(context, document);
    registryInitialized = true;
    if (!profileManager.activeKnown) {
      showFeatureToast(
        ft(context, "Aviary couldn't tell which profile is in use, so nothing you save on this page will be kept. Reload to try again."),
        {
          owner: "core.profile",
          tone: "error",
          timeoutMs: 30_000,
          ctx: context,
          action: { label: ft(context, "Reload"), onClick: () => globalThis.location.reload() }
        }
      );
    }

    // A page that closes halfway through a save leaves its storage lock behind, and the next one
    // waits for that to expire. So captures save what they have and hold the rest from the first
    // sign that the page is going. It may not be. `beforeunload` also fires when the reader then
    // presses Stay or the link was a download, and Back can bring a page out of the browser's cache.
    let staysTimer: ReturnType<typeof setTimeout> | undefined;
    const leave = (): void => {
      clearTimeout(staysTimer);
      context.leaving = true;
      void registry.leaveAll(context);
    };
    const stay = (): void => {
      clearTimeout(staysTimer);
      context.leaving = false;
      void context.requestApply();
    };
    const onBeforeUnload = (): void => {
      leave();
      staysTimer = setTimeout(stay, STAYS_AFTER_MS);
    };
    const onPageHide = (event: PageTransitionEvent): void => {
      if (event.persisted) return leave();
      context.leaving = true;
      void activeApp?.destroy();
    };
    const onPageShow = (event: PageTransitionEvent): void => {
      if (event.persisted) stay();
    };
    globalThis.addEventListener("beforeunload", onBeforeUnload);
    globalThis.addEventListener("pagehide", onPageHide);
    globalThis.addEventListener("pageshow", onPageShow);
    stops.push(() => {
      clearTimeout(staysTimer);
      globalThis.removeEventListener("beforeunload", onBeforeUnload);
      globalThis.removeEventListener("pagehide", onPageHide);
      globalThis.removeEventListener("pageshow", onPageShow);
    });

    const observerRoot = document.body ?? document.documentElement;
    stops.push(
      observeAddedElements(observerRoot, (nodes, root) => {
        void registry.applyAll(context, root, nodes);
      })
    );

    stops.push(
      watchRoute((route) => {
        context.route = route;
        diagnostics.info("Route changed", { surface: route.surface, path: route.path });
        void registry.applyAll(context, document);
      })
    );

    if (drawnInEnglish) {
      void translations.then(() => {
        if (translated && !appDestroyed) void context.requestApply();
      });
    }

    document.documentElement.dataset.avReady = "true";
    diagnostics.info("Aviary booted", { source: options.source, surface: context.route.surface });

    pendingBridge = undefined;
    activeApp = {
      context,
      registry,
      async destroy() {
        if (appDestroyed) return;
        appDestroyed = true;
        for (const stop of stops.reverse()) {
          stop();
        }
        if (panelStarted && panelModule) {
          await panelModule.stopControlCenter(context);
          panelStarted = false;
        }
        await registry.destroyAll(context);
        removeFeatureToast("core.profile");
        // After the features, so their `destroy` can still turn their hooks off through it.
        pageBridge.destroy();
        delete document.documentElement.dataset.avReady;
        delete document.documentElement.dataset.avSource;
        releasePage();
        activeApp = undefined;
      }
    };

    return activeApp;
  } catch (error) {
    diagnostics.error("Aviary boot failed", errorDetails(error));
    document.documentElement.dataset.avReady = "error";
    showBootFailureNotice(error instanceof Error ? error.message : String(error));
    for (const stop of stops.reverse()) {
      stop();
    }
    if (panelStarted && panelModule) {
      await panelModule.stopControlCenter(context);
      panelStarted = false;
    }
    await registry.destroyAll(context);
    pageBridge.destroy();
    pendingBridge = undefined;
    throw error;
  }
}

/**
 * Warns when a stored custom CSS rule was refused by the sanitizer during normalization.
 *
 * The sanitizer's blocklist can tighten between releases -- it did, to close an escape that reached
 * the network -- and `normalizeCustomCss` discards what it refuses with no channel of its own. An
 * upgrading user would otherwise find their rules simply gone.
 */
function reportDroppedCustomCss(
  stored: unknown,
  settings: AviarySettings,
  diagnostics: Diagnostics
): void {
  if (typeof stored !== "object" || stored === null) {
    return;
  }
  const rules = (stored as { appearance?: { customCss?: unknown } }).appearance?.customCss;
  if (typeof rules !== "object" || rules === null) {
    return;
  }
  const dropped: string[] = [];
  for (const [scope, value] of Object.entries(rules as Record<string, unknown>)) {
    const kept = (settings.appearance.customCss as Record<string, string | undefined>)[scope];
    if (typeof value === "string" && value.trim().length > 0 && (kept ?? "") === "") {
      dropped.push(scope);
    }
  }
  if (dropped.length > 0) {
    diagnostics.warn("Stored custom CSS was refused and not applied", {
      scopes: dropped.join(", "),
      reason: "It uses something the current safety rules reject. Re-enter it in Appearance."
    });
  }
}

async function reconcileExtensionAdRule(
  source: BootOptions["source"],
  enabled: boolean,
  diagnostics: Diagnostics
): Promise<void> {
  const result = await requestExtensionAdRuleSync(source, enabled);
  if (!result.ok) {
    diagnostics.warn("Extension ad rule failed to sync", { error: result.error ?? "unknown" });
  }
}

/**
 * Whether Aviary should refuse X's promoted-content logger at the network layer.
 *
 * Structural ad suppression is `privacy.blockAds` alone. This is the separable half that a site
 * can observe, so it carries its own switch: turning it off leaves ads hidden while Aviary stops
 * blocking any request.
 */
function networkShieldActive(settings: { privacy: { blockAds: boolean; networkShield: boolean } }): boolean {
  return settings.privacy.blockAds && settings.privacy.networkShield;
}

