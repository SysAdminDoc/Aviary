import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";
import { importSourceModule } from "./helpers/source-import.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { parseBrokenFeatures, rowsToSwitchOff } = await importSourceModule("src/extension/broken-features.ts");
const { FEATURE_SWITCH_KEY, readFeatureSwitch } = await importSourceModule("src/extension/update-check.ts");
const realFetch = globalThis.fetch;

let browser;
let page;
let temp;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-switch-"));
  const entry = path.join(temp, "entry.ts");
  const from = (file) => JSON.stringify(path.join(root, file).replace(/\\/g, "/"));
  await writeFile(entry, [
    `export { featureSwitchFeature, switchedOffFeatures } from ${from("src/features/core/feature-switch.ts")};`,
    `export { FeatureRegistry } from ${from("src/features/registry.ts")};`,
    `export { setLocalOnlyPolicy } from ${from("src/features/integrations/network-policy.ts")};`,
    `export { DEFAULT_SETTINGS, cloneSettings } from ${from("src/platform/settings.ts")};`
  ].join("\n"));
  const bundle = path.join(temp, "bundle.js");
  await build({
    entryPoints: [entry], outfile: bundle, bundle: true, format: "iife", globalName: "AviarySwitch",
    platform: "browser", target: "es2022", logLevel: "silent",
    define: { __AVIARY_VERSION__: JSON.stringify("1.56.1") }
  });
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage();
  await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
  await page.addScriptTag({ path: bundle });
});

after(async () => {
  globalThis.fetch = realFetch;
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

test("F529: the list keeps only well-formed rows, and only known, unprotected features below their fixed version go off", () => {
  const rows = parseBrokenFeatures([
    "# a comment",
    "feature,issue,fixed_in",
    "media.buttons,412,1.57.0",
    "layout.declutter,,1.56.1",
    "privacy.adProtection,1,9.0.0",
    "core.controlCenter,,9.0.0",
    "no.such.feature,,9.0.0",
    "media.buttons,,1.99.0",
    "filtering.engine,abc,1.60.0",
    "filtering.seenPosts,,soon",
    "<script>,,1.60.0",
    "library.bookmarks,7,1.58.0,extra",
    "library.snapshots,8,1.58.0"
  ].join("\r\n"));
  assert.deepEqual(rows, [
    { id: "media.buttons", issue: 412, fixedIn: "1.57.0" },
    { id: "layout.declutter", issue: null, fixedIn: "1.56.1" },
    { id: "privacy.adProtection", issue: 1, fixedIn: "9.0.0" },
    { id: "core.controlCenter", issue: null, fixedIn: "9.0.0" },
    { id: "library.snapshots", issue: 8, fixedIn: "1.58.0" }
  ], "malformed rows, a second row for one feature and an id with dots beyond one are skipped");
  const off = rowsToSwitchOff(rows, {
    knownIds: ["media.buttons", "layout.declutter", "privacy.adProtection", "core.controlCenter", "library.snapshots"],
    currentVersion: "1.56.1",
    overrides: ["library.snapshots@1.58.0"]
  });
  assert.deepEqual(off.map((row) => row.id), ["media.buttons"], "fixed already, protected, or turned on anyway stays on");
});

test("F529: the background asks GitHub at most once a day, only with access, and sends nothing of the reader's", async () => {
  const store = new Map();
  const requests = [];
  let answer = new Response("feature,issue,fixed_in\nmedia.buttons,,9.0.0\n");
  globalThis.fetch = async (url, init) => {
    requests.push({ url, init });
    return answer;
  };
  let clock = Date.parse("2027-01-01T12:00:00Z");
  let access = false;
  const host = {
    backend: { async get(key) { return structuredClone(store.get(key)); }, async put(key, value) { store.set(key, structuredClone(value)); } },
    hasAccess: async () => access,
    now: () => new Date(clock)
  };
  assert.deepEqual(await readFeatureSwitch(host), { ok: true, access: false, rows: [] });
  assert.equal(requests.length, 0, "nothing is sent before GitHub access is allowed");
  access = true;
  assert.deepEqual((await readFeatureSwitch(host)).rows, [{ id: "media.buttons", issue: null, fixedIn: "9.0.0" }]);
  assert.equal(requests[0].url, "https://raw.githubusercontent.com/SysAdminDoc/Aviary/main/broken-features.csv");
  assert.deepEqual(
    [requests[0].init.credentials, requests[0].init.referrerPolicy, requests[0].init.redirect],
    ["omit", "no-referrer", "error"]
  );
  clock += 3_600_000;
  await readFeatureSwitch(host);
  assert.equal(requests.length, 1, "the kept list answers for the rest of the day");
  clock += 86_400_000;
  answer = new Response("Not Found", { status: 404 });
  assert.deepEqual((await readFeatureSwitch(host)).rows, [], "a removed list means nothing is broken");
  assert.equal(store.get(FEATURE_SWITCH_KEY).rows.length, 0);
});

/** A page with the feature switch and two plain features, against a background that answers `rows`. */
async function load({ featureSwitch = true, updateCheck = true, localOnly = false, rows, overrides = [], delayMs = 0 }) {
  return page.evaluate(async (options) => {
    const { featureSwitchFeature, FeatureRegistry, setLocalOnlyPolicy, cloneSettings, DEFAULT_SETTINGS } = window.AviarySwitch;
    // Each load is a new page: the last one is torn down first.
    if (window.ctx) await window.ctx.registry.destroyAll(window.ctx);
    document.querySelector("#av-feature-toast")?.remove();
    const settings = cloneSettings(DEFAULT_SETTINGS);
    Object.assign(settings.privacy, {
      featureSwitch: options.featureSwitch,
      updateCheck: options.updateCheck,
      localOnly: options.localOnly,
      featureSwitchOverrides: options.overrides
    });
    setLocalOnlyPolicy(() => settings.privacy.localOnly);
    window.sent = [];
    window.chrome = { runtime: { id: "test", sendMessage: async (message) => {
      window.sent.push(message.type);
      if (options.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, options.delayMs));
      return message.type === "AVIARY_FEATURE_SWITCH" ? { ok: true, access: true, rows: options.rows } : { ok: true };
    } } };
    window.running = new Set();
    const plain = (id) => ({
      id, title: id === "media.buttons" ? "Download buttons" : id, category: "media",
      init() { window.running.add(id); },
      destroy() { window.running.delete(id); }
    });
    const registry = new FeatureRegistry({ instrumentation: false });
    registry.register(featureSwitchFeature);
    registry.register(plain("media.buttons"));
    registry.register(plain("layout.declutter"));
    const stored = new Map();
    window.ctx = {
      settings,
      registry,
      accessibility: { reduceMotion: "never" },
      storage: { async get(key, fallback) { return stored.has(key) ? stored.get(key) : fallback; }, async set(key, value) { stored.set(key, value); } },
      diagnostics: { warn() {}, info() {}, error() {} },
      requestApply() {},
      refreshControlCenter() {}
    };
    await registry.initAll(window.ctx);
    return { running: [...window.running], sent: window.sent };
  }, { featureSwitch, updateCheck, localOnly, rows, overrides, delayMs });
}

const BROKEN = [{ id: "media.buttons", issue: 412, fixedIn: "1.57.0" }];

test("F529: a listed feature never starts, the page says why, and Turn on anyway brings it back", async () => {
  const started = await load({ rows: BROKEN });
  assert.deepEqual(started.running, ["layout.declutter"], "the broken feature was kept off from the start");
  const shown = await page.evaluate(() => ({
    toast: document.querySelector("#av-feature-toast")?.shadowRoot?.querySelector(".av-ftoast-text")?.textContent,
    panel: window.AviarySwitch.switchedOffFeatures()
  }));
  assert.equal(shown.toast, "X broke Download buttons, so Aviary has switched it off until version 1.57.0.");
  assert.deepEqual(shown.panel, [{ id: "media.buttons", title: "Download buttons", fixedIn: "1.57.0", issue: 412 }]);

  const after = await page.evaluate(async () => {
    window.ctx.settings.privacy.featureSwitchOverrides.push("media.buttons@1.57.0");
    await window.AviarySwitch.featureSwitchFeature.apply(window.ctx, document);
    await new Promise((resolve) => setTimeout(resolve, 50));
    // The feature search resuming what it paused must not undo the list either way.
    await window.ctx.registry.resume(window.ctx);
    return { running: [...window.running], panel: window.AviarySwitch.switchedOffFeatures() };
  });
  assert.deepEqual(after.running.sort(), ["layout.declutter", "media.buttons"]);
  assert.deepEqual(after.panel, []);

  const newer = await load({ rows: [{ id: "media.buttons", issue: null, fixedIn: "1.56.1" }] });
  assert.deepEqual(newer.running.sort(), ["layout.declutter", "media.buttons"], "a running version that's the fixed one ignores the row");
});

test("F529: a list that answers after the start-up wait still switches the feature off on that page", async () => {
  // The day's first read fetches from GitHub before the background answers.
  const started = await load({ rows: BROKEN, delayMs: 1_200 });
  assert.deepEqual(started.running.sort(), ["layout.declutter", "media.buttons"], "the page didn't wait past 800 ms");
  const later = await page.evaluate(async () => {
    const deadline = Date.now() + 3_000;
    while (window.running.has("media.buttons") && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return { running: [...window.running], panel: window.AviarySwitch.switchedOffFeatures().map((row) => row.id) };
  });
  assert.deepEqual(later.running, ["layout.declutter"]);
  assert.deepEqual(later.panel, ["media.buttons"]);
});

test("F529: switched off, or in Local-only mode, the list is never asked for, even with the version check on", async () => {
  for (const state of [{ featureSwitch: false }, { localOnly: true }]) {
    const result = await load({ ...state, updateCheck: true, rows: BROKEN });
    assert.deepEqual(result.sent, [], JSON.stringify(state));
    assert.deepEqual(result.running.sort(), ["layout.declutter", "media.buttons"]);
  }
  const source = await readFile(path.join(root, "broken-features.csv"), "utf8");
  assert.deepEqual(parseBrokenFeatures(source), [], "the shipped list names nothing");
});
