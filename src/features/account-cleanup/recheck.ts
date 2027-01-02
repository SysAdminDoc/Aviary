import { readStored, type StorageGateway } from "../../platform/storage.ts";
import { mutateStored } from "../../platform/storage-lock.ts";
import {
  accountCleanupSleep,
  classifyAccountCleanupBlock,
  getPrimaryAccountCleanupStatus,
  isAccountCleanupOffline
} from "./dom.ts";
import {
  CONFIRMED_DELETIONS_KEY,
  deletedPostsCheckPath,
  onDeletedPostsCheckPage,
  readActiveAccountHandle,
  sameAccountCleanupHandle,
  type DeletedPostsCheck,
  type DeletedPostsCheckStatus
} from "./state.ts";

export { deletedPostsCheckPath, onDeletedPostsCheckPage };

/**
 * The posts and replies a cleanup actually deleted, per X account. The run state's `deletedIds`
 * can't answer that: it carries over between runs and also holds posts that were already gone.
 * Only a delete a run made lands here (the post left X's page after the confirm; Aviary never sees
 * X's server answer), so "Check again" looks for exactly what Aviary removed. A delete X quietly
 * rejected shows up as a post that came back, which is what the person needs to know. It lives
 * under `CONFIRMED_DELETIONS_KEY` in state.ts, so the library backup can name it without loading
 * this page code.
 */
const PER_ACCOUNT_LIMIT = 10_000;
const ACCOUNT_LIMIT = 8;
/** Looks at the bottom that load nothing new before the profile counts as read to the end. */
const SETTLED_SCROLLS = 3;
/** Looks at the bottom with no posts, no empty profile, or X still loading, before giving up. */
const STALLED_SCROLLS = 20;
/** Enough three-quarter-screen steps for the 3,200 posts X lets a profile scroll back through. */
const MAX_STEPS = 6_000;
const STEP_PAUSE_MS = 350;
const END_REST_MS = 1_000;

interface ConfirmedDeletions {
  schemaVersion: 1;
  accounts: Record<string, { ids: string[]; updatedAt: string }>;
}

const emptyRecord = (): ConfirmedDeletions => ({ schemaVersion: 1, accounts: {} });

function readRecord(value: unknown): ConfirmedDeletions {
  const record = emptyRecord();
  const accounts = (value as { accounts?: unknown } | null)?.accounts;
  if (!accounts || typeof accounts !== "object") return record;
  for (const [account, entry] of Object.entries(accounts as Record<string, unknown>)) {
    const ids = (entry as { ids?: unknown } | null)?.ids;
    const updatedAt = (entry as { updatedAt?: unknown } | null)?.updatedAt;
    if (!/^[a-z0-9_]{1,15}$/.test(account) || !Array.isArray(ids)) continue;
    record.accounts[account] = {
      ids: ids.filter((id): id is string => typeof id === "string" && /^\d{1,20}$/.test(id)).slice(-PER_ACCOUNT_LIMIT),
      updatedAt: typeof updatedAt === "string" ? updatedAt : ""
    };
  }
  return record;
}

const accountKey = (account: string): string => account.replace(/^@/, "").toLocaleLowerCase();

/** Adds a run's deletions. The newest are kept when an account passes its limit. */
export async function recordConfirmedDeletions(
  storage: StorageGateway,
  account: string,
  ids: readonly string[],
  now: Date = new Date()
): Promise<void> {
  const key = accountKey(account);
  if (ids.length === 0 || !/^[a-z0-9_]{1,15}$/.test(key)) return;
  await mutateStored<unknown>(storage, CONFIRMED_DELETIONS_KEY, emptyRecord(), (stored) => {
    const record = readRecord(stored);
    const held = new Set(record.accounts[key]?.ids ?? []);
    for (const id of ids) {
      held.delete(id);
      held.add(id);
    }
    record.accounts[key] = { ids: [...held].slice(-PER_ACCOUNT_LIMIT), updatedAt: now.toISOString() };
    const byAge = Object.entries(record.accounts).sort(([, a], [, b]) => a.updatedAt.localeCompare(b.updatedAt));
    while (byAge.length > ACCOUNT_LIMIT) {
      const [oldest] = byAge.shift()!;
      delete record.accounts[oldest];
    }
    return record;
  });
}

export async function readConfirmedDeletions(storage: StorageGateway, account: string): Promise<string[]> {
  const record = readRecord(await readStored<unknown>(storage, CONFIRMED_DELETIONS_KEY, emptyRecord()));
  return [...(record.accounts[accountKey(account)]?.ids ?? [])];
}

export async function clearConfirmedDeletions(storage: StorageGateway, account: string): Promise<void> {
  await mutateStored<unknown>(storage, CONFIRMED_DELETIONS_KEY, emptyRecord(), (stored) => {
    const record = readRecord(stored);
    delete record.accounts[accountKey(account)];
    return record;
  });
}

/** The profile tab that lists both posts and replies, where a deleted one that came back shows. */
export interface DeletedPostsCheckOptions {
  storage: StorageGateway;
  account: string;
  documentObject?: Document;
  windowObject?: Window;
  locationObject?: Pick<Location, "pathname">;
  signal?: AbortSignal;
  activeHandle?: (documentObject: Document) => string | null;
  scroll?: (options: {
    documentObject: Document;
    windowObject: Window;
    signal?: AbortSignal;
    sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  }) => Promise<DeletedPostsCheckStep>;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  maxScrolls?: number;
  now?: () => Date;
}

export interface DeletedPostsCheckStep {
  /** The page moved or grew. */
  changed: boolean;
  /** The bottom of the page is on screen. */
  atEnd: boolean;
}

/**
 * Moves down three quarters of a screen. X keeps only the rows near the screen mounted, so a jump
 * straight to the bottom would skip the rows in between; this way every row passes through view.
 */
export async function stepDeletedPostsCheck(options: {
  documentObject: Document;
  windowObject: Window;
  signal?: AbortSignal;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
}): Promise<DeletedPostsCheckStep> {
  const { documentObject, windowObject } = options;
  const scroller = documentObject.scrollingElement ?? documentObject.documentElement;
  const top = (): number => scroller.scrollTop || windowObject.scrollY || 0;
  const height = (): number => scroller.scrollHeight || documentObject.body?.scrollHeight || 0;
  const viewport = windowObject.innerHeight || scroller.clientHeight || 800;
  const beforeTop = top();
  const beforeHeight = height();
  windowObject.scrollTo({ top: beforeTop + Math.max(200, Math.floor(viewport * 0.75)), left: 0, behavior: "auto" });
  await options.sleep(STEP_PAUSE_MS, options.signal);
  const afterTop = top();
  const afterHeight = height();
  return {
    changed: afterTop !== beforeTop || afterHeight !== beforeHeight,
    atEnd: afterTop + viewport >= afterHeight - 2
  };
}

/** X's spinner while it fetches more of the timeline, never one inside a post. */
function timelineLoading(documentObject: Document): boolean {
  return Array.from(documentObject.querySelectorAll('[role="progressbar"]')).some(
    (spinner) => !spinner.closest("article")
  );
}

/**
 * Reads the account's posts-and-replies tab from the top to the end and lists the recorded
 * deletions it finds there again. Only a scan that reached the end may say nothing came back: the
 * bottom of the page, X done loading, and either posts read or X's empty profile. One that X cut
 * short (a challenge, a block, no connection, leaving the page, the step limit, a profile that
 * never loaded) says it couldn't finish. It reads the page and never clicks anything.
 */
export async function checkDeletedPostsAgain(options: DeletedPostsCheckOptions): Promise<DeletedPostsCheck> {
  const documentObject = options.documentObject ?? document;
  const windowObject = options.windowObject ?? window;
  const locationObject = options.locationObject ?? location;
  const activeHandle = options.activeHandle ?? readActiveAccountHandle;
  const scroll = options.scroll ?? stepDeletedPostsCheck;
  const sleep = options.sleep ?? accountCleanupSleep;
  const now = options.now ?? (() => new Date());
  const recorded = new Set(await readConfirmedDeletions(options.storage, options.account));
  const cameBack = new Set<string>();
  const seen = new Set<string>();
  const result = (status: DeletedPostsCheckStatus): DeletedPostsCheck => ({
    account: options.account,
    status,
    recorded: recorded.size,
    seen: seen.size,
    cameBack: [...cameBack],
    checkedAt: now().toISOString()
  });
  if (recorded.size === 0) return result("nothing_recorded");

  // Checked before every read, so nothing read after a change of page or account counts.
  const stopped = (): DeletedPostsCheckStatus | null => {
    if (options.signal?.aborted) return "incomplete";
    // Another account's profile would say nothing about this one's deletions.
    if (!sameAccountCleanupHandle(activeHandle(documentObject), options.account)) return "wrong_account";
    if (!onDeletedPostsCheckPage(options.account, locationObject.pathname)) return "incomplete";
    if (classifyAccountCleanupBlock(documentObject, locationObject) || isAccountCleanupOffline(windowObject)) {
      return "incomplete";
    }
    return null;
  };
  const read = (): void => {
    for (const article of Array.from(documentObject.querySelectorAll('article[data-testid="tweet"]'))) {
      const status = getPrimaryAccountCleanupStatus(article);
      if (!status || !sameAccountCleanupHandle(status.author, options.account)) continue;
      seen.add(status.id);
      if (recorded.has(status.id)) cameBack.add(status.id);
    }
  };

  windowObject.scrollTo({ top: 0, left: 0, behavior: "auto" });
  await sleep(STEP_PAUSE_MS, options.signal);
  let settled = 0;
  for (let steps = 0; steps < (options.maxScrolls ?? MAX_STEPS); steps += 1) {
    const before = stopped();
    if (before) return result(before);
    read();
    const { changed, atEnd } = await scroll({
      documentObject,
      windowObject,
      sleep,
      ...(options.signal ? { signal: options.signal } : {})
    });
    const after = stopped();
    if (after) return result(after);
    read();
    if (changed || !atEnd) {
      settled = 0;
      continue;
    }
    settled += 1;
    const reachedEnd =
      !timelineLoading(documentObject) &&
      (seen.size > 0 || documentObject.querySelector('[data-testid="emptyState"]') !== null);
    if (settled >= SETTLED_SCROLLS && reachedEnd) return result("complete");
    if (settled >= STALLED_SCROLLS) return result("incomplete");
    await sleep(END_REST_MS, options.signal);
  }
  return result("incomplete");
}
