import {
  reportStorageError,
  StorageUnreadableError,
  tryRead,
  unreadable,
  type StorageGateway,
  type StorageWriteOptions,
  type StorageStatus,
  type StoredRead
} from "./storage.ts";
import { isSplitKey, ownerOfPiece, SplitValues } from "./split-values.ts";
import { withStorageLock } from "./storage-lock.ts";
import { hashStorageValue } from "./storage-value-hash.ts";
import {
  inferStorageFence,
  isStorageFenceError,
  isStorageLockFence,
  StorageFenceLostError,
  type StorageLockFence
} from "./storage-fence.ts";

export const DURABLE_STORAGE_SCHEMA_VERSION = 1;

/**
 * Keys written into the legacy store while the durable backend was unavailable. Lives in legacy
 * rather than the backend for the obvious reason: the backend is what failed.
 */
// Deliberately unversioned: `#isDurable` routes any `aviary.*.vN` key to the backend, and this
// one must stay in the legacy realm. The name says which realm it belongs to.
export const PENDING_WRITES_KEY = "aviary.durable.pending";
export const PENDING_WRITES_SCHEMA_VERSION = 2;
const PENDING_WRITES_LOCK = "durable.pending-writes";
const DURABLE_MIGRATION_LOCK = "durable.migration";
const DURABLE_PENDING_MARKER_PREFIX = "__aviary_pending__:";
/**
 * Set in the legacy store once the database has worked here. Without it, an outage and a browser
 * that never had a working database look the same, and only the first has data to protect.
 */
const DURABLE_READY_KEY = "aviary.durable.ready";
/** Marks an error the storage background sent back, as opposed to one that means nobody answered. */
export const DURABLE_CLOSED_CODE = "durable-storage-closed";
/** A restarted extension worker answers on the second try, so a failed read is asked again first. */
const READ_RETRY_DELAYS_MS = [50, 250] as const;
const RECOVER_AFTER_MS = 1_000;
const RECOVER_AFTER_MAX_MS = 60_000;

/** Base stores seed migration; legacy-key enumeration also discovers every dynamic profile key. */
export const DURABLE_STORAGE_KEYS = [
  "aviary.profiles.v1",
  "aviary.profile.active.v1",
  "aviary.profile.migration.v1",
  "aviary.settings.v1",
  "aviary.backup.status.v1",
  "aviary.integration.usage.v1",
  "aviary.export.checkpoints.v1",
  "aviary.export.obsidian.v1",
  "aviary.queryIds.v1",
  "aviary.media.history.v1",
  "aviary.media.queue.v1",
  "aviary.aria2.history.v1",
  "aviary.hiddenPosts.v1",
  "aviary.seenPosts.v1",
  "aviary.readingMarkers.v1",
  "aviary.catchUp.v1",
  "aviary.media.last-download.v1",
  "aviary.cleanupQueue.v1",
  "aviary.accountCleanup.v1",
  "aviary.accountCleanup.deleted.v1",
  "aviary.userNotes.v1",
  "aviary.mutedAccounts.v1",
  "aviary.audit.v1",
  "aviary.firstRun.v1",
  "aviary.featureSwitch.told.v1",
  "aviary.diagnostics.v1",
  "aviary.background.diagnostics.v1",
  "aviary.updateCheck.v1",
  "aviary.featureSwitch.v1",
  "aviary.adObservations.v1",
  "aviary.library.bookmarks.v1",
  "aviary.library.vanishedIndex.v1",
  "aviary.snapshots.v1",
  "aviary.library.underTheHood.v1",
  "aviary.semanticIndex.v1",
  "aviary.archive.imports.v1",
  "aviary.archive.library.v1",
  "aviary.waczSigning.v1"
] as const;

/** One stored collection and the bytes its values occupy, measured rather than guessed. */
export interface DurableCollectionUsage {
  /** The name it is stored under, e.g. `aviary.library.bookmarks.v1`, or `aviary.profile.<id>.…`. */
  key: string;
  bytes: number;
  records: number;
}

/**
 * What the local library actually occupies.
 *
 * `totalBytes` is the sum of the measured collections, which is a different number from the
 * browser's `usage`: the browser counts index overhead, tombstones it has not compacted, and every
 * other origin-scoped store, and it is explicitly documented as approximate. Reporting one as the
 * other would be a filesystem claim this cannot make, so both are carried and the readout says
 * which is which.
 */
export interface DurableStorageBreakdown {
  totalBytes: number;
  collections: DurableCollectionUsage[];
  /**
   * The browser's own split of origin usage by storage type, where it provides one. Chromium fills
   * `usageDetails`; Firefox and Safari do not, and `null` is how the readout says so rather than
   * printing a zero.
   */
  usageDetails: Record<string, number> | null;
}

export interface DurableStorageEstimate {
  usage?: number;
  quota?: number;
  /** Chromium's per-storage-type split. Absent where the browser does not provide one. */
  usageDetails?: Record<string, number>;
  /**
   * Whether this origin's storage is exempt from eviction, or `undefined` where the browser does
   * not answer. Best-effort storage is the default everywhere, and a browser under disk pressure
   * clears it without asking, which for Aviary means the whole local library.
   */
  persisted?: boolean;
}

export interface DurableStorageMeta {
  schemaVersion: number;
  migratedKeys: string[];
  migratedAt: string | null;
}

export interface DurablePendingWrite {
  id: string;
  key: string;
  kind: "put" | "remove";
  value?: unknown;
  /** Stable receipt identity carried into the durable value or tombstone. */
  operationId?: string;
  /** Monotonic wall-clock order with the ID as a deterministic tie-breaker. */
  operationOrder?: number;
  /** Saved while the database wouldn't open and nobody knew what it held, so it never replaces anything. */
  blind?: boolean;
}

export interface DurableOperation {
  operationId: string;
  operationOrder: number;
}

export interface DurablePendingWriteReceipt {
  id: string;
  key: string;
  kind: "put" | "remove";
  valueHash: string | null;
}

/** Distinguishes an absent record from a committed tombstone without exposing removed values. */
export interface DurableStorageRead {
  found: boolean;
  removed: boolean;
  value?: unknown;
  /** The change that put it there, which says whether it or a waiting change is newer. */
  operation?: DurableOperation;
}

/** Small interface keeps migration logic testable without shipping an IndexedDB dependency. */
export interface DurableStorageBackend {
  get(key: string): Promise<unknown | undefined>;
  /** Optional state-aware read used to keep tombstones from falling back to stale legacy values. */
  read?(key: string): Promise<DurableStorageRead>;
  put(
    key: string,
    value: unknown,
    fence?: StorageLockFence,
    operation?: DurableOperation,
    options?: StorageWriteOptions
  ): Promise<void>;
  remove(key: string, fence?: StorageLockFence, operation?: DurableOperation): Promise<void>;
  getMeta(): Promise<DurableStorageMeta | undefined>;
  putMany(
    entries: ReadonlyArray<readonly [string, unknown]>,
    meta: DurableStorageMeta,
    options?: { legacySource?: string }
  ): Promise<readonly string[] | undefined>;
  /**
   * Replaces each key whose record still holds what an earlier copy from the same `source`'s old
   * database wrote, untouched since, and leaves every other key as it is. Resolves to the keys it
   * replaced.
   */
  replaceLegacyEntries?(
    entries: ReadonlyArray<readonly [string, unknown]>,
    source: string
  ): Promise<readonly string[]>;
  stagePendingWrite(write: DurablePendingWrite, fence?: StorageLockFence): Promise<void>;
  commitPendingWrite(write: DurablePendingWrite, fence?: StorageLockFence): Promise<DurablePendingWriteReceipt>;
  estimate(): Promise<DurableStorageEstimate>;
  /**
   * Measured bytes per stored collection. Optional: a backend that cannot enumerate its own values
   * reports nothing rather than a fabricated breakdown.
   */
  measure?(): Promise<DurableStorageBreakdown>;
}

export interface DurableStorageOptions {
  backend?: DurableStorageBackend | null;
  namespace?: string;
  legacyBackend?: "legacy" | "userscript-manager";
  /** Waits before each repeat of a failed read. */
  retryDelaysMs?: readonly number[];
  /** How long after a failure to try the database again. Doubles while it keeps failing. */
  recoverAfterMs?: number;
}

export const DURABLE_DATABASE_NAME = "aviary.durable.v1";
export const DURABLE_OBJECT_STORE = "values";
export const DURABLE_META_KEY = "__aviary_meta__";

export interface DurableIndexedValue {
  key: string;
  value: unknown;
  updatedAt: string;
  /** Fence metadata makes a late IndexedDB transaction reject rather than overwrite a newer owner. */
  fence?: StorageLockFence;
  /** Tombstones retain a remove's ordering without exposing a value on read. */
  removed?: boolean;
  /** Applied-operation receipt committed with the value or tombstone. */
  operationId?: string;
  operationOrder?: number;
  /**
   * The site (x.com, twitter.com, pro.x.com) whose old page-origin database this value was copied
   * from, when it hasn't been written since. Every other write builds a new record without it, so
   * it marks a value a later pass of that same site's copy may still replace. Each site had its
   * own old database, and one site's copy never replaces another's.
   */
  legacySource?: string;
}

interface PendingWriteLedger {
  schemaVersion: typeof PENDING_WRITES_SCHEMA_VERSION;
  entries: DurablePendingWrite[];
}

interface DurablePendingMarker {
  schemaVersion: 1;
  write: DurablePendingWrite;
  valueHash: string | null;
  fence?: StorageLockFence;
}

/**
 * Routes versioned stores to IndexedDB and leaves small unversioned preferences on the existing
 * gateway. The old value is removed only after the IndexedDB transaction has committed, so an
 * interrupted upgrade retains a recoverable legacy copy.
 */
export class DurableStorageGateway implements StorageGateway {
  readonly #legacy: StorageGateway;
  readonly #backend: DurableStorageBackend | null;
  readonly #namespace: string;
  readonly #legacyBackend: "legacy" | "userscript-manager";
  #initialized = false;
  #initPromise: Promise<StorageStatus> | null = null;
  #usable = true;
  #keys: readonly string[] = DURABLE_STORAGE_KEYS;
  /** Keys whose last read failed. Nothing is written to one of these until a read succeeds. */
  readonly #unreadable = new Set<string>();
  readonly #retryDelaysMs: readonly number[];
  readonly #recoverAfterMs: number;
  #failedRecoveries = 0;
  #recoverAt = 0;
  #recovering: Promise<unknown> | null = null;
  #ready = false;
  /** Whether the last failure was the background saying the database won't open. */
  #closed = false;
  /**
   * Keys with a change in the journal that may not be in the database, and that change's order.
   * Every tab shares the journal, so this is read again before each change and is only a guess in
   * between.
   */
  #waiting = new Map<string, number>();
  /** The order of the newest change this session knows the database holds, by scoped key. */
  readonly #stored = new Map<string, number>();
  /** The captured posts are one value to every caller and many small ones underneath. */
  readonly #split = new SplitValues({
    read: (key) => this.#read<unknown>(key, undefined),
    set: (key, value, fence) => {
      // Parts are only written once the index that lists them was read, and one whose number was
      // free holds nothing. So a read of it that failed earlier says nothing about this write.
      if (ownerOfPiece(key) !== key) this.#unreadable.delete(key);
      return this.#set(key, value, fence);
    },
    remove: (key, fence) => this.#remove(key, fence),
    lookAgain: (key) => this.#noteWaiting(key),
    takesParts: () => !this.#backend || this.#usable
  });
  #status: StorageStatus = {
    backend: "legacy",
    schemaVersion: 0,
    migratedKeys: 0,
    usageBytes: null,
    quotaBytes: null,
    persistence: "unknown",
    pendingWrites: 0,
    lastError: null
  };

  constructor(
    legacy: StorageGateway,
    backend: DurableStorageBackend | null,
    namespace = "aviary",
    legacyBackend: "legacy" | "userscript-manager" = "legacy",
    timing: Pick<DurableStorageOptions, "retryDelaysMs" | "recoverAfterMs"> = {}
  ) {
    this.#retryDelaysMs = timing.retryDelaysMs ?? READ_RETRY_DELAYS_MS;
    this.#recoverAfterMs = timing.recoverAfterMs ?? RECOVER_AFTER_MS;
    this.#legacy = legacy;
    this.#backend = backend;
    this.#namespace = namespace;
    this.#legacyBackend = legacyBackend;
    if (backend) {
      this.#status.backend = "indexeddb";
    } else {
      this.#status.backend = legacyBackend;
      if (legacyBackend === "userscript-manager") {
        this.#status.schemaVersion = DURABLE_STORAGE_SCHEMA_VERSION;
      }
    }
  }

  async initialize(keys: readonly string[] = DURABLE_STORAGE_KEYS): Promise<StorageStatus> {
    if (this.#initialized) {
      return this.getStatus();
    }
    if (this.#initPromise) {
      return this.#initPromise;
    }
    if (!this.#backend) {
      this.#initialized = true;
      return this.getStatus();
    }

    this.#keys = keys;
    const pending = this.#runInitialize(keys).finally(() => {
      if (this.#initPromise === pending) {
        this.#initPromise = null;
      }
    });
    this.#initPromise = pending;
    return pending;
  }

  async #runInitialize(keys: readonly string[]): Promise<StorageStatus> {
    // Writes made during a previous fallback session live only in legacy, and the migration below
    // deliberately refuses to overwrite a key the backend already holds -- which is correct for a
    // first migration and exactly wrong here, because those legacy values are the *newer* ones.
    // Reconciling them first is what stops a fallback session from being silently reverted.
    try {
      await this.#reconcilePendingWrites();
      const meta = await withStorageLock(DURABLE_MIGRATION_LOCK, async () => {
        const previous = await this.#backend!.getMeta();
        const migratedKeys = new Set(previous?.migratedKeys ?? []);
        const entries: Array<readonly [string, unknown]> = [];
        const discoveredKeys = this.#legacy.keys ? await this.#legacy.keys() : [];
        const scopedKeys = [...new Set([
          ...keys.map((key) => this.#scope(key)),
          ...discoveredKeys.filter((key) => this.#isDurable(key)).map((key) => this.#scope(key))
        ])];

        for (const key of scopedKeys) {
          const existing = await this.#readBackend(key);
          if (!existing) continue;
          if (existing.found) {
            migratedKeys.add(key);
            continue;
          }
          const legacy = await tryRead<unknown>(this.#legacy, key, undefined);
          if (!legacy.ok) {
            // It stays where it is for now. The next read of it tries again.
            this.#unreadable.add(key);
          } else if (legacy.value !== undefined) {
            entries.push([key, legacy.value]);
            migratedKeys.add(key);
          }
        }

        const nextMeta: DurableStorageMeta = {
          schemaVersion: DURABLE_STORAGE_SCHEMA_VERSION,
          migratedKeys: [...migratedKeys].sort(),
          migratedAt: previous?.migratedAt ?? new Date().toISOString()
        };
        let skippedKeys = new Set<string>();
        if (entries.length > 0 || !previous || nextMeta.migratedKeys.length !== previous.migratedKeys.length) {
          const skipped = await this.#backend!.putMany(entries, nextMeta);
          if (Array.isArray(skipped)) {
            skippedKeys = new Set(skipped);
          }
        }

        // A committed transaction is not enough evidence to delete the only old copy. Hash every
        // value we actually inserted as read back through the backend first; keys skipped because
        // another tab already committed a newer value or tombstone are intentionally preserved.
        await Promise.all(
          entries
            .filter(([key]) => !skippedKeys.has(key))
            .map(([key, value]) => verifyBackendValue(this.#backend!, key, value))
        );

        for (const [key] of entries) {
          try {
            await this.#legacy.remove(key);
          } catch (error) {
            reportStorageError(key, error, "write");
          }
        }

        return nextMeta;
      }, { restoreGate: false });

      this.#status.schemaVersion = meta.schemaVersion;
      this.#status.migratedKeys = meta.migratedKeys.length;
      this.#usable = true;
      this.#failedRecoveries = 0;
      this.#status.backend = "indexeddb";
      if (this.#unreadable.size === 0) this.#status.lastError = null;
      await this.#markReady();
      await this.refreshEstimate();
    } catch (error) {
      this.#fallback(error);
    } finally {
      this.#initialized = true;
    }
    return this.getStatus();
  }

  getStatus(): StorageStatus {
    return { ...this.#status };
  }

  async refreshEstimate(): Promise<StorageStatus> {
    if (!this.#backend || !this.#usable) {
      return this.getStatus();
    }
    try {
      const estimate = await this.#backend.estimate();
      this.#status.usageBytes = finiteOrNull(estimate.usage);
      this.#status.quotaBytes = finiteOrNull(estimate.quota);
      this.#status.persistence =
        estimate.persisted === undefined ? "unknown" : estimate.persisted ? "persisted" : "best-effort";
    } catch (error) {
      reportStorageError("aviary.durable.estimate", error, "read");
    }
    return this.getStatus();
  }

  /**
   * The measured breakdown, or `null` where this session's backend cannot enumerate itself.
   *
   * A userscript manager and the legacy fallback both store values behind an API with no cursor,
   * so they answer nothing rather than a total assembled from the keys Aviary happens to remember.
   */
  async measureCollections(): Promise<DurableStorageBreakdown | null> {
    await this.#ensureInitialized();
    if (!this.#backend || !this.#usable || typeof this.#backend.measure !== "function") {
      return null;
    }
    try {
      const breakdown = await this.#backend.measure();
      return {
        totalBytes: breakdown.totalBytes,
        collections: joinPieces(breakdown.collections),
        usageDetails: breakdown.usageDetails
      };
    } catch (error) {
      reportStorageError("aviary.durable.measure", error, "read");
      return null;
    }
  }

  async get<T>(key: string, fallback: T): Promise<T> {
    return (await this.read(key, fallback)).value;
  }

  async read<T>(key: string, fallback: T, forChange = false): Promise<StoredRead<T>> {
    const scopedKey = this.#scope(key);
    if (forChange && !(await this.#noteWaiting(scopedKey))) return { value: fallback, ok: false };
    if (!isSplitKey(scopedKey)) return this.#read(key, fallback);
    const { value, ok } = await this.#split.read(scopedKey);
    return { value: value === undefined ? fallback : value as T, ok };
  }

  async set<T>(
    key: string,
    value: T,
    fence?: StorageLockFence,
    options?: StorageWriteOptions
  ): Promise<void> {
    const scopedKey = this.#scope(key);
    const effectiveFence = fence ?? inferStorageFence(scopedKey);
    if (!(await this.#noteWaiting(scopedKey))) throw unreadable(key, "write");
    if (isSplitKey(scopedKey)) {
      if (options?.strict) throw new Error(`${key} is kept in parts, which can't be written strictly.`);
      await this.#split.write(scopedKey, value, effectiveFence);
    } else {
      await this.#set(key, value, effectiveFence, options);
    }
  }

  async remove(key: string, fence?: StorageLockFence): Promise<void> {
    const scopedKey = this.#scope(key);
    const effectiveFence = fence ?? inferStorageFence(scopedKey);
    if (!(await this.#noteWaiting(scopedKey))) throw unreadable(key, "write");
    if (isSplitKey(scopedKey)) await this.#split.remove(scopedKey, effectiveFence);
    else await this.#remove(key, effectiveFence);
  }

  async #read<T>(key: string, fallback: T): Promise<StoredRead<T>> {
    if (!this.#isDurable(key)) {
      return tryRead(this.#legacy, key, fallback);
    }
    await this.#ensureInitialized();
    if (!this.#backend || !this.#usable) {
      return this.#backend ? this.#readFallback(key, fallback) : tryRead(this.#legacy, key, fallback);
    }

    const scopedKey = this.#scope(key);
    try {
      const write = this.#waiting.has(scopedKey) ? await this.#waitingWrite(key) : undefined;
      // The journal may hold something newer than the database, and it can't be read right now.
      if (write === null) return this.#cantRead(scopedKey, fallback);
      const stored = await this.#readBackend(scopedKey);
      if (!stored) {
        return { value: fallback, ok: false };
      }
      // Clearing the journal can fail after a newer save went in, or its tab can close in between.
      if (write && !(stored.found && receiptDominates(stored.operation, write))) {
        return { value: write.kind === "put" ? write.value as T : fallback, ok: true };
      }
      if (stored.found) {
        return { value: stored.removed ? fallback : stored.value as T, ok: true };
      }
      const { value: legacy, ok } = await tryRead<T | undefined>(this.#legacy, key, undefined);
      if (!ok) return this.#cantRead(scopedKey, fallback);
      if (legacy !== undefined) {
        // Only if there's still nothing there: another tab may have moved it by now and saved since.
        const skipped = await this.#backend.putMany([[scopedKey, legacy]], {
          schemaVersion: DURABLE_STORAGE_SCHEMA_VERSION,
          migratedKeys: [scopedKey],
          migratedAt: new Date().toISOString()
        });
        if (skipped?.includes(scopedKey)) {
          const newer = await this.#readBackend(scopedKey);
          if (!newer) return { value: fallback, ok: false };
          return { value: newer.found && !newer.removed ? newer.value as T : fallback, ok: true };
        }
        await verifyBackendValue(this.#backend, scopedKey, legacy);
        try {
          await this.#legacy.remove(key);
        } catch (error) {
          reportStorageError(scopedKey, error, "write");
        }
        return { value: legacy, ok: true };
      }
      return { value: fallback, ok: true };
    } catch (error) {
      this.#fallback(error);
      return this.#readFallback(key, fallback);
    }
  }

  /** Nothing is saved over a value whose last read failed. */
  #cantRead<T>(scopedKey: string, fallback: T): StoredRead<T> {
    this.#unreadable.add(scopedKey);
    return { value: fallback, ok: false };
  }

  async #set(
    key: string,
    value: unknown,
    effectiveFence: StorageLockFence | undefined,
    options?: StorageWriteOptions
  ): Promise<void> {
    if (!this.#isDurable(key)) {
      await this.#legacy.set(key, value, effectiveFence);
      return;
    }
    await this.#ensureInitialized();
    // The second net, for a value that was read and is being replaced by hand.
    if (this.#unreadable.has(this.#scope(key))) {
      if (!options?.replace || !(await this.#read(key, null)).ok) throw unreadable(key, "write");
    }
    const operation = await this.#nextOperation(key);
    if (!this.#backend || !this.#usable) {
      if (this.#backend) {
        if (options?.strict) throw new Error(`${key} can't be confirmed on disk right now.`);
        await this.#markPending(key, "put", value, effectiveFence, operation);
      } else {
        await this.#legacy.set(key, value, effectiveFence);
      }
      return;
    }

    const scopedKey = this.#scope(key);
    try {
      await this.#backend.put(scopedKey, value, effectiveFence, operation, options);
    } catch (error) {
      if (effectiveFence && isStorageFenceError(error)) throw error;
      this.#fallback(error);
      if (options?.strict) throw error;
      await this.#markPending(key, "put", value, effectiveFence, operation);
      return;
    }
    await this.#settleWaiting(key);
    try {
      await this.#legacy.remove(key, effectiveFence);
    } catch (error) {
      if (effectiveFence && isStorageFenceError(error)) throw error;
      reportStorageError(scopedKey, error, "write");
      await this.#markPending(key, "put", value, effectiveFence, operation);
    }
    await this.refreshEstimate();
  }

  async #remove(key: string, effectiveFence: StorageLockFence | undefined): Promise<void> {
    if (!this.#isDurable(key)) {
      await this.#legacy.remove(key, effectiveFence);
      return;
    }
    await this.#ensureInitialized();
    const operation = await this.#nextOperation(key);
    if (!this.#backend || !this.#usable) {
      if (this.#backend) {
        await this.#markPending(key, "remove", undefined, effectiveFence, operation);
      } else {
        await this.#legacy.remove(key, effectiveFence);
      }
      return;
    }

    const scopedKey = this.#scope(key);
    try {
      await this.#backend.remove(scopedKey, effectiveFence, operation);
    } catch (error) {
      if (effectiveFence && isStorageFenceError(error)) throw error;
      this.#fallback(error);
      await this.#markPending(key, "remove", undefined, effectiveFence, operation);
      return;
    }
    await this.#settleWaiting(key);
    try {
      await this.#legacy.remove(key, effectiveFence);
    } catch (error) {
      if (effectiveFence && isStorageFenceError(error)) throw error;
      reportStorageError(scopedKey, error, "write");
      await this.#markPending(key, "remove", undefined, effectiveFence, operation);
    }
    await this.refreshEstimate();
  }

  async #ensureInitialized(): Promise<void> {
    if (!this.#initialized || this.#initPromise) {
      await this.initialize();
    }
    if (this.#backend && !this.#usable) {
      await this.#recover();
    }
  }

  /** Tries the database again after a failure, so an outage ends without a reload. */
  async #recover(): Promise<void> {
    if (this.#recovering) {
      await this.#recovering;
      return;
    }
    if (Date.now() < this.#recoverAt) {
      return;
    }
    const attempt = this.#runInitialize(this.#keys).finally(() => {
      this.#recovering = null;
    });
    this.#recovering = attempt;
    await attempt;
  }

  /**
   * One value from the database, asked for again if the first answer is lost.
   *
   * Returns `null` when this value alone can't be read. When nothing can, it throws, and the
   * caller moves the whole session to the fallback.
   */
  async #readBackend(scopedKey: string): Promise<DurableStorageRead | null> {
    let failure: unknown;
    for (let attempt = 0; attempt <= this.#retryDelaysMs.length; attempt += 1) {
      if (attempt > 0) {
        const wait = this.#retryDelaysMs[attempt - 1];
        await new Promise<void>((resolve) => {
          setTimeout(resolve, wait);
        });
      }
      try {
        const stored = await readDurableBackend(this.#backend!, scopedKey);
        this.#unreadable.delete(scopedKey);
        if (stored.operation) this.#stored.set(scopedKey, stored.operation.operationOrder);
        return stored;
      } catch (error) {
        failure = error;
      }
    }
    this.#unreadable.add(scopedKey);
    if (!(await this.#answers())) {
      throw failure;
    }
    this.#status.lastError = failure instanceof Error ? failure.message : String(failure);
    reportStorageError(scopedKey, failure, "read");
    return null;
  }

  async #answers(): Promise<boolean> {
    try {
      await this.#backend!.getMeta();
      return true;
    } catch {
      return false;
    }
  }

  async #markReady(): Promise<void> {
    if (this.#ready) return;
    this.#ready = true;
    try {
      if ((await this.#legacy.get<unknown>(DURABLE_READY_KEY, null)) !== true) {
        await this.#legacy.set(DURABLE_READY_KEY, true);
      }
    } catch (error) {
      reportStorageError(DURABLE_READY_KEY, error, "write");
    }
  }

  /**
   * Whether the database may hold something this session can't see.
   *
   * It does if it has ever worked here. Releases before the ready key existed never said so, and a
   * lost message is no evidence either way, so without the key only an answer that the database
   * won't open counts as "no".
   */
  async #mayHoldData(): Promise<boolean> {
    if (this.#ready || !this.#closed) return true;
    try {
      const { value, ok } = await tryRead<unknown>(this.#legacy, DURABLE_READY_KEY, null);
      return !ok || value === true;
    } catch {
      return true;
    }
  }

  /**
   * Looks at the journal before a change. Another tab may have saved there while the database was
   * out of its reach, and a change built on the database alone would then replace what it saved.
   * False when the journal can't be read, and then the change has to wait.
   */
  async #noteWaiting(scopedKey: string): Promise<boolean> {
    if (!this.#backend || !this.#isDurable(scopedKey)) return true;
    await this.#ensureInitialized();
    // While the database is out, reads and writes go through the journal anyway.
    if (!this.#usable) return true;
    const pending = await this.#readPendingWrites();
    if (pending) this.#waiting = this.#newerThanDatabase(pending.values());
    return pending !== null;
  }

  /** A blind change was made without knowing what the database holds, so it isn't newer than that. */
  #newerThanDatabase(writes: Iterable<DurablePendingWrite>): Map<string, number> {
    return new Map([...writes]
      .filter((write) => !write.blind)
      .map((write) => [this.#scope(write.key), write.operationOrder ?? 0]));
  }

  /** The change waiting for a key, or null when the journal can't be read. */
  async #waitingWrite(key: string): Promise<DurablePendingWrite | undefined | null> {
    return withStorageLock(PENDING_WRITES_LOCK, async () => {
      const pending = await this.#readPendingWrites();
      return pending && pending.get(key);
    }, { restoreGate: false });
  }

  /** The journal, for a change to it. One built on a failed read would drop everything in it. */
  async #pendingWritesToChange(): Promise<Map<string, DurablePendingWrite>> {
    const pending = await this.#readPendingWrites();
    if (!pending) throw new StorageUnreadableError(PENDING_WRITES_KEY);
    return pending;
  }

  /** The database now holds something newer than the change that was waiting. */
  async #settleWaiting(key: string): Promise<void> {
    if (!this.#waiting.delete(this.#scope(key))) return;
    try {
      this.#status.pendingWrites = await withStorageLock(PENDING_WRITES_LOCK, async (fence) => {
        const pending = await this.#pendingWritesToChange();
        if (pending.delete(key)) await this.#writePendingWrites(pending, fence);
        return pending.size;
      }, { restoreGate: false });
    } catch (error) {
      // It is older than what was just stored, so reads pass over it and the next start drops it.
      reportStorageError(PENDING_WRITES_KEY, error, "write");
    }
  }

  #isDurable(key: string): boolean {
    const scoped = this.#scope(key);
    return scoped.startsWith(`${this.#namespace}.`) && /\.v\d+$/.test(scoped);
  }

  #scope(key: string): string {
    if (this.#namespace.length === 0 || key.startsWith(`${this.#namespace}.`)) {
      return key;
    }
    return `${this.#namespace}.${key}`;
  }

  #fallback(error: unknown): void {
    this.#usable = false;
    this.#closed = (error as { code?: unknown } | null)?.code === DURABLE_CLOSED_CODE;
    this.#recoverAt = Date.now() + Math.min(
      this.#recoverAfterMs * 2 ** Math.min(this.#failedRecoveries, 10),
      RECOVER_AFTER_MAX_MS
    );
    this.#failedRecoveries += 1;
    this.#status.backend = "indexeddb-fallback";
    this.#status.lastError = error instanceof Error ? error.message : String(error);
    reportStorageError("aviary.durable", error, "write");
  }

  /** Newer than anything known to be stored or waiting, even after the computer's clock was set back. */
  async #nextOperation(key: string): Promise<DurableOperation> {
    const scopedKey = this.#scope(key);
    // Another tab can add to the journal while the database is out.
    const held = this.#backend && !this.#usable ? await this.#waitingWrite(key) : undefined;
    return createDurableOperation(Math.max(
      this.#waiting.get(scopedKey) ?? 0,
      this.#stored.get(scopedKey) ?? 0,
      held?.operationOrder ?? 0
    ));
  }

  /**
   * Records that `key` was written (or removed) into legacy while the backend was unavailable, so
   * the next healthy boot knows legacy holds the newer value. Kept in the legacy store on purpose:
   * the backend is the thing that just failed.
   */
  async #markPending(
    key: string,
    kind: "put" | "remove",
    value?: unknown,
    _fence?: StorageLockFence,
    operation?: DurableOperation
  ): Promise<void> {
    try {
      this.#status.pendingWrites = await withStorageLock(PENDING_WRITES_LOCK, async (fence) => {
        const pending = await this.#pendingWritesToChange();
        // A change to a journaled value stands on whatever that value stood on.
        const held = pending.get(key);
        const blind = held ? held.blind : !(await this.#mayHoldData());
        addPendingWrite(pending, {
          id: createPendingWriteId(),
          key,
          kind,
          ...(kind === "put" ? { value } : {}),
          ...(operation ?? {}),
          ...(blind ? { blind } : {})
        });
        await this.#writePendingWrites(pending, fence);
        return pending.size;
      }, { restoreGate: false });
    } catch (error) {
      reportStorageError(PENDING_WRITES_KEY, error, "write");
      throw error;
    }
  }

  /**
   * Folds a previous fallback session's writes back into the backend. Legacy wins here -- and only
   * here -- because a key reaches this list only by being written while the backend was down.
   */
  async #reconcilePendingWrites(): Promise<void> {
    if (!this.#backend) {
      return;
    }
    await withStorageLock(PENDING_WRITES_LOCK, async (fence) => {
      const pending = await this.#pendingWritesToChange();
      this.#status.pendingWrites = pending.size;
      if (pending.size === 0) return;

      const waiting = new Map<string, DurablePendingWrite>();
      for (const [id, write] of pending) {
        const scopedWrite = { ...write, key: this.#scope(write.key) };
        try {
          if (write.blind) {
            const stored = await readDurableBackend(this.#backend!, scopedWrite.key);
            if (stored.found && !stored.removed) {
              reportStorageError(write.key, new Error("Kept the saved data found here over a change made without it."), "write");
              continue;
            }
          }
          await this.#backend!.stagePendingWrite(scopedWrite, fence);
          const receipt = await this.#backend!.commitPendingWrite(scopedWrite, fence);
          await verifyPendingWriteReceipt(scopedWrite, receipt);
        } catch (error) {
          reportStorageError(write.key, error, "write");
          // One change that won't go in must not keep every other store on the fallback. It stays
          // in the journal for the next try. If nothing answers, this is an outage.
          if (!(await this.#answers())) throw error;
          waiting.set(id, write);
        }
      }

      // Old releases stored fallback values under their ordinary legacy keys. Do not clear the
      // journal until every stale copy is gone, or a later backend outage could expose old data.
      for (const [id, write] of pending) {
        if (waiting.has(id)) continue;
        try {
          await this.#legacy.remove(write.key, fence);
        } catch (error) {
          reportStorageError(write.key, error, "write");
          throw error;
        }
      }

      try {
        await this.#writePendingWrites(waiting, fence);
      } catch (error) {
        reportStorageError(PENDING_WRITES_KEY, error, "write");
        throw error;
      }
      this.#status.pendingWrites = waiting.size;
      this.#waiting = this.#newerThanDatabase(waiting.values());
    }, { restoreGate: false });
  }

  async #readFallback<T>(key: string, fallback: T): Promise<StoredRead<T>> {
    return withStorageLock(PENDING_WRITES_LOCK, async () => {
      const pending = await this.#readPendingWrites();
      if (!pending) return this.#cantRead(this.#scope(key), fallback);
      const write = pending.get(key);
      if (write) {
        // Written during this outage, so it is the newest value there is.
        this.#unreadable.delete(this.#scope(key));
        return { value: write.kind === "put" ? write.value as T : fallback, ok: true };
      }
      const legacy = await tryRead(this.#legacy, key, fallback);
      const ok = legacy.ok && !(await this.#mayHoldData());
      if (ok) {
        this.#unreadable.delete(this.#scope(key));
      } else {
        this.#unreadable.add(this.#scope(key));
      }
      return { value: legacy.value, ok };
    }, { restoreGate: false });
  }

  /** Null when the journal can't be read, which is never the same as an empty one. */
  async #readPendingWrites(): Promise<Map<string, DurablePendingWrite> | null> {
    let read = await tryRead<unknown>(this.#legacy, PENDING_WRITES_KEY, []);
    for (const wait of this.#retryDelaysMs) {
      if (read.ok) break;
      await new Promise<void>((resolve) => {
        setTimeout(resolve, wait);
      });
      read = await tryRead<unknown>(this.#legacy, PENDING_WRITES_KEY, []);
    }
    if (!read.ok) return null;
    const stored = read.value;
    const pending = new Map<string, DurablePendingWrite>();
    if (Array.isArray(stored)) {
      // v1 stored only a key array and kept each value under its legacy key. Normalize it in
      // memory so an interrupted upgrade can continue without a destructive ledger rewrite.
      for (const key of stored) {
        if (typeof key !== "string" || !this.#isDurable(key) || pending.has(key)) continue;
        const { value, ok } = await tryRead<unknown>(this.#legacy, key, undefined);
        if (!ok) return null;
        const kind = value === undefined ? "remove" : "put";
        const fingerprint = await hashStorageValue({ key, kind, value });
        addPendingWrite(pending, {
          id: `legacy-${fingerprint}`,
          key,
          kind,
          ...(kind === "put" ? { value } : {})
        });
      }
      return pending;
    }
    if (!isPendingWriteLedger(stored)) return pending;
    for (const write of stored.entries) {
      if (this.#isDurable(write.key)) addPendingWrite(pending, write);
    }
    return pending;
  }

  async #writePendingWrites(
    pending: Map<string, DurablePendingWrite>,
    fence?: StorageLockFence
  ): Promise<void> {
    if (pending.size === 0) {
      await this.#legacy.remove(PENDING_WRITES_KEY, fence);
      return;
    }
    // The journal keeps one newest operation per key. This is the safe compaction boundary: an
    // older receipt can never be needed once a newer operation for that key is retained, while a
    // value is never dropped merely because it is old or because the journal grew.
    const compacted = new Map<string, DurablePendingWrite>();
    for (const write of pending.values()) addPendingWrite(compacted, write);
    await this.#legacy.set(PENDING_WRITES_KEY, {
      schemaVersion: PENDING_WRITES_SCHEMA_VERSION,
      entries: [...compacted.values()]
    } satisfies PendingWriteLedger, fence);
  }
}

export function createDurableStorageGateway(
  legacy: StorageGateway,
  options: DurableStorageOptions = {}
): DurableStorageGateway {
  // Safe by default. Only the extension background calls createIndexedDbStorageBackend(); page
  // and options bundles must receive an explicit remote backend or remain on their owned legacy
  // gateway. This prevents a future call site from reopening the active database on x.com.
  const backend = options.backend ?? null;
  return new DurableStorageGateway(
    legacy,
    backend,
    options.namespace ?? "aviary",
    options.legacyBackend ?? "legacy",
    options
  );
}

export function createIndexedDbStorageBackend(
  factory: IDBFactory | undefined = globalThis.indexedDB
): DurableStorageBackend | null {
  if (!factory) {
    return null;
  }
  return new IndexedDbStorageBackend(factory);
}

export class IndexedDbStorageBackend implements DurableStorageBackend {
  readonly #factory: IDBFactory;
  #database: Promise<IDBDatabase> | null = null;
  /** One eviction-exemption request per worker; see `#ensurePersisted`. */
  #persistRequested = false;

  constructor(factory: IDBFactory) {
    this.#factory = factory;
  }

  #open(): Promise<IDBDatabase> {
    if (!this.#database) {
      const opening = openDatabase(this.#factory).then(
        (database) => {
          const reset = () => {
            if (this.#database === opening) {
              this.#database = null;
            }
          };
          database.onclose = reset;
          database.onversionchange = () => {
            reset();
            try {
              database.close();
            } catch {
              // Ignore close errors on an already closing database.
            }
          };
          return database;
        },
        (error) => {
          if (this.#database === opening) {
            this.#database = null;
          }
          throw error;
        }
      );
      this.#database = opening;
    }
    return this.#database;
  }

  async get(key: string): Promise<unknown | undefined> {
    const record = await this.read(key);
    return record.found && !record.removed ? record.value : undefined;
  }

  async read(key: string): Promise<DurableStorageRead> {
    const database = await this.#open();
    const record = await idbRequest<DurableIndexedValue | undefined>(
      database
        .transaction(DURABLE_OBJECT_STORE, "readonly")
        .objectStore(DURABLE_OBJECT_STORE)
        .get(key)
    );
    if (!record) {
      return { found: false, removed: false };
    }
    const operation = operationFromRecord(record);
    return {
      found: true,
      ...(record.removed ? { removed: true } : { removed: false, value: record.value }),
      ...(operation ? { operation } : {})
    };
  }

  async put(
    key: string,
    value: unknown,
    fence?: StorageLockFence,
    operation?: DurableOperation,
    options?: StorageWriteOptions
  ): Promise<void> {
    const database = await this.#open();
    const requestedOperation = operation ?? createDurableOperation();
    await fencedIndexedDbMutation(database, key, fence, requestedOperation, (store, appliedOperation) => {
      store.put({
        key,
        value,
        updatedAt: new Date().toISOString(),
        ...(fence ? { fence } : {}),
        ...(appliedOperation ?? {})
      } satisfies DurableIndexedValue);
    }, options?.strict);
  }

  async remove(
    key: string,
    fence?: StorageLockFence,
    operation?: DurableOperation
  ): Promise<void> {
    const database = await this.#open();
    const requestedOperation = operation ?? createDurableOperation();
    await fencedIndexedDbMutation(database, key, fence, requestedOperation, (store, appliedOperation) => {
      store.put({
        key,
        value: null,
        updatedAt: new Date().toISOString(),
        ...(fence ? { fence } : {}),
        ...(appliedOperation ?? {}),
        removed: true
      } satisfies DurableIndexedValue);
    });
  }

  async getMeta(): Promise<DurableStorageMeta | undefined> {
    const value = await this.get(DURABLE_META_KEY);
    return isDurableStorageMeta(value) ? value : undefined;
  }

  async putMany(
    entries: ReadonlyArray<readonly [string, unknown]>,
    meta: DurableStorageMeta,
    options?: { legacySource?: string }
  ): Promise<string[]> {
    const database = await this.#open();
    const skippedKeys: string[] = [];
    const marker = options?.legacySource ? { legacySource: options.legacySource } : {};
    await idbTransaction(database, "readwrite", (store) => {
      for (const [key, value] of entries) {
        // Insert-if-absent inside the transaction so a concurrent first-boot migration from another
        // tab can never overwrite a key or tombstone that already committed.
        const existing = store.get(key);
        existing.onsuccess = () => {
          if (existing.result !== undefined) {
            skippedKeys.push(key);
            return;
          }
          store.put({
            key,
            value,
            updatedAt: new Date().toISOString(),
            ...createDurableOperation(),
            ...marker
          } satisfies DurableIndexedValue);
        };
      }
      const existingMeta = store.get(DURABLE_META_KEY);
      existingMeta.onsuccess = () => {
        const current = existingMeta.result as DurableIndexedValue | undefined;
        const previous = isDurableStorageMeta(current?.value) ? current.value : undefined;
        const mergedMeta: DurableStorageMeta = previous
          ? {
              schemaVersion: Math.max(previous.schemaVersion, meta.schemaVersion),
              migratedKeys: [...new Set([...previous.migratedKeys, ...meta.migratedKeys])].sort(),
              migratedAt: previous.migratedAt ?? meta.migratedAt
            }
          : meta;
        store.put({
          key: DURABLE_META_KEY,
          value: mergedMeta,
          updatedAt: new Date().toISOString(),
          ...createDurableOperation()
        } satisfies DurableIndexedValue);
      };
    });
    return skippedKeys;
  }

  async replaceLegacyEntries(
    entries: ReadonlyArray<readonly [string, unknown]>,
    source: string
  ): Promise<string[]> {
    const database = await this.#open();
    const replaced: string[] = [];
    await idbTransaction(database, "readwrite", (store) => {
      for (const [key, value] of entries) {
        // Checked in the same transaction as the write, so a tab's write can't land in between.
        const existing = store.get(key);
        existing.onsuccess = () => {
          const record = existing.result as DurableIndexedValue | undefined;
          if (!source || record?.legacySource !== source || record.removed === true) return;
          store.put({
            key,
            value,
            updatedAt: new Date().toISOString(),
            ...createDurableOperation(record.operationOrder ?? 0),
            legacySource: source
          } satisfies DurableIndexedValue);
          replaced.push(key);
        };
      }
    });
    return replaced;
  }

  async stagePendingWrite(write: DurablePendingWrite, fence?: StorageLockFence): Promise<void> {
    if (!isDurablePendingWrite(write)) {
      throw new Error("Invalid durable pending write");
    }
    const durableWrite = normalizePendingWrite(write);
    const database = await this.#open();
    const marker: DurablePendingMarker = {
      schemaVersion: 1,
      write: durableWrite,
      valueHash: durableWrite.kind === "put" ? await hashStorageValue(durableWrite.value) : null,
      ...(fence ? { fence } : {})
    };
    await idbTransaction(database, "readwrite", (store) => {
      store.put({
        key: pendingMarkerKey(durableWrite.key),
        value: marker,
        updatedAt: new Date().toISOString()
      } satisfies DurableIndexedValue);
    });
  }

  async commitPendingWrite(
    write: DurablePendingWrite,
    fence?: StorageLockFence
  ): Promise<DurablePendingWriteReceipt> {
    if (!isDurablePendingWrite(write)) {
      throw new Error("Invalid durable pending write");
    }
    const valueHash = write.kind === "put" ? await hashStorageValue(write.value) : null;
    return commitPendingWriteTransaction(await this.#open(), write, fence, valueHash);
  }

  /**
   * Walks the object store and weighs each value.
   *
   * Serialized length, not `structuredClone` cost: it is the number a person can act on, because
   * it is what an export of that collection would write. Values are read one cursor step at a time
   * so a large library is never held in memory twice.
   */
  async measure(): Promise<DurableStorageBreakdown> {
    const database = await this.#open();
    const collections = await new Promise<DurableCollectionUsage[]>((resolve, reject) => {
      const transaction = database.transaction(DURABLE_OBJECT_STORE, "readonly");
      const request = transaction.objectStore(DURABLE_OBJECT_STORE).openCursor();
      const found = new Map<string, DurableCollectionUsage>();
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) {
          resolve([...found.values()].sort((left, right) => right.bytes - left.bytes));
          return;
        }
        const record = cursor.value as DurableIndexedValue | undefined;
        const key = typeof record?.key === "string" ? record.key : String(cursor.key);
        if (key !== DURABLE_META_KEY) {
          const existing = found.get(key) ?? { key, bytes: 0, records: 0 };
          existing.bytes += measureStoredBytes(record?.value);
          existing.records += 1;
          found.set(key, existing);
        }
        cursor.continue();
      };
    });

    const measured = await this.estimate();
    return {
      totalBytes: collections.reduce((total, entry) => total + entry.bytes, 0),
      collections,
      usageDetails: measured.usageDetails ?? null
    };
  }

  async estimate(): Promise<DurableStorageEstimate> {
    // `estimate` must be invoked on `navigator.storage`, not on `navigator`. Calling it with the
    // wrong receiver throws "Illegal invocation" in every real browser, which `refreshEstimate`
    // then swallowed -- so the usage and quota figures in Trust were blank in the packaged
    // extension for as long as this line has existed, while reading as merely unavailable.
    const manager = globalThis.navigator?.storage;
    const measured = typeof manager?.estimate === "function"
      ? await manager.estimate()
      : {};
    const persisted = await this.#ensurePersisted(manager);
    // `usageDetails` is Chromium-only and is not in the Storage Standard, so it is carried when it
    // is there and left absent when it is not. An absent split is reported as absent, never as 0.
    const details = (measured as { usageDetails?: unknown }).usageDetails;
    const clean = details && typeof details === "object" && !Array.isArray(details)
      ? onlyFiniteNumbers(details as Record<string, unknown>)
      : null;
    // An empty split is not a split. Chromium answers `{}` when nothing is stored, and carrying
    // that through made the readout print an empty value instead of saying the browser publishes
    // no breakdown.
    const withDetails = clean && Object.keys(clean).length > 0
      ? { ...measured, usageDetails: clean }
      : measured;
    return persisted === undefined ? withDetails : { ...withDetails, persisted };
  }

  /**
   * Ask for eviction exemption once, then report what the browser actually says.
   *
   * `unlimitedStorage` in the manifest is the permission half; this is the runtime half, and the
   * two are not interchangeable. The request is made once per worker because a user who declined
   * should not be asked again on every status refresh, but `persisted()` is re-read each time --
   * the answer can change without Aviary doing anything, and reporting a cached "yes" after the
   * browser revoked it would be exactly the false assurance this exists to remove.
   */
  async #ensurePersisted(manager: StorageManager | undefined): Promise<boolean | undefined> {
      try {
        if (typeof manager?.persisted === "function" && await manager.persisted()) {
          return true;
        }
        // Ask, where asking is possible. `persist()` is a Window-only API, so a service worker does
        // not have it, but the same backend runs in contexts that do and the request has to happen
        // there rather than being skipped because a later fallback would have answered anyway.
        // Once per instance: a user who declined must not be re-prompted on every status refresh.
        if (typeof manager?.persist === "function" && !this.#persistRequested) {
          this.#persistRequested = true;
          if (await manager.persist()) return true;
        }
        // Measured in a packaged MV3 extension on 2026-09-05: Chrome grants `unlimitedStorage`
        // (`permissions.contains` returns true) while `navigator.storage.persisted()` still answers
        // false and `persist()` does not exist in a service worker at all. The permission is the
        // exemption Chrome documents; the Storage Standard bit is a different mechanism it does not
        // set for extension origins. Reporting best-effort off `persisted()` alone would tell every
        // extension user their library is at risk when it is not.
        if (await holdsUnlimitedStorage()) return true;
        return typeof manager?.persisted === "function" || typeof manager?.persist === "function"
          ? false
          : undefined;
    } catch {
      // A browser that refuses to answer is "unknown", never "persisted". Storage reporting must
      // not be the thing that takes a boot down either.
      return undefined;
    }
  }
}

/** What a soft storage cap has to say about the next capture. */
export type StorageCapState = "off" | "under" | "would-cross" | "over";

export interface StorageCapReport {
  state: StorageCapState;
  capBytes: number;
  storedBytes: number;
  /** Bytes the next capture is known to add. Unknown assets count as nothing, not as a guess. */
  incomingBytes: number;
}

/**
 * Whether the next capture crosses the cap the user set.
 *
 * A warning, and only a warning. Nothing in Aviary deletes stored bytes to stay under a number,
 * because this library is frequently the only copy of what is in it: a cap that evicted would
 * lose the thing it was asked to look after. Removal is chosen in the cleanup preview, by a
 * person, item by item.
 *
 * `incomingBytes` counts only assets whose size the capture already knows. An asset of unknown
 * size contributes nothing rather than an estimate, so this never warns about bytes that may not
 * exist -- it under-reports instead, which is the direction that does not cry wolf.
 */
export function storageCapReport(input: {
  capBytes: number;
  storedBytes: number;
  incomingBytes?: number;
}): StorageCapReport {
  const capBytes = Number.isFinite(input.capBytes) && input.capBytes > 0 ? Math.round(input.capBytes) : 0;
  const storedBytes = Math.max(0, Math.round(input.storedBytes));
  const incomingBytes = Math.max(0, Math.round(input.incomingBytes ?? 0));
  if (capBytes === 0) {
    return { state: "off", capBytes: 0, storedBytes, incomingBytes };
  }
  const state: StorageCapState =
    storedBytes >= capBytes ? "over" : storedBytes + incomingBytes >= capBytes ? "would-cross" : "under";
  return { state, capBytes, storedBytes, incomingBytes };
}

/** Serialized size of one stored value, in bytes, with an unserializable value counted as zero. */
export function measureStoredBytes(value: unknown): number {
  try {
    const json = JSON.stringify(value);
    return json === undefined ? 0 : new TextEncoder().encode(json).byteLength;
  } catch {
    return 0;
  }
}

/** Adds up the parts of a split value, so it shows as the one collection it is. */
function joinPieces(measured: readonly DurableCollectionUsage[]): DurableCollectionUsage[] {
  const joined = new Map<string, DurableCollectionUsage>();
  for (const entry of measured) {
    const key = ownerOfPiece(entry.key);
    const held = joined.get(key);
    joined.set(key, {
      key,
      bytes: (held?.bytes ?? 0) + entry.bytes,
      records: (held?.records ?? 0) + entry.records
    });
  }
  return [...joined.values()].sort((left, right) => right.bytes - left.bytes);
}

function onlyFiniteNumbers(source: Record<string, unknown>): Record<string, number> {
  const clean: Record<string, number> = {};
  for (const [key, value] of Object.entries(source)) {
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) clean[key] = value;
  }
  return clean;
}

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(DURABLE_DATABASE_NAME, DURABLE_STORAGE_SCHEMA_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(DURABLE_OBJECT_STORE)) {
        request.result.createObjectStore(DURABLE_OBJECT_STORE, { keyPath: "key" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB could not open"));
    request.onblocked = () => reject(new Error("IndexedDB upgrade is blocked by another tab"));
  });
}

function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function fencedIndexedDbMutation(
  database: IDBDatabase,
  key: string,
  fence: StorageLockFence | undefined,
  operation: DurableOperation | undefined,
  write: (store: IDBObjectStore, operation?: DurableOperation) => void,
  strict = false
): Promise<void> {
  return new Promise((resolve, reject) => {
    // Browsers report a normal write done once the system has it, which a power cut can still lose.
    const transaction = database.transaction(
      DURABLE_OBJECT_STORE,
      "readwrite",
      strict ? { durability: "strict" } : undefined
    );
    const store = transaction.objectStore(DURABLE_OBJECT_STORE);
    const request = store.get(key);
    let failure: Error | undefined;
    request.onsuccess = () => {
      const current = request.result as DurableIndexedValue | undefined;
      if (fence && current?.fence && compareStoredFences(current.fence, fence) > 0) {
        failure = new StorageFenceLostError("A newer storage owner already committed this key.");
        transaction.abort();
        return;
      }
      try {
        write(store, operation ? nextDurableOperation(current, operation) : undefined);
      } catch (error) {
        failure = error instanceof Error ? error : new Error(String(error));
        transaction.abort();
      }
    };
    request.onerror = () => {
      failure = request.error ?? new Error("Fenced IndexedDB read failed");
      transaction.abort();
    };
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(failure ?? transaction.error ?? new Error("Fenced IndexedDB write failed"));
    transaction.onabort = () => reject(failure ?? transaction.error ?? new Error("Fenced IndexedDB write aborted"));
  });
}

function compareStoredFences(left: StorageLockFence, right: StorageLockFence): number {
  if (left.name !== right.name) return 0;
  return left.generation - right.generation || left.owner.localeCompare(right.owner);
}

function idbTransaction(
  database: IDBDatabase,
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(DURABLE_OBJECT_STORE, mode);
    const store = transaction.objectStore(DURABLE_OBJECT_STORE);
    try {
      action(store);
    } catch (error) {
      transaction.abort();
      reject(error);
      return;
    }
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB transaction failed"));
    transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB transaction aborted"));
  });
}

export function isDurableStorageMeta(value: unknown): value is DurableStorageMeta {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    record.schemaVersion === DURABLE_STORAGE_SCHEMA_VERSION &&
    Array.isArray(record.migratedKeys) &&
    record.migratedKeys.every((key) => typeof key === "string") &&
    (record.migratedAt === null || typeof record.migratedAt === "string")
  );
}

export function isDurablePendingWrite(value: unknown): value is DurablePendingWrite {
  if (!value || typeof value !== "object") return false;
  const write = value as Partial<DurablePendingWrite>;
  return (
    validPendingWriteId(write.id) &&
    typeof write.key === "string" &&
    write.key.length > 0 &&
    write.key.length <= 512 &&
    ((write.kind === "put" && "value" in write) || write.kind === "remove") &&
    (write.operationId === undefined || validPendingWriteId(write.operationId)) &&
    (write.operationOrder === undefined || validOperationOrder(write.operationOrder))
  );
}

export function isDurableOperation(value: unknown): value is DurableOperation {
  if (!value || typeof value !== "object") return false;
  const operation = value as Partial<DurableOperation>;
  return validPendingWriteId(operation.operationId) && validOperationOrder(operation.operationOrder);
}

/**
 * Whether this build actually holds the eviction exemption, asked of the browser rather than
 * assumed from the manifest. A userscript has no `chrome.permissions`, which is the correct answer
 * there: its retention belongs to the manager and Aviary cannot measure it.
 */
async function holdsUnlimitedStorage(): Promise<boolean> {
  const permissions = globalThis.chrome?.permissions;
  if (!globalThis.chrome?.runtime?.id || typeof permissions?.contains !== "function") {
    return false;
  }
  try {
    return await permissions.contains({ permissions: ["unlimitedStorage"] });
  } catch {
    return false;
  }
}

function finiteOrNull(value: number | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

async function readDurableBackend(
  backend: DurableStorageBackend,
  key: string
): Promise<DurableStorageRead> {
  if (typeof backend.read === "function") {
    return backend.read(key);
  }
  const value = await backend.get(key);
  return value === undefined
    ? { found: false, removed: false }
    : { found: true, removed: false, value };
}

async function verifyBackendValue(
  backend: DurableStorageBackend,
  key: string,
  expectedValue: unknown
): Promise<void> {
  const actualValue = await backend.get(key);
  if (actualValue === undefined) {
    throw new Error(`Durable migration did not retain ${key}`);
  }
  const [expectedHash, actualHash] = await Promise.all([
    hashStorageValue(expectedValue),
    hashStorageValue(actualValue)
  ]);
  if (expectedHash !== actualHash) {
    throw new Error(`Durable migration hash mismatch for ${key}`);
  }
}

async function verifyPendingWriteReceipt(
  write: DurablePendingWrite,
  receipt: DurablePendingWriteReceipt
): Promise<void> {
  const expectedHash = write.kind === "put" ? await hashStorageValue(write.value) : null;
  if (
    receipt.id !== write.id ||
    receipt.key !== write.key ||
    receipt.kind !== write.kind ||
    receipt.valueHash !== expectedHash
  ) {
    throw new Error(`Durable reconciliation receipt mismatch for ${write.key}`);
  }
}

function isPendingWriteLedger(value: unknown): value is PendingWriteLedger {
  if (!value || typeof value !== "object") return false;
  const ledger = value as Partial<PendingWriteLedger>;
  return (
    ledger.schemaVersion === PENDING_WRITES_SCHEMA_VERSION &&
    Array.isArray(ledger.entries) &&
    ledger.entries.every(isDurablePendingWrite)
  );
}

function validPendingWriteId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 128 &&
    /^[A-Za-z0-9._:-]+$/.test(value)
  );
}

function validOperationOrder(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function createPendingWriteId(): string {
  const cryptoWithUuid = globalThis.crypto as Crypto & { randomUUID?: () => string };
  if (typeof cryptoWithUuid?.randomUUID === "function") {
    return cryptoWithUuid.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

let durableOperationSequence = 0;
let lastDurableOperationOrder = 0;

/** `after` is the order of a change it has to outrank, in case the computer's clock was set back. */
function createDurableOperation(after = 0): DurableOperation {
  const now = Math.max(0, Math.floor(Date.now()));
  // Milliseconds provide a stable cross-restart clock. The in-process floor keeps two writes made
  // in one millisecond ordered even when the host clock does not advance. IndexedDB still bumps a
  // requested order above the current per-key receipt inside its write transaction.
  const requestedOrder = now * 1000;
  const operationOrder = Math.min(
    Number.MAX_SAFE_INTEGER,
    Math.max(requestedOrder, lastDurableOperationOrder + 1, after + 1)
  );
  lastDurableOperationOrder = operationOrder;
  return {
    operationId: `${now.toString(36)}-${(++durableOperationSequence).toString(36)}-${
      Math.random().toString(36).slice(2)
    }`,
    operationOrder
  };
}

function createLegacyOperation(id: string): DurableOperation {
  return { operationId: id, operationOrder: 0 };
}

function normalizePendingWrite(write: DurablePendingWrite): DurablePendingWrite {
  // Entries from schema-v1/v2 may have no receipt metadata. Keep that absence visible: assigning
  // them an order-0 ID would make a legacy journal appear newer than a real order-0 receipt.
  return { ...write };
}

function addPendingWrite(
  pending: Map<string, DurablePendingWrite>,
  candidate: DurablePendingWrite
): void {
  const normalized = normalizePendingWrite(candidate);
  const existing = pending.get(normalized.key);
  if (!existing || comparePendingWrites(existing, normalized) <= 0) {
    pending.set(normalized.key, normalized);
  }
}

function comparePendingWrites(left: DurablePendingWrite, right: DurablePendingWrite): number {
  const leftOperation = operationFromWrite(left);
  const rightOperation = operationFromWrite(right);
  if (!leftOperation && !rightOperation) return left.id.localeCompare(right.id);
  if (!leftOperation) return -1;
  if (!rightOperation) return 1;
  return compareDurableOperations(leftOperation, rightOperation);
}

function operationFromRecord(record: DurableIndexedValue | undefined): DurableOperation | undefined {
  if (!record || !isDurableOperation(record)) return undefined;
  return { operationId: record.operationId, operationOrder: record.operationOrder };
}

function operationFromWrite(write: DurablePendingWrite): DurableOperation | undefined {
  if (!isDurableOperation({ operationId: write.operationId, operationOrder: write.operationOrder })) {
    return undefined;
  }
  return { operationId: write.operationId!, operationOrder: write.operationOrder! };
}

function compareDurableOperations(left: DurableOperation, right: DurableOperation): number {
  return left.operationOrder - right.operationOrder || left.operationId.localeCompare(right.operationId);
}

function nextDurableOperation(
  current: DurableIndexedValue | undefined,
  requested: DurableOperation
): DurableOperation {
  const applied = operationFromRecord(current);
  if (!applied || applied.operationId === requested.operationId) return requested;
  if (compareDurableOperations(applied, requested) < 0) return requested;
  return {
    ...requested,
    operationOrder: Math.min(Number.MAX_SAFE_INTEGER, applied.operationOrder + 1)
  };
}

function currentReceiptDominates(
  current: DurableIndexedValue | undefined,
  pending: DurablePendingWrite
): boolean {
  return receiptDominates(operationFromRecord(current), pending);
}

/** Whether what's in the database is the waiting change itself or something saved after it. */
function receiptDominates(applied: DurableOperation | undefined, pending: DurablePendingWrite): boolean {
  if (!applied) return false;
  const requested = operationFromWrite(pending);
  // A legacy operation has no ordering proof. Any durable receipt is therefore newer than it and
  // is the only safe basis for dropping a replay.
  if (!requested) return true;
  return compareDurableOperations(applied, requested) >= 0;
}

function pendingMarkerKey(key: string): string {
  return `${DURABLE_PENDING_MARKER_PREFIX}${key}`;
}

function isDurablePendingMarker(value: unknown): value is DurablePendingMarker {
  if (!value || typeof value !== "object") return false;
  const marker = value as Partial<DurablePendingMarker>;
  return (
    marker.schemaVersion === 1 &&
    isDurablePendingWrite(marker.write) &&
    (marker.valueHash === null ||
      (typeof marker.valueHash === "string" && /^[0-9a-f]{64}$/.test(marker.valueHash))) &&
    (marker.fence === undefined || isStorageLockFence(marker.fence))
  );
}

function commitPendingWriteTransaction(
  database: IDBDatabase,
  expected: DurablePendingWrite,
  fence?: StorageLockFence,
  expectedValueHash: string | null = null
): Promise<DurablePendingWriteReceipt> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(DURABLE_OBJECT_STORE, "readwrite");
    const store = transaction.objectStore(DURABLE_OBJECT_STORE);
    const request = store.get(pendingMarkerKey(expected.key));
    let receipt: DurablePendingWriteReceipt | undefined;
    let failure: Error | undefined;

    request.onsuccess = () => {
      const record = request.result as DurableIndexedValue | undefined;
      const marker = record?.value;
      const validMarker = isDurablePendingMarker(marker) ? marker : undefined;
      const pending = validMarker?.write;
      if (record && !validMarker) {
        failure = new Error(`Durable reconciliation marker is corrupt for ${expected.key}`);
        transaction.abort();
        return;
      }
      if (
        pending &&
        (pending.id !== expected.id ||
          pending.key !== expected.key ||
          pending.kind !== expected.kind ||
          (fence && (!validMarker?.fence || compareStoredFences(validMarker.fence, fence) !== 0)))
      ) {
        failure = new Error(`Durable reconciliation marker mismatch for ${expected.key}`);
        transaction.abort();
        return;
      }
      const current = store.get(expected.key);
      current.onsuccess = () => {
        const currentRecord = current.result as DurableIndexedValue | undefined;
        if (fence && currentRecord?.fence && compareStoredFences(currentRecord.fence, fence) > 0) {
          failure = new StorageFenceLostError("A newer storage owner already committed this key.");
          transaction.abort();
          return;
        }

        const replay = pending ?? expected;
        if (!pending && !currentReceiptDominates(currentRecord, replay)) {
          failure = new Error(`Durable reconciliation marker missing for ${expected.key}`);
          transaction.abort();
          return;
        }

        if (currentReceiptDominates(currentRecord, replay)) {
          // The operation was already applied, or a newer operation won. Keep the durable receipt
          // and consume only this marker. Replaying the legacy value would erase that ordering.
          if (pending) store.delete(pendingMarkerKey(replay.key));
          receipt = createPendingWriteReceipt(replay, validMarker?.valueHash ?? expectedValueHash);
          return;
        }

        // Legacy journal entries have no ordering proof. They may still receive a receipt when
        // applied, but that generated order must not be used to make the old entry outrank a real
        // receipt during the pre-write dominance check above.
        const appliedOperation = operationFromWrite(replay) ?? createLegacyOperation(replay.id);
        if (replay.kind === "put") {
          store.put({
            key: replay.key,
            value: replay.value,
            updatedAt: new Date().toISOString(),
            ...(fence ? { fence } : {}),
            ...(appliedOperation ?? {})
          } satisfies DurableIndexedValue);
        } else if (fence) {
          store.put({
            key: replay.key,
            value: null,
            updatedAt: new Date().toISOString(),
            fence,
            ...(appliedOperation ?? {}),
            removed: true
          } satisfies DurableIndexedValue);
        } else {
          store.put({
            key: replay.key,
            value: null,
            updatedAt: new Date().toISOString(),
            ...(appliedOperation ?? {}),
            removed: true
          } satisfies DurableIndexedValue);
        }
        store.delete(pendingMarkerKey(replay.key));
        receipt = createPendingWriteReceipt(replay, validMarker?.valueHash ?? expectedValueHash);
      };
      current.onerror = () => {
        failure = current.error ?? new Error("Durable reconciliation value read failed");
        transaction.abort();
      };
    };
    transaction.oncomplete = () => {
      if (receipt) resolve(receipt);
      else reject(failure ?? new Error("Durable reconciliation committed without a receipt"));
    };
    transaction.onerror = () =>
      reject(failure ?? transaction.error ?? new Error("IndexedDB reconciliation failed"));
    transaction.onabort = () =>
      reject(failure ?? transaction.error ?? new Error("IndexedDB reconciliation aborted"));
  });
}

function createPendingWriteReceipt(
  write: DurablePendingWrite,
  valueHash: string | null
): DurablePendingWriteReceipt {
  return {
    id: write.id,
    key: write.key,
    kind: write.kind,
    valueHash
  };
}
