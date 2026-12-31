import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";
import { importSourceModule } from "./helpers/source-import.mjs";

/**
 * X names its ads in the timeline response, in no particular language.
 *
 * The mark is on the timeline item, not on the post, so the same post can be an ad on Home and an
 * ordinary one on the advertiser's profile. Hiding has to follow the placement, never the post.
 */

const AD = "1900000000000000001";
const POST = "1900000000000000002";
const REPOST = "1900000000000000003";
const QUOTER = "1900000000000000004";

const post = (id, extra = {}) => ({ __typename: "Tweet", rest_id: id, ...extra });
const item = (result, extra = {}) => ({ content: { itemContent: { tweet_results: { result }, ...extra } } });
const timeline = (...entries) => JSON.stringify({ data: { home: { home_timeline_urt: { instructions: [{ entries }] } } } });
const mark = (extra = {}) => ({ promotedMetadata: { impression_id: "abc", ...extra } });

test("only the marked item is an ad, in both of X's spellings", async () => {
  const { extractAdMarks } = await importSourceModule("src/platform/ad-marks.ts");
  const body = timeline(
    item(post(AD), mark()),
    item({ __typename: "TweetWithVisibilityResults", tweet: post(QUOTER) }, { promoted_metadata: { impression_id: "x" } }),
    item(post(POST), { promoted_metadata: null })
  );
  assert.deepEqual(new Map(extractAdMarks({ body })), new Map([[AD, true], [QUOTER, true], [POST, false]]));
});

test("a repost carries its original, a quoted post doesn't count, and an earned mark isn't an ad", async () => {
  const { extractAdMarks } = await importSourceModule("src/platform/ad-marks.ts");
  const reposting = post(REPOST, { legacy: { retweeted_status_result: { result: post(AD) } } });
  assert.deepEqual(new Map(extractAdMarks({ body: timeline(item(reposting)) })), new Map([[REPOST, false], [AD, false]]));
  const quoting = post(QUOTER, { quoted_tweet_results: { result: post(AD) } });
  assert.deepEqual(extractAdMarks({ body: timeline(item(quoting)) }), [[QUOTER, false]]);
  assert.deepEqual(extractAdMarks({ body: timeline(item(post(POST), mark({ disclosure_type: "Earned" }))) }), [[POST, false]]);
});

test("the week-old `promotion` name still marks an ad, and an earned one still isn't", async () => {
  const { extractAdMarks } = await importSourceModule("src/platform/ad-marks.ts");
  const body = timeline(
    item(post(AD), { promotion: { impression_id: "abc" } }),
    item(post(POST), { promotion: { impression_id: "def", disclosure_type: "earned" } })
  );
  assert.deepEqual(new Map(extractAdMarks({ body })), new Map([[AD, true], [POST, false]]));
});

test("a body that can't be read marks nothing", async () => {
  const { extractAdMarks } = await importSourceModule("src/platform/ad-marks.ts");
  for (const bad of [null, {}, { body: 4 }, { body: "" }, { body: '{"tweet_results"' }, { body: timeline(item(post("x"), mark())) }]) {
    assert.deepEqual(extractAdMarks(bad), []);
  }
});

let browser;
let page;
let dir;
let answer = "{}";

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "aviary-ad-marks-"));
  const outfile = path.join(dir, "bundle.js");
  await build({
    stdin: {
      contents: `
        export { adProtectionFeature, installEarlyAdShield } from "./src/features/privacy/ad-protection.ts";
        export { createPageBridge } from "./src/platform/page-bridge.ts";
        export { installPageAgent, uninstallPageAgent } from "./src/page/page-agent.ts";
      `,
      resolveDir: process.cwd(),
      loader: "ts"
    },
    outfile,
    bundle: true,
    format: "iife",
    globalName: "Ads",
    platform: "browser",
    target: "es2022",
    logLevel: "silent"
  });
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage();
  await page.route("https://x.com/**", (route) =>
    route.fulfill({ contentType: "text/html", body: '<!doctype html><html lang="sw"><body><main></main></body></html>' })
  );
  await page.route("https://x.com/i/api/graphql/**", (route) => route.fulfill({ contentType: "application/json", body: answer }));
  await page.goto("https://x.com/home");
  await page.addScriptTag({ path: outfile });
  await page.evaluate(() => {
    // Both clients, in a language Aviary has no ad labels for. An old-client ad has no timestamp.
    const quoted = (id) => id ? `<div role="link" tabindex="0" data-testid="quoteTweet"><a href="/ad/status/${id}">q</a></div>` : "";
    window.legacy = (id, { ad = false, quotes } = {}) => `
      <div data-testid="cellInnerDiv" data-post="${id}"><article data-testid="tweet">
        ${ad ? "<span>Tangazo</span>" : `<a href="/someone/status/${id}"><time datetime="2026-12-20T12:00:00Z">2h</time></a>`}
        <div data-testid="tweetText">words</div>${quoted(quotes)}
        <a href="/someone/status/${id}/photo/1">photo</a>
        <div role="group"><button data-testid="like"></button></div>
      </article></div>`;
    window.rewritten = (id, { ad = false, quotes } = {}) => `
      <li data-index="0" data-post="${id}"><div id="p${id}" role="article" data-href="/someone/status/${id}"
          aria-labelledby="p${id}-promoted p${id}-author p${id}-time p${id}-text">
        <a aria-hidden="true" href="/someone/status/${id}"></a>
        <article role="none">${ad ? `<div id="p${id}-promoted">Tangazo</div>` : ""}
          <div id="p${id}-author">Someone</div><a id="p${id}-time" href="/someone/status/${id}">2h</a>
          <div id="p${id}-text">words</div>
          ${quotes ? `<div data-slot="embedded-tweet-frame" role="link" tabindex="0" data-href="/ad/status/${quotes}"><article><a href="/ad/status/${quotes}/photo/1">q</a></article></div>` : ""}
          <div role="group"><div data-engagement-action="like"><button aria-pressed="false"></button></div></div>
        </article></div></li>`;
    window.boot = (path = "/home") => {
      window.ctx && Ads.adProtectionFeature.destroy(window.ctx);
      window.bridge?.destroy();
      Ads.uninstallPageAgent();
      history.replaceState(null, "", path);
      document.querySelector("main").innerHTML = "";
      const diagnostics = { info() {}, warn() {}, error() {} };
      Ads.installPageAgent(window);
      window.bridge = Ads.createPageBridge({ source: "extension", diagnostics });
      window.wants = (captureAdMarks) => ({
        blockAds: true, blockBeacons: false, captureGraphql: false, captureMediaMetadata: false, forceVideoQuality: false, captureAdMarks
      });
      bridge.configure(wants(true), { provisional: true });
      window.ctx = { settings: { privacy: { blockAds: true } }, diagnostics, pageBridge: bridge };
    };
    // Whether the post is drawn. A hidden row on the rebuilt client stays in the layout at one pixel.
    window.shown = () => Object.fromEntries([...document.querySelectorAll("[data-post]")].map((el) => [
      el.dataset.post.slice(-1), el.firstElementChild.checkVisibility()
    ]));
    window.draw = (html) => {
      const host = document.createElement("div");
      host.innerHTML = html;
      document.querySelector("main").append(...host.childNodes);
    };
  });
});

after(async () => {
  await browser?.close();
  await rm(dir, { recursive: true, force: true });
});

/** X asks for a timeline; resolves with what the page itself received once Aviary has read it too. */
async function respond(body, id, placement) {
  answer = body;
  const received = await page.evaluate(async () => (await fetch("/i/api/graphql/abc123/HomeTimeline")).text());
  await page.waitForFunction(([id, placement]) => window.bridge.adPlacement(id) === placement, [id, placement]);
  return received;
}

for (const client of ["legacy", "rewritten"]) {
  test(`${client}: an ad X has named is hidden before the browser can paint it, in any language`, async () => {
    await page.evaluate(() => { window.boot(); Ads.installEarlyAdShield(window.bridge); });
    const body = timeline(item(post(AD), mark()), item(post(POST)), item(post(QUOTER, { quoted_tweet_results: { result: post(AD) } })));
    assert.equal(await respond(body, AD, "ad"), body, "X's own response is untouched");
    const seen = await page.evaluate(async ([client, AD, POST, QUOTER]) => {
      window.draw(window[client](AD, { ad: true }) + window[client](POST) + window[client](QUOTER, { quotes: AD }));
      // Mutation callbacks have run by now. No frame has.
      await Promise.resolve();
      return window.shown();
    }, [client, AD, POST, QUOTER]);
    assert.deepEqual(seen, { 1: false, 2: true, 4: true });
  });

  test(`${client}: an ad drawn before X's response arrives goes when it does`, async () => {
    await page.evaluate(async ([client, AD, POST]) => {
      window.boot();
      await Ads.adProtectionFeature.init(window.ctx);
      window.draw(window[client](AD, { ad: true }) + window[client](POST));
    }, [client, AD, POST]);
    assert.equal((await page.evaluate(() => window.shown()))[2], true);
    await respond(timeline(item(post(AD), mark()), item(post(POST))), AD, "ad");
    assert.deepEqual(await page.evaluate(() => window.shown()), { 1: false, 2: true });
  });

  test(`${client}: a post X also shows normally stays, and its ad doesn't`, async () => {
    await page.evaluate(async () => { window.boot(); await Ads.adProtectionFeature.init(window.ctx); });
    await respond(timeline(item(post(AD), mark())), AD, "ad");
    await page.evaluate(([client, AD]) => window.draw(window[client](AD)), [client, AD]);
    assert.deepEqual(await page.evaluate(() => window.shown()), { 1: false });
    await respond(timeline(item(post(AD))), AD, "both");
    assert.deepEqual(await page.evaluate(() => window.shown()), { 1: true }, "the ordinary copy comes back");
    const seen = await page.evaluate(async ([client, AD]) => {
      document.querySelector("main").textContent = "";
      window.draw(window[client](AD, { ad: true }));
      await Promise.resolve();
      return window.shown();
    }, [client, AD]);
    assert.deepEqual(seen, { 1: false });
  });
}

test("opening an advertiser's post shows it", async () => {
  await page.evaluate(async ([AD]) => { window.boot(`/someone/status/${AD}`); await Ads.adProtectionFeature.init(window.ctx); }, [AD]);
  await respond(timeline(item(post(AD), mark())), AD, "ad");
  await page.evaluate(([AD]) => window.draw(window.rewritten(AD)), [AD]);
  assert.deepEqual(await page.evaluate(() => window.shown()), { 1: true });
});

test("a trend row that links as a promoted trend hides with no label in any language", async () => {
  const hidden = await page.evaluate(async () => {
    window.boot();
    await Ads.adProtectionFeature.init(window.ctx);
    const rail = document.createElement("aside");
    const row = (name, src) =>
      `<div role="link" tabindex="0" data-testid="trend" data-trend="${name}" data-href="/search?q=%23${name}&src=${src}"><span>Inayovuma</span><span>#${name}</span></div>`;
    rail.innerHTML = row("Paid", "promoted_trend_click") + row("Plain", "trend_click");
    document.body.append(rail);
    await Ads.adProtectionFeature.apply(window.ctx, document);
    const result = Object.fromEntries(
      [...rail.querySelectorAll("[data-trend]")].map((el) => [el.dataset.trend, el.getAttribute("data-av-ad-hidden")])
    );
    rail.remove();
    return result;
  });
  assert.deepEqual(hidden, { Paid: "trend", Plain: null });
});

test("the Premium offer after posting gets one press of X's own later button, and lookalikes none", async () => {
  const result = await page.evaluate(async () => {
    window.boot();
    document.querySelector("main").innerHTML = '<div data-composer="v1"><textarea aria-label="Post text"></textarea></div>';
    const footer = (link, later = "") =>
      `<div data-slot="xds-modal-footer-actions">${link ? '<a data-slot="xds-button" href="/i/premium_sign_up?ref=post">Get Premium</a>' : ""}<button data-slot="xds-button" class="bg-btn-secondary" type="button" ${later}>Later</button></div>`;
    const surface = (name, body, foot) =>
      `<div data-slot="xds-modal-surface" role="dialog" data-open="" data-modal="${name}"><div>${body}</div>${foot}</div>`;
    const portal = document.createElement("div");
    portal.innerHTML =
      surface("offer", "<p>Upgrade</p>", footer(true)) +
      surface("body-link", '<a data-slot="xds-button" href="/i/premium_sign_up">Premium</a>', footer(false)) +
      surface("disabled", "<p>Upgrade</p>", footer(true, "disabled")) +
      `<div role="dialog">${surface("nested", "<p>Upgrade</p>", footer(true))}</div>`;
    const clicks = {};
    for (const button of portal.querySelectorAll("button")) {
      const modal = button.closest("[data-modal]");
      button.addEventListener("click", () => {
        clicks[modal.dataset.modal] = (clicks[modal.dataset.modal] ?? 0) + 1;
        if (modal.dataset.modal === "offer") setTimeout(() => modal.remove(), 30);
      });
    }
    document.body.append(portal);
    await Ads.adProtectionFeature.apply(window.ctx, document);
    await Ads.adProtectionFeature.apply(window.ctx, document);
    for (let frame = 0; frame < 20 && document.activeElement?.tagName !== "TEXTAREA"; frame += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    const focused = document.activeElement?.tagName ?? null;
    portal.remove();
    return { clicks, focused };
  });
  assert.deepEqual(result, { clicks: { offer: 1 }, focused: "TEXTAREA" });
});

test("the phone layout's open-in-app sheet gets one press of its own dismiss button, and a login dialog none", async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  try {
    const phone = await context.newPage();
    await phone.setContent(`<!doctype html><meta charset=utf-8><meta name="viewport" content="width=device-width">
      <body style="margin:0;overflow:hidden"><main>
        <div role="dialog" aria-modal="true" data-sheet="app"><a href="https://m.x.com/i/status/1900000000000000040?launch_app_store=true">Open app</a><button data-dismiss-before-hydration type="button">Not now</button></div>
        <div role="dialog" data-sheet="login"><a href="/i/flow/login">Log in</a><button data-dismiss-before-hydration type="button">Close</button></div>
        <div id="thread" inert aria-hidden="true"><article tabindex="-1" style="height:1400px">The post</article><article tabindex="-1" style="height:1400px">A reply</article></div>
      </main></body>`);
    await phone.addScriptTag({ path: path.join(dir, "bundle.js") });
    const result = await phone.evaluate(async () => {
      const clicks = {};
      for (const sheet of document.querySelectorAll("[data-sheet]")) {
        sheet.querySelector("button").addEventListener("click", () => {
          clicks[sheet.dataset.sheet] = (clicks[sheet.dataset.sheet] ?? 0) + 1;
          if (sheet.dataset.sheet !== "app") return;
          // What X's own handler does: the sheet goes and the page it covered is released.
          sheet.remove();
          const thread = document.getElementById("thread");
          thread.removeAttribute("inert");
          thread.removeAttribute("aria-hidden");
          document.body.style.overflow = "";
        });
      }
      const ctx = { settings: { privacy: { blockAds: true } }, diagnostics: { info() {}, warn() {}, error() {} } };
      await Ads.adProtectionFeature.init(ctx);
      await Ads.adProtectionFeature.apply(ctx, document);
      for (let frame = 0; frame < 10; frame += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
      const focusInMain = Boolean(document.activeElement?.closest("main"));
      const leftover = document.querySelectorAll("main [inert], main [aria-hidden='true']").length;
      Ads.adProtectionFeature.destroy(ctx);
      return { clicks, focusInMain, leftover, login: document.querySelector('[data-sheet="login"]') !== null };
    });
    const cdp = await context.newCDPSession(phone);
    // A finger dragged up the screen, the way a phone scrolls.
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 195, y: 700 }] });
    for (let y = 680; y >= 200; y -= 20) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 195, y }] });
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await phone.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const scrolled = await phone.evaluate(() => window.scrollY);
    assert.deepEqual(result, { clicks: { app: 1 }, focusInMain: true, leftover: 0, login: true });
    assert.ok(scrolled > 100, `the page didn't scroll by touch (scrollY ${scrolled})`);
  } finally {
    await context.close();
  }
});

test("turning ad blocking off brings the ads back and forgets which they were", async () => {
  await page.evaluate(async () => { window.boot(); await Ads.adProtectionFeature.init(window.ctx); });
  await respond(timeline(item(post(AD), mark())), AD, "ad");
  await page.evaluate(([AD]) => window.draw(window.legacy(AD, { ad: true })), [AD]);
  assert.deepEqual(await page.evaluate(() => window.shown()), { 1: false });
  const after = await page.evaluate(async ([AD, POST]) => {
    window.ctx.settings.privacy.blockAds = false;
    window.bridge.configure(window.wants(false));
    await Ads.adProtectionFeature.apply(window.ctx, document);
    window.draw(window.legacy(POST));
    await Promise.resolve();
    return { shown: window.shown(), placement: window.bridge.adPlacement(AD) ?? null };
  }, [AD, POST]);
  assert.deepEqual(after, { shown: { 1: true, 2: true }, placement: null });
});
