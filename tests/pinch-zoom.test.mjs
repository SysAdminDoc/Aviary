import assert from "node:assert/strict";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");
/** What x.com serves, copied from its page on 2026-12-22. */
const X_VIEWPORT = "width=device-width,initial-scale=1,maximum-scale=1,user-scalable=0,viewport-fit=cover";
const OPEN = "width=device-width,initial-scale=1,viewport-fit=cover";

let browser;
let page;
let cdp;

before(async () => {
  const { outputFiles } = await build({
    stdin: {
      contents: `export { pinchZoomFeature as feature } from ${JSON.stringify(abs("src/features/layout/pinch-zoom.ts"))};
export { normalizeSettings } from ${JSON.stringify(abs("src/platform/settings.ts"))};`,
      resolveDir: root
    },
    bundle: true, format: "iife", globalName: "Zoom", platform: "browser", target: "es2022", write: false
  });
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true });
  page = await context.newPage();
  cdp = await context.newCDPSession(page);
  await page.setContent(
    `<!doctype html><html><head><meta name="viewport" content="${X_VIEWPORT}"><meta name="description" content="maximum-scale=1"></head>` +
    `<body><p style="font-size:16px">A post</p></body></html>`
  );
  await page.addScriptTag({ content: outputFiles[0].text });
  await page.evaluate(() => {
    window.ctx = (on) => ({ settings: Zoom.normalizeSettings({ accessibility: { pinchZoom: on } }) });
    window.tags = () => [...document.querySelectorAll("meta[name=viewport]")].map((meta) => meta.getAttribute("content"));
    window.settled = () => new Promise((resolve) => setTimeout(resolve, 0));
  });
});

after(() => browser?.close());

/** Chromium takes up a changed viewport tag at its next layout. X's page is never still for long. */
function scaleAfterLayout() {
  return page.evaluate(() => new Promise((resolve) => {
    document.querySelector("p").textContent += " and another one";
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(window.visualViewport.scale)));
  }));
}

async function pinch() {
  await scaleAfterLayout();
  await cdp.send("Input.synthesizePinchGesture", { x: 195, y: 400, scaleFactor: 2.5, relativeSpeed: 800 });
  return scaleAfterLayout();
}

test("two fingers enlarge the page with it on, and X's limit is back with it off", async () => {
  assert.equal(await pinch(), 1, "X's tag blocks it");
  await page.evaluate(() => Zoom.feature.init(ctx(true)));
  assert.deepEqual(await page.evaluate(() => tags()), [OPEN], "only the two limits go");
  assert.ok(await pinch() >= 2, "text has to reach 200 percent");
  await page.evaluate(() => Zoom.feature.apply(ctx(false), document));
  assert.deepEqual(await page.evaluate(() => tags()), [X_VIEWPORT]);
  assert.equal(await scaleAfterLayout(), 1);
  assert.equal(await page.evaluate(() => document.querySelector("meta[name=description]").content), "maximum-scale=1");
});

test("the limits stay gone when X writes its tag again", async () => {
  const seen = await page.evaluate(async (limited) => {
    Zoom.feature.init(ctx(true));
    const meta = document.querySelector("meta[name=viewport]");
    meta.setAttribute("content", limited);
    await settled();
    const rewritten = tags();
    const second = meta.cloneNode();
    second.setAttribute("content", limited);
    meta.replaceWith(second);
    await settled();
    const replaced = tags();
    // Hydration can leave X's own tag in place and add another next to it.
    const third = second.cloneNode();
    third.setAttribute("content", limited);
    document.head.append(third);
    await settled();
    const doubled = tags();
    Zoom.feature.destroy(ctx(true));
    const restored = tags();
    third.remove();
    return { rewritten, replaced, doubled, restored };
  }, X_VIEWPORT);
  assert.deepEqual(seen, {
    rewritten: [OPEN], replaced: [OPEN], doubled: [OPEN, OPEN], restored: [X_VIEWPORT, X_VIEWPORT]
  });
});

test("a new head is watched too, and turning it off never overwrites X's newer tag", async () => {
  const seen = await page.evaluate(async (limited) => {
    Zoom.feature.init(ctx(true));
    const head = document.createElement("head");
    head.innerHTML = `<meta name="viewport" content="${limited}">`;
    document.head.replaceWith(head);
    Zoom.feature.apply(ctx(true), document);
    const replaced = tags();
    head.querySelector("meta").content = `${limited} `;
    await settled();
    const watched = tags();
    head.querySelector("meta").content = "width=device-width";
    Zoom.feature.destroy(ctx(true));
    return { replaced, watched, after: tags() };
  }, X_VIEWPORT);
  assert.deepEqual(seen.replaced, [OPEN]);
  assert.doesNotMatch(seen.watched[0], /scalable|maximum/);
  assert.deepEqual(seen.after, ["width=device-width"]);
});

test("nothing changes while it's off, which is how it starts", async () => {
  const seen = await page.evaluate((limited) => {
    document.querySelector("meta[name=viewport]").content = limited;
    const settings = Zoom.normalizeSettings({});
    Zoom.feature.init({ settings });
    return { tags: tags(), on: settings.accessibility.pinchZoom };
  }, X_VIEWPORT);
  assert.deepEqual(seen, { tags: [X_VIEWPORT], on: false });
});
