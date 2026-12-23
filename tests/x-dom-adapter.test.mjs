import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

/**
 * X's rewritten client (seen 2026-12-16) labels almost nothing with `data-testid`. The adapter
 * stamps the legacy ids on the equivalent elements so every feature keeps its selectors.
 *
 * The fixture copies the shapes measured on signed-in captures, with invented content: a
 * timeline post wrapped in `div[role="article"][aria-labelledby]` whose parts are named
 * `<prefix>-author|time|text|…`, a quoted post in `[data-slot="embedded-tweet-frame"]`, a video
 * post, a conversation's focal post (bare `div[data-navigation-stop] > article`, no parts), a
 * non-post row, the right rail, the primary navigation, and the inline composer.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

const counts = (prefix, { liked = false, reposted = false } = {}) => `
  <div id="${prefix}-counts" role="group" aria-label="3 replies, 2 reposts, 9 likes">
    <div data-engagement-action="reply"><button type="button" aria-label="3 Replies. Reply"><span class="x-engagement-pill"><svg></svg><span class="inline-flex"><span>3</span></span></span></button></div>
    <div data-engagement-action="retweet"><button type="button" data-slot="xds-menu-trigger" aria-haspopup="menu" aria-pressed="${reposted}"><span class="x-engagement-pill"><svg></svg><span class="inline-flex"><span>2</span></span></span></button></div>
    <div data-engagement-action="like"><button type="button" aria-pressed="${liked}"><span class="x-engagement-pill"><svg></svg><span class="inline-flex"><span>9</span></span></span></button></div>
    <div><span class="contents" data-engagement-action="bookmark"><button type="button" aria-pressed="false"><span class="x-engagement-pill"><svg></svg></span></button></span>
      <button data-engagement-action="share" type="button" data-slot="xds-menu-trigger" aria-haspopup="menu"><span class="x-engagement-pill"><svg></svg></span></button></div>
  </div>`;

const header = (prefix, handle) => `
  <div class="@container/post flex">
    <div class="x-middot-group">
      <div data-anchor-to-hovered-child="">
        <div class="avatar"><a href="/${handle}"><img src="https://pbs.twimg.com/profile_images/1/a.jpg" alt=""></a></div>
        <div id="${prefix}-author"><span><a href="/${handle}"><div dir="auto">Name ${handle}</div></a></span><span><a href="/${handle}" tabindex="-1"><span dir="ltr">@${handle}</span></a></span></div>
      </div>
      <span><a id="${prefix}-time" href="/${handle}/status/${handle === "alice" ? "1900000000000000020" : "1900000000000000002"}">2h</a></span>
    </div>
    <div><button data-slot="xds-menu-trigger" aria-label="More" aria-haspopup="menu" type="button"><svg></svg></button></div>
  </div>`;

const wrapper = (prefix, handle, id, body) => `
  <div id="${prefix}" role="article" tabindex="0" data-navigation-stop="" data-href="/${handle}/status/${id}"
       aria-labelledby="${prefix}-promoted ${prefix}-social ${prefix}-author ${prefix}-time ${prefix}-tombstone ${prefix}-reply ${prefix}-text ${prefix}-attachments ${prefix}-exclusivity ${prefix}-counts">
    <a aria-hidden="true" href="/${handle}/status/${id}" tabindex="-1"></a>
    <article class="flex flex-col" role="none">${body}</article>
  </div>`;

const FIXTURE = `
<div data-app-frame="">
  <div data-app-frame-nav="">
    <a id="logo" aria-label="X" href="/home"></a>
    <nav aria-label="Primary">
      <a aria-label="Home" href="/home"><svg data-icon="icon-home"></svg></a>
      <a aria-label="Search and explore" href="/explore"></a>
      <a aria-label="Notifications" href="/notifications"></a>
      <a aria-label="Follow" href="/i/connect_people"></a>
      <a aria-label="Chat" href="/i/chat"></a>
      <a aria-label="Profile" href="/carol"></a>
      <button aria-label="More menu items" aria-haspopup="menu" type="button"></button>
    </nav>
    <a id="sidebar-compose-post" href="/compose/post" aria-label="Post"></a>
    <button id="account-menu" aria-label="Account menu" aria-haspopup="menu" data-slot="xds-menu-trigger" type="button"><div class="x-avatar"><img src="https://pbs.twimg.com/profile_images/9/me.jpg" alt=""></div></button>
  </div>
  <div class="grid">
  <main>
    <header data-page-header="">
      <div role="tablist" id="home-tabs">
        <button role="tab" aria-selected="true" data-pinned-timeline="for-you">For you</button>
        <button role="tab" aria-selected="false" data-pinned-timeline="following">Following</button>
      </div>
    </header>
    <div data-composer="v1">
      <div class="flex gap-3"><div class="grid"><textarea aria-label="What's happening?"></textarea></div></div>
      <div class="mt-3 flex justify-between" id="composer-actions">
        <div><button data-slot="xds-button" aria-label="Add media" type="button"></button><button data-slot="xds-menu-trigger" aria-label="More" aria-haspopup="menu" type="button"></button></div>
        <div class="relative flex"><div class="flex"></div><button data-slot="xds-button" type="button" disabled><span>Post</span></button></div>
      </div>
    </div>
    <section aria-labelledby="_r_2_">
      <ul>
        <li data-index="0" id="row-photo">${wrapper("_r_4_", "alice", "1900000000000000020", `
          <div class="flex gap-2"><div><div data-post-avatar="true"></div></div><div>
            <span id="_r_4_-social">Bob reposted</span>
            ${header("_r_4_", "alice")}
            <div dir="auto" lang="en"><span id="_r_4_-text"><span>Photo post body</span></span></div>
            <div id="_r_4_-attachments"><div data-slot="xds-context-menu-trigger">
              <a aria-label="Image" data-engagement-action="media" href="/alice/status/1900000000000000020/photo/1"><img src="https://pbs.twimg.com/media/AAA?format=jpg&name=large" alt=""></a>
            </div></div>
            ${counts("_r_4_", { liked: true })}
          </div></div>`)}</li>
        <li data-index="1" id="row-quote">${wrapper("_r_8_", "dave", "1900000000000000002", `
          <div>${header("_r_8_", "dave")}
            <div dir="auto" lang="en"><span id="_r_8_-text"><span>Quoting this</span></span></div>
            <div id="_r_8_-attachments">
              <div data-slot="embedded-tweet-frame" id="_r_9_" role="link" tabindex="0" aria-labelledby="_r_9_" data-href="/erin/status/1900000000000000003">
                <a aria-hidden="true" href="/erin/status/1900000000000000003" tabindex="-1"></a>
                <article><div class="x-middot-group"><div data-anchor-to-hovered-child=""><div dir="auto">Erin</div><span dir="ltr">@erin</span></div><span>5h</span></div>
                  <div dir="auto" lang="en"><span>Quoted body</span></div>
                  <div><a href="/erin/status/1900000000000000003/photo/1"><img src="https://pbs.twimg.com/media/QQQ?format=jpg" alt=""></a></div>
                </article>
              </div>
            </div>
            ${counts("_r_8_")}
          </div>`)}</li>
        <li data-index="2" id="row-video">${wrapper("_r_c_", "frank", "1900000000000000004", `
          <div>${header("_r_c_", "frank")}
            <div id="_r_c_-attachments"><div aria-label="Video" data-press-control="" role="group">
              <div class="relative isolate"><video poster="https://pbs.twimg.com/amplify_video_thumb/1/img/a.jpg"></video><div data-press-control=""><button aria-label="Play"></button></div></div>
            </div></div>
            ${counts("_r_c_")}
          </div>`)}</li>
        <li data-index="3" id="row-more"><button type="button">Show more</button></li>
      </ul>
    </section>
  </main>
  <aside><div><div class="sticky">
    <form role="search"><input data-testid="SearchBox_Search_Input" role="combobox"></form>
    <section id="rail-premium"><div><h2>Subscribe to Premium</h2><a href="/i/premium_sign_up">Subscribe</a></div></section>
    <section id="rail-news"><div><h2>Today’s News</h2></div><div class="contents" id="news-body"><div><a href="/i/trending/1">Story</a></div></div></section>
    <section id="rail-trends"><div><h2>What’s happening</h2></div><div><section aria-labelledby="trending-now"><h2 id="trending-now">Trending now</h2><div>
      <div id="trend-1" role="link" tabindex="0" data-href="/search?q=%23aviary&amp;src=trend_click&amp;vertical=trends"><a aria-hidden="true" tabindex="-1" href="/search?q=%23aviary&amp;src=trend_click&amp;vertical=trends"></a><span>#aviary</span></div>
    </div></section></div></section>
    <section id="rail-follow"><div><h2>Who to follow</h2></div><div data-who-to-follow="">
      <div><div id="follow-1" role="link" tabindex="0" data-href="/zed"><a aria-hidden="true" tabindex="-1" href="/zed"></a><span>Zed</span></div></div>
    </div><a href="/i/connect_people?user_id=1">Show more</a></section>
    <nav aria-label="Footer"><a href="/tos">Terms</a></nav>
  </div></div></aside>
  </div>
</div>
<div data-base-ui-portal=""><div id="hover-card" role="presentation" data-side="bottom"><div><img src="https://pbs.twimg.com/profile_banners/1/2/600x200" alt=""><img src="https://pbs.twimg.com/profile_images/1/a.jpg" alt=""></div></div></div>
<div data-base-ui-portal=""><div id="menu-popup" role="presentation" data-side="bottom"><div role="menu"><div role="menuitem"><img src="https://pbs.twimg.com/profile_images/1/a.jpg" alt="">Switch account</div></div></div></div>`;

const FOCAL = `
<div data-app-frame="">
  <main><section><ul>
    <li data-index="0" id="row-focal"><div class="contents"><div tabindex="-1" data-navigation-stop="">
      <article class="flex flex-col">
        <div><div data-post-avatar="true"></div>
          <div class="-ms-12 flex" data-anchor-to-hovered-child=""><a href="/grace" aria-current="page"><div class="x-avatar"></div></a>
            <span><a href="/grace" aria-current="page"><div dir="auto">Grace</div></a></span><span><a href="/grace" tabindex="-1"><span dir="ltr">@grace</span></a></span></div>
          <button data-slot="xds-button" aria-label="Explain this post"></button>
          <button data-slot="xds-menu-trigger" aria-label="More" aria-haspopup="menu"></button>
        </div>
        <div dir="auto" lang="en"><span>Focal body</span></div>
        <div><span><a href="/grace/status/1900000000000000020" aria-current="page">1:44 AM · Mar 13, 2025</a></span>
          <a href="/grace/status/1900000000000000020/analytics">Views</a></div>
        <div class="mt-3">${counts("_R_1_").replace('id="_R_1_-counts" ', "")}</div>
      </article>
    </div></div></li>
  </ul></section></main>
</div>`;

const LEGACY = `
<div id="react-root"><main><div data-testid="primaryColumn">
  <div data-testid="cellInnerDiv"><article data-testid="tweet" role="article">
    <div data-testid="User-Name"><a href="/old"><span>@old</span></a><a href="/old/status/1900000000000000020"><time datetime="2025-03-13T01:44:34.000Z">Mar 13</time></a></div>
    <div data-testid="tweetText" lang="en">Legacy</div>
  </article></div>
</div></main></div>`;

let browser;
let page;
let temp;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-x-dom-"));
  const entry = path.join(temp, "entry.ts");
  await writeFile(
    entry,
    `export * from ${JSON.stringify(abs("src/platform/x-dom-adapter.ts"))};\n` +
      `export { xDomAdapterFeature } from ${JSON.stringify(abs("src/features/core/x-dom-adapter.ts"))};\n` +
      `export { extractPostCardFromArticle } from ${JSON.stringify(abs("src/features/media/post-card.ts"))};\n` +
      `export { bookmarksFeature } from ${JSON.stringify(abs("src/features/library/bookmarks-feature.ts"))};\n` +
      `export { DEFAULT_SETTINGS, cloneSettings } from ${JSON.stringify(abs("src/platform/settings.ts"))};\n`,
    "utf8"
  );
  const bundle = path.join(temp, "bundle.js");
  await build({ entryPoints: [entry], outfile: bundle, bundle: true, format: "iife", globalName: "AviaryXDom", platform: "browser", target: "es2022", logLevel: "silent" });
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage();
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

async function load(html) {
  await page.setContent(`<!doctype html><meta charset=utf-8><body>${html}</body>`);
  await page.addScriptTag({ path: path.join(temp, "bundle.js") });
}

/** `data-testid` of the element matched by `selector`, or null. */
async function idOf(selector) {
  return page.evaluate((sel) => document.querySelector(sel)?.getAttribute("data-testid") ?? null, selector);
}

/** The adapter's part marker on the element matched by `selector`, or null. */
async function partOf(selector) {
  return page.evaluate((sel) => document.querySelector(sel)?.getAttribute("data-av-x-part") ?? null, selector);
}

test("a timeline post gets the legacy post, row, text, name, action and media ids", async () => {
  await load(FIXTURE);
  const result = await page.evaluate(() => AviaryXDom.adaptXDom(document));
  assert.equal(result.rewritten, true);
  assert.ok(result.stamped > 20, `only ${result.stamped} elements stamped`);

  assert.equal(await idOf("#row-photo article"), "tweet");
  assert.equal(await idOf("#row-photo"), "cellInnerDiv");
  assert.equal(await idOf("#row-photo div[lang]"), "tweetText");
  assert.equal(await idOf("#row-photo .x-middot-group"), "User-Name");
  // `toolBar` is the composer's row in the legacy client; posts never get it (features hang
  // composer controls off it, so a post labelled toolBar would grow a Snippets button).
  assert.equal(await idOf("#_r_4_-counts"), null);
  assert.equal(await partOf("#_r_4_-time"), "time", "the permalink stands in for the legacy <time>");
  assert.equal(await idOf("#_r_4_-social"), "socialContext");
  assert.equal(await idOf("#row-photo [data-post-avatar]"), "Tweet-User-Avatar");
  assert.equal(await idOf('#row-photo a[href$="/photo/1"]'), "tweetPhoto");
  assert.equal(await idOf('#row-photo [data-engagement-action="reply"] button'), "reply");
  assert.equal(await idOf('#row-photo [data-engagement-action="retweet"] button'), "retweet");
  assert.equal(await idOf('#row-photo [data-engagement-action="like"] button'), "unlike", "a pressed like reads as unlike");
  assert.equal(await idOf('#row-photo [data-engagement-action="bookmark"] button'), "bookmark");
  assert.equal(await idOf('#row-photo [data-engagement-action="like"] .x-engagement-pill > span'), "app-text-transition-container");
  assert.equal(await idOf('#row-photo button[aria-label="More"]'), "caret");
  assert.equal(await idOf('#row-photo button[data-engagement-action="share"]'), null, "share has no legacy id and is not the caret");
  assert.equal(await idOf("#row-more"), "cellInnerDiv", "every virtualized row is a cell, posts or not");
  assert.equal(await idOf("#row-more button"), null);
});

test("a quoted post is labelled as a quote, never as a second post", async () => {
  await load(FIXTURE);
  await page.evaluate(() => AviaryXDom.adaptXDom(document));
  assert.equal(await idOf("#row-quote > div > article"), "tweet");
  assert.equal(await idOf('[data-slot="embedded-tweet-frame"]'), "quoteTweet");
  assert.equal(await idOf('[data-slot="embedded-tweet-frame"] article'), null);
  assert.equal(await idOf('[data-slot="embedded-tweet-frame"] div[lang]'), "tweetText");
  assert.equal(await idOf('[data-slot="embedded-tweet-frame"] .x-middot-group'), "User-Name");
  assert.equal(await idOf('[data-slot="embedded-tweet-frame"] a[href$="/photo/1"]'), "tweetPhoto");
  assert.equal(await idOf("#row-quote > div > article div[lang]"), "tweetText", "the quoting post keeps its own text");
  const owned = await page.evaluate(() => document.querySelectorAll('article[data-testid="tweet"]').length);
  assert.equal(owned, 3, "three posts on the page, the quote is not one of them");
});

test("video posts get the player and component ids", async () => {
  await load(FIXTURE);
  await page.evaluate(() => AviaryXDom.adaptXDom(document));
  assert.equal(await idOf('#row-video [role="group"][data-press-control]'), "videoPlayer");
  assert.equal(await idOf("#row-video .isolate"), "videoComponent");
});

test("page surfaces: column, navigation, composer and home tabs", async () => {
  await load(FIXTURE);
  await page.evaluate(() => AviaryXDom.adaptXDom(document));
  assert.equal(await idOf("main"), "primaryColumn");
  assert.equal(await idOf('nav a[href="/home"]'), "AppTabBar_Home_Link");
  assert.equal(await idOf("#logo"), null, "the X logo also links to /home but is not the Home tab");
  assert.equal(await idOf('a[href="/explore"]'), "AppTabBar_Explore_Link");
  assert.equal(await idOf('a[href="/notifications"]'), "AppTabBar_Notifications_Link");
  assert.equal(await idOf('a[href="/i/chat"]'), "AppTabBar_DirectMessage_Link");
  assert.equal(await idOf('nav a[href="/i/connect_people"]'), "AppTabBar_Follow_Link");
  assert.equal(await idOf('nav a[href="/carol"]'), "AppTabBar_Profile_Link");
  assert.equal(await idOf('nav button[aria-haspopup="menu"]'), "AppTabBar_More_Menu");
  assert.equal(await idOf("#sidebar-compose-post"), "SideNav_NewTweet_Button", "the Post button sits outside the nav");
  assert.equal(await idOf("#account-menu"), "SideNav_AccountSwitcher_Button", "so does the account switcher");
  assert.equal(await idOf('aside nav a[href="/tos"]'), null, "the rail's footer links are not navigation tabs");
  assert.equal(await idOf("[data-composer] textarea"), "tweetTextarea_0");
  assert.equal(await idOf("[data-composer] button[disabled]"), "tweetButtonInline");
  assert.equal(await idOf("#composer-actions"), "toolBar", "the composer's action row, holding icons and Post");
  assert.equal(await idOf('[data-composer] button[aria-label="Add media"]'), null);
  assert.equal(await idOf("#home-tabs"), "ScrollSnap-List");
});

test("rail surfaces: news, trends, follow suggestions; hover cards apart from menus", async () => {
  await load(FIXTURE);
  await page.evaluate(() => AviaryXDom.adaptXDom(document));
  assert.equal(await idOf("aside"), "sidebarColumn");
  // On the section's child, never the section: legacy CSS hides `div:has(> news_sidebar)`, which
  // would otherwise take the sticky wrapper and the whole rail with it.
  assert.equal(await idOf("#news-body"), "news_sidebar");
  assert.equal(await idOf("#rail-news"), null);
  assert.equal(await idOf("#trend-1"), "trend");
  assert.equal(await idOf("#follow-1"), "UserCell");
  assert.equal(await idOf("#hover-card"), "hoverCardParent");
  assert.equal(await idOf("#menu-popup"), null, "a menu with an avatar in it is still a menu");
});

test("a profile tab strip is not Home's strip", async () => {
  await load(`<div data-app-frame=""><main><div role="tablist" id="profile-tabs">
    <a role="tab" href="/carol" aria-selected="true">Posts</a><a role="tab" href="/carol/with_replies">Replies</a>
  </div></main></div>`);
  await page.evaluate(() => AviaryXDom.adaptXDom(document));
  assert.equal(await idOf("#profile-tabs"), null);
});

test("X's own test ids are never relabelled or removed", async () => {
  await load(FIXTURE);
  await page.evaluate(() => AviaryXDom.adaptXDom(document));
  assert.equal(await idOf("input[role=combobox]"), "SearchBox_Search_Input");
  const removed = await page.evaluate(() => AviaryXDom.revertXDom(document));
  assert.ok(removed > 20);
  assert.equal(await idOf("input[role=combobox]"), "SearchBox_Search_Input");
  const left = await page.evaluate(() => ({
    testIds: [...document.querySelectorAll("[data-testid]")].map((el) => el.getAttribute("data-testid")),
    stamps: document.querySelectorAll("[data-av-x]").length,
    parts: document.querySelectorAll("[data-av-x-part]").length
  }));
  assert.deepEqual(left.testIds, ["SearchBox_Search_Input"]);
  assert.equal(left.stamps, 0);
  assert.equal(left.parts, 0);
});

test("engagement state follows aria-pressed", async () => {
  await load(FIXTURE);
  const ids = await page.evaluate(() => {
    AviaryXDom.adaptXDom(document);
    const like = document.querySelector('#row-photo [data-engagement-action="like"] button');
    const repost = document.querySelector('#row-photo [data-engagement-action="retweet"] button');
    like.setAttribute("aria-pressed", "false");
    repost.setAttribute("aria-pressed", "true");
    AviaryXDom.adaptEngagementButton(like);
    AviaryXDom.adaptEngagementButton(repost);
    return [like.getAttribute("data-testid"), repost.getAttribute("data-testid")];
  });
  assert.deepEqual(ids, ["like", "unretweet"]);
});

test("the feature restamps on its own when X flips aria-pressed, and reverts on destroy", async () => {
  await load(FIXTURE);
  const observed = await page.evaluate(async () => {
    const ctx = { diagnostics: { info() {}, warn() {}, error() {} } };
    await AviaryXDom.xDomAdapterFeature.init(ctx);
    const bookmark = document.querySelector('#row-quote [data-engagement-action="bookmark"] button');
    const before = bookmark.getAttribute("data-testid");
    bookmark.setAttribute("aria-pressed", "true");
    await new Promise((resolve) => setTimeout(resolve, 0));
    const pressed = bookmark.getAttribute("data-testid");
    const status = AviaryXDom.xDomAdapterFeature.getStatus();
    await AviaryXDom.xDomAdapterFeature.destroy(ctx);
    return { before, pressed, rewritten: status.details.rewritten, after: document.querySelectorAll("[data-av-x]").length };
  });
  assert.deepEqual(observed, { before: "bookmark", pressed: "removeBookmark", rewritten: true, after: 0 });
});

test("an observer batch labels only the rows it names, plus the page surfaces", async () => {
  await load(FIXTURE);
  const ids = await page.evaluate(() => {
    const row = document.getElementById("row-video");
    AviaryXDom.adaptXDom(document, [row]);
    return {
      video: row.querySelector("article").getAttribute("data-testid"),
      photo: document.querySelector("#row-photo article").getAttribute("data-testid"),
      main: document.querySelector("main").getAttribute("data-testid")
    };
  });
  assert.deepEqual(ids, { video: "tweet", photo: null, main: "primaryColumn" });
});

test("a change inside an existing post relabels that whole post", async () => {
  await load(FIXTURE);
  const id = await page.evaluate(() => {
    const text = document.querySelector("#row-photo div[lang]");
    AviaryXDom.adaptXDom(document, [text]);
    return document.querySelector("#row-photo article").getAttribute("data-testid");
  });
  assert.equal(id, "tweet");
});

test("the focal post of a conversation has no parts, and is still found", async () => {
  await load(FOCAL);
  await page.evaluate(() => AviaryXDom.adaptXDom(document));
  assert.equal(await idOf("#row-focal article"), "tweet");
  assert.equal(await idOf("#row-focal div[lang]"), "tweetText");
  assert.equal(await idOf("#row-focal [data-anchor-to-hovered-child]"), "User-Name");
  assert.equal(await idOf('#row-focal button[aria-label="More"]'), "caret");
  assert.equal(await idOf('#row-focal [role="group"]'), null);
  assert.equal(await partOf('#row-focal a[aria-current="page"][href$="/1900000000000000020"]'), "time");
  const identity = await page.evaluate(() => {
    const post = document.querySelector("#row-focal article");
    return {
      path: AviaryXDom.postStatusPath(post),
      id: AviaryXDom.postStatusId(post),
      link: AviaryXDom.postPermalink(post)?.textContent,
      bar: AviaryXDom.postActionBar(post) === post.querySelector('[role="group"]')
    };
  });
  assert.deepEqual(identity, {
    path: "/grace/status/1900000000000000020",
    id: "1900000000000000020",
    link: "1:44 AM · Mar 13, 2025",
    bar: true
  });
});

test("permalink comes from the -time part on timeline posts", async () => {
  await load(FIXTURE);
  const identity = await page.evaluate(() => {
    const post = document.querySelector("#row-photo article");
    return { path: AviaryXDom.postStatusPath(post), id: AviaryXDom.postStatusId(post), link: AviaryXDom.postPermalink(post)?.id };
  });
  assert.deepEqual(identity, { path: "/alice/status/1900000000000000020", id: "1900000000000000020", link: "_r_4_-time" });
});

/* A repost can hold the original's `<article>` inside its own, with the engagement row on either
 * side of it. Which one X ships was unknown when this was written, so both have to work. */
const REPOST_ID = "1900000000000000020";
const repostParts = {
  social: '<span id="_r_n_-social">Bob reposted</span>',
  original: `<div data-post-avatar="true"></div>${header("_r_n_", "alice")}
    <div dir="auto" lang="en"><span id="_r_n_-text"><span>Original body</span></span></div>
    <div id="_r_n_-attachments"><a href="/alice/status/${REPOST_ID}/photo/1"><img src="https://pbs.twimg.com/media/NNN?format=jpg&name=large" alt=""></a>
      <div data-slot="embedded-tweet-frame" id="_r_q_" role="link" tabindex="0" aria-labelledby="_r_q_" data-href="/erin/status/1900000000000000003">
        <article><div class="x-middot-group"><div data-anchor-to-hovered-child=""><div dir="auto">Erin</div><span dir="ltr">@erin</span></div></div>
          <div dir="auto" lang="en"><span>Quoted body</span></div>
          <a href="/erin/status/1900000000000000003/photo/1"><img src="https://pbs.twimg.com/media/QQQ?format=jpg" alt=""></a>
        </article>
      </div></div>`
};
const REPOSTS = {
  flat: `${repostParts.social}${repostParts.original}${counts("_r_n_")}`,
  "row outside": `${repostParts.social}<article id="inner">${repostParts.original}</article>${counts("_r_n_")}`,
  "row inside": `${repostParts.social}<article id="inner">${repostParts.original}${counts("_r_n_")}</article>`
};
const repostRow = (body) => `<div data-app-frame=""><main><ul>
  <li data-index="0" id="row">${wrapper("_r_n_", "alice", REPOST_ID, body)}</li></ul></main></div>`;

const readRepost = () => {
  const posts = Array.from(document.querySelectorAll('#row article[data-testid="tweet"]'));
  const [post] = posts;
  const own = (id) => Array.from(post?.querySelectorAll(`[data-testid="${id}"]`) ?? [])
    .filter((element) => !element.closest('[data-testid="quoteTweet"]'));
  return {
    posts: posts.length,
    outermost: post === document.querySelector("#row article"),
    id: post ? AviaryXDom.postStatusId(post) : null,
    link: post ? AviaryXDom.postPermalink(post)?.id ?? null : null,
    time: own("User-Name")[0]?.querySelector('[data-av-x-part="time"]')?.id ?? null,
    social: own("socialContext")[0]?.textContent ?? null,
    text: own("tweetText")[0]?.textContent.trim() ?? null,
    menus: own("caret").length,
    photos: own("tweetPhoto").length,
    quotes: post?.querySelectorAll('[data-testid="quoteTweet"]').length ?? 0,
    row: post ? AviaryXDom.postActionBar(post)?.id ?? null : null
  };
};
const REPOST_READ = {
  posts: 1, outermost: true, id: REPOST_ID, link: "_r_n_-time", time: "_r_n_-time", social: "Bob reposted",
  text: "Original body", menus: 1, photos: 1, quotes: 1, row: "_r_n_-counts"
};

for (const [shape, body] of Object.entries(REPOSTS)) {
  test(`a repost reads as one post with the original's details (${shape})`, async () => {
    await load(repostRow(body));
    await page.evaluate(() => AviaryXDom.adaptXDom(document));
    assert.deepEqual(await page.evaluate(readRepost), REPOST_READ);
  });
}

for (const [shape, body] of Object.entries(REPOSTS)) {
  test(`a repost gives one Save locally button and a card with the original in it (${shape})`, async () => {
    await load(repostRow(body));
    const seen = await page.evaluate(async () => {
      AviaryXDom.adaptXDom(document);
      const post = document.querySelector('#row article[data-testid="tweet"]');
      const card = AviaryXDom.extractPostCardFromArticle(post);
      const ctx = {
        settings: AviaryXDom.cloneSettings(AviaryXDom.DEFAULT_SETTINGS),
        route: { surface: "home", path: "/home", href: "https://x.com/home" },
        storage: { get: async (_key, fallback) => fallback, set: async () => {}, remove: async () => {} },
        auditLog: { record: async () => {} },
        diagnostics: { info() {}, warn() {}, error() {} }
      };
      await AviaryXDom.bookmarksFeature.init(ctx);
      AviaryXDom.bookmarksFeature.apply(ctx, document);
      const buttons = document.querySelectorAll("[data-av-local-bookmark]").length;
      await AviaryXDom.bookmarksFeature.destroy(ctx);
      return { name: card.displayName, handle: card.handle, text: card.text, media: card.media.map((item) => item.ownership), buttons };
    });
    assert.deepEqual(seen, {
      name: "Name alice", handle: "alice", text: "Original body", media: ["own", "quote"], buttons: 1
    });
  });
}

test("a post X swaps for a nested repost while its row stays mounted is read again", async () => {
  await load(repostRow(REPOSTS.flat));
  await page.evaluate(() => AviaryXDom.adaptXDom(document));
  await page.evaluate((body) => {
    const post = document.querySelector("#row article");
    post.innerHTML = body;
    AviaryXDom.adaptXDom(document, [post.querySelector("#inner")]);
  }, REPOSTS["row inside"]);
  assert.deepEqual(await page.evaluate(readRepost), REPOST_READ);
});

test("an article that holds several posts doesn't swallow them", async () => {
  await load(`<div data-app-frame=""><main><article id="group">
    ${wrapper("_r_n_", "alice", REPOST_ID, REPOSTS.flat)}
    ${wrapper("_r_m_", "bob", "1900000000000000002", `${header("_r_m_", "bob")}<div dir="auto" lang="en"><span id="_r_m_-text">Second</span></div>${counts("_r_m_")}`)}
  </article></main></div>`);
  const ids = await page.evaluate(() => {
    AviaryXDom.adaptXDom(document);
    return Array.from(document.querySelectorAll('article[data-testid="tweet"]')).map((post) => AviaryXDom.postStatusId(post));
  });
  assert.deepEqual(ids, [REPOST_ID, "1900000000000000002"]);
});

test("the post action bar is the engagement row, not the video player before it", async () => {
  await load(FIXTURE);
  const bar = await page.evaluate(() => AviaryXDom.postActionBar(document.querySelector("#row-video article"))?.id ?? null);
  assert.equal(bar, "_r_c_-counts");
});

test("the legacy client is left alone and still answers the identity helpers", async () => {
  await load(LEGACY);
  const out = await page.evaluate(() => {
    const result = AviaryXDom.adaptXDom(document);
    const post = document.querySelector('article[data-testid="tweet"]');
    return {
      result,
      stamps: document.querySelectorAll("[data-av-x], [data-av-x-part]").length,
      path: AviaryXDom.postStatusPath(post),
      id: AviaryXDom.postStatusId(post)
    };
  });
  assert.deepEqual(out, {
    result: { rewritten: false, stamped: 0 },
    stamps: 0,
    path: "/old/status/1900000000000000020",
    id: "1900000000000000020"
  });
});

test("a legacy post without a timestamp never adopts its quote's permalink", async () => {
  await load(`<article data-testid="tweet" role="article"><div data-testid="User-Name"><a href="/ad"><span>@ad</span></a></div>
    <div role="link" tabindex="0"><a href="/quoted/status/1900000000000000009"><time datetime="2025-01-01T00:00:00.000Z">Jan 1</time></a></div>
  </article>`);
  const path = await page.evaluate(() => AviaryXDom.postStatusPath(document.querySelector("article")));
  assert.equal(path, null);
});

test("snowflake times refuse ids that are not Snowflakes", async () => {
  await load("<div></div>");
  const values = await page.evaluate(() => ["20", "abc", "1900000000000000020"].map((id) => AviaryXDom.snowflakeTime(id)));
  assert.deepEqual(values, [null, null, "2025-03-13T01:44:34.949Z"]);
});
