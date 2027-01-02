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
let bundleCode;

before(async () => {
  const temp = await mkdtemp(path.join(tmpdir(), "aviary-launcher-test-"));
  try {
    const entry = path.join(temp, "entry.ts");
    await writeFile(
      entry,
      `export { controlCenterLauncherFeature } from ${JSON.stringify(abs("src/extension/control-center-launcher.ts"))};
export { DEFAULT_SETTINGS, cloneSettings } from ${JSON.stringify(abs("src/platform/settings.ts"))};`,
      "utf8"
    );
    const built = await build({
      entryPoints: [entry],
      bundle: true,
      write: false,
      format: "iife",
      globalName: "LauncherTest",
      platform: "browser",
      target: "es2022",
      define: { __AVIARY_VERSION__: JSON.stringify("1.54.0") }
    });
    bundleCode = built.outputFiles[0].text;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
});

test("controlCenterLauncherFeature detects light/dark mode, reflects selector health, retries on error, and cleans up (F395, F431)", async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(`<!doctype html><html><body style="background: rgb(255, 255, 255)">
      <nav><a data-testid="AppTabBar_Home_Link">Home</a></nav>
      <div data-testid="primaryColumn" style="background: rgb(255, 255, 255)"></div>
    </body></html>`);
    await page.addScriptTag({ content: bundleCode });

    const result = await page.evaluate(async () => {
      const { controlCenterLauncherFeature, DEFAULT_SETTINGS, cloneSettings } = window.LauncherTest;
      const settings = cloneSettings(DEFAULT_SETTINGS);
      settings.appearance.theme = "off";
      let calls = 0;
      let degraded = false;
      const ctx = {
        settings,
        getSelectorHealth: () => ({ enabled: true, missingRequired: degraded ? ["tweet"] : [] }),
        loadControlCenter: async () => {
          calls += 1;
          if (calls === 1) throw new Error("chunk failed");
        }
      };

      controlCenterLauncherFeature.init(ctx);
      const host = document.getElementById("av-control-center");
      const button = host?.shadowRoot?.querySelector(".av-launcher");
      const initialMode = host?.dataset.avColorMode;
      const initialHealth = host?.dataset.avSelectorHealth;
      const mountedInNav = host?.parentElement?.tagName === "NAV";
      const labelOf = () => button?.querySelector(".av-nav-launcher-label")?.textContent;
      const look = {
        icon: button?.querySelector("svg.av-nav-launcher-icon") !== null,
        label: labelOf(),
        wideCompact: host?.dataset.avCompact
      };
      // X collapses its menu to icons; the button follows, as the full panel's does.
      document.querySelector("nav").style.width = "88px";
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      look.narrowCompact = host?.dataset.avCompact;

      button.click();
      await new Promise((r) => setTimeout(r, 20));
      const afterFail = {
        calls,
        loadState: host?.dataset.avLoadState,
        btnState: button?.dataset.state,
        disabled: button?.disabled,
        label: labelOf()
      };

      button.click();
      await new Promise((r) => setTimeout(r, 20));
      const afterRetryCalls = calls;

      ctx.settings.appearance.theme = "noir";
      degraded = true;
      controlCenterLauncherFeature.apply?.(ctx);
      const afterDarkDegraded = {
        mode: host?.dataset.avColorMode,
        hostHealth: host?.dataset.avSelectorHealth,
        btnHealth: button?.dataset.avSelectorHealth
      };

      controlCenterLauncherFeature.destroy(ctx);
      const removed = document.getElementById("av-control-center") === null;
      return { initialMode, initialHealth, mountedInNav, look, afterFail, afterRetryCalls, afterDarkDegraded, removed };
    });

    assert.equal(result.initialMode, "light");
    assert.equal(result.initialHealth, "healthy");
    assert.equal(result.mountedInNav, true);
    assert.deepEqual(result.look, { icon: true, label: "Aviary", wideCompact: "false", narrowCompact: "true" });
    assert.deepEqual(result.afterFail, {
      calls: 1,
      loadState: "error",
      btnState: "error",
      disabled: false,
      label: "Aviary controls unavailable. Retry"
    });
    assert.equal(result.afterRetryCalls, 2);
    assert.deepEqual(result.afterDarkDegraded, { mode: "dark", hostHealth: "degraded", btnHealth: "degraded" });
    assert.equal(result.removed, true);
  } finally {
    await page.close();
  }
});

test("on a phone the button floats above X's bottom bar and leaves the tabs their room", async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await page.setContent(`<!doctype html><html><body>
      <style>
        nav { position: fixed; inset: auto 0 0; display: flex; }
        nav a { flex: 1 1 0; min-width: 0; height: 53px; }
        body.turned nav { inset: 0 auto 0 0; flex-direction: column; width: 259px; }
        body.turned nav a { flex: none; }
      </style>
      <nav><a data-testid="AppTabBar_Home_Link">Home</a><a data-testid="AppTabBar_Explore_Link">Explore</a><a data-testid="AppTabBar_DirectMessage_Link">Chat</a></nav>
    </body></html>`);
    await page.addScriptTag({ content: bundleCode });
    const look = () => page.evaluate(() => {
      const host = document.getElementById("av-control-center");
      const button = host.shadowRoot.querySelector(".av-launcher").getBoundingClientRect();
      return {
        inMenu: host.closest("nav") !== null,
        tabs: [...document.querySelectorAll("nav a")].map((tab) => Math.round(tab.getBoundingClientRect().width)),
        left: button.left,
        gap: Math.round(document.querySelector("nav").getBoundingClientRect().top - button.bottom)
      };
    });
    await page.evaluate(() => {
      const { controlCenterLauncherFeature, DEFAULT_SETTINGS, cloneSettings } = window.LauncherTest;
      controlCenterLauncherFeature.init({ settings: cloneSettings(DEFAULT_SETTINGS) });
    });
    const bar = { inMenu: false, tabs: [130, 130, 130], left: 12, gap: 12 };
    assert.deepEqual(await look(), bar);

    // Turned sideways, X shows the same tabs as a menu again.
    const inMenu = (wanted) => page.waitForFunction((want) => (document.querySelector("nav > #av-control-center") !== null) === want, wanted);
    await page.evaluate(() => document.body.classList.add("turned"));
    await inMenu(true);
    assert.deepEqual((await look()).tabs, [259, 259, 259]);
    await page.evaluate(() => document.body.classList.remove("turned"));
    await inMenu(false);
    await page.waitForFunction(() => document.getElementById("av-control-center") !== null);
    assert.deepEqual(await look(), bar);
  } finally {
    await page.close();
  }
});

test("a hidden tab, or tabs along the top, don't put the button in the wrong place", async () => {
  const page = await browser.newPage({ viewport: { width: 1000, height: 844 } });
  const row = "display: flex; height: 53px; left: 0; right: 0;";
  const column = "display: flex; flex-direction: column; top: 0; bottom: 0; left: 0; width: 259px;";
  try {
    for (const [name, nav, hidden, inMenu] of [
      ["a menu without its last tab", column, ["Chat"], true],
      ["a menu without its first tab", column, ["Home"], true],
      ["a menu with one tab left", column, ["Home", "Chat"], true],
      ["a bar without its first tab", `${row} bottom: 0;`, ["Home"], false],
      ["a bar without its last tab", `${row} bottom: 0;`, ["Chat"], false],
      ["a bar with one tab left", `${row} bottom: 0;`, ["Home", "Explore"], false],
      ["a bar along the top", `${row} top: 0;`, [], false]
    ]) {
      const tabs = ["Home", "Explore", "Chat"].map((tab) => `<a data-testid="AppTabBar_${tab}_Link" style="flex: 1 1 0; min-height: 53px; min-width: 0;${hidden.includes(tab) ? "display: none" : ""}">${tab}</a>`);
      await page.setContent(`<!doctype html><html><body><nav style="position: fixed; ${nav}">${tabs.join("")}</nav></body></html>`);
      await page.addScriptTag({ content: bundleCode });
      const seen = await page.evaluate(() => {
        const { controlCenterLauncherFeature, DEFAULT_SETTINGS, cloneSettings } = window.LauncherTest;
        const ctx = { settings: cloneSettings(DEFAULT_SETTINGS) };
        controlCenterLauncherFeature.init(ctx);
        const host = document.getElementById("av-control-center");
        const button = host.shadowRoot.querySelector(".av-launcher").getBoundingClientRect();
        const bar = document.querySelector("nav").getBoundingClientRect();
        const seen = {
          inMenu: host.closest("nav") !== null,
          onScreen: button.width > 0 && button.top >= 0 && button.bottom <= innerHeight,
          clear: button.top >= bar.bottom || button.bottom <= bar.top
        };
        controlCenterLauncherFeature.destroy(ctx);
        return seen;
      });
      assert.deepEqual(seen, { inMenu, onScreen: true, clear: !inMenu }, name);
    }
  } finally {
    await page.close();
  }
});

test("with the full panel's host already on the page, the launcher never touches or removes it", async () => {
  const page = await browser.newPage();
  try {
    await page.setContent("<!doctype html><html><body><nav><a data-testid=\"AppTabBar_Home_Link\">Home</a></nav></body></html>");
    await page.addScriptTag({ content: bundleCode });
    const seen = await page.evaluate(() => {
      const { controlCenterLauncherFeature, DEFAULT_SETTINGS, cloneSettings } = window.LauncherTest;
      // The full panel mounts under the launcher's id once it takes over.
      const panel = document.createElement("div");
      panel.id = "av-control-center";
      panel.dataset.avLoadState = "ready";
      const shadow = panel.attachShadow({ mode: "open" });
      const button = document.createElement("button");
      button.className = "av-launcher";
      const label = document.createElement("span");
      label.className = "av-nav-launcher-label";
      label.textContent = "panel";
      button.append(label);
      shadow.append(button);
      document.body.append(panel);

      const ctx = { settings: cloneSettings(DEFAULT_SETTINGS) };
      controlCenterLauncherFeature.init(ctx);
      controlCenterLauncherFeature.apply?.(ctx);
      const label1 = label.textContent;
      const mode = panel.dataset.avColorMode;
      controlCenterLauncherFeature.destroy(ctx);
      return {
        hosts: document.querySelectorAll("#av-control-center").length,
        panelKept: document.getElementById("av-control-center") === panel,
        label: label1,
        mode: mode ?? null
      };
    });
    assert.deepEqual(seen, { hosts: 1, panelKept: true, label: "panel", mode: null });
  } finally {
    await page.close();
  }
});
