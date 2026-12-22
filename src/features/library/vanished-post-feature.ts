import type { FeatureContext, FeatureModule } from "../registry.ts";
import type { StorageGateway } from "../../platform/storage.ts";
import { mutateStored } from "../../platform/storage-lock.ts";
import { postStatusId } from "../../platform/x-dom-adapter.ts";
import { isStatusPageMissing } from "../account-cleanup/dom.ts";

const BOOKMARKS_KEY = "aviary.library.bookmarks.v1";
const CHECKPOINT_KEY = "aviary.export.checkpoints.v1";
const VANISHED_INDEX_KEY = "aviary.library.vanishedIndex.v1";
const UNAVAILABLE_SETTLE_MS = 350;
const DEDUPE_WINDOW_MS = 60_000;
const SESSION_SET_LIMIT = 512;
const SHARED_LISTENERS_KEY = "__AVIARY_VANISHED_POST_LISTENERS__";
const QUOTE_CONTAINER_SELECTOR =
  'div[role="link"][tabindex="0"], [data-testid="quoteTweet"], [data-slot="embedded-tweet-frame"]';

export type VanishedPostListener = (tweetId: string, observedAt: string | null) => void;

type SharedGlobal = typeof globalThis & {
  [SHARED_LISTENERS_KEY]?: Set<VanishedPostListener>;
};

let lifecycleGeneration = 0;
let settleTimer: ReturnType<typeof setTimeout> | null = null;
let pendingStatusId: string | null = null;
const markedSessionIds = new Set<string>();
const clearedSessionIds = new Set<string>();
let cachedIndexStorage: StorageGateway | null = null;
let cachedUnavailableIds: Set<string> | null = null;

function rememberBounded(set: Set<string>, id: string): void {
  set.add(id);
  while (set.size > SESSION_SET_LIMIT) {
    const oldest = set.keys().next().value;
    if (oldest === undefined) break;
    set.delete(oldest);
  }
}

function sharedListeners(): Set<VanishedPostListener> {
  const g = globalThis as SharedGlobal;
  g[SHARED_LISTENERS_KEY] ??= new Set<VanishedPostListener>();
  return g[SHARED_LISTENERS_KEY];
}

/**
 * Allows lazily-loaded library/export chunks in the same isolated world to sync in-memory stores
 * immediately when the core vanished-post observer patches storage.
 */
export function subscribeVanishedPostUpdates(listener: VanishedPostListener): () => void {
  const listeners = sharedListeners();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notifyVanishedPostListeners(tweetId: string, observedAt: string | null): void {
  for (const listener of [...sharedListeners()]) {
    try {
      listener(tweetId, observedAt);
    } catch {
      // Never let a listener failure break passive observation.
    }
  }
}

/**
 * Passively watches naturally visited `/status/<id>` pages for X's unavailable/deleted state.
 *
 * Registered in the core boot bundle so it works in extension lazy mode under default settings
 * without waiting for the user to open Control Center. Makes zero network requests and waits for
 * a short settle window after SPA navigation so stale error markup from a previous route never
 * marks a live post as unavailable.
 */
export const vanishedPostFeature: FeatureModule = {
  id: "library.vanishedPost",
  title: "Passive vanished-post observer",
  category: "core",

  init(ctx) {
    lifecycleGeneration += 1;
    cachedIndexStorage = null;
    cachedUnavailableIds = null;
    observeCurrentStatus(ctx);
  },

  apply(ctx) {
    observeCurrentStatus(ctx);
  },

  destroy() {
    lifecycleGeneration += 1;
    clearPendingTimer();
    markedSessionIds.clear();
    clearedSessionIds.clear();
    cachedIndexStorage = null;
    cachedUnavailableIds = null;
  },

  getStatus() {
    return {
      ok: true,
      message: `Vanished-post observer (${markedSessionIds.size} marked this session)`
    };
  }
};

function clearPendingTimer(): void {
  if (settleTimer !== null) {
    clearTimeout(settleTimer);
    settleTimer = null;
  }
  pendingStatusId = null;
}

function currentStatusId(ctx: FeatureContext): string | null {
  const pathname = ctx.route?.path ?? (typeof location !== "undefined" ? location.pathname : "");
  const match = pathname.match(/\/status\/(\d{1,25})(?:\/|$)/);
  return match?.[1] ?? null;
}

function hasLiveStatusArticle(statusId: string, doc: Document): boolean {
  const exactStatusPath = new RegExp(`/status/${statusId}(?:[/?#]|$)`);
  for (const article of Array.from(doc.querySelectorAll('article[data-testid="tweet"]'))) {
    if (postStatusId(article) === statusId) return true;
    for (const link of Array.from(article.querySelectorAll<HTMLAnchorElement>('a[href*="/status/"]'))) {
      if (link.closest(QUOTE_CONTAINER_SELECTOR) !== null) continue;
      const href = link.getAttribute("href") ?? "";
      if (exactStatusPath.test(href)) return true;
    }
  }
  return false;
}

function observeCurrentStatus(ctx: FeatureContext): void {
  const statusId = currentStatusId(ctx);
  if (!statusId) {
    clearPendingTimer();
    return;
  }
  if (pendingStatusId !== null && pendingStatusId !== statusId) {
    clearPendingTimer();
  }
  if (clearedSessionIds.has(statusId)) {
    return;
  }

  // If the live post itself rendered, cancel any pending unavailable check and clear any stale
  // `lastSeenUnavailableAt` marker on matching local records.
  if (hasLiveStatusArticle(statusId, document)) {
    clearPendingTimer();
    markedSessionIds.delete(statusId);
    rememberBounded(clearedSessionIds, statusId);
    const generation = lifecycleGeneration;
    void clearUnavailableInStorage(ctx.storage, statusId).then((changed) => {
      if (generation === lifecycleGeneration && changed) {
        notifyVanishedPostListeners(statusId, null);
      }
    }).catch((error: unknown) => {
      clearedSessionIds.delete(statusId);
      ctx.diagnostics.warn("Could not clear vanished-post marker", {
        message: error instanceof Error ? error.message : String(error)
      });
    });
    return;
  }

  if (markedSessionIds.has(statusId) || pendingStatusId === statusId) {
    return;
  }
  if (!isStatusPageMissing(document, statusId)) {
    return;
  }

  const generation = lifecycleGeneration;
  pendingStatusId = statusId;
  settleTimer = setTimeout(() => {
    settleTimer = null;
    const expectedId = pendingStatusId;
    pendingStatusId = null;
    if (generation !== lifecycleGeneration || !expectedId) return;
    if (currentStatusId(ctx) !== expectedId) return;
    if (hasLiveStatusArticle(expectedId, document)) return;
    if (!isStatusPageMissing(document, expectedId)) return;

    rememberBounded(markedSessionIds, expectedId);
    clearedSessionIds.delete(expectedId);
    const observedAt = new Date().toISOString();
    void markUnavailableInStorage(ctx.storage, expectedId, observedAt).then((changed) => {
      if (generation === lifecycleGeneration && changed) {
        notifyVanishedPostListeners(expectedId, observedAt);
      }
    }).catch((error: unknown) => {
      markedSessionIds.delete(expectedId);
      ctx.diagnostics.warn("Could not mark vanished post in local storage", {
        message: error instanceof Error ? error.message : String(error)
      });
    });
  }, UNAVAILABLE_SETTLE_MS);
}

interface StoredBookmarksLike {
  entries?: Array<{ tweetId?: unknown; lastSeenUnavailableAt?: unknown }>;
}

interface StoredCheckpointsLike {
  jobs?: Record<string, unknown>;
  records?: Record<string, Array<{ tweetId?: unknown; lastSeenUnavailableAt?: unknown }>>;
}

interface StoredVanishedIndex {
  version: 1;
  ids: string[];
}

async function readUnavailableIndex(storage: StorageGateway): Promise<Set<string>> {
  if (cachedIndexStorage === storage && cachedUnavailableIds !== null) {
    return cachedUnavailableIds;
  }
  const storedIndex = await storage.get<StoredVanishedIndex | undefined>(VANISHED_INDEX_KEY, undefined);
  if (storedIndex && storedIndex.version === 1 && Array.isArray(storedIndex.ids)) {
    const ids = new Set(storedIndex.ids.filter((id): id is string => typeof id === "string" && id.length > 0));
    cachedIndexStorage = storage;
    cachedUnavailableIds = ids;
    return ids;
  }
  // One-time seed from existing stores so legacy marked posts are still cleared when revisited,
  // while subsequent live status navigations stay O(1) without reading bookmarks or checkpoints.
  const ids = new Set<string>();
  const bmSnapshot = await storage.get<StoredBookmarksLike>(BOOKMARKS_KEY, { entries: [] });
  if (Array.isArray(bmSnapshot?.entries)) {
    for (const entry of bmSnapshot.entries) {
      if (typeof entry?.tweetId === "string" && typeof entry.lastSeenUnavailableAt === "string" && entry.lastSeenUnavailableAt.length > 0) {
        ids.add(entry.tweetId);
      }
    }
  }
  const cpSnapshot = await storage.get<StoredCheckpointsLike>(CHECKPOINT_KEY, { jobs: {}, records: {} });
  if (cpSnapshot?.records && typeof cpSnapshot.records === "object") {
    for (const list of Object.values(cpSnapshot.records)) {
      if (!Array.isArray(list)) continue;
      for (const record of list) {
        if (typeof record?.tweetId === "string" && typeof record.lastSeenUnavailableAt === "string" && record.lastSeenUnavailableAt.length > 0) {
          ids.add(record.tweetId);
        }
      }
    }
  }
  await mutateStored<StoredVanishedIndex>(storage, VANISHED_INDEX_KEY, { version: 1, ids: [] }, (existing) => {
    const merged = new Set<string>(
      existing && Array.isArray(existing.ids)
        ? existing.ids.filter((id): id is string => typeof id === "string" && id.length > 0)
        : []
    );
    for (const id of ids) merged.add(id);
    return { version: 1, ids: [...merged].slice(-5000) };
  });
  cachedIndexStorage = storage;
  cachedUnavailableIds = ids;
  return ids;
}

async function updateUnavailableIndex(
  storage: StorageGateway,
  statusId: string,
  present: boolean
): Promise<void> {
  const saved = await mutateStored<StoredVanishedIndex>(
    storage,
    VANISHED_INDEX_KEY,
    { version: 1, ids: [] },
    (existing) => {
      const merged = new Set<string>(
        existing && Array.isArray(existing.ids)
          ? existing.ids.filter((id): id is string => typeof id === "string" && id.length > 0)
          : []
      );
      if (present) merged.add(statusId);
      else merged.delete(statusId);
      return { version: 1, ids: [...merged].slice(-5000) };
    }
  );
  cachedIndexStorage = storage;
  cachedUnavailableIds = new Set(saved.ids);
}

async function markUnavailableInStorage(
  storage: StorageGateway,
  statusId: string,
  observedAt: string
): Promise<boolean> {
  const nextMs = Date.parse(observedAt);
  let changed = false;

  const bmSnapshot = await storage.get<StoredBookmarksLike>(BOOKMARKS_KEY, { entries: [] });
  const bmNeedsPatch = Array.isArray(bmSnapshot?.entries) && bmSnapshot.entries.some((entry) => {
    if (entry?.tweetId !== statusId) return false;
    const prevMs = typeof entry.lastSeenUnavailableAt === "string" ? Date.parse(entry.lastSeenUnavailableAt) : NaN;
    return !Number.isFinite(prevMs) || nextMs - prevMs >= DEDUPE_WINDOW_MS;
  });
  if (bmNeedsPatch) {
    await mutateStored<StoredBookmarksLike>(storage, BOOKMARKS_KEY, { entries: [] }, (stored) => {
      if (!Array.isArray(stored?.entries)) return stored ?? { entries: [] };
      const entries = stored.entries.map((entry) => {
        if (entry?.tweetId !== statusId) return entry;
        const prevMs = typeof entry.lastSeenUnavailableAt === "string" ? Date.parse(entry.lastSeenUnavailableAt) : NaN;
        if (Number.isFinite(prevMs) && nextMs - prevMs < DEDUPE_WINDOW_MS) return entry;
        changed = true;
        return { ...entry, lastSeenUnavailableAt: observedAt };
      });
      return { ...stored, entries };
    });
  }

  const cpSnapshot = await storage.get<StoredCheckpointsLike>(CHECKPOINT_KEY, { jobs: {}, records: {} });
  const cpNeedsPatch = Boolean(
    cpSnapshot?.records &&
    Object.values(cpSnapshot.records).some((list) =>
      Array.isArray(list) && list.some((record) => {
        if (record?.tweetId !== statusId) return false;
        const prevMs = typeof record.lastSeenUnavailableAt === "string" ? Date.parse(record.lastSeenUnavailableAt) : NaN;
        return !Number.isFinite(prevMs) || nextMs - prevMs >= DEDUPE_WINDOW_MS;
      })
    )
  );
  if (cpNeedsPatch) {
    await mutateStored<StoredCheckpointsLike>(storage, CHECKPOINT_KEY, { jobs: {}, records: {} }, (stored) => {
      if (!stored?.records || typeof stored.records !== "object") return stored ?? { jobs: {}, records: {} };
      const nextRecords: Record<string, Array<{ tweetId?: unknown; lastSeenUnavailableAt?: unknown }>> = {};
      for (const [jobId, list] of Object.entries(stored.records)) {
        if (!Array.isArray(list)) {
          nextRecords[jobId] = list;
          continue;
        }
        nextRecords[jobId] = list.map((record) => {
          if (record?.tweetId !== statusId) return record;
          const prevMs = typeof record.lastSeenUnavailableAt === "string" ? Date.parse(record.lastSeenUnavailableAt) : NaN;
          if (Number.isFinite(prevMs) && nextMs - prevMs < DEDUPE_WINDOW_MS) return record;
          changed = true;
          return { ...record, lastSeenUnavailableAt: observedAt };
        });
      }
      return { ...stored, records: nextRecords };
    });
  }

  if (changed) {
    await updateUnavailableIndex(storage, statusId, true);
  }
  return changed;
}

async function clearUnavailableInStorage(
  storage: StorageGateway,
  statusId: string
): Promise<boolean> {
  const unavailableIds = await readUnavailableIndex(storage);
  if (!unavailableIds.has(statusId)) {
    return false;
  }
  let changed = false;

  const bmSnapshot = await storage.get<StoredBookmarksLike>(BOOKMARKS_KEY, { entries: [] });
  const bmNeedsClear = Array.isArray(bmSnapshot?.entries) && bmSnapshot.entries.some(
    (entry) => entry?.tweetId === statusId && typeof entry.lastSeenUnavailableAt === "string" && entry.lastSeenUnavailableAt.length > 0
  );
  if (bmNeedsClear) {
    await mutateStored<StoredBookmarksLike>(storage, BOOKMARKS_KEY, { entries: [] }, (stored) => {
      if (!Array.isArray(stored?.entries)) return stored ?? { entries: [] };
      const entries = stored.entries.map((entry) => {
        if (entry?.tweetId !== statusId || !entry.lastSeenUnavailableAt) return entry;
        changed = true;
        return { ...entry, lastSeenUnavailableAt: null };
      });
      return { ...stored, entries };
    });
  }

  const cpSnapshot = await storage.get<StoredCheckpointsLike>(CHECKPOINT_KEY, { jobs: {}, records: {} });
  const cpNeedsClear = Boolean(
    cpSnapshot?.records &&
    Object.values(cpSnapshot.records).some((list) =>
      Array.isArray(list) && list.some(
        (record) => record?.tweetId === statusId && typeof record.lastSeenUnavailableAt === "string" && record.lastSeenUnavailableAt.length > 0
      )
    )
  );
  if (cpNeedsClear) {
    await mutateStored<StoredCheckpointsLike>(storage, CHECKPOINT_KEY, { jobs: {}, records: {} }, (stored) => {
      if (!stored?.records || typeof stored.records !== "object") return stored ?? { jobs: {}, records: {} };
      const nextRecords: Record<string, Array<{ tweetId?: unknown; lastSeenUnavailableAt?: unknown }>> = {};
      for (const [jobId, list] of Object.entries(stored.records)) {
        if (!Array.isArray(list)) {
          nextRecords[jobId] = list;
          continue;
        }
        nextRecords[jobId] = list.map((record) => {
          if (record?.tweetId !== statusId || !record.lastSeenUnavailableAt) return record;
          changed = true;
          return { ...record, lastSeenUnavailableAt: null };
        });
      }
      return { ...stored, records: nextRecords };
    });
  }

  await updateUnavailableIndex(storage, statusId, false);
  return changed;
}
