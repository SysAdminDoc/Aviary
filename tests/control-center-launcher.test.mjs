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

      button.click();
      await new Promise((r) => setTimeout(r, 20));
      const afterFail = {
        calls,
        loadState: host?.dataset.avLoadState,
        btnState: button?.dataset.state,
        disabled: button?.disabled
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
      return { initialMode, initialHealth, mountedInNav, afterFail, afterRetryCalls, afterDarkDegraded, removed };
    });

    assert.equal(result.initialMode, "light");
    assert.equal(result.initialHealth, "healthy");
    assert.equal(result.mountedInNav, true);
    assert.deepEqual(result.afterFail, { calls: 1, loadState: "error", btnState: "error", disabled: false });
    assert.equal(result.afterRetryCalls, 2);
    assert.deepEqual(result.afterDarkDegraded, { mode: "dark", hostHealth: "degraded", btnHealth: "degraded" });
    assert.equal(result.removed, true);
  } finally {
    await page.close();
  }
});
