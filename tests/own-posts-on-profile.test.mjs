import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";
import { importSourceModule } from "./helpers/source-import.mjs";

/**
 * With "Show an account's own posts on its profile" on, a rule that only names an account stops
 * hiding that account's posts on its own profile and tabs. Anything else a rule asks about still
 * counts, and nowhere but a profile is treated as one.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

test("handle-only rules step aside for the profile's owner, and only there", async () => {
  const { profileOwner } = await importSourceModule("src/platform/x-dom-adapter.ts");
  const { compileRules } = await importSourceModule("src/features/filtering/rules.ts");
  const { compileFilters, judge } = await importSourceModule("src/features/filtering/predicates.ts");
  const { normalizeSettings } = await importSourceModule("src/platform/settings.ts");

  assert.equal(profileOwner("/Alice"), "alice");
  for (const tab of ["with_replies", "MEDIA", "highlights", "articles"]) assert.equal(profileOwner(`/alice/${tab}`), "alice");
  for (const other of ["/home", "/explore", "/i/bookmarks", "/i", "/alice/status/1900000000000000030", "/alice/likes", "/search"]) {
    assert.equal(profileOwner(other), null, other);
  }

  const rules = compileRules([
    "handle is alice",
    "handle is bob or handle is carol",
    'handle is alice and text contains "spoiler"'
  ]).rules;
  const filters = (ownProfile) =>
    compileFilters({ rules, keywords: [], regex: [], whitelist: [], premium: "off", media: {}, ownProfile, generation: 1 });
  const post = (handle, text = "hello") => ({
    handle, text, premium: false, media: { photo: false, video: false, gif: false }, quote: false, repost: false,
    aiMade: false, hasLink: false, selfRepost: false, selfQuote: false, altMissing: null,
    engagement: { replies: null, reposts: null, likes: null, views: null }
  });

  assert.equal(judge(post("alice"), filters(null)).action, "hide");
  assert.equal(judge(post("Alice"), filters("alice")).action, "show");
  assert.equal(judge(post("alice", "big spoiler"), filters("alice")).action, "hide", "a rule with words still applies");
  assert.equal(judge(post("bob"), filters("alice")).action, "hide", "another account's rule still applies");
  assert.equal(judge(post("bob"), filters("bob")).action, "show");

  assert.equal(normalizeSettings({}).filter.ownPostsOnProfile, false);
  assert.equal(normalizeSettings({ filter: { ownPostsOnProfile: true } }).filter.ownPostsOnProfile, true);
});

test("a kept article is judged again going Home, to the profile and Home again", async () => {
  const temp = await mkdtemp(path.join(tmpdir(), "aviary-own-posts-"));
  const entry = path.join(temp, "entry.ts");
  await writeFile(
    entry,
    [
      `export { filterEngineFeature } from ${JSON.stringify(abs("src/features/filtering/filter-engine.ts"))};`,
      `export { cloneSettings, DEFAULT_SETTINGS } from ${JSON.stringify(abs("src/platform/settings.ts"))};`
    ].join("\n"),
    "utf8"
  );
  const bundle = path.join(temp, "bundle.js");
  await build({ entryPoints: [entry], outfile: bundle, bundle: true, format: "iife", globalName: "AviaryOwn", platform: "browser", target: "es2022", logLevel: "silent" });
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
    await page.addScriptTag({ path: bundle });
    const verdicts = await page.evaluate(async () => {
      document.body.innerHTML = `<div data-testid="cellInnerDiv"><article data-testid="tweet">
        <div data-testid="User-Name"><a href="/alice"><span>Alice</span></a><a href="/alice"><span>@alice</span></a></div>
        <a href="/alice/status/1900000000000000030"><time datetime="2026-12-30T10:00:00.000Z">1h</time></a>
        <div data-testid="tweetText">hello</div></article></div>`;
      const settings = AviaryOwn.cloneSettings(AviaryOwn.DEFAULT_SETTINGS);
      settings.filter.enabled = true;
      settings.filter.surfaces = ["home", "profile"];
      settings.filter.rules = ["handle is alice"];
      settings.filter.ownPostsOnProfile = true;
      const ctx = {
        settings,
        route: { surface: "home", path: "/home" },
        storage: { async get(_key, fallback) { return fallback; }, async set() {}, async remove() {} },
        diagnostics: { info() {}, warn() {}, error() {} }
      };
      const article = document.querySelector("article");
      const seen = [];
      await AviaryOwn.filterEngineFeature.init(ctx);
      for (const route of [
        { surface: "home", path: "/home" },
        { surface: "profile", path: "/Alice/media" },
        { surface: "home", path: "/home" }
      ]) {
        ctx.route = route;
        await AviaryOwn.filterEngineFeature.apply(ctx, document);
        seen.push(article.getAttribute("data-av-filter-result"));
      }
      AviaryOwn.filterEngineFeature.destroy(ctx);
      return seen;
    });
    assert.deepEqual(verdicts, ["hide", null, "hide"]);
  } finally {
    await browser.close();
    await rm(temp, { recursive: true, force: true });
  }
});
