import assert from "node:assert/strict";
import { test } from "node:test";
import { importSourceModule } from "./helpers/source-import.mjs";

/**
 * A save that didn't happen must say so.
 *
 * Every store here used to catch a failed write and carry on with the new value in memory. The
 * button read "Saved locally", the panel said "Bookmark updated.", and the post was gone after a
 * reload. The panel and the post buttons already know how to show a failure. They were never told.
 */

function disk() {
  const data = new Map();
  const state = { full: false };
  return {
    data,
    state,
    storage: {
      async get(key, fallback) {
        return structuredClone(data.has(key) ? data.get(key) : fallback);
      },
      async set(key, value) {
        if (state.full) throw new Error("QuotaExceededError");
        data.set(key, structuredClone(value));
      },
      async remove(key) {
        if (state.full) throw new Error("QuotaExceededError");
        data.delete(key);
      }
    }
  };
}

const full = /QuotaExceededError/;

function record(id, text = `post ${id}`) {
  return {
    tweetId: id,
    handle: "ann",
    displayName: "Ann",
    text,
    capturedAt: "2026-12-22T12:00:00.000Z",
    surface: "home",
    media: [],
    permalink: `https://x.com/ann/status/${id}`
  };
}

test("a bookmark that couldn't be saved isn't listed as saved", async () => {
  const { BookmarkStore, BOOKMARKS_KEY } = await importSourceModule("src/features/library/bookmarks.ts");
  const { data, state, storage } = disk();
  const store = new BookmarkStore(storage);
  await store.load();
  state.full = true;

  await assert.rejects(store.upsert({ tweetId: "1900000000000000001", handle: "ann", text: "keep me", url: null }), full);
  assert.equal(store.findByTweetId("1900000000000000001"), null);
  assert.equal(store.size(), 0);
  assert.equal(data.has(BOOKMARKS_KEY), false);

  state.full = false;
  await store.upsert({ tweetId: "1900000000000000001", handle: "ann", text: "keep me", url: null });
  assert.equal(store.size(), 1);
});

test("an edit, removal or clear that didn't reach the disk leaves the bookmark as it was", async () => {
  const { BookmarkStore, BOOKMARKS_KEY } = await importSourceModule("src/features/library/bookmarks.ts");
  const { data, state, storage } = disk();
  const store = new BookmarkStore(storage);
  const saved = await store.upsert({ tweetId: "1900000000000000001", handle: "ann", text: "keep me", url: null, notes: "why" });
  state.full = true;

  await assert.rejects(store.update(saved.id, { notes: "changed" }), full);
  await assert.rejects(store.upsert({ tweetId: "1900000000000000001", text: "changed" }), full);
  await assert.rejects(store.remove(saved.id), full);
  await assert.rejects(store.removeMany([saved.id]), full);
  await assert.rejects(store.clear(), full);
  await assert.rejects(
    store.mirror([{ tweetId: "1900000000000000002", handle: "bo", text: "b", url: null, capturedAt: new Date().toISOString(), sourceOperation: "Bookmarks" }]),
    full
  );

  assert.deepEqual(store.list(), data.get(BOOKMARKS_KEY).entries, "memory and disk must agree");
  assert.equal(store.list()[0].notes, "why");
});

test("saving one post twice at once keeps one bookmark", async () => {
  const { BookmarkStore } = await importSourceModule("src/features/library/bookmarks.ts");
  const { storage } = disk();
  const store = new BookmarkStore(storage);
  const input = { tweetId: "1900000000000000001", handle: "ann", text: "keep me", url: null };
  await Promise.all([store.upsert(input), store.upsert(input)]);
  assert.equal(store.size(), 1);
});

test("account notes and colors that couldn't be saved don't stay on screen", async () => {
  const notes = await importSourceModule("src/features/library/user-notes.ts");
  const { state, storage } = disk();
  const previous = { document: globalThis.document, Element: globalThis.Element };
  globalThis.Element = class {};
  globalThis.document = {
    getElementById: () => ({ remove() {} }),
    querySelectorAll: () => [],
    documentElement: { classList: { add() {}, remove() {}, toggle() {} } },
    head: { append() {} },
    createElement: () => ({ setAttribute() {}, append() {}, dataset: {} })
  };
  const ctx = { storage, diagnostics: { info() {}, warn() {}, error() {} }, settings: { i18n: { locale: "en" } } };
  try {
    await notes.userNotesFeature.init(ctx);
    await notes.setUserNote("ann", "met at work");
    await notes.setUserColor("ann", "sky");
    state.full = true;
    await assert.rejects(notes.setUserNote("bo", "new"), full);
    await assert.rejects(notes.setUserNote("ann", ""), full);
    await assert.rejects(notes.setUserColor("ann", "rose"), full);
    await assert.rejects(notes.clearUserNotes(), full);
    assert.deepEqual(notes.getUserNotes(), { ann: "met at work" });
    assert.deepEqual(notes.getUserColors(), { ann: "sky" });
  } finally {
    notes.userNotesFeature.destroy(ctx);
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  }
});

test("a snapshot and a review-list change that couldn't be saved are reported", async () => {
  const { SnapshotStore } = await importSourceModule("src/features/library/snapshots.ts");
  const { CleanupQueue } = await importSourceModule("src/features/library/cleanup-queue.ts");
  const { state, storage } = disk();
  const snapshots = new SnapshotStore(storage);
  const queue = new CleanupQueue(storage);
  const candidate = { tweetId: "1900000000000000001", handle: "ann", text: "old", reason: "age", protected: false };
  await snapshots.record({ kind: "followers", handle: "ann", source: "dom", accounts: ["bo"] });
  await queue.enqueue([candidate]);
  const [item] = queue.list();
  state.full = true;

  await assert.rejects(snapshots.record({ kind: "followers", handle: "ann", source: "dom", accounts: ["cy"] }), full);
  await assert.rejects(snapshots.clear(), full);
  assert.equal(snapshots.size(), 1);
  await assert.rejects(queue.enqueue([{ ...candidate, tweetId: "1900000000000000002" }]), full);
  await assert.rejects(queue.setStatus(item.id, "approved"), full);
  assert.deepEqual(queue.list().map((entry) => [entry.id, entry.status]), [[item.id, "queued"]]);
});

test("a capture job that couldn't be saved is reported, and its posts go in with the next ones", async () => {
  const { CheckpointStore, CHECKPOINT_KEY } = await importSourceModule("src/features/export/jobs.ts");
  const { data, state, storage } = disk();
  const store = new CheckpointStore(storage);
  await store.load();
  await store.start("session", "home", ["json"], false);
  assert.equal(await store.append("session", [record("1900000000000000001")]), 1);
  state.full = true;

  await assert.rejects(store.start("other", "home", ["json"], false), full);
  assert.deepEqual(store.list().map((job) => job.jobId), ["session"], "a job that never started isn't listed");
  await assert.rejects(store.append("session", [record("1900000000000000002")]), full);
  assert.equal(store.records("session").length, 2, "this tab can still export what it has");
  await assert.rejects(store.pause("session"), full);
  assert.equal(store.list()[0].status, "running");
  assert.equal(data.get(CHECKPOINT_KEY).records.session.length, 1);

  state.full = false;
  await store.updateProgress("session", { total: 9 });
  assert.equal(store.records("session").length, 2, "an unrelated save must not lose them");
  assert.equal(await store.append("session", [record("1900000000000000003")]), 3);
  assert.deepEqual(
    data.get(CHECKPOINT_KEY).records.session.map((entry) => entry.tweetId),
    ["1900000000000000001", "1900000000000000002", "1900000000000000003"]
  );
});

test("finishing a capture saves the posts an earlier failure left behind", async () => {
  const { CheckpointStore, CHECKPOINT_KEY } = await importSourceModule("src/features/export/jobs.ts");
  const { data, state, storage } = disk();
  const store = new CheckpointStore(storage);
  await store.start("session", "home", ["json"], false);
  state.full = true;
  await assert.rejects(store.append("session", [record("1900000000000000001")]), full);
  state.full = false;
  await store.finish("session");
  assert.equal(data.get(CHECKPOINT_KEY).records.session.length, 1);
  assert.equal(data.get(CHECKPOINT_KEY).jobs.session.status, "completed");
  assert.equal(data.get(CHECKPOINT_KEY).jobs.session.recordCount, 1);
});

test("a failed job is shown as failed, without the posts that never reached the disk", async () => {
  const { CheckpointStore } = await importSourceModule("src/features/export/jobs.ts");
  const { state, storage } = disk();
  const store = new CheckpointStore(storage);
  await store.start("import", "archive", ["json"], false);
  state.full = true;
  await assert.rejects(store.append("import", [record("1900000000000000001")]), full);
  assert.equal(await store.fail("import", new Error("QuotaExceededError")), true, "reporting a failure must not fail");
  assert.equal(store.list()[0].status, "failed");
  assert.deepEqual(store.records("import"), []);
});

test("the number an append reports is what is stored, not what was offered", async () => {
  const { CheckpointStore } = await importSourceModule("src/features/export/jobs.ts");
  const { storage } = disk();
  const store = new CheckpointStore(storage);
  await store.sweep({ maxJobs: 0, maxRecordsPerJob: 2, maxAgeDays: 0 });
  await store.start("import", "archive", ["json"], false);
  const offered = [1, 2, 3, 4].map((n) => record(`190000000000000000${n}`));
  assert.equal(await store.append("import", offered), 2);
  assert.equal(await store.append("missing", offered), 0);
});
