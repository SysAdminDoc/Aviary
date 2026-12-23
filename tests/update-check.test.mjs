import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";
import { importSourceModule } from "./helpers/source-import.mjs";

const { UPDATE_CHECK_KEY, UPDATE_ORIGINS, checkForUpdate } = await importSourceModule("src/extension/update-check.ts");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOUR = 3_600_000;
const realFetch = globalThis.fetch;

/** A browser with one store, one clock and a GitHub that answers with whatever `page` holds. */
function browserWith({ current = "1.54.0", page = header("1.55.0"), access = true } = {}) {
  const store = new Map();
  const host = {
    requests: [],
    store,
    page,
    access,
    clock: Date.parse("2026-12-23T12:00:00.000Z"),
    backend: {
      async get(key) { return structuredClone(store.get(key)); },
      async put(key, value) { store.set(key, structuredClone(value)); }
    }
  };
  globalThis.fetch = async (url, init) => {
    host.requests.push({ url, init, claimed: store.get(UPDATE_CHECK_KEY)?.checkedAt });
    if (host.page instanceof Error) throw host.page;
    return new Response(host.page, { status: host.status ?? 200 });
  };
  host.check = () =>
    checkForUpdate({
      backend: host.backend,
      currentVersion: current,
      hasAccess: async () => host.access,
      now: () => new Date(host.clock)
    });
  return host;
}

function header(version) {
  return `// ==UserScript==\n// @name         Aviary\n// @version      ${version}\n// @match        https://x.com/*\n// ==/UserScript==\n`;
}

test("a newer version is told once, and GitHub is asked at most once a day", async () => {
  const host = browserWith();
  assert.deepEqual(await host.check(), { ok: true, access: true, newVersion: "1.55.0" });
  assert.equal((await host.check()).newVersion, null, "the same version isn't told twice");
  host.clock += 23 * HOUR;
  await host.check();
  assert.equal(host.requests.length, 1);

  host.clock += 2 * HOUR;
  assert.equal((await host.check()).newVersion, null);
  assert.equal(host.requests.length, 2);

  host.clock += 25 * HOUR;
  host.page = header("1.56.0");
  assert.equal((await host.check()).newVersion, "1.56.0", "the version after it is news again");
});

test("the request carries no cookies, referrer or anything else of the reader's", async () => {
  const host = browserWith();
  await host.check();
  const [{ url, init }] = host.requests;
  assert.equal(url, "https://raw.githubusercontent.com/SysAdminDoc/Aviary/main/dist/aviary.meta.js");
  assert.equal(init.credentials, "omit");
  assert.equal(init.referrerPolicy, "no-referrer");
  assert.equal(init.redirect, "error");
  assert.deepEqual([init.headers, init.body, init.method], [undefined, undefined, undefined]);
});

test("without GitHub access nothing is sent, and the day isn't used up", async () => {
  const host = browserWith({ access: false });
  assert.deepEqual(await host.check(), { ok: true, access: false, newVersion: null });
  assert.equal(host.requests.length, 0);
  assert.equal(host.store.size, 0);
  host.access = true;
  assert.equal((await host.check()).newVersion, "1.55.0");
});

test("two tabs asking together make one request, and one of them is told", async () => {
  const host = browserWith();
  const answers = await Promise.all([host.check(), host.check(), host.check()]);
  assert.equal(host.requests.length, 1);
  assert.deepEqual(answers.map((answer) => answer.newVersion), ["1.55.0", null, null]);
});

test("a failed request still counts as today's, and the day is claimed before it goes out", async () => {
  const host = browserWith({ page: new TypeError("Failed to fetch") });
  assert.equal((await host.check()).newVersion, null);
  await host.check();
  assert.equal(host.requests.length, 1);
  assert.equal(host.requests[0].claimed, "2026-12-23T12:00:00.000Z");

  host.clock += 25 * HOUR;
  host.page = header("1.55.0");
  host.status = 503;
  assert.equal((await host.check()).newVersion, null, "an error page isn't an answer");
  host.clock += 25 * HOUR;
  host.status = 200;
  assert.equal((await host.check()).newVersion, "1.55.0");
});

test("a clock that was set wrong doesn't stop the checks", async () => {
  const host = browserWith({ page: header("1.54.0") });
  host.clock += 400 * 24 * HOUR;
  await host.check();
  host.clock -= 400 * 24 * HOUR;
  host.page = header("1.55.0");
  assert.equal((await host.check()).newVersion, "1.55.0");
});

test("only a higher number is news", async () => {
  const cases = [
    ["1.54.0", "1.54.0", null],
    ["1.54.0", "1.53.9", null],
    ["1.54.1", "1.54.0", null],
    ["1.9.0", "1.10.0", "1.10.0"],
    ["1.54.9", "2.0.0", "2.0.0"],
    ["2.0.0", "1.99.99", null]
  ];
  for (const [current, latest, expected] of cases) {
    assert.equal((await browserWith({ current, page: header(latest) }).check()).newVersion, expected, `${current} → ${latest}`);
  }
  for (const page of ["", "<html>404</html>", header("latest"), header("1.55.0-beta"), "// @version 9.9.9 <b>"]) {
    assert.equal((await browserWith({ page }).check()).newVersion, null, JSON.stringify(page));
  }
});

test("both manifests offer the GitHub host as an option and neither holds it at install", async () => {
  for (const target of ["chrome", "firefox"]) {
    const manifest = JSON.parse(await readFile(path.join(root, `src/extension/manifest.${target}.json`), "utf8"));
    for (const origin of UPDATE_ORIGINS) {
      assert.ok(manifest.optional_host_permissions.includes(origin), `${target} must offer ${origin}`);
      assert.ok(!manifest.host_permissions.includes(origin), `${target} must not hold ${origin} at install`);
    }
  }
});

let browser;
let page;
let temp;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-update-"));
  const entry = path.join(temp, "entry.ts");
  const from = (file) => JSON.stringify(path.join(root, file).replace(/\\/g, "/"));
  await writeFile(entry, [
    `export { updateNoticeFeature } from ${from("src/features/core/update-notice.ts")};`,
    `export { setLocalOnlyPolicy } from ${from("src/features/integrations/network-policy.ts")};`,
    `export { mountControlCenter } from ${from("src/ui/control-center.ts")};`,
    `export { DEFAULT_SETTINGS, cloneSettings } from ${from("src/platform/settings.ts")};`
  ].join("\n"));
  const bundle = path.join(temp, "bundle.js");
  await build({
    entryPoints: [entry], outfile: bundle, bundle: true, format: "iife", globalName: "AviaryUpdate",
    platform: "browser", target: "es2022", logLevel: "silent",
    define: { __AVIARY_VERSION__: JSON.stringify("1.54.0") }
  });
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  await page.clock.install({ time: new Date("2026-12-23T12:00:00Z") });
  await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
  await page.addScriptTag({ path: bundle });
});

after(async () => {
  globalThis.fetch = realFetch;
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

/** One page load of the extension with the check on or off, against a background that answers `answer`. */
async function load({ updateCheck = true, localOnly = false, answer }) {
  await page.evaluate(async ({ updateCheck, localOnly, answer }) => {
    const { updateNoticeFeature: feature, setLocalOnlyPolicy, cloneSettings, DEFAULT_SETTINGS } = window.AviaryUpdate;
    if (window.ctx) feature.destroy(window.ctx);
    const settings = cloneSettings(DEFAULT_SETTINGS);
    Object.assign(settings.privacy, { updateCheck, localOnly });
    setLocalOnlyPolicy(() => settings.privacy.localOnly);
    window.sent = [];
    window.opened = [];
    window.open = (...args) => { window.opened.push(args); return null; };
    window.answer = answer;
    window.chrome = { runtime: { id: "test", sendMessage: async (message) => {
      window.sent.push(message.type);
      return message.type === "AVIARY_UPDATE_CHECK" ? window.answer : { ok: true };
    } } };
    window.ctx = {
      settings,
      accessibility: { reduceMotion: "never" },
      i18n: { t: (text) => text },
      diagnostics: { warn() {}, info() {}, error() {} }
    };
    await feature.init(window.ctx);
    await feature.apply(window.ctx, document);
  }, { updateCheck, localOnly, answer });
}

const change = (privacy) =>
  page.evaluate(async (next) => {
    Object.assign(window.ctx.settings.privacy, next);
    await window.AviaryUpdate.updateNoticeFeature.apply(window.ctx, document);
  }, privacy);
const settle = async (ms) => {
  await page.clock.runFor(ms);
  await page.evaluate(() => Promise.resolve());
};
const toast = () => page.evaluate(() => document.querySelector("#av-feature-toast")?.shadowRoot.querySelector(".av-ftoast-text")?.textContent ?? null);
const press = () => page.evaluate(() => document.querySelector("#av-feature-toast").shadowRoot.querySelector(".av-ftoast-action").click());
const sent = () => page.evaluate(() => window.sent);
const NEWER = { ok: true, access: true, newVersion: "99.1.0" };

test("a page asks once after it settles, and the message links to the release", async () => {
  await load({ answer: NEWER });
  assert.deepEqual(await sent(), [], "nothing is asked while the page is still loading");
  await settle(16_000);
  assert.deepEqual(await sent(), ["AVIARY_UPDATE_CHECK"]);
  assert.match(await toast(), /^Aviary 99\.1\.0 is out\. You have 1\.54\.0\.$/);
  await press();
  assert.deepEqual(await page.evaluate(() => window.opened), [
    ["https://github.com/SysAdminDoc/Aviary/releases/latest", "_blank", "noopener,noreferrer"]
  ]);
  await change({});
  await settle(60_000);
  assert.equal((await sent()).length, 1);
});

test("switched off, or in Local-only mode, a page never asks", async () => {
  for (const state of [{ updateCheck: false }, { localOnly: true }]) {
    await load({ answer: NEWER, ...state });
    await settle(60_000);
    assert.deepEqual(await sent(), [], JSON.stringify(state));
  }
  // Local-only mode switched on while the first look is still waiting.
  await load({ answer: NEWER });
  await change({ localOnly: true });
  await settle(60_000);
  assert.deepEqual(await sent(), []);
  assert.equal(await toast(), null);
});

test("turning the check on without GitHub access points at Options, and later pages keep quiet", async () => {
  const noAccess = { ok: true, access: false, newVersion: null };
  await load({ updateCheck: false, answer: noAccess });
  await change({ updateCheck: true });
  await settle(100);
  assert.match(await toast(), /needs your OK to reach GitHub/);
  await press();
  assert.deepEqual(await sent(), ["AVIARY_UPDATE_CHECK", "AVIARY_OPEN_OPTIONS"]);

  await load({ answer: noAccess });
  await settle(16_000);
  assert.deepEqual(await sent(), ["AVIARY_UPDATE_CHECK"]);
  assert.equal(await toast(), null);
});

/** Opens Privacy & diagnostics on a copy of the settings, the way the panel edits a draft. */
async function openTrust({ canCheckForUpdates, localOnly }) {
  await page.evaluate(({ canCheckForUpdates, localOnly }) => {
    const { cloneSettings, DEFAULT_SETTINGS, mountControlCenter } = window.AviaryUpdate;
    window.panel?.destroy();
    const settings = cloneSettings(DEFAULT_SETTINGS);
    settings.privacy.localOnly = localOnly;
    window.saved = settings;
    window.panel = mountControlCenter({
      settings, canCheckForUpdates, diagnostics: () => [], onChange: async () => {}, onError: () => {}
    });
    window.panel.openSection("trust");
  }, { canCheckForUpdates, localOnly });
}
const row = (label) => page.locator(`#av-control-center [data-av-label="${label}"] input`);

test("only the extension offers the switch", async () => {
  await openTrust({ canCheckForUpdates: false, localOnly: true });
  await row("Local-only mode").waitFor({ state: "attached" });
  assert.equal(await row("Tell me about new versions").count(), 0);
});

test("turning the switch on turns Local-only mode off, and undoing it puts that back", async () => {
  await openTrust({ canCheckForUpdates: true, localOnly: true });
  const flip = (label) => row(label).evaluate((input) => input.click());
  const shown = async () => [await row("Tell me about new versions").isChecked(), await row("Local-only mode").isChecked()];
  assert.deepEqual(await shown(), [false, true]);
  await flip("Tell me about new versions");
  assert.deepEqual(await shown(), [true, false]);
  await flip("Tell me about new versions");
  assert.deepEqual(await shown(), [false, true]);
  await flip("Tell me about new versions");
  await page.locator("#av-control-center .av-transaction-save").evaluate((button) => button.click());
  await page.waitForFunction(() => window.saved.privacy.updateCheck === true && window.saved.privacy.localOnly === false);
});

test("undoing the switch puts Local-only mode back after a save and a visit to another section", async () => {
  const flip = (label) => row(label).evaluate((input) => input.click());
  const save = () => page.locator("#av-control-center .av-transaction-save").evaluate((button) => button.click());
  /** Pressed until it opens, since the panel changes section only once a save is over. */
  const go = (section, label) => page.waitForFunction(([id, wanted]) => {
    const { shadowRoot } = document.querySelector("#av-control-center");
    if (shadowRoot.querySelector(`[data-av-label="${wanted}"]`)) return true;
    shadowRoot.querySelector(`[data-av-section="${id}"]`).click();
    return false;
  }, [section, label]);
  await openTrust({ canCheckForUpdates: true, localOnly: true });
  await flip("Tell me about new versions");
  await save();
  await go("integrations", "Aria2 handoff");
  assert.equal(await page.evaluate(() => window.saved.privacy.localOnly), false);
  await go("trust", "Local-only mode");
  await flip("Tell me about new versions");
  assert.equal(await row("Local-only mode").isChecked(), true);

  // A connection turned on since then needs it off.
  await openTrust({ canCheckForUpdates: true, localOnly: true });
  await flip("Tell me about new versions");
  await save();
  await go("integrations", "Aria2 handoff");
  await flip("Aria2 handoff");
  await save();
  await go("trust", "Local-only mode");
  await flip("Tell me about new versions");
  assert.equal(await row("Local-only mode").isChecked(), false);
});

test("Revert also takes back what the switch would undo", async () => {
  const flip = (label) => row(label).evaluate((input) => input.click());
  const press = (name) => page.locator(`#av-control-center .av-transaction-${name}`).evaluate((button) => button.click());
  const shown = async () => [await row("Tell me about new versions").isChecked(), await row("Local-only mode").isChecked()];
  await openTrust({ canCheckForUpdates: true, localOnly: true });
  await flip("Tell me about new versions");
  await press("save");
  await page.waitForFunction(() => window.saved.privacy.updateCheck === true && document.querySelector("#av-control-center").shadowRoot.querySelector(".av-transaction-save").disabled);
  await flip("Tell me about new versions");
  assert.deepEqual(await shown(), [false, true]);
  await press("revert");
  assert.deepEqual(await shown(), [true, false]);
  await flip("Tell me about new versions");
  assert.deepEqual(await shown(), [false, true], "after Revert, turning it off puts Local-only mode back again");

  // A change that was never saved leaves nothing behind.
  await openTrust({ canCheckForUpdates: true, localOnly: true });
  await flip("Tell me about new versions");
  await press("revert");
  await flip("Local-only mode");
  await flip("Tell me about new versions");
  await flip("Tell me about new versions");
  assert.deepEqual(await shown(), [false, false]);
});

test("Local-only mode stays off while a connection or the version check needs it off, and its switch says so", async () => {
  const flip = (label) => row(label).evaluate((input) => input.click());
  const [VERSIONS, ARIA, BLUESKY, LOCAL] = ["Tell me about new versions", "Aria2 handoff", "Bluesky crosspost", "Local-only mode"];
  /** Search shows switches from several sections at once. */
  const searchAll = async (localOnly = true) => {
    await openTrust({ canCheckForUpdates: true, localOnly });
    await page.evaluate(() => {
      const search = [...document.querySelector("#av-control-center").shadowRoot.querySelectorAll('input[type="search"]')].find((input) => !input.closest(".av-row"));
      search.value = "a";
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    for (const label of [VERSIONS, ARIA, BLUESKY, LOCAL]) await row(label).waitFor({ state: "attached" });
  };
  const localOnly = () => row(LOCAL).isChecked();

  await searchAll();
  await flip(ARIA);
  assert.equal(await localOnly(), false, "a connection turns it off, and the switch shows it");
  await flip(VERSIONS);
  await flip(ARIA);
  assert.equal(await localOnly(), false, "the version check still needs it off");
  await flip(VERSIONS);
  assert.equal(await localOnly(), true, "nothing needs it off any more");

  await flip(VERSIONS);
  await flip(BLUESKY);
  await flip(ARIA);
  await flip(BLUESKY);
  await flip(VERSIONS);
  assert.equal(await localOnly(), false, "Aria2 still needs it off");
  await page.locator("#av-control-center .av-transaction-save").evaluate((button) => button.click());
  await page.waitForFunction(() => window.saved.integrations.aria2.enabled);
  assert.deepEqual(
    await page.evaluate(() => [window.saved.privacy.localOnly, window.saved.privacy.updateCheck, window.saved.integrations.bluesky.enabled]),
    [false, false, false]
  );

  await searchAll();
  await flip(ARIA);
  await flip(LOCAL);
  await flip(LOCAL);
  await flip(ARIA);
  assert.equal(await localOnly(), false, "switched off by hand, so it stays off");

  await searchAll(false);
  await flip(ARIA);
  await flip(ARIA);
  assert.equal(await localOnly(), false, "it was off before");
});

test("undoing the switch leaves Local-only mode alone once the reader has set it", async () => {
  const flip = (label) => row(label).evaluate((input) => input.click());
  const localOnly = () => row("Local-only mode").isChecked();
  await openTrust({ canCheckForUpdates: true, localOnly: false });
  await flip("Tell me about new versions");
  await flip("Tell me about new versions");
  assert.equal(await localOnly(), false, "it was off before");
  await flip("Tell me about new versions");
  await flip("Local-only mode");
  await flip("Tell me about new versions");
  assert.equal(await localOnly(), true, "it was switched on by hand, so it stays on");

  await openTrust({ canCheckForUpdates: true, localOnly: true });
  await flip("Tell me about new versions");
  await flip("Local-only mode");
  await flip("Local-only mode");
  await flip("Tell me about new versions");
  assert.equal(await localOnly(), false, "it was switched off by hand, so it stays off");
});
