import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";
import { importSourceModule } from "./helpers/source-import.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

let browser;
let page;
let temp;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-f445-"));
  const entry = path.join(temp, "entry.ts");
  await writeFile(
    entry,
    [
      `export { vanishedPostFeature } from ${JSON.stringify(abs("src/features/library/vanished-post-feature.ts"))};`,
      `export { bookmarksFeature, getBookmarkStore, searchBookmarks } from ${JSON.stringify(abs("src/features/library/bookmarks-feature.ts"))};`,
      `export { exportFeature, getCheckpointStore, searchUnavailableCapturedPosts } from ${JSON.stringify(abs("src/features/export/export-feature.ts"))};`,
      `export { mountControlCenter } from ${JSON.stringify(abs("src/ui/control-center.ts"))};`,
      `export { DEFAULT_SETTINGS, cloneSettings } from ${JSON.stringify(abs("src/platform/settings.ts"))};`
    ].join("\n"),
    "utf8"
  );
  const bundle = path.join(temp, "bundle.js");
  await build({
    entryPoints: [entry],
    outfile: bundle,
    bundle: true,
    format: "iife",
    globalName: "AviaryF445",
    platform: "browser",
    target: "es2022",
    logLevel: "silent"
  });
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage();
  await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
  await page.addScriptTag({ path: bundle });
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

test("F445: BookmarkStore.markUnavailable patches safely without resurrecting deleted rows or overwriting concurrent edits", async () => {
  const { BookmarkStore, BOOKMARKS_KEY, isUnavailableBookmark, buildBookmarkExportArtifacts } =
    await importSourceModule("src/features/library/bookmarks.ts");
  const { CheckpointStore } = await importSourceModule("src/features/export/jobs.ts");

  const stored = new Map();
  const storage = {
    async get(key, fallback) {
      return stored.has(key) ? structuredClone(stored.get(key)) : structuredClone(fallback);
    },
    async set(key, value) {
      stored.set(key, structuredClone(value));
    },
    async remove(key) {
      stored.delete(key);
    }
  };

  // Seed two tabs with the same bookmark, plus a deleted bookmark and a duplicate tweetId row
  const tabA = new BookmarkStore(storage);
  const tabB = new BookmarkStore(storage);
  const bm1 = await tabA.upsert({
    tweetId: "1900000000000000020",
    handle: "alice",
    text: "Preserved post",
    url: "https://x.com/alice/status/1900000000000000020"
  });
  const bmDeleted = await tabA.upsert({
    tweetId: "1900000000000000022",
    handle: "carol",
    text: "Will be deleted in Tab A",
    url: "https://x.com/carol/status/1900000000000000022"
  });
  await tabB.load();

  // Tab A deletes bmDeleted and edits bm1's tags & notes while Tab B still holds stale copies
  await tabA.remove(bmDeleted.id);
  await tabA.update(bm1.id, { tags: ["important"], notes: "Tab A note" });
  // Inject a duplicate row for the same tweetId in storage to verify all matching rows get patched
  const rawState = stored.get(BOOKMARKS_KEY);
  rawState.entries.push({ ...structuredClone(rawState.entries[0]), id: "bm-dup-2" });
  stored.set(BOOKMARKS_KEY, rawState);

  // Tab B observes bmDeleted as unavailable: must NOT resurrect it!
  assert.equal(await tabB.markUnavailable("1900000000000000022", "2026-12-21T12:00:00.000Z"), false);
  assert.equal(tabB.findByTweetId("1900000000000000022"), null);

  // Tab B observes bm1 as unavailable: must preserve Tab A's tags/notes AND mark both duplicate rows!
  assert.equal(await tabB.markUnavailable("1900000000000000020", "2026-12-21T12:00:00.000Z"), true);
  assert.equal(await tabB.markUnavailable("1900000000000000020", "2026-12-21T12:00:10.000Z"), false);
  const matching = tabB.list().filter((e) => e.tweetId === "1900000000000000020");
  assert.equal(matching.length, 2);
  for (const row of matching) {
    assert.equal(isUnavailableBookmark(row), true);
    assert.deepEqual(row.tags, ["important"]);
    assert.equal(row.notes, "Tab A note");
  }

  // clearUnavailable clears all matching rows
  assert.equal(await tabB.clearUnavailable("1900000000000000020"), true);
  assert.equal(tabB.list().every((e) => !isUnavailableBookmark(e)), true);
  await tabB.markUnavailable("1900000000000000020", "2026-12-21T12:05:00.000Z");

  const artifacts = buildBookmarkExportArtifacts(tabB.list());
  const csv = new TextDecoder().decode(artifacts[1].data);
  assert.match(csv, /lastSeenUnavailableAt/);
  assert.match(csv, /2026-12-21T12:05:00\.000Z/);

  // CheckpointStore marks, lists, and clears unavailable records
  const checkpoints = new CheckpointStore(storage);
  await checkpoints.start("job-1", "bookmarks", ["json"], false);
  await checkpoints.append("job-1", [
    {
      tweetId: "1900000000000000025",
      handle: "dave",
      displayName: "Dave",
      text: "Captured export only",
      capturedAt: "2026-12-20T00:00:00.000Z",
      surface: "bookmarks",
      media: [],
      permalink: "https://x.com/dave/status/1900000000000000025"
    }
  ]);
  assert.equal(await checkpoints.markUnavailable("1900000000000000025", "2026-12-21T12:00:00.000Z"), 1);
  assert.equal(checkpoints.unavailableRecords().length, 1);
  assert.equal(await checkpoints.clearUnavailable("1900000000000000025"), 1);
  assert.equal(checkpoints.unavailableRecords().length, 0);
});

test("F445: core vanishedPostFeature works in lazy mode, prevents SPA 404->live false positives, and Saved posts filters both stores", async () => {
  const result = await page.evaluate(async () => {
    const networkCalls = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (...args) => {
      networkCalls.push(args[0]);
      return origFetch(...args);
    };
    const stored = new Map([
      [
        "aviary.library.bookmarks.v1",
        {
          entries: [
            {
              id: "bm-vanished",
              tweetId: "1900000000000000020",
              handle: "alice",
              text: "This bookmarked post vanished",
              url: "https://x.com/alice/status/1900000000000000020",
              tags: [],
              folder: null,
              remindAt: null,
              notes: "",
              capturedAt: "2026-12-20T00:00:00.000Z",
              updatedAt: "2026-12-20T00:00:00.000Z",
              source: "manual",
              sourceOperation: null
            },
            {
              id: "bm-live",
              tweetId: "1900000000000000021",
              handle: "bob",
              text: "This post is live",
              url: "https://x.com/bob/status/1900000000000000021",
              tags: [],
              folder: null,
              remindAt: null,
              notes: "",
              capturedAt: "2026-12-20T00:00:00.000Z",
              updatedAt: "2026-12-20T00:00:00.000Z",
              source: "manual",
              sourceOperation: null
            }
          ]
        }
      ],
      [
        "aviary.export.checkpoints.v1",
        {
          jobs: {
            "job-f445": {
              jobId: "job-f445",
              startedAt: "2026-12-20T00:00:00.000Z",
              surface: "home",
              recordCount: 1,
              done: true,
              formats: ["json"],
              preserveRawPayloads: false,
              status: "completed",
              progress: { completed: 1, total: 1 },
              updatedAt: "2026-12-20T00:00:00.000Z"
            }
          },
          records: {
            "job-f445": [
              {
                tweetId: "1900000000000000025",
                handle: "dave",
                displayName: "Dave",
                text: "Captured-only vanished post",
                capturedAt: "2026-12-20T00:00:00.000Z",
                surface: "home",
                media: [],
                permalink: "https://x.com/dave/status/1900000000000000025"
              }
            ]
          }
        }
      ]
    ]);
    const storage = {
      async get(key, fallback) {
        return stored.has(key) ? structuredClone(stored.get(key)) : structuredClone(fallback);
      },
      async set(key, value) {
        stored.set(key, structuredClone(value));
      },
      async remove(key) {
        stored.delete(key);
      }
    };
    const ctx = {
      settings: AviaryF445.cloneSettings(AviaryF445.DEFAULT_SETTINGS),
      route: { surface: "home", path: "/home", href: "https://x.com/home" },
      storage,
      auditLog: { async record() {} },
      limiter: { async waitForToken() {} },
      diagnostics: { info() {}, warn() {}, error() {} },
      requestApply() {}
    };

    try {
      // ONLY core vanishedPostFeature is initialized (simulating extension lazy mode before opening Control Center!)
      AviaryF445.vanishedPostFeature.init(ctx);

      // 1. Visit unavailable bookmarked post and wait past 350ms settle window
      document.body.innerHTML = `
        <main><div data-testid="primaryColumn">
          <div data-testid="error-detail"><span>Hmm...this page doesn't exist.</span></div>
        </div></main>
      `;
      ctx.route = { surface: "status", path: "/alice/status/1900000000000000020", href: "https://x.com/alice/status/1900000000000000020" };
      AviaryF445.vanishedPostFeature.apply(ctx, document);
      await new Promise((r) => setTimeout(r, 450));

      // 2. Visit unavailable captured-only post
      ctx.route = { surface: "status", path: "/dave/status/1900000000000000025", href: "https://x.com/dave/status/1900000000000000025" };
      AviaryF445.vanishedPostFeature.apply(ctx, document);
      await new Promise((r) => setTimeout(r, 450));

      // 3. SPA navigation directly from 404 page to live post 1900000000000000021 while stale error-detail is STILL mounted
      ctx.route = { surface: "status", path: "/bob/status/1900000000000000021", href: "https://x.com/bob/status/1900000000000000021" };
      AviaryF445.vanishedPostFeature.apply(ctx, document);
      // 80ms later (before settle finishes), X mounts the live tweet replacing error-detail
      await new Promise((r) => setTimeout(r, 80));
      document.body.innerHTML = `
        <main><div data-testid="primaryColumn">
          <article data-testid="tweet"><a href="/bob/status/1900000000000000021"><time>now</time></a></article>
        </div></main>
      `;
      AviaryF445.vanishedPostFeature.apply(ctx, document);
      await new Promise((r) => setTimeout(r, 420));

      // Now lazily initialize optional features and open Control Center
      await AviaryF445.bookmarksFeature.init(ctx);
      await AviaryF445.exportFeature.init(ctx);
      const bmStore = AviaryF445.getBookmarkStore();
      const cpStore = AviaryF445.getCheckpointStore();

      const panel = AviaryF445.mountControlCenter({
        settings: ctx.settings,
        onSave: async () => {},
        onError: () => {},
        getBookmarkStatus: () => ({ total: bmStore.size(), due: 0, tags: [], folders: [], mirrored: 0 }),
        searchBookmarks: (q) => AviaryF445.searchBookmarks(q),
        searchUnavailableCapturedPosts: (q) => AviaryF445.searchUnavailableCapturedPosts(q),
        updateBookmark: async () => {},
        removeBookmark: async () => true
      });
      await new Promise((r) => setTimeout(r, 30));
      const shadow = document.getElementById("av-control-center").shadowRoot;
      shadow.querySelector(".av-launcher")?.click();
      await new Promise((r) => setTimeout(r, 40));
      const savedNav = [...shadow.querySelectorAll("button")].find((b) => /Saved posts/i.test(b.textContent ?? ""));
      savedNav?.click();
      await new Promise((r) => setTimeout(r, 40));
      const beforeCount = shadow.querySelectorAll(".av-bookmark-hit").length;
      shadow.querySelector('input[aria-label="Only posts that are gone from X"]')?.click();
      await new Promise((r) => setTimeout(r, 40));
      const afterHits = [...shadow.querySelectorAll(".av-bookmark-hit")].map((el) => ({
        text: el.textContent,
        hasBadge: Boolean(el.querySelector('[data-av-unavailable="true"]'))
      }));

      panel.destroy();
      await AviaryF445.bookmarksFeature.destroy(ctx);
      await AviaryF445.exportFeature.destroy(ctx);
      AviaryF445.vanishedPostFeature.destroy(ctx);

      return {
        networkCalls,
        vanishedBmMarked: Boolean(bmStore.findByTweetId("1900000000000000020")?.lastSeenUnavailableAt),
        liveBmMarked: Boolean(bmStore.findByTweetId("1900000000000000021")?.lastSeenUnavailableAt),
        capturedMarked: Boolean(cpStore.records("job-f445")[0]?.lastSeenUnavailableAt),
        beforeCount,
        afterHits
      };
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  assert.deepEqual(result.networkCalls, [], "passive vanished-post observation must make zero network requests");
  assert.equal(result.vanishedBmMarked, true);
  assert.equal(result.liveBmMarked, false, "SPA navigation from 404 to live post must not falsely mark the live post");
  assert.equal(result.capturedMarked, true);
  assert.equal(result.beforeCount, 2);
  assert.equal(result.afterHits.length, 2, "Saved posts filter must surface both bookmarked and captured-only preserved deleted posts");
  assert.ok(result.afterHits.some((h) => /This bookmarked post vanished/.test(h.text) && h.hasBadge));
  assert.ok(result.afterHits.some((h) => /Captured-only vanished post/.test(h.text) && h.hasBadge));
});
