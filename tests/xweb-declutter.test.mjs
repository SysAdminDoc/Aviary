import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

let browser;
let page;
let temp;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-xweb-declutter-"));
  const entry = path.join(temp, "entry.ts");
  await writeFile(
    entry,
    `export { layoutDeclutterFeature } from ${JSON.stringify(abs("src/features/layout/declutter.ts"))};
export { adaptXDom, revertXDom } from ${JSON.stringify(abs("src/platform/x-dom-adapter.ts"))};
export { DEFAULT_SETTINGS, normalizeSettings } from ${JSON.stringify(abs("src/platform/settings.ts"))};
export { HIDE_NAV_ITEMS } from ${JSON.stringify(abs("src/ui/control-center/constants.ts"))};`,
    "utf8"
  );
  const bundle = path.join(temp, "bundle.js");
  await build({
    entryPoints: [entry],
    outfile: bundle,
    bundle: true,
    format: "iife",
    globalName: "AviaryF441",
    platform: "browser",
    target: "es2022",
    logLevel: "silent"
  });

  browser = await chromium.launch({ headless: true });
  page = await browser.newPage();
  await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
  await page.addScriptTag({ path: bundle });
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

test("F441: all six x-web surfaces hide via opt-in toggles without affecting unrelated controls and restore cleanly", async () => {
  const result = await page.evaluate(async () => {
    document.body.innerHTML = `
      <div data-app-frame="">
        <div data-app-frame-nav="">
          <nav aria-label="Primary">
            <a id="nav-home" href="/home">Home</a>
            <a id="nav-money" href="/i/money">Money</a>
            <a id="nav-calls-path" href="/i/calls">Calls</a>
            <a id="nav-calls-sub" href="https://call.x.com/join">Call room</a>
            <a id="nav-articles" href="/compose/articles">Articles</a>
            <a id="nav-premium" href="/i/premium_sign_up">Premium</a>
            <a id="nav-profile" href="/carol">Profile</a>
            <a id="nav-external" href="https://example.com/alice">External</a>
          </nav>
          <button id="nav-switcher" aria-haspopup="menu" type="button">
            <img src="https://pbs.twimg.com/profile_images/9/me.jpg" alt="">
          </button>
        </div>
        <main>
          <section id="xweb-live-bar">
            <div><a href="/i/broadcasts/12345">Live Broadcast</a></div>
          </section>
          <div id="live-search-region" role="region" aria-label="Live search results">
            <div>Loading results...</div>
          </div>
          <section id="timeline">
            <ul>
              <li data-index="0">
                <div role="article" data-href="/alice/status/1900000000000000020">
                  <article>
                    <p>
                      <a id="post-article-link" href="/i/articles/999">Read this article</a>
                      <a id="post-money-link" href="/i/money/info">About Money</a>
                      <a id="post-call-link" href="https://call.x.com/room">Join call</a>
                      <a id="post-space-link" href="/i/spaces/999">Space link</a>
                      <a id="post-premium-link" href="/i/premium_sign_up">Get Premium</a>
                    </p>
                    <div role="group">
                      <div data-engagement-action="like"><button type="button" aria-pressed="false">1</button></div>
                    </div>
                  </article>
                </div>
              </li>
            </ul>
          </section>
        </main>
      </div>
      <div id="xweb-chat-dock" data-slot="xds-dock-item">
        <button id="xweb-chat-btn" type="button" aria-label="Chat (3 unread)">
          <svg data-icon="icon-chat"></svg>
          <span>Chat</span>
        </button>
        <span id="xweb-chat-badge" data-slot="xds-badge">3</span>
      </div>
      <div id="xweb-chat-window" data-slot="xds-dock-window">
        <svg data-icon="icon-chat"></svg>
        <div id="xweb-open-unread" role="status">2</div>
      </div>
    `;

    AviaryF441.adaptXDom(document);
    const stamps = {
      money: document.getElementById("nav-money").getAttribute("data-testid"),
      callsPath: document.getElementById("nav-calls-path").getAttribute("data-testid"),
      callsSub: document.getElementById("nav-calls-sub").getAttribute("data-testid"),
      articles: document.getElementById("nav-articles").getAttribute("data-testid"),
      premium: document.getElementById("nav-premium").getAttribute("data-testid"),
      postPremium: document.getElementById("post-premium-link").getAttribute("data-testid"),
      profile: document.getElementById("nav-profile").getAttribute("data-testid"),
      external: document.getElementById("nav-external").getAttribute("data-testid"),
      switcher: document.getElementById("nav-switcher").getAttribute("data-testid"),
      liveBar: document.getElementById("xweb-live-bar").getAttribute("data-testid"),
      liveSearch: document.getElementById("live-search-region").getAttribute("data-testid"),
      chatBadge: document.getElementById("xweb-chat-badge").getAttribute("data-testid"),
      openUnread: document.getElementById("xweb-open-unread").getAttribute("data-testid")
    };

    const defaults = AviaryF441.normalizeSettings({});
    const enabled = AviaryF441.normalizeSettings({
      layout: {
        hideMoneyNav: true,
        hideCallsNav: true,
        hideArticlesNav: true,
        hideAccountSwitcher: true,
        hideLiveBroadcastBar: true,
        hideChatDrawerBadge: true,
        hideNavItems: ["premium"]
      }
    });
    const ctx = {
      route: { href: "https://x.com/home", path: "/home", surface: "home" },
      settings: defaults,
      diagnostics: { info() {}, warn() {}, error() {} }
    };
    const feature = AviaryF441.layoutDeclutterFeature;
    const display = (id) => getComputedStyle(document.getElementById(id)).display;

    feature.init(ctx);
    const ids = [
      "nav-home",
      "nav-money",
      "nav-calls-path",
      "nav-calls-sub",
      "nav-articles",
      "nav-premium",
      "nav-profile",
      "nav-external",
      "nav-switcher",
      "xweb-live-bar",
      "live-search-region",
      "post-article-link",
      "post-money-link",
      "post-call-link",
      "post-space-link",
      "post-premium-link",
      "xweb-chat-dock",
      "xweb-chat-btn",
      "xweb-chat-badge",
      "xweb-open-unread"
    ];
    const whenDisabled = Object.fromEntries(ids.map((id) => [id, display(id)]));

    ctx.settings = enabled;
    feature.apply(ctx, document);
    const whenEnabled = Object.fromEntries(ids.map((id) => [id, display(id)]));

    ctx.settings = defaults;
    feature.apply(ctx, document);
    const whenRestored = Object.fromEntries(ids.map((id) => [id, display(id)]));

    await feature.destroy(ctx);
    AviaryF441.revertXDom(document);

    return {
      defaults: {
        hideMoneyNav: defaults.layout.hideMoneyNav,
        hideCallsNav: defaults.layout.hideCallsNav,
        hideArticlesNav: defaults.layout.hideArticlesNav,
        hideAccountSwitcher: defaults.layout.hideAccountSwitcher,
        hideLiveBroadcastBar: defaults.layout.hideLiveBroadcastBar,
        hideChatDrawerBadge: defaults.layout.hideChatDrawerBadge
      },
      navIdSupport: ["money", "calls", "articles", "account-switcher"].every((id) =>
        AviaryF441.HIDE_NAV_ITEMS.some(([offered]) => offered === id)
      ),
      stamps,
      whenDisabled,
      whenEnabled,
      whenRestored,
      teardown: {
        styleExists: document.getElementById("av-layout-declutter") !== null,
        avClasses: [...document.documentElement.classList].filter((c) => c.startsWith("av-hide-")),
        remainingStamps: document.querySelectorAll("[data-av-x]").length,
        moneyTestId: document.getElementById("nav-money").getAttribute("data-testid")
      }
    };
  });

  assert.deepEqual(result.defaults, {
    hideMoneyNav: false,
    hideCallsNav: false,
    hideArticlesNav: false,
    hideAccountSwitcher: false,
    hideLiveBroadcastBar: false,
    hideChatDrawerBadge: false
  });
  assert.equal(result.navIdSupport, true);

  // Adapter stamps
  assert.equal(result.stamps.money, "AppTabBar_Money_Link");
  assert.equal(result.stamps.callsPath, "AppTabBar_Calls_Link");
  assert.equal(result.stamps.callsSub, "AppTabBar_Calls_Link");
  assert.equal(result.stamps.articles, "AppTabBar_Articles_Link");
  assert.equal(result.stamps.premium, "premium-signup-tab");
  assert.equal(result.stamps.postPremium, null, "a Premium link inside a post isn't the nav item");
  assert.equal(result.stamps.profile, "AppTabBar_Profile_Link");
  assert.equal(result.stamps.external, null, "external host must not be stamped as profile link");
  assert.equal(result.stamps.switcher, "SideNav_AccountSwitcher_Button");
  assert.equal(result.stamps.liveBar, "LiveBroadcastBar");
  assert.equal(result.stamps.liveSearch, null, "Live search region must not be stamped as broadcast bar");
  assert.equal(result.stamps.chatBadge, "av-chat-drawer-badge");
  assert.equal(result.stamps.openUnread, null, "open chat dock window must not be stamped as collapsed badge");

  // Nothing hidden when disabled
  for (const [id, disp] of Object.entries(result.whenDisabled)) {
    assert.notEqual(disp, "none", `${id} must stay visible when disabled`);
  }

  // Only the six target surfaces hide when enabled
  const expectedHidden = [
    "nav-money",
    "nav-calls-path",
    "nav-calls-sub",
    "nav-articles",
    "nav-premium",
    "nav-switcher",
    "xweb-live-bar",
    "xweb-chat-badge"
  ];
  const expectedVisible = [
    "nav-home",
    "nav-profile",
    "nav-external",
    "live-search-region",
    "post-article-link",
    "post-money-link",
    "post-call-link",
    "post-space-link",
    "post-premium-link",
    "xweb-chat-dock",
    "xweb-chat-btn",
    "xweb-open-unread"
  ];
  for (const id of expectedHidden) {
    assert.equal(result.whenEnabled[id], "none", `${id} should be hidden when enabled`);
    assert.notEqual(result.whenRestored[id], "none", `${id} should restore when disabled`);
  }
  for (const id of expectedVisible) {
    assert.notEqual(result.whenEnabled[id], "none", `unrelated control ${id} must stay visible`);
  }

  assert.deepEqual(result.teardown, {
    styleExists: false,
    avClasses: [],
    remainingStamps: 0,
    moneyTestId: null
  });
});

test("F441: legacy X DOM hides target surfaces, preserves expanded DM unread rows and in-post links, and supports hideNavItems", async () => {
  const result = await page.evaluate(async () => {
    document.body.innerHTML = `
      <header role="banner">
        <nav aria-label="Primary">
          <a id="leg-home" data-testid="AppTabBar_Home_Link" href="/home">Home</a>
          <a id="leg-money" href="/i/money">Money</a>
          <a id="leg-calls" href="https://call.x.com/start">Calls</a>
          <a id="leg-articles" href="/i/articles">Articles</a>
        </nav>
        <button id="leg-switcher" data-testid="SideNav_AccountSwitcher_Button" type="button">Account</button>
      </header>
      <main role="main">
        <div data-testid="primaryColumn">
          <div id="leg-live" data-testid="LiveBroadcastBar">Live now</div>
          <div id="leg-live-region" role="region" aria-label="Live updates"><div>Empty list</div></div>
          <article data-testid="tweet">
            <a id="leg-post-money" href="/i/money/learn">Money info</a>
            <a id="leg-post-articles" href="/i/articles/42">Article in post</a>
            <a id="leg-post-calls" href="https://call.x.com/join">Call in post</a>
          </article>
        </div>
      </main>
      <div id="leg-dm-collapsed" data-testid="DMDrawer">
        <div id="leg-dm-collapsed-header" data-testid="DMDrawerHeader">
          <button id="leg-dm-toggle" type="button" aria-label="Messages (4 unread)">Messages</button>
          <span id="leg-dm-collapsed-badge" data-testid="badge">4</span>
        </div>
      </div>
      <div id="leg-dm-expanded" data-testid="DMDrawer">
        <div data-testid="DMDrawerHeader"><span>Messages</span></div>
        <div data-testid="DMDrawerBody">
          <div data-testid="conversation">
            <span id="leg-dm-row-unread" data-testid="badge" aria-label="2 unread">2</span>
          </div>
        </div>
      </div>
    `;

    const settings = AviaryF441.normalizeSettings({
      layout: {
        hideLiveBroadcastBar: true,
        hideChatDrawerBadge: true,
        hideNavItems: ["money", "calls", "articles", "account-switcher"]
      }
    });
    const ctx = {
      route: { href: "https://x.com/home", path: "/home", surface: "home" },
      settings,
      diagnostics: { info() {}, warn() {}, error() {} }
    };
    const feature = AviaryF441.layoutDeclutterFeature;
    const display = (id) => getComputedStyle(document.getElementById(id)).display;
    const ids = [
      "leg-home",
      "leg-money",
      "leg-calls",
      "leg-articles",
      "leg-switcher",
      "leg-live",
      "leg-live-region",
      "leg-post-money",
      "leg-post-articles",
      "leg-post-calls",
      "leg-dm-toggle",
      "leg-dm-collapsed-badge",
      "leg-dm-row-unread"
    ];

    feature.init(ctx);
    const whenEnabled = Object.fromEntries(ids.map((id) => [id, display(id)]));
    await feature.destroy(ctx);
    return { whenEnabled };
  });

  for (const id of ["leg-money", "leg-calls", "leg-articles", "leg-switcher", "leg-live", "leg-dm-collapsed-badge"]) {
    assert.equal(result.whenEnabled[id], "none", `legacy ${id} should hide`);
  }
  for (const id of [
    "leg-home",
    "leg-live-region",
    "leg-post-money",
    "leg-post-articles",
    "leg-post-calls",
    "leg-dm-toggle",
    "leg-dm-row-unread"
  ]) {
    assert.notEqual(result.whenEnabled[id], "none", `legacy unrelated ${id} must stay visible`);
  }
});
