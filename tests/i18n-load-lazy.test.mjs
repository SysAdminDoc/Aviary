import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { panelCatalog, translationCatalogLoaded } from "../src/extension/i18n-catalog-lazy.ts";
import { ALL_LOCALES, loadTranslations, translationsReady } from "../src/extension/i18n-load-lazy.ts";

const RESOURCE = "chunks/extension-panel-i18n.js";
const catalogChunk = { PANEL_STRINGS: ["Save"], panelCatalog: () => ({ es: { Save: "Guardar" } }) };

async function withRuntime(sendMessage, run) {
  const originalBrowser = globalThis.browser;
  const originalChunk = globalThis.AviaryExtensionI18nChunk;
  delete globalThis.AviaryExtensionI18nChunk;
  globalThis.browser = { runtime: { sendMessage } };
  try {
    await run();
  } finally {
    if (originalBrowser === undefined) delete globalThis.browser;
    else globalThis.browser = originalBrowser;
    if (originalChunk === undefined) delete globalThis.AviaryExtensionI18nChunk;
    else globalThis.AviaryExtensionI18nChunk = originalChunk;
  }
}

test("an English panel never requests the translation chunk", async () => {
  const calls = [];
  await withRuntime(
    (message) => {
      calls.push(message);
      return Promise.resolve({ ok: true });
    },
    async () => {
      assert.equal(translationsReady("en"), true);
      await loadTranslations("en");
      assert.deepEqual(calls, []);
      assert.deepEqual(panelCatalog(), {});
    }
  );
});

test("another language requests the chunk once and then reads from it", async () => {
  const calls = [];
  await withRuntime(
    (message) => {
      calls.push(message);
      globalThis.AviaryExtensionI18nChunk = catalogChunk;
      return Promise.resolve({ ok: true });
    },
    async () => {
      assert.equal(translationsReady("es"), false);
      assert.equal(translationsReady(ALL_LOCALES), false);
      await Promise.all([loadTranslations("es"), loadTranslations("ja"), loadTranslations(ALL_LOCALES)]);
      await loadTranslations("es");
      assert.deepEqual(calls, [{ type: "AVIARY_LOAD_PANEL", resource: RESOURCE }]);
      assert.equal(translationCatalogLoaded(), true);
      assert.equal(panelCatalog().es.Save, "Guardar");
    }
  );
});

test("a failed translation request rejects and can be tried again", async () => {
  let attempts = 0;
  await withRuntime(
    () => {
      attempts += 1;
      if (attempts === 1) return Promise.resolve({ ok: false, error: "tab went away" });
      globalThis.AviaryExtensionI18nChunk = catalogChunk;
      return Promise.resolve({ ok: true });
    },
    async () => {
      await assert.rejects(() => loadTranslations("es"), /tab went away/);
      assert.equal(translationsReady("es"), false);
      await loadTranslations("es");
      assert.equal(translationsReady("es"), true);
    }
  );
});

test("both manifests and the background allowlist name the translation chunk", async () => {
  for (const browser of ["chrome", "firefox"]) {
    const manifest = JSON.parse(await readFile(`src/extension/manifest.${browser}.json`, "utf8"));
    assert.ok(manifest.web_accessible_resources.some((entry) => entry.resources.includes(RESOURCE)));
  }
  assert.match(await readFile("src/entrypoints/extension-background.ts", "utf8"), new RegExp(RESOURCE));
});
