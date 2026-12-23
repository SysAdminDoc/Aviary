import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";
import { importSourceModule } from "./helpers/source-import.mjs";

/**
 * X's rebuilt client opens its own menu on a post's media, which hides the browser's Save image and
 * the extension's download item. The setting hands the right-click back, for post media only.
 */

let browser;
let page;
let dir;

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "aviary-menu-"));
  const outfile = path.join(dir, "bundle.js");
  await build({
    stdin: {
      contents: `export { browserContextMenuFeature } from "./src/features/media/browser-context-menu.ts";
export { normalizeSettings } from "./src/platform/settings.ts";`,
      resolveDir: process.cwd(),
      loader: "ts"
    },
    bundle: true, format: "iife", globalName: "AviaryMenu", outfile, platform: "browser", target: "es2022"
  });
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage();
  await page.setContent(`<!doctype html><html lang=en><body><main>
    <article data-testid="tweet"><div data-testid="tweetText" id="words">hello</div>
      <a data-testid="tweetPhoto" href="/ann/status/1900000000000000001/photo/1"><img id="photo" alt=""></a>
      <div data-testid="videoPlayer"><video id="video"></video><button id="play">Play</button></div>
      <a href="/ann" id="name">Ann</a></article>
    <section data-testid="conversation"><div data-testid="tweetPhoto"><img id="chat" alt=""></div></section>
    </main></body></html>`);
  // X renders into the document itself, so its handlers sit on the document in both phases.
  await page.evaluate(() => {
    window.opened = [];
    const open = (event) => { event.preventDefault(); window.opened.push(event.target.id); };
    document.addEventListener("contextmenu", (event) => { window.capturedBy = event.target.id; }, true);
    document.addEventListener("contextmenu", open);
  });
  await page.addScriptTag({ path: outfile });
  await page.evaluate(() => {
    window.set = async (on) => {
      if (!window.ctx) {
        window.ctx = { settings: AviaryMenu.normalizeSettings({}), diagnostics: { info() {}, warn() {}, error() {} } };
        await AviaryMenu.browserContextMenuFeature.init(window.ctx);
      }
      window.ctx.settings.media.browserContextMenu = on;
      await AviaryMenu.browserContextMenuFeature.apply(window.ctx, document);
    };
    /** True when the browser would show its own menu. */
    window.rightClick = (id) => document.getElementById(id).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, composed: true }));
  });
});

after(async () => {
  await browser?.close();
  await rm(dir, { recursive: true, force: true });
});

const clicks = (ids) => page.evaluate((list) => {
  window.opened.length = 0;
  return { browser: list.filter((id) => window.rightClick(id)), x: [...window.opened] };
}, ids);
const everything = ["photo", "video", "play", "words", "name", "chat"];

test("the extension's download item still learns what was clicked", async () => {
  await page.evaluate(() => window.set(true));
  const seen = await page.evaluate(() => new Promise((resolve) => {
    window.addEventListener("contextmenu", (event) => resolve(event.target.id), { capture: true, once: true });
    window.rightClick("photo");
    resolve(null);
  }));
  assert.equal(seen, "photo");
});

test("a post's photos and videos get the browser's menu, and nothing else changes", async () => {
  await page.evaluate(() => window.set(true));
  assert.deepEqual(await clicks(everything), { browser: ["photo", "video", "play"], x: ["words", "name", "chat"] });
});

test("off, and after removal, X's menu is left alone", async () => {
  await page.evaluate(() => window.set(false));
  assert.deepEqual(await clicks(everything), { browser: [], x: everything });
  await page.evaluate(async () => { await window.set(true); await AviaryMenu.browserContextMenuFeature.destroy(window.ctx); });
  assert.deepEqual(await clicks(everything), { browser: [], x: everything });
});

test("off by default, and a stored choice survives", async () => {
  const { DEFAULT_SETTINGS, normalizeSettings } = await importSourceModule("src/platform/settings.ts");
  assert.equal(DEFAULT_SETTINGS.media.browserContextMenu, false);
  assert.equal(normalizeSettings({ media: { browserContextMenu: true } }).media.browserContextMenu, true);
  assert.equal(normalizeSettings({ media: { browserContextMenu: 1 } }).media.browserContextMenu, false);
});
