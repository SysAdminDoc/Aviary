import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

/**
 * Search on Latest, and replies in the order the reader prefers, both through X's own controls.
 *
 * `x` below is a small stand-in for each of X's clients: it owns the history, draws the search tabs
 * and the opened post, and opens a menu when the reply order button is pressed. The rebuilt client
 * keeps the reply order in the address (`sort_replies`), the older one keeps it in memory. Both list
 * the orders as relevant, recent, liked.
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
    // A photo viewer can hold the whole post beside the photo.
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
    document.querySelector("#sort")?.addEventListener("click", press);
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
    const names = x.foreignMenu ? ["Edit", "Pin", "Delete"] : ["Relevant", "Recent", "Likes"];
    const now = ["relevant", "recent", "liked"].indexOf(x.shownOrder());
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
  await page.goto(`https://x.com${address}`);
  await page.addScriptTag({ path: bundle });
  await page.evaluate(installX, client);
  await page.evaluate(installAviary, layout);
  requests.length = 0;
  return { page, requests, go: (to) => page.evaluate((next) => x.go(next), to), read: (fn, arg) => page.evaluate(fn, arg) };
}

/** Long enough for a pass and a menu that fills in late; only used to show that nothing happened. */
const settle = (page) => page.waitForTimeout(500);
const onTab = (page, name) => page.waitForFunction((wanted) => x.selected() === wanted, name, { timeout: 4000 });
const inOrder = (page, name) => page.waitForFunction((wanted) => x.shownOrder() === wanted, name, { timeout: 4000 });

for (const client of ["rebuilt", "older"]) {
  test(`${client} client: with both settings off nothing is pressed`, async () => {
    const { page, go, read } = await open(client, "/home", {});
    await go("/search?q=cats&src=typed_query");
    await settle(page);
    assert.equal(await read(() => x.selected()), "Top");
    await go(POST);
    await settle(page);
    assert.deepEqual(await read(() => [x.opened, x.shownOrder()]), [0, "relevant"]);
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

test("both settings start off and unknown orders fall back to X's", async () => {
  const page = await browser.newPage();
  await page.addScriptTag({ path: bundle });
  const values = await page.evaluate(() => {
    const read = (layout) => {
      const settings = Aviary.normalizeSettings({ layout }).layout;
      return [settings.searchLatest, settings.replyOrder];
    };
    return [read({}), read({ searchLatest: true, replyOrder: "likes" }), read({ searchLatest: "yes", replyOrder: "newest" })];
  });
  assert.deepEqual(values, [[false, "default"], [true, "likes"], [false, "default"]]);
  await page.close();
});
