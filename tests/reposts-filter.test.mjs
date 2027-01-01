import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

/**
 * Reposts, and people reposting their own posts.
 *
 * The row above a repost is copied from a signed-in Home timeline on X's rebuilt client
 * (2026-12-24): the repost icon in a span, then a link to whoever reposted it. A pinned post's row
 * has no link and no repost icon, and a quote post has no row at all, so both must stay.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

const repostRow = (name, reposter) => `
  <div class="text-secondary flex items-center" id="_r_${name}_-social">
    <span class="text-secondary flex w-10 shrink-0 justify-end"><svg xmlns="http://www.w3.org/2000/svg" fill="none" data-icon="icon-repost-fill" viewBox="0 0 24 24" display="flex" role="img" aria-hidden="true" width="1em" height="1em" class="size-4"><path d="M1 1"></path></svg></span>
    <div><a href="/${reposter}">Someone reposted</a></div>
  </div>`;
const pinnedRow = (name) => `
  <div class="text-secondary flex items-center" id="_r_${name}_-social">
    <span class="text-secondary flex w-10 shrink-0 justify-end"><svg data-icon="icon-pin-fill" viewBox="0 0 24 24" aria-hidden="true" class="size-4"><path d="M1 1"></path></svg></span>
    <span>Pinned</span>
  </div>`;
const quoteOf = (handle) => `
  <div data-slot="embedded-tweet-frame" role="link" tabindex="0" data-href="/${handle}/status/1900000000000000003">
    <a aria-hidden="true" href="/${handle}/status/1900000000000000003" tabindex="-1"></a>
    <article><div class="x-middot-group"><div data-anchor-to-hovered-child=""><div dir="auto">Name</div><span dir="ltr">@${handle}</span></div><span>5h</span></div>
      <div dir="auto" lang="en"><span>Quoted body</span></div></article>
  </div>`;
const embedded = quoteOf("erin");

let count = 0;
/** One post on X's rebuilt client, before Aviary has looked at it. */
function rebuilt(name, { above = "", below = "", handle = "alice" } = {}) {
  const id = `19000000000000000${String(40 + (count += 1))}`;
  const p = `_r_${name}_`;
  return `
  <li data-index="${count}" id="${name}">
    <div id="${p}" role="article" tabindex="0" data-navigation-stop="" data-href="/${handle}/status/${id}"
      aria-labelledby="${p}-promoted ${p}-social ${p}-author ${p}-time ${p}-text ${p}-attachments ${p}-counts">
      <a aria-hidden="true" href="/${handle}/status/${id}" tabindex="-1"></a>
      <article class="flex flex-col" role="none">${above}
        <div class="x-middot-group"><div data-anchor-to-hovered-child="">
          <div id="${p}-author"><span><a href="/${handle}"><div dir="auto">Name</div></a></span><span><a href="/${handle}" tabindex="-1"><span dir="ltr">@${handle}</span></a></span></div>
        </div><span><a id="${p}-time" href="/${handle}/status/${id}">2h</a></span></div>
        <div dir="auto" lang="en"><span id="${p}-text"><span>A post</span></span></div>${below}
        <div id="${p}-counts" role="group"><div data-engagement-action="like"><button type="button" aria-pressed="false"><svg></svg></button></div></div>
      </article>
    </div>
  </li>`;
}

let browser;
let page;
let temp;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-reposts-"));
  const entry = path.join(temp, "entry.ts");
  await writeFile(
    entry,
    [
      `export { filterEngineFeature } from ${JSON.stringify(abs("src/features/filtering/filter-engine.ts"))};`,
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

/** What the reader sees of each post: "shown", "dimmed" or "hidden", and the reason it carries. */
async function look(html, filter) {
  return page.evaluate(
    ({ html, filter }) => {
      document.body.innerHTML = html;
      Aviary.adaptXDom(document);
      const settings = Aviary.cloneSettings(Aviary.DEFAULT_SETTINGS);
      settings.filter.enabled = true;
      Object.assign(settings.filter, filter);
      const ctx = { settings, route: { surface: "home", path: "/home" }, diagnostics: { info() {}, warn() {}, error() {} } };
      Aviary.filterEngineFeature.init(ctx);
      const seen = {};
      for (const holder of document.querySelectorAll("li[id]")) {
        const post = holder.querySelector('[data-testid="tweet"]');
        const style = getComputedStyle(post);
        seen[holder.id] = {
          state: style.display === "none" ? "hidden" : Number(getComputedStyle(post.firstElementChild).opacity) < 1 ? "dimmed" : "shown",
          reason: getComputedStyle(post, "::before").content
        };
      }
      Aviary.filterEngineFeature.destroy(ctx);
      return seen;
    },
    { html, filter }
  );
}

const states = (seen) => Object.fromEntries(Object.entries(seen).map(([name, value]) => [name, value.state]));
const timeline = () =>
  `<main><section aria-label="Timeline"><ul>${[
    rebuilt("repost", { above: repostRow("repost", "bob") }),
    rebuilt("self", { above: repostRow("self", "Alice") }),
    rebuilt("pinned", { above: pinnedRow("pinned") }),
    rebuilt("quote", { below: embedded }),
    rebuilt("selfquote", { below: quoteOf("ALICE") }),
    rebuilt("plain")
  ].join("")}</ul></section></main>`;

test("reposts go by X's repost row, and a pinned post or a quote post stays", async () => {
  const html = timeline();
  const shown = { repost: "shown", self: "shown", pinned: "shown", quote: "shown", selfquote: "shown", plain: "shown" };
  assert.deepEqual(states(await look(html, { reposts: "hide" })), { ...shown, repost: "hidden", self: "hidden" });
  assert.deepEqual(states(await look(html, { reposts: "dim" })), { ...shown, repost: "dimmed", self: "dimmed" });
  assert.deepEqual(states(await look(html, {})), shown, "off until someone turns it on");
});

test("only a repost of the author's own post counts as a self-repost, and the reason says so", async () => {
  const html = timeline();
  const shown = { repost: "shown", self: "shown", pinned: "shown", quote: "shown", selfquote: "shown", plain: "shown" };
  assert.deepEqual(states(await look(html, { selfRepost: "hide" })), { ...shown, self: "hidden" });
  const dimmed = await look(html, { selfRepost: "dim", showReason: "dimmed" });
  assert.deepEqual(states(dimmed), { ...shown, self: "dimmed" });
  assert.equal(dimmed.self.reason, '"Dimmed: the author reposted their own post"');
  assert.deepEqual(states(await look(html, { selfRepost: "hide", whitelist: ["alice"] })), shown, "the allowlist outranks it");
});

/**
 * The older client: no `data-icon`, and the "reposted" line sits inside the link to the reposter
 * with the glyph in a column beside it. The glyph prefixes are the ones Control Panel for Twitter
 * reads that client by (repost, pinned, community); the rest of each path is made up.
 */
const REPOST_GLYPH = '<svg viewBox="0 0 24 24" aria-hidden="true"><g><path d="M4.75 3.79l4.603 4.3-1.706 1.82L6 8.38v7.37z"></path></g></svg>';
const PIN_GLYPH = '<svg viewBox="0 0 24 24" aria-hidden="true"><g><path d="M13 21l-1 2-1-2v-5H4.5v-2.287l1z"></path></g></svg>';
const COMMUNITY_GLYPH = '<svg viewBox="0 0 24 24" aria-hidden="true"><g><path d="M7.471 21H.472l.029-1.027c.184 1z"></path></g></svg>';
const olderLine = (glyph, line) => `<div><div><div>${glyph}</div></div><div>${line}</div></div>`;
function older(name, { above = "", below = "", handle = "alice" } = {}) {
  const id = `19000000000000000${String(40 + (count += 1))}`;
  return `
  <li id="${name}"><div data-testid="cellInnerDiv"><article data-testid="tweet" role="article" tabindex="0"><div>${above}
    <div data-testid="User-Name"><a href="/${handle}"><span>Name</span></a><a href="/${handle}" tabindex="-1"><span>@${handle}</span></a><a href="/${handle}/status/${id}"><time datetime="2026-12-31T12:00:00.000Z">2h</time></a></div>
    <div data-testid="tweetText" lang="en"><span>A post</span></div>${below}
    <div role="group"><button data-testid="retweet" type="button" aria-label="Repost">${REPOST_GLYPH}</button></div>
  </div></article></div></li>`;
}
const olderTimeline = () =>
  `<main><section aria-label="Timeline"><div>${[
    older("repost", { above: olderLine(REPOST_GLYPH, '<a href="/bob" dir="ltr" role="link"><span data-testid="socialContext">Bob reposted</span></a>') }),
    older("self", { above: olderLine(REPOST_GLYPH, '<a href="/Alice" dir="ltr" role="link"><span data-testid="socialContext">Alice reposted</span></a>') }),
    older("pinned", { above: olderLine(PIN_GLYPH, '<div data-testid="socialContext">Pinned</div>') }),
    older("community", { above: olderLine(COMMUNITY_GLYPH, '<a href="/i/communities/1900000000000000009" role="link"><span data-testid="socialContext">Harbor keepers</span></a>') }),
    older("plain")
  ].join("")}</div></section></main>`;

test("on the older client a repost goes by its glyph outside the action row, and pinned or community posts stay", async () => {
  const html = olderTimeline();
  const shown = { repost: "shown", self: "shown", pinned: "shown", community: "shown", plain: "shown" };
  assert.deepEqual(states(await look(html, { reposts: "hide" })), { ...shown, repost: "hidden", self: "hidden" });
  assert.deepEqual(states(await look(html, { selfRepost: "hide" })), { ...shown, self: "hidden" });
  assert.deepEqual(states(await look(html, {})), shown, "the Repost button's own glyph doesn't count");
});

test("a quote of the author's own post is a self-quote, and a quote of anyone else stays", async () => {
  const html = timeline();
  const shown = { repost: "shown", self: "shown", pinned: "shown", quote: "shown", selfquote: "shown", plain: "shown" };
  assert.deepEqual(states(await look(html, { selfQuote: "hide" })), { ...shown, selfquote: "hidden" });
  const dimmed = await look(html, { selfQuote: "dim", showReason: "dimmed" });
  assert.deepEqual(states(dimmed), { ...shown, selfquote: "dimmed" });
  assert.equal(dimmed.selfquote.reason, '"Dimmed: the author quoted their own post"');
});
