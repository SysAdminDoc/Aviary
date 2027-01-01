import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => JSON.stringify(path.resolve(root, file).replace(/\\/g, "/"));

let browser;
let page;
let temp;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-translate-"));
  const entry = path.join(temp, "entry.ts");
  await writeFile(
    entry,
    [
      `export { aiCommandMenuFeature } from ${abs("src/features/ai/command-menu.ts")};`,
      `export { collectExportRecords } from ${abs("src/features/export/collector.ts")};`
    ].join("\n"),
    "utf8"
  );
  const bundle = path.join(temp, "bundle.js");
  await build({
    entryPoints: [entry],
    outfile: bundle,
    bundle: true,
    format: "iife",
    globalName: "AviaryAi",
    platform: "browser",
    target: "es2022",
    logLevel: "silent"
  });
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 900, height: 700 }, locale: "en-US" });
  await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
  await page.addScriptTag({ path: bundle });
  await page.evaluate(() => {
    /** The shape of the browser's Translator, with everything it was asked written down. */
    window.fakeTranslator = (options = {}) => {
      const seen = { pairs: [], created: [], inputs: [], aborted: false, destroyed: 0 };
      window.Translator = {
        async availability(pair) {
          seen.pairs.push(pair);
          await options.answer?.();
          return options.availability === undefined ? "available" : options.availability;
        },
        create({ monitor, signal, ...pair }) {
          seen.created.push(pair);
          signal?.addEventListener("abort", () => { seen.aborted = true; });
          if (options.fails) return Promise.reject(new DOMException("no", options.fails));
          if (options.progress !== undefined) {
            const target = new EventTarget();
            monitor?.(target);
            target.dispatchEvent(Object.assign(new Event("downloadprogress"), { loaded: options.progress }));
            return new Promise((_, reject) => {
              signal?.addEventListener("abort", () => reject(new DOMException("stopped", "AbortError")));
            });
          }
          return Promise.resolve({
            async translate(text) {
              seen.inputs.push(text);
              // The real one runs paragraphs together (measured in Chrome 159).
              const known = options.says?.[text];
              return known ?? `<${text.replace(/\s+/g, " ").toUpperCase()}>`;
            },
            destroy() { seen.destroyed += 1; }
          });
        }
      };
      return seen;
    };
    window.setUp = (options = {}) => {
      const article = document.createElement("article");
      article.setAttribute("data-testid", "tweet");
      const text = document.createElement("div");
      text.setAttribute("data-testid", "tweetText");
      if (options.lang !== null) text.lang = options.lang ?? "es";
      const emoji = document.createElement("img");
      emoji.alt = String.fromCodePoint(0x1f44b);
      text.append("@ana Hola ", emoji, `${String.fromCharCode(10, 10)}3.000 #adiós amigos${String.fromCodePoint(0x1f602)} #libros https://example.com/a`);
      const group = document.createElement("div");
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", "actions");
      const link = document.createElement("a");
      link.href = "/someone/status/1900000000000000001";
      article.append(text, link, group);
      document.body.append(article);
      const clicks = [];
      article.addEventListener("click", () => clicks.push(1));
      const ctx = {
        settings: {
          ai: { commandMenu: true },
          integrations: { ai: { enabled: options.provider === true, apiKey: "key", model: "m", provider: "openai", endpoint: "" } },
          i18n: { locale: options.locale ?? "en" },
          accessibility: { reduceMotion: "never" }
        },
        diagnostics: { info() {}, warn() {}, error() {} },
        auditLog: { record() {} }
      };
      AviaryAi.aiCommandMenuFeature.apply(ctx, document, [article]);
      return { article, text, ctx, clicks };
    };
    window.until = async (check, ms = 3000) => {
      for (const end = performance.now() + ms; performance.now() < end;) {
        const value = check();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      return check();
    };
    window.openMenuOn = async (article) => {
      article.querySelector("[data-av-ai-trigger]").click();
      const menu = await window.until(() => document.querySelector(".av-ai-menu"));
      return Array.from(menu.children, (child) =>
        child.matches("[role=menuitem]")
          ? { label: child.querySelector(".av-ai-option-label").textContent, hint: child.querySelector(".av-ai-option-description").textContent }
          : { note: child.textContent }
      );
    };
    window.choose = (label) => {
      Array.from(document.querySelectorAll(".av-ai-menu [role=menuitem]"))
        .find((item) => item.querySelector(".av-ai-option-label").textContent === label)
        .click();
    };
    window.block = () => document.querySelector("[data-av-translation]");
    window.toast = () => document.querySelector("#av-feature-toast")?.shadowRoot?.querySelector(".av-ftoast-text")?.textContent ?? "";
    window.tearDown = ({ article, ctx }) => {
      AviaryAi.aiCommandMenuFeature.destroy(ctx);
      article.remove();
      delete window.Translator;
    };
  });
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

const HERE = "Translate on this device";
const TODAY = ["Translate", "Summarize", "Explain", "Fact-check prompt"];

test("a post in another language is translated under its text, with nothing sent or copied", async () => {
  const seen = await page.evaluate(async (label) => {
    const translator = fakeTranslator();
    const post = setUp();
    let requests = 0;
    const { fetch } = window;
    window.fetch = async () => { requests += 1; throw new Error("nothing may be sent"); };
    const menu = await openMenuOn(post.article);
    choose(label);
    const shown = await until(() => block()?.querySelector(".av-translation-text")?.textContent.includes("AMIGOS") && block());
    const text = shown.querySelector(".av-translation-text");
    const result = {
      menu,
      menuOpen: document.querySelectorAll(".av-ai-menu").length,
      after: shown.previousElementSibling === post.text,
      ours: shown.getAttribute("data-av-ui"),
      text: text.textContent,
      lang: text.lang,
      busy: shown.getAttribute("aria-busy"),
      foot: shown.querySelector(".av-translation-source").textContent,
      buttons: Array.from(shown.querySelectorAll("button"), (button) => button.textContent),
      captured: AviaryAi.collectExportRecords(document, "home").map((record) => record.text),
      requests,
      translator
    };
    window.fetch = fetch;
    tearDown(post);
    return result;
  }, HERE);
  const wave = String.fromCodePoint(0x1f44b);
  assert.deepEqual(seen.translator.pairs[0], { sourceLanguage: "es", targetLanguage: "en-US" });
  // Line by line, because the browser's translator drops line breaks. It also drops emoji and
  // rewrites tags, so the ones around the words never reach it.
  assert.deepEqual(seen.translator.inputs, ["Hola", "amigos"]);
  assert.equal(
    seen.text,
    `@ana <HOLA> ${wave}\n\n3.000 #adiós <AMIGOS>${String.fromCodePoint(0x1f602)} #libros https://example.com/a`
  );
  assert.deepEqual([seen.after, seen.lang, seen.busy, seen.menuOpen, seen.requests], [true, "en-US", null, 0, 0]);
  assert.equal(seen.ours, "1", "the page observer has to know it as Aviary's own");
  assert.match(seen.foot, /Spanish/);
  assert.deepEqual(seen.buttons, ["Copy", "Hide"]);
  assert.equal(seen.captured.length, 1);
  assert.match(seen.captured[0], /Hola/);
  assert.doesNotMatch(seen.captured[0], /HOLA|Spanish/, "a capture keeps the author's words only");
  assert.equal(seen.translator.destroyed, 1);
  // It heads the menu, above the note about the commands that do copy a prompt.
  assert.deepEqual(seen.menu.map((entry) => entry.label ?? "note"), [HERE, "note", ...TODAY.slice(1)]);
  assert.match(seen.menu[0].hint, /^Into English\./);
  assert.doesNotMatch(seen.menu[0].hint, /download/i);
});

test("handles, tags, links and emoji stay as they are, and the words around them are translated", async () => {
  const asked = (words, says) => page.evaluate(async ({ label, words, says }) => {
    const translator = fakeTranslator({ says });
    const post = setUp({ lang: "ja" });
    post.text.textContent = words;
    const offered = (await openMenuOn(post.article)).some((entry) => entry.label === label);
    if (offered) {
      choose(label);
      await until(() => block()?.querySelector(".av-translation-source"));
    }
    const text = block()?.querySelector(".av-translation-text").textContent;
    tearDown(post);
    return { offered, inputs: translator.inputs, text };
  }, { label: HERE, words, says });
  const link = "https://t.co/abc";

  for (const [words, inputs, text] of [
    ["@ana今日はいい天気", ["今日はいい天気"], "@ana<今日はいい天気>"],
    ["@ana@bob今日は", ["今日は"], "@ana@bob<今日は>"],
    ["#東京。今日はいい天気", ["今日はいい天気"], "#東京。<今日はいい天気>"],
    ["https://t.co/abc今日はいい天気", ["今日はいい天気"], "https://t.co/abc<今日はいい天気>"],
    ["今日はいい天気https://t.co/abc", ["今日はいい天気"], "<今日はいい天気>https://t.co/abc"],
    ["今日はいい天気@ana", ["今日はいい天気"], "<今日はいい天気>@ana"],
    ["今日は！@ana https://t.co/abc", ["今日は！"], "<今日は！>@ana https://t.co/abc"],
    ["https://".repeat(60) + "今日は", ["今日は"], "https://".repeat(60) + "<今日は>"],
    ["今日は" + "https://".repeat(60) + "です", ["今日は" + "https://".repeat(60) + "です", "今日は", "です"], "<今日は>" + "https://".repeat(60) + "<です>"],
    ["＃東京、今日はいい天気", ["今日はいい天気"], "＃東京、<今日はいい天気>"],
    ["hola amigos", ["hola amigos"], "<HOLA AMIGOS>"],
    // Letters that belong to the handle's own word stay with it.
    ["@ana's perro", ["perro"], "@ana's <PERRO>"],
    ["ana@example.com perro", ["ana@example.com perro"], "<ANA@EXAMPLE.COM PERRO>"],
    ["perro ana@home", ["perro ana@home"], "<PERRO ANA@HOME>"],
    ["学习C#编程", ["学习C#编程"], "<学习C#编程>"],
    // In the middle of a line, the whole of it is tried first. Here the tags came back changed.
    ["hola @ana mira #libros buenos", ["hola @ana mira #libros buenos", "hola", "mira", "buenos"], "<HOLA> @ana <MIRA> #libros <BUENOS>"],
    ["今日は@anaと話した。", ["今日は@anaと話した。", "今日は", "と話した。"], "<今日は>@ana<と話した。>"],
    [`mira ${link} ahora`, [`mira ${link} ahora`, "mira", "ahora"], `<MIRA> ${link} <AHORA>`],
    // Marks go with what they belong to.
    [".@ana hola amigos", ["hola amigos"], ".@ana <HOLA AMIGOS>"],
    ["hola amigos (@ana)", ["hola amigos"], "<HOLA AMIGOS> (@ana)"],
    [`@ana: ¿dónde? (${link}), "allí"`, [`¿dónde? (${link}), "allí"`, "¿dónde?", '"allí"'], `@ana: <¿DÓNDE?> (${link}), <"ALLÍ">`],
    [`#東京${link} 今日は`, ["今日は"], `#東京${link} <今日は>`],
    [`1${String.fromCodePoint(0xfe0f, 0x20e3)} hola`, ["hola"], `1${String.fromCodePoint(0xfe0f, 0x20e3)} <HOLA>`]
  ]) {
    assert.deepEqual(await asked(words), { offered: true, inputs, text }, words);
  }
  for (const words of ["@ana #東京今日はいい天気", "https://t.co/abc", "\ud83d\ude02 #libros"]) {
    const { offered, inputs } = await asked(words);
    assert.deepEqual([offered, inputs], [false, []], `${words}: there's nothing to translate`);
  }

  const laugh = String.fromCodePoint(0x1f602);
  const england = String.fromCodePoint(0x1f3f4, 0xe0067, 0xe0062, 0xe0065, 0xe006e, 0xe0067, 0xe007f);
  for (const [words, says, text] of [
    // A sentence reads best whole, so it stays whole when nothing in it was lost.
    ["今日は@anaと話した", { "今日は@anaと話した": "I talked with @ana today" }, "I talked with @ana today"],
    // The translator drops emoji.
    [`hola ${laugh} amigos`, { [`hola ${laugh} amigos`]: "hello friends", hola: "hello", amigos: "friends" }, `hello ${laugh} friends`],
    // One handle for another isn't the same.
    ["ven @ana y @bob", { "ven @ana y @bob": "come @ana and @ana", ven: "come", y: "and" }, "come @ana and @bob"],
    // Without a space the handle would seem to go on.
    ["@ana今日は@bobと", { "今日は": "today", "と": "and" }, "@ana today @bob and"],
    // The other language says "de @ana" where this one says "@ana's", and has its own comma.
    ["I love @ana's house", { "I love @ana's house": "Me encanta la casa de @ana" }, "Me encanta la casa de @ana"],
    [`Lee ${link}, es genial`, { [`Lee ${link}, es genial`]: `\u8bfb ${link}\uff0c\u5f88\u68d2` }, `\u8bfb ${link}\uff0c\u5f88\u68d2`],
    // The flag of England is a black flag and six invisible letters.
    [`hola ${england} amigos`, { [`hola ${england} amigos`]: `hello ${england.slice(0, 2)} friends`, hola: "hello", amigos: "friends" }, `hello ${england} friends`],
    [`hola ${england}`, { hola: "hello" }, `hello ${england}`],
    // Japanese puts no space after a sentence. Most languages need one before a link or a tag.
    [`今日は。${link}`, { "今日は。": "Hello." }, `Hello. ${link}`],
    ["今日は！#東京", { "今日は！": "Hello!" }, "Hello! #東京"],
    ["今日は！@anaと", { "今日は！": "Hello!", "と": "talked" }, "Hello! @ana talked"],
    ["今日は@ana", { "今日は": "\u0928\u092e\u0938\u094d\u0924\u0947" }, "\u0928\u092e\u0938\u094d\u0924\u0947 @ana"],
    [`今日は！${laugh}`, { "今日は！": "Hello!" }, `Hello!${laugh}`]
  ]) {
    assert.equal((await asked(words, says)).text, text, words);
  }
});

test("the first use says a language pack will be downloaded, and shows how far it is", async () => {
  const seen = await page.evaluate(async (label) => {
    const translator = fakeTranslator({ availability: "downloadable", progress: 0.4 });
    const post = setUp();
    const [first] = await openMenuOn(post.article);
    choose(label);
    const status = await until(() => block()?.textContent.includes("40%") && block());
    const text = status.textContent;
    const busy = status.getAttribute("aria-busy");
    const buttons = Array.from(status.querySelectorAll("button"), (button) => button.textContent);
    status.querySelector("button").click();
    await new Promise((resolve) => setTimeout(resolve, 30));
    const result = { hint: first.hint, text, busy, buttons, left: Boolean(block()), aborted: translator.aborted, toast: toast(), clicks: post.clicks.length };
    tearDown(post);
    return result;
  }, HERE);
  assert.match(seen.hint, /downloads a language pack/);
  assert.match(seen.text, /Downloading the language pack/);
  assert.equal(seen.busy, "true");
  assert.deepEqual(seen.buttons, ["Hide"]);
  assert.deepEqual([seen.left, seen.aborted, seen.toast], [false, true, ""], "Hide stops it without a message");
  assert.equal(seen.clicks, 0, "a press inside the translation must not open the post");
});

test("a provider keeps its own Translate beside the one on this device", async () => {
  const labels = await page.evaluate(async () => {
    fakeTranslator();
    const post = setUp({ provider: true });
    const menu = await openMenuOn(post.article);
    tearDown(post);
    return menu.map((entry) => entry.label ?? "note");
  });
  assert.deepEqual(labels, [HERE, "note", ...TODAY]);
});

test("a browser that can't translate this post keeps the menu it has today", async () => {
  const menus = await page.evaluate(async () => {
    const read = async (translator, options) => {
      if (translator) fakeTranslator(translator);
      else delete window.Translator;
      const post = setUp(options);
      const menu = await openMenuOn(post.article);
      tearDown(post);
      return menu.map((entry) => entry.label ?? "note");
    };
    const started = performance.now();
    const silent = await (async () => {
      window.Translator = { availability: () => new Promise(() => {}), create() {} };
      const post = setUp();
      const menu = await openMenuOn(post.article);
      tearDown(post);
      return menu.map((entry) => entry.label ?? "note");
    })();
    const waited = performance.now() - started;
    return {
      waited,
      menus: {
        "no translator": await read(null),
        "unsupported pair": await read({ availability: "unavailable" }),
        "already in the reader's language": await read({}, { lang: "en" }),
        "language unknown": await read({}, { lang: null }),
        "no answer": silent
      }
    };
  });
  for (const [name, labels] of Object.entries(menus.menus)) assert.deepEqual(labels, ["note", ...TODAY], name);
  assert.ok(menus.waited < 1_500, `the menu took ${Math.round(menus.waited)} ms to open`);
});

test("an untagged post is translated from the language the browser detects, only when it's sure (F522)", async () => {
  const runs = await page.evaluate(async () => {
    const read = async (lang, detector) => {
      const translator = fakeTranslator();
      const seen = { created: 0, inputs: [] };
      if (detector) {
        window.LanguageDetector = {
          async availability() { return detector.availability ?? "available"; },
          async create() {
            seen.created += 1;
            return {
              async detect(text) {
                seen.inputs.push(text);
                return [{ detectedLanguage: "de", confidence: detector.confidence }, { detectedLanguage: "nl", confidence: 0.01 }];
              },
              destroy() {}
            };
          }
        };
      }
      const post = setUp({ lang });
      const menu = await openMenuOn(post.article);
      tearDown(post);
      delete window.LanguageDetector;
      return { labels: menu.map((entry) => entry.label ?? "note"), pairs: translator.pairs, ...seen };
    };
    return {
      und: await read("und", { confidence: 0.97 }),
      shortText: await read("qst", { confidence: 0.97 }),
      unsure: await read("und", { confidence: 0.5 }),
      noDetector: await read("und", null),
      modelNotHere: await read("und", { confidence: 0.97, availability: "downloadable" }),
      tagged: await read("es", { confidence: 0.97 })
    };
  });
  const offered = [HERE, "note", ...TODAY.slice(1)];
  assert.deepEqual(runs.und.labels, offered);
  assert.deepEqual(runs.und.pairs, [{ sourceLanguage: "de", targetLanguage: "en-US" }]);
  assert.doesNotMatch(runs.und.inputs[0], /@ana|#|https/, "the detector sees the words, not the handles, tags and links");
  assert.deepEqual(runs.shortText.labels, offered, "X's q codes count as untagged");
  for (const name of ["unsure", "noDetector", "modelNotHere"]) {
    assert.deepEqual(runs[name].labels, ["note", ...TODAY], name);
    assert.equal(runs[name].pairs.length, 0, name);
  }
  assert.equal(runs.modelNotHere.created, 0, "a detector model that isn't here yet isn't fetched");
  assert.equal(runs.tagged.created, 0, "X's own tag is used when it names a language");
  assert.equal(runs.tagged.pairs[0].sourceLanguage, "es");
});

test("the reader's language is the one Aviary is set to, or the browser's while it's in English", async () => {
  const targets = await page.evaluate(async () => {
    const out = [];
    for (const locale of ["de", "zh-CN", "en", "zh-TW"]) {
      const seen = fakeTranslator();
      const post = setUp({ locale, lang: "ja" });
      const [first] = await openMenuOn(post.article);
      out.push([seen.pairs[0].targetLanguage, first.hint]);
      tearDown(post);
    }
    return out;
  });
  assert.deepEqual(targets.map(([target]) => target), ["de", "zh-CN", "en-US", "zh-Hant"]);
  assert.match(targets[0][1], /^Zielsprache: Deutsch\./);
  assert.match(targets[2][1], /^Into English\./);
  assert.match(targets[3][1], /繁體中文/, "Chrome's Chinese is Simplified unless the script is named");
});

test("only the newest press opens a menu, and none opens for a post that's gone", async () => {
  const seen = await page.evaluate(async () => {
    const waiting = [];
    fakeTranslator({ answer: () => new Promise((resolve) => waiting.push(resolve)) });
    const answer = async (index) => {
      waiting[index]();
      await new Promise((resolve) => setTimeout(resolve, 20));
    };
    const [first, second, gone, off] = [setUp(), setUp(), setUp(), setUp()];
    const trigger = (post) => post.article.querySelector("[data-av-ai-trigger]");
    trigger(first).click();
    trigger(second).click();
    await answer(1);
    await answer(0);
    const owner = document.querySelector(".av-ai-menu")?.getAttribute("aria-labelledby");
    const expected = trigger(second).id;
    trigger(gone).click();
    gone.article.remove();
    document.querySelector(".av-ai-menu")?.hidePopover();
    await answer(2);
    const forGone = document.querySelectorAll(".av-ai-menu").length;
    trigger(off).click();
    AviaryAi.aiCommandMenuFeature.destroy(off.ctx);
    await answer(3);
    const afterDestroy = document.querySelectorAll(".av-ai-menu").length;
    for (const post of [first, second, off]) tearDown(post);
    return { newest: owner === expected, forGone, afterDestroy };
  });
  assert.deepEqual(seen, { newest: true, forGone: 0, afterDestroy: 0 });
});

test("a translation that fails says so and leaves nothing behind", async () => {
  const seen = await page.evaluate(async (label) => {
    const out = {};
    for (const name of ["NetworkError", "NotSupportedError"]) {
      fakeTranslator({ availability: "downloadable", fails: name });
      const post = setUp();
      await openMenuOn(post.article);
      choose(label);
      await until(() => toast());
      out[name] = [toast(), Boolean(block())];
      tearDown(post);
    }
    return out;
  }, HERE);
  assert.match(seen.NetworkError[0], /language pack couldn't be downloaded/);
  assert.match(seen.NotSupportedError[0], /couldn't translate this post/);
  assert.deepEqual([seen.NetworkError[1], seen.NotSupportedError[1]], [false, false]);
});

test("a translation goes when its post's text changes, and when the feature is switched off", async () => {
  const seen = await page.evaluate(async (label) => {
    fakeTranslator();
    const post = setUp();
    const translate = async () => {
      await openMenuOn(post.article);
      choose(label);
      await until(() => block() && !block().hasAttribute("aria-busy"));
    };
    await translate();
    await translate();
    const again = document.querySelectorAll("[data-av-translation]").length;
    AviaryAi.aiCommandMenuFeature.apply(post.ctx, document, [post.article]);
    const kept = Boolean(block());
    // X can put another post into a row it already has.
    post.text.textContent = "Otra cosa";
    AviaryAi.aiCommandMenuFeature.apply(post.ctx, document, [post.article]);
    const stale = Boolean(block());
    await translate();
    AviaryAi.aiCommandMenuFeature.destroy(post.ctx);
    const afterwards = Boolean(block());
    tearDown(post);
    return { again, kept, stale, afterwards };
  }, HERE);
  assert.deepEqual(seen, { again: 1, kept: true, stale: false, afterwards: false });
});
