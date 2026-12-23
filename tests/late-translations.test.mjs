import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

let browser;
let context;
let temp;
let app;

/** The extension build asks for its translations, which the userscript carries. */
const askedFor = {
  name: "translations-on-request",
  setup(builder) {
    builder.onResolve({ filter: /i18n-(catalog|load)\.ts$/ }, (args) => {
      const [, name] = /platform[\\/](i18n-(?:catalog|load))\.ts$/.exec(path.resolve(args.resolveDir, args.path)) ?? [];
      return name ? { path: path.join(root, `src/extension/${name}-lazy.ts`) } : undefined;
    });
  }
};

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-late-translations-"));
  const entry = path.join(temp, "entry.ts");
  await writeFile(entry, `export { boot } from ${JSON.stringify(abs("src/main.ts"))};`, "utf8");
  const built = await build({
    entryPoints: [entry], bundle: true, format: "iife", globalName: "Aviary", platform: "browser", target: "es2022",
    logLevel: "silent", write: false, plugins: [askedFor]
  });
  app = built.outputFiles[0].text;
  const fixture = (await readFile(path.join(root, "tests/smoke/current-x-home.html"), "utf8"));
  browser = await chromium.launch({ headless: true });
  context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.route("**/*", (route) => route.request().url() === "https://x.com/home"
    ? route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: fixture })
    : route.fulfill({ status: 204, body: "" }));
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

/** Starts Aviary with translations that arrive when told to, and reads the text it puts on posts. */
async function start(language = "de") {
  const page = await context.newPage();
  await page.goto("https://x.com/home");
  await page.evaluate((lang) => {
    document.documentElement.lang = lang;
    // The saved page was taken with Aviary running and still has a button of its own.
    for (const saved of document.querySelectorAll("[data-av-ui]")) saved.remove();
    window.chrome = {
      runtime: {
        sendMessage(message, answer) {
          if (message.type !== "AVIARY_LOAD_PANEL") return void answer?.({ ok: false });
          window.__arrive = () => {
            window.AviaryExtensionI18nChunk = {
              PANEL_STRINGS: [],
              panelCatalog: () => ({ de: new Proxy({}, { get: (_, english) => `de:${String(english)}` }) })
            };
            answer({ ok: true });
          };
        }
      }
    };
  }, language);
  await page.addScriptTag({ content: app });
  await page.evaluate(() => void (window.__booted = Aviary.boot({ source: "extension" })));
  if (language !== "en") await page.waitForFunction(() => window.__arrive);
  const read = () => page.evaluate(() => {
    const buttons = "[data-av-media-action], [data-av-media-button], .av-hide-button, [data-av-copy-link], .av-ai-trigger";
    return [
      ...[...document.querySelectorAll(buttons)].map((button) => button.getAttribute("aria-label")),
      ...[...document.querySelector("#av-first-run")?.shadowRoot.querySelectorAll(".title, li, button") ?? []].map((node) => node.textContent)
    ];
  });
  /** What's on the page once all of it is, or isn't, translated. */
  const labels = async (translated) => {
    for (let tries = 0; tries < 40; tries += 1) {
      const found = await read();
      if (found.length > 0 && found.every((label) => label.startsWith("de:") === translated)) break;
      await page.waitForTimeout(50);
    }
    const found = await read();
    return { count: found.length, wrong: found.filter((label) => label.startsWith("de:") !== translated) };
  };
  return { page, read, labels };
}

test("nothing is drawn in English while the translations are on their way", async () => {
  const { page, read, labels } = await start();
  await page.waitForTimeout(300);
  assert.deepEqual(await read(), []);
  // It goes on as soon as they're here, not when the longest wait is over.
  const waited = await page.evaluate(async () => {
    const start = performance.now();
    window.__arrive();
    await window.__booted;
    return performance.now() - start;
  });
  assert.ok(waited < 1200, `${Math.round(waited)} ms`);
  const { count, wrong } = await labels(true);
  assert.deepEqual(wrong, []);
  assert.ok(count >= 8, `${count} labels`);
  await page.close();
});

test("translations that arrive after Aviary stopped waiting still reach what's on the page", async () => {
  const { page, labels } = await start();
  await page.evaluate(async () => {
    const { context } = await window.__booted;
    context.settings.hidden.enabled = context.settings.hidden.buttons = true;
    context.settings.links.copyLinkHost = "fxtwitter.com";
    context.settings.ai.commandMenu = true;
    await context.requestApply();
  });
  const { count, wrong } = await labels(false);
  assert.deepEqual(wrong, [], "it starts in English when the wait is over");
  assert.ok(count >= 14, `${count} labels`);

  await page.evaluate(() => window.__arrive());
  assert.deepEqual(await labels(true), { count, wrong: [] });

  // The same labels follow a change of language.
  await page.evaluate(async () => {
    const { context } = await window.__booted;
    context.settings.i18n.locale = "en";
    await context.requestApply();
  });
  assert.deepEqual(await labels(false), { count, wrong: [] });
  await page.close();
});

test("a language picked in the panel reaches what's already on the page once its translations arrive", async () => {
  const { page, labels } = await start("en");
  await page.evaluate(async () => {
    const { context } = await window.__booted;
    context.settings.hidden.enabled = context.settings.hidden.buttons = true;
    context.settings.links.copyLinkHost = "fxtwitter.com";
    context.settings.ai.commandMenu = true;
    await context.saveSettings();
    await context.requestApply();
  });
  const { count, wrong } = await labels(false);
  assert.deepEqual(wrong, []);
  assert.ok(count >= 14, `${count} labels`);

  await page.evaluate(() => {
    const { shadowRoot } = document.querySelector("#av-control-center");
    shadowRoot.querySelector(".av-launcher").click();
    const languages = [...shadowRoot.querySelectorAll("select")].find((select) => [...select.options].some((option) => option.value === "de"));
    languages.value = "de";
    languages.dispatchEvent(new Event("change", { bubbles: true }));
    shadowRoot.querySelector(".av-transaction-save").click();
  });
  await page.waitForFunction(() => window.__arrive);
  // Long enough for the save to have finished and drawn everything in English.
  await page.waitForFunction(async () => (await window.__booted).context.settings.i18n.locale === "de" && document.querySelector("#av-control-center").dataset.avSaveState === "saved");
  await page.waitForTimeout(300);
  assert.deepEqual(await labels(false), { count, wrong: [] });
  await page.evaluate(() => window.__arrive());
  assert.deepEqual(await labels(true), { count, wrong: [] });
  await page.close();
});

test("the note on a filtered post follows the language too", async () => {
  const { page } = await start("en");
  await page.evaluate(async () => {
    const { context } = await window.__booted;
    const words = document.querySelector('article [data-testid="tweetText"]').textContent.trim().split(/\s+/).find((word) => word.length > 3);
    Object.assign(context.settings.filter, { enabled: true, showReason: "all", keywordRules: [words.toLowerCase()] });
    await context.saveSettings();
    await context.requestApply();
  });
  /** The words before the keyword, once they are what they should be. */
  const note = async (wanted) => {
    const read = () => page.evaluate(() => document.querySelector("[data-av-filter-reason]")?.getAttribute("data-av-filter-reason").split(/:(?! *Hidden)/)[0]);
    for (let tries = 0; tries < 40 && await read() !== wanted; tries += 1) await page.waitForTimeout(50);
    return read();
  };
  assert.equal(await note("Hidden by your keyword"), "Hidden by your keyword");
  // Picked before its translations are here, then they arrive.
  await page.evaluate(async () => {
    const { context } = await window.__booted;
    context.settings.i18n.locale = "de";
    await context.requestApply();
    document.querySelector("#av-control-center").shadowRoot.querySelector(".av-launcher").click();
  });
  await page.waitForFunction(() => window.__arrive);
  assert.equal(await note("Hidden by your keyword"), "Hidden by your keyword");
  await page.evaluate(() => window.__arrive());
  assert.equal(await note("de:Hidden by your keyword"), "de:Hidden by your keyword");
  await page.close();
});
