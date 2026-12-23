import { importSourceModule } from "./helpers/source-import.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

/**
 * X is moving signed-in people to a rebuilt web client one country at a time, so both response
 * shapes are live at once. Each sample here is invented and describes the same post twice: once
 * with its text and date in `legacy`, once in `details`.
 */
const POST_ID = "1900000000000000101";
const CREATED = "2025-03-13T01:14:18.000Z";
const CREATED_MS = Date.parse(CREATED);
const LONG_TEXT = `${"A long post keeps going. ".repeat(40)}The last line.`;

const author = (id, handle, name) => ({
  __typename: "User",
  rest_id: id,
  core: { name, screen_name: handle },
  avatar: { image_url: "https://pbs.twimg.com/profile_images/1/a.jpg" }
});

const photo = (id) => ({
  type: "photo",
  id_str: `19000000000000009${id}`,
  media_url_https: `https://pbs.twimg.com/media/Invented${id}.jpg`,
  original_info: { width: 1200, height: 800 }
});

function oldPost({ id = POST_ID, text = "Hello & welcome", user = author("9001", "alice", "Alice"), parent, media = [], note, extra = {}, legacy = {} } = {}) {
  return {
    __typename: "Tweet",
    rest_id: id,
    core: { user_results: { result: user } },
    ...(note ? { note_tweet: { note_tweet_results: { result: { text: note } } } } : {}),
    legacy: {
      id_str: id,
      full_text: text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"),
      created_at: "Thu Mar 13 01:14:18 +0000 2025",
      conversation_id_str: parent ?? id,
      lang: "en",
      ...(parent ? { in_reply_to_status_id_str: parent } : {}),
      ...(media.length ? { extended_entities: { media } } : {}),
      ...legacy
    },
    ...extra
  };
}

function newPost({ id = POST_ID, text = "Hello & welcome", user = author("9001", "alice", "Alice"), parent, media = [], note, extra = {}, legacy = {}, details = {} } = {}) {
  return {
    __typename: "Tweet",
    rest_id: id,
    core: { user_results: { result: user } },
    details: { full_text: text, created_at_ms: CREATED_MS, display_text_range: [0, text.length], ...details },
    counts: { reply_count: 1, retweet_count: 2, favorite_count: 3 },
    legacy: { conversation_id_str: parent ?? id, lang: "en", entities: {}, ...legacy },
    media_entities2: media.map((entry) => ({ __typename: "ApiMediaEntity", ...entry })),
    views: { count: "120" },
    ...(parent ? { reply_to_results: { rest_id: parent } } : {}),
    ...(note ? { note_tweet: { note_tweet_results: { result: { text: note } } } } : {}),
    ...extra
  };
}

const timeline = (...posts) => JSON.stringify({
  data: { home: { timeline: { instructions: [{ entries: posts.map((result) => ({
    content: { content: { __typename: "TimelineTweet", tweet_results: { result } } }
  })) }] } } }
});

const thread = async (...posts) => {
  const { parseCapturedThreadRecords } = await importSourceModule("src/features/export/thread-capture.ts");
  return parseCapturedThreadRecords(timeline(...posts), "HomeTimeline", "2026-12-20T12:00:00Z");
};
const bookmarks = async (...posts) => {
  const { parseCapturedBookmarks } = await importSourceModule("src/features/library/bookmark-capture.ts");
  return parseCapturedBookmarks(timeline(...posts), "Bookmarks", "2026-12-20T12:00:00Z");
};

test("both X clients give the same captured post", async () => {
  const options = { parent: "1900000000000000100", media: [photo(1)] };
  const [before] = await thread(oldPost(options));
  const [after] = await thread(newPost(options));
  assert.equal(after.text, "Hello & welcome");
  assert.equal(after.createdAt, CREATED);
  assert.equal(after.parentId, "1900000000000000100");
  assert.equal(after.handle, "alice");
  assert.deepEqual(after, before);

  const { extractMediaMetadata } = await importSourceModule("src/platform/media-metadata.ts");
  const media = (post) => extractMediaMetadata(timeline(post));
  assert.equal(media(newPost(options)).length, 1);
  assert.deepEqual(media(newPost(options)), media(oldPost(options)));
});

test("both X clients give the same mirrored bookmark", async () => {
  const [before] = await bookmarks(oldPost());
  const [after] = await bookmarks(newPost());
  assert.equal(after.text, "Hello & welcome");
  assert.equal(after.handle, "alice");
  assert.deepEqual(after, before);
});

test("a long post keeps all of its text", async () => {
  assert.ok(LONG_TEXT.length > 1_000);
  const options = { text: `${LONG_TEXT.slice(0, 276)}…`, note: LONG_TEXT };
  for (const post of [oldPost(options), newPost(options)]) {
    assert.equal((await thread(post))[0].text, LONG_TEXT);
    assert.equal((await bookmarks(post))[0].text, LONG_TEXT);
  }
});

test("a post with no date takes the time held in its ID", async () => {
  const [post] = await thread(newPost({ details: { created_at_ms: undefined } }));
  const expected = new Date(Number(BigInt(POST_ID) >> 22n) + 1288834974657).toISOString();
  assert.equal(post.createdAt, expected);
  // IDs from before late 2010 count up from one and hold no time.
  const [early] = await thread(newPost({ id: "20", details: { created_at_ms: undefined } }));
  assert.equal(early.createdAt, undefined);
});

test("a repost is credited to the person who wrote it", async () => {
  const original = { id: "1900000000000000090", text: "The original", user: author("9002", "bob", "Bob"), media: [photo(2)] };
  const wrapper = { text: "RT @bob: The original" };
  const before = oldPost({ ...wrapper, legacy: { retweeted_status_result: { result: oldPost(original) } } });
  const after = newPost({ ...wrapper, legacy: { retweeted_status_results: { result: newPost(original) } } });
  const { extractMediaMetadata } = await importSourceModule("src/platform/media-metadata.ts");
  for (const post of [before, after]) {
    const saved = await bookmarks(post);
    assert.deepEqual(saved.map((entry) => [entry.tweetId, entry.handle, entry.text]), [[original.id, "bob", "The original"]]);
    const [media] = extractMediaMetadata(timeline(post));
    assert.equal(media.tweetId, original.id);
    assert.equal(media.authorHandle, "bob");
    assert.equal(media.repostTweetId, POST_ID);
    const captured = (await thread(post)).find((entry) => entry.tweetId === original.id);
    assert.equal(captured.handle, "bob");
    assert.equal(captured.text, "The original");
  }
});

test("posts quoted by a bookmark are not bookmarks", async () => {
  const quoted = { id: "1900000000000000080", text: "Quoted", user: author("9003", "carol", "Carol") };
  const nested = { id: "1900000000000000070", text: "Quoted by the quote", user: author("9004", "dave", "Dave") };
  const posts = (make, keys) => Array.from({ length: 20 }, (_, index) => make({
    id: `19000000000000002${String(index).padStart(2, "0")}`,
    ...(index < 2 ? { extra: keys(make) } : {})
  }));
  const oldKeys = (make) => ({ quoted_status_result: { result: make(quoted) } });
  const newKeys = (make) => ({
    quoted_tweet_results: { result: make({ ...quoted, id: `${quoted.id.slice(0, -1)}1` }) },
    nested_quoted_tweet_results: { result: make(nested) }
  });
  assert.equal((await bookmarks(...posts(oldPost, oldKeys))).length, 20);
  assert.equal((await bookmarks(...posts(newPost, newKeys))).length, 20);
});

test("seeing a post again fills in a blank or shortened copy and never blanks a full one", async () => {
  const { CheckpointStore } = await importSourceModule("src/features/export/jobs.ts");
  const values = new Map();
  const storage = {
    async get(key, fallback) { return values.has(key) ? structuredClone(values.get(key)) : fallback; },
    async set(key, value) { values.set(key, structuredClone(value)); }
  };
  const store = new CheckpointStore(storage);
  await store.start("capture-HomeTimeline", "capture", ["json"], true);
  const [full] = await thread(newPost({ text: "Opening line…", note: "Opening line, then the rest of it." }));
  const texts = () => store.records("capture-HomeTimeline").map((entry) => entry.text);

  await store.append("capture-HomeTimeline", [{ ...full, text: "" }]);
  assert.deepEqual(texts(), [""]);
  await store.append("capture-HomeTimeline", [{ ...full, text: "Opening line…" }]);
  assert.deepEqual(texts(), ["Opening line…"]);
  await store.append("capture-HomeTimeline", [full]);
  assert.deepEqual(texts(), [full.text]);
  await store.append("capture-HomeTimeline", [{ ...full, text: "" }, { ...full, text: "Opening line…" }]);
  assert.deepEqual(texts(), [full.text]);

  const reloaded = new CheckpointStore(storage);
  await reloaded.load();
  assert.deepEqual(reloaded.records("capture-HomeTimeline").map((entry) => entry.text), [full.text]);
});
