import assert from "node:assert/strict";
import { test } from "node:test";
import { importSourceEntry } from "./helpers/source-import.mjs";

/**
 * A backup nobody remembers making is the same as no backup.
 *
 * The library lives in one browser profile. Removing the extension in Firefox, a new computer or a
 * damaged store takes all of it, and nothing ever said how old the last backup was.
 */

const BOOKMARKS = "aviary.library.bookmarks.v1";
const CHECKPOINTS = "aviary.export.checkpoints.v1";
const NOTES = "aviary.userNotes.v1";
const STATUS = "aviary.backup.status.v1";
const DAY = 86_400_000;
const NOW = new Date("2026-12-22T12:00:00.000Z");
const daysAgo = (days) => new Date(NOW.getTime() - days * DAY).toISOString();

const {
  backupSummary,
  countItemsSavedAfter,
  countLibraryItems,
  dateAfterRestore,
  readCountedItems,
  readBackupStatus,
  recordBackup,
  checkBackupReminder,
  createLibraryBackup,
  previewLibraryRestore,
  normalizeSettings,
  DEFAULT_SETTINGS
} = await importSourceEntry([
  "src/features/core/backup-status.ts",
  "src/features/core/backup-reminder.ts",
  "src/features/core/library-backup.ts",
  "src/platform/settings.ts"
]);

function disk(initial = {}) {
  const data = new Map(Object.entries(structuredClone(initial)));
  const state = { full: false, reads: [] };
  return {
    data,
    state,
    storage: {
      async get(key, fallback) {
        state.reads.push(key);
        return structuredClone(data.has(key) ? data.get(key) : fallback);
      },
      async set(key, value) {
        if (state.full) throw new Error("QuotaExceededError");
        data.set(key, structuredClone(value));
      },
      async remove(key) {
        data.delete(key);
      }
    }
  };
}

const post = (n, extra = {}) => ({
  tweetId: `19000000000000${String(n).padStart(5, "0")}`,
  handle: "ann",
  displayName: "Ann",
  text: `post ${n}`,
  capturedAt: "2026-12-20T12:00:00.000Z",
  surface: "home",
  media: [],
  permalink: null,
  ...extra
});

const raw = (n, text = "{}") => post(n, { tweetId: null, handle: null, displayName: null, text, surface: "graphql:HomeTimeline" });

const library = (posts, extra = []) => ({
  [CHECKPOINTS]: {
    jobs: {
      "capture-1": {
        jobId: "capture-1", state: "running", surface: "home", formats: ["json"], preserveRawPayloads: true,
        startedAt: "2026-12-20T12:00:00.000Z", updatedAt: "2026-12-20T12:00:00.000Z",
        recordCount: posts + extra.length, progress: { completed: posts + extra.length, total: posts + extra.length }
      }
    },
    records: { "capture-1": [...Array.from({ length: posts }, (_, n) => post(n)), ...extra] }
  }
});

/** The first `count` posts were captured before any backup in these tests was made. */
const alreadySaved = (seeded, count) => {
  for (const entry of seeded[CHECKPOINTS].records["capture-1"].slice(0, count)) entry.capturedAt = daysAgo(80);
  return seeded;
};

function context(store, { reminder = true, profile } = {}) {
  const settings = normalizeSettings({});
  settings.export.backupReminder = reminder;
  return {
    settings,
    storage: store.storage,
    ...(profile ? { profile } : {}),
    diagnostics: { info() {}, warn() {}, error() {} }
  };
}

test("captured posts, bookmarks and notes are counted, and raw responses aren't", async () => {
  const store = disk({
    ...library(3, [raw(90), raw(91)]),
    [BOOKMARKS]: { entries: [{ tweetId: "1" }, { tweetId: "2" }] },
    [NOTES]: { notes: { ann: "met at the fair" }, colors: {}, updatedAt: null }
  });
  assert.equal(await countLibraryItems(store.storage), 3 + 2 + 1);
});

test("the same post captured by two jobs is one item", async () => {
  const seeded = library(3);
  seeded[CHECKPOINTS].records["capture-2"] = [post(0), post(7)];
  assert.equal(await countLibraryItems(disk(seeded).storage), 4);
});

test("a stored library with damaged parts still counts what it can", async () => {
  const store = disk({ [CHECKPOINTS]: { records: { a: null, b: [null, 4, post(1)] } }, [BOOKMARKS]: 7, [NOTES]: null });
  assert.equal(await countLibraryItems(store.storage), 1);
});

test("the summary gives the last date and what came in since, per profile", async () => {
  const store = disk();
  await recordBackup(store.storage, { a: 100, b: 10 }, daysAgo(4));
  const status = await readBackupStatus(store.storage);
  assert.deepEqual(backupSummary(status, { a: 130, b: 4, c: 6 }), {
    lastAt: daysAgo(4),
    added: 30 + 0 + 6,
    total: 140
  });
});

test("new items count even when old ones made room for them", async () => {
  const seeded = library(3);
  for (const [index, entry] of seeded[CHECKPOINTS].records["capture-1"].entries()) {
    entry.capturedAt = index === 0 ? daysAgo(9) : daysAgo(1);
  }
  // Seen before the backup by one job and after it by another, so it isn't new.
  seeded[CHECKPOINTS].records["capture-2"] = [{ ...post(1), capturedAt: daysAgo(8) }];
  // Opening X's own list moves every bookmark's capturedAt, so only the id says when it came in.
  const bookmark = (days) => ({ id: `bm-${Date.parse(daysAgo(days))}-1-abc`, tweetId: String(days), capturedAt: daysAgo(1) });
  seeded[BOOKMARKS] = { entries: [bookmark(9), bookmark(2), { id: "from-elsewhere", capturedAt: daysAgo(1) }] };
  const store = disk(seeded);
  assert.equal(countItemsSavedAfter(await readCountedItems(store.storage), daysAgo(4)), 2);
  await recordBackup(store.storage, { a: 5 }, daysAgo(4));
  assert.deepEqual(backupSummary(await readBackupStatus(store.storage), { a: 5 }, { a: 2 }), {
    lastAt: daysAgo(4), added: 2, total: 5
  });
});

test("a restore keeps the later of the file's date and this browser's own last backup", () => {
  const now = new Date();
  assert.equal(dateAfterRestore(undefined, daysAgo(5), now), daysAgo(5));
  assert.equal(dateAfterRestore(daysAgo(9), daysAgo(5), now), daysAgo(5));
  assert.equal(dateAfterRestore(daysAgo(2), daysAgo(5), now), daysAgo(2));
  assert.equal(dateAfterRestore(undefined, daysAgo(-400), now), now.toISOString(), "a wrong clock must not end the reminders");
  assert.equal(dateAfterRestore(daysAgo(2), "not a date", now), daysAgo(2));
});

test("with no backup, everything counts as not backed up", async () => {
  const status = await readBackupStatus(disk().storage);
  assert.deepEqual(backupSummary(status, { a: 12 }), { lastAt: null, added: 12, total: 12 });
});

test("the reminder comes after 30 days with 50 new items, and only once", async () => {
  const store = disk({ ...alreadySaved(library(60), 5), [STATUS]: { version: 1, since: daysAgo(90), last: { at: daysAgo(31), items: { "": 5 } } } });
  const ctx = context(store);
  assert.deepEqual(await checkBackupReminder(ctx, NOW), { days: 31, added: 55, never: false });
  assert.equal(await checkBackupReminder(ctx, new Date(NOW.getTime() + 2 * DAY)), null);
  assert.equal(await checkBackupReminder(ctx, new Date(NOW.getTime() + 300 * DAY)), null);
});

test("a last check dated ahead of the clock doesn't hold the reminder back", async () => {
  const store = disk({
    ...alreadySaved(library(60), 5),
    [STATUS]: { version: 1, since: daysAgo(90), checkedAt: daysAgo(-400), last: { at: daysAgo(31), items: { "": 5 } } }
  });
  assert.deepEqual(await checkBackupReminder(context(store), NOW), { days: 31, added: 55, never: false });
});

test("a new backup makes the next reminder possible again", async () => {
  const store = disk({
    ...library(60),
    [STATUS]: { version: 1, since: daysAgo(200), remindedAt: daysAgo(100), last: { at: daysAgo(40), items: { "": 0 } } }
  });
  assert.deepEqual(await checkBackupReminder(context(store), NOW), { days: 40, added: 60, never: false });
});

test("there's no reminder at 29 days, at 49 items, or when it's switched off", async () => {
  const at = (days, items) => ({
    ...alreadySaved(library(60), items),
    [STATUS]: { version: 1, since: daysAgo(90), last: { at: daysAgo(days), items: { "": items } } }
  });
  assert.equal(await checkBackupReminder(context(disk(at(29, 0))), NOW), null);
  assert.equal(await checkBackupReminder(context(disk(at(31, 11))), NOW), null);
  const off = disk(at(31, 0));
  assert.equal(await checkBackupReminder(context(off, { reminder: false }), NOW), null);
  assert.deepEqual(off.state.reads, [], "a reminder that's off must not read the library");
});

test("someone who never made a backup is told once, 30 days after Aviary first looked", async () => {
  const store = disk(library(60));
  const ctx = context(store);
  assert.equal(await checkBackupReminder(ctx, NOW), null);
  assert.equal(store.data.get(STATUS).since, NOW.toISOString());
  assert.ok(!store.state.reads.includes(CHECKPOINTS), "the library isn't read before the 30 days are up");
  const later = new Date(NOW.getTime() + 30 * DAY);
  assert.deepEqual(await checkBackupReminder(ctx, later), { days: 30, added: 60, never: true });
  assert.equal(await checkBackupReminder(ctx, new Date(later.getTime() + 5 * DAY)), null);
});

test("a library too small to mention is weighed once a day at most", async () => {
  const store = disk({ ...library(4), [STATUS]: { version: 1, since: daysAgo(60) } });
  const ctx = context(store);
  assert.equal(await checkBackupReminder(ctx, NOW), null);
  store.state.reads.length = 0;
  assert.equal(await checkBackupReminder(ctx, new Date(NOW.getTime() + 3_600_000)), null);
  assert.ok(!store.state.reads.includes(CHECKPOINTS));
});

test("two tabs asking at once give one reminder", async () => {
  const store = disk({ ...library(60), [STATUS]: { version: 1, since: daysAgo(60) } });
  const answers = await Promise.all([checkBackupReminder(context(store), NOW), checkBackupReminder(context(store), NOW)]);
  assert.equal(answers.filter(Boolean).length, 1);
});

test("a full disk keeps the reminder quiet instead of repeating it on every page", async () => {
  const store = disk({ ...library(60), [STATUS]: { version: 1, since: daysAgo(60) } });
  store.state.full = true;
  assert.equal(await checkBackupReminder(context(store), NOW), null);
});

test("every profile is counted, because a backup carries every profile", async () => {
  const scoped = (id) => Object.fromEntries(
    Object.entries(library(30)).map(([key, value]) => [`aviary.profile.${id}.${key.replace(/^aviary\./, "")}`, value])
  );
  const store = disk({ ...scoped("one"), ...scoped("two"), [STATUS]: { version: 1, since: daysAgo(60) } });
  const profile = {
    baseStorage: store.storage,
    status: () => ({ activeId: "one", activeLabel: "One", profiles: [{ id: "one", label: "One" }, { id: "two", label: "Two" }] })
  };
  assert.deepEqual(await checkBackupReminder(context(store, { profile }), NOW), { days: 60, added: 60, never: true });
});

test("raw responses can be left out of a backup, and the counts say so", async () => {
  const store = disk(library(2, [raw(90, "x".repeat(5000)), raw(91, "y".repeat(5000))]));
  const full = await createLibraryBackup(store.storage);
  const lean = await createLibraryBackup(store.storage, { includeRawResponses: false });
  assert.ok(full.artifact.bytes - lean.artifact.bytes > 9000);
  const kept = lean.envelope.collections.find((entry) => entry.key === CHECKPOINTS);
  assert.equal(kept.count, 2);
  assert.equal(kept.value.records["capture-1"].length, 2);
  assert.equal(kept.value.jobs["capture-1"].recordCount, 2);
  assert.equal(kept.value.jobs["capture-1"].progress.completed, 2);
  assert.equal(store.data.get(CHECKPOINTS).records["capture-1"].length, 4, "the library itself is untouched");
});

test("an imported post without an id isn't mistaken for a raw response", async () => {
  const store = disk(library(1, [post(5, { tweetId: null, surface: "archive" })]));
  const lean = await createLibraryBackup(store.storage, { includeRawResponses: false });
  assert.equal(lean.envelope.collections.find((entry) => entry.key === CHECKPOINTS).count, 2);
});

test("restoring a backup without raw responses warns when that would delete some", async () => {
  const warning = /raw responses/i;
  const store = disk(library(2, [raw(90)]));
  const lean = await createLibraryBackup(store.storage, { includeRawResponses: false });
  const payload = new TextDecoder().decode(lean.artifact.data);
  assert.ok((await previewLibraryRestore(store.storage, payload)).warnings.some((line) => warning.test(line)));
  assert.ok(!(await previewLibraryRestore(disk().storage, payload)).warnings.some((line) => warning.test(line)));
  const full = await createLibraryBackup(store.storage);
  const whole = new TextDecoder().decode(full.artifact.data);
  assert.ok(!(await previewLibraryRestore(store.storage, whole)).warnings.some((line) => warning.test(line)));
});

test("both settings start on, and a stored choice survives", () => {
  assert.equal(DEFAULT_SETTINGS.export.backupReminder, true);
  assert.equal(DEFAULT_SETTINGS.export.backupRawResponses, true);
  const stored = normalizeSettings({ export: { backupReminder: false, backupRawResponses: false } });
  assert.equal(stored.export.backupReminder, false);
  assert.equal(stored.export.backupRawResponses, false);
  assert.equal(normalizeSettings({ export: { backupReminder: "no" } }).export.backupReminder, true);
});
