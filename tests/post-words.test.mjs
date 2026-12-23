import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

/**
 * X draws an emoji in a post, a poll or a name as a picture whose `alt` is the emoji. Read as plain
 * text those posts lose it, and a post that's only emoji looks empty.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");
const ID = "1900000000000000001";
const ROCKET = String.fromCodePoint(0x1f680);
const PARTY = String.fromCodePoint(0x1f389);
const FRANCE = String.fromCodePoint(0x1f1eb, 0x1f1f7);

const emoji = (character) => `<img alt="${character}" draggable="false" src="https://abs-0.twimg.com/emoji/v2/svg/1f680.svg">`;
const post = (words, { name = "Alice", more = "", handle = "alice" } = {}) => `
  <article data-testid="tweet">
    <div data-testid="User-Name"><a href="/${handle}"><span><span>${name}</span></span></a><a href="/${handle}"><span>@${handle}</span></a><a href="/${handle}/status/${ID}"><time datetime="2025-03-13T01:44:34.000Z">2h</time></a></div>
    ${words ? `<div data-testid="tweetText" lang="en">${words}</div>` : ""}
    ${more}
    <div role="group"><button data-testid="reply">1</button><button data-testid="like">2</button></div>
  </article>`;

let browser;
let page;
let temp;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-post-words-"));
  const entry = path.join(temp, "entry.ts");
  await writeFile(
    entry,
    [
      ["collectExportRecords", "src/features/export/collector.ts"],
      ["extractAccountCleanupRecord", "src/features/account-cleanup/dom.ts"],
      ["aiCommandMenuFeature", "src/features/ai/command-menu.ts"],
      ["quickMuteFeature", "src/features/filtering/quick-mute-feature.ts"],
      ["extractQuickMuteSuggestions", "src/features/filtering/quick-mute.ts"],
      ["filterEngineFeature", "src/features/filtering/filter-engine.ts"],
      ["extractPostCardFromArticle, renderPostCardCanvas, downloadPostCardPng", "src/features/media/post-card.ts"],
      ["DEFAULT_SETTINGS, cloneSettings", "src/platform/settings.ts"]
    ].map(([names, file]) => `export { ${names} } from ${JSON.stringify(abs(file))};`).join("\n"),
    "utf8"
  );
  const bundle = path.join(temp, "bundle.js");
  await build({ entryPoints: [entry], outfile: bundle, bundle: true, format: "iife", globalName: "Aviary", platform: "browser", target: "es2022", logLevel: "silent" });
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage();
  await page.route("**/*", (route) => route.abort());
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

async function open(html) {
  await page.setContent(`<!doctype html><meta charset=utf-8><body>${html}</body>`);
  await page.addScriptTag({ path: path.join(temp, "bundle.js") });
  await page.evaluate(() => {
    window.contextWith = (change) => {
      const settings = Aviary.cloneSettings(Aviary.DEFAULT_SETTINGS);
      change(settings);
      return {
        settings,
        route: { surface: "home", path: "/home" },
        diagnostics: { info() {}, warn() {}, error() {} },
        saveSettings: async () => {},
        requestApply: async () => {}
      };
    };
  });
}

const exported = () => page.evaluate(() => {
  const [{ text, textState, displayName, quote, poll }] = Aviary.collectExportRecords(document);
  return { text, textState, displayName, quote, poll };
});

test("an export keeps the emoji of a post, its author, the post it quotes and its poll", async () => {
  const quote = `<div data-testid="quoteTweet"><a href="/bob/status/1900000000000000002">Bob</a><div data-testid="tweetText">same ${emoji(PARTY)}</div></div>`;
  await open(post(`to the moon ${emoji(ROCKET)} now`, { name: `Alice ${emoji(PARTY)}`, more: quote }));
  const { text, displayName, quote: quoted } = await exported();
  assert.equal(text, `to the moon ${ROCKET} now`);
  assert.equal(displayName, `Alice ${PARTY}`);
  assert.equal(quoted.text, `same ${PARTY}`);

  await open(post(emoji(ROCKET) + emoji(PARTY)));
  const only = await exported();
  assert.equal(only.text, ROCKET + PARTY);
  assert.equal(only.textState, undefined, "a post of nothing but emoji isn't missing its text");

  const bar = (label, share) => `<li role="listitem"><div><span>${label}</span></div>${share ? `<div><span>${share}</span></div>` : ""}</li>`;
  await open(post("Which?", { more: `<div data-testid="cardPoll"><ul>${bar(`Yes ${emoji(PARTY)}`, "62.5%")}${bar("50%", "37.5%")}</ul><span>8 votes</span></div>` }));
  assert.deepEqual((await exported()).poll.choices, [
    { label: `Yes ${PARTY}`, percent: 62.5, voteShare: "62.5%" },
    { label: "50%", percent: 37.5, voteShare: "37.5%" }
  ]);
  // Before the vote there's no share, and a choice can be a percentage itself.
  await open(post("Which?", { more: `<div data-testid="cardPoll"><ul>${bar(emoji(PARTY))}${bar("50%")}</ul></div>` }));
  assert.deepEqual((await exported()).poll.choices, [{ label: PARTY }, { label: "50%" }]);
  // X puts the words after an emoji in an element of their own.
  const words = [`${emoji(ROCKET)}<span> 50%</span>`, `<span>Up </span><span>${emoji(ROCKET)}</span><span><span> 100%</span></span>`];
  await open(post("Which?", { more: `<div data-testid="cardPoll"><ul>${words.map((label) => `<li><div>${label}</div></li>`).join("")}</ul></div>` }));
  assert.deepEqual((await exported()).poll.choices, [{ label: `${ROCKET} 50%` }, { label: `Up ${ROCKET} 100%` }]);
  await open(post("Which?", { more: `<div data-testid="cardPoll"><ul>${words.map((label, at) => `<li><div>${label}</div><div><span>${at ? 40 : 60}%</span></div></li>`).join("")}</ul></div>` }));
  assert.deepEqual((await exported()).poll.choices, [
    { label: `${ROCKET} 50%`, percent: 60, voteShare: "60%" },
    { label: `Up ${ROCKET} 100%`, percent: 40, voteShare: "40%" }
  ]);
});

test("a cleanup record and an AI prompt keep the emoji", async () => {
  await open(post(`to the moon ${emoji(ROCKET)}`));
  const { record, prompt } = await page.evaluate(async (id) => {
    const article = document.querySelector("article");
    const record = Aviary.extractAccountCleanupRecord({ article, author: "alice", id });
    const copied = new Promise((resolve) => {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text) => resolve(text) } });
    });
    const ctx = window.contextWith((settings) => { settings.ai.commandMenu = true; });
    Aviary.aiCommandMenuFeature.init(ctx);
    Aviary.aiCommandMenuFeature.apply(ctx, document);
    document.querySelector(".av-ai-trigger").click();
    document.querySelector('.av-ai-menu [role="menuitem"]').click();
    const prompt = await Promise.race([copied, new Promise((resolve) => setTimeout(() => resolve("nothing copied"), 3000))]);
    Aviary.aiCommandMenuFeature.destroy(ctx);
    return { record, prompt };
  }, ID);
  assert.equal(record.text, `to the moon ${ROCKET}`);
  assert.ok(prompt.includes(`to the moon ${ROCKET}`), prompt);
});

test("a filter finds an emoji, and the words around one aren't glued together", async () => {
  const hidden = (words, rules) => page.evaluate(({ words, rules }) => {
    document.querySelector('[data-testid="tweetText"]').innerHTML = words;
    const ctx = window.contextWith((settings) => Object.assign(settings.filter, { enabled: true }, rules));
    Aviary.filterEngineFeature.init(ctx);
    const result = document.querySelector("article").getAttribute("data-av-filter-result");
    Aviary.filterEngineFeature.destroy(ctx);
    return result;
  }, { words, rules });
  await open(post("words"));
  const words = `big${emoji(ROCKET)}launch`;
  assert.equal(await hidden(words, { keywordRules: [ROCKET] }), "hide");
  assert.equal(await hidden(words, { rules: [`hide: text contains "${ROCKET}"`] }), "hide");
  assert.equal(await hidden(words, { keywordRules: ["biglaunch"] }), null);
  assert.equal(await hidden("no picture", { keywordRules: [ROCKET] }), null);
});

test("muting from a post offers its words, and keeps the emoji in what's selected", async () => {
  await open(post(`big${emoji(ROCKET)}launch`));
  const { chips, chosen } = await page.evaluate(() => {
    const ctx = window.contextWith((settings) => { settings.filter.quickMuteAction = true; });
    Aviary.quickMuteFeature.init(ctx);
    const press = () => document.querySelector("[data-av-mute-trigger]").click();
    press();
    const chips = [...document.querySelectorAll(".av-mute-chip")].map((chip) => chip.textContent);
    press();
    getSelection().selectAllChildren(document.querySelector('[data-testid="tweetText"]'));
    press();
    const chosen = document.querySelector(".av-mute-input").value;
    Aviary.quickMuteFeature.destroy(ctx);
    return { chips, chosen };
  });
  assert.ok(chips.includes("launch") && !chips.includes("biglaunch"), chips.join());
  assert.equal(chosen, `big${ROCKET}launch`);
});

test("quick mute's suggestions stop at a flag, a keycap and the marks between words", async () => {
  await open(post("words"));
  const keycap = `1${String.fromCodePoint(0xfe0f, 0x20e3)}`;
  for (const [words, wanted] of [
    [`bonjour${FRANCE}paris`, ["bonjour", "paris"]],
    [`tulips${keycap}roses`, ["tulips", "roses"]],
    ["wait...tulips now\u2026roses", ["wait", "tulips", "roses"]],
    ["word\u2014another range\u2013end", ["word", "another", "range"]],
    ["it's co-op v1.54 rock&roll", ["it's", "co-op", "v1.54", "rock&roll"]]
  ]) {
    assert.deepEqual(await page.evaluate((words) => Aviary.extractQuickMuteSuggestions(words), words), wanted, words);
  }
});

/** The words drawn on a post's card, and which side each line starts on. */
const drawn = (labels) => page.evaluate((labels) => {
  const lines = [];
  const { fillText } = CanvasRenderingContext2D.prototype;
  CanvasRenderingContext2D.prototype.fillText = function (text, ...rest) {
    lines.push({ text, side: this.textAlign === "right" ? "right" : "left", direction: this.direction });
    return fillText.call(this, text, ...rest);
  };
  try {
    const input = Aviary.extractPostCardFromArticle(document.querySelector("article"));
    Aviary.renderPostCardCanvas(labels ? { ...input, labels } : input);
    return lines;
  } finally {
    CanvasRenderingContext2D.prototype.fillText = fillText;
  }
}, labels);

test("an image card shows a post's emoji, whole", async () => {
  await open(post(`${emoji(ROCKET)}${emoji(PARTY)}`));
  let lines = await drawn();
  assert.ok(lines.some(({ text }) => text === ROCKET + PARTY), JSON.stringify(lines));
  assert.ok(!lines.some(({ text }) => text.includes("no text")));

  // A flag is two letters to a computer. The marks before them move where the line ends.
  for (let marks = 0; marks < 8; marks += 1) {
    await open(post("!".repeat(marks) + emoji(FRANCE).repeat(60)));
    lines = (await drawn()).map(({ text }) => text).filter((text) => text.includes(FRANCE));
    assert.ok(lines.length > 1, "sixty flags take more than one line");
    assert.equal(lines.join("").replaceAll(FRANCE, ""), "!".repeat(marks), "a line broke inside a flag");
    assert.ok(lines.every((text) => text.replaceAll(FRANCE, "").replaceAll("!", "") === ""), "a line broke inside a flag");
  }
});

test("an image card starts a post on the side its first word does", async () => {
  const arabic = "\u0645\u0631\u062d\u0628\u0627";
  for (const [words, side] of [
    [`The word ${arabic} means hello`, "left"],
    [`${arabic} means hello`, "right"],
    [`${arabic} hello`, "right"],
    // A handle, a tag or a link has a direction of its own, so the words after it decide.
    [`@foo_bar ${arabic}`, "right"],
    [`#news https://example.com/a ${arabic}`, "right"],
    [`@alice hello ${arabic}`, "left"],
    [`$TSLA ${arabic}`, "right"],
    [`$BRK.B ${arabic}`, "right"],
    [`US$ ${arabic}`, "left"],
    [`#${arabic}`, "right"],
    ["2025!", "left"]
  ]) {
    await open(post(words));
    const line = (await drawn()).find(({ text }) => text === words);
    assert.equal(line?.side, side, words);
    assert.equal(line.direction, side === "right" ? "rtl" : "ltr", words);
  }
  // A long link is spread over several lines, and its later pieces aren't words either.
  for (const long of [`https://example.com/${"a-long-page-name/".repeat(12)}`, `#${"tag".repeat(60)}`]) {
    await open(post(`${long} ${arabic} ${arabic}`));
    const lines = (await drawn()).filter(({ text }) => text.includes(arabic) || long.includes(text));
    assert.ok(lines.length > 2, "the link takes more than one line");
    assert.deepEqual([...new Set(lines.map(({ side }) => side))], ["right"], long);
  }
});

test("an image card of a post without a known author says so in the reader's language", async () => {
  await open('<article data-testid="tweet"><div data-testid="tweetText">Hello</div></article>');
  const labels = { photo: "Foto", video: "Video", quoted: "Zitat", linkPreview: "Vorschau", noText: "Kein Text", unknownAuthor: "Unbekannter Autor" };
  const lines = (await drawn(labels)).map(({ text }) => text);
  assert.ok(lines.includes("Unbekannter Autor"), lines.join(" | "));
  assert.ok(!lines.some((text) => text.includes("@") || /unknown/i.test(text)), lines.join(" | "));
});
