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
const { parseCapturedBookmarks } = await importSourceModule("src/features/library/bookmark-capture.ts");

/**
 * X's own list, newest first, read a page at a time the way scrolling does. `sortIndex` holds when
 * the post was bookmarked, in milliseconds shifted left by 20 bits, and no other field does.
 */
const FIRST_SAVED = Date.parse("2026-02-01T00:00:00Z");
const bookmarkedAt = (index) => FIRST_SAVED + index * 60_000;
const FIRST_ID = 1900000000000000000n;
function pagesFromX(count, { rebuilt = false, firstId = FIRST_ID, sortIndex = (index) => String(BigInt(bookmarkedAt(index)) << 20n) } = {}) {
  const [id, sort] = rebuilt ? ["entry_id", "sort_index"] : ["entryId", "sortIndex"];
  const entries = Array.from({ length: count }, (_, index) => {
    const restId = String(firstId + BigInt(index));
    const order = sortIndex(index);
    return {
      [id]: `tweet-${restId}`,
      ...(order === null ? {} : { [sort]: order }),
      content: { itemContent: { tweet_results: { result: {
        __typename: "Tweet",
        rest_id: restId,
        core: { user_results: { result: { core: { screen_name: "ana" } } } },
        legacy: { id_str: restId, full_text: `post ${index}` }
      } } } }
    };
  }).reverse();
  const pages = [];
  for (let at = 0; at < entries.length; at += 20) {
    pages.push(JSON.stringify({ data: { bookmark_timeline_v2: { timeline: { instructions: [{ entries: entries.slice(at, at + 20) }] } } } }));
  }
  return pages;
}
async function scrollThrough(store, pages, startMs) {
  for (const [index, body] of pages.entries()) {
    await store.mirror(parseCapturedBookmarks(body, "Bookmarks", new Date(startMs + index * 1000).toISOString()));
  }
}
const heldPosts = (store) => store.list().map((entry) => Number(entry.text.slice(5))).sort((a, b) => a - b);
const NEWEST = Array.from({ length: LIMIT }, (_, index) => 100 - LIMIT + index);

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

  // Clearing the only note on one of them leaves it the one post the limit may remove, and the
  // edit that did it must not be what removes it.
  const [first] = reopened.list();
  const edited = await reopened.update(first.id, { notes: "" });
  assert.equal(edited?.id, first.id);
  const afterEdit = new BookmarkStore(storage, LIMIT);
  await afterEdit.load();
  assert.ok(afterEdit.get(first.id), "the bookmark being edited was deleted by its own edit");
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

for (const rebuilt of [false, true]) {
  test(`scrolling through X's ${rebuilt ? "new" : "older"} bookmarks page keeps the newest, however often`, async () => {
    const store = new BookmarkStore(memoryStorage(), LIMIT);
    const pages = pagesFromX(100, { rebuilt });
    for (const visit of ["2026-12-01T00:00:00Z", "2026-12-02T00:00:00Z", "2026-12-03T00:00:00Z"]) {
      await scrollThrough(store, pages, Date.parse(visit));
      assert.deepEqual(heldPosts(store), NEWEST);
      assert.equal(store.trimmed(), null, "nothing that was in the library had to go");
    }
    const newest = store.findByTweetId("1900000000000000099");
    assert.equal(newest.capturedAt, new Date(bookmarkedAt(99)).toISOString(), "dated by when it was bookmarked");
  });
}

test("bookmarks saved under the day they were last seen get their own date back", async () => {
  const store = new BookmarkStore(memoryStorage(), LIMIT);
  const seen = "2026-11-30T00:00:00.000Z";
  await store.mirror(fromX(3, Date.parse(seen)).map((entry) => ({ ...entry, capturedAt: seen, text: "old text" })));
  await scrollThrough(store, pagesFromX(3), Date.parse("2026-12-01T00:00:00Z"));
  const entry = store.findByTweetId("1900000000000000002");
  assert.equal(entry.capturedAt, new Date(bookmarkedAt(2)).toISOString());
  assert.equal(entry.text, "post 2");
});

// Posted in October 2024. Read as a date, this ID would say November 2025.
const OLDER_ID = 1850000000000000000n;
for (const [why, sortIndex, firstId] of [
  ["is missing", () => null],
  ["isn't a time", (index) => String(500 + index)],
  ["is the post's own number", (index) => String(OLDER_ID + BigInt(index)), OLDER_ID],
  ["is before the post existed", (index) => String(BigInt(Date.parse("2020-01-01T00:00:00Z") + index) << 20n)],
  ["is in the future", (index) => String(BigInt(Date.parse("2036-01-01T00:00:00Z") + index) << 20n)]
]) {
  test(`when X's order ${why}, a full library stays as it is`, async () => {
    const store = new BookmarkStore(memoryStorage(), LIMIT);
    const pages = pagesFromX(100, { sortIndex, firstId });
    await scrollThrough(store, pages, Date.parse("2026-12-01T00:00:00Z"));
    assert.deepEqual(heldPosts(store), NEWEST, "the first ones on X's list are the newest");
    const before = store.list();
    assert.ok(before.every((entry) => entry.capturedAt.startsWith("2026-1")), "dated by when they were seen");
    const seenAt = (index) => store.findByTweetId(String((firstId ?? FIRST_ID) + BigInt(index))).capturedAt;
    assert.ok(seenAt(99) > seenAt(98) && seenAt(98) > seenAt(97), "in X's order");
    await scrollThrough(store, pages, Date.parse("2026-12-02T00:00:00Z"));
    await scrollThrough(store, pages, Date.parse("2026-12-03T00:00:00Z"));
    assert.deepEqual(heldPosts(store), NEWEST);
    assert.equal(store.trimmed(), null);
    assert.deepEqual(store.list().map((entry) => entry.capturedAt), before.map((entry) => entry.capturedAt), "seeing a post again doesn't make it newer");
  });
}

test("a post X lists twice keeps the copy that says when it was bookmarked", async () => {
  const [page] = pagesFromX(2, { firstId: FIRST_ID, sortIndex: (index) => (index === 0 ? String(BigInt(bookmarkedAt(0)) << 20n) : null) });
  const parsed = JSON.parse(page);
  const { entries } = parsed.data.bookmark_timeline_v2.timeline.instructions[0];
  // The same post, once with its date and once without.
  entries[0].content.itemContent.tweet_results.result.rest_id = entries[1].content.itemContent.tweet_results.result.rest_id;
  entries[0].content.itemContent.tweet_results.result.legacy.full_text = "post 0";
  entries[0].entryId = entries[1].entryId;
  const seen = "2026-12-01T00:00:00.000Z";
  for (const order of [entries, [...entries].reverse()]) {
    parsed.data.bookmark_timeline_v2.timeline.instructions[0].entries = order;
    const found = parseCapturedBookmarks(JSON.stringify(parsed), "Bookmarks", seen);
    assert.deepEqual(found.map((entry) => [entry.dated, entry.capturedAt]), [[true, new Date(bookmarkedAt(0)).toISOString()]]);

    // The store gets answers from several pages at once, so it chooses the same way.
    const store = new BookmarkStore(memoryStorage(), LIMIT);
    await store.mirror([...found, { ...found[0], dated: false, capturedAt: seen }]);
    assert.equal(store.findByTweetId(found[0].tweetId).capturedAt, found[0].capturedAt);
  }
});

test("the last free places go to posts with a date before those without one", async () => {
  const store = new BookmarkStore(memoryStorage(), LIMIT);
  await store.mirror(fromX(LIMIT - 2, Date.parse("2026-06-01T00:00:00Z")));
  const [undated, dated] = [fromX(2, Date.parse("2026-12-01T00:00:00Z"), 800), fromX(2, Date.parse("2026-11-01T00:00:00Z"), 900)];
  await store.mirror([...undated.map((post) => ({ ...post, dated: false })), ...dated.map((post) => ({ ...post, dated: true }))]);
  const held = heldPosts(store);
  assert.deepEqual(held.filter((post) => post >= 800), [900, 901]);
  assert.equal(held.length, LIMIT, "and nothing that was there had to go");
});

test("clearing the library clears what it said about the limit", async () => {
  const store = new BookmarkStore(memoryStorage(), LIMIT);
  await store.mirror(fromX(LIMIT, Date.now()));
  await store.mirror(fromX(2, Date.now() + 86_400_000, 900));
  assert.equal(store.trimmed().count, 2);
  await store.clear();
  assert.equal(store.trimmed(), null);
});
