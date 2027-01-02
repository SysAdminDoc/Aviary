import type { FeatureContext, FeatureModule } from "../registry.ts";
import type { StorageGateway } from "../../platform/storage.ts";
import { createProfileStorageGateway } from "../../platform/profile.ts";
import {
  backupSummary,
  changeBackupStatus,
  countItemsSavedAfter,
  countStoredItems,
  readCountedItems,
  readBackupStatus,
  type BackupStatus,
  type LibraryItemCounts
} from "./backup-status.ts";
import { ft } from "./feature-i18n.ts";
import { removeFeatureToast, showFeatureToast } from "./feature-toast.ts";

const FEATURE_ID = "core.backupReminder";
const DAY_MS = 86_400_000;
const REMIND_AFTER_DAYS = 30;
const REMIND_AFTER_ITEMS = 50;
/** Well after the page has settled, so weighing the library never competes with X loading. */
const FIRST_LOOK_MS = 20_000;
const TOAST_MS = 20_000;

export interface BackupReminder {
  days: number;
  added: number;
  /** No backup has ever been made here. */
  never: boolean;
}

let timer: ReturnType<typeof setTimeout> | undefined;
let whenVisible: (() => void) | undefined;

/**
 * One quiet message when a library has grown for a month with no backup.
 *
 * It comes once and then waits for the next backup before it can come again. Someone who read it
 * and did nothing has answered.
 */
export const backupReminderFeature: FeatureModule = {
  id: FEATURE_ID,
  title: "Backup reminder",
  category: "core",

  init(ctx) {
    if (typeof document === "undefined") return;
    stopWaiting();
    timer = setTimeout(() => {
      timer = undefined;
      if (document.visibilityState !== "hidden") {
        void remind(ctx);
        return;
      }
      // Asking marks the reminder as given, so it waits until someone is there to read it.
      whenVisible = () => {
        if (document.visibilityState === "hidden") return;
        stopWaiting();
        void remind(ctx);
      };
      document.addEventListener("visibilitychange", whenVisible);
    }, FIRST_LOOK_MS);
  },

  destroy() {
    stopWaiting();
    removeFeatureToast(FEATURE_ID);
  }
};

function stopWaiting(): void {
  clearTimeout(timer);
  timer = undefined;
  if (whenVisible) document.removeEventListener("visibilitychange", whenVisible);
  whenVisible = undefined;
}

async function remind(ctx: FeatureContext): Promise<void> {
  const reminder = await checkBackupReminder(ctx);
  if (!reminder) return;
  showFeatureToast(reminderText(ctx, reminder), {
    owner: FEATURE_ID,
    ctx,
    timeoutMs: TOAST_MS,
    action: ctx.loadControlCenter
      ? { label: ft(ctx, "Open backup"), onClick: (toast) => openBackup(ctx, toast.dismiss) }
      : undefined
  });
}

function openBackup(ctx: FeatureContext, dismiss: () => void): void {
  dismiss();
  void ctx.loadControlCenter?.({ section: "backup" }).catch((error: unknown) => {
    ctx.diagnostics.error("Could not open the backup section", {
      error: error instanceof Error ? error.message : String(error)
    });
  });
}

function reminderText(ctx: FeatureContext, { days, added, never }: BackupReminder): string {
  const text = never
    ? ft(ctx, "Your Aviary library has never been backed up. It holds {count} items.")
    : ft(ctx, "Your last Aviary backup was {days} days ago. {count} items were added since.");
  return text.replace("{days}", String(days)).replace("{count}", String(added));
}

/**
 * Answers with the reminder to show, or `null`. An answer is given once: it's written down before
 * it is returned, so a second tab or the next page gets `null`.
 */
export async function checkBackupReminder(ctx: FeatureContext, now = new Date()): Promise<BackupReminder | null> {
  if (!ctx.settings.export.backupReminder) return null;
  const storage = backupStorage(ctx);
  try {
    const status = await readBackupStatus(storage);
    if (!status.since) {
      await changeBackupStatus(storage, (stored) => ({ ...stored, since: stored.since ?? now.toISOString() }));
      return null;
    }
    if (!canRemind(status, now) || checkedToday(status.checkedAt, now)) return null;

    const { items, newer } = await countEveryProfile(ctx, status.last?.at);
    let reminder: BackupReminder | null = null;
    await changeBackupStatus(storage, (stored) => {
      const checked = { ...stored, checkedAt: now.toISOString() };
      const { added } = backupSummary(stored, items, newer);
      if (!canRemind(stored, now) || added < REMIND_AFTER_ITEMS) return checked;
      reminder = { days: waited(stored, now), added, never: !stored.last };
      return { ...checked, remindedAt: now.toISOString() };
    });
    return reminder;
  } catch (error) {
    ctx.diagnostics.warn("Could not check when the library was last backed up", {
      error: error instanceof Error ? error.message : String(error)
    });
    return null;
  }
}

/** The storage a backup is made from, which sits above the profiles. */
export function backupStorage(ctx: FeatureContext): StorageGateway {
  return ctx.profile ? ctx.profile.baseStorage : ctx.storage;
}

/** What each profile holds, and how much of it was saved after `since`. */
export async function countEveryProfile(
  ctx: FeatureContext,
  since?: string
): Promise<{ items: LibraryItemCounts; newer: LibraryItemCounts }> {
  const items: LibraryItemCounts = {};
  const newer: LibraryItemCounts = {};
  const count = async (id: string, storage: StorageGateway): Promise<void> => {
    const values = await readCountedItems(storage);
    items[id] = countStoredItems(values);
    if (since) newer[id] = countItemsSavedAfter(values, since);
  };
  if (!ctx.profile) await count("", ctx.storage);
  for (const { id } of ctx.profile?.status().profiles ?? []) {
    await count(id, createProfileStorageGateway(ctx.profile!.baseStorage, id));
  }
  return { items, newer };
}

/**
 * The date to keep after a restore. What's saved here is now what that file holds, so nothing in it
 * is new since a backup, even when the file was made later than this browser's own last one.
 */
export function dateAfterRestore(lastAt: string | undefined, fileCreatedAt: string, now = new Date()): string {
  const made = Math.min(Date.parse(fileCreatedAt), now.getTime());
  const last = lastAt ? Date.parse(lastAt) : NaN;
  if (Number.isNaN(made)) return lastAt ?? now.toISOString();
  return new Date(Number.isNaN(last) ? made : Math.max(made, last)).toISOString();
}

function canRemind(status: BackupStatus, now: Date): boolean {
  const start = startOfWait(status);
  const reminded = status.remindedAt && start ? Date.parse(status.remindedAt) >= Date.parse(start) : false;
  return !reminded && waited(status, now) >= REMIND_AFTER_DAYS;
}

function waited(status: BackupStatus, now: Date): number {
  return Math.floor(daysBetween(startOfWait(status), now, 0));
}

function startOfWait(status: BackupStatus): string | null {
  return status.last?.at ?? status.since;
}

/** A check in the last day. One dated ahead of now came from a wrong clock and would hold every check until then. */
function checkedToday(checkedAt: string | null | undefined, now: Date): boolean {
  const days = daysBetween(checkedAt, now);
  return days >= 0 && days < 1;
}

function daysBetween(from: string | null | undefined, now: Date, unknown = Infinity): number {
  return from ? (now.getTime() - Date.parse(from)) / DAY_MS : unknown;
}
