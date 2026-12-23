import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

/**
 * Translated posts back in their author's words, through X's own "Show original".
 *
 * `x` below stands in for both clients. The rebuilt one follows its public script (2026-12-22): a
 * row with X's icon, "Translated from …" and the button, all replaced when it's pressed, with the
 * choice kept per post even when the post is drawn again. The older one forgets the choice.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

let browser;
let temp;
let bundle;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-original-"));
  const entry = path.join(temp, "entry.ts");
  await writeFile(
    entry,
    `export { originalTextFeature } from ${JSON.stringify(abs("src/features/layout/original-text.ts"))};\n` +
      `export { cloneSettings, DEFAULT_SETTINGS, normalizeSettings } from ${JSON.stringify(abs("src/platform/settings.ts"))};\n` +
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

/** Runs in the page: X's side. */
function installX({ client, words }) {
  const rebuilt = client === "rebuilt";
  const icon = '<span class="text-secondary"><svg data-icon="icon-logo-grok" aria-hidden="true"></svg></span>';
  const x = { words, presses: [], opened: 0, deaf: 0, original: new Map(), posts: new Map() };
  window.x = x;
  document.body.innerHTML = `<div ${rebuilt ? 'data-app-frame=""' : 'data-testid="primaryColumn"'}><main><ul></ul></main></div>`;

  /** The translation row and the words under it, redrawn whole when the choice changes. */
  function draw(box) {
    const { key, state, source, translated } = box.x;
    const original = state !== "translated" || (x.original.get(key) ?? false);
    const label = state === "plain" ? null : state === "failed" ? x.words.retry : original ? x.words.translation : x.words.original;
    const says = state === "failed" ? x.words.failed : original ? null : x.words.from;
    const row = label === null ? "" : `<div class="flex items-center gap-1">${icon}${says ? `<span>${says}</span>` : ""}<button type="button">${label}</button></div>`;
    box.innerHTML = `${row}<div dir="auto" lang="en"${rebuilt ? "" : ' data-testid="tweetText"'}><span>${original ? source : translated}</span></div>`;
    box.querySelector("button")?.addEventListener("click", (event) => {
      if (x.deaf > 0) {
        x.deaf -= 1;
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      x.presses.push(`${key}: ${label}`);
      if (state === "failed") return;
      // Asking for a translation is also how an untranslated post gets one.
      box.x.state = "translated";
      x.original.set(key, !original);
      queueMicrotask(() => draw(box));
    });
  }

  function box(key, state, name = key) {
    const node = document.createElement("div");
    node.className = "words";
    node.x = { key, state, source: `original ${name}`, translated: `translated ${name}` };
    if (!rebuilt) x.original.delete(key);
    draw(node);
    return node;
  }

  x.add = (id, state = "translated", { quote, note, twice, ad, photo } = {}) => {
    x.posts.set(id, [state, { quote, note, twice, ad, photo }]);
    const item = document.createElement("li");
    item.id = `item-${id}`;
    const status = `/alice/status/19000000000000000${id}`;
    const p = `_r_${id}_`;
    const bar = rebuilt
      ? `<div id="${p}-counts" role="group"><div data-engagement-action="like"><button type="button" aria-pressed="false">9</button></div></div>`
      : '<div role="group"><button data-testid="like">9</button></div>';
    item.innerHTML = rebuilt
      ? `<div id="${p}" role="article" tabindex="0" data-navigation-stop="" data-href="${status}" aria-labelledby="${p}-author ${p}-time ${p}-text ${p}-counts">
          <article>${twice ? '<article class="body">' : '<div class="body">'}
          <div class="x-middot-group"><div id="${p}-author"><a href="/alice"><span dir="ltr">@alice</span></a></div><a id="${p}-time" href="${status}">2h</a></div>
          <div class="own"></div>${twice ? "</article>" : "</div>"}${bar}</article></div>`
      : `<div data-testid="cellInnerDiv"><article data-testid="tweet"><div data-testid="User-Name"><a href="/alice">@alice</a></div>
          <a href="${status}"><time datetime="2025-03-13T01:44:34.000Z">2h</time></a><div class="own"></div>${bar}</article></div>`;
    // Some ads show no time, and with it no address of their own.
    if (ad) item.querySelectorAll('[data-href], a[href*="/status/"]').forEach((part) => (part.dataset.href ? part.removeAttribute("data-href") : part.remove()));
    item.querySelector(".own").append(box(id, state));
    if (note) {
      const frame = document.createElement("div");
      if (rebuilt) frame.innerHTML = '<a aria-label="Community note" href="/i/birdwatch/n/1900000000000000098"></a>';
      else frame.dataset.testid = "birdwatch-pivot";
      frame.append(box(`${id}-note`, note));
      item.querySelector(".own").after(frame);
    }
    if (quote) {
      const frame = document.createElement("div");
      frame.innerHTML = rebuilt
        ? '<div data-slot="embedded-tweet-frame" role="link" tabindex="0" data-href="/erin/status/1900000000000000099"><article><span dir="ltr">@erin</span></article></div>'
        : '<div role="link" tabindex="0"><div data-testid="User-Name"><a href="/erin">@erin</a></div></div>';
      if (photo) frame.firstElementChild.insertAdjacentHTML("beforeend", '<a href="/erin/status/1900000000000000099/photo/1"></a>');
      frame.firstElementChild.append(box(`${id}-quote`, quote));
      item.querySelector(".own").after(frame.firstElementChild);
    }
    item.addEventListener("click", () => { x.opened += 1; });
    document.querySelector("ul").append(item);
  };
  /** X's translation arrives in a post that is already on the page. */
  x.arrive = (id) => {
    x.posts.set(id, ["translated", {}]);
    const node = document.querySelector(`#item-${id} .words`);
    node.x.state = "translated";
    draw(node);
  };
  /** Scrolled out of the list and back. */
  x.redraw = (id) => {
    document.querySelector(`#item-${id}`).remove();
    x.add(id, ...x.posts.get(id));
  };
  x.shown = () => Object.fromEntries([...document.querySelectorAll(".words")].map((node) => [node.x.key, node.lastElementChild.textContent.split(" ")[0]]));
}

/** Runs in the page: what Aviary's start-up does around the feature. */
function installAviary(on) {
  const settings = Aviary.cloneSettings(Aviary.DEFAULT_SETTINGS);
  settings.layout.showOriginalText = on;
  const ctx = { settings, route: { surface: "home" }, diagnostics: { info() {}, warn() {}, error() {} } };
  const feature = Aviary.originalTextFeature;
  feature.init(ctx);
  const pass = (nodes) => {
    Aviary.adaptXDom(document);
    void feature.apply(ctx, document, nodes);
  };
  new MutationObserver((records) => {
    const added = records.flatMap((record) => [...record.addedNodes]).filter((node) => node instanceof Element);
    if (added.length > 0) pass(added);
  }).observe(document.body, { childList: true, subtree: true });
  window.aviary = { ctx, feature, settings, pass };
  pass();
}

const ENGLISH = { original: "Show original", translation: "Show translation", from: "Translated from Spanish", failed: "Unable to fetch translation", retry: "Retry" };

async function open(client, { on = true, words = ENGLISH, posts = [] } = {}) {
  const page = await browser.newPage();
  const requests = [];
  await page.route("**/*", (route) => {
    requests.push(route.request().url());
    return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>X</title><body></body>" });
  });
  await page.goto("https://x.com/home");
  await page.addScriptTag({ path: bundle });
  await page.evaluate(installX, { client, words });
  requests.length = 0;
  await page.evaluate((list) => list.forEach((post) => x.add(...post)), posts);
  await page.evaluate(installAviary, on);
  return {
    page,
    requests,
    read: (fn, arg) => page.evaluate(fn, arg),
    shown: () => page.evaluate(() => x.shown()),
    /** A real press by the reader, on a post's own translation button or one inside it. */
    press: (id, text) => page.locator(`#item-${id} .words`).and(page.locator(text ? `.words:has-text("${id}-${text}")` : ".own .words")).locator("button").click()
  };
}

const settle = (page) => page.waitForTimeout(80);
for (const client of ["rebuilt", "older"]) {
  test(`${client} client: the choice goes with a quoted post opened by itself, and an ad drawn again`, async () => {
    // The older client names the quoted post only through its photo.
    const quoting = { quote: "translated", photo: client === "older" };
    const { page, read, shown, press } = await open(client, { posts: [["10", "translated", quoting], ["30", "translated", { ad: true }]] });
    await settle(page);
    assert.deepEqual(await shown(), { 10: "original", "10-quote": "original", 30: "original" });
    await press("10", "quote");
    await press("30");
    await settleFully(page);
    await read(() => { x.redraw("10"); x.redraw("30"); x.add("99"); });
    await settle(page);
    assert.deepEqual(await shown(), { 10: "original", "10-quote": "translated", 30: "translated", 99: "translated" });
    // Back to the original there, and it's the original here as well.
    await press("99");
    await settle(page);
    await read(() => x.redraw("10"));
    await settle(page);
    assert.equal((await shown())["10-quote"], "original");
    await page.close();
  });
}

/** Past the time after which a press is made again. */
const settleFully = (page) => page.waitForTimeout(1100);

for (const client of ["rebuilt", "older"]) {
  test(`${client} client: translated posts show the original, whenever they arrive`, async () => {
    const { page, requests, read, shown } = await open(client, { posts: [["10"], ["11", "plain"]] });
    await settle(page);
    assert.deepEqual(await shown(), { 10: "original", 11: "original" });
    await read(() => { x.add("12"); x.add("13", "translated", { quote: "translated", note: "translated" }); });
    await settleFully(page);
    assert.deepEqual(await shown(), { 10: "original", 11: "original", 12: "original", 13: "original", "13-quote": "original", "13-note": "original" });
    assert.deepEqual(await read(() => [x.presses.sort(), x.opened]), [["10", "12", "13", "13-note", "13-quote"].map((id) => `${id}: Show original`).sort(), 0], "each is pressed once and nothing opens");
    assert.deepEqual(requests, [], "the feature sends nothing of its own");
    await page.close();
  });

  test(`${client} client: a translation the reader asks for stays, on that post only`, async () => {
    const { page, read, shown, press } = await open(client, { posts: [["10"], ["11"]] });
    await settle(page);
    await press("10");
    await settleFully(page);
    assert.deepEqual(await shown(), { 10: "translated", 11: "original" });
    await read(() => { x.redraw("10"); x.redraw("11"); x.add("12"); });
    await settle(page);
    assert.deepEqual(await shown(), { 10: "translated", 11: "original", 12: "original" });

    // Going back to the original ends that, so a post drawn again follows the setting.
    await press("10");
    await settle(page);
    await read(() => x.redraw("10"));
    await settle(page);
    assert.equal((await shown())[10], "original");
    await page.close();
  });

  test(`${client} client: a post, the one it quotes and its note are each the reader's to translate`, async () => {
    const { page, read, shown, press } = await open(client, { posts: [["10", "translated", { quote: "translated", note: "translated" }]] });
    const state = async () => Object.values(await shown()).map((text) => text[0]).join("");
    await settle(page);
    const all = ["10", "10-quote", "10-note"];
    const texts = Object.keys(await shown()).map((key) => all.indexOf(key));
    // o is the original and t the translation, in the order post, quote, note.
    const now = async () => {
      await settleFully(page);
      const found = await state();
      return texts.map((_, index) => found[texts.indexOf(index)]).join("");
    };
    assert.equal(await now(), "ooo");
    await press("10");
    assert.equal(await now(), "too");
    await press("10", "quote");
    await press("10", "note");
    assert.equal(await now(), "ttt");
    await press("10", "quote");
    assert.equal(await now(), "tot");
    await read(() => x.redraw("10"));
    assert.equal(await now(), "tot", "drawn again");
    await press("10");
    await press("10", "note");
    await read(() => x.redraw("10"));
    assert.equal(await now(), "ooo");
    await page.close();
  });

  test(`${client} client: a translation stays on a post without a link of its own`, async () => {
    const { page, read, shown, press } = await open(client, { on: false, posts: [["10"], ["11"]] });
    await read(() => {
      // As on an ad.
      for (const node of document.querySelectorAll('a[href*="/status/"]')) node.remove();
      for (const node of document.querySelectorAll("[data-href]")) node.removeAttribute("data-href");
      aviary.settings.layout.showOriginalText = true;
      aviary.pass();
    });
    await settle(page);
    assert.deepEqual(await shown(), { 10: "original", 11: "original" });
    await press("10");
    await settleFully(page);
    assert.deepEqual(await shown(), { 10: "translated", 11: "original" });
    await press("10");
    await read(() => x.arrive("10"));
    await settleFully(page);
    assert.deepEqual(await shown(), { 10: "original", 11: "original" });
    await page.close();
  });

  test(`${client} client: a translation X keeps putting back isn't fought over for ever`, async () => {
    const { page, read } = await open(client, { posts: [["10"]] });
    await read(() => {
      const box = document.querySelector("#item-10 .words");
      new MutationObserver(() => {
        if (x.shown()[10] !== "original") return;
        x.original.set("10", false);
        x.arrive("10");
      }).observe(box, { childList: true });
      x.original.set("10", false);
      x.arrive("10");
    });
    await settleFully(page);
    await settleFully(page);
    assert.equal(await read(() => x.presses.length), 4);
    await page.close();
  });

  test(`${client} client: a press X wasn't ready for is made again, but not for ever`, async () => {
    const { page, read, shown } = await open(client, { on: false, posts: [["10"]] });
    await read(() => { x.deaf = 2; aviary.settings.layout.showOriginalText = true; aviary.pass(); });
    await page.waitForFunction(() => x.shown()[10] === "original", null, { timeout: 4000 });
    assert.deepEqual(await read(() => x.presses), ["10: Show original"]);

    await read(() => { x.deaf = 1000; x.add("11"); });
    await page.waitForFunction(() => x.deaf === 996, null, { timeout: 4000 });
    await settleFully(page);
    assert.equal(await read(() => x.deaf), 996);
    assert.equal((await shown())[11], "translated");
    await page.close();
  });

  test(`${client} client: off, or once stopped, X's translations are left alone`, async () => {
    const { page, read, shown } = await open(client, { on: false, posts: [["10"]] });
    await settle(page);
    assert.deepEqual([await shown(), await read(() => x.presses)], [{ 10: "translated" }, []]);
    await read(() => { x.deaf = 1000; aviary.settings.layout.showOriginalText = true; aviary.pass(); });
    await read(() => aviary.feature.destroy(aviary.ctx));
    await settleFully(page);
    assert.equal(await read(() => x.deaf), 999, "a press waiting to be repeated is dropped");
    await page.close();
  });
}

test("the button is known in X's other languages, and nothing else with a button is pressed", async () => {
  const languages = {
    ar: ["عرض الأصلي", "عرض الترجمة"],
    fr: ["Afficher l’original", "Afficher la traduction"],
    ja: ["原文を表示", "翻訳を表示"],
    ru: ["Показать оригинал", "Показать перевод"],
    zh: ["顯示原文", "顯示翻譯"]
  };
  for (const [language, [original, translation]] of Object.entries(languages)) {
    const { page, shown } = await open("rebuilt", { words: { ...ENGLISH, original, translation }, posts: [["10"]] });
    await settle(page);
    assert.deepEqual(await shown(), { 10: "original" }, language);
    await page.close();
  }

  const { page, read } = await open("rebuilt", { posts: [["10", "failed"], ["11", "plain"]] });
  await read(() => {
    const words = document.querySelector("#item-11 [lang]");
    words.textContent = "Show original";
    const stray = document.createElement("button");
    stray.id = "bio";
    stray.textContent = "Show original";
    stray.addEventListener("click", () => x.presses.push("bio"));
    document.querySelector("main").prepend(stray);
  });
  await settleFully(page);
  assert.deepEqual(await read(() => x.presses), [], "not Retry, not the post's own words, not a profile's bio");
  await page.close();
});

test("a repost holding the original's article is pressed once", async () => {
  const { page, read } = await open("rebuilt", { posts: [["10", "translated", { twice: true }]] });
  await settle(page);
  assert.deepEqual(await read(() => [document.querySelectorAll("#item-10 article").length, x.presses]), [2, ["10: Show original"]]);
  await page.close();
});

test("nothing but X's own translate button counts as asking for a translation", async () => {
  const strays = [
    '<button type="button">Show more</button>',
    '<button type="button" aria-label="Play"><svg width="20" height="20"></svg></button>',
    '<button type="button">Vote</button>',
    '<button type="button">Follow</button>',
    '<button type="button" aria-haspopup="menu"><span>Relevant</span></button>',
    '<div data-av-ui="1"><button type="button">Show translation</button></div>',
    // Next to X's Grok button, which holds the same icon.
    '<div><button type="button" aria-label="Grok"><svg data-icon="icon-logo-grok"></svg></button><button type="button">Subscribe</button></div>'
  ];
  for (const client of ["rebuilt", "older"]) {
    const ids = strays.map((_, index) => String(20 + index));
    const { page, read, shown } = await open(client, { posts: [["10", "plain"], ...ids.map((id) => [id, "plain"])] });
    await read(([list, html]) => list.forEach((id, index) => document.querySelector(`#item-${id} .own`).insertAdjacentHTML("afterend", `<div class="stray">${html[index]}</div>`)), [ids, strays]);
    await page.locator(`#item-10 ${client === "older" ? '[data-testid="like"]' : '[data-engagement-action="like"] button'}`).click();
    for (const id of ids) await page.locator(`#item-${id} .stray button`).last().click();
    await read((list) => list.forEach(x.arrive), ["10", ...ids]);
    await settle(page);
    assert.deepEqual(await shown(), Object.fromEntries(["10", ...ids].map((id) => [id, "original"])), client);
    await page.close();
  }
});

test("a translation the reader asked for stays, however long X takes and whatever the button says", async () => {
  // The older client's first button stands right after the words and isn't in X's published texts.
  // The rebuilt one's stands next to the icon, and so does "Retry" after a failure.
  const icon = '<span><svg data-icon="icon-logo-grok"></svg></span>';
  const asks = {
    older: ['<button type="button">Translate post</button>', '<button type="button">投稿を翻訳</button>', "beside the words"],
    rebuilt: [
      `<div>${icon}<button type="button">Show translation</button></div>`,
      `<div>${icon}<span>Unable to fetch translation</span><button type="button">Réessayer</button></div>`,
      '<div><button type="button">Afficher la traduction</button></div>'
    ]
  };
  for (const [client, buttons] of Object.entries(asks)) {
    const ids = buttons.map((_, index) => String(20 + index));
    const { page, read, shown } = await open(client, { on: false, posts: ids.map((id) => [id, "plain"]) });
    await page.clock.install();
    await read(([list, html]) => {
      aviary.settings.layout.showOriginalText = true;
      aviary.pass();
      list.forEach((id, index) => {
        if (html[index] === "beside the words") {
          document.querySelector(`#item-${id} [data-testid="tweetText"]`).insertAdjacentHTML("afterend", '<button type="button" class="ask">Traduire le post</button>');
        } else {
          document.querySelector(`#item-${id} .own`).insertAdjacentHTML("afterend", `<div class="ask">${html[index]}</div>`);
        }
      });
    }, [ids, buttons]);
    for (const id of ids) await page.locator(`#item-${id} button.ask, #item-${id} .ask button`).click();
    await page.clock.fastForward(60_000);
    await read((list) => list.forEach(x.arrive), ids);
    await settle(page);
    const translated = Object.fromEntries(ids.map((id) => [id, "translated"]));
    assert.deepEqual(await shown(), translated, client);
    await page.clock.fastForward(60_000);
    await read((list) => list.forEach(x.redraw), ids);
    await settle(page);
    assert.deepEqual(await shown(), translated, `${client}, drawn again`);
    await page.close();
  }
});

test("a script's own press asks X for nothing on the reader's behalf", async () => {
  const { page, read, shown } = await open("older", { posts: [["10", "plain"]] });
  await read(() => {
    document.querySelector("#item-10 .own").insertAdjacentHTML("afterend", '<button type="button" id="ask">Translate post</button>');
    document.querySelector("#ask").click();
    x.arrive("10");
  });
  await settle(page);
  assert.deepEqual(await shown(), { 10: "original" });
  await page.close();
});

test("turning it off and on again starts afresh", async () => {
  const { page, read, shown, press } = await open("rebuilt", { posts: [["10"], ["11"]] });
  const turn = (on) => read((value) => { aviary.settings.layout.showOriginalText = value; aviary.pass(); }, on);
  await settle(page);
  await press("10");
  await turn(false);
  await press("11");
  await settle(page);
  assert.deepEqual(await shown(), { 10: "translated", 11: "translated" });
  await turn(true);
  await settle(page);
  assert.deepEqual(await shown(), { 10: "original", 11: "original" });
  await page.close();
});

test("the setting starts off", async () => {
  const page = await browser.newPage();
  await page.addScriptTag({ path: bundle });
  assert.deepEqual(
    await page.evaluate(() => [{}, { showOriginalText: true }, { showOriginalText: "yes" }].map((layout) => Aviary.normalizeSettings({ layout }).layout.showOriginalText)),
    [false, true, false]
  );
  await page.close();
});
