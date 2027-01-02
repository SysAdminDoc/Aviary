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

const PROFILE_FIXTURE = `
<main data-testid="primaryColumn">
  <div data-testid="UserName">
    <span>Alice Example</span>
    <span>@alice</span>
  </div>
  <div data-testid="UserProfileHeader_Items">
    <span>Joined March 2020</span>
  </div>
  <article data-testid="tweet">
    <div data-testid="User-Name"><a href="/alice"><span>@alice</span></a></div>
    <div data-testid="tweetText">Profile timeline post</div>
  </article>
</main>`;

let browser;
let page;
let temp;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-profile-context-"));
  const entry = path.join(temp, "entry.ts");
  await writeFile(
    entry,
    [
      `export { profileContextFeature, countLocalLibraryItemsForHandle, profileHandleFromRoute } from ${JSON.stringify(abs("src/features/library/profile-context.ts"))};`,
      `export { exportFeature, getCheckpointStore } from ${JSON.stringify(abs("src/features/export/export-feature.ts"))};`,
      `export { bookmarksFeature, getBookmarkStore, getBookmarks } from ${JSON.stringify(abs("src/features/library/bookmarks-feature.ts"))};`,
      `export { mountControlCenter } from ${JSON.stringify(abs("src/ui/control-center.ts"))};`,
      `export { OfflineQueryIndex, documentFromExportRecord, documentFromBookmark, accountFilterQuery, isFilterOnlyOfflineQuery } from ${JSON.stringify(abs("src/features/library/query-model.ts"))};`,
      `export { DEFAULT_SETTINGS, cloneSettings, normalizeSettings } from ${JSON.stringify(abs("src/platform/settings.ts"))};`
    ].join("\n"),
    "utf8"
  );
  const bundle = path.join(temp, "bundle.js");
  await build({
    entryPoints: [entry],
    outfile: bundle,
    bundle: true,
    format: "iife",
    globalName: "AviaryProfileContext",
    platform: "browser",
    target: "es2022",
    logLevel: "silent"
  });

  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
  await page.addScriptTag({ path: bundle });
});

after(async () => {
  await browser?.close();
  if (temp) {
    await rm(temp, { recursive: true, force: true });
  }
});

test("F552: profile library indicator is opt-in, counts exact authored items, opens lexical library search with zero semantic calls, and destroys cleanly", async () => {
  const result = await page.evaluate(async (fixture) => {
    const A = window.AviaryProfileContext;

    const defaultFlag = A.DEFAULT_SETTINGS.links.profileLibraryIndicator;
    const normalizedDefault = A.normalizeSettings({}).links.profileLibraryIndicator;
    const normalizedEnabled = A.normalizeSettings({
      links: { profileLibraryIndicator: true }
    }).links.profileLibraryIndicator;

    const backing = new Map();
    const storage = {
      async get(key, fallback) {
        return backing.has(key) ? structuredClone(backing.get(key)) : fallback;
      },
      async set(key, value) {
        backing.set(key, structuredClone(value));
      },
      async remove(key) {
        backing.delete(key);
      },
      async listKeys() {
        return [...backing.keys()];
      }
    };

    const settings = A.cloneSettings(A.DEFAULT_SETTINGS);
    const diagnostics = {
      info() {},
      warn() {},
      error() {},
      snapshot() {
        return [];
      }
    };
    const auditLog = {
      async record() {},
      list() {
        return [];
      },
      size() {
        return 0;
      }
    };
    const makeCtx = (path, loadControlCenter) => ({
      route: {
        href: `https://x.com${path}`,
        path,
        surface: path === "/home" ? "home" : "profile"
      },
      settings,
      storage,
      limiter: { async consume() {} },
      diagnostics,
      auditLog,
      async saveSettings() {},
      requestApply() {},
      loadControlCenter
    });

    document.body.innerHTML = fixture;

    // Seed local export/archive records and bookmarks.
    const bootCtx = makeCtx("/alice");
    await A.exportFeature.init(bootCtx);
    await A.bookmarksFeature.init(bootCtx);

    const checkpointStore = A.getCheckpointStore();
    await checkpointStore.start("job-profile", "profile", ["json"], false);
    await checkpointStore.append("job-profile", [
      {
        tweetId: "1900000000000000020",
        handle: "alice",
        displayName: "Alice Example",
        text: "Alice captured post one",
        createdAt: "2026-08-01T10:00:00.000Z",
        capturedAt: "2026-08-01T10:05:00.000Z",
        permalink: "https://x.com/alice/status/1900000000000000020",
        surface: "profile",
        media: [],
        metrics: {}
      },
      {
        tweetId: "1900000000000000022",
        handle: "bob",
        displayName: "Bob Mentions",
        text: "Hey @alice look at this unrelated mention",
        createdAt: "2026-08-02T10:00:00.000Z",
        capturedAt: "2026-08-02T10:05:00.000Z",
        permalink: "https://x.com/bob/status/1900000000000000022",
        surface: "home",
        media: [],
        metrics: {}
      }
    ]);
    await checkpointStore.start("job-archive", "archive", ["json"], false);
    await checkpointStore.append("job-archive", [
      {
        tweetId: "1900000000000000021",
        handle: "Alice",
        displayName: "Alice Example",
        text: "Alice official archive post",
        createdAt: "2025-05-01T12:00:00.000Z",
        capturedAt: "2026-08-03T10:00:00.000Z",
        permalink: "https://x.com/alice/status/1900000000000000021",
        surface: "archive",
        media: [],
        metrics: {}
      }
    ]);

    const bookmarkStore = A.getBookmarkStore();
    await bookmarkStore.upsert({
      tweetId: "1900000000000000020",
      handle: "alice",
      text: "Alice captured post one",
      url: "https://x.com/alice/status/1900000000000000020",
      tags: ["reading"]
    });
    await bookmarkStore.upsert({
      tweetId: "1900000000000000023",
      handle: "alice",
      text: "Alice bookmarked-only post",
      url: "https://x.com/alice/status/1900000000000000023",
      tags: ["saved"]
    });
    await bookmarkStore.upsert({
      tweetId: "1900000000000000024",
      handle: "bob",
      text: "Bob bookmark mentioning @alice",
      url: "https://x.com/bob/status/1900000000000000024",
      tags: []
    });
    await bookmarkStore.upsert({
      tweetId: "1900000000000000025",
      handle: "dave",
      text: "Dave single saved post",
      url: "https://x.com/dave/status/1900000000000000025",
      tags: []
    });

    // 1. Off by default: renders nothing on /alice even though local library holds items.
    const offCtx = makeCtx("/alice");
    A.profileContextFeature.init(offCtx);
    const renderedWhenOff = document.querySelectorAll("[data-av-profile-library]").length;
    const styleWhenOff = Boolean(document.getElementById("av-profile-context"));

    // 2. Enabled on /carol (zero authored items, even though mentions exist): renders nothing.
    settings.links.profileLibraryIndicator = true;
    const carolCtx = makeCtx("/carol");
    A.profileContextFeature.apply(carolCtx);
    const renderedForCarol = document.querySelectorAll("[data-av-profile-library]").length;

    // 3. Enabled on /alice: renders <button type="button"> with count 3 (20 deduped, 21 archive, 23 bookmark).
    let semanticCalls = 0;
    const index = new A.OfflineQueryIndex();
    index.rebuild([
      ...checkpointStore.allRecords().map(A.documentFromExportRecord),
      ...A.getBookmarks().map(A.documentFromBookmark)
    ]);

    const panel = A.mountControlCenter({
      settings,
      onSave: async () => {},
      onError: () => {},
      offlineSearch: (query) => index.search(query, { limit: 30 }),
      offlineSemanticSearch: async (query) => {
        semanticCalls += 1;
        return index.search(query, { limit: 30 });
      }
    });

    // Pre-enable "Rank by meaning" in Library to prove profile jump still triggers 0 semantic calls.
    panel.openSection("library");
    const shadow = document.getElementById("av-control-center").shadowRoot;
    const semanticCheckbox = shadow.querySelector('input[type="checkbox"][aria-label="Rank by meaning"]');
    semanticCheckbox.checked = true;
    semanticCheckbox.dispatchEvent(new Event("change", { bubbles: true }));
    panel.close();

    const aliceCtx = makeCtx("/alice", async (options) => {
      if (options?.section) {
        panel.openSection(
          options.section,
          options.row,
          typeof options.libraryQuery === "string" ? { libraryQuery: options.libraryQuery } : undefined
        );
      }
    });
    A.profileContextFeature.apply(aliceCtx);

    const button = document.querySelector("button[data-av-profile-library]");
    const buttonInfo = button
      ? {
          tag: button.tagName,
          type: button.type,
          handleAttr: button.getAttribute("data-av-profile-library"),
          text: button.textContent,
          ariaLabel: button.getAttribute("aria-label")
        }
      : null;

    // 4. Clicking opens Library with exact lexical account:alice, excludes @bob, moves focus, 0 semantic calls.
    button.click();
    await new Promise((resolve) => setTimeout(resolve, 450));

    const searchInput = shadow.querySelector('input[type="search"][aria-label="Search all local collections"]');
    const searchValue = searchInput?.value ?? null;
    const focusedInput = shadow.activeElement === searchInput;
    const hitTexts = Array.from(shadow.querySelectorAll(".av-search-hit")).map((el) => el.textContent ?? "");

    // Toggling semantic search while account:alice is active also triggers 0 semantic calls (filter-only query).
    const liveSemanticCheckbox = shadow.querySelector('input[type="checkbox"][aria-label="Rank by meaning"]');
    liveSemanticCheckbox.checked = false;
    liveSemanticCheckbox.dispatchEvent(new Event("change", { bubbles: true }));
    liveSemanticCheckbox.checked = true;
    liveSemanticCheckbox.dispatchEvent(new Event("change", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 450));

    // 5. Singular + localized (es) on /dave.
    panel.close();
    settings.i18n.locale = "es";
    const daveCtx = makeCtx("/dave");
    A.profileContextFeature.apply(daveCtx);
    const daveButton = document.querySelector("button[data-av-profile-library]");
    const daveInfo = daveButton
      ? {
          text: daveButton.textContent,
          ariaLabel: daveButton.getAttribute("aria-label")
        }
      : null;

    // 6. Leaving profile route removes indicator; returning and destroy() removes indicator and style.
    A.profileContextFeature.apply(makeCtx("/home"));
    const renderedOnHome = document.querySelectorAll("[data-av-profile-library]").length;

    A.profileContextFeature.apply(daveCtx);
    const renderedBeforeDestroy = document.querySelectorAll("[data-av-profile-library]").length;
    A.profileContextFeature.destroy(daveCtx);
    const renderedAfterDestroy = document.querySelectorAll("[data-av-profile-library]").length;
    const styleAfterDestroy = Boolean(document.getElementById("av-profile-context"));

    panel.destroy();
    await A.exportFeature.destroy(bootCtx);
    await A.bookmarksFeature.destroy(bootCtx);

    return {
      defaultFlag,
      normalizedDefault,
      normalizedEnabled,
      renderedWhenOff,
      styleWhenOff,
      renderedForCarol,
      buttonInfo,
      searchValue,
      focusedInput,
      hitTexts,
      semanticCalls,
      daveInfo,
      renderedOnHome,
      renderedBeforeDestroy,
      renderedAfterDestroy,
      styleAfterDestroy,
      filterOnlyAccount: A.isFilterOnlyOfflineQuery("account:alice"),
      filterOnlyWithTerm: A.isFilterOnlyOfflineQuery("account:alice hello"),
      accountQuery: A.accountFilterQuery("@Alice")
    };
  }, PROFILE_FIXTURE);

  assert.equal(result.defaultFlag, false);
  assert.equal(result.normalizedDefault, false);
  assert.equal(result.normalizedEnabled, true);
  assert.equal(result.renderedWhenOff, 0);
  assert.equal(result.styleWhenOff, false);
  assert.equal(result.renderedForCarol, 0);

  assert.deepEqual(result.buttonInfo, {
    tag: "BUTTON",
    type: "button",
    handleAttr: "alice",
    text: "From your library (3)",
    ariaLabel: "Open 3 saved items from @alice in your library"
  });

  assert.equal(result.searchValue, "account:alice");
  assert.equal(result.focusedInput, true);
  assert.equal(result.semanticCalls, 0);
  assert.ok(result.hitTexts.length >= 3, `expected at least 3 hits for @alice, got ${result.hitTexts.length}`);
  assert.ok(result.hitTexts.every((text) => text.includes("@alice") && !text.includes("@bob")));
  assert.ok(result.hitTexts.some((text) => text.includes("Alice official archive post")));
  assert.ok(result.hitTexts.some((text) => text.includes("Alice bookmarked-only post")));

  assert.deepEqual(result.daveInfo, {
    text: "De tu biblioteca (1)",
    ariaLabel: "Abrir 1 elemento guardado de @dave en tu biblioteca"
  });

  assert.equal(result.renderedOnHome, 0);
  assert.equal(result.renderedBeforeDestroy, 1);
  assert.equal(result.renderedAfterDestroy, 0);
  assert.equal(result.styleAfterDestroy, false);

  assert.equal(result.filterOnlyAccount, true);
  assert.equal(result.filterOnlyWithTerm, false);
  assert.equal(result.accountQuery, "account:alice");
});
