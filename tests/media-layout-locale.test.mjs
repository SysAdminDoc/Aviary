import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

import { captureHtml } from "./helpers/synthetic-capture.mjs";

/**
 * The grid media layout used to select photos by X's English label, `aria-label="Image"`, so in
 * any other X UI language the Media Archivist and Creator presets changed nothing. It now keys on
 * the `tweetPhoto` test id, which X does not translate.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

let browser;
let page;
let temp;
let bundle;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-media-layout-"));
  const entry = path.join(temp, "entry.ts");
  await writeFile(
    entry,
    `export { mediaPresentationFeature } from ${JSON.stringify(abs("src/features/media/media-presentation.ts"))};`,
    "utf8"
  );
  bundle = path.join(temp, "bundle.js");
  await build({
    entryPoints: [entry],
    outfile: bundle,
    bundle: true,
    format: "iife",
    globalName: "AviaryMediaLayout",
    platform: "browser",
    target: "es2022",
    logLevel: "silent"
  });
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

async function photoDisplay(html) {
  await page.setContent(html);
  await page.addScriptTag({ path: bundle });
  return page.evaluate(() => {
    const ctx = {
      settings: { media: { layout: "grid" } },
      diagnostics: { info() {}, warn() {}, error() {} }
    };
    AviaryMediaLayout.mediaPresentationFeature.init(ctx);
    // The post's own photo, not one inside a quote or a reply the layouts deliberately leave alone.
    const photo = [...document.querySelectorAll('article[data-testid="tweet"] [data-testid="tweetPhoto"]')]
      .find((node) => !node.closest('div[role="link"][tabindex="0"], [data-testid="quoteTweet"]'));
    const result = { found: Boolean(photo), display: photo ? getComputedStyle(photo).display : null };
    AviaryMediaLayout.mediaPresentationFeature.destroy(ctx);
    return result;
  });
}

test("the grid layout reaches photos in X's Japanese interface as well as its English one", async () => {
  const english = await captureHtml("home");
  const japanese = english
    .replace(/<html lang="[^"]*"/, '<html lang="ja"')
    .replaceAll('aria-label="Image"', 'aria-label="画像"');
  assert.notEqual(japanese, english, "the fixture must actually carry the translated label");

  const en = await photoDisplay(english);
  const ja = await photoDisplay(japanese);
  assert.deepEqual(en, { found: true, display: "grid" });
  assert.deepEqual(ja, { found: true, display: "grid" }, "a translated label must not switch the layout off");
});

/**
 * X's rebuilt client (seen live 2026-12-24) draws a three-photo post as a horizontal carousel: a
 * flex scroller inside a box sized by an inline padding-bottom, each slide as tall as the box. The
 * inline styles below copy the computed ones; Tailwind's classes are not loaded here.
 */
const REBUILT_CAROUSEL = `<!doctype html><html lang="en"><body style="margin:0">
  <main style="width:600px"><article data-testid="tweet" role="none">
    <div style="display:flex;flex-direction:column">
      <div style="position:relative;height:0;padding-bottom:calc(106.454% - 4.258px)">
        <div style="position:absolute;left:0;right:0;top:0;bottom:0">
          <div style="position:relative;height:100%">
            <div style="margin-inline:-40px;height:100%">
              <div data-scroll-fade="end" style="display:flex;overflow-x:auto;gap:4px;height:100%;padding-inline:40px">
                ${[1, 2, 3].map((n) => `<div style="flex:0 0 auto;height:100%;aspect-ratio:0.5625 / 1;overflow:hidden;position:relative">
                  <a data-testid="tweetPhoto" href="/someone/status/1900000000000000020/photo/${n}" style="display:block;width:100%;height:100%">
                    <img alt="Image" style="display:block;width:100%;height:100%;object-fit:cover" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">
                  </a></div>`).join("")}
              </div></div></div></div></div></div>
  </article></main></body></html>`;

async function carouselBoxes(layout) {
  await page.setContent(REBUILT_CAROUSEL);
  await page.addScriptTag({ path: bundle });
  return page.evaluate((layout) => {
    const ctx = { settings: { media: { layout } }, diagnostics: { info() {}, warn() {}, error() {} } };
    AviaryMediaLayout.mediaPresentationFeature.init(ctx);
    const post = document.querySelector("article").getBoundingClientRect();
    const scroller = document.querySelector("[data-scroll-fade]");
    const slides = [...scroller.children].map((slide) => {
      const r = slide.getBoundingClientRect();
      return { left: Math.round(r.left - post.left), top: Math.round(r.top - post.top), width: Math.round(r.width), height: Math.round(r.height) };
    });
    const result = { postWidth: Math.round(post.width), postHeight: Math.round(post.height), overflows: scroller.scrollWidth > scroller.clientWidth + 1, slides };
    AviaryMediaLayout.mediaPresentationFeature.destroy(ctx);
    result.marksLeft = document.querySelectorAll("[data-av-carousel], [data-av-carousel-box]").length;
    return result;
  }, layout);
}

test("the strict grid turns X's rebuilt photo carousel back into a grid", async () => {
  const grid = await carouselBoxes("grid");
  const [first, second, third] = grid.slides;
  assert.equal(grid.overflows, false, "every photo is in view, nothing scrolls sideways");
  assert.ok(Math.abs(grid.postHeight - 600 * 0.5625) <= 2, `a 16:9 box, got ${grid.postHeight}px tall`);
  assert.equal(first.left, 0);
  assert.ok(first.height >= grid.postHeight - 2, "the first of three photos fills the left column");
  assert.ok(second.left > 290 && third.left === second.left, "the other two share the right column");
  assert.ok(third.top >= second.top + second.height, "one above the other");
  assert.ok(second.left + second.width <= grid.postWidth + 1, "nothing spills past the post");
  assert.equal(grid.marksLeft, 0, "turning the feature off removes every mark");
});

test("the stacked layout puts X's rebuilt carousel one photo per row", async () => {
  const stacked = await carouselBoxes("stacked");
  const [first, second, third] = stacked.slides;
  assert.equal(stacked.overflows, false);
  for (const slide of stacked.slides) assert.equal(slide.width, 600, "each photo takes the full width");
  assert.ok(second.top >= first.top + first.height && third.top >= second.top + second.height, "one per row");
  assert.ok(stacked.postHeight >= 3 * first.height, "the post grows to hold all three");
});

test("X's own layout leaves the rebuilt carousel untouched", async () => {
  const untouched = await carouselBoxes("default");
  assert.equal(untouched.overflows, true, "the carousel still scrolls the way X draws it");
  assert.equal(untouched.slides[1].top, untouched.slides[0].top);
});

test("F546: 5+ slide carousels render 2x2 with an accessible +N button that expands and moves focus, and destroy strips all controls", async () => {
  const sixSlideHtml = `<!doctype html><html lang="en"><body style="margin:0">
    <main style="width:600px"><article data-testid="tweet" role="none">
      <div style="display:flex;flex-direction:column">
        <div style="position:relative;height:0;padding-bottom:calc(106.454% - 4.258px)">
          <div style="position:absolute;left:0;right:0;top:0;bottom:0">
            <div style="position:relative;height:100%">
              <div style="margin-inline:-40px;height:100%">
                <div data-scroll-fade="end" style="display:flex;overflow-x:auto;gap:4px;height:100%;padding-inline:40px">
                  ${[1, 2, 3, 4, 5, 6].map((n) => `<div style="flex:0 0 auto;height:100%;aspect-ratio:0.5625 / 1;overflow:hidden;position:relative">
                    <a id="slide-link-${n}" data-testid="tweetPhoto" href="/someone/status/1900000000000000021/photo/${n}" style="display:block;width:100%;height:100%">
                      <img alt="Image ${n}" style="display:block;width:100%;height:100%;object-fit:cover" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">
                    </a></div>`).join("")}
                </div></div></div></div></div></div>
    </article></main></body></html>`;

  await page.setContent(sixSlideHtml);
  await page.addScriptTag({ path: bundle });
  const outcome = await page.evaluate(() => {
    const ctx = {
      settings: { media: { layout: "grid" }, i18n: { locale: "en" } },
      diagnostics: { info() {}, warn() {}, error() {} }
    };
    AviaryMediaLayout.mediaPresentationFeature.init(ctx);
    const scroller = document.querySelector("[data-scroll-fade]");
    const button = document.querySelector("[data-av-carousel-more]");
    const visibleBefore = [...scroller.children].map((el) => getComputedStyle(el).display !== "none");
    const collapsedHeight = Math.round(document.querySelector("article").getBoundingClientRect().height);
    const beforeBtn = {
      tag: button?.tagName,
      type: button?.getAttribute("type"),
      text: button?.textContent,
      ariaLabel: button?.getAttribute("aria-label"),
      ariaExpanded: button?.getAttribute("aria-expanded")
    };

    button.click();
    const visibleAfter = [...scroller.children].map((el) => getComputedStyle(el).display !== "none");
    const expandedHeight = Math.round(document.querySelector("article").getBoundingClientRect().height);
    const focusedId = document.activeElement?.id ?? null;
    const afterBtn = {
      text: button.textContent,
      ariaExpanded: button.getAttribute("aria-expanded")
    };

    AviaryMediaLayout.mediaPresentationFeature.destroy(ctx);
    const leftovers = {
      buttons: document.querySelectorAll("[data-av-carousel-more]").length,
      attrs: document.querySelectorAll("[data-av-carousel], [data-av-carousel-box], [data-av-carousel-overflow], [data-av-carousel-expanded]").length
    };
    return { visibleBefore, collapsedHeight, beforeBtn, visibleAfter, expandedHeight, focusedId, afterBtn, leftovers };
  });

  assert.deepEqual(outcome.visibleBefore, [true, true, true, true, false, false]);
  assert.ok(Math.abs(outcome.collapsedHeight - 600 * 0.5625) <= 2);
  assert.equal(outcome.beforeBtn.tag, "BUTTON");
  assert.equal(outcome.beforeBtn.type, "button");
  assert.equal(outcome.beforeBtn.text, "+2");
  assert.equal(outcome.beforeBtn.ariaExpanded, "false");
  assert.match(outcome.beforeBtn.ariaLabel, /Show 2 more media items/);
  assert.deepEqual(outcome.visibleAfter, [true, true, true, true, true, true]);
  assert.ok(outcome.expandedHeight > outcome.collapsedHeight + 80, "expanding must remove the 16:9 clamp");
  assert.equal(outcome.focusedId, "slide-link-5", "focus must move to the first newly revealed tile");
  assert.equal(outcome.afterBtn.ariaExpanded, "true");
  assert.equal(outcome.leftovers.buttons, 0);
  assert.equal(outcome.leftovers.attrs, 0);
});

test("F546: mixed photo and video carousels keep video players sized cleanly in Grid layout", async () => {
  const mixedHtml = `<!doctype html><html lang="en"><body style="margin:0">
    <main style="width:600px"><article data-testid="tweet" role="none">
      <div style="display:flex;flex-direction:column">
        <div style="position:relative;height:0;padding-bottom:calc(106.454% - 4.258px)">
          <div style="position:absolute;left:0;right:0;top:0;bottom:0">
            <div style="position:relative;height:100%">
              <div style="margin-inline:-40px;height:100%">
                <div data-scroll-fade="end" style="display:flex;overflow-x:auto;gap:4px;height:100%;padding-inline:40px">
                  <div style="flex:0 0 auto;height:100%;aspect-ratio:1/1;overflow:hidden;position:relative">
                    <div data-testid="videoComponent"><div data-testid="videoPlayer"><video id="vid-1" controls></video></div></div>
                  </div>
                  <div style="flex:0 0 auto;height:100%;aspect-ratio:1/1;overflow:hidden;position:relative">
                    <div data-testid="videoComponent"><div data-testid="videoPlayer"><video id="vid-2" controls></video></div></div>
                  </div>
                </div></div></div></div></div></div>
    </article></main></body></html>`;

  await page.setContent(mixedHtml);
  await page.addScriptTag({ path: bundle });
  const outcome = await page.evaluate(() => {
    const ctx = {
      settings: { media: { layout: "grid" }, i18n: { locale: "en" } },
      diagnostics: { info() {}, warn() {}, error() {} }
    };
    AviaryMediaLayout.mediaPresentationFeature.init(ctx);
    const scroller = document.querySelector("[data-scroll-fade]");
    const v1 = document.getElementById("vid-1").getBoundingClientRect();
    const v2 = document.getElementById("vid-2").getBoundingClientRect();
    const marked = scroller.getAttribute("data-av-carousel");
    AviaryMediaLayout.mediaPresentationFeature.destroy(ctx);
    return {
      marked,
      v1: { width: Math.round(v1.width), height: Math.round(v1.height) },
      v2: { width: Math.round(v2.width), height: Math.round(v2.height) }
    };
  });

  assert.equal(outcome.marked, "2", "video-only/mixed carousels without tweetPhoto must still be handled");
  assert.ok(outcome.v1.width >= 250 && outcome.v1.height >= 120, `video 1 collapsed: ${JSON.stringify(outcome.v1)}`);
  assert.ok(outcome.v2.width >= 250 && outcome.v2.height >= 120, `video 2 collapsed: ${JSON.stringify(outcome.v2)}`);
});
