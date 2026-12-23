import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

let browser;
let page;
let temp;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-first-run-"));
  const entry = path.join(temp, "entry.ts");
  await writeFile(
    entry,
    `export { firstRunFeature, resetFirstRunGuard, FIRST_RUN_KEY } from ${JSON.stringify(abs("src/features/core/first-run.ts"))};
export { DEFAULT_SETTINGS, normalizeSettings } from ${JSON.stringify(abs("src/platform/settings.ts"))};`,
    "utf8"
  );
  const bundle = path.join(temp, "bundle.js");
  await build({
    entryPoints: [entry],
    outfile: bundle,
    bundle: true,
    format: "iife",
    globalName: "AviaryFirstRun",
    platform: "browser",
    target: "es2022",
    logLevel: "silent"
  });

  browser = await chromium.launch({ headless: true });
  page = await browser.newPage();
  await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
  await page.addScriptTag({ path: bundle });
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

async function run({ freshInstall = true, stored = undefined, failStorage = false, library = {}, panel = false, press = "Got it" } = {}) {
  return page.evaluate(
    async ({ freshInstall, stored, failStorage, library, panel, press }) => {
      document.getElementById("av-first-run")?.remove();
      AviaryFirstRun.resetFirstRunGuard();
      const writes = [];
      const warnings = [];
      const ctx = {
        freshInstall,
        settings: AviaryFirstRun.normalizeSettings({}),
        storage: {
          async get(key, fallback) {
            if (failStorage) throw new Error("storage down");
            if (key in library) {
              if (library[key] === "unreadable") throw new Error("one collection is down");
              return library[key];
            }
            return key === AviaryFirstRun.FIRST_RUN_KEY && stored !== undefined ? stored : fallback;
          },
          async set(key, value) {
            if (failStorage) throw new Error("storage down");
            writes.push([key, value]);
          }
        },
        diagnostics: { info() {}, warn: (m) => warnings.push(m), error() {} }
      };
      const opened = [];
      if (panel) ctx.loadControlCenter = async (options) => { opened.push(options); };
      await AviaryFirstRun.firstRunFeature.init(ctx);
      const host = document.getElementById("av-first-run");
      const text = host?.shadowRoot?.textContent ?? "";
      const result = {
        mounted: Boolean(host),
        text,
        role: host?.shadowRoot?.querySelector(".card")?.getAttribute("role") ?? null
      };
      const buttons = [...(host?.shadowRoot?.querySelectorAll("button") ?? [])];
      result.buttons = buttons.map((button) => button.textContent);
      buttons.find((button) => button.textContent === press)?.click();
      // The write is fire-and-forget; give it a turn to settle.
      await Promise.resolve();
      await Promise.resolve();
      result.dismissed = document.getElementById("av-first-run") === null;
      result.writes = writes;
      result.opened = opened;
      result.warnings = warnings;
      return result;
    },
    { freshInstall, stored, failStorage, library, panel, press }
  );
}

test("a fresh install is told exactly what is already on and where settings live", async () => {
  const result = await run();
  assert.equal(result.mounted, true);
  assert.equal(result.role, "status", "a passive notice must not steal focus like an alert");
  assert.match(result.text, /Sponsored posts/, "must name the ad protection that is already on");
  assert.match(result.text, /Download button/, "must name the media controls that are already on");
  assert.match(result.text, /left menu/, "must say where the settings entry is");
});

test("dismissing removes it and records the acknowledgement", async () => {
  const result = await run();
  assert.equal(result.dismissed, true);
  assert.deepEqual(result.writes, [
    [ "aviary.firstRun.v1", { version: 1, acknowledged: true } ]
  ]);
});

test("an acknowledged profile never sees it again", async () => {
  const result = await run({ stored: { version: 1, acknowledged: true } });
  assert.equal(result.mounted, false);
});

test("an upgrading install never sees it", async () => {
  // Existing users already know what Aviary does; a "here is what is on" notice would be noise.
  const result = await run({ freshInstall: false });
  assert.equal(result.mounted, false);
});

test("a storage failure suppresses the notice instead of repeating it every load", async () => {
  const result = await run({ failStorage: true });
  assert.equal(result.mounted, false, "an unreadable marker must not mean an unskippable notice");
});

test("a copy that starts empty says where an older library is and opens the restore", async () => {
  const result = await run({ panel: true, press: "Restore a backup" });
  assert.deepEqual(result.buttons, ["Restore a backup", "Got it"]);
  assert.match(result.text, /older extension folder, another browser profile or another userscript manager/);
  assert.equal(result.dismissed, true);
  assert.equal(result.writes.length, 1, "it counts as having read the notice");
  assert.deepEqual(result.opened, [{ section: "backup", row: "Choose a library backup" }]);
});

test("a copy that already holds something, or can't say, isn't offered a restore", async () => {
  const entries = [{ id: "1900000000000000001" }];
  for (const library of [{ ["aviary.library.bookmarks.v1"]: { version: 1, entries } }, { ["aviary.library.bookmarks.v1"]: "unreadable" }]) {
    const result = await run({ panel: true, library });
    assert.deepEqual(result.buttons, ["Got it"]);
    assert.doesNotMatch(result.text, /Used Aviary before/);
  }
});

test("a turned phone moves the notice along with the button, and a low screen keeps its title", async () => {
  const size = page.viewportSize();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(async () => {
    AviaryFirstRun.resetFirstRunGuard();
    const holder = document.createElement("div");
    holder.id = "holder";
    holder.innerHTML = `<nav style="position:fixed;height:53px;bottom:0;left:0;right:0"></nav><div id="av-control-center" style="position:fixed;left:12px;bottom:65px;width:92px"></div>`;
    document.body.append(holder);
    const host = holder.querySelector("#av-control-center");
    const button = document.createElement("button");
    button.className = "av-launcher";
    button.style.cssText = "width: 100%; height: 48px";
    host.attachShadow({ mode: "open" }).append(button);
    // Like Aviary's own button, which follows X's bar once the page has been laid out again.
    new ResizeObserver(() => {
      const wide = innerWidth > innerHeight;
      host.style.bottom = wide ? "18px" : "65px";
      host.style.left = wide ? "" : "12px";
      host.style.right = wide ? "18px" : "";
    }).observe(holder.querySelector("nav"));
    const ctx = window.turned = {
      freshInstall: true,
      settings: AviaryFirstRun.normalizeSettings({}),
      storage: { get: async (_key, fallback) => fallback, set: async () => {} },
      diagnostics: { info() {}, warn() {}, error() {} }
    };
    await AviaryFirstRun.firstRunFeature.init(ctx);
  });
  const look = () => page.evaluate(() => {
    const card = document.getElementById("av-first-run").shadowRoot.querySelector(".card");
    const [a, b] = [card, document.querySelector("#av-control-center").shadowRoot.querySelector("button")].map((part) => part.getBoundingClientRect());
    return { clear: a.left >= b.right || b.left >= a.right || a.top >= b.bottom || b.top >= a.bottom, top: a.top >= 0, corner: innerHeight - a.bottom === 16 };
  });
  const settled = async (view, wanted, why) => {
    await page.setViewportSize(view);
    await page.waitForTimeout(150);
    assert.deepEqual(await look(), wanted, why);
  };
  await settled({ width: 390, height: 844 }, { clear: true, top: true, corner: false }, "upright");
  await settled({ width: 844, height: 390 }, { clear: true, top: true, corner: true }, "on its side");
  await settled({ width: 390, height: 844 }, { clear: true, top: true, corner: false }, "upright again");
  await settled({ width: 330, height: 260 }, { clear: true, top: true, corner: false }, "very low");
  await page.evaluate(() => {
    AviaryFirstRun.firstRunFeature.destroy(window.turned);
    document.getElementById("holder").remove();
  });
  await page.setViewportSize(size);
  await page.emulateMedia({ reducedMotion: null });
});

test("the notice stays clear of the Aviary button it names", async () => {
  const size = page.viewportSize();
  // It rises into place, and this measures where it ends up.
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [name, view, dir, markup, says] of [
    ["left menu", { width: 1280, height: 900 }, "ltr", `<nav style="position:fixed;inset:0 auto 0 0;width:259px"><div id="av-control-center-nav" style="position:absolute;top:620px;width:259px"></div></nav>`, /bottom of X's left menu/],
    ["menu on the right", { width: 1280, height: 900 }, "rtl", `<nav style="position:fixed;inset:0 0 0 auto;width:259px"><div id="av-control-center-nav" style="position:absolute;top:620px;width:259px"></div></nav>`, /Aviary/],
    ["narrow rail", { width: 390, height: 844 }, "ltr", `<nav style="position:fixed;inset:0 auto 0 0;width:60px"><div id="av-control-center-nav" style="position:absolute;top:620px;width:60px"></div></nav>`, /bottom of X's left menu/],
    ["phone", { width: 390, height: 844 }, "ltr", `<div id="av-control-center" style="position:fixed;left:12px;bottom:65px;width:92px"></div>`, /Aviary button at the bottom of the page/],
    ["no room beside the rail", { width: 330, height: 844 }, "ltr", `<nav style="position:fixed;inset:0 auto 0 0;width:60px"><div id="av-control-center-nav" style="position:absolute;top:620px;width:60px"></div></nav>`, /bottom of X's left menu/],
    ["button far off", { width: 1280, height: 900 }, "ltr", `<div id="av-control-center" style="position:fixed;right:18px;bottom:18px;width:92px"></div>`, /Aviary button at the bottom of the page/]
  ]) {
    await page.setViewportSize(view);
    const result = await page.evaluate(async ({ dir, markup }) => {
      document.documentElement.dir = dir;
      AviaryFirstRun.resetFirstRunGuard();
      const holder = document.createElement("div");
      holder.innerHTML = markup;
      document.body.append(holder);
      const host = holder.querySelector("[id^=av-control-center]");
      const button = document.createElement("button");
      button.className = host.id.endsWith("-nav") ? "av-nav-launcher" : "av-launcher";
      button.style.cssText = "width: 100%; height: 48px";
      host.attachShadow({ mode: "open" }).append(button);
      const ctx = {
        freshInstall: true,
        settings: AviaryFirstRun.normalizeSettings({ i18n: { locale: dir === "rtl" ? "ar" : "en" } }),
        storage: { get: async (_key, fallback) => fallback, set: async () => {} },
        diagnostics: { info() {}, warn() {}, error() {} }
      };
      await AviaryFirstRun.firstRunFeature.init(ctx);
      const card = document.getElementById("av-first-run").shadowRoot.querySelector(".card");
      const [a, b] = [card.getBoundingClientRect(), button.getBoundingClientRect()];
      const out = {
        overlap: a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom,
        inside: a.left >= 16 && a.right <= innerWidth - 16 && a.top >= 0 && a.bottom <= innerHeight - 16,
        inCorner: innerHeight - a.bottom === 16 && a.left === 16,
        text: card.textContent
      };
      AviaryFirstRun.firstRunFeature.destroy(ctx);
      holder.remove();
      document.documentElement.dir = "";
      return out;
    }, { dir, markup });
    assert.equal(result.overlap, false, `${name}: the notice covers the button`);
    assert.equal(result.inside, true, `${name}: the notice reaches the edge of the window`);
    assert.equal(result.inCorner, name === "button far off", `${name}: it only leaves its corner to make room`);
    assert.match(result.text, says, name);
  }
  await page.setViewportSize(size);
  await page.emulateMedia({ reducedMotion: null });
});
