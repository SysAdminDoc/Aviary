import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";
import { importSourceModule } from "./helpers/source-import.mjs";

/**
 * X stopped showing view counts in December 2026 but still sends them with every post.
 *
 * Aviary only repeats what X already sent. It never asks for a count, so a post X said nothing
 * about shows nothing.
 */

const A = "1900000000000000001";
const B = "1900000000000000002";
const C = "1900000000000000003";

const newPost = (id, views) => ({
  __typename: "Tweet",
  rest_id: id,
  details: { full_text: "hello", created_at_ms: 1 },
  counts: { favorite_count: 5 },
  ...(views === undefined ? {} : { views })
});
const homeTimeline = (...results) => ({
  data: { home: { home_timeline_urt: { instructions: [{ entries: results.map((result) => ({ content: { itemContent: { tweet_results: { result } } } })) }] } } }
});
const payload = (body) => ({ body: JSON.stringify(body) });

test("counts are read from both of X's post shapes, quotes and reposts included", async () => {
  const { extractViewCounts } = await importSourceModule("src/platform/view-counts.ts");
  const legacy = { rest_id: B, legacy: { full_text: "old" }, views: { count: "7", state: "EnabledWithCount" } };
  const limited = { __typename: "TweetWithVisibilityResults", tweet: newPost(C, { count: "99" }) };
  const quoting = { ...newPost(A, { count: "12431" }), quoted_tweet_results: { result: legacy } };
  assert.deepEqual(new Map(extractViewCounts(payload(homeTimeline(quoting, limited)))), new Map([[A, 12431], [B, 7], [C, 99]]));
});

test("a post with no usable count is left out rather than shown as zero", async () => {
  const { extractViewCounts } = await importSourceModule("src/platform/view-counts.ts");
  for (const views of [undefined, null, {}, { state: "Enabled" }, { count: "" }, { count: "many" }, { count: "-4" }, { count: 1.5 }]) {
    assert.deepEqual(extractViewCounts(payload(homeTimeline(newPost(A, views)))), [], JSON.stringify(views));
  }
  assert.deepEqual(extractViewCounts(payload(homeTimeline(newPost(A, { count: "0" })))), [[A, 0]]);
  for (const bad of [null, {}, { body: "" }, { body: "{\"views\"" }, { body: 4 }]) {
    assert.deepEqual(extractViewCounts(bad), []);
  }
});

let browser;
let page;
let dir;

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "aviary-views-"));
  const outfile = path.join(dir, "bundle.js");
  await build({
    stdin: {
      contents: `export { viewCountsFeature } from "./src/features/layout/view-counts-feature.ts";
export { normalizeSettings } from "./src/platform/settings.ts";`,
      resolveDir: process.cwd(),
      loader: "ts"
    },
    bundle: true, format: "iife", globalName: "AviaryViews", outfile, platform: "browser", target: "es2022"
  });
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage();
  await page.setContent("<!doctype html><html lang=en><body><main></main></body></html>");
  await page.addScriptTag({ path: outfile });
  await page.evaluate(() => {
    window.article = (id, extra = "") => `<article data-testid="tweet" data-post="${id}">
      <a href="/ann/status/${id}"><time datetime="2026-12-20T00:00:00.000Z">2h</time></a>
      <div data-testid="tweetText">hello</div>
      <div role="group" aria-label="actions"><button data-testid="reply">1</button><button data-testid="like">2</button>${extra}</div>
    </article>`;
    window.boot = async (ids, counts, settings = {}, markup = "") => {
      if (window.ctx) await AviaryViews.viewCountsFeature.destroy(window.ctx);
      window.counts = new Map(counts);
      window.listeners = new Set();
      document.querySelector("main").innerHTML = ids.map((id) => window.article(id, markup)).join("");
      window.ctx = {
        settings: AviaryViews.normalizeSettings({ schemaVersion: 3, appearance: { showViewCounts: true, ...settings }, i18n: { locale: settings.locale ?? "en" } }),
        route: { surface: "home" },
        diagnostics: { info() {}, warn() {}, error() {} },
        pageBridge: {
          viewCount: (id) => window.counts.get(id),
          onViewCounts: (handler) => window.listeners.add(handler),
          offViewCounts: (handler) => window.listeners.delete(handler)
        }
      };
      await AviaryViews.viewCountsFeature.init(window.ctx);
      await AviaryViews.viewCountsFeature.apply(window.ctx, document);
    };
    window.shown = () => Object.fromEntries([...document.querySelectorAll("article")].map((el) => [
      el.dataset.post.slice(-1), el.querySelector(".av-post-views")?.innerText.replace(/\\s+/g, " ").trim() ?? null
    ]));
  });
});

after(async () => {
  await browser?.close();
  await rm(dir, { recursive: true, force: true });
});

test("each post shows its count beside X's buttons, with the full number for screen readers", async () => {
  await page.evaluate(([A, B, C]) => window.boot([A, B, C], [[A, 12431], [B, 1]]), [A, B, C]);
  const seen = await page.evaluate(() => ({
    first: document.querySelector("article .av-post-views [aria-hidden]").textContent,
    spoken: [...document.querySelectorAll(".av-post-views")].map((el) => el.querySelector(":scope > :not([aria-hidden])").textContent),
    inBar: document.querySelector(".av-post-views").closest('[role="group"]') !== null,
    third: document.querySelectorAll("article")[2].querySelector(".av-post-views") === null
  }));
  assert.deepEqual(seen, { first: "12.4K views", spoken: ["12,431 views", "1 view"], inBar: true, third: true });
  const box = await page.evaluate(() => document.querySelector(".av-post-views > :not([aria-hidden])").getBoundingClientRect().width);
  assert.ok(box <= 1, "the full number is for screen readers only");
});

test("a count that arrives after the post was drawn is filled in, and a newer one replaces it", async () => {
  await page.evaluate(([A]) => window.boot([A], []), [A]);
  assert.equal(await page.locator(".av-post-views").count(), 0);
  await page.evaluate(([A]) => { window.counts.set(A, 900); for (const tell of window.listeners) tell(); }, [A]);
  await page.locator(".av-post-views").waitFor();
  await page.evaluate(([A]) => { window.counts.set(A, 2500); for (const tell of window.listeners) tell(); }, [A]);
  await page.waitForFunction(() => document.querySelector(".av-post-views [aria-hidden]").textContent === "2.5K views");
  assert.equal(await page.locator(".av-post-views").count(), 1);
});

test("a row X reuses for another post doesn't keep the old number", async () => {
  await page.evaluate(([A, B]) => window.boot([A], [[A, 50]]).then(() => {
    document.querySelector("article a").setAttribute("href", `/ann/status/${B}`);
    return AviaryViews.viewCountsFeature.apply(window.ctx, document);
  }), [A, B]);
  assert.equal(await page.locator(".av-post-views").count(), 0);
});

test("X's own count is never repeated", async () => {
  await page.evaluate(([A]) => window.boot([A], [[A, 50]], {}, '<a href="/ann/status/1/analytics" aria-label="50 views. View post analytics">50</a>'), [A]);
  assert.equal(await page.locator(".av-post-views").count(), 0);
  await page.evaluate(([A]) => window.boot([A], [[A, 50]], {}, '<a href="/ann/status/1/analytics" aria-label="View post analytics"></a>'), [A]);
  assert.equal(await page.locator(".av-post-views").count(), 1);
});

test("Hide view counts wins, and off removes every trace", async () => {
  await page.evaluate(([A]) => window.boot([A], [[A, 50]], { hideCounts: true }), [A]);
  assert.equal(await page.locator(".av-post-views").count(), 0);
  await page.evaluate(([A]) => window.boot([A], [[A, 50]], { hideCounts: true, countMetrics: { views: false } }), [A]);
  assert.equal(await page.locator(".av-post-views").count(), 1);
  const left = await page.evaluate(async () => {
    window.ctx.settings.appearance.showViewCounts = false;
    await AviaryViews.viewCountsFeature.apply(window.ctx, document);
    return { nodes: document.querySelectorAll("[class*='av-'], [data-av-post-controls], [id^='av-']").length, listeners: window.listeners.size };
  });
  assert.deepEqual(left, { nodes: 0, listeners: 0 });
});

test("the number follows the chosen language", async () => {
  await page.evaluate(([A]) => window.boot([A], [[A, 12431]], { locale: "de" }), [A]);
  assert.match(await page.locator(".av-post-views > :not([aria-hidden])").textContent(), /^12\.431 /);
});

test("off by default, and a stored choice survives", async () => {
  const { DEFAULT_SETTINGS, normalizeSettings } = await importSourceModule("src/platform/settings.ts");
  assert.equal(DEFAULT_SETTINGS.appearance.showViewCounts, false);
  assert.equal(normalizeSettings({ appearance: { showViewCounts: true } }).appearance.showViewCounts, true);
  assert.equal(normalizeSettings({ appearance: { showViewCounts: "yes" } }).appearance.showViewCounts, false);
});
