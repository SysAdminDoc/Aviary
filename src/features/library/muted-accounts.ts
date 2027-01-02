import { normalizeHandle } from "../../platform/handles.ts";
import type { MutedAccountRow } from "../../platform/muted-accounts.ts";
import type { PageBridge, PageMutedAccountsHandler } from "../../platform/page-bridge.ts";
import { openStore, readStored, type StorageGateway } from "../../platform/storage.ts";
import { mutateStored } from "../../platform/storage-lock.ts";
import { normalizeAccountCleanupHandle, readActiveAccountHandle } from "../account-cleanup/state.ts";
import { csvCell } from "../export/text-safety.ts";
import type { FeatureContext, FeatureModule } from "../registry.ts";

/**
 * X's muted accounts, kept from the list X shows on its own settings page.
 *
 * X has no export for them, so moving to a new account meant muting everyone again by hand. This
 * asks X for nothing: the page bridge hands over each page of the list as X sends it, and the
 * lists are kept per signed-in account so two accounts in one browser never mix. Nothing here
 * mutes or unmutes anyone on X.
 */

export const MUTED_ACCOUNTS_KEY = "aviary.mutedAccounts.v1";
export const MUTED_ACCOUNTS_STORE_VERSION = 1;
/** Far past any list a person keeps by hand, and still a bounded write. */
export const MUTED_ACCOUNTS_PER_LIST_LIMIT = 20_000;
/** X accounts in one profile. A new one past this isn't kept, and diagnostics say so. */
export const MUTED_ACCOUNT_LIST_LIMIT = 50;
/** The side nav that names the account can render after the list's first answer. */
export const MUTED_ACCOUNTS_ACCOUNT_RETRIES = 20;
const RETRY_MS = 500;
const SETTLE_MS = 250;
const FEATURE_ID = "library.mutedAccounts";
const ISO_LIMIT = 40;

export interface MutedAccountEntry {
  id: string;
  /** Empty for a suspended account X sent without details. */
  handle: string;
  name: string;
  /** When this account last came by in X's list. */
  capturedAt: string;
}

export interface MutedAccountList {
  /** The signed-in account as X writes it. The store's key is the lowercase form. */
  handle: string;
  /** When a page of this list last arrived. */
  capturedAt: string;
  entries: MutedAccountEntry[];
}

/** Version 1. A later version only adds fields, and this build writes back the ones it knows. */
export interface MutedAccountsStore {
  version: 1;
  lists: Record<string, MutedAccountList>;
}

export interface MutedAccountListSummary {
  handle: string;
  count: number;
  capturedAt: string;
}

export interface MutedAccountsCsv {
  filename: string;
  data: Uint8Array;
  records: number;
}

export function emptyMutedAccountsStore(): MutedAccountsStore {
  return { version: MUTED_ACCOUNTS_STORE_VERSION, lists: {} };
}

/** A backup can be edited by hand before it's restored, so every read checks every field. */
export function normalizeMutedAccountsStore(value: unknown): MutedAccountsStore {
  const kept: [string, MutedAccountList][] = [];
  const lists = record(record(value).lists);
  for (const [key, raw] of Object.entries(lists)) {
    if (kept.length >= MUTED_ACCOUNT_LIST_LIMIT) break;
    const list = record(raw);
    const handle = normalizeAccountCleanupHandle(list.handle);
    if (!handle || handle.toLowerCase() !== key) continue;
    const entries: MutedAccountEntry[] = [];
    const seen = new Set<string>();
    for (const item of Array.isArray(list.entries) ? list.entries : []) {
      if (entries.length >= MUTED_ACCOUNTS_PER_LIST_LIMIT) break;
      const entry = record(item);
      const id = typeof entry.id === "string" && /^\d{1,20}$/.test(entry.id) ? entry.id : "";
      if (!id || seen.has(id)) continue;
      seen.add(id);
      entries.push({
        id,
        handle: normalizeHandle(entry.handle, { lowercase: false }) ?? "",
        name: typeof entry.name === "string" ? entry.name.slice(0, 100) : "",
        capturedAt: isoOrEmpty(entry.capturedAt)
      });
    }
    kept.push([key, { handle, capturedAt: isoOrEmpty(list.capturedAt), entries }]);
  }
  // fromEntries defines own keys, so an account named __proto__ can't reach the object's prototype.
  return { version: MUTED_ACCOUNTS_STORE_VERSION, lists: Object.fromEntries(kept) };
}

/** Own keys only: an account can be called constructor or toString. */
function listFor(store: MutedAccountsStore, key: string): MutedAccountList | undefined {
  return Object.hasOwn(store.lists, key) ? store.lists[key] : undefined;
}

/**
 * Folds one page into the account's list. Accounts keep their first place and take the newest
 * handle and name, since X lists someone by id and the handle can change between visits.
 */
export function mergeMutedAccounts(
  stored: MutedAccountsStore,
  account: string,
  rows: readonly MutedAccountRow[],
  capturedAt: string
): { store: MutedAccountsStore; added: number; dropped: number; limit?: number } {
  const key = account.toLowerCase();
  const current = listFor(stored, key);
  if (!current && Object.keys(stored.lists).length >= MUTED_ACCOUNT_LIST_LIMIT) {
    return { store: stored, added: 0, dropped: rows.length, limit: MUTED_ACCOUNT_LIST_LIMIT };
  }
  const byId = new Map((current?.entries ?? []).map((entry) => [entry.id, entry] as const));
  let added = 0;
  let dropped = 0;
  for (const row of rows) {
    const known = byId.get(row.id);
    if (known) {
      byId.set(row.id, {
        id: row.id,
        handle: row.handle || known.handle,
        name: row.name || known.name,
        capturedAt
      });
      continue;
    }
    if (byId.size >= MUTED_ACCOUNTS_PER_LIST_LIMIT) {
      dropped += 1;
      continue;
    }
    byId.set(row.id, { id: row.id, handle: row.handle, name: row.name, capturedAt });
    added += 1;
  }
  return {
    store: {
      ...stored,
      version: MUTED_ACCOUNTS_STORE_VERSION,
      lists: { ...stored.lists, [key]: { handle: account, capturedAt, entries: [...byId.values()] } }
    },
    added,
    dropped,
    ...(dropped > 0 ? { limit: MUTED_ACCOUNTS_PER_LIST_LIMIT } : {})
  };
}

export function mutedAccountListSummaries(store: MutedAccountsStore): MutedAccountListSummary[] {
  return Object.values(store.lists)
    .map((list) => ({ handle: list.handle, count: list.entries.length, capturedAt: list.capturedAt }))
    .sort((left, right) => (left.capturedAt < right.capturedAt ? 1 : left.capturedAt > right.capturedAt ? -1 : 0));
}

/** `id,handle,name,captured_at`, escaped so a display name can't run as a spreadsheet formula. */
export function mutedAccountsCsv(list: MutedAccountList, exportedAt: string): MutedAccountsCsv {
  const lines = ["id,handle,name,captured_at"];
  for (const entry of list.entries) {
    lines.push([entry.id, entry.handle, entry.name, entry.capturedAt].map(csvCell).join(","));
  }
  const stamp = exportedAt.replace(/[^0-9A-Za-z]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || "export";
  return {
    filename: `aviary-muted-accounts-${list.handle.toLowerCase()}-${stamp}.csv`,
    data: new TextEncoder().encode(`${lines.join("\n")}\n`),
    records: list.entries.length
  };
}

let cache: MutedAccountsStore = emptyMutedAccountsStore();
let activeContext: FeatureContext | undefined;
let subscribedBridge: PageBridge | undefined;
let bridgeHandler: PageMutedAccountsHandler | undefined;
let pending: MutedAccountRow[] = [];
let flushTimer: ReturnType<typeof setTimeout> | undefined;
let accountTries = 0;
let saveTail: Promise<void> = Promise.resolve();

export const mutedAccountsFeature: FeatureModule = {
  id: FEATURE_ID,
  title: "Muted accounts export",
  category: "export",

  async init(ctx) {
    activeContext = ctx;
    await openStore(async () => {
      cache = normalizeMutedAccountsStore(await readStored<unknown>(ctx.storage, MUTED_ACCOUNTS_KEY, null));
    }, (message, detail) => ctx.diagnostics.warn(message, detail));
    const bridge = ctx.pageBridge;
    if (bridge && subscribedBridge !== bridge) {
      detachBridge();
      subscribedBridge = bridge;
      bridgeHandler = (rows) => {
        // A page past the cap would only be dropped again at the write.
        pending = [...pending, ...rows].slice(0, MUTED_ACCOUNTS_PER_LIST_LIMIT);
        accountTries = 0;
        scheduleFlush(SETTLE_MS);
      };
      bridge.onMutedAccounts(bridgeHandler);
    }
  },

  async destroy() {
    detachBridge();
    clearTimeout(flushTimer);
    flushTimer = undefined;
    pending = [];
    await saveTail;
    activeContext = undefined;
  }
};

function detachBridge(): void {
  if (bridgeHandler) subscribedBridge?.offMutedAccounts(bridgeHandler);
  bridgeHandler = undefined;
  subscribedBridge = undefined;
}

function scheduleFlush(delay: number): void {
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flush, delay);
}

function flush(): void {
  flushTimer = undefined;
  const ctx = activeContext;
  if (!ctx || pending.length === 0) return;
  const account = readActiveAccountHandle(document);
  if (!account) {
    accountTries += 1;
    if (accountTries < MUTED_ACCOUNTS_ACCOUNT_RETRIES) {
      scheduleFlush(RETRY_MS);
      return;
    }
    // Kept under no account rather than a guessed one: two accounts' lists must never mix.
    ctx.diagnostics.warn("Muted accounts weren't kept because the signed-in account couldn't be read", {
      code: "muted-accounts-no-account",
      rows: pending.length
    });
    pending = [];
    return;
  }
  const rows = pending;
  pending = [];
  const storage = ctx.storage;
  saveTail = saveTail
    .then(() => recordMutedAccounts(storage, account, rows, new Date().toISOString()))
    .then(
      ({ added, dropped, limit, total }) => {
        ctx.diagnostics.info("Muted accounts kept", { added, total });
        if (dropped > 0) {
          ctx.diagnostics.warn("Muted accounts list reached its limit", {
            code: "muted-accounts-limit",
            limit: limit ?? MUTED_ACCOUNTS_PER_LIST_LIMIT,
            dropped
          });
        }
        ctx.refreshControlCenter?.();
      },
      (error: unknown) => {
        ctx.diagnostics.error("Muted accounts couldn't be saved", {
          message: error instanceof Error ? error.message : String(error)
        });
      }
    );
}

/** Merges one batch into what's stored now, which another tab may have added to. */
export async function recordMutedAccounts(
  storage: StorageGateway,
  account: string,
  rows: readonly MutedAccountRow[],
  capturedAt: string
): Promise<{ added: number; dropped: number; limit: number | undefined; total: number }> {
  let added = 0;
  let dropped = 0;
  let limit: number | undefined;
  // The merge of a normalized store is already normal, so it's kept as written.
  let written = emptyMutedAccountsStore();
  await mutateStored<unknown>(storage, MUTED_ACCOUNTS_KEY, null, (stored) => {
    const merged = mergeMutedAccounts(normalizeMutedAccountsStore(stored), account, rows, capturedAt);
    ({ added, dropped, limit } = merged);
    written = merged.store;
    return written;
  });
  cache = written;
  return { added, dropped, limit, total: listFor(cache, account.toLowerCase())?.entries.length ?? 0 };
}

/** What the panel lists: one line per X account, newest capture first. */
export function getMutedAccountLists(): MutedAccountListSummary[] {
  return mutedAccountListSummaries(cache);
}

/** Read fresh, so a list another tab added to exports whole. Null when nothing is kept for it. */
export async function exportMutedAccounts(
  storage: StorageGateway,
  handle: string,
  exportedAt = new Date().toISOString()
): Promise<MutedAccountsCsv | null> {
  cache = normalizeMutedAccountsStore(await readStored<unknown>(storage, MUTED_ACCOUNTS_KEY, null));
  const list = listFor(cache, handle.toLowerCase());
  return list ? mutedAccountsCsv(list, exportedAt) : null;
}

/** Forgets one account's list and leaves every other account's alone. */
export async function clearMutedAccounts(storage: StorageGateway, handle: string): Promise<void> {
  const key = handle.toLowerCase();
  const next = await mutateStored<unknown>(storage, MUTED_ACCOUNTS_KEY, null, (stored) => {
    const store = normalizeMutedAccountsStore(stored);
    const lists = { ...store.lists };
    delete lists[key];
    return { ...store, lists };
  });
  cache = normalizeMutedAccountsStore(next);
}

function isoOrEmpty(value: unknown): string {
  return typeof value === "string" && value.length <= ISO_LIMIT && Number.isFinite(Date.parse(value)) ? value : "";
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
