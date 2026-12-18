import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";

import { formatExport } from "../src/features/export/formatters.ts";
import { parseExportDate } from "../src/features/export/text-safety.ts";
import { buildExportViewer } from "../src/features/export/viewer.ts";
import { buildWarcArchive } from "../src/features/export/warc.ts";
import { buildStoreZip } from "../src/features/export/zip-store.ts";
import {
  ARCHIVE_IMPORT_JOBS_KEY,
  ARCHIVE_SOURCE_CHUNK_BYTES,
  ArchiveImportJobStore
} from "../src/features/library/archive-import-jobs.ts";
import { importOfficialArchive, importOfficialArchiveFromSource } from "../src/features/library/archive-import.ts";
import { parseCapturedBookmarks } from "../src/features/library/bookmark-capture.ts";
import { documentsFromArchiveLibrary, OfflineQueryIndex } from "../src/features/library/query-model.ts";
import { importScrollmarkBundle, previewScrollmarkBundle } from "../src/features/library/scrollmark-import.ts";

function memoryStorage() {
  const map = new Map();
  return {
    map,
    async get(key, fallback) {
      return map.has(key) ? structuredClone(map.get(key)) : fallback;
    },
    async set(key, value) {
      map.set(key, structuredClone(value));
    },
    async remove(key) {
      map.delete(key);
    }
  };
}

test("staged official archive import reads >3 MiB members without range error (F385)", async () => {
  const tweets = [];
  const filler = "x".repeat(400);
  // Build ~3.4 MiB of uncompressed stored tweets.js so entry read exceeds 3 MiB chunk boundary.
  for (let i = 0; i < 8_000; i += 1) {
    tweets.push({ tweet: { id_str: String(10000 + i), full_text: `post ${i} ${filler}`, created_at: "Mon Jan 01 00:00:00 +0000 2026" } });
  }
  const payload = `window.YTD.tweets.part0 = ${JSON.stringify(tweets)}`;
  const zipBytes = buildStoreZip([
    { filename: "data/tweets.js", data: new TextEncoder().encode(payload) }
  ]);
  assert.ok(zipBytes.byteLength > ARCHIVE_SOURCE_CHUNK_BYTES, "fixture must exceed 3 MiB chunk boundary");

  const storage = memoryStorage();
  const jobs = new ArchiveImportJobStore(storage);
  await jobs.load();
  const job = await jobs.start("archive.zip", zipBytes);
  const source = await jobs.sourceReader(job.jobId);
  assert.ok(source);

  const imported = await importOfficialArchiveFromSource(source);
  assert.deepEqual(imported.errors, []);
  assert.equal(imported.records.length, 8_000);
});

test("previewScrollmarkBundle reports accurate non-zero counts and ignores out-of-range observedAt (F386, F409)", async () => {
  const manifest = JSON.stringify({
    id: "bundle-1",
    title: "Test bundle",
    producer: { app: "scrollmark", appVersion: "1.0.0", schemaVersion: 1 }
  });
  const jsonl = [
    JSON.stringify({
      id: "101",
      kind: "tweet",
      observedAt: 1735689600000,
      data: { full_text: "First post", screen_name: "alice" },
      mediaRefs: [{ id: "m1", url: "https://pbs.twimg.com/media/abc.jpg" }]
    }),
    JSON.stringify({
      id: "102",
      kind: "tweet",
      observedAt: 1e20,
      data: { full_text: "Huge timestamp post", screen_name: "bob" }
    }),
    JSON.stringify({ id: "u1", kind: "user", data: { screen_name: "carol" } })
  ].join("\n");

  const bundleBytes = buildStoreZip([
    { filename: "manifest.json", data: new TextEncoder().encode(manifest) },
    { filename: "records/records.jsonl", data: new TextEncoder().encode(jsonl) }
  ]);

  const preview = await previewScrollmarkBundle(bundleBytes);
  assert.equal(preview.kind, "canonical-zip");
  assert.equal(preview.counts.posts, 2);
  assert.equal(preview.counts.records, 3);
  assert.equal(preview.counts.mediaReferences, 1);
  assert.equal(preview.counts.unknown, 1);

  const imported = await importScrollmarkBundle(bundleBytes);
  assert.equal(imported.records.length, 2);
  assert.equal(imported.records[0].createdAt, "2025-01-01T00:00:00.000Z");
  assert.equal(imported.records[1].createdAt, undefined);
});

test("archive import skips binary data/media/* files and queued jobs keep resumeOnBoot (F409)", async () => {
  const zipBytes = buildStoreZip([
    {
      filename: "data/tweets.js",
      data: new TextEncoder().encode(
        'window.YTD.tweets.part0 = [{"tweet":{"id_str":"1","full_text":"hi","created_at":"Mon Jan 01 00:00:00 +0000 2026"}}]'
      )
    },
    { filename: "data/media/1-photo.jpg", data: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]) }
  ]);
  const result = await importOfficialArchive(zipBytes);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.malformedFiles, []);
  assert.ok(result.skippedFiles.includes("data/media/1-photo.jpg"));

  const storage = memoryStorage();
  await storage.set(ARCHIVE_IMPORT_JOBS_KEY, {
    jobs: {
      "job-q": {
        jobId: "job-q",
        filename: "x.zip",
        sourceBytes: 100,
        status: "queued",
        filesParsed: 0,
        recordCount: 0,
        warningCount: 0,
        errorCount: 0,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        resumeOnBoot: true,
        source: "durable-chunks"
      }
    }
  });
  const store = new ArchiveImportJobStore(storage);
  await store.load();
  const job = store.get("job-q");
  assert.equal(job.status, "paused");
  assert.equal(job.resumeOnBoot, true);
});

test("OfflineQueryIndex keeps mutual follower/following distinct and bookmark-capture visits nested tweet_results once (F410)", () => {
  const docs = documentsFromArchiveLibrary({
    updatedAt: "2026-01-01T00:00:00.000Z",
    profile: null,
    followers: [{ id: "42", handle: "mutualuser", displayName: "Mutual", sourceFile: "data/follower.js" }],
    following: [{ id: "42", handle: "mutualuser", displayName: "Mutual", sourceFile: "data/following.js" }],
    directMessages: [],
    likes: [],
    lists: [],
    media: []
  });
  const index = new OfflineQueryIndex();
  index.rebuild(docs);
  const hits = index.search("mutualuser");
  assert.equal(hits.length, 2);
  assert.deepEqual(
    hits.map((h) => h.document.id).sort(),
    ["archive:follower:42", "archive:following:42"]
  );

  // Build deep nested tweet_results chain (16 levels) — exponential double-visiting would blow past MAX_NODES.
  let node = {
    rest_id: "999",
    core: { user_results: { result: { legacy: { screen_name: "leaf" } } } },
    legacy: { full_text: "deep leaf", created_at: "Mon Jan 01 00:00:00 +0000 2026" }
  };
  for (let depth = 0; depth < 16; depth += 1) {
    node = {
      rest_id: String(100 + depth),
      core: { user_results: { result: { legacy: { screen_name: `u${depth}` } } } },
      legacy: { full_text: `level ${depth}`, created_at: "Mon Jan 01 00:00:00 +0000 2026" },
      quoted_status_result: { tweet_results: { result: node } }
    };
  }
  const captured = parseCapturedBookmarks(
    JSON.stringify({ data: { bookmark_timeline_v2: { tweet_results: { result: node } } } }),
    "Bookmarks",
    "2026-12-18T00:00:00.000Z",
    "https://api.x.com/graphql/abc/Bookmarks"
  );
  assert.ok(captured.some((entry) => entry.tweetId === "999"), "leaf at depth 16 must be reached linearly");
});

test("parseExportDate produces strict ECMA-262 UTC dates, Markdown sanitizes URLs, and WARC counts selected records (F408, F413)", () => {
  assert.equal(parseExportDate("2026-08-11")?.toISOString(), "2026-08-11T00:00:00.000Z");
  assert.equal(parseExportDate("2026-08-11 09:15:00")?.toISOString(), "2026-08-11T09:15:00.000Z");

  const md = new TextDecoder().decode(
    formatExport("markdown", [
      {
        tweetId: "1",
        handle: "alice",
        displayName: "Alice",
        text: "hello",
        capturedAt: "2026-08-11T00:00:00.000Z",
        surface: "home",
        permalink: "javascript:alert(2)",
        media: [
          {
            kind: "photo",
            url: "javascript:alert(1)",
            capture: { status: "remote-reference", sourceUrl: "javascript:alert(1)" }
          },
          {
            kind: "photo",
            url: "https://example.com/a(1).jpg",
            capture: { status: "remote-reference", sourceUrl: "https://example.com/a(1).jpg" }
          }
        ]
      }
    ]).data
  );
  assert.ok(!md.includes("javascript:alert(1)"), "Markdown must not emit javascript: links");
  assert.ok(!md.includes("javascript:alert(2)"), "Markdown must not emit javascript: permalinks");
  assert.ok(md.includes("https://example.com/a%281%29.jpg"), "Markdown must percent-encode parentheses");

  const warc = buildWarcArchive(
    [
      { tweetId: "1", handle: "a", displayName: "A", text: "one", capturedAt: "2026-08-11T00:00:00.000Z", surface: "home", media: [], audience: "public" },
      { tweetId: "2", handle: "b", displayName: "B", text: "two", capturedAt: "2026-08-11T00:00:00.000Z", surface: "home", media: [], audience: "protected" }
    ],
    {
      audience: { includeProtected: false, includeUnknown: false },
      generatedAt: new Date("2026-08-11T00:00:00.000Z")
    }
  );
  const warcText = new TextDecoder().decode(warc.data);
  assert.ok(warcText.includes('"count":1'), "WARC metadata count must report selectedRecords.length, not unfiltered records.length");
});

test("Export Viewer sorts Thread view Oldest first, blocks ../packagePath, and renders <video controls> (F388, F413, F420)", async () => {
  const html = new TextDecoder().decode(
    buildExportViewer([
      {
        tweetId: "200",
        handle: "bob",
        displayName: "Bob",
        text: "Newer thread",
        capturedAt: "2026-09-01T12:00:00.000Z",
        surface: "home",
        audience: "public",
        media: [
          {
            kind: "video",
            type: "video/mp4",
            url: "https://video.twimg.com/clip.mp4",
            bytes: new Uint8Array([0, 0, 0, 1]),
            assetPath: "media/clip.mp4"
          },
          {
            kind: "photo",
            type: "image/jpeg",
            url: "https://pbs.twimg.com/bad.jpg",
            bytes: new Uint8Array([0xff, 0xd8]),
            assetPath: "../secret.jpg"
          }
        ]
      },
      {
        tweetId: "100",
        handle: "alice",
        displayName: "Alice",
        text: "Older thread",
        capturedAt: "2026-08-01T12:00:00.000Z",
        surface: "home",
        audience: "public",
        media: []
      }
    ])
  );

  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(html);
    await page.check("#thread");
    await page.selectOption("#sort", "oldest");
    const oldestOrder = await page.locator(".record-card .body").allTextContents();
    await page.selectOption("#sort", "newest");
    const newestOrder = await page.locator(".record-card .body").allTextContents();
    const videoSrc = await page.locator("video[controls]").first().getAttribute("src");
    const badHrefCount = await page.locator('a[href="../secret.jpg"], img[src="../secret.jpg"]').count();

    assert.deepEqual(oldestOrder, ["Older thread", "Newer thread"]);
    assert.deepEqual(newestOrder, ["Newer thread", "Older thread"]);
    assert.equal(videoSrc, "media/clip.mp4");
    assert.equal(badHrefCount, 0);
  } finally {
    await browser.close();
  }
});
