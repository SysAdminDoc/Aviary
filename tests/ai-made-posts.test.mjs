import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

/**
 * Posts X labels as made with AI.
 *
 * The rebuilt client's rows are copied from its public post script (2026-12-22): a "Made with AI"
 * row under the post, and a "Made with Grok Imagine" row when every picture came from Grok. X draws
 * the same sparkle in other places, so most of this file is about the posts that must stay.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

const sparkle = (className) =>
  `<svg xmlns="http://www.w3.org/2000/svg" data-icon="icon-sparkles-fill" viewBox="0 0 24 24" role="img" aria-hidden="true" class="${className}"><path d="M13 1.94c.18 3"></path></svg>`;
const promoted = '<svg data-icon="icon-promoted-square-fill" viewBox="0 0 24 24" aria-hidden="true" class="size-[1em] shrink-0"><path d="M1 1"></path></svg>';
const row = (icon, words) => `<div class="text-secondary flex items-center gap-1">${icon}<span>${words}</span></div>`;
const disclosure = (rows) => `<div class="flex flex-col items-start gap-0.5 -mt-1">${rows}</div>`;
const madeWithAi = (words = "Made with AI") => disclosure(row(sparkle("size-[1em] shrink-0"), words));
const grokImagine = `<div class="-mt-1 w-fit"><span>${sparkle("me-1 inline size-[1em] align-[-0.125em]")}Made with Grok Imagine</span><a href="https://grok.com/imagine/post/1" target="_blank">Make your own</a></div>`;
const embedded = (inner) => `
  <div data-slot="embedded-tweet-frame" role="link" tabindex="0" data-href="/erin/status/1900000000000000003">
    <a aria-hidden="true" href="/erin/status/1900000000000000003" tabindex="-1"></a>
    <article><div class="x-middot-group"><div data-anchor-to-hovered-child=""><div dir="auto">Erin</div><span dir="ltr">@erin</span></div><span>5h</span></div>
      <div dir="auto" lang="en"><span>Quoted body</span></div>${inner}</article>
  </div>`;

let count = 0;
/** One post on X's rebuilt client, before Aviary has looked at it. */
function rebuilt(name, { text = "A post", above = "", below = "", handle = "alice" } = {}) {
  const id = `19000000000000000${String(20 + (count += 1))}`;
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
        <div dir="auto" lang="en"><span id="${p}-text"><span>${text}</span></span></div>${below}
        <div id="${p}-counts" role="group"><div data-engagement-action="like"><button type="button" aria-pressed="false"><svg></svg></button></div></div>
      </article>
    </div>
  </li>`;
}

const OLD_ICON =
  "M14 2c0 3.35.74 5.53 2.1 6.9 1.36 1.36 3.55 2.1 6.9 2.1v2c-3.35 0-5.54.74-6.9 2.1-1.36 1.37-2.1 3.55-2.1 6.9h-2c0-3.35-.74-5.53-2.11-6.9C8.53 13.74 6.35 13 3 13v-2c3.35 0 5.53-.74 6.89-2.1C11.26 7.53 12 5.35 12 2h2zM5 1c0 1.66-1.34 3-3 3v1c1.66 0 3 1.34 3 3h1c0-1.66 1.34-3 3-3V4C7.34 4 6 2.66 6 1H5z";
const oldLabel = `<div><svg viewBox="0 0 24 24" aria-hidden="true"><g><path d="${OLD_ICON}"></path></g></svg><div dir="ltr"><span>Made with AI</span></div></div>`;

/** The same on the older client. */
function older(name, { text = "A post", above = "", below = "", handle = "alice" } = {}) {
  return `
  <div data-testid="cellInnerDiv" id="${name}">
    <article data-testid="tweet" tabindex="0">${above}
      <div data-testid="User-Name"><a href="/${handle}"><span>@${handle}</span></a></div>
      <div data-testid="tweetText">${text}</div>${below}
      <div role="group"><button data-testid="like" aria-label="3 Likes. Like">3</button></div>
    </article>
  </div>`;
}

let browser;
let page;
let temp;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-ai-made-"));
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
  await build({
    entryPoints: [entry],
    outfile: bundle,
    bundle: true,
    format: "iife",
    globalName: "Aviary",
    platform: "browser",
    target: "es2022",
    logLevel: "silent"
  });
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.addScriptTag({ path: bundle });
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

/** What the reader sees of each post: "shown", "dimmed" or "hidden". */
async function look(html, filter) {
  return page.evaluate(
    ({ html, filter }) => {
      document.body.innerHTML = html;
      Aviary.adaptXDom(document);
      const settings = Aviary.cloneSettings(Aviary.DEFAULT_SETTINGS);
      settings.filter.enabled = true;
      Object.assign(settings.filter, filter);
      const ctx = {
        settings,
        route: { surface: "home", path: "/home" },
        diagnostics: { info() {}, warn() {}, error() {} }
      };
      Aviary.filterEngineFeature.init(ctx);
      const seen = {};
      for (const holder of document.querySelectorAll("[id]:is(li, [data-testid=cellInnerDiv])")) {
        const post = holder.querySelector('article[data-testid="tweet"], [data-testid="tweet"]');
        const style = getComputedStyle(post);
        const reason = getComputedStyle(post, "::before").content;
        seen[holder.id] = {
          state:
            style.display === "none"
              ? "hidden"
              : Number(getComputedStyle(post.firstElementChild).opacity) < 1
                ? "dimmed"
                : "shown",
          reason
        };
      }
      Aviary.filterEngineFeature.destroy(ctx);
      return seen;
    },
    { html, filter }
  );
}

const states = (seen) => Object.fromEntries(Object.entries(seen).map(([name, value]) => [name, value.state]));
const list = (...posts) => `<main><section aria-label="Timeline"><ul>${posts.join("")}</ul></section></main>`;

const labelled = () => [
  rebuilt("label", { below: madeWithAi() }),
  rebuilt("arabic", { below: madeWithAi("صُنع باستخدام الذكاء الاصطناعي") }),
  rebuilt("both", {
    below: disclosure(row(sparkle("size-[1em] shrink-0"), "Made with AI") + row(promoted, "Paid partnership"))
  }),
  rebuilt("grok", { below: grokImagine }),
  older("old", { below: oldLabel })
];

test("a post X labels as made with AI is hidden or faded, in either client and any language", async () => {
  const html = list(...labelled(), rebuilt("plain"), older("old-plain"));
  const all = (state) => ({ label: state, arabic: state, both: state, grok: state, old: state, plain: "shown", "old-plain": "shown" });
  assert.deepEqual(states(await look(html, { aiMadePosts: "hide" })), all("hidden"));
  assert.deepEqual(states(await look(html, { aiMadePosts: "dim" })), all("dimmed"));
  assert.deepEqual(states(await look(html, { aiMadePosts: "off" })), all("shown"));
  assert.deepEqual(states(await look(html, {})), all("shown"), "off until someone turns it on");
});

test("nothing is guessed from the words, or from the same sparkle somewhere else", async () => {
  const social = (inner, name) => `<div class="text-secondary flex items-center" id="_r_${name}_-social">${inner}</div>`;
  const html = list(
    rebuilt("words", { text: "Made with AI ✨ Made with Grok Imagine" }),
    rebuilt("paid", { below: disclosure(row(promoted, "Paid partnership")) }),
    // The line above a post has a "Sparkle" kind, drawn in one of two ways.
    rebuilt("social", { above: social(`<span class="flex w-10 shrink-0 justify-end" aria-hidden="false">${sparkle("size-4")}</span><div>Picked for you</div>`, "social") }),
    rebuilt("social-tight", { above: social(`${sparkle("size-4 shrink-0")}<span>Picked for you</span>`, "social-tight") }),
    rebuilt("button", { below: `<button type="button"><span>${sparkle("size-4")}</span><span>Edit image</span></button>` }),
    rebuilt("button-tight", { below: `<button type="button">${sparkle("size-4")}<span>Edit image</span></button>` }),
    rebuilt("quotes", { below: embedded(madeWithAi() + grokImagine) }),
    older("old-words", { text: "Made with AI" }),
    rebuilt("card", { below: `<a class="block" href="/i/grok/share/1">${sparkle("size-6")}<div>A shared chat</div></a>` }),
    older("old-above", { above: `<div data-testid="socialContext">${oldLabel}</div>` }),
    older("old-quotes", { below: `<div role="link" tabindex="0"><div data-testid="User-Name"><a href="/erin">@erin</a></div>${oldLabel}</div>` }),
    rebuilt("control", { below: madeWithAi() })
  );
  for (const filter of [{ aiMadePosts: "hide" }, { rules: ["ai is true"] }]) {
    const { control, ...rest } = states(await look(html, filter));
    assert.equal(control, "hidden");
    assert.deepEqual([...new Set(Object.values(rest))], ["shown"], JSON.stringify(rest));
  }
});

test("a quoting post is judged by its own label", async () => {
  const html = list(rebuilt("own", { below: embedded("") + madeWithAi() }), rebuilt("quoted", { below: embedded(madeWithAi()) }));
  assert.deepEqual(states(await look(html, { aiMadePosts: "hide" })), { own: "hidden", quoted: "shown" });
});

test("a filter rule can ask for the label, on its own or with something else", async () => {
  const html = list(...labelled(), rebuilt("plain"), rebuilt("sale", { text: "big sale", below: madeWithAi() }));
  const only = (names, state) => (seen) => {
    for (const [name, value] of Object.entries(states(seen))) assert.equal(value, names.includes(name) ? state : "shown", name);
  };
  const every = ["label", "arabic", "both", "grok", "old", "sale"];
  only(every, "hidden")(await look(html, { rules: ["ai is true"] }));
  only(every, "dimmed")(await look(html, { rules: ["dim: ai is true"] }));
  only(["plain"], "hidden")(await look(html, { rules: ["ai is false"] }));
  only(["sale"], "hidden")(await look(html, { rules: ["ai is true and text contains sale"] }));
});

test("people on the allowlist stay, and the reason says why the others went", async () => {
  const html = list(rebuilt("friend", { below: madeWithAi(), handle: "friend" }), rebuilt("other", { below: madeWithAi() }));
  const seen = await look(html, { aiMadePosts: "dim", whitelist: ["friend"], showReason: "dimmed" });
  assert.deepEqual(states(seen), { friend: "shown", other: "dimmed" });
  assert.equal(seen.other.reason, '"Hidden: X labels this post as made with AI"');
});
