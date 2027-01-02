import type { StorageGateway } from "../../platform/storage.ts";
import { mutateStored, withStorageLock } from "../../platform/storage-lock.ts";
import {
  ACCOUNT_CLEANUP_COUNTED_LIMIT,
  ACCOUNT_CLEANUP_KEY,
  ACCOUNT_CLEANUP_PACING,
  ACCOUNT_CLEANUP_TIMING,
  accountCleanupRouteFor,
  accountCleanupRouteMatches,
  accountCleanupStatusRouteFor,
  accountCleanupStatusRouteMatches,
  cleanupCopy,
  clearAccountCleanupTransientState,
  compileAccountCleanupTextPattern,
  computeDeleteRateLimitWaitMs,
  createAccountCleanupRun,
  createAccountCleanupToken,
  formatAccountCleanupCopy,
  normalizeAccountCleanupRun,
  readAccountCleanupTabToken,
  readActiveAccountHandle,
  recordAccountCleanupArchiveOutcome,
  sameAccountCleanupHandle,
  writeAccountCleanupTabToken,
  type AccountCleanupCategory,
  type AccountCleanupCommandResult,
  type AccountCleanupCopy,
  type AccountCleanupKeepRules,
  type AccountCleanupMode,
  type AccountCleanupRun,
  type AccountCleanupStartOptions
} from "./state.ts";
import {
  accountCleanupSleep,
  classifyAccountCleanupBlock,
  extractAccountCleanupRecord,
  findAccountCleanupTargets,
  findStatusPageDeleteTarget,
  isAccountCleanupChallengePresent,
  isAccountCleanupOffline,
  isAccountCleanupTargetCurrent,
  isStatusPageMissing,
  performAccountCleanupTarget,
  readAccountCleanupTargetMetrics,
  readProfilePinnedPostIds,
  readProfilePostCount,
  scrollAccountCleanupForMore,
  shouldKeepAccountCleanupTarget,
  waitForAccountCleanupOnline,
  waitForAccountCleanupValue,
  type AccountCleanupActionOutcome,
  type AccountCleanupTarget
} from "./dom.ts";
import {
  DELETE_RATE_LIMIT_OPERATIONS,
  type DeleteRateLimitPayload
} from "../../page/page-agent.ts";
import { BookmarkStore, CLEANUP_COPY_TAG, type CleanupCopyResult } from "../library/bookmarks.ts";
import { recordConfirmedDeletions } from "./recheck.ts";

export interface AccountCleanupRunnerEvent {
  type: "status" | "progress" | "action" | "navigation" | "complete" | "blocked" | "error";
  run: AccountCleanupRun | null;
  /** English rendering of `copy`; the panel renders `copy` in the reader's language. */
  message: string;
  copy: AccountCleanupCopy;
}

export interface AccountCleanupRunnerDependencies {
  findTargets: typeof findAccountCleanupTargets;
  findStatusTarget: typeof findStatusPageDeleteTarget;
  isStatusMissing: typeof isStatusPageMissing;
  readProfilePostCount: typeof readProfilePostCount;
  readPinnedPostIds: typeof readProfilePinnedPostIds;
  performTarget: typeof performAccountCleanupTarget;
  scrollForMore: typeof scrollAccountCleanupForMore;
  isChallengePresent: typeof isAccountCleanupChallengePresent;
  classifyBlock: typeof classifyAccountCleanupBlock;
  isOffline: typeof isAccountCleanupOffline;
  waitForOnline: typeof waitForAccountCleanupOnline;
  sleep: typeof accountCleanupSleep;
  waitForValue: typeof waitForAccountCleanupValue;
  getActiveHandle: typeof readActiveAccountHandle;
  evaluateKeepRules: (
    target: AccountCleanupTarget,
    rules: AccountCleanupKeepRules,
    nowMs: number
  ) => string | null;
  /**
   * Anything but "saved" (or true) means there is no copy, and the post must not be deleted.
   * "stale" means the row now shows another post, so the pass looks again.
   */
  captureBeforeDelete: (
    target: AccountCleanupTarget,
    signal?: AbortSignal
  ) => Promise<CleanupCopyResult | "stale" | boolean>;
  /** Notes a post or reply this run deleted (gone from X's page after the confirm), for "Check again". */
  recordDeletion: (account: string, id: string) => Promise<void>;
}

export type DeleteRateLimitHeaderState = "unknown" | "observed" | "hidden";

export interface DeleteRateLimitDiagnostic {
  state: Exclude<DeleteRateLimitHeaderState, "unknown">;
  operation: string;
  remaining: number | null;
  reset: number | null;
}

interface AccountCleanupRunnerOptions {
  storage: StorageGateway;
  documentObject?: Document;
  windowObject?: Window;
  locationObject?: Pick<Location, "pathname" | "assign">;
  sessionStorageObject?: Storage;
  clock?: () => number;
  random?: () => number;
  dependencies?: Partial<AccountCleanupRunnerDependencies>;
  onEvent?: (event: AccountCleanupRunnerEvent) => void;
  /** A deleted post couldn't be put on Check again's record. The run carries on. */
  onRecordError?: (error: unknown) => void;
  /** Reports whether X exposed or hid delete-mutation rate-limit headers. */
  onRateLimitHeaderState?: (diagnostic: DeleteRateLimitDiagnostic) => void;
}

interface StoreStartResult extends AccountCleanupCommandResult {
  run?: AccountCleanupRun;
}

export class AccountCleanupLockLostError extends Error {
  constructor(message = "Another X tab owns this account cleanup") {
    super(message);
    this.name = "AccountCleanupLockLostError";
  }
}

export class AccountCleanupStore {
  readonly #storage: StorageGateway;
  readonly #clock: () => number;

  constructor(storage: StorageGateway, clock: () => number = Date.now) {
    this.#storage = storage;
    this.#clock = clock;
  }

  async load(): Promise<AccountCleanupRun | null> {
    return normalizeAccountCleanupRun(await this.#storage.get<unknown>(ACCOUNT_CLEANUP_KEY, null));
  }

  async start(
    account: string,
    ownerId: string,
    mode: AccountCleanupMode,
    options: AccountCleanupStartOptions
  ): Promise<StoreStartResult> {
    let result: StoreStartResult = { ok: false, reason: "start_failed" };
    await mutateStored<unknown>(this.#storage, ACCOUNT_CLEANUP_KEY, null, (stored) => {
      const current = normalizeAccountCleanupRun(stored);
      const now = this.#clock();
      if (
        current?.status === "running" &&
        current.leaseUntil > now &&
        current.ownerId !== ownerId
      ) {
        result = { ok: false, reason: "active_in_another_tab" };
        return current;
      }

      const candidate = createAccountCleanupRun({ account, ownerId, mode, options, now });
      if (candidate.plan.length === 0 && candidate.archiveIds.length === 0) {
        result = { ok: false, reason: "no_categories" };
        return current;
      }
      const textPattern = compileAccountCleanupTextPattern(candidate.settings.keepRules.textPattern);
      if (textPattern && !textPattern.ok) {
        result = { ok: false, reason: "invalid_text_pattern" };
        return current;
      }
      if (current && sameAccountCleanupHandle(current.account, candidate.account)) {
        const carried = new Set(current.deletedIds ?? []);
        for (const [id, outcome] of Object.entries(current.archiveOutcomes ?? {})) {
          if (outcome === "deleted" || outcome === "already_gone") carried.add(id);
        }
        candidate.deletedIds = [...carried].slice(-10_000);
      }
      result = { ok: true, run: candidate };
      return candidate;
    });
    return result;
  }

  async claim(ownerId: string, resetActions = false): Promise<StoreStartResult> {
    let result: StoreStartResult = { ok: false, reason: "nothing_to_resume" };
    await mutateStored<unknown>(this.#storage, ACCOUNT_CLEANUP_KEY, null, (stored) => {
      const current = normalizeAccountCleanupRun(stored);
      if (!current || !["running", "paused", "blocked"].includes(current.status)) return stored;
      const now = this.#clock();
      if (current.ownerId !== ownerId && current.leaseUntil > now) {
        result = { ok: false, reason: "active_in_another_tab" };
        return current;
      }
      current.ownerId = ownerId;
      current.status = "running";
      current.phase = "resuming";
      current.reason = null;
      current.finishedAt = null;
      if (resetActions) {
        current.actionsThisSession = 0;
        // Manual resume may start from a different route than the pending archive status page;
        // clear the redirect-loop guard so the next pass navigates cleanly instead of skipping.
        current.archiveNavigatedId = null;
      }
      current.updatedAt = now;
      current.leaseUntil = now + ACCOUNT_CLEANUP_TIMING.leaseMs;
      result = { ok: true, run: current };
      return current;
    });
    return result;
  }

  async save(run: AccountCleanupRun, ownerId: string): Promise<AccountCleanupRun> {
    let saved: AccountCleanupRun | null = null;
    await mutateStored<unknown>(this.#storage, ACCOUNT_CLEANUP_KEY, null, (stored) => {
      const current = normalizeAccountCleanupRun(stored);
      if (!current || current.id !== run.id || current.ownerId !== ownerId || current.status !== "running") {
        throw new AccountCleanupLockLostError();
      }
      const now = this.#clock();
      run.updatedAt = now;
      if (run.status === "running") run.leaseUntil = now + ACCOUNT_CLEANUP_TIMING.leaseMs;
      saved = normalizeAccountCleanupRun(run);
      return saved ?? current;
    });
    if (!saved) throw new AccountCleanupLockLostError();
    return saved;
  }

  async renew(runId: string, ownerId: string): Promise<AccountCleanupRun> {
    let renewed: AccountCleanupRun | null = null;
    await mutateStored<unknown>(this.#storage, ACCOUNT_CLEANUP_KEY, null, (stored) => {
      const current = normalizeAccountCleanupRun(stored);
      if (!current || current.id !== runId || current.ownerId !== ownerId || current.status !== "running") {
        throw new AccountCleanupLockLostError();
      }
      const now = this.#clock();
      current.leaseUntil = now + ACCOUNT_CLEANUP_TIMING.leaseMs;
      current.updatedAt = now;
      renewed = current;
      return current;
    });
    if (!renewed) throw new AccountCleanupLockLostError();
    return renewed;
  }

  async pause(ownerId: string, reason = "paused_by_user"): Promise<StoreStartResult> {
    let result: StoreStartResult = { ok: false, reason: "nothing_to_pause" };
    await mutateStored<unknown>(this.#storage, ACCOUNT_CLEANUP_KEY, null, (stored) => {
      const current = normalizeAccountCleanupRun(stored);
      if (!current || current.status !== "running") return stored;
      if (current.ownerId !== ownerId && current.leaseUntil > this.#clock()) {
        result = { ok: false, reason: "active_in_another_tab" };
        return current;
      }
      current.status = "paused";
      current.phase = "paused";
      current.reason = reason;
      current.archiveNavigatedId = null;
      current.leaseUntil = 0;
      current.updatedAt = this.#clock();
      result = { ok: true, run: current };
      return current;
    });
    return result;
  }

  async stop(ownerId: string): Promise<StoreStartResult> {
    let result: StoreStartResult = { ok: false, reason: "nothing_to_stop" };
    await mutateStored<unknown>(this.#storage, ACCOUNT_CLEANUP_KEY, null, (stored) => {
      const current = normalizeAccountCleanupRun(stored);
      if (!current || current.status === "complete" || current.status === "stopped") return stored;
      if (current.ownerId !== ownerId && current.leaseUntil > this.#clock()) {
        result = { ok: false, reason: "active_in_another_tab" };
        return current;
      }
      current.status = "stopped";
      current.phase = "stopped";
      current.reason = "stopped_by_user";
      current.finishedAt = this.#clock();
      current.updatedAt = this.#clock();
      clearAccountCleanupTransientState(current);
      result = { ok: true, run: current };
      return current;
    });
    return result;
  }

  async clear(): Promise<void> {
    await withStorageLock(ACCOUNT_CLEANUP_KEY, async (fence) => {
      await this.#storage.remove(ACCOUNT_CLEANUP_KEY, fence);
    });
  }

  /**
   * Lets the next run try posts Check again found back on the profile. A new run carries the last
   * run's deleted ids, and the archive pass skips every one of them, so a post that came back would
   * never be tried again. The run's totals stay as they were. A run still going is left alone,
   * since its own tab saves over it.
   */
  async forgetDeletions(account: string, ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    const back = new Set(ids);
    await mutateStored<unknown>(this.#storage, ACCOUNT_CLEANUP_KEY, null, (stored) => {
      const current = normalizeAccountCleanupRun(stored);
      if (!current || current.status === "running" || !sameAccountCleanupHandle(current.account, account)) {
        return stored;
      }
      current.deletedIds = current.deletedIds.filter((id) => !back.has(id));
      for (const id of back) {
        const outcome = current.archiveOutcomes[id];
        if (outcome === "deleted" || outcome === "already_gone") delete current.archiveOutcomes[id];
      }
      return current;
    });
  }
}

export class AccountCleanupRunner {
  readonly #store: AccountCleanupStore;
  readonly #document: Document;
  readonly #window: Window;
  readonly #location: Pick<Location, "pathname" | "assign">;
  readonly #sessionStorage: Storage | undefined;
  readonly #clock: () => number;
  readonly #random: () => number;
  readonly #dependencies: AccountCleanupRunnerDependencies;
  readonly #onEvent: (event: AccountCleanupRunnerEvent) => void;
  readonly #onRecordError: (error: unknown) => void;
  readonly #onRateLimitHeaderState: (diagnostic: DeleteRateLimitDiagnostic) => void;
  #abortController: AbortController | null = null;
  #renewTimer: ReturnType<typeof setInterval> | null = null;
  #runningPromise: Promise<void> | null = null;
  #launching = false;
  #ownerId: string | null = null;
  #runId: string | null = null;
  #rateLimitHeaderState: DeleteRateLimitHeaderState = "unknown";
  #pendingHeaderLimit: { operation: string; resetAtMs: number; waitMs: number } | null = null;

  constructor(options: AccountCleanupRunnerOptions) {
    this.#clock = options.clock ?? Date.now;
    this.#store = new AccountCleanupStore(options.storage, this.#clock);
    this.#document = options.documentObject ?? document;
    this.#window = options.windowObject ?? window;
    this.#location = options.locationObject ?? location;
    this.#sessionStorage = options.sessionStorageObject;
    this.#random = options.random ?? Math.random;
    const fallbackBookmarks = new BookmarkStore(options.storage);
    this.#dependencies = {
      findTargets: findAccountCleanupTargets,
      findStatusTarget: findStatusPageDeleteTarget,
      isStatusMissing: isStatusPageMissing,
      readProfilePostCount,
      readPinnedPostIds: readProfilePinnedPostIds,
      performTarget: performAccountCleanupTarget,
      scrollForMore: scrollAccountCleanupForMore,
      isChallengePresent: isAccountCleanupChallengePresent,
      classifyBlock: classifyAccountCleanupBlock,
      isOffline: isAccountCleanupOffline,
      waitForOnline: waitForAccountCleanupOnline,
      sleep: accountCleanupSleep,
      waitForValue: waitForAccountCleanupValue,
      getActiveHandle: readActiveAccountHandle,
      evaluateKeepRules: (target, rules, nowMs) =>
        shouldKeepAccountCleanupTarget(
          target.category,
          readAccountCleanupTargetMetrics(target),
          rules,
          nowMs
        ),
      captureBeforeDelete: (target) => archiveCleanupTarget(fallbackBookmarks, target),
      recordDeletion: (account, id) => recordConfirmedDeletions(options.storage, account, [id]),
      ...options.dependencies
    };
    this.#onEvent = options.onEvent ?? (() => undefined);
    this.#onRecordError = options.onRecordError ?? (() => undefined);
    this.#onRateLimitHeaderState = options.onRateLimitHeaderState ?? (() => undefined);
  }

  get rateLimitHeaderState(): DeleteRateLimitHeaderState {
    return this.#rateLimitHeaderState;
  }

  /**
   * Records passively observed rate-limit headers from an X delete mutation. Peripheral GraphQL
   * operations are ignored; hidden/missing headers are noted for diagnostics without disturbing
   * the existing 500/15-min Likes fallback.
   */
  observeDeleteRateLimit(payload: DeleteRateLimitPayload): void {
    if (!DELETE_RATE_LIMIT_OPERATIONS.has(payload.operation)) return;
    const hasHeaders = payload.remaining !== null && payload.reset !== null;
    const nextState: Exclude<DeleteRateLimitHeaderState, "unknown"> = hasHeaders ? "observed" : "hidden";
    if (this.#rateLimitHeaderState !== nextState) {
      this.#rateLimitHeaderState = nextState;
      this.#onRateLimitHeaderState({
        state: nextState,
        operation: payload.operation,
        remaining: payload.remaining,
        reset: payload.reset
      });
    }
    if (!hasHeaders) return;
    const nowMs = this.#clock();
    const waitMs = computeDeleteRateLimitWaitMs(payload, nowMs);
    if (waitMs === null) return;
    const resetAtMs = nowMs + waitMs;
    if (!this.#pendingHeaderLimit || resetAtMs > this.#pendingHeaderLimit.resetAtMs) {
      this.#pendingHeaderLimit = { operation: payload.operation, resetAtMs, waitMs };
    }
  }

  /**
   * Puts a deleted post on the record Check again reads. The record only feeds that check, so a
   * write that fails is reported and the run carries on: the delete already happened, and
   * stopping here would lose its outcome too.
   */
  async #noteDeletion(account: string, id: string): Promise<void> {
    try {
      await this.#dependencies.recordDeletion(account, id);
    } catch (error) {
      this.#onRecordError(error);
    }
  }

  get isRunning(): boolean {
    return this.#launching || this.#runningPromise !== null;
  }

  async load(): Promise<AccountCleanupRun | null> {
    return this.#store.load();
  }

  async start(
    mode: AccountCleanupMode,
    account: string,
    options: AccountCleanupStartOptions
  ): Promise<AccountCleanupCommandResult> {
    if (this.isRunning) return { ok: false, reason: "already_running" };
    this.#launching = true;
    try {
      const ownerId = createAccountCleanupToken();
      const result = await this.#store.start(account, ownerId, mode, options);
      if (!result.ok || !result.run) return commandResult(false, result.reason);
      this.#ownerId = ownerId;
      this.#runId = result.run.id;
      writeAccountCleanupTabToken(ownerId, this.#sessionStorage);
      this.#launch(result.run);
      return { ok: true };
    } finally {
      this.#launching = false;
    }
  }

  async resume(options: { automatic?: boolean } = {}): Promise<AccountCleanupCommandResult> {
    if (this.isRunning) return { ok: false, reason: "already_running" };
    this.#launching = true;
    try {
      const current = await this.#store.load();
      if (!current || !["running", "paused", "blocked"].includes(current.status)) {
        return { ok: false, reason: "nothing_to_resume" };
      }
      const tabToken = readAccountCleanupTabToken(this.#sessionStorage);
      if (options.automatic && tabToken !== current.ownerId) {
        return { ok: false, reason: "owned_by_another_tab" };
      }
      const ownerId = tabToken === current.ownerId ? current.ownerId : createAccountCleanupToken();
      const result = await this.#store.claim(ownerId, !options.automatic);
      if (!result.ok || !result.run) return commandResult(false, result.reason);
      this.#ownerId = ownerId;
      this.#runId = result.run.id;
      writeAccountCleanupTabToken(ownerId, this.#sessionStorage);
      this.#launch(result.run);
      return { ok: true };
    } finally {
      this.#launching = false;
    }
  }

  async pause(): Promise<AccountCleanupCommandResult> {
    this.#abortController?.abort();
    this.#stopRenewal();
    const current = await this.#store.load();
    if (!current) return { ok: false, reason: "nothing_to_pause" };
    const ownerId = this.#ownerId ?? readAccountCleanupTabToken(this.#sessionStorage) ?? "";
    const result = await this.#store.pause(ownerId);
    if (result.ok) {
      this.#emit("status", result.run ?? null, cleanupCopy("Account cleanup paused."));
    }
    return commandResult(result.ok, result.reason);
  }

  async stop(): Promise<AccountCleanupCommandResult> {
    this.#pendingHeaderLimit = null;
    this.#abortController?.abort();
    this.#stopRenewal();
    const current = await this.#store.load();
    if (!current) return { ok: false, reason: "nothing_to_stop" };
    const ownerId = this.#ownerId ?? readAccountCleanupTabToken(this.#sessionStorage) ?? "";
    const result = await this.#store.stop(ownerId);
    if (result.ok) {
      writeAccountCleanupTabToken(null, this.#sessionStorage);
      this.#emit("status", result.run ?? null, cleanupCopy("Account cleanup stopped."));
    }
    return commandResult(result.ok, result.reason);
  }

  async clear(): Promise<AccountCleanupCommandResult> {
    if (this.isRunning) return { ok: false, reason: "already_running" };
    await this.#store.clear();
    writeAccountCleanupTabToken(null, this.#sessionStorage);
    this.#emit("status", null, cleanupCopy("Account cleanup record cleared."));
    return { ok: true };
  }

  /** The next run tries these again: Check again found them back on the profile. */
  async retryDeletions(account: string, ids: readonly string[]): Promise<void> {
    await this.#store.forgetDeletions(account, ids);
  }

  teardown(): void {
    this.#pendingHeaderLimit = null;
    this.#abortController?.abort();
    this.#abortController = null;
    this.#stopRenewal();
    this.#runningPromise = null;
  }

  #launch(run: AccountCleanupRun): void {
    const controller = new AbortController();
    this.#abortController = controller;
    this.#startRenewal();
    const signal = controller.signal;
    const promise = this.#runLoop(run, signal)
      .catch(async (error: unknown) => {
        if (isAbortError(error) || signal.aborted) return;
        if (error instanceof AccountCleanupLockLostError) {
          this.#emit("error", await this.#store.load(), cleanupCopy("This cleanup moved to another X tab."));
          return;
        }
        await this.#blockRun("unexpected_error");
      })
      .finally(() => {
        if (this.#runningPromise === promise) this.#runningPromise = null;
        if (this.#abortController === controller) {
          this.#abortController = null;
          this.#stopRenewal();
        }
      });
    this.#runningPromise = promise;
  }

  async #runLoop(initialRun: AccountCleanupRun, signal: AbortSignal): Promise<void> {
    let run = initialRun;
    const initialWall = this.#detectBlockWall();
    if (initialWall === "edge_rate_limited" && await this.#backOffFromEdge(run, signal)) return;
    if (initialWall) {
      await this.#blockRun(initialWall);
      return;
    }
    if (run.edgeRetryAttempts > 0) {
      run.edgeRetryAttempts = 0;
      await this.#save(run);
    }
    const activeHandle = await this.#dependencies.waitForValue(
      () => {
        if (this.#detectBlockWall()) return "__block_wall__";
        return this.#dependencies.getActiveHandle(this.#document);
      },
      { timeoutMs: 12_000, intervalMs: 250, signal }
    );
    const wallAfterHandleWait = this.#detectBlockWall();
    if (wallAfterHandleWait || activeHandle === "__block_wall__") {
      await this.#blockRun(wallAfterHandleWait ?? "challenge_detected");
      return;
    }
    if (!activeHandle) {
      await this.#blockRun("login_required");
      return;
    }
    if (!sameAccountCleanupHandle(activeHandle, run.account)) {
      await this.#blockRun("account_changed");
      return;
    }

    while (run.stepIndex < run.plan.length) {
      throwIfAborted(signal);
      if (await this.#waitWhileOffline(run, signal)) {
        this.#reloadAfterReconnect(run);
        return;
      }
      const loopWall = this.#detectBlockWall();
      if (loopWall) {
        await this.#blockRun(loopWall);
        return;
      }
      const category = run.plan[run.stepIndex];
      if (!category) break;
      if (
        !accountCleanupRouteMatches(category, run.account, this.#location.pathname, {
          allowRedirect: run.navigatedCategory === category
        })
      ) {
        run.navigatedCategory = category;
        run.phase = "navigating";
        run.reason = category;
        await this.#save(run);
        throwIfAborted(signal);
        const nextUrl = new URL(accountCleanupRouteFor(category, run.account), this.#navigationOrigin()).href;
        this.#emit(
          "navigation",
          run,
          cleanupCopy("Opening {category}.", { category })
        );
        this.#stopRenewal();
        this.#location.assign(nextUrl);
        return;
      }

      run.navigatedCategory = null;
      run.phase = "scanning";
      run.reason = category;
      if (
        category === "posts" &&
        run.profilePostCountBefore === null &&
        run.categoryVerificationPasses === 0 &&
        run.stats.posts.completed === 0
      ) {
        // Right after a page load X may not have drawn the header yet. Zero is a count, so it's boxed.
        const before = await this.#dependencies.waitForValue(
          () => {
            const count = this.#dependencies.readProfilePostCount(this.#document);
            return count === null ? null : { count };
          },
          { timeoutMs: ACCOUNT_CLEANUP_TIMING.menuTimeoutMs, intervalMs: 250, signal }
        );
        if (before) run.profilePostCountBefore = before.count;
      }
      await this.#save(run);
      this.#emit(
        "status",
        run,
        run.settings.mode === "preview"
          ? cleanupCopy("Previewing {category}.", { category })
          : cleanupCopy("Cleaning {category}.", { category })
      );
      const result = await this.#processCategory(run, category, signal);
      if (result !== "complete") return;
      const stored = await this.#store.load();
      if (!stored) throw new AccountCleanupLockLostError();
      run = stored;
      if (category === "posts") {
        run.profilePostCountAfter = this.#dependencies.readProfilePostCount(this.#document);
        // The pinned post leads the profile, so a whole posts pass that kept none means there is none.
        if (run.settings.keepRules.keepPinned) run.pinnedIds ??= [];
      }
      run.stepIndex += 1;
      run.phase = "category_complete";
      run.reason = category;
      await this.#save(run);
    }

    if (run.archiveIndex < run.archiveIds.length) {
      const archiveResult = await this.#processArchiveIds(run, signal);
      if (archiveResult !== "complete") return;
      const stored = await this.#store.load();
      if (!stored) throw new AccountCleanupLockLostError();
      run = stored;
    }

    if (
      run.settings.mode === "cleanup" &&
      PROFILE_COUNT_CATEGORIES.every((category) => run!.plan.includes(category)) &&
      run.profilePostCountAfter !== null
    ) {
      // Kept and skipped posts are still on the profile, and the run did reach them.
      const reached = PROFILE_COUNT_CATEGORIES.reduce(
        (total, category) => total + run!.stats[category].kept + run!.stats[category].skipped,
        0
      );
      const archiveDeleted = run.archiveDeletedCount
        ?? Object.values(run.archiveOutcomes).filter((v) => v === "deleted").length;
      run.unreachablePostCount = Math.max(0, run.profilePostCountAfter - reached - archiveDeleted);
    }

    run.status = "complete";
    run.phase = "complete";
    run.reason = null;
    run.finishedAt = this.#clock();
    clearAccountCleanupTransientState(run);
    await this.#save(run);
    writeAccountCleanupTabToken(null, this.#sessionStorage);
    this.#emit(
      "complete",
      run,
      run.settings.mode === "preview"
        ? cleanupCopy("Preview complete. No X account data was changed.")
        : run.unreachablePostCount !== null && run.unreachablePostCount > 0
          ? cleanupCopy(
              "Timeline pass stopped with {count} posts still shown on your profile and unreachable from the timeline.",
              { count: run.unreachablePostCount }
            )
          : cleanupCopy("Selected account cleanup passes are complete.")
    );
  }

  /**
   * A post's own page carries no "Pinned" label, so before visiting archived posts one at a time
   * the profile is opened once and its pinned post goes with the run. A profile that never draws a
   * post stops the run rather than guessing, unless it says it has none.
   */
  async #learnPinnedPosts(
    run: AccountCleanupRun,
    signal: AbortSignal
  ): Promise<"complete" | "blocked" | "navigating"> {
    if (await this.#waitWhileOffline(run, signal)) {
      this.#reloadAfterReconnect(run);
      return "navigating";
    }
    if (!accountCleanupRouteMatches("posts", run.account, this.#location.pathname)) {
      if (run.pinnedLookupNavigated) {
        await this.#blockRun("rate_limited");
        return "blocked";
      }
      run.pinnedLookupNavigated = true;
      run.phase = "navigating";
      run.reason = "posts";
      await this.#save(run);
      throwIfAborted(signal);
      this.#emit("navigation", run, cleanupCopy("Opening {category}.", { category: "posts" }));
      this.#stopRenewal();
      this.#location.assign(new URL(accountCleanupRouteFor("posts", run.account), this.#navigationOrigin()).href);
      return "navigating";
    }
    const ids = await this.#dependencies.waitForValue(
      () => this.#dependencies.readPinnedPostIds(run.account, this.#document),
      { timeoutMs: ACCOUNT_CLEANUP_TIMING.actionTimeoutMs, intervalMs: 250, signal }
    );
    throwIfAborted(signal);
    if (ids) {
      run.pinnedIds = ids;
    } else if (this.#dependencies.readProfilePostCount(this.#document) === 0) {
      run.pinnedIds = [];
    } else {
      await this.#blockRun("rate_limited");
      return "blocked";
    }
    run.pinnedLookupNavigated = false;
    await this.#save(run);
    return "complete";
  }

  async #processArchiveIds(
    run: AccountCleanupRun,
    signal: AbortSignal
  ): Promise<"complete" | "paused" | "blocked" | "navigating"> {
    const pacing = ACCOUNT_CLEANUP_PACING[run.settings.pacing];
    // Keep genuinely deleted IDs separate from timeline `processed` IDs (which include kept and
    // skipped posts) so a subsequent archive pass never treats kept/skipped posts as permanently deleted.
    const deletedSet = new Set(run.deletedIds);
    const skipSet = new Set([
      ...run.deletedIds,
      ...run.processed.posts,
      ...run.processed.replies
    ]);
    let handleMissingSince: number | null = null;
    run.archiveConsecutiveFailures ??= 0;

    if (run.settings.keepRules.keepPinned && !Array.isArray(run.pinnedIds)) {
      const learned = await this.#learnPinnedPosts(run, signal);
      if (learned !== "complete") return learned;
    }
    const pinnedIds = new Set(run.settings.keepRules.keepPinned ? (run.pinnedIds ?? []) : []);

    while (run.archiveIndex < run.archiveIds.length) {
      throwIfAborted(signal);
      if (await this.#waitWhileOffline(run, signal)) {
        this.#reloadAfterReconnect(run);
        return "navigating";
      }
      const blockWall = this.#detectBlockWall();
      if (blockWall) {
        await this.#blockRun(blockWall);
        return "blocked";
      }
      const activeHandle = this.#dependencies.getActiveHandle(this.#document);
      if (!activeHandle) {
        handleMissingSince ??= this.#clock();
        if (this.#clock() - handleMissingSince >= ACCOUNT_CLEANUP_TIMING.missingHandleLimitMs) {
          await this.#blockRun("login_required");
          return "blocked";
        }
        await this.#dependencies.sleep(ACCOUNT_CLEANUP_TIMING.missingHandlePollMs, signal);
        continue;
      }
      handleMissingSince = null;
      if (!sameAccountCleanupHandle(activeHandle, run.account)) {
        await this.#blockRun("account_changed");
        return "blocked";
      }

      const statusId = run.archiveIds[run.archiveIndex];
      if (!statusId) break;
      if (skipSet.has(statusId) || statusId in run.archiveOutcomes) {
        run.archiveIndex += 1;
        await this.#save(run);
        continue;
      }

      if (run.settings.maxActions > 0 && run.actionsThisSession >= run.settings.maxActions) {
        run.status = "paused";
        run.phase = "paused";
        run.reason = "action_limit_reached";
        run.leaseUntil = 0;
        await this.#save(run);
        this.#emit(
          "status",
          run,
          cleanupCopy("The action limit was reached. Resume to run another batch.")
        );
        return "paused";
      }

      if (!accountCleanupStatusRouteMatches(run.account, statusId, this.#location.pathname)) {
        // If we already navigated to this status ID and X redirected elsewhere (e.g., an RT or
        // non-authored post that canonicalizes to another handle), do not reload in a loop.
        if (run.archiveNavigatedId === statusId) {
          run.archiveNavigatedId = null;
          recordAccountCleanupArchiveOutcome(run, statusId, "skipped");
          this.#countOnce(run, "posts", "skipped", statusId);
          run.archiveIndex += 1;
          run.phase = "archive_scanning";
          run.reason = statusId;
          await this.#save(run);
          this.#emit(
            "action",
            run,
            cleanupCopy("Archived post {current} of {total}: {outcome}.", {
              current: run.archiveIndex,
              total: run.archiveIds.length,
              outcome: "skipped"
            })
          );
          continue;
        }
        run.archiveNavigatedId = statusId;
        run.phase = "archive_navigating";
        run.reason = statusId;
        await this.#save(run);
        throwIfAborted(signal);
        const nextUrl = new URL(accountCleanupStatusRouteFor(run.account, statusId), this.#navigationOrigin()).href;
        this.#emit(
          "navigation",
          run,
          cleanupCopy("Opening archived post {current} of {total}.", {
            current: run.archiveIndex + 1,
            total: run.archiveIds.length
          })
        );
        this.#stopRenewal();
        this.#location.assign(nextUrl);
        return "navigating";
      }

      run.archiveNavigatedId = null;
      run.phase = "archive_scanning";
      run.reason = statusId;
      await this.#save(run);

      const probe = await this.#dependencies.waitForValue(
        () => {
          const found = this.#dependencies.findStatusTarget(statusId, run.account, this.#document);
          if (found) return { kind: "target" as const, target: found };
          if (this.#dependencies.isStatusMissing(this.#document, statusId)) return { kind: "missing" as const };
          return null;
        },
        { timeoutMs: ACCOUNT_CLEANUP_TIMING.actionTimeoutMs, intervalMs: 250, signal }
      );
      throwIfAborted(signal);

      let actedSuccessfully = false;
      if (probe?.kind === "missing") {
        recordAccountCleanupArchiveOutcome(run, statusId, "already_gone");
        deletedSet.add(statusId);
        run.deletedIds = [...deletedSet].slice(-10_000);
        skipSet.add(statusId);
        run.archiveConsecutiveFailures = 0;
        run.archiveIndex += 1;
        await this.#save(run);
        this.#emit(
          "action",
          run,
          cleanupCopy("Archived post {id} is already gone.", { id: statusId })
        );
      } else if (!probe) {
        const wallAfterProbe = this.#detectBlockWall();
        if (wallAfterProbe) {
          await this.#blockRun(wallAfterProbe);
          return "blocked";
        }
        // A page that couldn't load for want of a network says nothing about the post.
        if (this.#dependencies.isOffline(this.#window)) continue;
        // Fail closed: a wait timeout (slow load, 429, or selector drift) is a failure to inspect,
        // never proof that the post was deleted.
        recordAccountCleanupArchiveOutcome(run, statusId, "failed");
        run.stats.posts.failed += 1;
        run.archiveConsecutiveFailures = (run.archiveConsecutiveFailures ?? 0) + 1;
        run.archiveIndex += 1;
        await this.#save(run);
        this.#emit(
          "action",
          run,
          cleanupCopy("Archived post {current} of {total}: {outcome}.", {
            current: run.archiveIndex,
            total: run.archiveIds.length,
            outcome: "failed"
          })
        );
        if (run.archiveConsecutiveFailures >= ACCOUNT_CLEANUP_TIMING.maxPageRecoveryAttempts) {
          await this.#blockRun("repeated_action_failures");
          return "blocked";
        }
      } else {
        let target = probe.target;
        // Asked again of every fresh copy of the row below: X can swap the post a row shows, and
        // the keep rules have to read the post that is about to go.
        const kept = (candidate: AccountCleanupTarget): boolean =>
          pinnedIds.has(statusId) ||
          this.#dependencies.evaluateKeepRules(candidate, run.settings.keepRules, this.#clock()) !== null;
        const recordKept = async (): Promise<void> => {
          recordAccountCleanupArchiveOutcome(run, statusId, "kept");
          this.#countOnce(run, "posts", "kept", statusId);
          run.archiveConsecutiveFailures = 0;
          run.archiveIndex += 1;
          await this.#save(run);
          this.#emit(
            "action",
            run,
            cleanupCopy("Kept archived post {id} under your keep rules.", { id: statusId })
          );
        };
        let keptOnRefresh = false;
        if (kept(target)) {
          await recordKept();
        } else if (run.settings.mode === "preview") {
          run.stats.posts.previewed += 1;
          run.actionsThisSession += 1;
          run.archiveConsecutiveFailures = 0;
          run.archiveIndex += 1;
          await this.#save(run);
          this.#emit(
            "action",
            run,
            cleanupCopy("{category}: {count} found.", {
              category: "posts",
              count: run.stats.posts.previewed
            })
          );
        } else {
          let copy: CleanupCopyResult | "stale" = run.settings.archiveBeforeDelete
            ? await this.#captureCopy(target, signal)
            : "saved";
          // The row showed another post by the time the copy was read. Find this post again and
          // retry a few times; a post that never settles is skipped, never deleted uncopied.
          for (let attempt = 1; copy === "stale" && attempt < ACCOUNT_CLEANUP_TIMING.staleRetryLimit; attempt += 1) {
            const refreshed = this.#dependencies.findStatusTarget(statusId, run.account, this.#document);
            if (!refreshed) break;
            target = refreshed;
            if (kept(target)) {
              keptOnRefresh = true;
              break;
            }
            copy = await this.#captureCopy(target, signal);
          }
          if (keptOnRefresh) {
            await recordKept();
          } else if (copy === "full") {
            await this.#blockRun("library_full");
            return "blocked";
          } else if (copy === "failed" || copy === "stale") {
            recordAccountCleanupArchiveOutcome(run, statusId, "skipped");
            this.#countOnce(run, "posts", "skipped", statusId);
            run.archiveIndex += 1;
            await this.#save(run);
            this.#emit(
              "action",
              run,
              cleanupCopy("Skipped archived post {id} because saving a local copy failed.", { id: statusId })
            );
          } else {
            let outcome: AccountCleanupActionOutcome = { status: "failed" };
            for (let attempt = 0; attempt < ACCOUNT_CLEANUP_TIMING.staleRetryLimit; attempt += 1) {
              outcome = await this.#performTarget(target, signal);
              throwIfAborted(signal);
              if (outcome.status !== "stale") break;
              const refreshed = this.#dependencies.findStatusTarget(statusId, run.account, this.#document);
              if (!refreshed) break;
              target = refreshed;
              if (kept(target)) {
                keptOnRefresh = true;
                break;
              }
            }
            if (keptOnRefresh) {
              await recordKept();
            } else {
              // Retried once the network is back rather than recorded as a failure.
              if (outcome.status === "failed" && this.#dependencies.isOffline(this.#window)) continue;
              let outcomeLabel: "deleted" | "skipped" | "failed";
              if (outcome.status === "success") {
                outcomeLabel = "deleted";
                await this.#noteDeletion(run.account, statusId);
                recordAccountCleanupArchiveOutcome(run, statusId, outcomeLabel);
                deletedSet.add(statusId);
                skipSet.add(statusId);
                run.deletedIds = [...deletedSet].slice(-10_000);
                run.stats.posts.completed += 1;
                run.actionsThisSession += 1;
                run.archiveConsecutiveFailures = 0;
                actedSuccessfully = true;
              } else if (outcome.status === "skipped") {
                outcomeLabel = "skipped";
                recordAccountCleanupArchiveOutcome(run, statusId, outcomeLabel);
                this.#countOnce(run, "posts", "skipped", statusId);
                run.archiveConsecutiveFailures = 0;
              } else {
                outcomeLabel = "failed";
                recordAccountCleanupArchiveOutcome(run, statusId, outcomeLabel);
                run.stats.posts.failed += 1;
                run.archiveConsecutiveFailures = (run.archiveConsecutiveFailures ?? 0) + 1;
              }
              run.archiveIndex += 1;
              await this.#save(run);
              this.#emit(
                "action",
                run,
                cleanupCopy("Archived post {current} of {total}: {outcome}.", {
                  current: run.archiveIndex,
                  total: run.archiveIds.length,
                  outcome: outcomeLabel
                })
              );
              if (run.archiveConsecutiveFailures >= ACCOUNT_CLEANUP_TIMING.maxPageRecoveryAttempts) {
                await this.#blockRun("repeated_action_failures");
                return "blocked";
              }
            }
          }
        }
      }

      if (run.archiveIndex < run.archiveIds.length) {
        await this.#waitForHeaderRateLimit(run, signal);
        if (actedSuccessfully && run.stats.posts.completed > 0 && run.stats.posts.completed % pacing.batchSize === 0) {
          run.phase = "batch_pause";
          await this.#save(run);
          this.#emit(
            "status",
            run,
            cleanupCopy(
              "Resting for {seconds} seconds after {count} actions. Deletion continues automatically.",
              { seconds: Math.ceil(pacing.batchPauseMs / 1_000), count: pacing.batchSize }
            )
          );
          await this.#dependencies.sleep(pacing.batchPauseMs, signal);
        } else {
          await this.#dependencies.sleep(
            randomBetween(pacing.minDelayMs, pacing.maxDelayMs, this.#random),
            signal
          );
        }
      }
    }
    return "complete";
  }

  async #processCategory(
    run: AccountCleanupRun,
    category: AccountCleanupCategory,
    signal: AbortSignal
  ): Promise<"complete" | "paused" | "blocked" | "navigating"> {
    const pacing = ACCOUNT_CLEANUP_PACING[run.settings.pacing];
    const processed = new Set(run.processed[category]);
    let idleScrolls = 0;
    let scrollsSinceAction = 0;
    let consecutiveFailures = 0;
    let handleMissingSince: number | null = null;
    const staleStreaks = new Map<string, number>();
    let actionsInBatch = run.stats[category].completed % pacing.batchSize;

    while (
      idleScrolls < ACCOUNT_CLEANUP_TIMING.idleScrollLimit &&
      scrollsSinceAction < ACCOUNT_CLEANUP_TIMING.maxScrollsWithoutAction
    ) {
      throwIfAborted(signal);
      if (await this.#waitWhileOffline(run, signal)) {
        this.#reloadAfterReconnect(run);
        return "navigating";
      }
      const blockWall = this.#detectBlockWall();
      if (blockWall) {
        await this.#blockRun(blockWall);
        return "blocked";
      }
      const activeHandle = this.#dependencies.getActiveHandle(this.#document);
      if (!activeHandle) {
        // Nothing is deleted while the account can't be read. A brief re-render recovers; a
        // handle that stays gone means the session or X's navigation changed under the run.
        handleMissingSince ??= this.#clock();
        if (this.#clock() - handleMissingSince >= ACCOUNT_CLEANUP_TIMING.missingHandleLimitMs) {
          await this.#blockRun("login_required");
          return "blocked";
        }
        await this.#dependencies.sleep(ACCOUNT_CLEANUP_TIMING.missingHandlePollMs, signal);
        continue;
      }
      handleMissingSince = null;
      if (!sameAccountCleanupHandle(activeHandle, run.account)) {
        await this.#blockRun("account_changed");
        return "blocked";
      }

      const visibleTargets = this.#dependencies.findTargets(category, run.account, this.#document);
      const targets = visibleTargets.filter((target) => !processed.has(target.id));

      if (targets.length === 0) {
        run.phase = "loading_more";
        this.#emit("progress", run, cleanupCopy("Loading more {categoryLower}.", { categoryLower: category }));
        const scrollResult = await this.#dependencies.scrollForMore({
          documentObject: this.#document,
          windowObject: this.#window,
          signal
        });
        scrollsSinceAction += 1;
        const after = this.#dependencies.findTargets(category, run.account, this.#document)
          .filter((target) => !processed.has(target.id));
        if (after.length > 0) {
          idleScrolls = 0;
          this.#emit("progress", run, cleanupCopy("{count} more {categoryLower} loaded.", { count: after.length, categoryLower: category }));
        } else if (scrollResult.changed) {
          idleScrolls = 0;
          this.#emit("progress", run, cleanupCopy("X is still loading older {categoryLower}.", { categoryLower: category }));
        } else if (this.#dependencies.isOffline(this.#window)) {
          // Nothing loads without a network, which says nothing about whether the list is done.
          continue;
        } else {
          idleScrolls += 1;
          this.#emit(
            "progress",
            run,
            cleanupCopy("Checking for more {categoryLower} ({checks}/{limit}).", {
              categoryLower: category,
              checks: idleScrolls,
              limit: ACCOUNT_CLEANUP_TIMING.idleScrollLimit
            })
          );
        }
        continue;
      }

      idleScrolls = 0;
      const target = targets[0];
      if (!target) continue;

      const keepReason = this.#dependencies.evaluateKeepRules(
        target,
        run.settings.keepRules,
        this.#clock()
      );
      if (keepReason) {
        processed.add(target.id);
        run.processed[category] = boundedIds(processed);
        if (keepReason === "pinned") run.pinnedIds = [...new Set([...(run.pinnedIds ?? []), target.id])].slice(-10);
        this.#countOnce(run, category, "kept", target.id);
        scrollsSinceAction = 0;
        await this.#save(run);
        this.#emit(
          "progress",
          run,
          cleanupCopy("{category}: {count} kept by your rules.", {
            category,
            count: run.stats[category].kept
          })
        );
        continue;
      }

      if (
        run.settings.maxActions > 0 &&
        run.actionsThisSession >= run.settings.maxActions
      ) {
        run.status = "paused";
        run.phase = "paused";
        run.reason = "action_limit_reached";
        run.leaseUntil = 0;
        await this.#save(run);
        this.#emit("status", run, cleanupCopy("The action limit was reached. Resume to run another batch."));
        return "paused";
      }

      if (run.settings.mode === "preview") {
        processed.add(target.id);
        run.processed[category] = boundedIds(processed);
        run.stats[category].previewed += 1;
        run.actionsThisSession += 1;
        run.phase = "previewing";
        scrollsSinceAction = 0;
        await this.#save(run);
        this.#emit(
          "action",
          run,
          cleanupCopy("{category}: {count} found.", { category, count: run.stats[category].previewed })
        );
        await this.#dependencies.sleep(35, signal);
        continue;
      }

      if (category === "likes" && await this.#waitForLikeRateWindow(run, signal)) {
        return "navigating";
      }
      await this.#waitForHeaderRateLimit(run, signal);

      const delay = randomBetween(pacing.minDelayMs, pacing.maxDelayMs, this.#random);
      run.phase = "waiting";
      await this.#save(run);
      await this.#dependencies.sleep(delay, signal);
      // The pacing wait is seconds long, so the account and challenge checks at the top of the
      // loop are stale by now. Look again right before acting; a change sends the loop back to
      // those checks, which block or wait as appropriate.
      const blockWallBeforeAction = this.#detectBlockWall();
      if (blockWallBeforeAction) {
        await this.#blockRun(blockWallBeforeAction);
        return "blocked";
      }
      const handleBeforeAction = this.#dependencies.getActiveHandle(this.#document);
      if (!handleBeforeAction || !sameAccountCleanupHandle(handleBeforeAction, run.account)) continue;
      if (this.#dependencies.isOffline(this.#window)) continue;
      run.phase = "acting";
      await this.#save(run);
      throwIfAborted(signal);

      if (target.kind === "delete" && run.settings.archiveBeforeDelete && target.control.isConnected !== false) {
        const copy = await this.#captureCopy(target, signal);
        if (copy === "stale") {
          // X put another post in this row during the wait. Nothing was saved or acted on, so the
          // next look picks targets from what the page shows now, up to the same limit as a
          // control that keeps detaching; past it the post is skipped, never deleted uncopied.
          const streak = (staleStreaks.get(target.id) ?? 0) + 1;
          if (streak < ACCOUNT_CLEANUP_TIMING.staleRetryLimit) {
            staleStreaks.set(target.id, streak);
            continue;
          }
          staleStreaks.delete(target.id);
        }
        if (copy === "full") {
          await this.#blockRun("library_full");
          return "blocked";
        }
        if (copy === "failed" || copy === "stale") {
          processed.add(target.id);
          run.processed[category] = boundedIds(processed);
          this.#countOnce(run, category, "skipped", target.id);
          scrollsSinceAction = 0;
          await this.#save(run);
          this.#emit(
            "action",
            run,
            cleanupCopy("One post was skipped because Aviary couldn't save a local copy first.")
          );
          continue;
        }
      }

      throwIfAborted(signal);
      const outcome = await this.#performTarget(target, signal);
      throwIfAborted(signal);
      if (outcome.status === "success") {
        processed.add(target.id);
        run.processed[category] = boundedIds(processed);
        if (category === "posts" || category === "replies") {
          await this.#noteDeletion(run.account, target.id);
          const mergedDeleted = new Set(run.deletedIds);
          mergedDeleted.add(target.id);
          run.deletedIds = [...mergedDeleted].slice(-10_000);
        }
        run.stats[category].completed += 1;
        run.actionsThisSession += 1;
        if (category === "likes") {
          if (run.pageRecoveryAttempts > 0) {
            run.likeRateWindowStartedAt = null;
            run.likeRateWindowActions = 0;
          }
          this.#recordLikeRateWindowAction(run);
        }
        delete run.failures[`${category}:${target.id}`];
        run.pageRecoveryAttempts = 0;
        run.categoryVerificationPasses = 0;
        consecutiveFailures = 0;
        actionsInBatch += 1;
        scrollsSinceAction = 0;
        await this.#save(run);
        this.#emit(
          "action",
          run,
          cleanupCopy("{category}: {count} removed.", { category, count: run.stats[category].completed })
        );
        if (actionsInBatch >= pacing.batchSize) {
          actionsInBatch = 0;
          run.phase = "batch_pause";
          await this.#save(run);
          this.#emit(
            "status",
            run,
            cleanupCopy(
              "Resting for {seconds} seconds after {count} actions. Deletion continues automatically.",
              { seconds: Math.ceil(pacing.batchPauseMs / 1_000), count: pacing.batchSize }
            )
          );
          await this.#dependencies.sleep(pacing.batchPauseMs, signal);
          run.phase = "scanning";
          await this.#save(run);
          this.#emit("status", run, cleanupCopy("Continuing {category}.", { category }));
        }
        continue;
      }

      if (outcome.status === "stale") {
        // A control that detaches once is X re-rendering; the same one every time never resolves,
        // and retrying it forever at pacing speed looks like progress while nothing happens.
        const streak = (staleStreaks.get(target.id) ?? 0) + 1;
        if (streak < ACCOUNT_CLEANUP_TIMING.staleRetryLimit) {
          staleStreaks.set(target.id, streak);
          continue;
        }
      }
      staleStreaks.delete(target.id);
      if (outcome.status === "skipped") {
        processed.add(target.id);
        run.processed[category] = boundedIds(processed);
        this.#countOnce(run, category, "skipped", target.id);
        run.pageRecoveryAttempts = 0;
        scrollsSinceAction = 0;
        await this.#save(run);
        this.#emit("action", run, cleanupCopy("One item was skipped because its button wasn't there."));
        continue;
      }

      // An action the network dropped is retried once it's back, not counted toward page recovery.
      if (outcome.status === "failed" && this.#dependencies.isOffline(this.#window)) continue;
      const failureKey = `${category}:${target.id}`;
      const attempts = (run.failures[failureKey] ?? 0) + 1;
      run.failures[failureKey] = attempts;
      run.stats[category].failed += 1;
      consecutiveFailures += 1;
      await this.#save(run);
      this.#emit("action", run, cleanupCopy("An account action didn't take effect. Aviary will try it again."));
      if (consecutiveFailures >= ACCOUNT_CLEANUP_TIMING.recoveryFailureThreshold) {
        if (await this.#recoverPage(run, category, signal)) return "navigating";
        await this.#blockRun("repeated_action_failures");
        return "blocked";
      }
      await this.#dependencies.sleep(exponentialBackoff(
        consecutiveFailures,
        ACCOUNT_CLEANUP_TIMING.failureBackoffBaseMs,
        ACCOUNT_CLEANUP_TIMING.failureBackoffMaxMs
      ), signal);
    }
    const wallBeforeEmpty = this.#detectBlockWall();
    if (wallBeforeEmpty) {
      await this.#blockRun(wallBeforeEmpty);
      return "blocked";
    }
    if (await this.#waitWhileOffline(run, signal)) {
      this.#reloadAfterReconnect(run);
      return "navigating";
    }
    if (
      run.settings.mode === "cleanup" &&
      run.categoryVerificationPasses < ACCOUNT_CLEANUP_TIMING.requiredEmptyVerificationPasses
    ) {
      run.categoryVerificationPasses += 1;
      run.navigatedCategory = category;
      run.processed[category] = [];
      run.pageRecoveryAttempts = 0;
      run.phase = "verification_reload";
      run.reason = category;
      await this.#save(run);
      throwIfAborted(signal);
      this.#emit(
        "navigation",
        run,
        cleanupCopy("Reloading {category} from the top to verify that nothing was missed.", { category })
      );
      this.#stopRenewal();
      this.#location.assign(new URL(accountCleanupRouteFor(category, run.account), this.#navigationOrigin()).href);
      return "navigating";
    }

    run.phase = "category_complete";
    run.reason = category;
    run.navigatedCategory = null;
    run.pageRecoveryAttempts = 0;
    run.categoryVerificationPasses = 0;
    await this.#save(run);
    this.#emit(
      "progress",
      run,
      run.settings.mode === "cleanup"
        ? cleanupCopy("Fresh verification found no more {categoryLower}.", { categoryLower: category })
        : cleanupCopy("No more {categoryLower} found.", { categoryLower: category })
    );
    return "complete";
  }

  async #captureCopy(target: AccountCleanupTarget, signal: AbortSignal): Promise<CleanupCopyResult | "stale"> {
    let result: CleanupCopyResult | "stale" | boolean;
    try {
      result = await this.#dependencies.captureBeforeDelete(target, signal);
    } catch (error) {
      if (isAbortError(error) || signal.aborted) throwIfAborted(signal);
      result = "failed";
    }
    throwIfAborted(signal);
    if (typeof result === "boolean") return result ? "saved" : "failed";
    return result;
  }

  /**
   * Counts a kept or skipped item once per run. The verification pass walks the same list again
   * from the top, and counting its second look inflated the total enough to hide posts the
   * timeline never reached.
   */
  #countOnce(
    run: AccountCleanupRun,
    category: AccountCleanupCategory,
    outcome: "kept" | "skipped",
    id: string
  ): void {
    const key = `${category}:${outcome}:${id}`;
    if (run.countedIds.includes(key)) return;
    run.countedIds = [...run.countedIds, key].slice(-ACCOUNT_CLEANUP_COUNTED_LIMIT);
    run.stats[category][outcome] += 1;
  }

  #recordLikeRateWindowAction(run: AccountCleanupRun): void {
    const now = this.#clock();
    const startedAt = run.likeRateWindowStartedAt;
    if (startedAt === null || now >= startedAt + ACCOUNT_CLEANUP_TIMING.likeRateWindowMs) {
      run.likeRateWindowStartedAt = now;
      run.likeRateWindowActions = 0;
    }
    run.likeRateWindowActions += 1;
  }

  async #waitForLikeRateWindow(
    run: AccountCleanupRun,
    signal: AbortSignal
  ): Promise<boolean> {
    const startedAt = run.likeRateWindowStartedAt;
    if (
      startedAt === null ||
      run.likeRateWindowActions < ACCOUNT_CLEANUP_TIMING.likeRateWindowActionLimit
    ) {
      return false;
    }

    const remainingMs = startedAt + ACCOUNT_CLEANUP_TIMING.likeRateWindowMs - this.#clock();
    if (remainingMs <= 0) {
      run.likeRateWindowStartedAt = null;
      run.likeRateWindowActions = 0;
      await this.#save(run);
      return false;
    }

    const waitMs = remainingMs + ACCOUNT_CLEANUP_TIMING.rateWindowGraceMs;
    run.phase = "rate_limit_wait";
    run.reason = "likes";
    await this.#save(run);
    this.#emit(
      "status",
      run,
      likeWindowCopy(remainingMs)
    );
    await this.#dependencies.sleep(waitMs, signal);
    run.likeRateWindowStartedAt = null;
    run.likeRateWindowActions = 0;
    await this.#waitWhileOffline(run, signal);
    run.phase = "recovering";
    await this.#save(run);
    throwIfAborted(signal);
    this.#emit("navigation", run, cleanupCopy("Reloading Likes for the next X rate window."));
    this.#stopRenewal();
    this.#location.assign(new URL(this.#location.pathname, this.#navigationOrigin()).href);
    return true;
  }

  async #waitForHeaderRateLimit(run: AccountCleanupRun, signal: AbortSignal): Promise<boolean> {
    const pending = this.#pendingHeaderLimit;
    if (!pending) return false;
    const remainingMs = Math.min(
      pending.resetAtMs - this.#clock(),
      ACCOUNT_CLEANUP_TIMING.deleteRateLimitMaxWaitMs
    );
    if (!Number.isFinite(remainingMs) || remainingMs <= 0) {
      this.#pendingHeaderLimit = null;
      return false;
    }
    run.phase = "rate_limit_wait";
    run.reason = pending.operation;
    await this.#save(run);
    this.#emit("status", run, deleteRateLimitWindowCopy(remainingMs));
    await this.#dependencies.sleep(remainingMs, signal);
    this.#pendingHeaderLimit = null;
    await this.#waitWhileOffline(run, signal);
    run.phase = "scanning";
    await this.#save(run);
    throwIfAborted(signal);
    return true;
  }

  async #recoverPage(
    run: AccountCleanupRun,
    category: AccountCleanupCategory,
    signal: AbortSignal
  ): Promise<boolean> {
    if (await this.#waitWhileOffline(run, signal)) {
      this.#reloadAfterReconnect(run);
      return true;
    }
    if (run.pageRecoveryAttempts >= ACCOUNT_CLEANUP_TIMING.maxPageRecoveryAttempts) return false;
    run.pageRecoveryAttempts += 1;
    run.phase = "recovery_wait";
    run.reason = category;
    await this.#save(run);
    const waitMs = exponentialBackoff(
      run.pageRecoveryAttempts,
      ACCOUNT_CLEANUP_TIMING.recoveryPauseBaseMs,
      ACCOUNT_CLEANUP_TIMING.recoveryPauseMaxMs
    );
    this.#emit(
      "status",
      run,
      cleanupCopy(
        "X didn't apply the action twice. Waiting {seconds} seconds before reloading {category} ({attempt}/{max}).",
        {
          seconds: Math.ceil(waitMs / 1_000),
          category,
          attempt: run.pageRecoveryAttempts,
          max: ACCOUNT_CLEANUP_TIMING.maxPageRecoveryAttempts
        }
      )
    );
    await this.#dependencies.sleep(waitMs, signal);
    await this.#waitWhileOffline(run, signal);
    run.phase = "recovering";
    run.navigatedCategory = category;
    await this.#save(run);
    throwIfAborted(signal);
    this.#emit(
      "navigation",
      run,
      cleanupCopy("Reloading {category} now. Deletion continues automatically.", { category })
    );
    this.#stopRenewal();
    this.#location.assign(new URL(this.#location.pathname, this.#navigationOrigin()).href);
    return true;
  }

  /**
   * Holds the run while the browser reports no network, so a dropped connection spends neither
   * page recovery nor the verification pass and never records a post as failed. Returns whether
   * it waited. The browser's flag stays up behind a router that lost its uplink; X's own
   * lost-connection notice is read by the classifier and stops the run instead.
   */
  async #waitWhileOffline(run: AccountCleanupRun, signal: AbortSignal): Promise<boolean> {
    if (!this.#dependencies.isOffline(this.#window)) return false;
    const phase = run.phase;
    run.phase = "offline_wait";
    await this.#save(run);
    this.#emit(
      "status",
      run,
      cleanupCopy("Your connection dropped. Cleanup waits and continues once you're back online.")
    );
    while (this.#dependencies.isOffline(this.#window)) {
      await this.#dependencies.waitForOnline(this.#window, ACCOUNT_CLEANUP_TIMING.offlinePollMs, signal);
    }
    throwIfAborted(signal);
    run.phase = phase;
    await this.#save(run);
    return true;
  }

  /** X doesn't refetch what failed while the network was down, so the page loads fresh. */
  #reloadAfterReconnect(run: AccountCleanupRun): void {
    this.#emit("navigation", run, cleanupCopy("Back online. Reloading the page so cleanup can continue."));
    this.#stopRenewal();
    this.#location.assign(new URL(this.#location.pathname, this.#navigationOrigin()).href);
  }

  /**
   * X's edge answers an address that sent too many requests with Cloudflare's 1015 page, and
   * waiting it out works. The run backs off from 30 seconds to 5 minutes and reloads, on a count
   * of its own that leaves page recovery and the verification pass alone, then gives up.
   */
  async #backOffFromEdge(run: AccountCleanupRun, signal: AbortSignal): Promise<boolean> {
    if (run.edgeRetryAttempts >= ACCOUNT_CLEANUP_TIMING.maxEdgeRetryAttempts) return false;
    run.edgeRetryAttempts += 1;
    run.phase = "edge_rate_limit_wait";
    await this.#save(run);
    const waitMs = exponentialBackoff(
      run.edgeRetryAttempts,
      ACCOUNT_CLEANUP_TIMING.edgeBackoffBaseMs,
      ACCOUNT_CLEANUP_TIMING.edgeBackoffMaxMs
    );
    this.#emit(
      "status",
      run,
      cleanupCopy(
        "X's servers are limiting requests from your connection. Waiting {seconds} seconds before trying again ({attempt}/{max}).",
        {
          seconds: Math.ceil(waitMs / 1_000),
          attempt: run.edgeRetryAttempts,
          max: ACCOUNT_CLEANUP_TIMING.maxEdgeRetryAttempts
        }
      )
    );
    await this.#dependencies.sleep(waitMs, signal);
    run.phase = "recovering";
    await this.#save(run);
    throwIfAborted(signal);
    this.#stopRenewal();
    this.#location.assign(new URL(this.#location.pathname, this.#navigationOrigin()).href);
    return true;
  }

  #navigationOrigin(): string {
    const candidate = (this.#location as Partial<Location>).origin;
    if (
      typeof candidate === "string" &&
      /^https:\/\/(?:www\.|pro\.)?(?:x|twitter)\.com$/i.test(candidate)
    ) {
      return candidate;
    }
    return "https://x.com";
  }

  async #performTarget(
    target: AccountCleanupTarget,
    signal: AbortSignal
  ): Promise<AccountCleanupActionOutcome> {
    try {
      return await this.#dependencies.performTarget(target, {
        documentObject: this.#document,
        windowObject: this.#window,
        signal
      });
    } catch (error) {
      if (isAbortError(error)) throw error;
      return {
        status: "failed",
        reason: error instanceof Error ? error.message.slice(0, 120) : "unknown_error"
      };
    }
  }

  #detectBlockWall(): string | null {
    if (this.#dependencies.isChallengePresent(this.#document, this.#location)) {
      return "challenge_detected";
    }
    return this.#dependencies.classifyBlock(this.#document, this.#location);
  }

  async #blockRun(reason: string): Promise<void> {
    const run = await this.#store.load();
    if (!run || !this.#ownerId) return;
    run.status = "blocked";
    run.phase = "blocked";
    run.reason = reason;
    run.leaseUntil = 0;
    try {
      await this.#save(run);
    } catch (error) {
      if (!(error instanceof AccountCleanupLockLostError)) throw error;
    }
    this.#stopRenewal();
    this.#emit("blocked", run, blockMessage(reason));
  }

  async #save(run: AccountCleanupRun): Promise<AccountCleanupRun> {
    if (!this.#ownerId) throw new AccountCleanupLockLostError();
    return this.#store.save(run, this.#ownerId);
  }

  #startRenewal(): void {
    this.#stopRenewal();
    const signal = this.#abortController?.signal;
    this.#renewTimer = globalThis.setInterval(() => {
      if (!this.#runId || !this.#ownerId || signal?.aborted) return;
      void this.#store.renew(this.#runId, this.#ownerId).catch(async (error: unknown) => {
        if (signal?.aborted) return;
        this.#abortController?.abort();
        this.#emit(
          "error",
          await this.#store.load(),
          error instanceof AccountCleanupLockLostError
            ? cleanupCopy("This cleanup moved to another X tab.")
            : cleanupCopy("The account cleanup lock couldn't be renewed.")
        );
      });
    }, ACCOUNT_CLEANUP_TIMING.leaseRenewMs);
  }

  #stopRenewal(): void {
    if (this.#renewTimer !== null) globalThis.clearInterval(this.#renewTimer);
    this.#renewTimer = null;
  }

  #emit(
    type: AccountCleanupRunnerEvent["type"],
    run: AccountCleanupRun | null,
    copy: AccountCleanupCopy
  ): void {
    this.#onEvent({ type, run, message: formatAccountCleanupCopy(copy), copy });
  }
}

/**
 * What X's profile header counts as "posts". It covers replies and reposts too, so a run that left
 * those alone can't tell a leftover post from a reply it was never asked to delete.
 */
const PROFILE_COUNT_CATEGORIES = ["posts", "replies", "reposts"] as const;

function boundedIds(ids: Set<string>): string[] {
  return [...ids].slice(-5_000);
}

function randomBetween(minimum: number, maximum: number, random: () => number): number {
  return Math.round(minimum + (maximum - minimum) * random());
}

function exponentialBackoff(attempt: number, base: number, maximum: number): number {
  return Math.min(maximum, base * (2 ** Math.max(0, attempt - 1)));
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new DOMException("Account cleanup was interrupted", "AbortError");
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function blockMessage(reason: string): AccountCleanupCopy {
  switch (reason) {
    case "account_changed":
      return cleanupCopy("The signed-in account changed. No further actions were taken.");
    case "challenge_detected":
      return cleanupCopy("X displayed a login or anti-abuse challenge. Complete it, then resume.");
    case "rate_limited":
      return cleanupCopy("X rate-limited or blocked this page from loading. Wait a few minutes, then resume.");
    case "account_locked":
      return cleanupCopy("X locked or restricted this part of your account. Resolve the notice on X, then resume.");
    case "identity_check":
      return cleanupCopy("X wants to check your identity, and that check only works in the X app. Finish it there, then resume.");
    case "edge_rate_limited":
      return cleanupCopy("X's servers kept limiting requests from your connection. Wait at least 15 minutes, then resume.");
    case "connection_lost":
      return cleanupCopy("X couldn't reach its servers. Check your connection, then resume.");
    case "login_required":
      return cleanupCopy("Sign in to X, then resume.");
    case "repeated_action_failures":
      return cleanupCopy("X didn't apply the action after five automatic page reloads. Resume to try again.");
    case "library_full":
      return cleanupCopy("Saved posts is full, so there's no room for a copy. Export and clear some saved posts, then resume.");
    case "unexpected_error":
      return cleanupCopy("An unexpected error stopped the account cleanup.");
    default:
      return cleanupCopy("The account cleanup is blocked and needs attention.");
  }
}

/** Whole sentences per unit, so a translation never has to assemble a plural from parts. */
function likeWindowCopy(milliseconds: number): AccountCleanupCopy {
  const seconds = Math.max(1, Math.ceil(milliseconds / 1_000));
  if (seconds < 60) {
    return cleanupCopy(
      "X's 500-action Like limit was reached. Waiting {seconds} seconds for the next window. Deletion continues automatically.",
      { seconds }
    );
  }
  const minutes = Math.ceil(seconds / 60);
  return minutes === 1
    ? cleanupCopy("X's 500-action Like limit was reached. Waiting 1 minute for the next window. Deletion continues automatically.")
    : cleanupCopy(
      "X's 500-action Like limit was reached. Waiting {minutes} minutes for the next window. Deletion continues automatically.",
      { minutes }
    );
}

function deleteRateLimitWindowCopy(milliseconds: number): AccountCleanupCopy {
  const seconds = Math.max(1, Math.ceil(milliseconds / 1_000));
  if (seconds < 60) {
    return cleanupCopy(
      "X's deletion rate limit is nearly reached. Waiting {seconds} seconds for the next window. Deletion continues automatically.",
      { seconds }
    );
  }
  const minutes = Math.ceil(seconds / 60);
  return minutes === 1
    ? cleanupCopy("X's deletion rate limit is nearly reached. Waiting 1 minute for the next window. Deletion continues automatically.")
    : cleanupCopy(
      "X's deletion rate limit is nearly reached. Waiting {minutes} minutes for the next window. Deletion continues automatically.",
      { minutes }
    );
}

function commandResult(ok: boolean, reason: string | undefined): AccountCleanupCommandResult {
  return reason ? { ok, reason } : { ok };
}

export async function archiveCleanupTarget(
  store: BookmarkStore,
  target: AccountCleanupTarget,
  folder = "Deleted by cleanup"
): Promise<CleanupCopyResult | "stale"> {
  // A copy is read from the article, so it has to be the article of the post about to go. Like
  // extractAccountCleanupRecord, a target with no page behind it is read from its id alone.
  const hasDom = typeof target.article?.querySelector === "function";
  if (hasDom && !isAccountCleanupTargetCurrent(target)) return "stale";
  const record = extractAccountCleanupRecord(target);
  await store.load();
  const existing = store.findByTweetId(record.tweetId);
  const noteParts: string[] = [];
  if (record.createdAt) noteParts.push(`Posted: ${record.createdAt}`);
  if (record.mediaUrls.length > 0) {
    noteParts.push(`Media: ${record.mediaUrls.join(", ")}`);
  }
  const freshNoteParts = noteParts.filter((part) => !(existing?.notes ?? "").includes(part));
  const mergedNotes = [existing?.notes, freshNoteParts.join("\n")].filter(Boolean).join("\n").trim();
  return store.saveCleanupCopy({
    tweetId: record.tweetId,
    handle: record.handle,
    text: record.text,
    url: record.permalink,
    folder: existing?.folder ?? folder,
    tags: [...new Set([...(existing?.tags ?? []), CLEANUP_COPY_TAG])],
    notes: mergedNotes
  });
}
