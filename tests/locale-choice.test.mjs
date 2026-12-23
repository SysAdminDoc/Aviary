import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

import { matchLocale } from "../src/platform/i18n-locales.ts";

/**
 * Which language Aviary starts in, and whether it's there for the first thing drawn on the page.
 *
 * `Script` is Aviary with every translation inline, as the userscript has it. `Extension` is the
 * content script as tools/build.mjs makes it: the translations are a chunk the background adds.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");
const HOME = "https://x.com/home";

let browser;
let temp;
let fixture;
const bundles = {};

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-locale-"));
  fixture = await readFile(path.join(root, "tests/smoke/current-x-home.html"), "utf8");
  const swaps = new Map([
    ["src/platform/i18n.ts", "src/platform/i18n-runtime.ts"],
    ["src/platform/i18n-load.ts", "src/extension/i18n-load-lazy.ts"],
    ["src/features/core/control-center.ts", "src/extension/lazy-stubs.ts"],
    ["src/features/core/optional-features.ts", "src/extension/lazy-stubs.ts"]
  ].map((pair) => pair.map((file) => path.join(root, file))));
  const asExtension = {
    name: "as-extension",
    setup(esbuild) {
      esbuild.onResolve({ filter: /\.ts$/ }, (args) => {
        const swap = swaps.get(path.resolve(args.resolveDir, args.path));
        return swap && { path: swap };
      });
    }
  };
  for (const [name, define, plugins] of [
    ["Script", {}, []],
    ["Extension", { __AVIARY_EXTENSION_LAZY__: "true" }, [asExtension]]
  ]) {
    const entry = path.join(temp, `${name}.ts`);
    await writeFile(entry, `export { boot } from ${JSON.stringify(abs("src/main.ts"))};\n`, "utf8");
    bundles[name] = path.join(temp, `${name}.js`);
    await build({ entryPoints: [entry], outfile: bundles[name], bundle: true, format: "iife", globalName: "Aviary", platform: "browser", target: "es2022", logLevel: "silent", define, plugins });
  }
  browser = await chromium.launch({ headless: true });
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

/** A tab on X, in the language X shows (`x`) and the browser is set to. */
async function openX({ x, browser: locale = "en-US" }) {
  const context = await browser.newContext({ locale });
  let lang = x;
  await context.route("**/*", (route) =>
    route.request().url() === HOME
      ? route.fulfill({ contentType: "text/html; charset=utf-8", body: fixture.replace(/<html[^>]*>/, `<html${lang ? ` lang="${lang}"` : ""}>`) })
      : route.fulfill({ status: 204, body: "" })
  );
  const page = await context.newPage();
  const start = async (name, setUp, argument) => {
    await page.goto(HOME);
    if (setUp) await page.evaluate(setUp, argument);
    await page.addScriptTag({ path: bundles[name] });
    await page.evaluate(async (source) => { window.app = await Aviary.boot({ source }); }, name === "Script" ? "userscript" : "extension");
  };
  return { page, start, setX: (next) => { lang = next; }, locale: () => page.evaluate(() => window.app.context.settings.i18n.locale), close: () => context.close() };
}

const notice = (page) => page.evaluate(() => document.querySelector("#av-first-run")?.shadowRoot.querySelector(".title").textContent ?? null);

test("a language tag finds the language Aviary has for it", () => {
  const wanted = {
    en: ["en", "en-US", "en-GB", "en-xx"],
    es: ["es", "es-419", "ES-mx"],
    pt: ["pt", "pt-BR", "pt_PT"],
    ar: ["ar", "ar-x-fm"],
    "zh-CN": ["zh", "zh-CN", "zh-cn", "zh-SG", "zh-Hans", "zh-Hans-HK", "zh_Hans_TW"],
    "zh-TW": ["zh-TW", "zh-tw", "zh-HK", "zh-MO", "zh_TW", "zh-Hant", "zh-Hant-HK", "zh-Hant-CN"]
  };
  for (const [locale, tags] of Object.entries(wanted)) {
    for (const tag of tags) assert.equal(matchLocale(tag), locale, tag);
  }
  for (const tag of ["", undefined, null, "it", "nl-NL", "msa", "fil", "x-default"]) assert.equal(matchLocale(tag), undefined, String(tag));
});

test("a new copy starts in X's language, or the browser's when Aviary doesn't have X's", async () => {
  for (const [settings, expected] of [
    [{ x: "zh-tw" }, "zh-TW"],
    [{ x: "zh-HK", browser: "en-US" }, "zh-TW"],
    [{ x: "en", browser: "zh-TW" }, "en"],
    [{ x: "it", browser: "zh-HK" }, "zh-TW"],
    [{ browser: "de-AT" }, "de"],
    [{ x: "it", browser: "it-IT" }, "en"]
  ]) {
    const tab = await openX(settings);
    await tab.start("Script");
    assert.equal(await tab.locale(), expected, JSON.stringify(settings));
    if (expected === "zh-TW") assert.match(await notice(tab.page), /已開啟/, "the first message is in that language too");
    await tab.close();
  }
});

test("the language is kept with the first saved setting, and a copy with settings keeps its own", async () => {
  const tab = await openX({ x: "zh-tw" });
  await tab.start("Script");
  await tab.page.evaluate(async () => {
    app.context.settings.media.buttons = false;
    await app.context.saveSettings();
  });
  tab.setX("en");
  await tab.start("Script");
  assert.deepEqual([await tab.locale(), await tab.page.evaluate(() => app.context.settings.media.buttons)], ["zh-TW", false]);
  await tab.page.evaluate(async () => {
    app.context.settings.i18n.locale = "en";
    await app.context.saveSettings();
  });
  tab.setX("zh-tw");
  await tab.start("Script");
  assert.equal(await tab.locale(), "en", "English that was chosen is not up for guessing");
  await tab.close();
});

test("a first change made on the page, like muting a word, keeps the language as well", async () => {
  const tab = await openX({ x: "zh-tw" });
  await tab.start("Script");
  await tab.page.evaluate(() => app.context.mutateSettings((latest) => {
    latest.media.buttons = false;
    return { next: latest, result: true };
  }));
  tab.setX("en");
  await tab.start("Script");
  assert.deepEqual([await tab.locale(), await tab.page.evaluate(() => app.context.settings.media.buttons)], ["zh-TW", false]);
  await tab.close();
});

test("resetting every preference goes back to the reader's language too", async () => {
  const tab = await openX({ x: "zh-tw" });
  await tab.start("Script");
  await tab.page.evaluate(async () => {
    app.context.settings.i18n.locale = "en";
    app.context.settings.media.buttons = false;
    await app.context.saveSettings();
    await app.context.loadControlCenter({ section: "backup", row: "Reset all preferences" });
  });
  const row = tab.page.locator('#av-control-center [data-av-label="Reset all preferences"]');
  await row.getByRole("button").first().click();
  await row.locator(".av-confirm-button").click();
  await tab.page.waitForFunction(() => app.context.settings.media.buttons);
  assert.equal(await tab.locale(), "zh-TW");
  await tab.close();
});

/** Runs in the page: a background that adds the translation chunk after `wait` ms, or never. */
function background(wait) {
  window.asked = [];
  globalThis.chrome = {
    runtime: {
      async sendMessage(message) {
        if (message?.type !== "AVIARY_LOAD_PANEL") return { ok: true };
        window.asked.push(message.resource);
        if (wait === null) return { ok: false, error: "no chunk" };
        await new Promise((done) => setTimeout(done, wait));
        globalThis.AviaryExtensionI18nChunk = { PANEL_STRINGS: [], panelCatalog: () => ({ "zh-TW": { "Aviary is on": "Aviary 已開啟" } }) };
        return { ok: true };
      }
    }
  };
}

test("the extension has its translations before it draws anything, without opening the panel", async () => {
  const tab = await openX({ x: "zh-tw" });
  await tab.start("Extension", background, 200);
  assert.equal(await notice(tab.page), "Aviary 已開啟");
  assert.deepEqual(await tab.page.evaluate(() => asked), ["chunks/extension-panel-i18n.js"], "only the translations, not the panel");
  await tab.close();
});

test("English asks for nothing, and translations that fail or stall don't hold Aviary up", async () => {
  const english = await openX({ x: "en" });
  await english.start("Extension", background, 0);
  assert.deepEqual(await english.page.evaluate(() => asked), []);
  await english.close();

  for (const wait of [null, 60_000]) {
    const tab = await openX({ x: "zh-tw" });
    const from = Date.now();
    await tab.start("Extension", background, wait);
    assert.equal(await notice(tab.page), "Aviary is on");
    assert.ok(Date.now() - from < 8000, `${wait}: started after ${Date.now() - from} ms`);
    await tab.close();
  }
});
