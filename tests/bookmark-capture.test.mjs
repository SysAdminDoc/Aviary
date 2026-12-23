import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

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
