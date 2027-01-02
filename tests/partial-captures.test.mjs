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
const id = (n) => String(1900000000000000500n + BigInt(n));
const AT = "2026-12-20T12:00:00.000Z";

const user = {
  __typename: "User",
  rest_id: "9001",
  core: { name: "Alice", screen_name: "alice" }
};

/** A post in the rebuilt client's shape. `details: null` stands for a field X has moved again. */
const post = (n, { text, media = [], note, noText = false } = {}) => ({
  __typename: "Tweet",
  rest_id: id(n),
  core: { user_results: { result: user } },
  details: { created_at_ms: Date.parse(AT) + n * 1000, ...(noText ? {} : { full_text: text ?? `post ${n}` }) },
  legacy: { conversation_id_str: id(n), lang: "en", entities: {} },
  ...(media.length ? { media_entities2: media } : {}),
  ...(note ? { note_tweet: note } : {})
});

const timeline = (posts) => JSON.stringify({
  data: { home: { timeline: { instructions: [{ entries: posts.map((result) => ({
    content: { content: { __typename: "TimelineTweet", tweet_results: { result } } }
  })) }] } } }
});

const record = (n, extra = {}) => ({
  tweetId: id(n),
  handle: "alice",
  displayName: "Alice",
  text: `post ${n}`,
  capturedAt: new Date(Date.parse(AT) + n * 1000).toISOString(),
  surface: "home",
  media: [],
  permalink: `https://x.com/alice/status/${id(n)}`,
  createdAt: AT,
  ...extra
});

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

const { parseCapturedThreadRecords } = await importSourceModule("src/features/export/thread-capture.ts");
const { captureHealth } = await importSourceModule("src/features/export/capture-health.ts");
const { CheckpointStore } = await importSourceModule("src/features/export/jobs.ts");
const { reconstructExportOrder } = await importSourceModule("src/features/export/thread-reconstruction.ts");
const { BookmarkStore, BOOKMARKS_KEY } = await importSourceModule("src/features/library/bookmarks.ts");
const { formatExport } = await importSourceModule("src/features/export/formatters.ts");

test("a captured post says when its text is missing or only the opening", () => {
  const states = parseCapturedThreadRecords(timeline([
    post(1),
    post(2, { noText: true }),
    post(3, { text: "" }),
    post(4, { noText: true, media: [{ __typename: "ApiMediaEntity", type: "photo" }] }),
    post(5, { text: "The opening of a long", note: { note_tweet_results: { result: { body: "moved" } } } }),
    post(6, { text: "The opening of a long", note: { note_tweet_results: { result: { text: "The opening of a long post, all of it" } } } })
  ]), "HomeTimeline", AT).map((entry) => [entry.tweetId, entry.textState ?? "whole"]);
  assert.deepEqual(states, [
    [id(1), "whole"],
    [id(2), "missing"],
    [id(3), "whole"],
    [id(4), "whole"],
    [id(5), "shortened"],
    [id(6), "whole"]
  ], "an empty text X did send, and a photo with no words, are complete posts");
});

test("capture health counts the newest 100 posts and leaves imports out", () => {
  const records = [
    ...Array.from({ length: 30 }, (_, n) => record(n, { text: "", textState: "missing" })),
    ...Array.from({ length: 96 }, (_, n) => record(100 + n)),
    record(300, { textState: "shortened" }),
    record(301, { text: "", textState: "missing" }),
    record(302, { createdAt: null }),
    record(303, { archiveVintage: "current", createdAt: null }),
    // The raw response kept beside the posts isn't a post.
    { ...record(304), tweetId: null, text: "{}" }
  ];
  assert.deepEqual(captureHealth(records), { checked: 100, noText: 2, noDate: 1, shortened: 1 });
  // The same post kept by two exports is one post, and its best copy is the one that counts.
  assert.deepEqual(
    captureHealth([record(1, { text: "post", textState: "shortened" }), record(1)]),
    { checked: 1, noText: 0, noDate: 0, shortened: 0 }
  );
  assert.deepEqual(captureHealth([]), { checked: 0, noText: 0, noDate: 0, shortened: 0 });
});

test("the full text takes the place of a cut-off copy and keeps what that copy had", async () => {
  const photo = { kind: "photo", url: "https://pbs.twimg.com/media/InventedA.jpg", type: "jpg" };
  const store = new CheckpointStore(memoryStorage());
  await store.load();
  await store.start("job", "home", ["json"], false);
  // The page expands links that X's own data leaves short, so the opening isn't always a prefix.
  await store.append("job", [record(1, { text: "Read example.com/long and", textState: "shortened", media: [photo] })]);
  await store.append("job", [record(1, { text: "Read https://t.co/abc and then the rest of it" })]);
  let [held, ...others] = store.records("job");
  assert.equal(others.length, 0);
  assert.equal(held.text, "Read https://t.co/abc and then the rest of it");
  assert.equal(held.textState, undefined);
  assert.deepEqual(held.media.map((entry) => entry.url), [photo.url], "the photo was only on the first copy");

  await store.append("job", [record(1, { text: "Read example.com/long and so", textState: "shortened" })]);
  [held, ...others] = store.records("job");
  assert.equal(others.length, 0, "a cut-off copy never joins the full one");
  assert.equal(held.text, "Read https://t.co/abc and then the rest of it");
});

test("a post an earlier version saved without its emoji is completed, not saved twice", async () => {
  const rocket = String.fromCodePoint(0x1f680);
  const flag = String.fromCodePoint(0x1f1eb, 0x1f1f7);
  const keycap = `1${String.fromCodePoint(0xfe0f, 0x20e3)}`;
  for (const [saved, seen] of [
    ["to the moon  now", `to the moon ${rocket} now`],
    ["to the moonnow", `to the moon${rocket}now`],
    [" first", `${keycap} first ${flag}`]
  ]) {
    for (const [first, second] of [[saved, seen], [seen, saved]]) {
      const store = new CheckpointStore(memoryStorage());
      await store.load();
      await store.start("job", "home", ["json"], false);
      await store.append("job", [record(1, { text: first })]);
      await store.append("job", [record(1, { text: second })]);
      assert.deepEqual(store.allRecords().map(({ text }) => text), [seen]);
    }
  }
  // Other words are another version of the post, and both stay.
  const store = new CheckpointStore(memoryStorage());
  await store.load();
  await store.start("job", "home", ["json"], false);
  await store.append("job", [record(1, { text: "to the moon" })]);
  await store.append("job", [record(1, { text: `to the moon ${rocket} today` })]);
  assert.equal(store.allRecords().length, 2);
});

test("copies from two exports merge into the full text whichever comes first", () => {
  const cut = record(1, { text: "A much longer looking opening that the page cut off", textState: "shortened" });
  const full = record(1, { text: "A much longer https://t.co/x" });
  for (const order of [[cut, full], [full, cut]]) {
    const [merged] = reconstructExportOrder(order);
    assert.equal(merged.text, full.text);
    assert.equal(merged.textState, undefined);
  }
  const [stillCut] = reconstructExportOrder([record(1, { text: "", textState: "missing" }), cut]);
  assert.equal(stillCut.textState, "shortened");
});

test("a cut-off save is marked, and the mark goes when the full text arrives", async () => {
  const storage = memoryStorage();
  const store = new BookmarkStore(storage);
  const saved = await store.upsert({ tweetId: id(1), handle: "alice", text: "The opening", shortened: true, notes: "mine" });
  assert.equal(saved.shortened, true);
  await store.upsert({ tweetId: id(2), handle: "alice", text: "Whole" });
  assert.ok(!("shortened" in store.findByTweetId(id(2))), "a whole save carries no mark");

  const reopened = new BookmarkStore(storage);
  await reopened.load();
  assert.equal(reopened.findByTweetId(id(1)).shortened, true);

  assert.equal(await reopened.completeText([{ tweetId: id(2), text: "Something else entirely" }]), 0);
  assert.equal(reopened.findByTweetId(id(2)).text, "Whole", "a whole save is never rewritten");
  assert.equal(await reopened.completeText([{ tweetId: id(1), text: "" }]), 0);
  assert.equal(await reopened.completeText([{ tweetId: id(1), text: "The opening and everything after it" }]), 1);
  const completed = storage.raw.get(BOOKMARKS_KEY).entries.find((entry) => entry.tweetId === id(1));
  assert.equal(completed.text, "The opening and everything after it");
  assert.ok(!("shortened" in completed));
  assert.equal(completed.notes, "mine");
});

test("mirroring your bookmarks never swaps a full text for a cut-off one", async () => {
  const store = new BookmarkStore(memoryStorage());
  const later = "2026-12-21T12:00:00.000Z";
  await store.mirror([{ tweetId: id(1), text: "Everything the post says", capturedAt: AT }]);
  await store.mirror([{ tweetId: id(1), text: "Everything", shortened: true, capturedAt: later }]);
  assert.equal(store.findByTweetId(id(1)).text, "Everything the post says");
  assert.ok(!store.findByTweetId(id(1)).shortened);

  await store.mirror([{ tweetId: id(2), text: "Only the", shortened: true, capturedAt: AT }]);
  assert.equal(store.findByTweetId(id(2)).shortened, true);
  await store.mirror([{ tweetId: id(2), text: "Only the start was here", capturedAt: later }]);
  assert.equal(store.findByTweetId(id(2)).text, "Only the start was here");
  assert.ok(!store.findByTweetId(id(2)).shortened);
});

test("exported files say which posts are cut off or couldn't be read", () => {
  const records = [record(1), record(2, { textState: "shortened" }), record(3, { text: "", textState: "missing" })];
  const text = (format, options) => new TextDecoder().decode(formatExport(format, records, options).data);
  // Read by position: later columns were added after this one.
  const [header, whole, cut] = text("csv").trim().split("\n").map((line) => line.split(","));
  const column = header.indexOf("textState");
  assert.equal(whole.at(column - header.length), "", "a complete post leaves the column empty");
  assert.equal(cut.at(column - header.length), "shortened");
  for (const format of ["html", "markdown"]) {
    const label = text(format).match(/Only the opening was saved\. Open the post on X for the rest\./g) ?? [];
    assert.equal(label.length, 1, `${format} labels the one shortened post`);
    assert.equal(text(format).split(/Aviary couldn(?:'|&#39;)t read this post/).length, 2, `${format} explains the one empty post`);
    assert.doesNotMatch(text(format, { locale: "de" }), /Only the opening was saved|Aviary couldn/);
  }
  assert.match(text("json"), /"textState": "shortened"/);
});

/* The rest runs on a page, because that's where "Show more" is. */
let browser;
let page;
let temp;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-partial-captures-"));
  const entry = path.join(temp, "entry.ts");
  const abs = (file) => JSON.stringify(path.resolve(root, file).replace(/\\/g, "/"));
  await writeFile(
    entry,
    [
      `export { controlCenterFeature } from ${abs("src/features/core/control-center.ts")};`,
      `export { exportFeature, getCheckpointStore } from ${abs("src/features/export/export-feature.ts")};`,
      `export { collectExportRecords } from ${abs("src/features/export/collector.ts")};`,
      `export { networkCaptureFeature } from ${abs("src/features/export/network-capture.ts")};`,
      `export { bookmarksFeature, getBookmarks } from ${abs("src/features/library/bookmarks-feature.ts")};`,
      `export { DEFAULT_SETTINGS, cloneSettings } from ${abs("src/platform/settings.ts")};`
    ].join("\n"),
    "utf8"
  );
  const bundle = path.join(temp, "bundle.js");
  await build({
    entryPoints: [entry],
    outfile: bundle,
    bundle: true,
    format: "iife",
    globalName: "Aviary",
    platform: "browser",
    target: "es2022",
    logLevel: "silent"
  });
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
  await page.addScriptTag({ path: bundle });
  await page.evaluate(() => {
    window.settle = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));
    window.toast = () => document.getElementById("av-feature-toast")?.shadowRoot?.textContent ?? "";
    window.article = ({ id, text, more = "", quote = "", media = "" }) => `
      <article data-testid="tweet">
        <div data-testid="User-Name"><a href="/alice">Alice</a><a href="/alice">@alice</a>
          <a href="/alice/status/${id}"><time datetime="2026-12-19T08:30:00.000Z">Dec 19</time></a></div>
        ${text === null ? "" : `<div data-testid="tweetText">${text}</div>`}${more}${media}${quote}
        <div role="group"><button data-testid="reply">Reply</button><button data-testid="like">Like</button></div>
      </article>`;
    window.makeCtx = (audit = []) => {
      const settings = Aviary.cloneSettings(Aviary.DEFAULT_SETTINGS);
      settings.i18n.locale = "en";
      settings.export.autoDiscoverQueryIds = false;
      const values = new Map();
      const handlers = new Set();
      const ctx = {
        settings,
        values,
        audit,
        route: { surface: "home", path: "/home", href: "https://x.com/home" },
        storage: {
          async get(key, fallback) {
            return structuredClone(values.has(key) ? values.get(key) : fallback);
          },
          async set(key, value) {
            values.set(key, structuredClone(value));
          },
          async remove(key) {
            values.delete(key);
          }
        },
        auditLog: {
          snapshot: () => ({ entries: [...audit] }),
          size: () => audit.length,
          async clear() {},
          async record(action) {
            audit.push({ at: new Date().toISOString(), action });
          }
        },
        diagnostics: { info() {}, warn() {}, error() {} },
        pageBridge: {
          on: (_kind, handler) => handlers.add(handler),
          off: (_kind, handler) => handlers.delete(handler),
          status: () => "ready",
          reason: () => ""
        },
        emit(body) {
          for (const handler of handlers) {
            handler({
              url: "https://x.com/i/api/graphql/abc/HomeTimeline",
              operation: "HomeTimeline",
              status: 200,
              bytes: body.length,
              at: new Date().toISOString(),
              body
            });
          }
        },
        requestApply() {},
        async saveSettings() {}
      };
      return ctx;
    };
  });
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

test("reading the page notices a post that stops at Show more", async () => {
  const result = await page.evaluate(() => {
    const more = '<button type="button">Show more</button>';
    const quoted = `<div role="link" tabindex="0"><div data-testid="User-Name">Bob @bob</div>
      <div data-testid="tweetText">Quoted</div>${more}</div>`;
    document.body.innerHTML = [
      window.article({ id: "1900000000000000601", text: "Whole" }),
      window.article({ id: "1900000000000000602", text: "Cut", more }),
      // A language Aviary has no label for still has X's own marker.
      window.article({ id: "1900000000000000603", text: "Cut", more: '<button type="button" data-testid="tweet-text-show-more-link">Vis mer</button>' }),
      window.article({ id: "1900000000000000604", text: "Whole, quoting a long one", quote: quoted }),
      window.article({ id: "1900000000000000605", text: null }),
      window.article({ id: "1900000000000000606", text: null, media: '<div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/InventedB?format=jpg&name=small"></div>' })
    ].join("");
    return Aviary.collectExportRecords(document, "home").map((entry) => [entry.textState ?? "whole", entry.createdAt]);
  });
  assert.deepEqual(result.map(([state]) => state), ["whole", "shortened", "shortened", "whole", "missing", "whole"]);
  assert.ok(result.every(([, createdAt]) => createdAt === "2026-12-19T08:30:00.000Z"), "the page shows the date, so keep it");
});

test("saving a cut-off post says so and finishes the save when the rest appears", async () => {
  const result = await page.evaluate(async () => {
    document.body.innerHTML = window.article({
      id: "1900000000000000611",
      text: "<span>The opening</span>",
      more: '<button type="button" id="more">Show more</button>'
    });
    const ctx = window.makeCtx();
    await Aviary.bookmarksFeature.init(ctx);
    document.querySelector("[data-av-local-bookmark]").click();
    await window.settle();
    const first = { toast: window.toast(), saved: Aviary.getBookmarks()[0] };

    // X swaps the text in place, inside an article Aviary has already handled.
    document.getElementById("more").remove();
    const span = document.createElement("span");
    span.textContent = "The opening and everything after it";
    document.querySelector('[data-testid="tweetText"]').replaceChildren(span);
    Aviary.bookmarksFeature.apply(ctx, document, [span]);
    await window.settle();
    const second = Aviary.getBookmarks()[0];
    const button = document.querySelector("[data-av-local-bookmark]").textContent;
    Aviary.bookmarksFeature.destroy(ctx);
    return { first, second, button };
  });
  assert.equal(result.first.saved.shortened, true);
  assert.match(result.first.toast, /Saved the part you can see/);
  assert.equal(result.second.text, "The opening and everything after it");
  assert.ok(!result.second.shortened);
  assert.equal(result.button, "Saved locally");
});

test("one notice says X's data may have changed, and a later visit doesn't repeat it", async () => {
  const blank = timeline(Array.from({ length: 21 }, (_, n) => post(n, { noText: n % 10 !== 0 })));
  const healthy = timeline(Array.from({ length: 40 }, (_, n) => post(100 + n, { noText: n % 4 === 0 })));
  const run = (bodies, notedAt) => page.evaluate(async ({ bodies, notedAt }) => {
    document.getElementById("av-feature-toast")?.remove();
    const ctx = window.makeCtx([]);
    // The action log keeps only its newest entries, and it can be switched off.
    ctx.auditLog.snapshot = () => ({ entries: [] });
    if (notedAt) await ctx.storage.set("aviary.capture.textNoticeAt", notedAt);
    ctx.settings.export.preserveRawPayloads = true;
    await Aviary.exportFeature.init(ctx);
    await Aviary.networkCaptureFeature.init(ctx);
    const seen = [];
    for (const body of bodies) {
      ctx.emit(body);
      await window.settle(80);
      seen.push(window.toast());
      document.getElementById("av-feature-toast")?.remove();
    }
    await Aviary.networkCaptureFeature.destroy(ctx);
    await Aviary.exportFeature.destroy(ctx);
    return { seen, audit: ctx.audit.filter((entry) => entry.action === "capture.textMissing").length };
  }, { bodies, notedAt });

  const first = await run([blank, blank]);
  assert.match(first.seen[0], /X may have changed its data/);
  assert.equal(first.seen[1], "", "the same news twice is nagging");
  assert.equal(first.audit, 1);
  const again = await run([blank], new Date().toISOString());
  assert.equal(again.seen[0], "", "every page load on X starts a new session");
  assert.equal(again.audit, 0);
  const lastMonth = await run([blank], new Date(Date.now() - 30 * 86_400_000).toISOString());
  assert.match(lastMonth.seen[0], /X may have changed its data/);
  const fine = await run([healthy]);
  assert.equal(fine.seen[0], "", "a quarter without text is ordinary");
});

test("the export page shows how complete the latest captures are", async () => {
  const rowText = (records) => page.evaluate(async (records) => {
    document.body.innerHTML = "";
    const ctx = window.makeCtx();
    await Aviary.exportFeature.init(ctx);
    const store = Aviary.getCheckpointStore();
    await store.start("job", "home", ["json"], false);
    await store.append("job", records);
    await Aviary.controlCenterFeature.init(ctx);
    const shadow = document.getElementById("av-control-center").shadowRoot;
    shadow.querySelector(".av-launcher").click();
    shadow.querySelector('.av-nav-item[data-av-section="export"]').click();
    const text = shadow.querySelector('[data-av-label="Latest captures"]')?.textContent ?? "";
    await Aviary.controlCenterFeature.destroy(ctx);
    await Aviary.exportFeature.destroy(ctx);
    return text;
  }, records);
  assert.match(
    await rowText([record(1), record(2, { text: "", textState: "missing" }), record(3, { textState: "shortened" }), record(4, { createdAt: null })]),
    /4 posts checked · 1 without text · 1 without a date · 1 cut off/
  );
  assert.match(await rowText([record(1), record(2)]), /2 posts checked · all complete/);
});

test("a folder list that arrives as capture is switched off is never kept", async () => {
  const { readFile } = await import("node:fs/promises");
  const fixture = JSON.parse(await readFile(path.join(root, "tests/fixtures/bookmark-folders.json"), "utf8"));
  const result = await page.evaluate(async (body) => {
    // No side navigation, so the folder list waits for the signed-in account.
    document.body.innerHTML = "";
    const ctx = window.makeCtx([]);
    let deliver;
    ctx.pageBridge = { on: (_kind, handler) => { deliver = handler; }, off() {}, status: () => "ready", reason: () => "" };
    ctx.settings.export.preserveRawPayloads = true;
    await Aviary.exportFeature.init(ctx);
    await Aviary.networkCaptureFeature.init(ctx);
    deliver({
      url: "https://x.com/i/api/graphql/abc/BookmarkFoldersSlice",
      operation: "BookmarkFoldersSlice",
      status: 200,
      bytes: body.length,
      at: new Date().toISOString(),
      body
    });
    await window.settle(100);
    ctx.settings.export.preserveRawPayloads = false;
    Aviary.networkCaptureFeature.apply(ctx);
    await window.settle(2600);
    const kept = ctx.audit.filter((entry) => entry.action === "capture.payload").length;
    await Aviary.networkCaptureFeature.destroy(ctx);
    await Aviary.exportFeature.destroy(ctx);
    return { kept };
  }, JSON.stringify(fixture.foldersSlice));
  assert.equal(result.kept, 0, "nothing reaches the capture store once capture is off");
});

test("a payload whose capture job is still opening when capture is switched off is never written", async () => {
  const result = await page.evaluate(async () => {
    document.body.innerHTML = "";
    const ctx = window.makeCtx([]);
    let deliver;
    ctx.pageBridge = { on: (_kind, handler) => { deliver = handler; }, off() {}, status: () => "ready", reason: () => "" };
    ctx.settings.export.preserveRawPayloads = true;
    await Aviary.exportFeature.init(ctx);
    await Aviary.networkCaptureFeature.init(ctx);
    const store = Aviary.getCheckpointStore();
    const open = store.open.bind(store);
    const append = store.append.bind(store);
    let release = () => {};
    // An object, so the wait loop below reads the flag the async open sets.
    const seen = { opening: false };
    let appended = 0;
    store.open = async (...args) => {
      seen.opening = true;
      await new Promise((resolve) => { release = resolve; });
      return open(...args);
    };
    store.append = async (...args) => {
      appended += 1;
      return append(...args);
    };
    const body = JSON.stringify({ data: {} });
    deliver({
      url: "https://x.com/i/api/graphql/abc/HomeTimeline",
      operation: "HomeTimeline",
      status: 200,
      bytes: body.length,
      at: new Date().toISOString(),
      body
    });
    for (let tries = 0; tries < 100 && !seen.opening; tries += 1) await window.settle(20);
    ctx.settings.export.preserveRawPayloads = false;
    Aviary.networkCaptureFeature.apply(ctx);
    release();
    await window.settle(300);
    store.open = open;
    store.append = append;
    const kept = ctx.audit.filter((entry) => entry.action === "capture.payload").length;
    await Aviary.networkCaptureFeature.destroy(ctx);
    await Aviary.exportFeature.destroy(ctx);
    return { opening: seen.opening, appended, kept };
  });
  assert.deepEqual(result, { opening: true, appended: 0, kept: 0 });
});
