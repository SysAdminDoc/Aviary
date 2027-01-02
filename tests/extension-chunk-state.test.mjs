import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

/**
 * The extension ships the panel as a second bundle that runs in the same page as the first. Each
 * bundle carries its own copy of every module it imports, so the panel's copy of a document-start
 * feature's state is empty: the batch downloader saw no queue and no history, and one bundle could
 * remove the post-control stylesheet the other still used. This builds the two bundles the same
 * way and runs them side by side.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

const FIXTURE = `<main>
  <article data-testid="tweet">
    <a href="/alice/status/4101"><time datetime="2027-01-01T00:00:00.000Z">now</time></a>
    <div data-testid="User-Name"><a href="/alice">Alice</a></div>
    <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/split1?format=jpg&name=small" alt=""></div>
  </article>
</main>`;

let browser;
let page;
let temp;

async function bundle(name, globalName, lines) {
  const entry = path.join(temp, `${name}.ts`);
  await writeFile(entry, lines.join("\n"), "utf8");
  const outfile = path.join(temp, `${name}.js`);
  await build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    format: "iife",
    globalName,
    platform: "browser",
    target: "es2022",
    logLevel: "silent"
  });
  return outfile;
}

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-chunk-state-"));
  const first = await bundle("first", "AviaryFirst", [
    `export { mediaButtonsFeature, mediaStateReader, getMediaQueue } from ${JSON.stringify(abs("src/features/media/media-buttons.ts"))};`,
    `export { usePostControlStyle, releasePostControlStyle } from ${JSON.stringify(abs("src/features/core/post-control.ts"))};`,
    `export { setLocalOnlyPolicy } from ${JSON.stringify(abs("src/features/integrations/network-policy.ts"))};`,
    `export { DEFAULT_SETTINGS, cloneSettings } from ${JSON.stringify(abs("src/platform/settings.ts"))};`
  ]);
  const panel = await bundle("panel", "AviaryPanel", [
    `export { runMediaBatch } from ${JSON.stringify(abs("src/features/media/batch-downloader.ts"))};`,
    `export { usePostControlStyle, releasePostControlStyle } from ${JSON.stringify(abs("src/features/core/post-control.ts"))};`
  ]);
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage();
  await page.setContent(`<!doctype html><meta charset=utf-8><body>${FIXTURE}</body>`);
  await page.addScriptTag({ path: first });
  await page.addScriptTag({ path: panel });
  await page.evaluate(() => AviaryFirst.setLocalOnlyPolicy(() => false));
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

test("a batch started from the panel bundle goes into the first bundle's download queue", async () => {
  const observed = await page.evaluate(async () => {
    const settings = AviaryFirst.cloneSettings(AviaryFirst.DEFAULT_SETTINGS);
    settings.media.downloadHistory = false;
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
    globalThis.chrome = { runtime: { async sendMessage() { return { ok: true }; } } };
    const ctx = {
      settings,
      route: { surface: "home", path: "/home" },
      storage,
      limiter: { async waitForToken() {} },
      auditLog: { async record() {} },
      diagnostics: { info() {}, warn() {}, error() {} }
    };
    await AviaryFirst.mediaButtonsFeature.init(ctx);
    // What main.ts does: the context carries the first bundle's live state.
    ctx.mediaState = AviaryFirst.mediaStateReader(ctx);
    const result = await AviaryPanel.runMediaBatch(ctx);
    const jobs = AviaryFirst.getMediaQueue()?.snapshot().total ?? 0;
    await AviaryFirst.mediaButtonsFeature.destroy(ctx);
    return { enqueued: result.enqueued, jobs };
  });
  assert.equal(observed.enqueued, 1);
  assert.equal(observed.jobs, 1, "the panel bundle's batch never reached the queue the media feature keeps");
});

test("one bundle releasing its last post-control owner leaves the stylesheet the other still uses", async () => {
  const observed = await page.evaluate(() => {
    AviaryFirst.usePostControlStyle("hidden-posts");
    AviaryPanel.usePostControlStyle("copy-post-link");
    AviaryFirst.releasePostControlStyle("hidden-posts");
    const kept = document.getElementById("av-post-control-style") !== null;
    AviaryPanel.releasePostControlStyle("copy-post-link");
    const removed = document.getElementById("av-post-control-style") === null;
    return { kept, removed };
  });
  assert.equal(observed.kept, true, "the first bundle's release took the panel bundle's stylesheet with it");
  assert.equal(observed.removed, true, "the last release anywhere removes it");
});
