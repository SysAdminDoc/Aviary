import { mutateStored } from "../../platform/storage-lock.ts";
import { readStored, type StorageGateway } from "../../platform/storage.ts";
import { CHECKPOINT_KEY } from "../export/jobs.ts";
import { BOOKMARKS_KEY, bookmarkSavedAt } from "../library/bookmarks.ts";
import { USER_NOTES_KEY } from "../library/user-notes.ts";

/**
 * When the last library backup was made, and how much it held.
 *
 * Kept in the install's own storage rather than in a profile, because one backup carries every
 * profile. It stays out of the backup itself: restoring an old file must not bring back an old
 * claim about when this browser was last backed up.
 */
export const BACKUP_STATUS_KEY = "aviary.backup.status.v1";

/** Saved items per profile id. An install without profiles uses the empty id. */
export type LibraryItemCounts = Record<string, number>;

export interface BackupStatus {
  version: 1;
  /** When Aviary first looked, which is where the wait starts for someone with no backup at all. */
  since: string | null;
  last?: { at: string; items: LibraryItemCounts };
  remindedAt?: string;
  /** When the library was last weighed for a reminder, so a busy day doesn't read it every page. */
  checkedAt?: string;
}

export interface BackupSummary {
  lastAt: string | null;
  added: number;
  total: number;
}

export async function readBackupStatus(storage: StorageGateway): Promise<BackupStatus> {
  return normalizeBackupStatus(await readStored<unknown>(storage, BACKUP_STATUS_KEY, undefined));
}

/** Changes the stored status under its lock, handing `change` what is stored right now. */
export function changeBackupStatus(
  storage: StorageGateway,
  change: (stored: BackupStatus) => BackupStatus
): Promise<BackupStatus> {
  return mutateStored<BackupStatus>(
    storage,
    BACKUP_STATUS_KEY,
    EMPTY,
    (stored) => change(normalizeBackupStatus(stored))
  );
}

export async function recordBackup(
  storage: StorageGateway,
  items: LibraryItemCounts,
  at: string = new Date().toISOString()
): Promise<void> {
  await changeBackupStatus(storage, (stored) => ({
    version: 1,
    since: stored.since ?? at,
    last: { at, items: { ...items } }
  }));
}

/**
 * `newer` is how many items came in after the last backup. A full library drops its oldest items as
 * it takes new ones, so its size alone can stand still while everything in it changes.
 */
export function backupSummary(
  status: BackupStatus,
  counts: LibraryItemCounts,
  newer: LibraryItemCounts = {}
): BackupSummary {
  let added = 0;
  let total = 0;
  for (const [profileId, count] of Object.entries(counts)) {
    total += count;
    added += Math.max(0, count - (status.last?.items[profileId] ?? 0), newer[profileId] ?? 0);
  }
  return { lastAt: status.last?.at ?? null, added, total };
}

/**
 * How many things someone would miss: captured posts, bookmarks and account notes.
 *
 * Read from storage and not from the open stores, because in the extension those load only once
 * the panel does. A raw response isn't an item of its own; the posts in it already are.
 */
export async function countLibraryItems(storage: StorageGateway): Promise<number> {
  return countStoredItems(await readCountedItems(storage));
}

export async function readCountedItems(storage: StorageGateway): Promise<Record<string, unknown>> {
  return {
    [CHECKPOINT_KEY]: await readStored<unknown>(storage, CHECKPOINT_KEY, undefined),
    [BOOKMARKS_KEY]: await readStored<unknown>(storage, BOOKMARKS_KEY, undefined),
    [USER_NOTES_KEY]: await readStored<unknown>(storage, USER_NOTES_KEY, undefined)
  };
}

export function countStoredItems(values: Readonly<Record<string, unknown>>): number {
  const posts = new Set<string>();
  for (const records of Object.values(asObject(asObject(values[CHECKPOINT_KEY]).records))) {
    if (!Array.isArray(records)) continue;
    for (const record of records) {
      const tweetId = asObject(record).tweetId;
      if (typeof tweetId === "string") posts.add(tweetId);
    }
  }
  const bookmarks = asObject(values[BOOKMARKS_KEY]).entries;
  const saved = Array.isArray(bookmarks) ? bookmarks.length : 0;
  const notes = Object.keys(asObject(asObject(values[USER_NOTES_KEY]).notes)).length;
  return posts.size + saved + notes;
}

/**
 * How many posts and bookmarks were first saved after `since`. Account notes carry no date of
 * their own.
 */
export function countItemsSavedAfter(values: Readonly<Record<string, unknown>>, since: string): number {
  const after = Date.parse(since);
  const posts = new Map<string, boolean>();
  for (const records of Object.values(asObject(asObject(values[CHECKPOINT_KEY]).records))) {
    if (!Array.isArray(records)) continue;
    for (const raw of records) {
      const { tweetId, capturedAt } = asObject(raw);
      if (typeof tweetId !== "string") continue;
      // Two jobs can hold the same post, and one older copy means the backup already has it.
      posts.set(tweetId, posts.get(tweetId) !== false && Date.parse(String(capturedAt)) > after);
    }
  }
  const bookmarks = asObject(values[BOOKMARKS_KEY]).entries;
  const saved = Array.isArray(bookmarks)
    ? bookmarks.filter((entry) => bookmarkSavedAt(asObject(entry).id) > after).length
    : 0;
  return [...posts.values()].filter(Boolean).length + saved;
}

const EMPTY: BackupStatus = { version: 1, since: null };

function normalizeBackupStatus(raw: unknown): BackupStatus {
  const stored = asObject(raw);
  const last = asObject(stored.last);
  const at = isoDate(last.at);
  const remindedAt = isoDate(stored.remindedAt);
  const checkedAt = isoDate(stored.checkedAt);
  return {
    version: 1,
    since: isoDate(stored.since),
    ...(at ? { last: { at, items: itemCounts(last.items) } } : {}),
    ...(remindedAt ? { remindedAt } : {}),
    ...(checkedAt ? { checkedAt } : {})
  };
}

function itemCounts(raw: unknown): LibraryItemCounts {
  return Object.fromEntries(Object.entries(asObject(raw)).map(([id, count]) => [id, nonNegative(count)]));
}

function isoDate(value: unknown): string | null {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : null;
}

function nonNegative(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function asObject(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
