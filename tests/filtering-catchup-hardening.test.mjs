import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

import { buildCatchUpDigest, CatchUpStore } from "../src/features/filtering/catch-up.ts";
import { compileRules, evaluateRules } from "../src/features/filtering/rules.ts";
import { SeenPostStore } from "../src/features/filtering/seen-posts.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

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

test("SeenPostStore and CatchUpStore retain concurrent marks added during async flush (F406)", async () => {
  let releaseSeen = null;
  const seenBlocked = new Promise((r) => {
    releaseSeen = r;
  });
  const baseSeen = memoryStorage();
  let seenSetCalls = 0;
  const slowSeenStorage = {
    async get(key, fallback) {
      return baseSeen.get(key, fallback);
    },
    async set(key, value) {
      seenSetCalls += 1;
      if (seenSetCalls === 1) await seenBlocked;
      return baseSeen.set(key, value);
    },
    async remove(key) {
      return baseSeen.remove(key);
    }
  };

  const now = Date.now();
  const seen = new SeenPostStore(slowSeenStorage);
  await seen.load();
  seen.mark("1000000001", now);
  seen.flush(now);
  // Add a second mark while flush #1 is in flight.
  seen.mark("1000000002", now + 10);
  releaseSeen();
  await seen.settled();
  assert.equal(seen.has("1000000002"), true, "concurrent seen mark must remain in memory");
  seen.flush(now + 20);
  await seen.settled();

  const seenReloaded = new SeenPostStore(baseSeen);
  await seenReloaded.load();
  assert.equal(seenReloaded.has("1000000001"), true);
  assert.equal(seenReloaded.has("1000000002"), true, "concurrent seen mark must flush on follow-up flush");

  let releaseCatch = null;
  const catchBlocked = new Promise((r) => {
    releaseCatch = r;
  });
  const baseCatch = memoryStorage();
  let catchSetCalls = 0;
  const slowCatchStorage = {
    async get(key, fallback) {
      return baseCatch.get(key, fallback);
    },
    async set(key, value) {
      catchSetCalls += 1;
      if (catchSetCalls === 1) await catchBlocked;
      return baseCatch.set(key, value);
    },
    async remove(key) {
      return baseCatch.remove(key);
    }
  };

  const catchUp = new CatchUpStore(slowCatchStorage);
  await catchUp.load(now);
  catchUp.upsert({
    tweetId: "100",
    handle: "Alice",
    displayName: "Alice",
    text: "first",
    permalink: "https://x.com/Alice/status/100",
    articleUrl: null,
    capturedAt: new Date(now).toISOString(),
    seenAt: now,
    surface: "home",
    category: "original",
    filterReason: null,
    media: [],
    metrics: { replies: 0, likes: 1, reposts: 0 }
  });
  catchUp.flush(now);
  catchUp.upsert({
    tweetId: "200",
    handle: "Bob",
    displayName: "Bob",
    text: "second",
    permalink: "https://x.com/Bob/status/200",
    articleUrl: null,
    capturedAt: new Date(now + 10).toISOString(),
    seenAt: now + 10,
    surface: "home",
    category: "original",
    filterReason: null,
    media: [],
    metrics: { replies: 0, likes: 2, reposts: 0 }
  });
  releaseCatch();
  await catchUp.settled();
  assert.equal(catchUp.list().length, 2, "concurrent catch-up record must remain in memory");
  catchUp.flush(now + 20);
  await catchUp.settled();

  const catchReloaded = new CatchUpStore(baseCatch);
  await catchReloaded.load(now + 20);
  assert.equal(catchReloaded.list().length, 2);
});

test("Catch-Up author filter is case-insensitive, groupByAuthor groups contiguously, and text rules preserve leading @ (F407, F421)", () => {
  const now = 1_700_000_000_000;
  const mk = (id, handle, seenAt) => ({
    tweetId: id,
    handle,
    displayName: handle,
    text: `post ${id}`,
    permalink: `https://x.com/${handle}/status/${id}`,
    articleUrl: null,
    capturedAt: new Date(seenAt).toISOString(),
    seenAt,
    surface: "home",
    category: "original",
    filterReason: null,
    media: [],
    metrics: { replies: 0, likes: 0, reposts: 0 }
  });

  const entries = [
    mk("1", "Alice", now - 30_000),
    mk("2", "Bob", now - 20_000),
    mk("3", "alice", now - 10_000)
  ];

  const filtered = buildCatchUpDigest(entries, { now, windowHours: 1, author: "@ALICE" });
  assert.deepEqual(filtered.records.map((r) => r.tweetId), ["3", "1"]);

  const grouped = buildCatchUpDigest(entries, { now, windowHours: 1, sort: "newest", groupByAuthor: true });
  assert.deepEqual(
    grouped.records.map((r) => r.handle.toLowerCase()),
    ["alice", "alice", "bob"],
    "groupByAuthor must keep each author's records contiguous"
  );

  const parsed = compileRules(['text starts "@grok"']);
  assert.equal(parsed.errors.length, 0);
  const withAt = evaluateRules(
    {
      handle: "alice",
      text: "@grok explain this",
      hasMedia: false,
      hasVideo: false,
      hasPoll: false,
      hasLink: false,
      isVerified: false,
      links: []
    },
    parsed.rules
  );
  const withoutAt = evaluateRules(
    {
      handle: "alice",
      text: "grok explain this",
      hasMedia: false,
      hasVideo: false,
      hasPoll: false,
      hasLink: false,
      isVerified: false,
      links: []
    },
    parsed.rules
  );
  assert.equal(withAt, "hide");
  assert.equal(withoutAt, "show");
});

test("browser checks: Catch-Up metrics/video/focus, readingMarker idempotence, and structural dim with showReason=all (F387, F393, F394, F401, F421)", async () => {
  const temp = await mkdtemp(path.join(tmpdir(), "aviary-filter-hard-"));
  const entry = path.join(temp, "entry.ts");
  await writeFile(
    entry,
    [
      `export { seenPostsFeature, getCatchUpStore } from ${JSON.stringify(abs("src/features/filtering/seen-posts-feature.ts"))};`,
      `export { readingMarkerFeature } from ${JSON.stringify(abs("src/features/filtering/reading-marker-feature.ts"))};`,
      `export { filterEngineFeature } from ${JSON.stringify(abs("src/features/filtering/filter-engine.ts"))};`,
      `export { openCatchUpDigest } from ${JSON.stringify(abs("src/features/filtering/catch-up-ui.ts"))};`,
      `export { observeAddedElements } from ${JSON.stringify(abs("src/platform/observer.ts"))};`,
      `export { cloneSettings, DEFAULT_SETTINGS } from ${JSON.stringify(abs("src/platform/settings.ts"))};`
    ].join("\n"),
    "utf8"
  );
  const bundle = path.join(temp, "bundle.js");
  await build({
    entryPoints: [entry],
    outfile: bundle,
    bundle: true,
    format: "iife",
    globalName: "AviaryFilterHard",
    platform: "browser",
    target: "es2022",
    logLevel: "silent"
  });

  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 520, height: 700 } });
    await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
    await page.addScriptTag({ path: bundle });

    const result = await page.evaluate(async () => {
      const storeMap = new Map();
      const storage = {
        async get(k, f) {
          return storeMap.has(k) ? structuredClone(storeMap.get(k)) : f;
        },
        async set(k, v) {
          storeMap.set(k, structuredClone(v));
        },
        async remove(k) {
          storeMap.delete(k);
        }
      };

      // 1. F401: structural dim emitted alongside showReason: "all" + structural hide
      const filterSettings = AviaryFilterHard.cloneSettings(AviaryFilterHard.DEFAULT_SETTINGS);
      filterSettings.filter.enabled = true;
      filterSettings.filter.showReason = "all";
      filterSettings.filter.mediaTypes.video = true;
      filterSettings.filter.premiumRule = "dim";
      const filterCtx = {
        settings: filterSettings,
        route: { surface: "home", path: "/home" },
        storage,
        diagnostics: { info() {}, warn() {} }
      };
      AviaryFilterHard.filterEngineFeature.apply(filterCtx, document);
      const structuralStyle = document.getElementById("av-filter-engine")?.textContent ?? "";
      const hasDimOpacity = /:has\([^\n]*icon-verified[^\n]*\)\s*>\s*\*\s*\{\s*opacity:\s*0\.36/i.test(structuralStyle);
      AviaryFilterHard.filterEngineFeature.destroy(filterCtx);

      // 2. F387: seenPostsFeature reads English/Spanish/German/unlike/unretweet metrics accurately
      document.body.replaceChildren();
      const post = document.createElement("article");
      post.dataset.testid = "tweet";
      post.innerHTML =
        '<div data-testid="User-Name"><a href="/alice">@alice</a></div>' +
        '<a href="/alice/status/500"><time datetime="2026-12-18T10:00:00.000Z">1h</time></a>' +
        '<div data-testid="tweetText">hello</div>' +
        '<button data-testid="reply" aria-label="Replies: 4."></button>' +
        '<button data-testid="unlike" aria-label="12 Mögen"></button>' +
        '<button data-testid="unretweet" aria-label="12 Me gusta"></button>';
      document.body.append(post);
      const seenSettings = AviaryFilterHard.cloneSettings(AviaryFilterHard.DEFAULT_SETTINGS);
      seenSettings.filter.dimSeenPosts = true;
      const seenCtx = {
        settings: seenSettings,
        route: { surface: "status", path: "/alice/status/500" },
        storage,
        diagnostics: { info() {}, warn() {} }
      };
      await AviaryFilterHard.seenPostsFeature.init(seenCtx);
      AviaryFilterHard.seenPostsFeature.apply(seenCtx, document);
      const capturedMetrics = AviaryFilterHard.getCatchUpStore()?.list()[0]?.metrics ?? null;
      AviaryFilterHard.seenPostsFeature.destroy(seenCtx);

      // 3. F393: readingMarkerFeature + observeAddedElements does NOT loop or steal focus
      document.body.replaceChildren();
      const list = document.createElement("div");
      const mkArt = (id) => {
        const a = document.createElement("article");
        a.dataset.testid = "tweet";
        const link = document.createElement("a");
        link.href = `/alice/status/${id}`;
        link.append(document.createElement("time"));
        a.append(link);
        return a;
      };
      list.append(mkArt("200"), mkArt("100"));
      document.body.append(list);
      await storage.set("aviary.readingMarkers.v1", {
        version: 1,
        markers: { home: { lastReadId: "100", updatedAt: Date.now() } }
      });
      const markerSettings = AviaryFilterHard.cloneSettings(AviaryFilterHard.DEFAULT_SETTINGS);
      markerSettings.layout.readMarker = true;
      const markerCtx = {
        settings: markerSettings,
        route: { surface: "home", path: "/home" },
        storage,
        diagnostics: { info() {}, warn() {} }
      };
      await AviaryFilterHard.readingMarkerFeature.init(markerCtx);
      let observerCallbacks = 0;
      const stopObserver = AviaryFilterHard.observeAddedElements(document.body, (nodes) => {
        observerCallbacks += 1;
        AviaryFilterHard.readingMarkerFeature.apply(markerCtx, document, nodes);
      });
      AviaryFilterHard.readingMarkerFeature.apply(markerCtx, document);
      const markBtn = document.querySelector(".av-reading-mark-button");
      markBtn?.focus();
      await new Promise((r) => setTimeout(r, 380));
      const focusKept = document.activeElement === markBtn;
      // Also verify all-new timeline (firstOldIndex === -1) stays idempotent without throwing NotFoundError
      document.body.replaceChildren();
      const allNewList = document.createElement("div");
      allNewList.append(mkArt("300"), mkArt("200"));
      document.body.append(allNewList);
      await AviaryFilterHard.readingMarkerFeature.apply(markerCtx, document);
      const allNewSep1 = document.querySelector("[data-av-reading-separator]");
      await AviaryFilterHard.readingMarkerFeature.apply(markerCtx, document);
      const allNewSep2 = document.querySelector("[data-av-reading-separator]");
      const allNewIdempotent = Boolean(allNewSep1 && allNewSep1 === allNewSep2);
      stopObserver();
      AviaryFilterHard.readingMarkerFeature.destroy(markerCtx);

      // 4. F394 & F421: Catch-Up video preview renders <video controls>, keeps focus, and flex scroll fits dialog
      document.body.replaceChildren();
      const now = Date.now();
      AviaryFilterHard.openCatchUpDigest(
        { settings: seenSettings, route: { surface: "home", path: "/home" }, storage },
        [
          {
            tweetId: "900",
            handle: "alice",
            displayName: "Alice",
            text: "Video post",
            permalink: "https://x.com/alice/status/900",
            articleUrl: null,
            capturedAt: new Date(now - 5_000).toISOString(),
            seenAt: now - 5_000,
            surface: "home",
            category: "original",
            filterReason: null,
            media: [{ kind: "video", url: "https://video.twimg.com/v.mp4", poster: "https://pbs.twimg.com/p.jpg" }],
            metrics: { replies: 0, likes: 1, reposts: 0 }
          }
        ]
      );
      const dialog = document.querySelector(".av-catch-up-dialog");
      const previewBtn = dialog.querySelector(".av-catch-up-media-preview");
      previewBtn?.click();
      const video = dialog.querySelector("video[controls]");
      const videoPoster = video?.getAttribute("poster") ?? null;
      const videoFocused = document.activeElement === video;
      const dialogRect = dialog.getBoundingClientRect();
      const scrollerRect = dialog.querySelector(".av-catch-up-scroll").getBoundingClientRect();
      const scrollerFits = scrollerRect.bottom <= dialogRect.bottom + 1;
      dialog.close();

      return {
        hasDimOpacity,
        capturedMetrics,
        observerCallbacks,
        focusKept,
        allNewIdempotent,
        hasVideo: Boolean(video),
        videoPoster,
        videoFocused,
        scrollerFits
      };
    });

    assert.equal(result.hasDimOpacity, true, "structural dim CSS must still emit under showReason=all");
    assert.deepEqual(result.capturedMetrics, { replies: 4, likes: 12, reposts: 12 });
    assert.equal(result.observerCallbacks, 0, "reading separator must not trigger observer loop");
    assert.equal(result.focusKept, true, "focus on Mark as read must survive");
    assert.equal(result.allNewIdempotent, true, "all-new timeline separator must stay idempotent without throwing");
    assert.equal(result.hasVideo, true, "clicking Video preview must render <video controls>");
    assert.equal(result.videoPoster, "https://pbs.twimg.com/p.jpg");
    assert.equal(result.videoFocused, true, "focus must move to revealed video control");
    assert.equal(result.scrollerFits, true, "flex scroll area must not overflow Catch-Up dialog");
  } finally {
    await browser.close();
    await rm(temp, { recursive: true, force: true });
  }
});
