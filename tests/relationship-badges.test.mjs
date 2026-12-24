import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";

/**
 * "Follows you" and "Mutual" beside an author, from what X already sent about the account.
 * An account X said nothing about, or one that doesn't follow the viewer, gets nothing.
 */

let browser;
let page;
let dir;

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "aviary-follows-"));
  const outfile = path.join(dir, "bundle.js");
  await build({
    stdin: {
      contents: `export { relationshipBadgesFeature } from "./src/features/layout/relationship-badges.ts";
export { normalizeSettings } from "./src/platform/settings.ts";`,
      resolveDir: process.cwd(),
      loader: "ts"
    },
    bundle: true, format: "iife", globalName: "AviaryFollows", outfile, platform: "browser", target: "es2022"
  });
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage();
  await page.setContent("<!doctype html><html lang=en><body><main></main></body></html>");
  await page.addScriptTag({ path: outfile });
});

after(async () => {
  await browser?.close();
  await rm(dir, { recursive: true, force: true });
});

test("followers and mutuals get a badge by their name, everyone else nothing, and off removes them", async () => {
  const result = await page.evaluate(async () => {
    const post = (handle, quoted = "") => `<article data-testid="tweet" data-author="${handle}">
      <div data-testid="User-Name"><a href="/${handle}">${handle}</a><a href="/${handle}">@${handle}</a></div>
      <div data-testid="tweetText">hello</div>${quoted}
    </article>`;
    const quote = `<div role="link"><div data-testid="User-Name"><a href="/fan">fan</a></div></div>`;
    document.querySelector("main").innerHTML = [post("Fan"), post("pal"), post("stranger"), post("unknown"), post("late", quote)].join("");
    const known = new Map([
      ["fan", { followsYou: true, youFollow: false }],
      ["pal", { followsYou: true, youFollow: true }],
      ["stranger", { followsYou: false, youFollow: false }]
    ]);
    const listeners = new Set();
    const ctx = {
      settings: AviaryFollows.normalizeSettings({ schemaVersion: 3, appearance: { relationshipBadges: true }, i18n: { locale: "en" } }),
      route: { surface: "home" },
      diagnostics: { info() {}, warn() {}, error() {} },
      pageBridge: {
        relationship: (handle) => known.get(handle),
        onRelationships: (handler) => listeners.add(handler),
        offRelationships: (handler) => listeners.delete(handler)
      }
    };
    const shown = () => Object.fromEntries([...document.querySelectorAll("main > article")].map((el) => [
      el.dataset.author,
      [...el.querySelectorAll("[data-av-follows]")].map((badge) => ({
        text: badge.textContent,
        byName: badge.parentElement === el.querySelector('[data-testid="User-Name"]')
      }))
    ]));
    const feature = AviaryFollows.relationshipBadgesFeature;
    await feature.init(ctx);
    await feature.apply(ctx, document);
    const first = shown();
    known.set("late", { followsYou: true, youFollow: false });
    known.set("pal", { followsYou: true, youFollow: false });
    for (const tell of listeners) tell();
    await new Promise((resolve) => setTimeout(resolve, 300));
    const later = shown();
    ctx.settings.appearance.relationshipBadges = false;
    await feature.apply(ctx, document);
    const off = document.querySelectorAll("[data-av-follows]").length;
    const listening = listeners.size;
    return { first, later, off, listening };
  });
  assert.deepEqual(result.first, {
    Fan: [{ text: "Follows you", byName: true }],
    pal: [{ text: "Mutual", byName: true }],
    stranger: [],
    unknown: [],
    late: []
  });
  assert.deepEqual(result.later.late, [{ text: "Follows you", byName: true }], "an answer that comes later is filled in, never on the quoted author");
  assert.deepEqual(result.later.pal, [{ text: "Follows you", byName: true }], "a newer answer replaces the old one");
  assert.equal(result.off, 0);
  assert.equal(result.listening, 0, "off stops listening too");
});
