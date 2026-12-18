import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";
import { CheckpointStore } from "../src/features/export/jobs.ts";
import { sha256Hex, sha256HexAsync } from "../src/features/export/assets.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

test("CheckpointStore.append performs zero storage writes for empty or duplicate batches, and sha256HexAsync matches sha256Hex (F425)", async () => {
  const backing = new Map();
  let writeCount = 0;
  const storage = {
    async get(key, fallback) {
      return backing.has(key) ? structuredClone(backing.get(key)) : fallback;
    },
    async set(key, value) {
      writeCount += 1;
      backing.set(key, structuredClone(value));
    },
    async remove(key) {
      backing.delete(key);
    }
  };

  const store = new CheckpointStore(storage);
  await store.start("job-1", "home", ["json"], false);
  const writesAfterStart = writeCount;

  await store.append("job-1", []);
  assert.equal(writeCount, writesAfterStart, "empty append must not persist");

  const record = {
    tweetId: "1900000000000000020",
    handle: "alice",
    displayName: "Alice",
    text: "hello",
    capturedAt: "2026-06-01T00:00:00.000Z",
    surface: "home",
    media: [],
    permalink: "https://x.com/alice/status/1900000000000000020"
  };
  await store.append("job-1", [record]);
  const writesAfterFirst = writeCount;
  assert.ok(writesAfterFirst > writesAfterStart);

  // Re-appending the same duplicate record must cause 0 additional storage writes
  await store.append("job-1", [record]);
  assert.equal(writeCount, writesAfterFirst, "duplicate-only append must not persist");

  // SHA-256 async vs sync parity
  const payload = new TextEncoder().encode("aviary-export-sha256-parity-check");
  assert.equal(await sha256HexAsync(payload), sha256Hex(payload));
});

test("themeFeature avoids redundant chrome layout reads during incremental flushes, and seen-posts uses passive scroll + unobserve (F424, F426)", async () => {
  const temp = await mkdtemp(path.join(tmpdir(), "aviary-perf-hardening-"));
  let bundleCode;
  try {
    const entry = path.join(temp, "entry.ts");
    await writeFile(
      entry,
      `export { themeFeature } from ${JSON.stringify(abs("src/features/appearance/theme.ts"))};
export { seenPostsFeature, resetSeenPostsState } from ${JSON.stringify(abs("src/features/filtering/seen-posts-feature.ts"))};
export { adaptXDom } from ${JSON.stringify(abs("src/platform/x-dom-adapter.ts"))};
export { DEFAULT_SETTINGS, cloneSettings } from ${JSON.stringify(abs("src/platform/settings.ts"))};`,
      "utf8"
    );
    const built = await build({
      entryPoints: [entry],
      bundle: true,
      write: false,
      format: "iife",
      globalName: "PerfTest",
      platform: "browser",
      target: "es2022"
    });
    bundleCode = built.outputFiles[0].text;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<!doctype html><html><body style="background: rgb(255,255,255)">
      <div data-app-frame>
        <nav><a href="/home">Home</a></nav>
        <main>
          <section role="region">
            <li data-index="0" data-testid="cellInnerDiv">
              <article data-testid="tweet"><a href="/alice/status/1900000000000000020"><time datetime="2026-06-01T00:00:00Z">1m</time></a></article>
            </li>
          </section>
        </main>
        <aside><a href="/i/trending/1">Trend</a></aside>
      </div>
    </body></html>`);
    await page.addScriptTag({ content: bundleCode });

    const stats = await page.evaluate(async () => {
      const { themeFeature, seenPostsFeature, resetSeenPostsState, adaptXDom, DEFAULT_SETTINGS, cloneSettings } = window.PerfTest;
      const settings = cloneSettings(DEFAULT_SETTINGS);
      settings.appearance.theme = "noir";
      settings.filter.dimSeenPosts = true;
      const store = new Map();
      const ctx = {
        settings,
        route: { surface: "home", path: "/home" },
        storage: {
          async get(k, f) { return store.has(k) ? store.get(k) : f; },
          async set(k, v) { store.set(k, v); },
          async remove(k) { store.delete(k); }
        },
        diagnostics: { info() {}, warn() {}, error() {} },
        auditLog: { async record() {} }
      };

      // 1. F424: Measure getComputedStyle / getBoundingClientRect across 10 incremental flushes
      themeFeature.init(ctx);
      let computedCalls = 0;
      let rectCalls = 0;
      const origComputed = window.getComputedStyle;
      const origRect = Element.prototype.getBoundingClientRect;
      window.getComputedStyle = function (...args) {
        computedCalls += 1;
        return origComputed.apply(this, args);
      };
      Element.prototype.getBoundingClientRect = function (...args) {
        rectCalls += 1;
        return origRect.apply(this, args);
      };
      const article = document.querySelector('article[data-testid="tweet"]');
      for (let i = 0; i < 10; i += 1) {
        themeFeature.apply(ctx, document, [article]);
      }
      window.getComputedStyle = origComputed;
      Element.prototype.getBoundingClientRect = origRect;
      themeFeature.destroy(ctx);

      // 2. F426: Verify seenPostsFeature registers passive scroll and unobserves detached articles
      const scrollListeners = [];
      const origAdd = Document.prototype.addEventListener;
      Document.prototype.addEventListener = function (type, listener, opts) {
        if (type === "scroll") scrollListeners.push(opts);
        return origAdd.call(this, type, listener, opts);
      };
      const unobserved = [];
      const origIO = window.IntersectionObserver;
      window.IntersectionObserver = class {
        observe() {}
        unobserve(el) { unobserved.push(el); }
        disconnect() {}
      };
      resetSeenPostsState();
      await seenPostsFeature.init(ctx);
      seenPostsFeature.apply(ctx, document, [article]);
      article.remove();
      // Dispatch scroll + flush rAF to trigger detached prune
      document.dispatchEvent(new Event("scroll"));
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      seenPostsFeature.destroy(ctx);
      Document.prototype.addEventListener = origAdd;
      window.IntersectionObserver = origIO;

      // 3. F426: x-dom-adapter incremental pass stamps new li without re-scanning nav/aside
      adaptXDom(document);
      const navHome = document.querySelector('nav a[href="/home"]');
      const navStamped = navHome?.getAttribute("data-testid");
      const newRow = document.createElement("li");
      newRow.setAttribute("data-index", "1");
      document.querySelector("main section").append(newRow);
      adaptXDom(document, [newRow]);
      const newRowStamped = newRow.getAttribute("data-testid");

      return {
        computedCalls,
        rectCalls,
        scrollPassive: scrollListeners.some((o) => typeof o === "object" && o?.passive === true && o?.capture === true),
        unobservedCount: unobserved.length,
        navStamped,
        newRowStamped
      };
    });

    assert.equal(stats.computedCalls, 0, `Expected 0 redundant getComputedStyle calls across 10 incremental flushes, got ${stats.computedCalls}`);
    assert.equal(stats.rectCalls, 0, `Expected 0 redundant getBoundingClientRect calls across 10 incremental flushes, got ${stats.rectCalls}`);
    assert.equal(stats.scrollPassive, true, "seenPostsFeature must register scroll listener with { capture: true, passive: true }");
    assert.ok(stats.unobservedCount >= 1, "detached articles must be unobserved from IntersectionObserver");
    assert.equal(stats.navStamped, "AppTabBar_Home_Link");
    assert.equal(stats.newRowStamped, "cellInnerDiv");
  } finally {
    await browser.close();
  }
});

test("Export media concurrency pool and observer coalescing contracts (F425, F426)", async () => {
  const exportFeature = await readFile(path.join(root, "src/features/export/export-feature.ts"), "utf8");
  const customCss = await readFile(path.join(root, "src/features/appearance/custom-css.ts"), "utf8");
  const launcher = await readFile(path.join(root, "src/extension/control-center-launcher.ts"), "utf8");
  const seenPosts = await readFile(path.join(root, "src/features/filtering/seen-posts-feature.ts"), "utf8");

  assert.ok(exportFeature.includes("const MEDIA_CAPTURE_CONCURRENCY = 4;"));
  assert.ok(exportFeature.includes("await hashPackageBytes("));
  assert.ok(customCss.includes("scopeSyncScheduled"));
  assert.ok(launcher.includes("scheduleMount"));
  assert.ok(!seenPosts.includes('data-av-motion="reduce"'));
  assert.ok(seenPosts.includes("html.av-reduce-motion article"));
});
