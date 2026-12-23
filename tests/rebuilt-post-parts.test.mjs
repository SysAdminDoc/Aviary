import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

/**
 * Polls, Community Notes and link cards had test ids on X's older client. The rebuilt client writes
 * none for them, so an export left them out without a word. Each test saves the same post from both
 * clients' markup and expects the same record.
 *
 * The rebuilt shapes come from X's own public scripts, with invented content: the poll's share is a
 * CSS variable and its percent is drawn by a custom element, a picture poll keeps its other face in
 * the page as `inert`, a note writes its heading twice (one per screen width), and a card's picture
 * can be a button with a label of its own.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");
const PARTS = ["promoted", "social", "author", "time", "tombstone", "reply", "text", "attachments", "exclusivity", "counts"];
const ID = "1900000000000000001";

const older = (attachments, text = "Which one?") => `
  <article data-testid="tweet">
    <div data-testid="User-Name"><a href="/alice"><span>Alice</span></a><a href="/alice"><span>@alice</span></a><a href="/alice/status/${ID}"><time datetime="2025-03-13T01:44:34.000Z">Mar 13</time></a></div>
    <div data-testid="tweetText" lang="en">${text}</div>
    ${attachments}
  </article>`;

const rebuilt = (attachments, text = "Which one?") => `
  <div data-app-frame=""><main><ul><li data-index="0">
    <div id="_r_1_" role="article" tabindex="0" data-href="/alice/status/${ID}" aria-labelledby="${PARTS.map((part) => `_r_1_-${part}`).join(" ")}">
      <article class="flex flex-col" role="none"><div>
        <div class="x-middot-group"><div data-anchor-to-hovered-child=""><div id="_r_1_-author"><span><a href="/alice"><div dir="auto">Alice</div></a></span><span><a href="/alice" tabindex="-1"><span dir="ltr">@alice</span></a></span></div></div>
          <span><a id="_r_1_-time" href="/alice/status/${ID}">2h</a></span></div>
        <div dir="auto" lang="en"><span id="_r_1_-text"><span>${text}</span></span></div>
        <div id="_r_1_-attachments">${attachments}</div>
        <div id="_r_1_-counts" role="group"><div data-engagement-action="like"><button type="button" aria-pressed="false"><span class="x-engagement-pill"><span>9</span></span></button></div></div>
      </div></article>
    </div>
  </li></ul></main></div>`;

const choice = (label, share, { voting = false, selected = false } = {}) => `
  <div class="text-body relative grid rounded-full min-h-9" style="--poll-choice-share: ${voting ? 0 : share};">
    ${voting ? `<button type="button" role="radio" aria-checked="false" aria-label="${label}" class="peer absolute inset-0 rounded-full"></button>` : ""}
    <span aria-hidden="true" class="absolute"></span><span aria-hidden="true" class="absolute"></span>
    <span class="relative grid items-center px-4 py-2 wrap-anywhere"${voting ? ' aria-hidden="true"' : ""}>
      <span class="grid min-w-0"><span aria-hidden="true" class="invisible" data-label="${label}"></span><span class="text-primary">${label}</span></span>
      <span class="flex min-w-0 overflow-x-clip"><svg ${selected ? 'aria-label="Selected"' : 'aria-hidden="true"'}></svg></span>
      <span class="justify-self-end ps-3"><number-flow-react></number-flow-react></span>
    </span>
  </div>`;
const results = (choices) => `<div role="list" class="flex flex-col gap-2">${choices.map((html) => `<div role="listitem" class="outline-focus rounded-full">${html}</div>`).join("")}</div>`;
const poll = (choices, total = "1,234 votes", left = "Final results") =>
  `<div style="height:auto"><div class="flex flex-col gap-3">${choices}<div><div class="x-middot-group"><span>${total}</span><span>${left}</span></div></div></div></div>`;

const largeCard = (cover = '<div class="x-image-shimmer relative w-full overflow-hidden" style="aspect-ratio:1.91"><img alt="Card image" src="https://pbs.twimg.com/card_img/1/a?format=jpg&name=small"></div>') => `
  <div class="flex flex-col gap-1">
    <a class="border-normal bg-secondary relative block cursor-pointer overflow-hidden rounded-md border" href="https://t.co/abc" rel="noopener noreferrer" target="_blank">${cover}
      <div class="absolute inset-s-3 inset-e-3 bottom-3"><div class="inline-flex h-5 max-w-full items-center rounded-xs bg-black/75 px-2"><div class="text-ellipsis text-white line-clamp-1" dir="auto">How to brew tea</div></div></div></a>
    <a class="block w-fit" href="https://t.co/abc" rel="noopener noreferrer" target="_blank"><div class="text-secondary line-clamp-1">From example.com</div></a>
  </div>`;
const smallCard = ({ domain = "example.com", description = "Four minutes, no more." } = {}) => `
  <a class="border-normal bg-secondary flex cursor-pointer overflow-hidden rounded-md border" href="https://t.co/abc" rel="noopener noreferrer" target="_blank">
    <div class="border-normal relative aspect-square w-[90px] shrink-0 overflow-hidden border-e"><div class="x-image-shimmer h-full"><svg></svg></div></div>
    <div class="flex min-w-0 flex-1 flex-col justify-center gap-0.5 p-3">
      ${domain ? `<div class="text-secondary line-clamp-1">${domain}</div>` : ""}<div class="text-primary line-clamp-2 sm:line-clamp-1">How to brew tea</div>${description ? `<div class="text-secondary line-clamp-1 max-sm:hidden sm:line-clamp-2">${description}</div>` : ""}
    </div></a>`;
const olderCard = `
  <div data-testid="card.wrapper"><a href="https://t.co/abc" target="_blank"><img alt="" src="https://pbs.twimg.com/card_img/1/a?format=jpg&name=small"></a>
    <div data-testid="card.layoutLarge.detail"><div dir="ltr"><span>How to brew tea</span></div></div></div>`;

const note = (body, { link = "/i/birdwatch/n/1900000000000000009?source=6", tentative = false } = {}) => `
  <div class="relative isolate block overflow-hidden mt-3 rounded-md border border-normal${tentative ? " border-dashed" : ""}">
    <a aria-label="Readers added context they thought people might want to know" class="absolute inset-0 z-0" href="${link}"></a>
    <div class="pointer-events-none relative z-10">
      <div class="flex items-start bg-black/3 px-3 py-3"><div class="flex w-full flex-row"><svg></svg><div class="w-full py-0.5 whitespace-pre-wrap font-bold"><span class="max-sm:hidden">Readers added context<span class="text-secondary"> they thought people might want to know</span></span><span class="sm:hidden">Readers added context</span></div></div></div>
      <div class="flex flex-col gap-2 px-3 pt-3"><div class="text-primary">${body}</div></div>
      <div class="flex grow flex-row items-center justify-between border-t border-normal px-3 py-3"><div>Do you find this helpful?</div><a class="rounded-full" href="${link}"><span>Rate it</span></a></div>
    </div></div>`;
const olderNote = (body) => `
  <div data-testid="birdwatch-pivot" role="link" tabindex="-1">
    <div><svg></svg><div dir="ltr"><span>Readers added context they thought people might want to know</span></div></div>
    <div><div dir="auto">${body}</div></div>
    <div><div dir="ltr"><span>Do you find this helpful?</span></div><a href="/i/birdwatch/n/1900000000000000009"><div dir="ltr"><span><span>Rate it</span></span></div></a></div></div>`;

let browser;
let tab;
let temp;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-rebuilt-parts-"));
  const entry = path.join(temp, "entry.ts");
  await writeFile(
    entry,
    `export { adaptXDom, revertXDom } from ${JSON.stringify(abs("src/platform/x-dom-adapter.ts"))};\n` +
      `export { collectExportRecords } from ${JSON.stringify(abs("src/features/export/collector.ts"))};\n` +
      `export { extractPostCardFromArticle } from ${JSON.stringify(abs("src/features/media/post-card.ts"))};\n`,
    "utf8"
  );
  const bundle = path.join(temp, "bundle.js");
  await build({ entryPoints: [entry], outfile: bundle, bundle: true, format: "iife", globalName: "Aviary", platform: "browser", target: "es2022", logLevel: "silent" });
  browser = await chromium.launch({ headless: true });
  tab = await browser.newPage();
  await tab.route("**/*", (route) => route.abort());
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

async function open(html) {
  await tab.setContent(`<!doctype html><meta charset=utf-8><body>${html}</body>`);
  await tab.addScriptTag({ path: path.join(temp, "bundle.js") });
}

/** What an export saves of the page's only post, less the time it was read. */
async function saved(html) {
  await open(html);
  return tab.evaluate(() => {
    Aviary.adaptXDom(document);
    const records = Aviary.collectExportRecords(document);
    if (records.length !== 1) throw new Error(`${records.length} posts read`);
    const { poll, article, birdwatch, text, textState, media } = records[0];
    return { poll, article, birdwatch, text, textState, media };
  });
}

test("a finished poll is the same record from either client", async () => {
  const before = await saved(older(`<div data-testid="cardPoll">
    <ul><li><div><span>Tea</span></div><div><span>60.5%</span></div></li><li><div><span>100%</span></div><div><span>39.5%</span></div></li></ul>
    <div><span>1,234 votes</span> · <span>Final results</span></div></div>`));
  const now = await saved(rebuilt(poll(results([choice("Tea", 0.6049, { selected: true }), choice("100%", 0.3951)]))));
  assert.deepEqual(now, before);
  assert.deepEqual(now.poll, {
    choices: [{ label: "Tea", percent: 60.5, voteShare: "60.5%" }, { label: "100%", percent: 39.5, voteShare: "39.5%" }],
    totalVotes: "1,234 votes"
  });
});

test("a poll still open to vote keeps its choices and claims no shares", async () => {
  const open = `<p class="sr-only">When you make a selection it cannot be changed</p><div role="radiogroup" aria-label="Poll options" class="flex flex-col gap-2">
    ${["Tea", "Coffee"].map((label) => `<div class="outline-focus rounded-full">${choice(label, 0.5, { voting: true })}</div>`).join("")}</div>`;
  const before = await saved(older(`<div data-testid="cardPoll"><ul><li><div role="radio"><span>Tea</span></div></li><li><div role="radio"><span>Coffee</span></div></li></ul><div><span>12 votes</span> · <span>2 days left</span></div></div>`));
  const now = await saved(rebuilt(poll(open, "12 votes", "2 days left")));
  assert.deepEqual(now, before);
  assert.deepEqual(now.poll, { choices: [{ label: "Tea" }, { label: "Coffee" }], totalVotes: "12 votes" });
});

test("a poll with pictures is read once, from the face on show", async () => {
  const pictures = ["Tea", "Coffee"];
  const faces = (votingHidden) => {
    const off = 'aria-hidden="true" inert=""';
    return `<div class="grid"><div ${votingHidden ? off : ""}><div class="flex overflow-x-auto">${pictures.map((label) => `<div class="w-60 shrink-0 snap-start"><img alt="${label} in a cup">${choice(label, 0, { voting: true })}</div>`).join("")}</div></div>
      <div ${votingHidden ? "" : off}><div role="list" class="flex flex-col gap-2">${pictures.map((label, index) => `<div role="listitem" class="outline-focus flex items-center gap-2 rounded-xl"><img alt="${label} in a cup">${choice(label, index ? 0.25 : 0.75)}</div>`).join("")}</div></div></div>`;
  };
  const finished = await saved(rebuilt(poll(faces(true), "4 votes")));
  assert.deepEqual(finished.poll, {
    choices: [{ label: "Tea", percent: 75, voteShare: "75%" }, { label: "Coffee", percent: 25, voteShare: "25%" }],
    totalVotes: "4 votes"
  });
  const voting = await saved(rebuilt(poll(faces(false), "4 votes", "1 day left")));
  assert.deepEqual(voting.poll, { choices: [{ label: "Tea" }, { label: "Coffee" }], totalVotes: "4 votes" });
  // A dialog over the page makes the whole page inert. The poll behind it is still on show.
  const behind = await saved(`<div aria-hidden="true" inert="">${rebuilt(poll(faces(true), "4 votes"))}</div>`);
  assert.deepEqual(behind.poll, finished.poll);
});

test("a poll without its vote line doesn't borrow the post's header", async () => {
  const now = await saved(rebuilt(`<div class="flex flex-col gap-3">${results([choice("Tea", 1)])}</div>`));
  assert.deepEqual(now.poll, { choices: [{ label: "Tea", percent: 100, voteShare: "100%" }] });
});

test("a link card keeps its title and address, large or small", async () => {
  const before = await saved(older(olderCard, "Read this"));
  assert.deepEqual(before.article, { title: "How to brew tea", url: "https://t.co/abc" });
  assert.deepEqual(await saved(rebuilt(largeCard(), "Read this")), before);
  assert.deepEqual(await saved(rebuilt(smallCard(), "Read this")), before);
  assert.deepEqual(await saved(rebuilt(smallCard({ domain: "", description: "" }), "Read this")), before);
  const saver = '<div class="bg-neutral-900"><button type="button"><span>Load image</span></button></div>';
  assert.deepEqual(await saved(rebuilt(largeCard(saver), "Read this")), before, "data saver's own label is not the title");
});

test("an X Article's card keeps its title and address", async () => {
  const now = await saved(rebuilt(`<a class="mt-3 group/article-card isolate overflow-hidden border-normal rounded-md border block" href="/alice/article/${ID}">
    <div class="relative aspect-5/2 overflow-hidden"><img alt="Article cover image"></div>
    <div class="flex flex-col p-4"><span class="text-current/70"><svg aria-hidden="true"></svg>Article</span><div class="font-article mt-1.5 text-balance" dir="auto">On tea</div><div class="font-article mt-1.5 text-current/75" dir="auto">It starts with water.</div></div></a>`, ""));
  assert.equal(now.article.title, "On tea");
  assert.match(now.article.url, new RegExp(`/alice/article/${ID}$`));
  assert.equal(now.textState, undefined, "a post that is only an article isn't missing its text");
});

test("a Community Note is saved once, line by line, from either client", async () => {
  const body = 'Tea is a drink.\n\nIt is <span>not</span> a meal. <a href="https://t.co/src"><span>example.com/tea</span></a>';
  const before = await saved(older(olderNote(body)));
  assert.equal(
    before.birdwatch,
    "Readers added context they thought people might want to know\nTea is a drink.\n\nIt is not a meal. example.com/tea\nDo you find this helpful?\nRate it"
  );
  assert.deepEqual(await saved(rebuilt(note(body))), before);
  assert.deepEqual(await saved(rebuilt(note(body, { link: "/i/communitynotes/n/1900000000000000009", tentative: true }))), before);
});

test("what only looks like a card, a note or a poll stays out", async () => {
  const now = await saved(rebuilt(`
    <a class="block" href="https://t.co/ad" rel="noopener noreferrer" target="_blank"><div class="x-image-shimmer"><div><img alt="An ad's picture"></div></div></a>
    <a aria-label="Rate proposed Community Notes" href="/i/birdwatch/t/${ID}"><svg></svg></a>
    <div class="border-normal rounded-md border"><a aria-label="Stay informed" class="absolute inset-0" href="https://help.x.com/rules"></a><div><div>Stay informed</div><div>This post is about an election.</div></div></div>
    <a aria-label="Image" data-engagement-action="media" href="/alice/status/${ID}/photo/1"><div><img src="https://pbs.twimg.com/media/AAA?format=jpg&name=large" alt=""></div></a>
    <div data-slot="embedded-tweet-frame" role="link" tabindex="0" data-href="/erin/status/1900000000000000003"><a aria-hidden="true" href="/erin/status/1900000000000000003" tabindex="-1"></a>
      <article><div class="x-middot-group"><div data-anchor-to-hovered-child=""><div dir="auto">Erin</div><span dir="ltr">@erin</span></div><span>5h</span></div>
      <div dir="auto" lang="en"><span>Quoted body</span></div>${largeCard()}${note("Quoted note.")}${poll(results([choice("Quoted choice", 1)]))}</article></div>`,
    'See <a href="https://t.co/xyz" rel="noopener noreferrer" target="_blank"><span><span class="invisible">https://</span>example.org</span></a> and <a href="/i/birdwatch/n/1900000000000000009">this note</a>'));
  assert.equal(now.poll, undefined);
  assert.equal(now.article, undefined);
  assert.equal(now.birdwatch, undefined);
  assert.equal(now.media.length, 1);
});

test("a post card counts a link card's picture as the card's, and the ids come off again", async () => {
  await open(rebuilt(`${largeCard()}${note("Tea is a drink.")}${poll(results([choice("Tea", 1)]))}`));
  const result = await tab.evaluate(() => {
    const plain = document.body.innerHTML;
    Aviary.adaptXDom(document);
    const media = Aviary.extractPostCardFromArticle(document.querySelector("article")).media.map((item) => [item.kind, item.ownership]);
    const again = Aviary.adaptXDom(document).stamped;
    Aviary.revertXDom(document);
    return { media, again, restored: document.body.innerHTML === plain };
  });
  assert.deepEqual(result.media, [["photo", "card"]]);
  assert.equal(result.again, 0, "a second pass changes nothing");
  assert.equal(result.restored, true);
});
