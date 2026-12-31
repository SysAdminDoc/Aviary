import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

/**
 * X's rebuilt timeline reuses its rows: a pooled `li[data-key]` (no `data-index`) is emptied and
 * filled with another post while it stays mounted, and sometimes the article inside it stays too.
 * One row shows an ad, an ordinary post with a photo, a post a filter hides, then another ordinary
 * post. The real observer drives the adapter, ad protection, the filter and the media controls,
 * with no manual rescan, and each step must look like that post alone was ever in the row.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

const POSTS = [
  { handle: "brand", id: "1900000000000000020", text: "Try our product today", ad: true },
  { handle: "alice", id: "1900000000000000021", text: "A photo from the lake", photo: true },
  { handle: "bob", id: "1900000000000000022", text: "Big spoiler for the finale" },
  { handle: "carol", id: "1900000000000000023", text: "Good morning" }
];

let browser;
let page;
let temp;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-reused-rows-"));
  const entry = path.join(temp, "entry.ts");
  await writeFile(
    entry,
    [
      `export { xDomAdapterFeature } from ${JSON.stringify(abs("src/features/core/x-dom-adapter.ts"))};`,
      `export { adProtectionFeature } from ${JSON.stringify(abs("src/features/privacy/ad-protection.ts"))};`,
      `export { filterEngineFeature } from ${JSON.stringify(abs("src/features/filtering/filter-engine.ts"))};`,
      `export { mediaButtonsFeature } from ${JSON.stringify(abs("src/features/media/media-buttons.ts"))};`,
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
    globalName: "AviaryReuse",
    platform: "browser",
    target: "es2022",
    logLevel: "silent"
  });
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 900, height: 900 } });
  await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
  await page.addScriptTag({ path: bundle });
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

/** Runs the four posts through one row and returns what the row looked like after each. */
function runRow(mode) {
  return page.evaluate(
    async ({ mode, posts }) => {
      const parts = (p) => `
        ${p.ad ? `<div id="p-promoted"><span>Ad</span></div>` : ""}
        <div id="p-author"><a href="/${p.handle}"><span>@${p.handle}</span></a></div>
        <div dir="auto" lang="en"><span id="p-text"><span>${p.text}</span></span></div>
        ${p.photo ? `<div id="p-attachments"><a href="/${p.handle}/status/${p.id}/photo/1" style="display:block;width:400px;height:220px"><img src="https://pbs.twimg.com/media/AviaryFixtureReuse?format=jpg&name=small" alt="" style="width:100%;height:100%"></a></div>` : ""}`;
      const time = (p) => (p.ad ? "" : `<a id="p-time" href="/${p.handle}/status/${p.id}">2h</a>`);
      const toolbar = `
        <div id="p-counts" role="group" aria-label="3 replies, 2 reposts, 9 likes">
          <div data-engagement-action="reply"><button type="button" aria-label="Reply"></button></div>
          <div data-engagement-action="retweet"><button type="button" aria-pressed="false"></button></div>
          <div data-engagement-action="like"><button type="button" aria-pressed="false"></button></div>
        </div>`;
      const wrapper = (p) => `
        <div id="p" role="article" tabindex="0" data-href="/${p.handle}/status/${p.id}"
             aria-labelledby="p-promoted p-author p-time p-text p-attachments p-counts">
          <article role="none">${time(p)}${parts(p)}${toolbar}</article>
        </div>`;

      document.body.innerHTML = `<div data-app-frame=""><main><ul><li data-key="row-7"></li></ul></main></div>`;
      const row = document.querySelector("li[data-key]");

      const show = (p) => {
        const current = row.querySelector('[role="article"]');
        if (mode === "replace" || !current) {
          row.innerHTML = wrapper(p);
          return;
        }
        // The article, its permalink and its engagement row stay; the rest of the post changes.
        current.setAttribute("data-href", `/${p.handle}/status/${p.id}`);
        const article = current.querySelector("article");
        const kept = article.querySelector('[role="group"]');
        const link = article.querySelector("#p-time");
        for (const node of Array.from(article.childNodes)) {
          if (node !== kept && node !== link) node.remove();
        }
        if (p.ad) link?.remove();
        else if (link) link.setAttribute("href", `/${p.handle}/status/${p.id}`);
        else article.insertAdjacentHTML("afterbegin", time(p));
        kept.insertAdjacentHTML("beforebegin", parts(p));
      };

      const settings = AviaryReuse.cloneSettings(AviaryReuse.DEFAULT_SETTINGS);
      settings.privacy.blockAds = true;
      settings.filter.enabled = true;
      settings.filter.keywordRules = ["spoiler"];
      settings.media.buttons = true;
      const ctx = {
        settings,
        route: { surface: "home", path: "/home" },
        storage: { async get(_key, fallback) { return fallback; }, async set() {}, async remove() {} },
        auditLog: { async record() {} },
        limiter: { async waitForToken() {} },
        diagnostics: { info() {}, warn() {}, error() {} },
        requestApply() {}
      };
      const features = [
        AviaryReuse.xDomAdapterFeature,
        AviaryReuse.adProtectionFeature,
        AviaryReuse.filterEngineFeature,
        AviaryReuse.mediaButtonsFeature
      ];
      for (const feature of features) await feature.init?.(ctx);
      let passes = Promise.resolve();
      const stop = AviaryReuse.observeAddedElements(document.body, (nodes, scope) => {
        passes = passes.then(async () => {
          for (const feature of features) await feature.apply(ctx, scope, nodes);
        });
      });
      const settle = async () => {
        for (let round = 0; round < 3; round += 1) {
          await new Promise((resolve) => setTimeout(resolve, 200));
          await passes;
        }
        await new Promise((resolve) => requestAnimationFrame(() => resolve()));
      };

      const steps = [];
      for (const p of posts) {
        show(p);
        await settle();
        const article = row.querySelector("article");
        steps.push({
          post: p.handle,
          cell: row.getAttribute("data-testid"),
          post_stamp: article?.getAttribute("data-testid") ?? null,
          time: article?.querySelector('[data-av-x-part="time"]')?.getAttribute("href") ?? null,
          author: article?.querySelector('[data-testid="User-Name"]')?.textContent.trim() ?? null,
          adHidden: row.getAttribute("data-av-ad-hidden"),
          verdict: article?.getAttribute("data-av-filter-result") ?? null,
          cellHidden: row.getAttribute("data-av-filter-cell-hidden"),
          height: Math.round(row.getBoundingClientRect().height),
          mediaButtons: row.querySelectorAll("[data-av-media-button]").length,
          mediaAction: row.querySelectorAll("[data-av-media-action]").length
        });
      }
      stop();
      for (const feature of [...features].reverse()) await feature.destroy?.(ctx);
      return steps;
    },
    { mode, posts: POSTS }
  );
}

function assertRow(steps) {
  const [ad, photo, hidden, plain] = steps;
  for (const step of steps) {
    assert.equal(step.cell, "cellInnerDiv", `${step.post}: the pooled row was not stamped as a cell`);
    assert.equal(step.post_stamp, "tweet", `${step.post}: the post was not stamped`);
  }

  assert.equal(ad.adHidden, "post", "the ad was not hidden");
  assert.equal(ad.height, 1, `the ad's row was not folded (height ${ad.height})`);

  assert.equal(photo.adHidden, null, "the ordinary post kept the ad's hide");
  assert.equal(photo.time, "/alice/status/1900000000000000021");
  assert.equal(photo.author, "@alice");
  assert.equal(photo.verdict, null);
  assert.ok(photo.height > 100, `the ordinary post's row stayed folded (height ${photo.height})`);
  assert.ok(photo.mediaButtons > 0, "the photo got no Save control");
  assert.equal(photo.mediaAction, 1, "the post got no Download action");

  assert.equal(hidden.adHidden, null);
  assert.equal(hidden.time, "/bob/status/1900000000000000022");
  assert.equal(hidden.verdict, "hide", "the filtered post was not hidden");
  assert.equal(hidden.cellHidden, "1");
  assert.equal(hidden.height, 1, `the filtered post's row was not folded (height ${hidden.height})`);
  assert.equal(hidden.mediaButtons, 0, "the previous post's Save control stayed");
  assert.equal(hidden.mediaAction, 0, "the previous post's Download action stayed");

  assert.equal(plain.time, "/carol/status/1900000000000000023");
  assert.equal(plain.verdict, null, "the previous post's hide verdict stayed");
  assert.equal(plain.cellHidden, null);
  assert.ok(plain.height > 50, `the row stayed folded after the hidden post left (height ${plain.height})`);
}

test("a pooled row gets each new article right when X replaces the whole article", async () => {
  assertRow(await runRow("replace"));
});

test("a pooled row gets each new post right when X keeps the article and swaps its content", async () => {
  assertRow(await runRow("in-place"));
});
