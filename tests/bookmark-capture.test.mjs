import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    async get(key, fallback) {
      return data.has(key) ? structuredClone(data.get(key)) : structuredClone(fallback);
    },
    async set(key, value) {
      data.set(key, structuredClone(value));
    },
    async remove(key) {
      data.delete(key);
    }
  };
}

const readFolderFixture = async () =>
  JSON.parse(await readFile(path.join(root, "tests/fixtures/bookmark-folders.json"), "utf8"));

async function loadBundle() {
  const temp = await mkdtemp(path.join(tmpdir(), "aviary-bookmark-capture-"));
  const entry = path.join(temp, "entry.ts");
  const output = path.join(temp, "module.mjs");
  await import("node:fs/promises").then(({ writeFile }) => writeFile(
    entry,
    [
      `export * from ${JSON.stringify(abs("src/features/library/bookmark-capture.ts"))};`,
      `export * from ${JSON.stringify(abs("src/features/library/bookmarks.ts"))};`
    ].join("\n"),
    "utf8"
  ));
  await build({
    entryPoints: [entry],
    outfile: output,
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    logLevel: "silent"
  });
  const module = await import(`${pathToFileURL(output).href}?v=${Date.now()}-${Math.random()}`);
  return { module, cleanup: () => rm(temp, { recursive: true, force: true }) };
}

test("bookmark parsing reads the July 2026 user shape and never stores a user as a bookmark", async () => {
  const { module, cleanup } = await loadBundle();
  try {
    // X dropped the user's legacy object; the handle is in `core`. A user result is `core` plus
    // `rest_id`, which must not become a bookmark under the user's id.
    const author = {
      __typename: "User",
      rest_id: "5005",
      core: { name: "Frank", screen_name: "Frank_X" },
      privacy: { protected: false }
    };
    const response = {
      data: { bookmark_timeline_v2: { timeline: { instructions: [{ entries: [{
        bookmark_created_at: "2026-09-01T08:00:00Z",
        content: { itemContent: { tweet_results: { result: {
          __typename: "Tweet",
          rest_id: "3001",
          core: { user_results: { result: author } },
          legacy: { id_str: "3001", full_text: "saved after the change", created_at: "Mon Sep 01 07:00:00 +0000 2026" }
        } } } }
      }] }] } } }
    };
    const records = module.parseCapturedBookmarks(
      JSON.stringify(response),
      "Bookmarks",
      "2026-09-01T08:05:00Z",
      "https://x.com/i/api/graphql/Bookmarks"
    );
    assert.deepEqual(records, [{
      tweetId: "3001",
      handle: "frank_x",
      text: "saved after the change",
      url: "https://x.com/frank_x/status/3001",
      capturedAt: "2026-09-01T08:00:00.000Z",
      dated: true,
      sourceOperation: "Bookmarks"
    }]);
  } finally {
    await cleanup();
  }
});

test("bookmark GraphQL parsing keeps only tweet records and never fetches media", async () => {
  const { module, cleanup } = await loadBundle();
  try {
    const response = {
      data: {
        bookmark_timeline_v2: {
          timeline: {
            instructions: [{
              entries: [{
                bookmark_created_at: "2026-08-21T12:34:56Z",
                content: {
                  itemContent: {
                    tweet_results: {
                      result: {
                        rest_id: "1001",
                        legacy: {
                          id_str: "1001",
                          full_text: "Saved from the bookmark feed",
                          created_at: "Thu Aug 21 10:00:00 +0000 2026"
                        },
                        core: {
                          user_results: {
                            result: { legacy: { screen_name: "Alice" } }
                          }
                        },
                        quoted_status_result: {
                          result: {
                            rest_id: "1001",
                            legacy: { id_str: "1001", full_text: "duplicate quote" }
                          }
                        }
                      }
                    }
                  }
                },
                media_only: {
                  rest_id: "1002",
                  legacy: { id_str: "1002", full_text: "" },
                  core: { user_results: { result: { legacy: { screen_name: "Bob" } } } }
                }
              }]
            }]
          }
        }
      }
    };
    const records = module.parseCapturedBookmarks(
      JSON.stringify(response),
      "Bookmarks",
      "2026-08-21T12:35:00Z",
      "https://x.com/i/api/graphql/Bookmarks"
    );
    assert.deepEqual(records, [
      {
        tweetId: "1001",
        handle: "alice",
        text: "Saved from the bookmark feed",
        url: "https://x.com/alice/status/1001",
        capturedAt: "2026-08-21T12:34:56.000Z",
        dated: true,
        sourceOperation: "Bookmarks"
      },
      {
        tweetId: "1002",
        handle: "bob",
        text: "",
        url: "https://x.com/bob/status/1002",
        capturedAt: "2026-08-21T12:34:56.000Z",
        dated: true,
        sourceOperation: "Bookmarks"
      }
    ]);
    assert.deepEqual(module.parseCapturedBookmarks("{}", "HomeTimeline", "2026-08-21T12:35:00Z"), []);

    const oversizedTimestamp = JSON.stringify({
      data: {
        bookmark_timeline: {
          entries: [{
            bookmark_created_at: 1e30,
            tweet_results: {
              result: {
                rest_id: "1003",
                legacy: { id_str: "1003", full_text: "still captured" },
                core: { user_results: { result: { legacy: { screen_name: "Carol" } } } }
              }
            }
          }]
        }
      }
    });
    const safe = module.parseCapturedBookmarks(oversizedTimestamp, "Bookmarks", "2026-08-21T12:35:00Z");
    assert.equal(safe[0]?.tweetId, "1003");
    assert.equal(safe[0]?.capturedAt, "2026-08-21T12:35:00.000Z");
  } finally {
    await cleanup();
  }
});

test("mirrored bookmarks preserve user metadata and export both formats", async () => {
  const { module, cleanup } = await loadBundle();
  try {
    const data = new Map();
    const storage = {
      async get(key, fallback) {
        return data.has(key) ? structuredClone(data.get(key)) : structuredClone(fallback);
      },
      async set(key, value) {
        data.set(key, structuredClone(value));
      },
      async remove(key) {
        data.delete(key);
      }
    };
    const store = new module.BookmarkStore(storage);
    await store.upsert({
      tweetId: "1001",
      handle: "alice",
      text: "manual copy",
      tags: ["reading"],
      folder: "later",
      notes: "keep this note"
    });
    const mirrored = await store.mirror([
      {
        tweetId: "1001",
        handle: "alice",
        text: "updated from X",
        url: "https://x.com/alice/status/1001",
        capturedAt: "2026-08-21T12:34:56Z",
        sourceOperation: "Bookmarks"
      },
      {
        tweetId: "1002",
        handle: "bob",
        text: "=|formula",
        capturedAt: "2026-08-21T12:35:56Z",
        sourceOperation: "BookmarkFolderTimeline"
      }
    ]);
    assert.equal(mirrored, 2);
    const entries = store.list();
    assert.equal(entries.length, 2);
    assert.deepEqual(entries.find((entry) => entry.tweetId === "1001"), {
      ...entries.find((entry) => entry.tweetId === "1001"),
      text: "updated from X",
      tags: ["reading"],
      folder: "later",
      notes: "keep this note",
      source: "captured",
      sourceOperation: "Bookmarks"
    });
    const artifacts = module.buildBookmarkExportArtifacts(entries);
    assert.equal(artifacts.length, 2);
    assert.match(new TextDecoder().decode(artifacts[0].data), /"count": 2/);
    assert.match(new TextDecoder().decode(artifacts[1].data), /sourceOperation/);
    assert.match(new TextDecoder().decode(artifacts[1].data), /'=\|formula/);
  } finally {
    await cleanup();
  }
});

test("posts from an X bookmark folder get its name, and a folder the user typed stays", async () => {
  const { module, cleanup } = await loadBundle();
  try {
    const fixture = await readFolderFixture();
    const folders = module.parseBookmarkFolders(JSON.stringify(fixture.foldersSlice), "BookmarkFoldersSlice");
    assert.deepEqual(folders, [
      { id: "1900000000000000301", name: "Field notes" },
      { id: "1900000000000000302", name: "Recipes" }
    ]);
    // Only the folder list names folders, and only a folder timeline's own request says which one.
    assert.deepEqual(module.parseBookmarkFolders(JSON.stringify(fixture.foldersSlice), "Bookmarks"), []);
    const folderId = module.bookmarkFolderIdFromUrl("BookmarkFolderTimeline", fixture.folderTimelineUrl);
    assert.equal(folderId, "1900000000000000301");
    assert.equal(module.bookmarkFolderIdFromUrl("Bookmarks", fixture.folderTimelineUrl), null);
    assert.equal(
      module.bookmarkFolderIdFromUrl("BookmarkFolderTimeline", "https://x.com/i/api/graphql/AviaryFixtureQuery/BookmarkFolderTimeline"),
      null
    );

    const store = new module.BookmarkStore(memoryStorage());
    const typed = await store.upsert({ tweetId: "1900000000000000202", folder: "Shorebird counts" });
    await store.nameXFolders("Fixture_Wren", folders);
    const posts = module.parseCapturedBookmarks(
      JSON.stringify(fixture.folderTimeline),
      "BookmarkFolderTimeline",
      "2026-12-21T10:00:00Z",
      fixture.folderTimelineUrl
    );
    assert.deepEqual(posts.map((post) => post.tweetId), ["1900000000000000202", "1900000000000000201"]);
    assert.equal(await store.mirror(posts.map((post) => ({ ...post, folderId, folderAccount: "fixture_wren" }))), 2);

    const named = store.findByTweetId("1900000000000000201");
    assert.equal(named.folder, "Field notes");
    assert.equal(named.folderAccount, "fixture_wren");
    assert.equal(named.folderId, "1900000000000000301");
    assert.equal(named.capturedAt, "2026-12-20T15:00:00.000Z");
    assert.equal(module.bookmarkFolderLabel(named), "Field notes (@fixture_wren)");

    const kept = store.findByTweetId("1900000000000000202");
    assert.equal(kept.id, typed.id);
    assert.equal(kept.folder, "Shorebird counts");
    assert.equal("folderAccount" in kept, false);
    assert.equal(kept.text, "A tally sheet for counting shorebirds");

    // Saving the editor with X's name still in it leaves the folder X's. Typing another makes it the user's.
    await store.update(named.id, { folder: "Field notes", notes: "north shore" });
    assert.equal(store.get(named.id).folderAccount, "fixture_wren");
    await store.update(named.id, { folder: "Tide pools" });
    assert.equal("folderAccount" in store.get(named.id), false);
    await store.mirror(posts.map((post) => ({ ...post, folderId, folderAccount: "fixture_wren" })));
    assert.equal(store.get(named.id).folder, "Tide pools");

    // One tab mirrors a folder's posts before any tab has read the folder list. Another tab, opened
    // before those posts arrived, reads the list, and the posts get their name all the same.
    const shared = memoryStorage();
    const listTab = new module.BookmarkStore(shared);
    await listTab.load();
    const timelineTab = new module.BookmarkStore(shared);
    await timelineTab.mirror(posts.map((post) => ({ ...post, folderId, folderAccount: "fixture_wren" })));
    assert.equal(timelineTab.findByTweetId("1900000000000000201").folder, null);
    assert.equal(await listTab.nameXFolders("fixture_wren", folders), 2);
    const reopened = new module.BookmarkStore(shared);
    await reopened.load();
    assert.equal(reopened.findByTweetId("1900000000000000201").folder, "Field notes");
  } finally {
    await cleanup();
  }
});

test("a same-named X folder from a second account stays separate, and old records still load", async () => {
  const { module, cleanup } = await loadBundle();
  try {
    const old = {
      id: "bm-1750000000000-1-abc",
      tweetId: "1900000000000000209",
      handle: "fixture_heron",
      text: "saved before folders were read",
      url: "https://x.com/fixture_heron/status/1900000000000000209",
      tags: [],
      folder: "Field notes",
      remindAt: null,
      notes: "",
      capturedAt: "2026-06-01T12:00:00.000Z",
      updatedAt: "2026-06-01T12:00:00.000Z",
      source: "manual",
      sourceOperation: null
    };
    const storage = memoryStorage({ [module.BOOKMARKS_KEY]: { entries: [old] } });
    const store = new module.BookmarkStore(storage);
    await store.load();
    assert.deepEqual(store.get(old.id), { ...old, lastSeenUnavailableAt: null });

    const post = (tweetId, handle) => ({
      tweetId,
      handle,
      text: `post ${tweetId}`,
      capturedAt: "2026-12-20T15:00:00.000Z",
      dated: true,
      sourceOperation: "BookmarkFolderTimeline"
    });
    await store.nameXFolders("fixture_wren", [{ id: "1900000000000000301", name: "Field notes" }]);
    await store.mirror([{ ...post("1900000000000000201", "fixture_plover"), folderId: "1900000000000000301", folderAccount: "fixture_wren" }]);
    // The second account's folder posts arrive before its folder list, and the list names them after.
    await store.mirror([{ ...post("1900000000000000203", "fixture_gull"), folderId: "1900000000000000311", folderAccount: "fixture_tern" }]);
    assert.equal(store.findByTweetId("1900000000000000203").folder, null);
    assert.equal(await store.nameXFolders("fixture_tern", [{ id: "1900000000000000311", name: "Field notes" }]), 1);
    assert.equal(store.findByTweetId("1900000000000000203").folder, "Field notes");

    assert.deepEqual(store.folders(), ["Field notes", "Field notes (@fixture_tern)", "Field notes (@fixture_wren)"]);
    const reloaded = new module.BookmarkStore(storage);
    await reloaded.load();
    assert.equal(reloaded.findByTweetId("1900000000000000203").folderAccount, "fixture_tern");
    assert.equal(reloaded.findByTweetId("1900000000000000201").folderId, "1900000000000000301");

    const [html, raindrop] = module.buildBookmarkManagerArtifacts(reloaded.list(), "2026-12-21T10:00:00.000Z")
      .map((artifact) => new TextDecoder().decode(artifact.data));
    assert.deepEqual(
      [...html.matchAll(/<H3>([^<]+)<\/H3>/g)].map((match) => match[1]),
      ["Field notes", "Field notes (@fixture_tern)", "Field notes (@fixture_wren)"]
    );
    assert.match(raindrop, /,Field notes \(@fixture_tern\),/);
    const csv = new TextDecoder().decode(module.buildBookmarkExportArtifacts(reloaded.list())[1].data).split("\n");
    assert.match(csv[0], /,folderAccount,folderId$/);
    assert.ok(csv.some((line) => line.endsWith(",fixture_tern,1900000000000000311")));
  } finally {
    await cleanup();
  }
});
