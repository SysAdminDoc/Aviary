import type { DeleteRateLimitPayload } from "../../page/page-agent.ts";
import type { FeatureContext, FeatureModule, FeatureStatus } from "../registry.ts";
import { AccountCleanupRunner, archiveCleanupTarget, type AccountCleanupRunnerEvent } from "./runner.ts";
import { waitForAccountCleanupValue } from "./dom.ts";
import {
  checkDeletedPostsAgain,
  clearConfirmedDeletions,
  deletedPostsCheckPath,
  onDeletedPostsCheckPage,
  readConfirmedDeletions
} from "./recheck.ts";
import { ft } from "../core/feature-i18n.ts";
import { BookmarkStore } from "../library/bookmarks.ts";
import { getBookmarkStore } from "../library/bookmarks-feature.ts";
import {
  ACCOUNT_CLEANUP_CATEGORIES,
  DELETED_CHECK_PENDING_KEY,
  cleanupCopy,
  formatAccountCleanupCopy,
  readAccountCleanupTabToken,
  readActiveAccountHandle,
  sameAccountCleanupHandle,
  type AccountCleanupCommandResult,
  type AccountCleanupCopy,
  type AccountCleanupRun,
  type AccountCleanupStartOptions,
  type AccountCleanupStatus,
  type DeletedPostsCheck
} from "./state.ts";

const EMPTY_STATUS: AccountCleanupStatus = {
  activeHandle: null,
  run: null,
  runningInThisTab: false,
  message: "Ready.",
  copy: cleanupCopy("Ready."),
  deletedOnRecord: 0,
  deletedCheck: null
};

class AccountCleanupController {
  readonly #ctx: FeatureContext;
  readonly #runner: AccountCleanupRunner;
  #run: AccountCleanupRun | null = null;
  #copy: AccountCleanupCopy = EMPTY_STATUS.copy;
  /** Whose deletions `#deletedOnRecord` counts, so another account's count is never shown. */
  #recordAccount: string | null = null;
  #deletedOnRecord = 0;
  #recordRead: Promise<void> | null = null;
  #deletedCheck: DeletedPostsCheck | null = null;
  #checking = false;
  #checkAbort: AbortController | null = null;
  readonly #onDeleteRateLimit: (payload: DeleteRateLimitPayload) => void;

  constructor(ctx: FeatureContext) {
    this.#ctx = ctx;
    const fallbackBookmarks = new BookmarkStore(ctx.storage);
    this.#runner = new AccountCleanupRunner({
      storage: ctx.storage,
      dependencies: {
        captureBeforeDelete: (target) =>
          archiveCleanupTarget(getBookmarkStore() ?? fallbackBookmarks, target, ft(ctx, "Deleted by cleanup"))
      },
      onEvent: (event) => this.#handleEvent(event),
      onRecordError: (error) =>
        ctx.diagnostics.warn("A deleted post couldn't be added to the record Check again reads", {
          error: error instanceof Error ? error.message : String(error)
        }),
      onRateLimitHeaderState: (diagnostic) =>
        ctx.diagnostics.info("Account cleanup delete rate-limit header visibility", {
          state: diagnostic.state,
          operation: diagnostic.operation,
          ...(diagnostic.remaining !== null ? { remaining: diagnostic.remaining } : {}),
          ...(diagnostic.reset !== null ? { reset: diagnostic.reset } : {})
        })
    });
    this.#onDeleteRateLimit = (payload) => this.#runner.observeDeleteRateLimit(payload);
    ctx.pageBridge?.onDeleteRateLimit(this.#onDeleteRateLimit);
  }

  async init(): Promise<void> {
    this.#run = await this.#runner.load();
    this.#copy = describeRun(this.#run);
    if (
      this.#run?.status === "running" &&
      readAccountCleanupTabToken() === this.#run.ownerId
    ) {
      const result = await this.#runner.resume({ automatic: true });
      if (!result.ok) this.#copy = commandFailureMessage(result.reason);
    }
    const pending = takePendingCheck();
    if (pending && onDeletedPostsCheckPage(pending, location.pathname)) void this.#runCheck(pending);
  }

  status(): AccountCleanupStatus {
    const activeHandle = readActiveAccountHandle();
    const sameAccount = sameAccountCleanupHandle(activeHandle, this.#recordAccount);
    if (activeHandle && !sameAccount) void this.#readRecord(activeHandle);
    return {
      activeHandle,
      run: this.#run,
      runningInThisTab: this.#runner.isRunning || this.#checking,
      message: formatAccountCleanupCopy(this.#copy),
      copy: this.#copy,
      deletedOnRecord: sameAccount ? this.#deletedOnRecord : 0,
      deletedCheck:
        this.#deletedCheck && sameAccountCleanupHandle(activeHandle, this.#deletedCheck.account) ? this.#deletedCheck : null
    };
  }

  /**
   * Looks through the signed-in account's posts and replies for ones a cleanup deleted that are
   * back. Opens that tab first when the page is elsewhere, and carries on once it has loaded.
   */
  async checkAgain(): Promise<AccountCleanupCommandResult> {
    const account = readActiveAccountHandle();
    if (!account) return this.#fail("login_required");
    if (this.#runner.isRunning || this.#checking) return this.#fail("already_running");
    if ((await readConfirmedDeletions(this.#ctx.storage, account)).length === 0) {
      this.#deletedCheck = null;
      this.#copy = cleanupCopy("Nothing deleted on this account is on record yet.");
      this.#ctx.refreshControlCenter?.();
      return { ok: false, reason: "nothing_recorded" };
    }
    if (!onDeletedPostsCheckPage(account, location.pathname)) {
      globalThis.sessionStorage?.setItem(DELETED_CHECK_PENDING_KEY, account);
      this.#copy = cleanupCopy("Opening your posts and replies to check them…");
      this.#ctx.refreshControlCenter?.();
      location.assign(new URL(deletedPostsCheckPath(account), location.origin).href);
      return { ok: true };
    }
    return this.#runCheck(account);
  }

  async clearDeletedRecord(): Promise<AccountCleanupCommandResult> {
    const account = readActiveAccountHandle();
    if (!account) return this.#fail("login_required");
    if (this.#checking) return this.#fail("already_running");
    await clearConfirmedDeletions(this.#ctx.storage, account);
    this.#recordAccount = account;
    this.#deletedOnRecord = 0;
    this.#deletedCheck = null;
    this.#copy = cleanupCopy("Cleared the record of deleted posts for {handle}.", { handle: `@${account}` });
    void this.#ctx.auditLog.record("account.cleanup.record.clear", { account });
    this.#ctx.refreshControlCenter?.();
    return { ok: true };
  }

  async cleanup(options: AccountCleanupStartOptions): Promise<AccountCleanupCommandResult> {
    const account = readActiveAccountHandle();
    if (!account) return this.#fail("login_required");
    // A deletion scrolling the same page would move it under the check.
    if (this.#checking) return this.#fail("already_running");
    const result = await this.#runner.start("cleanup", account, options);
    await this.#afterCommand(result);
    if (result.ok) {
      void this.#ctx.auditLog.record("account.cleanup.start", {
        account,
        categories: selectedCategories(options),
        pacing: options.pacing,
        maxActions: options.maxActions
      });
    }
    return result;
  }

  async pause(): Promise<AccountCleanupCommandResult> {
    const result = await this.#runner.pause();
    await this.#afterCommand(result);
    return result;
  }

  async resume(): Promise<AccountCleanupCommandResult> {
    const result = await this.#runner.resume();
    await this.#afterCommand(result);
    if (result.ok) void this.#ctx.auditLog.record("account.cleanup.resume");
    return result;
  }

  async stop(): Promise<AccountCleanupCommandResult> {
    const result = await this.#runner.stop();
    await this.#afterCommand(result);
    if (result.ok) void this.#ctx.auditLog.record("account.cleanup.stop");
    return result;
  }

  destroy(): void {
    this.#ctx.pageBridge?.offDeleteRateLimit(this.#onDeleteRateLimit);
    this.#checkAbort?.abort();
    this.#runner.teardown();
  }

  async #runCheck(account: string): Promise<AccountCleanupCommandResult> {
    this.#checking = true;
    this.#checkAbort = new AbortController();
    const { signal } = this.#checkAbort;
    this.#copy = cleanupCopy("Checking your posts and replies for deleted ones that came back…");
    this.#ctx.refreshControlCenter?.();
    try {
      // X draws the account switcher and the first posts (or its empty profile) a moment after the
      // page loads. A page that shows neither in time is read anyway, and the check then says it
      // couldn't finish.
      await waitForAccountCleanupValue(
        () =>
          readActiveAccountHandle() &&
          document.querySelector('article[data-testid="tweet"], [data-testid="emptyState"]'),
        { timeoutMs: 15_000, intervalMs: 250, signal }
      );
      const result = await checkDeletedPostsAgain({ storage: this.#ctx.storage, account, signal });
      if (result.status !== "wrong_account") await this.#runner.retryDeletions(account, result.cameBack);
      this.#deletedCheck = result;
      this.#copy = describeCheck(result);
      void this.#ctx.auditLog.record("account.cleanup.recheck", {
        account,
        status: result.status,
        cameBack: result.cameBack.length
      });
      return result.status === "complete" ? { ok: true } : { ok: false, reason: result.status };
    } catch (error) {
      if (signal.aborted) return { ok: false, reason: "stopped" };
      this.#ctx.diagnostics.warn("Checking deleted posts failed", {
        error: error instanceof Error ? error.message : String(error)
      });
      this.#copy = cleanupCopy("The check couldn't read your whole profile, so it can't say nothing came back. Try again in a few minutes.");
      return { ok: false, reason: "unexpected_error" };
    } finally {
      this.#checking = false;
      this.#checkAbort = null;
      await this.#readRecord(account);
      this.#ctx.refreshControlCenter?.();
    }
  }

  /** Counts this account's recorded deletions for the panel. One read at a time. */
  #readRecord(account: string): Promise<void> {
    this.#recordRead ??= readConfirmedDeletions(this.#ctx.storage, account).then(
      (ids) => {
        const changed = this.#deletedOnRecord !== ids.length || !sameAccountCleanupHandle(this.#recordAccount, account);
        this.#recordAccount = account;
        this.#deletedOnRecord = ids.length;
        if (changed) this.#ctx.refreshControlCenter?.();
      },
      (error: unknown) => {
        // The count stays as it was. The next panel render asks again.
        this.#ctx.diagnostics.warn("Couldn't read the record of deleted posts", {
          error: error instanceof Error ? error.message : String(error)
        });
      }
    ).finally(() => {
      this.#recordRead = null;
    });
    return this.#recordRead;
  }

  #fail(reason: string): AccountCleanupCommandResult {
    this.#copy = commandFailureMessage(reason);
    this.#ctx.refreshControlCenter?.();
    return { ok: false, reason };
  }

  async #afterCommand(result: AccountCleanupCommandResult): Promise<void> {
    this.#run = await this.#runner.load();
    const account = readActiveAccountHandle();
    if (account) await this.#readRecord(account);
    if (!result.ok) this.#copy = commandFailureMessage(result.reason);
    else if (this.#run) this.#copy = describeRun(this.#run);
    this.#ctx.refreshControlCenter?.();
  }

  #handleEvent(event: AccountCleanupRunnerEvent): void {
    this.#run = event.run;
    this.#copy = event.copy;
    if (event.type === "blocked" || event.type === "error") {
      this.#ctx.diagnostics.warn("Account cleanup paused", {
        reason: event.run?.reason ?? "runner_error"
      });
    }
    if (event.type !== "action" && event.run) void this.#readRecord(event.run.account);
    if (event.type === "complete" && event.run) {
      const totals = Object.fromEntries(
        ACCOUNT_CLEANUP_CATEGORIES.map((category) => {
          const stats = event.run?.stats[category];
          return [category, event.run?.settings.mode === "preview"
            ? stats?.previewed ?? 0
            : stats?.completed ?? 0];
        })
      );
      void this.#ctx.auditLog.record(
        event.run.settings.mode === "preview"
          ? "account.cleanup.preview.complete"
          : "account.cleanup.complete",
        { account: event.run.account, totals }
      );
    }
    this.#ctx.refreshControlCenter?.();
  }
}

let controller: AccountCleanupController | undefined;

export const accountCleanupFeature: FeatureModule = {
  id: "account.cleanup",
  title: "Account Cleanup",
  category: "privacy",

  async init(ctx) {
    controller?.destroy();
    controller = new AccountCleanupController(ctx);
    await controller.init();
    ctx.diagnostics.info("Account Cleanup initialized");
  },

  destroy(ctx) {
    controller?.destroy();
    controller = undefined;
    ctx.diagnostics.info("Account Cleanup destroyed");
  },

  getStatus(): FeatureStatus {
    const status = controller?.status() ?? EMPTY_STATUS;
    return {
      ok: status.run?.status !== "blocked",
      message: status.message,
      details: {
        status: status.run?.status ?? "idle",
        mode: status.run?.settings.mode ?? null,
        accountMatched: status.run
          ? sameAccountCleanupHandle(status.activeHandle, status.run.account)
          : null
      }
    };
  }
};

export function getAccountCleanupStatus(): AccountCleanupStatus {
  return controller?.status() ?? EMPTY_STATUS;
}

export function startAccountCleanup(
  options: AccountCleanupStartOptions
): Promise<AccountCleanupCommandResult> {
  return controller?.cleanup(options) ?? Promise.resolve({ ok: false, reason: "not_ready" });
}

export function pauseAccountCleanup(): Promise<AccountCleanupCommandResult> {
  return controller?.pause() ?? Promise.resolve({ ok: false, reason: "not_ready" });
}

export function resumeAccountCleanup(): Promise<AccountCleanupCommandResult> {
  return controller?.resume() ?? Promise.resolve({ ok: false, reason: "not_ready" });
}

export function stopAccountCleanup(): Promise<AccountCleanupCommandResult> {
  return controller?.stop() ?? Promise.resolve({ ok: false, reason: "not_ready" });
}

export function checkDeletedPostsAgainNow(): Promise<AccountCleanupCommandResult> {
  return controller?.checkAgain() ?? Promise.resolve({ ok: false, reason: "not_ready" });
}

export function clearDeletedPostsRecord(): Promise<AccountCleanupCommandResult> {
  return controller?.clearDeletedRecord() ?? Promise.resolve({ ok: false, reason: "not_ready" });
}

function takePendingCheck(): string | null {
  try {
    const account = globalThis.sessionStorage?.getItem(DELETED_CHECK_PENDING_KEY) ?? null;
    globalThis.sessionStorage?.removeItem(DELETED_CHECK_PENDING_KEY);
    return account;
  } catch {
    // A page that blocks sessionStorage can't carry the check across the load; Check again still works there.
    return null;
  }
}

/** Every literal goes through `cleanupCopy` so the i18n extractor can find and require it. */
function describeCheck(check: DeletedPostsCheck): AccountCleanupCopy {
  if (check.status === "wrong_account") return cleanupCopy("The signed-in account changed, so the check stopped.");
  if (check.status === "nothing_recorded") return cleanupCopy("Nothing deleted on this account is on record yet.");
  if (check.status === "incomplete") {
    return cleanupCopy(
      "The check couldn't read your whole profile, so it can't say nothing came back. {count} came back among what it read.",
      { count: check.cameBack.length }
    );
  }
  if (check.cameBack.length > 0) {
    return cleanupCopy("{count} deleted posts came back. They're listed under Check again, and the next cleanup tries them again.", { count: check.cameBack.length });
  }
  return cleanupCopy("None of the {count} deleted posts on record came back.", { count: check.recorded });
}

function selectedCategories(options: AccountCleanupStartOptions): string[] {
  return ACCOUNT_CLEANUP_CATEGORIES.filter((category) => options.categories[category]);
}

function describeRun(run: AccountCleanupRun | null): AccountCleanupCopy {
  if (!run) return EMPTY_STATUS.copy;
  if (run.status === "complete") {
    if (run.settings.mode === "preview") {
      return cleanupCopy("Preview complete. No X account data was changed.");
    }
    if (run.unreachablePostCount !== null && run.unreachablePostCount > 0) {
      return cleanupCopy(
        "Timeline pass stopped with {count} posts still shown on your profile and unreachable from the timeline.",
        { count: run.unreachablePostCount }
      );
    }
    return cleanupCopy("Deletion complete.");
  }
  if (run.status === "paused") {
    return run.reason === "action_limit_reached"
      ? cleanupCopy("The action limit was reached. Resume to run another batch.")
      : cleanupCopy("Deletion paused.");
  }
  if (run.status === "blocked") return commandFailureMessage(run.reason);
  if (run.status === "stopped") return cleanupCopy("Deletion stopped.");
  return run.settings.mode === "preview"
    ? cleanupCopy("Preview is running.")
    : cleanupCopy("Deletion is running.");
}

/** Every literal goes through `cleanupCopy` so the i18n extractor can find and require it. */
function commandFailureMessage(reason: string | undefined | null): AccountCleanupCopy {
  switch (reason) {
    case "account_changed":
      return cleanupCopy("The signed-in account changed. No further actions were taken.");
    case "active_in_another_tab":
      return cleanupCopy("Another X tab is already running this deletion.");
    case "already_running":
      return cleanupCopy("This tab is already running a deletion.");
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
      return cleanupCopy("Sign in to X before running.");
    case "no_categories":
      return cleanupCopy("Select at least one account category.");
    case "invalid_text_pattern":
      return cleanupCopy("The text rule isn't a valid regular expression. Fix it, or clear it, then run again.");
    case "nothing_to_pause":
      return cleanupCopy("There is no running deletion to pause.");
    case "nothing_to_resume":
      return cleanupCopy("There is no paused deletion to resume.");
    case "nothing_to_stop":
      return cleanupCopy("There is no deletion to stop.");
    case "not_ready":
      return cleanupCopy("Delete X activity is still loading.");
    case "owned_by_another_tab":
      return cleanupCopy("Resume this deletion from the X tab that started it.");
    case "repeated_action_failures":
      return cleanupCopy("X didn't apply the action after five automatic page reloads. Resume to try again.");
    case "library_full":
      return cleanupCopy("Saved posts is full, so there's no room for a copy. Export and clear some saved posts, then resume.");
    case "unexpected_error":
      return cleanupCopy("An unexpected error stopped the deletion.");
    default:
      return cleanupCopy("The deletion command couldn't be completed.");
  }
}
