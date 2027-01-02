import { DELETE_RATE_LIMIT_OPERATIONS, type DeleteRateLimitPayload } from "../../page/page-agent.ts";

export const ACCOUNT_CLEANUP_KEY = "aviary.accountCleanup.v1";
export const ACCOUNT_CLEANUP_TAB_TOKEN_KEY = "aviary.accountCleanup.tabToken.v1";
/** The posts each account's cleanups deleted, which Check again looks for (see recheck.ts). */
export const CONFIRMED_DELETIONS_KEY = "aviary.accountCleanup.deleted.v1";

export const ACCOUNT_CLEANUP_CATEGORIES = [
  "bookmarks",
  "likes",
  "reposts",
  "replies",
  "posts"
] as const;

/** How many kept and skipped items one run remembers having counted. */
export const ACCOUNT_CLEANUP_COUNTED_LIMIT = 10_000;

export type AccountCleanupCategory = (typeof ACCOUNT_CLEANUP_CATEGORIES)[number];
export type AccountCleanupMode = "preview" | "cleanup";
export type AccountCleanupPacing = "careful" | "balanced" | "brisk";
export type AccountCleanupRunStatus = "running" | "paused" | "blocked" | "complete" | "stopped";
export type AccountCleanupArchiveOutcome =
  | "deleted"
  | "already_gone"
  | "kept"
  | "failed"
  | "skipped";

export interface AccountCleanupCategoryDefinition {
  readonly label: string;
  readonly description: string;
  readonly route: (handle: string) => string;
  readonly acceptedRoutes: (handle: string) => readonly string[];
  /** Client-side routes X may redirect to after navigating to this category's route. */
  readonly redirectRoutes?: (handle: string) => readonly string[];
}

export const ACCOUNT_CLEANUP_CATEGORY_DEFINITIONS: Record<
  AccountCleanupCategory,
  AccountCleanupCategoryDefinition
> = {
  bookmarks: {
    label: "Bookmarks",
    description: "Removes saved posts from X History.",
    route: () => "/i/history",
    acceptedRoutes: () => ["/i/history", "/i/bookmarks"]
  },
  likes: {
    label: "Likes",
    description: "Removes likes from X History.",
    route: () => "/i/history/likes",
    acceptedRoutes: (handle) => ["/i/history/likes", `/${handle}/likes`, "/likes"]
  },
  reposts: {
    label: "Reposts",
    description: "Undoes reposts from your Reposts tab.",
    route: (handle) => `/${handle}/reposts`,
    acceptedRoutes: (handle) => [`/${handle}/reposts`]
  },
  replies: {
    label: "Replies",
    description: "Deletes replies you wrote and leaves the posts they answer.",
    route: (handle) => `/${handle}/with_replies`,
    acceptedRoutes: (handle) => [`/${handle}/with_replies`],
    redirectRoutes: (handle) => [`/${handle}`]
  },
  posts: {
    label: "Posts",
    description: "Deletes posts and quote posts you wrote.",
    route: (handle) => `/${handle}`,
    acceptedRoutes: (handle) => [`/${handle}`],
    redirectRoutes: (handle) => [`/${handle}/with_replies`]
  }
};

export interface AccountCleanupPacingDefinition {
  readonly label: string;
  readonly minDelayMs: number;
  readonly maxDelayMs: number;
  readonly batchSize: number;
  readonly batchPauseMs: number;
}

export const ACCOUNT_CLEANUP_PACING: Record<
  AccountCleanupPacing,
  AccountCleanupPacingDefinition
> = {
  careful: {
    label: "Careful",
    minDelayMs: 2_000,
    maxDelayMs: 3_500,
    batchSize: 40,
    batchPauseMs: 20_000
  },
  balanced: {
    label: "Balanced",
    minDelayMs: 1_000,
    maxDelayMs: 1_800,
    batchSize: 60,
    batchPauseMs: 12_000
  },
  brisk: {
    label: "Brisk",
    minDelayMs: 400,
    maxDelayMs: 900,
    batchSize: 80,
    batchPauseMs: 6_000
  }
};

export const ACCOUNT_CLEANUP_TIMING = {
  actionTimeoutMs: 8_000,
  menuTimeoutMs: 2_500,
  scrollPauseMs: 1_600,
  idleScrollLimit: 14,
  maxScrollsWithoutAction: 60,
  /** Consecutive stale outcomes for one item before it counts as a failed action. */
  staleRetryLimit: 3,
  /** How long the signed-in handle may stay unreadable mid-pass before the run blocks. */
  missingHandleLimitMs: 12_000,
  missingHandlePollMs: 500,
  requiredEmptyVerificationPasses: 1,
  likeRateWindowActionLimit: 500,
  likeRateWindowMs: 15 * 60_000,
  rateWindowGraceMs: 5_000,
  /** Pause before 429 when a delete mutation's `x-rate-limit-remaining` drops to this or below. */
  deleteRateLimitThreshold: 2,
  /** Upper bound on a header-driven rate-limit wait (20 minutes) to guard against skewed clocks. */
  deleteRateLimitMaxWaitMs: 20 * 60_000,
  recoveryFailureThreshold: 2,
  maxPageRecoveryAttempts: 5,
  recoveryPauseBaseMs: 30_000,
  recoveryPauseMaxMs: 300_000,
  failureBackoffBaseMs: 4_000,
  failureBackoffMaxMs: 90_000,
  /** Reloads after X's edge serves Cloudflare's 1015 page, counted apart from page recovery. */
  maxEdgeRetryAttempts: 5,
  edgeBackoffBaseMs: 30_000,
  edgeBackoffMaxMs: 300_000,
  /** How often a run waiting for the network rechecks when no `online` event arrives. */
  offlinePollMs: 5_000,
  leaseMs: 30_000,
  leaseRenewMs: 10_000
} as const;

/**
 * Computes how long to wait from passively observed `x-rate-limit-remaining` / `x-rate-limit-reset`
 * headers on a delete mutation, or returns `null` if no pause is needed or the values are invalid.
 *
 * Rejects peripheral operations, missing/non-finite headers, past timestamps, and millisecond-skewed
 * reset values (`>= 1e11`), and clamps any future wait to 20 minutes.
 */
export function computeDeleteRateLimitWaitMs(
  payload: Pick<DeleteRateLimitPayload, "operation" | "remaining" | "reset">,
  nowMs: number
): number | null {
  if (!DELETE_RATE_LIMIT_OPERATIONS.has(payload.operation)) return null;
  const { remaining, reset } = payload;
  if (
    typeof remaining !== "number" ||
    !Number.isFinite(remaining) ||
    remaining < 0 ||
    remaining > ACCOUNT_CLEANUP_TIMING.deleteRateLimitThreshold
  ) {
    return null;
  }
  // X sends `x-rate-limit-reset` in Unix seconds (~1.7e9). Values >= 1e11 are ms-skewed or invalid.
  if (typeof reset !== "number" || !Number.isFinite(reset) || reset <= 0 || reset >= 1e11) {
    return null;
  }
  const resetMs = reset * 1_000;
  const rawWaitMs = resetMs - nowMs;
  if (!Number.isFinite(rawWaitMs) || rawWaitMs <= 0) return null;
  return Math.min(
    rawWaitMs + ACCOUNT_CLEANUP_TIMING.rateWindowGraceMs,
    ACCOUNT_CLEANUP_TIMING.deleteRateLimitMaxWaitMs
  );
}

export interface AccountCleanupKeepRules {
  /** Only act on items older than this many days. 0 disables the date cutoff. */
  minAgeDays: number;
  /** Keep posts, replies, and reposts with at least this many likes. 0 disables. */
  minLikes: number;
  /** Keep posts, replies, and reposts with at least this many reposts. 0 disables. */
  minReposts: number;
  /** Keep the account's pinned post. */
  keepPinned: boolean;
  /**
   * Words or phrases separated by commas or new lines, or one `/regular expression/flags`.
   * Empty turns the text rule off.
   */
  textPattern: string;
  /** "only": act only on items whose text matches. "keep": keep items whose text matches. */
  textMatch: AccountCleanupTextMatch;
  /** Status ids that are never deleted, whatever the other rules say. */
  keepIds: string[];
}

export type AccountCleanupTextMatch = "only" | "keep";

/** Longest text pattern kept. A word list this long is already far past what anyone types. */
export const ACCOUNT_CLEANUP_TEXT_PATTERN_LIMIT = 2_000;
/** Most posts the keep list holds. */
export const ACCOUNT_CLEANUP_KEEP_IDS_LIMIT = 1_000;

export function defaultAccountCleanupKeepRules(): AccountCleanupKeepRules {
  return {
    minAgeDays: 0,
    minLikes: 0,
    minReposts: 0,
    keepPinned: false,
    textPattern: "",
    textMatch: "only",
    keepIds: []
  };
}

export type AccountCleanupTextPattern =
  | { ok: true; test: (text: string) => boolean }
  | { ok: false; error: string };

/**
 * Compiles a text rule, or returns null when it is empty. A pattern written between slashes is a
 * regular expression (flags i, m, s and u; g and y are refused because they make `test` stateful).
 * Anything else is a list of words or phrases, separated by commas or new lines, matched
 * anywhere in the text without regard to case, so it works the same in languages without spaces.
 */
export function compileAccountCleanupTextPattern(pattern: string): AccountCleanupTextPattern | null {
  const source = pattern.trim();
  if (!source) return null;
  const regex = /^\/(.+)\/([a-z]*)$/s.exec(source);
  if (regex) {
    const body = regex[1] ?? "";
    const flags = regex[2] ?? "";
    if (/[^imsu]/.test(flags) || new Set(flags).size !== flags.length) {
      return { ok: false, error: `Unsupported flags "${flags}"` };
    }
    try {
      const expression = new RegExp(body, flags);
      return { ok: true, test: (text) => expression.test(text) };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
  const terms = source
    .split(/[,\n]/)
    .map((term) => foldCleanupText(term.trim()))
    .filter((term) => term.length > 0);
  if (terms.length === 0) return null;
  return {
    ok: true,
    test: (text) => {
      const folded = foldCleanupText(text);
      return terms.some((term) => folded.includes(term));
    }
  };
}

function foldCleanupText(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ");
}

/**
 * Reads a keep list typed one post per line: a status link or a bare id. Returns the ids, or the
 * 1-based number of the first line that is neither, since a mistyped line would otherwise leave
 * the post it meant to protect open to deletion.
 */
export function parseAccountCleanupKeepList(text: string): { ids: string[] } | { badLine: number } {
  const ids: string[] = [];
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = (lines[index] ?? "").trim();
    if (!line) continue;
    const id = /\/status(?:es)?\/(\d{1,25})(?:\D|$)/.exec(line)?.[1] ?? (/^\d{1,25}$/.test(line) ? line : null);
    if (!id) return { badLine: index + 1 };
    ids.push(id);
  }
  return { ids: [...new Set(ids)] };
}

export interface AccountCleanupSettings {
  mode: AccountCleanupMode;
  categories: Record<AccountCleanupCategory, boolean>;
  pacing: AccountCleanupPacing;
  maxActions: number;
  /** Save a local library copy tagged "Deleted by cleanup" before deleting posts or replies. */
  archiveBeforeDelete: boolean;
  keepRules: AccountCleanupKeepRules;
}

export interface AccountCleanupCategoryStats {
  completed: number;
  previewed: number;
  failed: number;
  skipped: number;
  kept: number;
}

export interface AccountCleanupRun {
  schema: 1;
  id: string;
  ownerId: string;
  account: string;
  status: AccountCleanupRunStatus;
  phase: string;
  reason: string | null;
  plan: AccountCleanupCategory[];
  stepIndex: number;
  settings: AccountCleanupSettings;
  stats: Record<AccountCleanupCategory, AccountCleanupCategoryStats>;
  processed: Record<AccountCleanupCategory, string[]>;
  failures: Record<string, number>;
  pageRecoveryAttempts: number;
  categoryVerificationPasses: number;
  /** Reloads spent waiting out X's edge rate limit since X last loaded. */
  edgeRetryAttempts: number;
  likeRateWindowStartedAt: number | null;
  likeRateWindowActions: number;
  actionsThisSession: number;
  startedAt: number;
  updatedAt: number;
  finishedAt: number | null;
  leaseUntil: number;
  /** Profile post count observed before cleaning posts/replies, when readable. */
  profilePostCountBefore: number | null;
  /** Profile post count observed after the timeline pass finishes, when readable. */
  profilePostCountAfter: number | null;
  /** Remaining posts on the profile that the timeline pass could not reach. */
  unreachablePostCount: number | null;
  /** Category we just navigated to, so client-side X redirects do not loop reloads. */
  navigatedCategory?: AccountCleanupCategory | null;
  /** Remaining status IDs queued from an imported X archive for one-by-one status-page deletion. */
  archiveIds: string[];
  /** Cursor into `archiveIds`. */
  archiveIndex: number;
  /** Status ID currently being navigated to, so an X redirect never loops reloads. */
  archiveNavigatedId: string | null;
  /** The account's pinned posts, once a profile visit has shown them. Null until then. */
  pinnedIds?: string[] | null;
  /** The archive pass opened the profile to read the pinned post, so a redirect never loops. */
  pinnedLookupNavigated?: boolean;
  /** Consecutive failures in the archive pass, persisted across per-status reloads so the circuit breaker trips. */
  archiveConsecutiveFailures?: number;
  /** Per-id outcome recorded during an archive-driven status-page pass (bounded to 5,000 entries). */
  archiveOutcomes: Record<string, AccountCleanupArchiveOutcome>;
  /** Total archive-pass deletions, kept accurate even when archiveOutcomes evicts entries past 5,000. */
  archiveDeletedCount?: number;
  /** Status IDs deleted across timeline and archive passes (preserved across verification reloads). */
  deletedIds: string[];
  /** `category:outcome:id` for every kept or skipped item already in `stats`. */
  countedIds: string[];
}

export interface AccountCleanupStatus {
  activeHandle: string | null;
  run: AccountCleanupRun | null;
  runningInThisTab: boolean;
  /** English rendering of `copy`, for diagnostics and anything that cannot translate. */
  message: string;
  copy: AccountCleanupCopy;
  /** How many posts and replies cleanups deleted on the signed-in account, as recorded here. */
  deletedOnRecord: number;
  /** The last "Check again" this tab ran for the signed-in account. */
  deletedCheck: DeletedPostsCheck | null;
}

export type DeletedPostsCheckStatus = "complete" | "incomplete" | "wrong_account" | "nothing_recorded";

export interface DeletedPostsCheck {
  account: string;
  status: DeletedPostsCheckStatus;
  /** Recorded deletions at the time of the check. */
  recorded: number;
  /** Posts by this account the profile showed during the scan. */
  seen: number;
  /** Recorded deletions that showed up on the profile again, in the order they were seen. */
  cameBack: string[];
  checkedAt: string;
}

/**
 * A status sentence in its English catalog form plus the values it fills in. The panel translates
 * `text` and labels any `category` value in the reader's language. tools/i18n-extract.mjs harvests
 * the string literal at every cleanupCopy call site, which is why the first argument is always a
 * plain string.
 */
declare const CLEANUP_COPY: unique symbol;

export interface AccountCleanupCopy {
  readonly text: string;
  readonly values?: Readonly<Record<string, string | number>>;
  /**
   * Only `cleanupCopy` can make one. A hand-built `{ text }` would pass every runtime check and
   * reach the panel without the extractor ever seeing its sentence.
   */
  readonly [CLEANUP_COPY]: true;
}

export function cleanupCopy(text: string, values?: Record<string, string | number>): AccountCleanupCopy {
  return (values ? { text, values } : { text }) as AccountCleanupCopy;
}

/**
 * Fills a copy's placeholders. `category` and `categoryLower` carry a category id, rendered as that
 * category's label so a translated sentence never embeds an English one.
 */
export function formatAccountCleanupCopy(
  copy: AccountCleanupCopy,
  translate: (text: string) => string = (text) => text
): string {
  const values = localizeAccountCleanupValues(copy, translate);
  return translate(copy.text).replace(/\{(\w+)\}/g, (placeholder, key: string) =>
    values[key] === undefined ? placeholder : String(values[key])
  );
}

/** The copy's values with category ids replaced by their labels in the reader's language. */
export function localizeAccountCleanupValues(
  copy: AccountCleanupCopy,
  translate: (text: string) => string = (text) => text
): Record<string, string | number> {
  const values: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(copy.values ?? {})) {
    if ((key === "category" || key === "categoryLower") && isAccountCleanupCategory(value)) {
      // Both forms are always supplied: a translation may capitalize where English does not,
      // German nouns for one, so it can name either placeholder.
      const label = translate(ACCOUNT_CLEANUP_CATEGORY_DEFINITIONS[value].label);
      values.category ??= label;
      values.categoryLower ??= label.toLocaleLowerCase();
    } else {
      values[key] = value;
    }
  }
  return values;
}

export interface AccountCleanupStartOptions {
  categories: Record<AccountCleanupCategory, boolean>;
  pacing: AccountCleanupPacing;
  maxActions: number;
  archiveBeforeDelete?: boolean;
  keepRules?: Partial<AccountCleanupKeepRules>;
  /** Optional status IDs from an imported X archive to delete via `/<handle>/status/<id>`. */
  archiveIds?: readonly string[];
}

export interface AccountCleanupCommandResult {
  ok: boolean;
  reason?: string;
}

const RESERVED_PATHS = new Set([
  "compose",
  "explore",
  "home",
  "i",
  "messages",
  "notifications",
  "search",
  "settings"
]);

const HANDLE_PATTERN = /^[A-Za-z0-9_]{1,30}$/;

export function normalizeAccountCleanupHandle(value: unknown): string | null {
  const candidate = String(value ?? "").trim().replace(/^@/, "");
  if (!HANDLE_PATTERN.test(candidate)) return null;
  if (RESERVED_PATHS.has(candidate.toLocaleLowerCase())) return null;
  return candidate;
}

export function accountCleanupHandleFromHref(href: string | null | undefined): string | null {
  if (!href) return null;
  try {
    const parsed = new URL(href, "https://x.com");
    return normalizeAccountCleanupHandle(parsed.pathname.split("/").filter(Boolean)[0]);
  } catch {
    return null;
  }
}

export function readActiveAccountHandle(documentObject: Document = document): string | null {
  const profileLink = documentObject.querySelector<HTMLAnchorElement>(
    'a[data-testid="AppTabBar_Profile_Link"]'
  );
  const fromProfileLink = accountCleanupHandleFromHref(profileLink?.getAttribute("href"));
  if (fromProfileLink) return fromProfileLink;

  const accountSwitcher = documentObject.querySelector<HTMLElement>(
    '[data-testid="SideNav_AccountSwitcher_Button"]'
  );
  const handleText = accountSwitcher?.textContent?.match(/@([A-Za-z0-9_]{1,30})/);
  return normalizeAccountCleanupHandle(handleText?.[1]);
}

export function sameAccountCleanupHandle(left: string | null, right: string | null): boolean {
  return Boolean(left && right && left.toLocaleLowerCase() === right.toLocaleLowerCase());
}

export function accountCleanupRouteFor(category: AccountCleanupCategory, handle: string): string {
  return ACCOUNT_CLEANUP_CATEGORY_DEFINITIONS[category].route(handle);
}

export function accountCleanupRouteMatches(
  category: AccountCleanupCategory,
  handle: string,
  pathname: string,
  options: { allowRedirect?: boolean } = {}
): boolean {
  const normalized = normalizePath(pathname).toLocaleLowerCase();
  const definition = ACCOUNT_CLEANUP_CATEGORY_DEFINITIONS[category];
  if (definition.acceptedRoutes(handle).some((route) => normalizePath(route).toLocaleLowerCase() === normalized)) {
    return true;
  }
  if (options.allowRedirect && definition.redirectRoutes) {
    return definition.redirectRoutes(handle).some((route) => normalizePath(route).toLocaleLowerCase() === normalized);
  }
  return false;
}

export function accountCleanupStatusRouteFor(handle: string, statusId: string): string {
  return `/${handle}/status/${statusId}`;
}

export function accountCleanupStatusRouteMatches(
  handle: string,
  statusId: string,
  pathname: string
): boolean {
  const normalized = normalizePath(pathname).toLocaleLowerCase();
  return normalized === `/${handle.toLocaleLowerCase()}/status/${statusId}`;
}

/** Nothing is selected until the reader chooses: Run starts deleting with no confirmation step. */
export function defaultAccountCleanupCategories(): Record<AccountCleanupCategory, boolean> {
  return Object.fromEntries(
    ACCOUNT_CLEANUP_CATEGORIES.map((category) => [category, false])
  ) as Record<AccountCleanupCategory, boolean>;
}

export function normalizeAccountCleanupKeepRules(value: unknown): AccountCleanupKeepRules {
  const source = value && typeof value === "object"
    ? value as Partial<AccountCleanupKeepRules>
    : {};
  return {
    minAgeDays: clampInteger(source.minAgeDays, 0, 36_500, 0),
    minLikes: clampInteger(source.minLikes, 0, 100_000_000, 0),
    minReposts: clampInteger(source.minReposts, 0, 100_000_000, 0),
    keepPinned: source.keepPinned === true,
    textPattern: typeof source.textPattern === "string"
      ? source.textPattern.slice(0, ACCOUNT_CLEANUP_TEXT_PATTERN_LIMIT)
      : "",
    textMatch: source.textMatch === "keep" ? "keep" : "only",
    keepIds: Array.isArray(source.keepIds)
      ? [...new Set(source.keepIds.filter((id): id is string => typeof id === "string" && /^\d{1,25}$/.test(id)))]
        .slice(0, ACCOUNT_CLEANUP_KEEP_IDS_LIMIT)
      : []
  };
}

export function normalizeAccountCleanupSettings(value: unknown): AccountCleanupSettings {
  const source = value && typeof value === "object"
    ? value as Partial<AccountCleanupSettings>
    : {};
  const categories = Object.fromEntries(
    ACCOUNT_CLEANUP_CATEGORIES.map((category) => [
      category,
      source.categories?.[category] === true
    ])
  ) as Record<AccountCleanupCategory, boolean>;
  const pacing = source.pacing && source.pacing in ACCOUNT_CLEANUP_PACING
    ? source.pacing
    : "balanced";
  return {
    mode: source.mode === "cleanup" ? "cleanup" : "preview",
    categories,
    pacing,
    maxActions: clampInteger(source.maxActions, 0, 100_000, 0),
    archiveBeforeDelete: source.archiveBeforeDelete !== false,
    keepRules: normalizeAccountCleanupKeepRules(source.keepRules)
  };
}

export function createAccountCleanupStats(): Record<
  AccountCleanupCategory,
  AccountCleanupCategoryStats
> {
  return Object.fromEntries(
    ACCOUNT_CLEANUP_CATEGORIES.map((category) => [category, {
      completed: 0,
      previewed: 0,
      failed: 0,
      skipped: 0,
      kept: 0
    }])
  ) as Record<AccountCleanupCategory, AccountCleanupCategoryStats>;
}

export function normalizeAccountCleanupRun(value: unknown): AccountCleanupRun | null {
  if (!value || typeof value !== "object") return null;
  const source = value as Partial<AccountCleanupRun>;
  if (source.schema !== 1) return null;
  const account = normalizeAccountCleanupHandle(source.account);
  if (!account || typeof source.id !== "string" || typeof source.ownerId !== "string") return null;

  const settings = normalizeAccountCleanupSettings(source.settings);
  const plan = Array.isArray(source.plan)
    ? source.plan.filter(isAccountCleanupCategory)
    : [];
  const stats = createAccountCleanupStats();
  for (const category of ACCOUNT_CLEANUP_CATEGORIES) {
    const incoming = source.stats?.[category];
    stats[category] = {
      completed: clampInteger(incoming?.completed, 0, 10_000_000, 0),
      previewed: clampInteger(incoming?.previewed, 0, 10_000_000, 0),
      failed: clampInteger(incoming?.failed, 0, 10_000_000, 0),
      skipped: clampInteger(incoming?.skipped, 0, 10_000_000, 0),
      kept: clampInteger(incoming?.kept, 0, 10_000_000, 0)
    };
  }
  const processed = Object.fromEntries(
    ACCOUNT_CLEANUP_CATEGORIES.map((category) => {
      const ids = Array.isArray(source.processed?.[category])
        ? source.processed[category]
            .filter((id) => /^\d+$/.test(String(id)))
            .map(String)
            .slice(-5_000)
        : [];
      return [category, [...new Set(ids)]];
    })
  ) as Record<AccountCleanupCategory, string[]>;
  const failures = Object.fromEntries(
    Object.entries(source.failures ?? {})
      .filter(([key]) => /^(bookmarks|likes|reposts|replies|posts):\d+$/.test(key))
      .slice(-2_000)
      .map(([key, attempts]) => [key, clampInteger(attempts, 0, 20, 0)] as const)
      .filter(([, attempts]) => attempts > 0)
  );
  const status = isAccountCleanupStatus(source.status) ? source.status : "paused";
  const archiveIds = normalizeArchiveIds(source.archiveIds);
  const rawArchiveDeletedCount = countRawArchiveDeletions(source.archiveOutcomes);
  const archiveOutcomes = normalizeArchiveOutcomes(source.archiveOutcomes);
  const deletedIds = normalizeArchiveIds(source.deletedIds).slice(-10_000);
  const countedIds = Array.isArray(source.countedIds)
    ? source.countedIds
        .filter((key): key is string => typeof key === "string" && /^[a-z]+:(?:kept|skipped):\d+$/.test(key))
        .slice(-ACCOUNT_CLEANUP_COUNTED_LIMIT)
    : [];
  const profilePostCountBefore = optionalCount(source.profilePostCountBefore);
  const profilePostCountAfter = optionalCount(source.profilePostCountAfter);
  const unreachablePostCount = optionalCount(source.unreachablePostCount);
  return {
    schema: 1,
    id: source.id,
    ownerId: source.ownerId,
    account,
    status,
    phase: typeof source.phase === "string" ? source.phase : "idle",
    reason: typeof source.reason === "string" ? source.reason : null,
    plan,
    stepIndex: clampInteger(source.stepIndex, 0, plan.length, 0),
    settings,
    stats,
    processed,
    failures,
    pageRecoveryAttempts: clampInteger(
      source.pageRecoveryAttempts,
      0,
      ACCOUNT_CLEANUP_TIMING.maxPageRecoveryAttempts,
      0
    ),
    categoryVerificationPasses: clampInteger(
      source.categoryVerificationPasses,
      0,
      ACCOUNT_CLEANUP_TIMING.requiredEmptyVerificationPasses,
      0
    ),
    edgeRetryAttempts: clampInteger(
      source.edgeRetryAttempts,
      0,
      ACCOUNT_CLEANUP_TIMING.maxEdgeRetryAttempts,
      0
    ),
    likeRateWindowStartedAt: source.likeRateWindowStartedAt === null
      ? null
      : finiteNumber(source.likeRateWindowStartedAt, null),
    likeRateWindowActions: clampInteger(
      source.likeRateWindowActions,
      0,
      ACCOUNT_CLEANUP_TIMING.likeRateWindowActionLimit,
      0
    ),
    actionsThisSession: clampInteger(source.actionsThisSession, 0, 10_000_000, 0),
    startedAt: finiteNumber(source.startedAt, Date.now()),
    updatedAt: finiteNumber(source.updatedAt, Date.now()),
    finishedAt: source.finishedAt === null ? null : finiteNumber(source.finishedAt, null),
    leaseUntil: finiteNumber(source.leaseUntil, 0),
    profilePostCountBefore,
    profilePostCountAfter,
    unreachablePostCount,
    navigatedCategory: isAccountCleanupCategory(source.navigatedCategory) ? source.navigatedCategory : null,
    archiveIds,
    archiveIndex: clampInteger(source.archiveIndex, 0, archiveIds.length, 0),
    archiveNavigatedId: typeof source.archiveNavigatedId === "string" && /^\d{1,25}$/.test(source.archiveNavigatedId)
      ? source.archiveNavigatedId
      : null,
    pinnedIds: Array.isArray(source.pinnedIds) ? normalizeArchiveIds(source.pinnedIds).slice(0, 10) : null,
    pinnedLookupNavigated: source.pinnedLookupNavigated === true,
    archiveConsecutiveFailures: clampInteger(
      source.archiveConsecutiveFailures,
      0,
      ACCOUNT_CLEANUP_TIMING.maxPageRecoveryAttempts,
      0
    ),
    archiveOutcomes,
    archiveDeletedCount: typeof source.archiveDeletedCount === "number" && Number.isFinite(source.archiveDeletedCount)
      ? clampInteger(source.archiveDeletedCount, 0, 10_000_000, rawArchiveDeletedCount)
      : rawArchiveDeletedCount,
    deletedIds,
    countedIds
  };
}

export function createAccountCleanupRun(input: {
  account: string;
  ownerId: string;
  mode: AccountCleanupMode;
  options: AccountCleanupStartOptions;
  now?: number;
}): AccountCleanupRun {
  const now = input.now ?? Date.now();
  const settings = normalizeAccountCleanupSettings({
    ...input.options,
    mode: input.mode
  });
  const plan = ACCOUNT_CLEANUP_CATEGORIES.filter((category) => settings.categories[category]);
  const archiveIds = normalizeArchiveIds(input.options.archiveIds);
  return {
    schema: 1,
    id: createAccountCleanupToken(),
    ownerId: input.ownerId,
    account: normalizeAccountCleanupHandle(input.account) ?? input.account,
    status: "running",
    phase: "starting",
    reason: null,
    plan,
    stepIndex: 0,
    settings,
    stats: createAccountCleanupStats(),
    processed: Object.fromEntries(
      ACCOUNT_CLEANUP_CATEGORIES.map((category) => [category, [] as string[]])
    ) as Record<AccountCleanupCategory, string[]>,
    failures: {},
    pageRecoveryAttempts: 0,
    categoryVerificationPasses: 0,
    edgeRetryAttempts: 0,
    likeRateWindowStartedAt: null,
    likeRateWindowActions: 0,
    actionsThisSession: 0,
    startedAt: now,
    updatedAt: now,
    finishedAt: null,
    leaseUntil: now + ACCOUNT_CLEANUP_TIMING.leaseMs,
    profilePostCountBefore: null,
    profilePostCountAfter: null,
    unreachablePostCount: null,
    navigatedCategory: null,
    archiveIds,
    archiveIndex: 0,
    archiveNavigatedId: null,
    pinnedIds: null,
    pinnedLookupNavigated: false,
    archiveConsecutiveFailures: 0,
    archiveOutcomes: {},
    archiveDeletedCount: 0,
    deletedIds: [],
    countedIds: []
  };
}

export function accountCleanupNeedsResume(value: unknown): boolean {
  const run = normalizeAccountCleanupRun(value);
  if (!run || run.status !== "running") return false;
  return readAccountCleanupTabToken() === run.ownerId;
}

/** Which account a tab that Check again sent to its posts and replies should check, in sessionStorage. */
export const DELETED_CHECK_PENDING_KEY = "aviary.accountCleanup.checkAgain";

export function deletedPostsCheckPath(account: string): string {
  return `/${account.replace(/^@/, "")}/with_replies`;
}

export function onDeletedPostsCheckPage(account: string, pathname: string): boolean {
  return pathname.replace(/\/+$/, "").toLocaleLowerCase() === deletedPostsCheckPath(account).toLocaleLowerCase();
}

/**
 * Whether this tab was sent here to run Check again, without taking the request. The extension
 * reads it at startup so the cleanup code loads on that page even when nothing else needs it.
 */
export function deletedPostsCheckPending(pathname: string, storage?: Storage): boolean {
  try {
    const account = (storage ?? globalThis.sessionStorage)?.getItem(DELETED_CHECK_PENDING_KEY);
    return !!account && onDeletedPostsCheckPage(account, pathname);
  } catch {
    // A page that blocks sessionStorage never had a request saved either.
    return false;
  }
}

export function readAccountCleanupTabToken(
  storage?: Storage
): string | null {
  try {
    return (storage ?? globalThis.sessionStorage)?.getItem(ACCOUNT_CLEANUP_TAB_TOKEN_KEY) ?? null;
  } catch {
    return null;
  }
}

export function writeAccountCleanupTabToken(
  token: string | null,
  storage?: Storage
): void {
  try {
    const target = storage ?? globalThis.sessionStorage;
    if (token) target?.setItem(ACCOUNT_CLEANUP_TAB_TOKEN_KEY, token);
    else target?.removeItem(ACCOUNT_CLEANUP_TAB_TOKEN_KEY);
  } catch {
    // Session storage can be disabled. The current page can still finish its pass.
  }
}

export function createAccountCleanupToken(): string {
  return globalThis.crypto?.randomUUID?.()
    ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function clearAccountCleanupTransientState(run: AccountCleanupRun): void {
  for (const category of ACCOUNT_CLEANUP_CATEGORIES) run.processed[category] = [];
  run.failures = {};
  run.pageRecoveryAttempts = 0;
  run.categoryVerificationPasses = 0;
  run.edgeRetryAttempts = 0;
  run.likeRateWindowStartedAt = null;
  run.likeRateWindowActions = 0;
  run.navigatedCategory = null;
  run.archiveNavigatedId = null;
  run.leaseUntil = 0;
}

function normalizePath(pathname: string): string {
  const withoutTrailingSlash = String(pathname || "/").replace(/\/+$/, "");
  return withoutTrailingSlash || "/";
}

function isAccountCleanupCategory(value: unknown): value is AccountCleanupCategory {
  return typeof value === "string" && ACCOUNT_CLEANUP_CATEGORIES.includes(
    value as AccountCleanupCategory
  );
}

function isAccountCleanupStatus(value: unknown): value is AccountCleanupRunStatus {
  return value === "running" || value === "paused" || value === "blocked" ||
    value === "complete" || value === "stopped";
}

function clampInteger(
  value: unknown,
  minimum: number,
  maximum: number,
  fallback: number
): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(maximum, Math.max(minimum, Math.trunc(numeric)));
}

function finiteNumber(value: unknown, fallback: number): number;
function finiteNumber(value: unknown, fallback: null): number | null;
function finiteNumber(value: unknown, fallback: number | null): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function optionalCount(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return Math.min(100_000_000, Math.trunc(value));
}

function normalizeArchiveIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of value) {
    const id = String(entry ?? "").trim();
    if (!/^\d{1,25}$/.test(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= 25_000) break;
  }
  return out;
}

const ARCHIVE_OUTCOMES_LIMIT = 5_000;

const ARCHIVE_OUTCOMES = new Set<AccountCleanupArchiveOutcome>([
  "deleted",
  "already_gone",
  "kept",
  "failed",
  "skipped"
]);

export function recordAccountCleanupArchiveOutcome(
  run: AccountCleanupRun,
  statusId: string,
  outcome: AccountCleanupArchiveOutcome
): void {
  const existingDeletedCount =
    typeof run.archiveDeletedCount === "number" && Number.isFinite(run.archiveDeletedCount)
      ? run.archiveDeletedCount
      : countRawArchiveDeletions(run.archiveOutcomes);
  const previous = run.archiveOutcomes[statusId];
  run.archiveOutcomes[statusId] = outcome;
  let nextDeletedCount = existingDeletedCount;
  if (outcome === "deleted" && previous !== "deleted") {
    nextDeletedCount += 1;
  } else if (outcome !== "deleted" && previous === "deleted") {
    nextDeletedCount = Math.max(0, nextDeletedCount - 1);
  }
  run.archiveDeletedCount = nextDeletedCount;

  const keys = Object.keys(run.archiveOutcomes);
  if (keys.length > ARCHIVE_OUTCOMES_LIMIT) {
    // Evict by ascending numeric ID while never dropping the just-recorded `statusId` (ECMAScript
    // enumerates pre-2010 array-index IDs < 2^32 - 1 ahead of 18-digit snowflakes).
    const excess = keys.length - ARCHIVE_OUTCOMES_LIMIT;
    const evictable = keys.filter((key) => key !== statusId).sort(compareNumericStatusId);
    for (let i = 0; i < excess && i < evictable.length; i += 1) {
      delete run.archiveOutcomes[evictable[i]!];
    }
  }
}

function countRawArchiveDeletions(value: unknown): number {
  if (!value || typeof value !== "object") return 0;
  let count = 0;
  for (const [id, outcome] of Object.entries(value as Record<string, unknown>)) {
    if (/^\d{1,25}$/.test(id) && outcome === "deleted") {
      count += 1;
    }
  }
  return count;
}

function compareNumericStatusId(left: string, right: string): number {
  const a = left.replace(/^0+/, "") || "0";
  const b = right.replace(/^0+/, "") || "0";
  if (a.length !== b.length) return a.length - b.length;
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeArchiveOutcomes(
  value: unknown
): Record<string, AccountCleanupArchiveOutcome> {
  if (!value || typeof value !== "object") return {};
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([id, outcome]) => /^\d{1,25}$/.test(id) && ARCHIVE_OUTCOMES.has(outcome as AccountCleanupArchiveOutcome))
    .sort(([left], [right]) => compareNumericStatusId(left, right))
    .slice(-ARCHIVE_OUTCOMES_LIMIT);
  return Object.fromEntries(entries) as Record<string, AccountCleanupArchiveOutcome>;
}
