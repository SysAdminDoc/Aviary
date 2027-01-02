import assert from "node:assert/strict";
import { test } from "node:test";
import { importSourceModule } from "./helpers/source-import.mjs";

const {
  joinBookmarkMediaRecords,
  packageLibraryMediaZip,
  LibraryMediaZipBlockedError
} = await importSourceModule("src/features/media/zip-batch.ts");
const { readStoreZip } = await importSourceModule("src/features/export/zip-reader.ts");

function makeRecord(tweetId, urls, extra = {}) {
  return {
    tweetId,
    handle: "alice",
    displayName: "Alice",
    text: `Post ${tweetId}`,
    capturedAt: "2027-01-02T10:00:00.000Z",
    createdAt: "2027-01-01T12:00:00.000Z",
    surface: "home",
    permalink: `https://x.com/alice/status/${tweetId}`,
    media: urls.map((url) => ({ kind: "photo", url })),
    ...extra
  };
}

function makeBookmark(tweetId, folder, folderAccount = "owner") {
  return {
    id: `bm:${tweetId}`,
    tweetId,
    handle: "alice",
    text: `Bookmarked ${tweetId}`,
    url: `https://x.com/alice/status/${tweetId}`,
    folder,
    folderAccount,
    tags: ["reading"],
    notes: "",
    capturedAt: "2027-01-02T10:00:00.000Z",
    updatedAt: "2027-01-02T10:00:00.000Z"
  };
}

test("F548: joins bookmarks to captured records by tweetId preserving folderAccount and packages a deterministic ZIP with failure manifest", async () => {
  const captured = [
    makeRecord("101", ["https://pbs.twimg.com/media/ok1.jpg", "https://pbs.twimg.com/media/gone404.jpg"]),
    makeRecord("102", ["https://pbs.twimg.com/media/ok2.png"])
  ];
  const bookmarks = [
    makeBookmark("101", "Recipes", "chef_account"),
    makeBookmark("102", "Recipes", "chef_account")
  ];

  const joined = joinBookmarkMediaRecords(bookmarks, captured);
  assert.equal(joined.length, 2);
  assert.equal(joined[0].folder, "Recipes");
  assert.equal(joined[0].folderAccount, "chef_account");

  let inFlight = 0;
  let peakConcurrency = 0;
  const fetchMedia = async (url) => {
    inFlight += 1;
    peakConcurrency = Math.max(peakConcurrency, inFlight);
    await new Promise((r) => setTimeout(r, 15));
    inFlight -= 1;
    if (url.includes("gone404")) {
      throw new Error("Media request failed with HTTP 404.");
    }
    const bytes = new TextEncoder().encode(`bytes:${url}`);
    return {
      sourceUrl: url,
      capturedAt: "2027-01-02T10:05:00.000Z",
      bytes,
      byteLength: bytes.byteLength,
      sha256: "0".repeat(64),
      contentType: url.endsWith(".png") ? "image/png" : "image/jpeg",
      httpStatus: 200,
      httpHeaders: {}
    };
  };

  const runOnce = () =>
    packageLibraryMediaZip({
      records: [],
      bookmarks,
      allCapturedRecords: captured,
      localOnly: false,
      offline: false,
      hasMediaHostAccess: true,
      concurrency: 2,
      generatedAt: "2027-01-02T12:00:00.000Z",
      fetchMedia
    });

  const first = await runOnce();
  const second = await runOnce();

  assert.ok(peakConcurrency <= 2, `concurrency exceeded bound: ${peakConcurrency}`);
  assert.equal(first.packagedCount, 2);
  assert.equal(first.failedCount, 1);
  assert.equal(first.cancelled, false);
  assert.deepEqual(first.zip, second.zip, "deterministic ZIP output must match byte-for-byte");

  const entries = await readStoreZip(first.zip);
  const names = entries.map((e) => e.filename);
  assert.ok(names.includes("manifest.json"));
  assert.ok(names.some((n) => n.startsWith("media/000001-photo.")));
  assert.ok(names.some((n) => n.startsWith("media/000002-photo.")));

  const manifestEntry = entries.find((e) => e.filename === "manifest.json");
  const manifest = JSON.parse(new TextDecoder().decode(manifestEntry.data));
  assert.equal(manifest.items.length, 2);
  assert.equal(manifest.items[0].folder, "Recipes");
  assert.equal(manifest.items[0].folderAccount, "chef_account");
  assert.equal(manifest.failures.length, 1);
  assert.equal(manifest.failures[0].httpStatus, 404);
  assert.equal(manifest.failures[0].folderAccount, "chef_account");
});

test("F548: enforces local-only, offline, media-host permission refusals, byte ceiling, and AbortSignal cancel", async () => {
  const captured = [
    makeRecord("201", ["https://pbs.twimg.com/media/a.jpg", "https://pbs.twimg.com/media/b.jpg"])
  ];

  await assert.rejects(
    () => packageLibraryMediaZip({ records: captured, localOnly: true }),
    (err) => err instanceof LibraryMediaZipBlockedError && err.reason === "local-only"
  );
  await assert.rejects(
    () => packageLibraryMediaZip({ records: captured, localOnly: false, offline: true }),
    (err) => err instanceof LibraryMediaZipBlockedError && err.reason === "offline"
  );
  await assert.rejects(
    () => packageLibraryMediaZip({ records: captured, localOnly: false, hasMediaHostAccess: false }),
    (err) => err instanceof LibraryMediaZipBlockedError && err.reason === "media-host-permission"
  );

  // Concrete byte ceiling skips items that exceed maxBytes and records them in manifest.failures
  const capped = await packageLibraryMediaZip({
    records: captured,
    localOnly: false,
    maxBytes: 12,
    concurrency: 1,
    generatedAt: "2027-01-02T12:00:00.000Z",
    fetchMedia: async (url) => ({
      sourceUrl: url,
      capturedAt: "2027-01-02T12:00:00.000Z",
      bytes: new Uint8Array(10),
      byteLength: 10,
      sha256: "0".repeat(64),
      contentType: "image/jpeg",
      httpStatus: 200,
      httpHeaders: {}
    })
  });
  assert.equal(capped.packagedCount, 1);
  assert.equal(capped.skippedOverLimitCount, 1);
  assert.equal(capped.manifest.failures[0].reason, "zip-byte-limit");

  // AbortSignal cancels cleanly
  const controller = new AbortController();
  const pending = packageLibraryMediaZip({
    records: captured,
    localOnly: false,
    signal: controller.signal,
    fetchMedia: async () =>
      new Promise((resolve) => {
        setTimeout(() => resolve({
          sourceUrl: "",
          capturedAt: "",
          bytes: new Uint8Array(4),
          byteLength: 4,
          sha256: "0".repeat(64),
          contentType: "image/jpeg",
          httpStatus: 200,
          httpHeaders: {}
        }), 2000);
      })
  });
  controller.abort();
  const aborted = await pending;
  assert.equal(aborted.cancelled, true);
  assert.equal(aborted.packagedCount, 0);
});
