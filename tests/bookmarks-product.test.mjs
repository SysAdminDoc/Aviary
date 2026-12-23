import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

let browser;
let page;
let temp;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-bookmarks-product-"));
  const entry = path.join(temp, "entry.ts");
  await writeFile(
    entry,
    [
      `export { BookmarkStore } from ${JSON.stringify(abs("src/features/library/bookmarks.ts"))};`,
      `export { bookmarksFeature, getBookmarks, getBookmarkStore, bookmarkStatus, searchBookmarks } from ${JSON.stringify(abs("src/features/library/bookmarks-feature.ts"))};`,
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
    globalName: "AviaryBookmarks",
    platform: "browser",
    target: "es2022",
    logLevel: "silent"
  });

  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
  await page.addScriptTag({ path: bundle });
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

test("a rendered post saves, removes, and reloads a local bookmark", async () => {
  const result = await page.evaluate(async () => {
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
    const context = {
      storage,
      settings: { i18n: { locale: "en" } },
      diagnostics: { info() {}, warn() {}, error() {} },
      auditLog: { record() {} },
      requestApply() {}
    };

    const addArticle = () => {
      const article = document.createElement("article");
      article.setAttribute("data-testid", "tweet");
      const status = document.createElement("a");
      status.href = "/alice/status/777777";
      status.textContent = "post";
      const name = document.createElement("div");
      name.setAttribute("data-testid", "User-Name");
      const handle = document.createElement("a");
      handle.href = "/alice";
      handle.textContent = "@alice";
      name.append(handle);
      const text = document.createElement("div");
      text.setAttribute("data-testid", "tweetText");
      text.textContent = "A post worth keeping";
      const actions = document.createElement("div");
      actions.setAttribute("role", "group");
      actions.setAttribute("aria-label", "Post actions");
      article.append(status, name, text, actions);
      document.body.append(article);
      return article;
    };

    document.body.replaceChildren();
    const article = addArticle();
    await AviaryBookmarks.bookmarksFeature.init(context);
    const button = () => article.querySelector("[data-av-local-bookmark]");
    const before = {
      text: button()?.textContent,
      title: button()?.getAttribute("title"),
      ariaLabel: button()?.getAttribute("aria-label"),
      count: AviaryBookmarks.getBookmarks().length
    };
    button().click();
    await new Promise((resolve) => setTimeout(resolve, 15));
    const saved = {
      text: button()?.textContent,
      count: AviaryBookmarks.getBookmarks().length,
      record: AviaryBookmarks.getBookmarks()[0]
    };

    button().click();
    await new Promise((resolve) => setTimeout(resolve, 15));
    const removed = { text: button()?.textContent, count: AviaryBookmarks.getBookmarks().length };

    button().click();
    await new Promise((resolve) => setTimeout(resolve, 15));
    await AviaryBookmarks.bookmarksFeature.destroy(context);
    await AviaryBookmarks.bookmarksFeature.init(context);
    const reloaded = {
      text: button()?.textContent,
      count: AviaryBookmarks.getBookmarks().length,
      persistedId: AviaryBookmarks.getBookmarks()[0]?.id ?? null
    };
    await AviaryBookmarks.bookmarksFeature.destroy(context);
    return { before, saved, removed, reloaded, style: document.getElementById("av-local-bookmarks") };
  });

  assert.deepEqual(result.before, {
    text: "Save locally",
    title: null,
    ariaLabel: null,
    count: 0
  });
  assert.equal(result.saved.text, "Saved locally");
  assert.equal(result.saved.count, 1);
  assert.equal(result.saved.record.tweetId, "777777");
  assert.equal(result.saved.record.handle, "alice");
  assert.equal(result.saved.record.url, "https://x.com/alice/status/777777");
  assert.deepEqual(result.removed, { text: "Save locally", count: 0 });
  assert.equal(result.reloaded.text, "Saved locally");
  assert.equal(result.reloaded.count, 1);
  assert.ok(result.reloaded.persistedId);
  assert.equal(result.style, null);
});

test("Library exposes editable bookmark metadata and removal", async () => {
  const result = await page.evaluate(async () => {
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
    const context = {
      storage,
      settings: { i18n: { locale: "en" } },
      diagnostics: { info() {}, warn() {}, error() {} },
      auditLog: { record() {} },
      requestApply() {}
    };
    document.body.replaceChildren();
    const article = document.createElement("article");
    article.setAttribute("data-testid", "tweet");
    const status = document.createElement("a");
      status.href = "/alice/status/888888";
    const actions = document.createElement("div");
    actions.setAttribute("role", "group");
    actions.setAttribute("aria-label", "Post actions");
    article.append(status, actions);
    document.body.append(article);
    await AviaryBookmarks.bookmarksFeature.init(context);
    const localButton = actions.querySelector("[data-av-local-bookmark]");
    localButton.click();
    await new Promise((resolve) => setTimeout(resolve, 15));

    let exportCalls = 0;
    const settings = AviaryBookmarks.cloneSettings(AviaryBookmarks.DEFAULT_SETTINGS);
    const panel = AviaryBookmarks.mountControlCenter({
      settings,
      diagnostics: () => [],
      onChange: async () => {},
      onError: () => {},
      getBookmarkStatus: () => AviaryBookmarks.bookmarkStatus(),
      searchBookmarks: (query) => {
        const needle = query.toLowerCase();
        return AviaryBookmarks.getBookmarks().filter((entry) =>
          `${entry.tweetId} ${entry.text} ${entry.handle}`.toLowerCase().includes(needle)
        );
      },
      updateBookmark: (id, input) => AviaryBookmarks.getBookmarkStore().update(id, input),
      removeBookmark: async (id) => {
        const store = AviaryBookmarks.getBookmarkStore();
        if (!store?.get(id)) return false;
        await store.remove(id);
        return true;
      },
      exportBookmarks: async () => {
        exportCalls += 1;
        return { records: AviaryBookmarks.getBookmarks().length, files: 2, filenames: ["bookmarks.json", "bookmarks.csv"] };
      },
      clearBookmarks: async () => AviaryBookmarks.getBookmarkStore().clear()
    });

    const host = document.getElementById("av-control-center");
    const shadow = host.shadowRoot;
    shadow.querySelector('[data-av-section="library"]').click();
    const hit = () => shadow.querySelector(".av-bookmark-hit");
    const fields = () => [...hit().querySelectorAll(".av-bookmark-field")];
    const press = (name) => [...hit().querySelectorAll("button")].find((node) => node.textContent === name).click();
    fields()[0].value = "research, #saved";
    fields()[1].value = "reading";
    fields()[2].value = "2026-08-20T10:30";
    hit().querySelector(".av-bookmark-notes").value = "Review this later";
    press("Save");
    await new Promise((resolve) => setTimeout(resolve, 20));
    const updated = AviaryBookmarks.getBookmarks()[0];

    shadow.querySelector('[data-av-label="Export local bookmarks"] button').click();
    await new Promise((resolve) => setTimeout(resolve, 20));

    press("Remove");
    await new Promise((resolve) => setTimeout(resolve, 20));
    const afterRemove = AviaryBookmarks.getBookmarks().length;
    panel.destroy();
    await AviaryBookmarks.bookmarksFeature.destroy(context);
    return { updated, afterRemove, exportCalls };
  });

  assert.deepEqual(result.updated.tags, ["research", "saved"]);
  assert.equal(result.updated.folder, "reading");
  assert.equal(result.updated.remindAt, "2026-08-20T14:30:00.000Z");
  assert.equal(result.updated.notes, "Review this later");
  assert.equal(result.afterRemove, 0);
  assert.equal(result.exportCalls, 1);
});

test("saved posts show author and date, lead back to X, and keep their form behind Edit", async () => {
  const result = await page.evaluate(async () => {
    document.body.replaceChildren();
    document.querySelector("#av-control-center")?.remove();
    const id = (n) => `19000000000000001${String(n).padStart(2, "0")}`;
    const bookmark = (n, extra = {}) => ({
      id: `b${n}`, tweetId: id(n), handle: "alice", text: `Post ${n}`, url: `https://x.com/alice/status/${id(n)}`, tags: [],
      folder: null, remindAt: null, notes: "", capturedAt: "2026-08-10T12:00:00Z", updatedAt: "2026-08-10T12:00:00Z",
      source: "local", sourceOperation: null, ...extra
    });
    const entries = [
      bookmark(1, { tags: ["reading", "maps"], folder: "Trips", notes: "Ask Sam", remindAt: "2026-09-01T15:00:00Z" }),
      bookmark(2, { handle: null, url: "javascript:alert(1)" }),
      bookmark(3, { url: null, tweetId: null }),
      ...Array.from({ length: 28 }, (_, at) => bookmark(at + 4))
    ];
    const updates = [];
    const panel = AviaryBookmarks.mountControlCenter({
      settings: AviaryBookmarks.cloneSettings(AviaryBookmarks.DEFAULT_SETTINGS),
      diagnostics: () => [],
      onChange: async () => {},
      onError: () => {},
      getBookmarkStatus: () => ({ total: entries.length, due: 0, tags: [], folders: [], mirrored: 0 }),
      searchBookmarks: (query) => entries.filter((entry) => entry.text.includes(query)),
      updateBookmark: async (entry, change) => updates.push([entry, change]),
      removeBookmark: async () => true
    });
    const shadow = document.getElementById("av-control-center").shadowRoot;
    shadow.querySelector(".av-launcher").click();
    shadow.querySelector('[data-av-section="library"]').click();
    const hits = () => [...shadow.querySelectorAll(".av-bookmark-hit")];
    const button = (name, at = 0) => [...hits()[at].querySelectorAll("button")].find((node) => node.textContent === name);
    const note = () => shadow.querySelector(".av-bookmark-search > .av-search-note");
    const form = (at = 0) => hits()[at].querySelector(".av-bookmark-editor");
    const link = (at) => hits()[at].querySelector("a");
    const read = () => ({
      shown: form().checkVisibility(), expanded: button("Edit").getAttribute("aria-expanded"),
      controls: button("Edit").getAttribute("aria-controls") === form().id
    });

    const out = {
      headings: hits().slice(0, 3).map((hit) => hit.querySelector(".av-row-label").textContent),
      links: [0, 1, 2].map((at) => link(at) && [link(at).href, link(at).getAttribute("aria-label"), link(at).rel, link(at).target]),
      linkMiddle: (() => {
        const words = document.createRange();
        words.selectNodeContents(link(0));
        const [box, text] = [link(0).getBoundingClientRect(), words.getBoundingClientRect()];
        return Math.round((box.top + box.bottom - text.top - text.bottom) / 2);
      })(),
      kept: hits().slice(0, 2).map((hit) => [...hit.querySelectorAll(".av-bookmark-kept > span")].map((node) => node.textContent)),
      count: hits().length, note: note().hidden ? null : note().textContent, closed: read()
    };
    button("Edit").click();
    out.open = read();
    out.others = form(1).checkVisibility();
    out.captions = [...form().querySelectorAll("label")].map((node) => [node.firstChild.textContent, node.control?.value, node.control?.checkVisibility()]);
    panel.refresh();
    out.redrawn = read();
    button("Edit").click();
    out.shut = read();
    button("Edit").click();
    form().querySelector("textarea").value = "Asked";
    button("Save").click();
    await new Promise((resolve) => setTimeout(resolve, 20));
    out.saved = [updates.length, updates[0][0], updates[0][1].notes, updates[0][1].tags.join()];
    out.afterSave = read();
    const search = shadow.querySelector('input[aria-label="Find local bookmarks"]');
    search.value = "Post 31";
    search.dispatchEvent(new Event("input"));
    out.found = [hits().length, note().hidden];
    panel.destroy();
    return out;
  });

  assert.deepEqual(result.headings.map((text) => text.replace(/\s/g, " ")), [
    "@alice · Aug 10, 2026, 8:00 AM",
    "Unknown author · Aug 10, 2026, 8:00 AM",
    "@alice · Aug 10, 2026, 8:00 AM"
  ]);
  const [first, unsafe, none] = result.links;
  assert.equal(first[0], "https://x.com/alice/status/1900000000000000101");
  assert.match(first[1], /^View on X: @alice · Aug 10/);
  assert.deepEqual(first.slice(2), ["noopener noreferrer", "_blank"]);
  assert.ok(Math.abs(result.linkMiddle) <= 1, `a link drawn as a button keeps its words in the middle: ${result.linkMiddle}`);
  assert.equal(unsafe[0], "https://x.com/i/status/1900000000000000102", "a stored address that isn't a web page is never offered");
  assert.equal(none, null, "nothing to open without an address or a number");
  assert.deepEqual(result.kept.map((lines) => lines.map((text) => text.replace(/\s/g, " "))), [
    ["Tags: reading, maps", "Folder: Trips", "Reminder: Sep 1, 2026, 11:00 AM", "Notes: Ask Sam"],
    []
  ]);
  assert.equal(result.count, 30);
  assert.equal(result.note, "Showing 30 of 31. Search to find the rest.");
  assert.deepEqual(result.closed, { shown: false, expanded: "false", controls: true });
  assert.deepEqual(result.open, { shown: true, expanded: "true", controls: true });
  assert.equal(result.others, false, "only the post being edited opens");
  assert.deepEqual(result.captions.map(([caption]) => caption), ["Tags, comma-separated", "Folder", "Reminder", "Notes"]);
  assert.deepEqual(result.captions.map(([, value]) => value), ["reading, maps", "Trips", "2026-09-01T11:00", "Ask Sam"]);
  assert.ok(result.captions.every(([, , visible]) => visible));
  assert.equal(result.redrawn.shown, true, "the panel redrawing itself doesn't close the form");
  assert.equal(result.shut.shown, false);
  assert.deepEqual(result.saved, [1, "b1", "Asked", "reading,maps"]);
  assert.equal(result.afterSave.shown, false);
  assert.deepEqual(result.found, [1, true]);
});

test("malformed persisted bookmarks are repaired or ignored before Library search sorts them", async () => {
  const result = await page.evaluate(async () => {
    const data = new Map([
      [
        "aviary.library.bookmarks.v1",
        {
          entries: [
            {
              id: "missing-updated",
              tweetId: "1",
              handle: "alice",
              text: "valid bookmark",
              capturedAt: "2026-08-10T00:00:00Z",
              tags: ["Reading", 42],
              updatedAt: undefined
            },
            {
              id: "bad-arrays",
              capturedAt: "2026-08-11T00:00:00Z",
              tags: "not-an-array",
              updatedAt: null,
              notes: null
            },
            { id: "bad-date", capturedAt: "not-a-date", updatedAt: "also-not-a-date" }
          ]
        }
      ]
    ]);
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
    const context = {
      storage,
      settings: { i18n: { locale: "en" } },
      diagnostics: { info() {}, warn() {}, error() {} },
      auditLog: { record() {} },
      requestApply() {}
    };
    document.body.replaceChildren();
    await AviaryBookmarks.bookmarksFeature.init(context);
    const searched = AviaryBookmarks.searchBookmarks("");
    const state = searched.map((entry) => ({
      id: entry.id,
      updatedAt: entry.updatedAt,
      capturedAt: entry.capturedAt,
      tags: entry.tags
    }));
    await AviaryBookmarks.bookmarksFeature.destroy(context);
    return state;
  });

  assert.equal(result.length, 2, "the invalid timestamp record should be ignored");
  assert.ok(result.every((entry) => typeof entry.updatedAt === "string"));
  const repaired = result.find((entry) => entry.id === "missing-updated");
  assert.equal(repaired.updatedAt, repaired.capturedAt);
  assert.deepEqual(result.find((entry) => entry.id === "bad-arrays").tags, []);
});

test("handleless mirrored bookmarks from on or after 2026-07-28 require explicit selection before removal", async () => {
  const result = await page.evaluate(async () => {
    const data = new Map([
      [
        "aviary.library.bookmarks.v1",
        {
          entries: [
            {
              id: "phantom-row",
              tweetId: "5005",
              handle: null,
              text: "",
              url: "https://x.com/i/status/5005",
              tags: [],
              folder: null,
              remindAt: null,
              notes: "",
              capturedAt: "2026-08-01T12:00:00.000Z",
              updatedAt: "2026-08-01T12:00:00.000Z",
              source: "captured",
              sourceOperation: "Bookmarks"
            },
            {
              id: "media-only-post",
              tweetId: "5006",
              handle: null,
              text: "",
              url: "https://x.com/i/status/5006",
              tags: [],
              folder: null,
              remindAt: null,
              notes: "",
              capturedAt: "2026-08-02T12:00:00.000Z",
              updatedAt: "2026-08-02T12:00:00.000Z",
              source: "captured",
              sourceOperation: "Bookmarks"
            },
            {
              id: "pre-bug-row",
              tweetId: "5007",
              handle: null,
              text: "",
              url: "https://x.com/i/status/5007",
              tags: [],
              folder: null,
              remindAt: null,
              notes: "",
              capturedAt: "2026-07-20T12:00:00.000Z",
              updatedAt: "2026-07-20T12:00:00.000Z",
              source: "captured",
              sourceOperation: "Bookmarks"
            },
            {
              id: "normal-row",
              tweetId: "5008",
              handle: "alice",
              text: "Kept post",
              url: "https://x.com/alice/status/5008",
              tags: [],
              folder: null,
              remindAt: null,
              notes: "",
              capturedAt: "2026-08-03T12:00:00.000Z",
              updatedAt: "2026-08-03T12:00:00.000Z",
              source: "captured",
              sourceOperation: "Bookmarks"
            }
          ]
        }
      ]
    ]);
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
    const context = {
      storage,
      settings: { i18n: { locale: "en" } },
      diagnostics: { info() {}, warn() {}, error() {} },
      auditLog: { record() {} },
      requestApply() {}
    };
    document.body.replaceChildren();
    await AviaryBookmarks.bookmarksFeature.init(context);

    const panel = AviaryBookmarks.mountControlCenter({
      settings: AviaryBookmarks.DEFAULT_SETTINGS,
      diagnostics: () => [],
      onChange: async () => {},
      onError: () => {},
      getBookmarkStatus: () => AviaryBookmarks.bookmarkStatus(),
      searchBookmarks: (query) => AviaryBookmarks.searchBookmarks(query),
      updateBookmark: (id, input) => AviaryBookmarks.getBookmarkStore().update(id, input),
      removeBookmark: async (id) => {
        const store = AviaryBookmarks.getBookmarkStore();
        if (!store?.get(id)) return false;
        await store.remove(id);
        return true;
      },
      removeBookmarks: (ids) => AviaryBookmarks.getBookmarkStore().removeMany(ids)
    });
    const shadow = document.getElementById("av-control-center").shadowRoot;
    shadow.querySelector(".av-launcher").click();
    shadow.querySelector('[data-av-section="library"]').click();

    const reviewToggle = shadow.querySelector('input[aria-label="Only bookmarks with no handle"]');
    reviewToggle.click();
    await new Promise((resolve) => setTimeout(resolve, 20));

    const boxes = [...shadow.querySelectorAll('.av-bookmark-hit input[type="checkbox"]')];
    const shownIds = boxes.map((box) => box.value);
    const removeButton = [...shadow.querySelectorAll("button")].find((b) => b.textContent === "Remove selected");
    const initialDisabled = removeButton.disabled;
    const countBefore = AviaryBookmarks.getBookmarks().length;

    // Select only the phantom row; leave the media-only post unchecked.
    boxes.find((box) => box.value === "phantom-row").click();
    await new Promise((resolve) => setTimeout(resolve, 10));
    const enabledAfterSelect = !removeButton.disabled;
    removeButton.click();
    await new Promise((resolve) => setTimeout(resolve, 40));

    const remainingIds = AviaryBookmarks.getBookmarks().map((entry) => entry.id).sort();
    panel.destroy();
    await AviaryBookmarks.bookmarksFeature.destroy(context);
    return { shownIds, initialDisabled, countBefore, enabledAfterSelect, remainingIds };
  });

  assert.deepEqual(result.shownIds.sort(), ["media-only-post", "phantom-row"]);
  assert.equal(result.initialDisabled, true);
  assert.equal(result.countBefore, 4);
  assert.equal(result.enabledAfterSelect, true);
  assert.deepEqual(result.remainingIds, ["media-only-post", "normal-row", "pre-bug-row"]);
});
