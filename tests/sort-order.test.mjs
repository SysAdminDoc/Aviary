import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

/**
 * Search on Latest, replies in the order the reader prefers and a profile's Media on photos, all
 * through X's own controls.
 *
 * `x` below is a small stand-in for each of X's clients: it owns the history, draws the search tabs
 * and the opened post, and opens a menu when the reply order button is pressed. The rebuilt client
 * keeps the reply order in the address (`sort_replies`), the older one keeps it in memory. Both list
 * the orders as relevant, recent, liked. The older client opens `/media` on videos, and pressing the
 * tab again opens a menu with Videos and Photos (`?filter=photo`). The rebuilt one starts on photos.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");
const POST = "/alice/status/1900000000000000001";
const REPLY = "/bob/status/1900000000000000002";

let browser;
let temp;
let bundle;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-sort-order-"));
  const entry = path.join(temp, "entry.ts");
  await writeFile(
    entry,
    `export { sortOrderFeature } from ${JSON.stringify(abs("src/features/layout/sort-order.ts"))};\n` +
      `export { cloneSettings, DEFAULT_SETTINGS, normalizeSettings } from ${JSON.stringify(abs("src/platform/settings.ts"))};\n` +
      `export { readRoute, watchRoute } from ${JSON.stringify(abs("src/platform/route.ts"))};\n` +
      `export { adaptXDom } from ${JSON.stringify(abs("src/platform/x-dom-adapter.ts"))};\n`,
    "utf8"
  );
  bundle = path.join(temp, "bundle.js");
  await build({ entryPoints: [entry], outfile: bundle, bundle: true, format: "iife", globalName: "Aviary", platform: "browser", target: "es2022", logLevel: "silent" });
  browser = await chromium.launch({ headless: true });
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

/** Runs in the page: X's side of the conversation. */
function installX(client) {
  const rebuilt = client === "rebuilt";
  const x = {
    order: 0,
    opened: 0,
    picked: [],
    sawMenu: [],
    ignorePresses: 0,
    foreignMenu: false,
    noReplies: false,
    photoShowsPost: false,
    kinds: ["video", "photo"],
    tabHasMenu: true,
    tabDelay: 0,
    menuDelay: rebuilt ? 0 : 60,
    go(to) {
      history.pushState({}, "", to);
      if (!rebuilt) x.order = 0;
      x.draw();
    },
    tab(name) {
      [...document.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === name).click();
    },
    selected: () => document.querySelector('[role="tab"][aria-selected="true"]')?.textContent ?? null,
    shownOrder() {
      if (!rebuilt) return ["relevant", "recent", "liked"][x.order];
      return { recency: "recent", likes: "liked" }[new URLSearchParams(location.search).get("sort_replies")] ?? "relevant";
    },
    choose(index) {
      document.querySelector("#sort").click();
      return new Promise((done) => setTimeout(() => { items()[index].click(); done(); }, x.menuDelay + 20));
    },
    media: () => (/\/media$/.test(location.pathname) ? new URLSearchParams(location.search).get("filter") ?? (rebuilt ? "photo" : "video") : null),
    chooseMedia(index) {
      document.querySelector("#media").click();
      return new Promise((done) => setTimeout(() => { items()[index].click(); done(); }, x.menuDelay + 20));
    },
    draw
  };
  window.x = x;
  document.body.innerHTML = '<div id="app"></div><div id="layers"></div>';
  const items = () => [...document.querySelectorAll('[role="menu"] [role^="menuitem"]')];

  let drawn = "";
  function draw() {
    // The older client keeps the page as it was underneath a photo and the composer.
    if (!rebuilt && /\/photo\/\d+$|^\/compose\//.test(location.pathname)) return;
    if (!rebuilt && x.keep && location.pathname === drawn) return;
    drawn = location.pathname;
    document.querySelector("#layers").replaceChildren();
    const app = document.querySelector("#app");
    const params = new URLSearchParams(location.search);
    const search = location.pathname === "/search" || location.pathname.startsWith("/hashtag/");
    if (search) {
      const tabs = [["Top", null], ["Latest", "live"], ["People", "user"]].map(([name, order]) => {
        const next = new URLSearchParams(params);
        next.delete("f");
        if (order) next.set("f", order);
        const on = (params.get("f") ?? null) === order;
        return `<div role="presentation"><a role="tab" aria-selected="${on}" href="${location.pathname}?${next}">${name}</a></div>`;
      });
      app.innerHTML = `<div ${rebuilt ? 'data-app-frame=""' : 'data-testid="primaryColumn"'}><main><div role="tablist">${tabs.join("")}</div></main></div>`;
      return;
    }
    const profile = /^\/(alice|bob)(?:\/media)?$/i.exec(location.pathname)?.[1].toLowerCase();
    if (profile) {
      const onMedia = location.pathname.endsWith("/media");
      const filter = params.get("filter");
      app.innerHTML = `<div ${rebuilt ? 'data-app-frame=""' : 'data-testid="primaryColumn"'}><main><div role="tablist">
        <div role="presentation"><a id="posts" role="tab" href="/${profile}" aria-haspopup="menu" aria-expanded="false" aria-selected="${!onMedia}">Posts<svg></svg></a></div>
        <div role="presentation"><a id="media" role="tab" href="/${profile}/media${filter ? `?filter=${filter}` : ""}" ${x.tabHasMenu ? 'aria-haspopup="menu" aria-expanded="false"' : ""} aria-selected="${onMedia && !x.tabDelay}">Media<svg></svg></a></div>
        </div></main></div>`;
      const tab = document.querySelector("#media");
      if (onMedia && x.tabDelay) setTimeout(() => tab.setAttribute("aria-selected", "true"), x.tabDelay);
      tab.addEventListener("click", (event) => {
        // The selected tab opens its menu. Any other press follows the link.
        if (tab.getAttribute("aria-selected") !== "true") return;
        event.preventDefault();
        event.stopPropagation();
        press(event);
      });
      return;
    }
    // A photo viewer can hold the whole post beside the photo.
    const before = document.querySelector("#sort");
    const post = x.photoShowsPost ? location.pathname.replace(/\/photo\/\d+$/, "") : location.pathname;
    if (!/\/status\/\d+$/.test(post)) {
      app.innerHTML = `<div ${rebuilt ? 'data-app-frame=""' : ""}><main><h1>Somewhere else</h1></main></div>`;
      return;
    }
    const sort = x.noReplies ? "" : `<button id="sort" type="button" aria-haspopup="menu" aria-expanded="false" aria-label="Sort replies"><span>Relevant<svg></svg></span></button>`;
    const more = '<button type="button" aria-label="More" aria-haspopup="menu" aria-expanded="false"><svg></svg></button>';
    app.innerHTML = rebuilt
      ? `<div data-app-frame=""><main><ul><li data-index="0"><div data-navigation-stop=""><article>${more}
          <div dir="auto" lang="en"><span>A post</span></div><a href="${post}" aria-current="page">1:44 AM</a>
          <div role="group"><div data-engagement-action="like"><button type="button" aria-pressed="false">9</button></div><button type="button" aria-haspopup="menu" aria-label="Share"><svg></svg></button></div>
          <div class="mt-2 flex">${sort}<a href="${post}/quotes">View quotes</a></div></article></div></li></ul></main></div>`
      : `<div data-testid="primaryColumn"><div data-testid="cellInnerDiv"><article data-testid="tweet">${more}
          <div data-testid="tweetText">A post</div><a href="${post}"><time datetime="2025-03-13T01:44:34.000Z">1:44 AM</time></a>
          <div><div role="group" id="id__1"><button data-testid="reply">1</button><button data-testid="retweet" aria-haspopup="menu">2</button><button data-testid="like">9</button></div></div>
          <div>${sort}<a href="${post}/quotes">View quotes</a></div></article></div></div>`;
    if (x.sameButton && before) document.querySelector("#sort").replaceWith(before);
    else document.querySelector("#sort")?.addEventListener("click", press);
  }

  function press(event) {
    const trigger = event.currentTarget;
    x.opened += 1;
    if (x.ignorePresses > 0) {
      x.ignorePresses -= 1;
      return;
    }
    const layers = document.querySelector("#layers");
    if (trigger.getAttribute("aria-expanded") === "true") return close();
    trigger.setAttribute("aria-expanded", "true");
    const forMedia = trigger.id === "media";
    const names = x.foreignMenu ? ["Edit", "Pin", "Delete"] : forMedia ? x.kinds : ["Relevant", "Recent", "Likes"];
    const now = forMedia ? x.kinds.indexOf(x.media()) : ["relevant", "recent", "liked"].indexOf(x.shownOrder());
    const check = (index) => (x.foreignMenu || index === now ? "<svg></svg>" : "");
    const list = names.map((name, index) =>
      rebuilt && !x.foreignMenu
        ? `<div role="menuitemradio" tabindex="-1" aria-checked="${index === now}">${name}</div>`
        : `<div role="menuitem" tabindex="0"><div>${name}</div><div>${check(index)}</div></div>`
    ).join("");
    layers.innerHTML = '<div role="menu" tabindex="-1"></div>';
    const menu = layers.firstElementChild;
    x.sawMenu.push(getComputedStyle(menu).opacity);
    menu.focus();
    const fill = () => {
      menu.innerHTML = rebuilt ? `<div role="group" aria-label="Sort replies">${list}</div>` : `<div data-testid="Dropdown">${list}</div>`;
      items().forEach((item, index) => item.addEventListener("click", () => {
        x.picked.push(names[index]);
        close();
        if (x.foreignMenu || index === now) return;
        if (forMedia) {
          history.pushState({}, "", `${location.pathname}${x.kinds[index] === "video" ? "" : `?filter=${x.kinds[index]}`}`);
          draw();
          return;
        }
        if (!rebuilt) {
          x.order = index;
          return;
        }
        const next = new URLSearchParams(location.search);
        next.delete("sort_replies");
        if (index > 0) next.set("sort_replies", ["", "recency", "likes"][index]);
        history.pushState({}, "", `${location.pathname}${next.size ? `?${next}` : ""}`);
        draw();
      }));
    };
    if (x.menuDelay) setTimeout(fill, x.menuDelay);
    else fill();
    function close() {
      layers.replaceChildren();
      trigger.setAttribute("aria-expanded", "false");
      trigger.focus();
    }
  }

  document.addEventListener("click", (event) => {
    const link = event.target.closest("a[href]");
    if (!link) return;
    event.preventDefault();
    history.pushState({}, "", link.getAttribute("href"));
    draw();
  });
  addEventListener("popstate", () => { if (!rebuilt && !x.keep) x.order = 0; draw(); });
  draw();
}

/** Runs in the page: what Aviary's start-up does around the feature. */
function installAviary(layout) {
  const settings = Aviary.cloneSettings(Aviary.DEFAULT_SETTINGS);
  Object.assign(settings.layout, layout);
  const warnings = [];
  const ctx = { settings, route: Aviary.readRoute(), diagnostics: { info() {}, warn: (message) => warnings.push(message), error: (message) => warnings.push(message) } };
  const feature = Aviary.sortOrderFeature;
  const pass = () => {
    Aviary.adaptXDom(document);
    void feature.apply(ctx, document);
  };
  window.aviary = { ctx, feature, settings, warnings, pass };
  feature.init(ctx);
  Aviary.watchRoute((route) => { ctx.route = route; pass(); });
  new MutationObserver(pass).observe(document.body, { childList: true, subtree: true });
  pass();
}

async function open(client, address, layout) {
  const page = await browser.newPage();
  const requests = [];
  await page.route("**/*", (route) => {
    requests.push(route.request().url());
    return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>X</title><body></body>" });
  });
  const startIn = async (target) => {
    await target.addScriptTag({ path: bundle });
    await target.evaluate(installX, client);
    await target.evaluate(installAviary, layout);
  };
  const start = async () => {
    await startIn(page);
    requests.length = 0;
  };
  await page.goto(`https://x.com${address}`);
  await start();
  return { start, startIn, reload: async () => { await page.reload(); await start(); }, page, requests, go: (to) => page.evaluate((next) => x.go(next), to), read: (fn, arg) => page.evaluate(fn, arg) };
}

/** Long enough for a pass and a menu that fills in late; only used to show that nothing happened. */
const settle = (page) => page.waitForTimeout(500);
const onTab = (page, name) => page.waitForFunction((wanted) => x.selected() === wanted, name, { timeout: 4000 });
const onMedia = (page, name) => page.waitForFunction((wanted) => x.media() === wanted, name, { timeout: 4000 });
const inOrder = (page, name) => page.waitForFunction((wanted) => x.shownOrder() === wanted, name, { timeout: 4000 });

for (const client of ["rebuilt", "older"]) {
  test(`${client} client: with the settings off nothing is pressed`, async () => {
    const { page, go, read } = await open(client, "/home", {});
    await go("/search?q=cats&src=typed_query");
    await settle(page);
    assert.equal(await read(() => x.selected()), "Top");
    await go(POST);
    await settle(page);
    assert.deepEqual(await read(() => [x.opened, x.shownOrder()]), [0, "relevant"]);
    await go("/alice/media");
    await settle(page);
    assert.equal(await read(() => x.opened), 0);
    await page.close();
  });

  test(`${client} client: a new search opens on Latest, and Top chosen afterwards stays`, async () => {
    const { page, requests, go, read } = await open(client, "/home", { searchLatest: true });
    await go("/search?q=cats&src=typed_query");
    await onTab(page, "Latest");
    await read(() => x.tab("Top"));
    await settle(page);
    assert.equal(await read(() => x.selected()), "Top", "choosing Top must be respected");

    await go("/search?q=dogs&src=typed_query");
    await onTab(page, "Latest");
    await go("/home");
    await settle(page);
    await go("/search?q=dogs&src=typed_query");
    await onTab(page, "Latest");
    assert.deepEqual(requests, [], "the feature sends nothing of its own");
    await page.close();
  });

  test(`${client} client: a search left on Top is still on Top after Back`, async () => {
    const { page, go, read } = await open(client, "/home", { searchLatest: true });
    await go("/search?q=cats&src=typed_query");
    await onTab(page, "Latest");
    await read(() => x.tab("Top"));
    await settle(page);
    await go("/bob");
    await settle(page);
    await page.goBack();
    await settle(page);
    assert.equal(await read(() => x.selected()), "Top");
    await page.close();
  });

  test(`${client} client: Back from Latest leaves the search instead of showing Top`, async () => {
    const { page, go, read } = await open(client, "/home", { searchLatest: true });
    await go("/search?q=cats&src=typed_query");
    await onTab(page, "Latest");
    await settle(page);
    await page.goBack();
    await page.waitForFunction(() => location.pathname === "/home", null, { timeout: 4000 });
    await settle(page);
    assert.equal(await read(() => location.pathname), "/home");
    await page.close();
  });

  test(`${client} client: another tab, or a link that names one, is left alone`, async () => {
    const { page, go, read } = await open(client, "/home", { searchLatest: true });
    await go("/search?q=cats&f=user");
    await settle(page);
    assert.equal(await read(() => x.selected()), "People");
    await read(() => x.tab("Top"));
    await settle(page);
    assert.equal(await read(() => x.selected()), "Top", "Top was picked for this search");
    await go("/hashtag/birds?src=hashtag_click");
    await onTab(page, "Latest");
    await page.close();
  });

  for (const [replyOrder, shown] of [["recent", "recent"], ["likes", "liked"]]) {
    test(`${client} client: an opened post shows its replies ${shown} first`, async () => {
      const { page, requests, go, read } = await open(client, "/home", { replyOrder });
      await go(POST);
      await inOrder(page, shown);
      await settle(page);
      const after = await read(() => ({
        opened: x.opened,
        picked: x.picked.length,
        menus: document.querySelectorAll('[role="menu"]').length,
        opacity: x.sawMenu,
        focusOnButton: document.activeElement?.id === "sort",
        styles: document.querySelectorAll("style").length,
        path: location.pathname
      }));
      assert.deepEqual(after, { opened: 1, picked: 1, menus: 0, opacity: ["0"], focusOnButton: false, styles: 0, path: POST });
      assert.deepEqual(requests, []);
      await page.close();
    });
  }

  test(`${client} client: an order picked on one post is kept there, and the next post follows the setting`, async () => {
    const { page, go, read } = await open(client, "/home", { replyOrder: "recent" });
    await go(POST);
    await inOrder(page, "recent");
    await read(() => x.choose(0));
    await settle(page);
    assert.equal(await read(() => x.shownOrder()), "relevant", "the reader's own choice must stay");
    await go(REPLY);
    await inOrder(page, "recent");
    await page.close();
  });

  test(`${client} client: a menu that isn't the reply order is closed untouched`, async () => {
    const { page, go, read } = await open(client, "/home", { replyOrder: "recent" });
    await read(() => { x.foreignMenu = true; });
    await go(POST);
    await page.waitForFunction(() => aviary.warnings.length === 1, null, { timeout: 6000 });
    await settle(page);
    assert.deepEqual(await read(() => [x.picked, document.querySelectorAll('[role="menu"]').length, document.querySelectorAll("style").length]), [[], 0, 0]);
    await page.close();
  });

  test(`${client} client: a page that isn't listening yet is pressed again`, async () => {
    const { page, go, read } = await open(client, "/home", { replyOrder: "recent" });
    await read(() => { x.ignorePresses = 2; });
    await go(POST);
    await inOrder(page, "recent");
    assert.equal(await read(() => x.opened), 3);
    await page.close();
  });

  test(`${client} client: a post without replies has nothing to press`, async () => {
    const { page, go, read } = await open(client, "/home", { replyOrder: "recent" });
    await read(() => { x.noReplies = true; });
    await go(POST);
    await settle(page);
    assert.deepEqual(await read(() => [x.opened, aviary.warnings]), [0, []]);
    // The first reply arrives while the post is open.
    await read(() => { x.noReplies = false; x.draw(); });
    await inOrder(page, "recent");
    await page.close();
  });

  test(`${client} client: turning it off or stopping Aviary leaves nothing behind`, async () => {
    const { page, go, read } = await open(client, "/home", { replyOrder: "recent", searchLatest: true });
    await read(() => { x.ignorePresses = 1000; });
    await go(POST);
    await page.waitForFunction(() => x.opened > 0, null, { timeout: 4000 });
    await read(() => { aviary.feature.destroy(aviary.ctx); aviary.settings.layout.replyOrder = "default"; aviary.settings.layout.searchLatest = false; });
    const pressed = await read(() => x.opened);
    await page.waitForTimeout(900);
    assert.deepEqual(await read(() => [x.opened, document.querySelectorAll("style").length]), [pressed, 0]);
    await go("/search?q=cats");
    await settle(page);
    assert.equal(await read(() => x.selected()), "Top");
    await page.close();
  });
}

test("rebuilt client: Back from a sorted post returns to the page before it in one press", async () => {
  const { page, go, read } = await open("rebuilt", "/home", { replyOrder: "recent" });
  await go(POST);
  await inOrder(page, "recent");
  await go("/bob");
  await settle(page);
  await page.goBack();
  await inOrder(page, "recent");
  await settle(page);
  assert.equal(await read(() => location.pathname), POST, "Back to the post itself is an ordinary step");
  await page.goBack();
  await page.waitForFunction(() => location.pathname === "/home", null, { timeout: 4000 });
  await page.close();
});

test("rebuilt client: an order in the address wins, and Back keeps the reader's own", async () => {
  const { page, go, read } = await open("rebuilt", "/home", { replyOrder: "recent" });
  await go(`${POST}?sort_replies=likes`);
  await settle(page);
  assert.deepEqual(await read(() => [x.opened, x.shownOrder()]), [0, "liked"]);
  await read(() => x.choose(0));
  await settle(page);
  await go("/bob");
  await settle(page);
  await page.goBack();
  await settle(page);
  assert.equal(await read(() => x.shownOrder()), "relevant");
  await page.close();
});

test("older client: closing a photo or the composer keeps the order picked on the post under it", async () => {
  const { page, go, read } = await open("older", "/home", { replyOrder: "recent" });
  await go(POST);
  await inOrder(page, "recent");
  await read(() => x.choose(0));
  await settle(page);
  await read(() => { x.keep = true; });
  for (const over of [`${POST}/photo/1`, "/compose/post"]) {
    await go(over);
    await settle(page);
    await page.goBack();
    await settle(page);
    assert.equal(await read(() => x.shownOrder()), "relevant", over);
  }
  await page.close();
});

test("older client: the next post is sorted too when X keeps the same button for it", async () => {
  const { page, go, read } = await open("older", "/home", { replyOrder: "recent" });
  await read(() => { x.sameButton = true; });
  await go(POST);
  await inOrder(page, "recent");
  await settle(page);
  await read(() => document.querySelector("#sort").setAttribute("data-first", ""));
  await go(REPLY);
  await inOrder(page, "recent");
  assert.deepEqual(await read(() => [document.querySelector("#sort").hasAttribute("data-first"), x.opened]), [true, 2]);
  await page.close();
});

for (const [name, client, layout, address, want] of [
  ["a sorted post", "rebuilt", { replyOrder: "recent" }, POST, (page) => inOrder(page, "recent")],
  ["a search on Latest", "older", { searchLatest: true }, "/search?q=cats", (page) => onTab(page, "Latest")],
  ["Media on photos", "older", { mediaPhotos: true }, "/alice/media", (page) => onMedia(page, "photo")]
]) {
  test(`${client} client: Back from ${name} passes over the unsorted page after a reload, and so does Forward`, async () => {
    const { page, go, read, reload } = await open(client, "/home", layout);
    await go(address);
    await want(page);
    const sorted = await read(() => location.href);
    await reload();
    await settle(page);
    assert.equal(await read(() => location.href), sorted);
    await page.goBack();
    await page.waitForFunction(() => location.pathname === "/home", null, { timeout: 4000 });
    await settle(page);
    assert.equal(await read(() => location.pathname), "/home");
    await page.goForward();
    await want(page);
    await settle(page);
    assert.equal(await read(() => location.href), sorted, "Forward");
    await page.close();
  });
}

test("a search opened from another site is on Latest again after Back and Forward", async () => {
  const { page, start } = await open("rebuilt", "/home", { searchLatest: true });
  await page.goto("https://example.com/");
  await page.goto("https://x.com/search?q=dogs");
  await start();
  await onTab(page, "Latest");
  await settle(page);
  await page.goBack();
  await page.waitForURL("https://example.com/");
  await page.goForward();
  await page.waitForURL("https://x.com/search?q=dogs");
  await start();
  await onTab(page, "Latest");
  await page.goBack();
  await page.waitForURL("https://example.com/");
  await page.close();
});

test("a page the browser kept while another site was open comes back on Latest too", async () => {
  const { page, read, start } = await open("rebuilt", "/home", { searchLatest: true });
  await page.goto("https://example.com/");
  await page.goto("https://x.com/search?q=dogs");
  // A page that's kept hears nothing until it's shown again, so its last step back goes unnoticed.
  await page.evaluate(() => {
    const listen = navigation.addEventListener.bind(navigation);
    navigation.addEventListener = (type, listener) => listen(type, (event) => { if (!window.kept) listener(event); });
  });
  await start();
  await onTab(page, "Latest");
  await settle(page);
  const back = (persisted) => read(async (persisted) => {
    window.kept = true;
    await navigation.back().finished;
    window.kept = false;
    dispatchEvent(new PageTransitionEvent("pageshow", { persisted }));
    aviary.pass();
  }, persisted);
  await back(true);
  await onTab(page, "Latest");
  await settle(page);
  assert.equal(await read(() => location.search), "?q=dogs&f=live");
  assert.equal(await read(() => navigation.currentEntry.index + 1), await read(() => navigation.entries().length));
  // The same event also ends an ordinary load, where start-up has already looked.
  await back(false);
  await settle(page);
  assert.equal(await read(() => x.selected()), "Top");
  await page.close();
});

test("Forward from another site keeps the pages the reader had opened after the search", async () => {
  const { page, read, go, start } = await open("rebuilt", "/home", { searchLatest: true, replyOrder: "recent" });
  await page.goto("https://example.com/");
  await page.goto("https://x.com/search?q=dogs");
  await start();
  await onTab(page, "Latest");
  await go(POST);
  await inOrder(page, "recent");
  await settle(page);
  for (const where of [/f=live/, /^https:\/\/example\.com\/$/]) {
    await page.goBack();
    await page.waitForURL(where);
    await settle(page);
  }
  await page.goForward();
  await page.waitForURL(/x\.com/);
  await start();
  await onTab(page, "Latest");
  await settle(page);
  assert.equal(await read(() => navigation.currentEntry.index + 3), await read(() => navigation.entries().length), "the post and its order are still ahead");
  await page.goForward();
  await inOrder(page, "recent");
  await settle(page);
  assert.equal(await read(() => location.pathname), POST);
  assert.equal(await read(() => navigation.currentEntry.index + 1), await read(() => navigation.entries().length));
  await page.close();
});

for (const [name, to, layout, where] of [
  ["a search", "/search?q=cats", { searchLatest: true }, () => x.selected()],
  ["a post", POST, { replyOrder: "recent" }, () => x.shownOrder()]
]) {
  test(`${name} opened in a new tab stays as chosen after Back, since there is nothing before it`, async () => {
    const { page, read, startIn } = await open("rebuilt", "/home", layout);
    await page.context().route("**/*", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>X</title><body></body>" }));
    const [tab] = await Promise.all([page.waitForEvent("popup"), read((address) => void window.open(address), to)]);
    await tab.waitForLoadState();
    await startIn(tab);
    const chosen = name === "a search" ? "Latest" : "recent";
    await tab.waitForFunction((wanted) => (x.selected?.() === wanted || x.shownOrder?.() === wanted), chosen, { timeout: 4000 });
    await settle(tab);
    const address = tab.url();
    for (const reloaded of [false, true]) {
      if (reloaded) {
        await tab.reload();
        await startIn(tab);
        await settle(tab);
      }
      await tab.evaluate(() => history.back());
      await settle(tab);
      await tab.waitForFunction((wanted) => location.href === wanted, address, { timeout: 4000 });
      assert.equal(await tab.evaluate(where), chosen, reloaded ? "after a reload" : "at once");
    }
    // Pages after it are gone back through as usual.
    await tab.evaluate(() => x.go("/bob"));
    await settle(tab);
    await tab.goBack();
    await settle(tab);
    assert.equal(tab.url(), address);
    await tab.close();
    await page.close();
  });
}

test("a page picked from the browser's own history list stays, and so does one whose next page changed", async () => {
  const { page, go, read } = await open("rebuilt", "/home", { searchLatest: true });
  await go("/search?q=cats");
  await onTab(page, "Latest");
  await go("/bob");
  await settle(page);
  await read(() => history.go(-2));
  await onTab(page, "Top");
  await settle(page);
  assert.equal(await read(() => x.selected()), "Top");
  await go("/alice");
  await settle(page);
  await read(() => history.go(-2));
  await page.waitForFunction(() => location.pathname === "/home", null, { timeout: 4000 });
  await page.goForward();
  await settle(page);
  assert.deepEqual(await read(() => [location.pathname, x.selected()]), ["/search", "Top"]);
  await page.close();
});

test("the tab's own note of what to pass over goes when the setting does, and odd contents are ignored", async () => {
  const { page, go, read, reload } = await open("rebuilt", "/home", { searchLatest: true });
  const kept = () => read(() => sessionStorage.getItem("aviary.sort-order.hops"));
  assert.equal(await kept(), null);
  await go("/search?q=cats");
  await onTab(page, "Latest");
  await settle(page);
  assert.equal(JSON.parse(await kept()).length, 1);
  await read(() => { aviary.settings.layout.searchLatest = false; aviary.pass(); });
  assert.equal(await kept(), null);
  for (const odd of ["{", "7", '{"a":1}', "[7,null]"]) {
    await read((text) => sessionStorage.setItem("aviary.sort-order.hops", text), odd);
    await reload();
    assert.deepEqual(await read(() => aviary.warnings), [], odd);
  }
  await go("/search?q=dogs");
  await onTab(page, "Latest");
  await settle(page);
  await read(() => aviary.feature.destroy(aviary.ctx));
  assert.equal(await kept(), null);
  await page.close();
});

test("a photo is not an opened post, even with the post beside it", async () => {
  const { page, go, read } = await open("rebuilt", "/home", { replyOrder: "recent" });
  await read(() => { x.photoShowsPost = true; });
  await go(`${POST}/photo/1`);
  await settle(page);
  assert.deepEqual(await read(() => [document.querySelector("#sort") !== null, x.opened]), [true, 0]);
  await go(POST);
  await inOrder(page, "recent");
  await page.close();
});

test("older client: Back to a post it has forgotten uses the chosen order again", async () => {
  const { page, go, read } = await open("older", "/home", { replyOrder: "recent" });
  await go(POST);
  await inOrder(page, "recent");
  await go("/bob");
  await settle(page);
  await page.goBack();
  await inOrder(page, "recent");
  assert.equal(await read(() => x.opened), 2);
  await page.close();
});

test("older client: a profile's Media opens on photos, and Back returns to the profile", async () => {
  const { page, requests, go, read } = await open("older", "/home", { mediaPhotos: true });
  await go("/alice");
  await settle(page);
  assert.equal(await read(() => x.opened), 0, "the Posts tab has a menu too, and it isn't this one");
  await read(() => x.tab("Media"));
  await onMedia(page, "photo");
  await settle(page);
  const after = await read(() => ({
    opened: x.opened,
    picked: x.picked,
    menus: document.querySelectorAll('[role="menu"]').length,
    opacity: x.sawMenu,
    styles: document.querySelectorAll("style").length,
    warnings: aviary.warnings
  }));
  assert.deepEqual(after, { opened: 1, picked: ["photo"], menus: 0, opacity: ["0"], styles: 0, warnings: [] });
  await page.goBack();
  await page.waitForFunction(() => location.pathname === "/alice", null, { timeout: 4000 });
  await settle(page);
  assert.equal(await read(() => location.pathname), "/alice");
  assert.deepEqual(requests, [], "the feature sends nothing of its own");

  // Going back wasn't a choice of videos, and neither is leaving through another tab.
  for (const visit of ["after Back", "after Posts"]) {
    await read(() => x.tab("Media"));
    await onMedia(page, "photo");
    await settle(page);
    assert.equal(await read(() => x.media()), "photo", visit);
    await read(() => x.tab("Posts"));
    await settle(page);
  }
  await page.close();
});

test("older client: Videos chosen afterwards stays until another profile's Media is opened", async () => {
  const { page, go, read } = await open("older", "/alice", { mediaPhotos: true });
  await read(() => x.tab("Media"));
  await onMedia(page, "photo");
  await settle(page);
  await read(() => x.chooseMedia(0));
  await settle(page);
  assert.equal(await read(() => x.media()), "video", "the reader's own choice must stay");

  await go(POST);
  await settle(page);
  await page.goBack();
  await settle(page);
  assert.equal(await read(() => x.media()), "video", "Back from a post");
  await read(() => x.tab("Posts"));
  await settle(page);
  await read(() => x.tab("Media"));
  await settle(page);
  assert.equal(await read(() => x.media()), "video", "Media opened again on the same profile");

  await go("/bob/media");
  await onMedia(page, "photo");
  await go("/alice/media");
  await onMedia(page, "photo");

  await settle(page);
  await read(() => x.chooseMedia(0));
  await settle(page);
  await read(() => { aviary.settings.layout.mediaPhotos = false; aviary.pass(); aviary.settings.layout.mediaPhotos = true; aviary.pass(); });
  await onMedia(page, "photo");
  await page.close();
});

test("older client: Media that names a filter, or that Back or a reload leads to, is left alone", async () => {
  const { page, go, read, reload } = await open("older", "/alice", { mediaPhotos: true });
  await go("/alice/media?filter=video");
  await settle(page);
  assert.deepEqual(await read(() => [x.opened, x.media()]), [0, "video"]);
  await read(() => { aviary.settings.layout.mediaPhotos = false; aviary.pass(); });
  await go("/bob/media");
  await go("/home");
  await read(() => { aviary.settings.layout.mediaPhotos = true; aviary.pass(); });
  await page.goBack();
  await settle(page);
  assert.deepEqual(await read(() => [x.opened, x.media()]), [0, "video"], "after Back");
  await reload();
  await settle(page);
  assert.deepEqual(await read(() => [x.opened, x.media()]), [0, "video"], "after a reload");
  await go("/home");
  await go("/bob/media");
  await onMedia(page, "photo");
  await page.close();
});

test("older client: the Media tab isn't pressed before it is the selected one", async () => {
  const { page, go, read } = await open("older", "/alice", { mediaPhotos: true });
  await read(() => { x.tabDelay = 300; });
  const before = await read(() => history.length);
  // An address can be typed in any case. X's tab has the name as the account writes it.
  await go("/ALICE/media");
  await onMedia(page, "photo");
  assert.deepEqual(await read(() => [x.opened, history.length]), [1, before + 2]);
  await page.close();
});

for (const [name, change] of [
  ["with other items", { foreignMenu: true }],
  ["that starts with Photos", { kinds: ["photo", "video"] }],
  ["with a third choice", { kinds: ["video", "live", "photo"] }]
]) {
  test(`older client: a Media menu ${name} is closed untouched`, async () => {
    const { page, go, read } = await open("older", "/alice", { mediaPhotos: true });
    await read((wanted) => Object.assign(x, wanted), change);
    await go("/alice/media");
    await page.waitForFunction(() => aviary.warnings.length === 1, null, { timeout: 6000 });
    await settle(page);
    assert.deepEqual(await read(() => [x.picked, x.media(), document.querySelectorAll('[role="menu"], style').length]), [[], "video", 0]);
    await page.close();
  });
}

test("older client: a selected Media tab without a menu isn't pressed", async () => {
  const { page, go, read } = await open("older", "/alice", { mediaPhotos: true });
  await read(() => { x.tabHasMenu = false; });
  await go("/alice/media");
  await settle(page);
  assert.deepEqual(await read(() => [x.opened, x.media()]), [0, "video"]);
  await page.close();
});

test("rebuilt client: Media starts on photos by itself, so nothing is pressed", async () => {
  const { page, go, read } = await open("rebuilt", "/alice", { mediaPhotos: true });
  await go("/alice/media");
  await settle(page);
  assert.deepEqual(await read(() => [x.opened, x.media(), aviary.warnings]), [0, "photo", []]);
  await page.close();
});

test("the settings start off and unknown orders fall back to X's", async () => {
  const page = await browser.newPage();
  await page.addScriptTag({ path: bundle });
  const values = await page.evaluate(() => {
    const read = (layout) => {
      const settings = Aviary.normalizeSettings({ layout }).layout;
      return [settings.searchLatest, settings.replyOrder, settings.mediaPhotos];
    };
    return [
      read({}),
      read({ searchLatest: true, replyOrder: "likes", mediaPhotos: true }),
      read({ searchLatest: "yes", replyOrder: "newest", mediaPhotos: 1 })
    ];
  });
  assert.deepEqual(values, [[false, "default", false], [true, "likes", true], [false, "default", false]]);
  await page.close();
});
