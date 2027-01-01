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
  temp = await mkdtemp(path.join(tmpdir(), "aviary-summarize-"));
  const entry = path.join(temp, "entry.ts");
  await writeFile(entry, `export { aiCommandMenuFeature } from ${abs("src/features/ai/command-menu.ts")};\n`, "utf8");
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
    /** The shape of Chrome's Summarizer, with everything it was asked written down. */
    window.fakeSummarizer = (options = {}) => {
      const seen = { asked: [], created: [], inputs: [], aborted: false, destroyed: 0 };
      window.Summarizer = {
        async availability(request) {
          seen.asked.push(request);
          return options.availability ?? "available";
        },
        create({ monitor, signal, ...request }) {
          seen.created.push(request);
          signal?.addEventListener("abort", () => { seen.aborted = true; });
          if (options.progress !== undefined) {
            const target = new EventTarget();
            monitor?.(target);
            target.dispatchEvent(Object.assign(new Event("downloadprogress"), { loaded: options.progress }));
            return new Promise((_, reject) => {
              signal?.addEventListener("abort", () => reject(new DOMException("stopped", "AbortError")));
            });
          }
          return Promise.resolve({
            async summarize(text) {
              seen.inputs.push(text);
              return "* Point one\n* Point two";
            },
            destroy() { seen.destroyed += 1; }
          });
        }
      };
      return seen;
    };
    window.network = [];
    window.fetch = async (...args) => {
      window.network.push(String(args[0]));
      throw new Error("no network in this test");
    };
    window.setUp = (options = {}) => {
      const article = document.createElement("article");
      article.setAttribute("data-testid", "tweet");
      const text = document.createElement("div");
      text.setAttribute("data-testid", "tweetText");
      text.lang = options.lang ?? "es";
      text.textContent = "Un hilo largo sobre el tiempo de hoy y lo que viene mañana.";
      const group = document.createElement("div");
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", "actions");
      const link = document.createElement("a");
      link.href = "/someone/status/1900000000000000071";
      article.append(text, link, group);
      document.body.append(article);
      const ctx = {
        settings: {
          ai: { commandMenu: true },
          integrations: { ai: { enabled: false, apiKey: "", model: "m", provider: "openai", endpoint: "" } },
          i18n: { locale: "en" },
          accessibility: { reduceMotion: "never" }
        },
        diagnostics: { info() {}, warn() {}, error() {} },
        auditLog: { record() {} }
      };
      AviaryAi.aiCommandMenuFeature.apply(ctx, document, [article]);
      return { article, text, ctx };
    };
    window.until = async (check, ms = 3000) => {
      for (const end = performance.now() + ms; performance.now() < end;) {
        const value = check();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      return check();
    };
    window.menuLabels = async (article) => {
      article.querySelector("[data-av-ai-trigger]").click();
      const menu = await window.until(() => document.querySelector(".av-ai-menu"));
      return Array.from(menu.querySelectorAll("[role=menuitem] .av-ai-option-label"), (label) => label.textContent);
    };
    window.choose = (label) => {
      Array.from(document.querySelectorAll(".av-ai-menu [role=menuitem]"))
        .find((item) => item.querySelector(".av-ai-option-label").textContent === label)
        .click();
    };
    window.block = () => document.querySelector("[data-av-summary]");
    window.tearDown = ({ article, ctx }) => {
      AviaryAi.aiCommandMenuFeature.destroy(ctx);
      article.remove();
      delete window.Summarizer;
      window.network = [];
    };
  });
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

const HERE = "Summarize on this device";
const TODAY = ["Translate", "Summarize", "Explain", "Fact-check prompt"];

test("with the summarizer available, Summarize shows the points under the post and sends nothing (F521)", async () => {
  const seen = await page.evaluate(async (label) => {
    const summarizer = fakeSummarizer();
    const post = setUp();
    const labels = await menuLabels(post.article);
    choose(label);
    const done = await until(() => block()?.getAttribute("aria-busy") === null && block());
    const result = {
      labels,
      text: done?.querySelector(".av-translation-text")?.textContent ?? "",
      source: done?.querySelector(".av-translation-source")?.textContent ?? "",
      underText: done?.previousElementSibling === post.text,
      asked: summarizer.asked,
      created: summarizer.created,
      inputs: summarizer.inputs,
      destroyed: summarizer.destroyed,
      network: [...network]
    };
    tearDown(post);
    return result;
  }, HERE);
  assert.deepEqual(seen.labels, [HERE, "Translate", "Explain", "Fact-check prompt"], "the copied Summarize prompt gives way to the real one");
  assert.equal(seen.text, "* Point one\n* Point two");
  assert.equal(seen.source, "Summarized on this device");
  assert.equal(seen.underText, true);
  const expected = { type: "key-points", format: "plain-text", length: "short", expectedInputLanguages: ["es"], outputLanguage: "en" };
  assert.deepEqual(seen.asked, [expected]);
  assert.deepEqual(seen.created, [expected]);
  assert.deepEqual(seen.inputs, ["Un hilo largo sobre el tiempo de hoy y lo que viene mañana."]);
  assert.equal(seen.destroyed, 1);
  assert.deepEqual(seen.network, [], "no network call");
});

test("a model still to download starts only from the click, shows how far it is, and Hide stops it (F521)", async () => {
  for (const availability of ["downloadable", "downloading"]) {
    const seen = await page.evaluate(async ({ label, availability }) => {
      const summarizer = fakeSummarizer({ availability, progress: 0.25 });
      const post = setUp();
      await menuLabels(post.article);
      const hint = Array.from(document.querySelectorAll(".av-ai-menu [role=menuitem]"))
        .find((item) => item.querySelector(".av-ai-option-label").textContent === label)
        .querySelector(".av-ai-option-description").textContent;
      const createdBeforeClick = summarizer.created.length;
      choose(label);
      const status = await until(() => block()?.textContent.includes("25%") && block());
      const text = status?.textContent ?? "";
      status?.querySelector("button")?.click();
      await new Promise((resolve) => setTimeout(resolve, 30));
      const result = { hint, createdBeforeClick, createdAfter: summarizer.created.length, text, left: Boolean(block()), aborted: summarizer.aborted };
      tearDown(post);
      return result;
    }, { label: HERE, availability });
    assert.match(seen.hint, /downloads its summary model/, availability);
    assert.equal(seen.createdBeforeClick, 0, `${availability}: opening the menu must not start the download`);
    assert.equal(seen.createdAfter, 1);
    assert.match(seen.text, /Downloading the summary model/);
    assert.deepEqual([seen.left, seen.aborted], [false, true], "Hide removes the panel and stops the download");
  }
});

test("an unavailable summarizer, or a post in a language it doesn't take, keeps the prompt (F521)", async () => {
  const seen = await page.evaluate(async () => {
    const out = {};
    let summarizer = fakeSummarizer({ availability: "unavailable" });
    let post = setUp();
    out.unavailable = await menuLabels(post.article);
    tearDown(post);

    summarizer = fakeSummarizer();
    post = setUp({ lang: "ko" });
    out.korean = await menuLabels(post.article);
    out.koreanAsked = summarizer.asked.length;
    tearDown(post);
    return out;
  });
  assert.deepEqual(seen.unavailable, TODAY);
  assert.deepEqual(seen.korean, TODAY);
  assert.equal(seen.koreanAsked, 0, "a language the API doesn't take isn't even asked about");
});

test("an untagged post is summarized in the language the browser detects (F522)", async () => {
  const seen = await page.evaluate(async () => {
    const summarizer = fakeSummarizer();
    window.LanguageDetector = {
      async availability() { return "available"; },
      async create() {
        return { async detect() { return [{ detectedLanguage: "es", confidence: 0.95 }]; }, destroy() {} };
      }
    };
    const post = setUp({ lang: "und" });
    const labels = await menuLabels(post.article);
    tearDown(post);
    delete window.LanguageDetector;
    return { labels, asked: summarizer.asked.map((request) => request.expectedInputLanguages) };
  });
  assert.equal(seen.labels[0], HERE);
  assert.deepEqual(seen.asked, [["es"]]);
});
