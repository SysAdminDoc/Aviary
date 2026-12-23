import assert from "node:assert/strict";
import { test } from "node:test";
import { importSourceModule } from "./helpers/source-import.mjs";

const LIMIT = 64;

function memoryStorage() {
  const raw = new Map();
  return {
    raw,
    async get(key, fallback) {
      return raw.has(key) ? structuredClone(raw.get(key)) : fallback;
    },
    async set(key, value) {
      raw.set(key, structuredClone(value));
    },
    async remove(key) {
      raw.delete(key);
    }
  };
}

function fromX(count, startMs, firstId = 0) {
  return Array.from({ length: count }, (_, index) => ({
    tweetId: String(1900000000000000000n + BigInt(firstId + index)),
    handle: "ana",
    text: `post ${firstId + index}`,
    capturedAt: new Date(startMs + index * 1000).toISOString()
  }));
}

const { BookmarkStore, BOOKMARKS_KEY } = await importSourceModule("src/features/library/bookmarks.ts");

test("mirroring never removes a post that carries the user's own words", async () => {
  const storage = memoryStorage();
  const store = new BookmarkStore(storage, LIMIT);
  const mine = {
    note: { notes: "ask about this" },
    tag: { tags: ["reading"] },
    folder: { folder: "Work" },
    reminder: { remindAt: "2027-01-05T15:00:00.000Z" }
  };
  // The oldest posts in the library, so age alone would remove them first.
  await store.mirror(fromX(5, Date.parse("2026-01-01T00:00:00Z"), 9_000));
  const [note, tag, folder, reminder, plain] = store.list();
  await store.update(note.id, mine.note);
  await store.update(tag.id, mine.tag);
  await store.update(folder.id, mine.folder);
  await store.update(reminder.id, mine.reminder);
  assert.equal(store.trimmed(), null, "nothing has been removed yet");

  await store.mirror(fromX(LIMIT, Date.parse("2026-06-01T00:00:00Z")));

  const kept = new Set(store.list().map((entry) => entry.id));
  assert.equal(kept.size, LIMIT);
  for (const [what, entry] of Object.entries({ note, tag, folder, reminder })) {
    assert.ok(kept.has(entry.id), `the post with a ${what} was removed to make room`);
  }
  assert.ok(!kept.has(plain.id), "a plain mirrored post is what gives way");
  assert.equal(store.trimmed().count, 1, "4 new posts never got in, and one that was saved had to go");
  assert.equal(storage.raw.get(BOOKMARKS_KEY).trimmed.count, 1, "the count has to survive a reload");
});

test("posts from X go before posts the user saved by hand", async () => {
  const store = new BookmarkStore(memoryStorage(), LIMIT);
  const saved = await store.upsert({ tweetId: "1900000000000009100", text: "saved by hand" });
  await store.mirror(fromX(LIMIT - 1, Date.now() + 60_000));
  await store.mirror(fromX(1, Date.now() + 86_400_000, 700));
  assert.ok(store.get(saved.id), "a post saved on purpose was removed while newer posts from X stayed");
  assert.equal(store.trimmed().count, 1);
});

test("a library full of annotated posts grows instead of dropping one", async () => {
  const storage = memoryStorage();
  const store = new BookmarkStore(storage, LIMIT);
  await store.mirror(fromX(LIMIT, Date.parse("2026-01-01T00:00:00Z")));
  for (const entry of store.list()) await store.update(entry.id, { notes: "mine" });

  const added = await store.upsert({ tweetId: "1900000000000009200", notes: "also mine" });
  assert.equal(store.size(), LIMIT + 1);
  assert.ok(store.get(added.id));

  // Nothing un-annotated is left to remove, so new posts from X have nowhere to go, and saying they
  // were saved would be false.
  assert.equal(await store.mirror(fromX(3, Date.now() + 60_000, 500)), 0);
  assert.equal(store.trimmed(), null, "a post that never got in wasn't removed");

  // Opening the library again used to cut it back to the limit from the oldest end.
  const reopened = new BookmarkStore(storage, LIMIT);
  await reopened.load();
  assert.equal(reopened.size(), LIMIT + 1);
  await reopened.markUnavailable("1900000000000000000");
  assert.equal(reopened.size(), LIMIT + 1, "marking a post as gone cut the library");
});

test("syncing the same old bookmarks again changes neither the library nor the removed count", async () => {
  const store = new BookmarkStore(memoryStorage(), LIMIT);
  await store.mirror(fromX(LIMIT, Date.parse("2026-06-01T00:00:00Z")));
  await store.mirror(fromX(1, Date.parse("2026-07-01T00:00:00Z"), 700));
  assert.equal(store.trimmed().count, 1);
  const ids = () => store.list().map((entry) => entry.id);
  const before = { ids: ids(), trimmed: store.trimmed() };

  // Older than everything held, the way X lists them further down the page.
  const old = fromX(20, Date.parse("2025-01-01T00:00:00Z"), 5_000);
  for (let visit = 0; visit < 3; visit += 1) assert.equal(await store.mirror(old), 0);
  assert.deepEqual({ ids: ids(), trimmed: store.trimmed() }, before);

  // Seen for the first time today, so they do replace others, once.
  const seenToday = fromX(20, Date.parse("2026-12-01T00:00:00Z"), 6_000);
  await store.mirror(seenToday);
  await store.mirror(seenToday);
  assert.equal(store.trimmed().count, 21);
});

test("clearing the library clears what it said about the limit", async () => {
  const store = new BookmarkStore(memoryStorage(), LIMIT);
  await store.mirror(fromX(LIMIT, Date.now()));
  await store.mirror(fromX(2, Date.now() + 86_400_000, 900));
  assert.equal(store.trimmed().count, 2);
  await store.clear();
  assert.equal(store.trimmed(), null);
});
