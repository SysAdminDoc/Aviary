import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

/**
 * Photos posted without alt text (F365).
 *
 * The marker is from a signed-in capture of X's rebuilt client (2026-12-24): a described photo has
 * an ALT button beside its link, next to a hidden "read image description" span. An undescribed
 * photo has none, and its alt="Image" is X's default, which must never count as evidence alone.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

const photo = (id, n, { described }) => `
  <div data-slot="xds-context-menu-trigger">
    <a aria-label="Image" data-engagement-action="media" href="/alice/status/${id}/photo/${n}"><div><img src="https://pbs.twimg.com/media/AviaryFixtureAlt${n}?format=jpg&name=small" alt="${described ? "A cat on a step" : "Image"}"></div></a>
    ${described ? `<div><span hidden id="d${id}${n}">read image description</span><button type="button" aria-haspopup="dialog" aria-describedby="d${id}${n}"><span>ALT</span></button></div>` : ""}
  </div>`;

let count = 0;
function rebuilt(name, photos = []) {
  const id = `19000000000000000${String(60 + (count += 1))}`;
  const p = `_r_${name}_`;
  return `
  <li data-index="${count}" id="${name}">
    <div id="${p}" role="article" tabindex="0" data-navigation-stop="" data-href="/alice/status/${id}"
      aria-labelledby="${p}-social ${p}-author ${p}-time ${p}-text ${p}-attachments ${p}-counts">
      <a aria-hidden="true" href="/alice/status/${id}" tabindex="-1"></a>
      <article class="flex flex-col" role="none">
        <div class="x-middot-group"><div data-anchor-to-hovered-child="">
          <div id="${p}-author"><span><a href="/alice"><div dir="auto">Alice</div></a></span><span><a href="/alice" tabindex="-1"><span dir="ltr">@alice</span></a></span></div>
        </div><span><a id="${p}-time" href="/alice/status/${id}">2h</a></span></div>
        <div dir="auto" lang="en"><span id="${p}-text"><span>A post</span></span></div>
        ${photos.length ? `<div id="${p}-attachments">${photos.map((described, i) => photo(id, i + 1, { described })).join("")}</div>` : ""}
        <div id="${p}-counts" role="group"><div data-engagement-action="like"><button type="button" aria-pressed="false"><svg></svg></button></div></div>
      </article>
    </div>
  </li>`;
}

let browser;
let page;
let temp;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-photo-alt-"));
  const entry = path.join(temp, "entry.ts");
  await writeFile(
    entry,
    [
      `export { filterEngineFeature } from ${JSON.stringify(abs("src/features/filtering/filter-engine.ts"))};`,
      `export { mediaPresentationFeature } from ${JSON.stringify(abs("src/features/media/media-presentation.ts"))};`,
      `export { adaptXDom } from ${JSON.stringify(abs("src/platform/x-dom-adapter.ts"))};`,
      `export { DEFAULT_SETTINGS, cloneSettings } from ${JSON.stringify(abs("src/platform/settings.ts"))};`
    ].join("\n"),
    "utf8"
  );
  const bundle = path.join(temp, "bundle.js");
  await build({ entryPoints: [entry], outfile: bundle, bundle: true, format: "iife", globalName: "Aviary", platform: "browser", target: "es2022", logLevel: "silent" });
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.addScriptTag({ path: bundle });
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

const timeline = () =>
  `<main><section aria-label="Timeline"><ul>${[
    rebuilt("described", [true]),
    rebuilt("bare", [false]),
    rebuilt("mixed", [true, false]),
    rebuilt("text")
  ].join("")}</ul></section></main>`;

// The older client (signed-in probe, 2027-01-02): no ALT button, the description is the photo's alt.
function legacy(name, photos = []) {
  const id = `19000000000000001${String(60 + (count += 1))}`;
  const photoLinks = photos.map((described, i) =>
    `<div><a href="/alice/status/${id}/photo/${i + 1}"><div data-testid="tweetPhoto">` +
    `<img src="https://pbs.twimg.com/media/AviaryLegacyAlt${i + 1}?format=jpg&name=small" alt="${described ? "A cat on a step" : "Image"}"></div></a></div>`
  );
  return `
  <div data-testid="cellInnerDiv" id="${name}"><article data-testid="tweet" role="article">
    <div data-testid="User-Name"><a href="/alice"><span>@alice</span></a></div>
    <div data-testid="tweetText" lang="en">A post</div>
    ${photoLinks.length ? `<div>${photoLinks.join("")}</div>` : ""}
  </article></div>`;
}

const legacyTimeline = () =>
  `<main><section aria-label="Timeline"><div>${[
    legacy("described", [true]),
    legacy("bare", [false]),
    legacy("mixed", [true, false]),
    legacy("text")
  ].join("")}</div></section></main>`;

async function run({ filter = {}, media = {}, html = timeline(), lang = "" }) {
  return page.evaluate(
    ({ html, filter, media, lang }) => {
      document.documentElement.lang = lang;
      document.body.innerHTML = html;
      Aviary.adaptXDom(document);
      const settings = Aviary.cloneSettings(Aviary.DEFAULT_SETTINGS);
      settings.filter.enabled = true;
      Object.assign(settings.filter, filter);
      Object.assign(settings.media, media);
      const ctx = { settings, route: { surface: "home", path: "/home" }, diagnostics: { info() {}, warn() {}, error() {} } };
      Aviary.filterEngineFeature.init(ctx);
      Aviary.mediaPresentationFeature.init(ctx);
      const seen = {};
      for (const holder of document.querySelectorAll('li[id], [data-testid="cellInnerDiv"][id]')) {
        const post = holder.querySelector('[data-testid="tweet"]');
        const badges = [...holder.querySelectorAll("[data-av-alt-missing]")];
        seen[holder.id] = {
          state: getComputedStyle(post).display === "none" ? "hidden" : "shown",
          badges: badges.map((badge) => ({
            text: badge.textContent,
            role: badge.getAttribute("role"),
            insideLink: Boolean(badge.closest("a")),
            nextToPhoto: badge.previousElementSibling?.matches('a[href*="/photo/"]') === true
          })),
          badgedPhoto: badges.map((badge) => badge.previousElementSibling?.getAttribute("href")?.split("/").pop())
        };
      }
      Aviary.mediaPresentationFeature.destroy(ctx);
      Aviary.filterEngineFeature.destroy(ctx);
      return { seen, leftover: document.querySelectorAll("[data-av-alt-missing], [data-av-alt-host]").length };
    },
    { html, filter, media, lang }
  );
}

const states = (seen) => Object.fromEntries(Object.entries(seen).map(([name, value]) => [name, value.state]));

test("a rule can ask whether a post's photos are described, and a post with no photo matches neither", async () => {
  const shown = { described: "shown", bare: "shown", mixed: "shown", text: "shown" };
  const missing = await run({ filter: { rules: ["media is photo and alt is missing"] } });
  assert.deepEqual(states(missing.seen), { ...shown, bare: "hidden", mixed: "hidden" });
  const present = await run({ filter: { rules: ["alt is present"] } });
  assert.deepEqual(states(present.seen), { ...shown, described: "hidden" });
});

test("the opt-in label marks only undescribed photos, outside the link so a screen reader hears it", async () => {
  const off = await run({});
  assert.deepEqual(Object.values(off.seen).flatMap((post) => post.badges), [], "off until someone turns it on");
  const on = await run({ media: { altBadge: true } });
  assert.deepEqual(on.seen.described.badges, []);
  assert.deepEqual(on.seen.text.badges, []);
  assert.deepEqual(on.seen.bare.badges, [{ text: "No description", role: "note", insideLink: false, nextToPhoto: true }]);
  assert.deepEqual(on.seen.mixed.badgedPhoto, ["2"], "only the second photo of the pair lacks a description");
  assert.equal(on.leftover, 0, "turning the feature off takes every label away");
});

test("the older client's photos are judged by their own alt on an English page and left alone elsewhere", async () => {
  const english = await run({ media: { altBadge: true }, html: legacyTimeline(), lang: "en" });
  assert.deepEqual(english.seen.described.badges, [], "a described photo on the older client isn't labelled");
  assert.deepEqual(english.seen.bare.badges, [{ text: "No description", role: "note", insideLink: false, nextToPhoto: true }]);
  assert.deepEqual(english.seen.mixed.badgedPhoto, ["2"]);
  const missing = await run({ filter: { rules: ["media is photo and alt is missing"] }, html: legacyTimeline(), lang: "en-GB" });
  assert.deepEqual(states(missing.seen), { described: "shown", bare: "hidden", mixed: "hidden", text: "shown" });
  // X translates the default alt, so on another language the older client can't tell the two apart.
  const german = await run({ media: { altBadge: true }, filter: { rules: ["alt is missing"] }, html: legacyTimeline(), lang: "de" });
  assert.deepEqual(Object.values(german.seen).flatMap((post) => post.badges), [], "no label it can't back up");
  assert.deepEqual(states(german.seen), { described: "shown", bare: "shown", mixed: "shown", text: "shown" });
});
