/** A post's own date, its quote, poll, reader note and picture descriptions reach the exports (F468). */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";
import { importSourceEntry } from "./helpers/source-import.mjs";

const { formatExport, formatStandaloneHtmlSnapshot, buildStaticArchive, buildExportViewer, buildWarcArchive, renderForExternalTarget, readStoreZip } = await importSourceEntry([
  "src/features/export/formatters.ts",
  "src/features/export/static-archive.ts",
  "src/features/export/viewer.ts",
  "src/features/export/warc.ts",
  "src/features/export/external-targets.ts",
  "src/features/export/zip-reader.ts"
]);

const decode = (data) => new TextDecoder().decode(data);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const post = {
  tweetId: "1900000000000000001",
  handle: "alice",
  displayName: "Alice",
  text: "Which one?",
  capturedAt: "2026-12-23T06:00:00.000Z",
  createdAt: "2019-03-04T12:00:00.000Z",
  surface: "archive",
  permalink: "https://x.com/alice/status/1900000000000000001",
  language: "en",
  audience: "public",
  authorId: "9001",
  parentId: "1900000000000000000",
  quote: { handle: "bob", text: "Tea <b>or</b> coffee?\nAsking for a friend" },
  poll: { choices: [{ label: "Tea", percent: 60, voteShare: "60%" }, { label: "Coffee | milk", percent: 40, voteShare: "40%" }], totalVotes: "1,234 votes" },
  birdwatch: "Tea is a drink.",
  media: [
    { kind: "photo", url: "https://pbs.twimg.com/media/A.jpg", altText: "A green teapot" },
    { kind: "photo", url: "https://pbs.twimg.com/media/B.jpg", altText: "A \"red\" mug", bytes: new Uint8Array([1, 2, 3]), type: "jpg", assetPath: "media/b.jpg" }
  ]
};
const plain = { ...post, tweetId: "1900000000000000002", createdAt: null, authorId: null, parentId: null, quote: undefined, poll: undefined, birdwatch: undefined, media: [] };

const COLUMNS = ["createdAt", "authorId", "parentId", "quoteHandle", "quoteText", "poll", "communityNote", "altText"];
const CELLS = [
  "2019-03-04T12:00:00.000Z",
  "9001",
  "1900000000000000000",
  "bob",
  "Tea <b>or</b> coffee?\nAsking for a friend",
  "Tea: 60% | Coffee | milk: 40% (1,234 votes)",
  "Tea is a drink.",
  "A green teapot | A \"red\" mug"
];

/** Enough of a CSV reader to see quoted cells the way a spreadsheet does. */
function readCsv(text) {
  const rows = [[]];
  for (const [, quoted, bare, end] of text.matchAll(/(?:"((?:[^"]|"")*)"|([^",\n]*))(,|\n|$)/g)) {
    rows.at(-1).push(quoted === undefined ? bare : quoted.replaceAll('""', '"'));
    if (end === "\n") rows.push([]);
    if (end === "") break;
  }
  return rows.filter((row) => row.length > 1);
}

function readSheet(data) {
  const xml = decode(readStoreZip(data).find((entry) => entry.filename === "xl/worksheets/sheet1.xml").data);
  const plainText = (value) => value.replace(/&(lt|gt|quot|apos|#39|amp);/g, (_, name) => ({ lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'", amp: "&" })[name]);
  return [...xml.matchAll(/<row [^>]*>([^]*?)<\/row>/g)].map(([, row]) => [...row.matchAll(/<t [^>]*>([^]*?)<\/t>/g)].map(([, cell]) => plainText(cell)));
}

for (const [format, read, before, last] of [
  ["csv", (data) => readCsv(decode(data)), 13, "textState"],
  ["xlsx", readSheet, 12, "textState"]
]) {
  test(`${format} adds the post's date and context after the columns it already had`, () => {
    const [header, first, second] = read(formatExport(format, [post, plain]).data);
    assert.equal(header[before - 1], last, "the current columns keep their places");
    assert.deepEqual(header.slice(before), COLUMNS);
    assert.deepEqual(first.slice(before), CELLS);
    assert.deepEqual(second.slice(before), COLUMNS.map(() => ""), "nothing known leaves the cells empty");
  });
}

const page = (records) => decode(buildStaticArchive(records, { generatedAt: new Date(post.capturedAt) }).find((entry) => entry.filename === `posts/${records[0].tweetId}.html`).data);
const PAGES = {
  html: (records) => decode(formatExport("html", records).data),
  snapshot: (records) => decode(formatStandaloneHtmlSnapshot(records, {}).artifact.data),
  "static site": page
};

for (const [name, render] of Object.entries(PAGES)) {
  test(`the ${name} page shows the 2019 date, the quote, the poll, the note and both descriptions`, () => {
    const html = render([post]);
    assert.match(html, /<time datetime="2019-03-04T12:00:00\.000Z">Mar 4, 2019/);
    assert.match(html, /Quoted post · @bob/);
    assert.match(html, /Tea &lt;b&gt;or&lt;\/b&gt; coffee\?/);
    assert.match(html, /Poll · 1,234 votes/);
    assert.match(html, /Tea: 60%/);
    assert.match(html, /Community note/);
    assert.match(html, /Tea is a drink\./);
    assert.match(html, /Image description: A green teapot/, "a picture that wasn't saved still says what it showed");
    assert.match(html, /alt="A (?:&quot;|&#34;)red(?:&quot;|&#34;) mug"/);
    assert.doesNotMatch(html, /<b>or<\/b>/);
    assert.doesNotMatch(render([plain]), /Quoted post|Poll|Community note|Image description/);
  });
}

test("Markdown carries the same, and a quoted line can't start a heading or a post of its own", () => {
  const records = [{ ...post, quote: { handle: "bob", text: "First\n# Not a heading\n---" } }];
  const markdown = decode(formatExport("markdown", records).data);
  assert.match(markdown, /Mar 4, 2019/);
  assert.match(markdown, /^> \*\*Quoted post · @bob\*\*$/m);
  assert.match(markdown, /^> # Not a heading$/m);
  assert.doesNotMatch(markdown, /^(?:# Not a heading|---)$/m);
  assert.match(markdown, /^> - Tea: 60%$/m);
  assert.match(markdown, /^> \*\*Community note\*\*$/m);
  assert.match(markdown, /Image description: A green teapot/);
  assert.match(markdown, /!\[A "red" mug\]\(media\/b\.jpg\)/);
});

test("a link card shows its title and address, and a tag in a post stays text in Markdown", () => {
  const card = { ...plain, displayName: "Al <img src=x>", text: "I <3 this <img src=x onerror=1>", article: { title: "Tea <i>news</i>", url: "https://t.co/abc" } };
  for (const render of Object.values(PAGES)) {
    const html = render([card]);
    assert.match(html, /href="https:\/\/t\.co\/abc"[^>]*>Tea &lt;i&gt;news&lt;\/i&gt;<\/a>/);
    assert.doesNotMatch(render([{ ...card, article: { title: "Bad", url: "javascript:alert(1)" } }]), /javascript:/);
  }
  const copies = [
    decode(formatExport("markdown", [card]).data),
    decode(readStoreZip(renderForExternalTarget("obsidian", [card]).artifact.data)[0].data),
    decode(renderForExternalTarget("notion", [card]).artifact.data),
    renderForExternalTarget("clipboard-markdown", [card]).payload
  ];
  for (const text of copies) {
    assert.match(text, /^> \[Tea &lt;i>news&lt;\/i>\]\(https:\/\/t\.co\/abc\)$/m);
    assert.match(text, /I <3 this &lt;img/);
    assert.doesNotMatch(text.replace(/^display_name: ".*"$/m, ""), /<img/);
  }
});

test("the copies made for Obsidian, Notion and the clipboard have the quote, the poll and the note", () => {
  const obsidian = decode(readStoreZip(renderForExternalTarget("obsidian", [post]).artifact.data)[0].data);
  const notion = decode(renderForExternalTarget("notion", [post]).artifact.data);
  const clipboard = renderForExternalTarget("clipboard-markdown", [post]).payload;
  for (const text of [obsidian, notion, clipboard]) {
    assert.match(text, /Quoted post · @bob/);
    assert.match(text, /Tea: 60%/);
    assert.match(text, /Tea is a drink\./);
  }
  assert.match(notion, /\*Posted:\* 2019-03-04T12:00:00\.000Z/);
});

test("a picture held back by the audience setting doesn't leave its description behind", () => {
  const held = { ...post, media: [{ ...post.media[0], attribution: { scope: "quote", handle: "bob", audience: "protected" } }] };
  assert.doesNotMatch(PAGES.snapshot([held]), /green teapot/);
});

test("polls saved before the capture was fixed still read well", () => {
  const poll = { choices: [{ label: "Tea60%", percent: 60, voteShare: "60%" }, { label: "50%", percent: 50, voteShare: "50%" }], totalVotes: "Tea" };
  const html = PAGES.html([{ ...post, poll }]);
  assert.match(html, /Tea: 60%/);
  assert.match(html, /50%: 50%/);
  assert.doesNotMatch(html, /Poll · Tea|Tea60%/);
});

let browser;
let dir;
before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "aviary-export-context-"));
  browser = await chromium.launch({ headless: true });
});
after(async () => {
  await browser?.close();
  await rm(dir, { recursive: true, force: true });
});

test("a poll on the page is saved with clean choices and its real total", async () => {
  const file = path.join(dir, "collector.js");
  await build({
    entryPoints: [path.join(root, "src/features/export/collector.ts")],
    outfile: file, bundle: true, format: "iife", globalName: "Aviary", platform: "browser", target: "es2022", logLevel: "silent"
  });
  const tab = await browser.newPage();
  await tab.setContent(`<!doctype html><meta charset=utf-8>
    <article data-testid="tweet">
      <div data-testid="User-Name"><a href="/alice"><span>Alice</span></a><a href="/alice"><span>@alice</span></a><a href="/alice/status/1900000000000000001"><time datetime="2019-03-04T12:00:00.000Z">Mar 4</time></a></div>
      <div data-testid="tweetText">Which one?</div>
      <div data-testid="cardPoll">
        <ul><li><div><span>Tea</span></div><div><span>60.5%</span></div></li><li><div><span>100%</span></div><div><span>39.5%</span></div></li></ul>
        <div><span>1,234 votes</span> · <span>Final results</span></div>
      </div>
    </article>`);
  await tab.addScriptTag({ path: file });
  const poll = await tab.evaluate(() => Aviary.collectExportRecords(document)[0].poll);
  assert.deepEqual(poll, {
    choices: [{ label: "Tea", percent: 60.5, voteShare: "60.5%" }, { label: "100%", percent: 39.5, voteShare: "39.5%" }],
    totalVotes: "1,234 votes"
  });
});

const SHARE = { audience: { includeUnknown: true, includeProtected: true } };
const DRAWN = {
  ...PAGES,
  "web archive": (records) => decode(buildWarcArchive(records, SHARE).data).match(/<!doctype html>[^]*?<\/html>/i)[0],
  "offline viewer": (records) => decode(buildExportViewer(records, SHARE))
};

async function draw(render, records) {
  const tab = await browser.newPage({ viewport: { width: 900, height: 800 }, locale: "en-US" });
  await tab.setContent(render(records));
  return tab;
}

for (const name of ["web archive", "offline viewer"]) {
  test(`the ${name} shows the quote, the poll and the note too`, async () => {
    const tab = await draw(DRAWN[name], [post]);
    const text = await tab.locator("article").innerText();
    for (const words of ["Quoted post · @bob", "Tea <b>or</b> coffee?", "Asking for a friend", "Poll · 1,234 votes", "Tea: 60%", "Community note", "Tea is a drink."]) {
      assert.ok(text.includes(words), `"${words}" is missing from: ${text}`);
    }
    await tab.close();
    const bare = await draw(DRAWN[name], [plain]);
    assert.equal(await bare.locator("aside").count(), 0);
    await bare.close();
  });
}

test("the offline viewer finds a post by the words in its quote", async () => {
  const tab = await draw(DRAWN["offline viewer"], [post, { ...plain, text: "Another one" }]);
  assert.equal(await tab.locator("article").count(), 2);
  await tab.fill("#search", "asking for");
  assert.equal(await tab.locator("article").count(), 1);
  await tab.close();
});

for (const [name, render] of Object.entries(DRAWN)) {
  test(`the ${name} says when a post was cut short or couldn't be read`, async () => {
    const tab = await draw(render, [{ ...plain, text: "The opening", textState: "shortened" }]);
    assert.match(await tab.locator("article").innerText(), /Only the opening was saved/);
    await tab.close();
    const empty = await draw(render, [{ ...plain, text: "", textState: "missing" }]);
    assert.match(await empty.locator("article").innerText(), /Aviary couldn't read this post's text/);
    await empty.close();
  });

  test(`the ${name} starts Arabic words from the right, bullets included`, async () => {
    const poll = { choices: [{ label: "شاي", percent: 60, voteShare: "60%" }, { label: "قهوة", percent: 40, voteShare: "40%" }], totalVotes: null };
    const tab = await draw(render, [{ ...plain, text: "أيهما تفضل؟", language: "ar", poll }]);
    const seen = await tab.evaluate(() => {
      const edge = (node) => { const range = document.createRange(); range.selectNodeContents(node); return range.getBoundingClientRect().right; };
      const body = [...document.querySelectorAll("article p")].find((node) => node.textContent.includes("تفضل"));
      const list = document.querySelector("article ul");
      const item = list.querySelector("li");
      return {
        text: Math.round(body.getBoundingClientRect().right - edge(body)),
        // Bullets hang outside the line, on the side the list is padded.
        bullets: Math.round(list.getBoundingClientRect().right - edge(item))
      };
    });
    assert.deepEqual(seen, { text: 0, bullets: 20 });
    await tab.close();
  });
}

test("the offline viewer's controls keep their distance in every language", async () => {
  const tab = await draw(DRAWN["offline viewer"], [post]);
  const locales = await tab.$$eval("#locale option", (options) => options.map((option) => option.value));
  assert.ok(locales.length >= 11);
  for (const width of [1000, 390]) {
    await tab.setViewportSize({ width, height: 800 });
    for (const locale of locales) {
      await tab.selectOption("#locale", locale);
      const spilled = await tab.$$eval("#toolbar select, #search", (fields) => fields.filter((field) => {
        const box = field.getBoundingClientRect();
        const cell = field.closest("label").getBoundingClientRect();
        return box.left < cell.left - 0.5 || box.right > cell.right + 0.5;
      }).map((field) => field.id));
      assert.deepEqual(spilled, [], `${locale} at ${width}`);
    }
  }
  await tab.close();
});
