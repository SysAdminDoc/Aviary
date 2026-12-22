import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";
import { buildStaticArchive } from "../src/features/export/static-archive.ts";
import { LocalOnlyError } from "../src/features/integrations/network-policy.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

test("microcopy, section headings, static archive locale, and launcher/options localization (F422, F432, F433)", async () => {
  // 1. LocalOnlyError points at Privacy & diagnostics, not legacy Trust
  const localErr = new LocalOnlyError("AI prompt");
  assert.match(localErr.message, /Privacy & diagnostics/);
  assert.doesNotMatch(localErr.message, /\bin Trust\b/);

  // 2. Static Archive respects locale and RTL dir
  const records = [
    {
      tweetId: "1900000000000000020",
      handle: "alice",
      displayName: "Alice",
      text: "Hello archive",
      capturedAt: "2026-06-01T00:00:00.000Z",
      createdAt: "2026-06-01T00:00:00.000Z",
      surface: "home",
      media: [],
      permalink: "https://x.com/alice/status/1900000000000000020",
      audience: "public"
    }
  ];
  const arArchive = buildStaticArchive(records, {
    generatedAt: new Date("2026-06-01T00:00:00.000Z"),
    locale: "ar"
  });
  const indexHtml = new TextDecoder().decode(arArchive.find((e) => e.filename === "index.html").data);
  assert.ok(indexHtml.includes('<html lang="ar" dir="rtl">'), "static archive should render locale lang and RTL dir");

  // 3. Options HTML is browser-neutral and carries data-i18n on <title> and aria-labels
  const optionsHtml = await readFile(path.join(root, "src/extension/options.html"), "utf8");
  assert.doesNotMatch(optionsHtml, /so Chrome doesn't ask/);
  assert.ok(optionsHtml.includes('<title data-i18n="Aviary permissions">'));
  assert.ok(optionsHtml.includes('data-i18n-aria-label="Optional permissions"'));
  assert.ok(optionsHtml.includes('data-i18n-aria-label="Media hosts"'));
  assert.ok(optionsHtml.includes('data-i18n-aria-label="Helper hosts"'));

  // 4. Control Center subsection headings & localized launcher in Playwright
  const temp = await mkdtemp(path.join(tmpdir(), "aviary-f422-"));
  let bundleCode;
  try {
    const entry = path.join(temp, "entry.ts");
    await writeFile(
      entry,
      `export { mountControlCenter } from ${JSON.stringify(abs("src/ui/control-center.ts"))};
export { controlCenterLauncherFeature } from ${JSON.stringify(abs("src/extension/control-center-launcher.ts"))};
export { DEFAULT_SETTINGS, cloneSettings } from ${JSON.stringify(abs("src/platform/settings.ts"))};`,
      "utf8"
    );
    const built = await build({
      entryPoints: [entry],
      bundle: true,
      write: false,
      format: "iife",
      globalName: "CopyTest",
      platform: "browser",
      target: "es2022",
      define: { __AVIARY_VERSION__: JSON.stringify("1.54.0") }
    });
    bundleCode = built.outputFiles[0].text;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.setContent(`<!doctype html><html><body><nav><a data-testid="AppTabBar_Home_Link">Home</a></nav></body></html>`);
    await page.addScriptTag({ content: bundleCode });

    const out = await page.evaluate(async () => {
      const { mountControlCenter, controlCenterLauncherFeature, DEFAULT_SETTINGS, cloneSettings } = window.CopyTest;

      // Localized launcher in Japanese & Arabic
      const jaSettings = cloneSettings(DEFAULT_SETTINGS);
      jaSettings.i18n.locale = "ja";
      const launcherCtx = {
        settings: jaSettings,
        diagnostics: { info() {}, warn() {}, error() {} },
        loadControlCenter: async () => {
          throw new Error("boom");
        }
      };
      controlCenterLauncherFeature.init(launcherCtx);
      const launcherHost = document.getElementById("av-control-center");
      const launcherBtn = launcherHost.shadowRoot.querySelector(".av-launcher");
      const jaAriaLabel = launcherBtn.getAttribute("aria-label");
      launcherBtn.click();
      await new Promise((r) => setTimeout(r, 20));
      const jaErrorText = launcherBtn.textContent;
      jaSettings.i18n.locale = "ar";
      controlCenterLauncherFeature.apply(launcherCtx, document, []);
      const arDir = launcherHost.dir;
      const arAriaLabel = launcherBtn.getAttribute("aria-label");
      controlCenterLauncherFeature.destroy(launcherCtx);

      // Control Center headings (Rules before Filter rules, Universal search, Search & reports, Health)
      const settings = cloneSettings(DEFAULT_SETTINGS);
      const handle = mountControlCenter({
        settings,
        onChange: async () => {},
        onError: () => {},
        diagnostics: () => [],
        offlineSearch: () => [],
        searchArchive: () => [],
        recentIntegrationErrors: () => [{ kind: "ai", at: "2026-12-18T00:00:00Z", message: "timeout" }]
      });
      const shadow = document.getElementById("av-control-center").shadowRoot;
      shadow.querySelector(".av-launcher").click();

      shadow.querySelector('[data-av-section="filtering"]').click();
      const filterChildren = [...shadow.querySelectorAll('.av-section[data-av-section="filtering"] .av-page-grid > *')];
      const rulesHeadingIdx = filterChildren.findIndex((n) => n.classList.contains("av-group-title") && n.textContent === "Rules");
      const filterRulesIdx = filterChildren.findIndex((n) => n.dataset?.avLabel === "Filter rules");

      shadow.querySelector('[data-av-section="library"]').click();
      const libraryHeadings = [...shadow.querySelectorAll('.av-section[data-av-section="library"] .av-group-title')].map((n) => n.textContent);

      const moreToggle = shadow.querySelector(".av-nav-group-toggle");
      if (moreToggle) moreToggle.click();
      shadow.querySelector('[data-av-section="snapshots"]').click();
      const snapshotsHeadings = [...shadow.querySelectorAll('.av-section[data-av-section="snapshots"] .av-group-title')].map((n) => n.textContent);

      shadow.querySelector('[data-av-section="integrations"]').click();
      const integrationsHeadings = [...shadow.querySelectorAll('.av-section[data-av-section="integrations"] .av-group-title')].map((n) => n.textContent);

      handle.destroy();
      return {
        jaAriaLabel,
        jaErrorText,
        arDir,
        arAriaLabel,
        rulesHeadingBeforeFilterRules: rulesHeadingIdx >= 0 && rulesHeadingIdx < filterRulesIdx,
        libraryHeadings,
        snapshotsHeadings,
        integrationsHeadings
      };
    });

    assert.notEqual(out.jaAriaLabel, "Aviary settings", "ja launcher aria-label must be localized");
    assert.notEqual(out.jaErrorText, "Aviary controls unavailable. Retry", "ja launcher retry text must be localized");
    assert.equal(out.arDir, "rtl", "ar launcher must set dir=rtl");
    assert.notEqual(out.arAriaLabel, "Aviary settings", "ar launcher aria-label must be localized");
    assert.equal(out.rulesHeadingBeforeFilterRules, true, "Rules heading must precede Filter rules");
    assert.ok(out.libraryHeadings.includes("Search"), "Saved posts must render its Search heading");
    assert.ok(out.snapshotsHeadings.includes("Search & reports"), "Snapshots must render Search & reports heading");
    assert.equal(out.integrationsHeadings.filter((title) => title === "Status").length, 1, "Connections must head its errors even with no status row above them");
  } finally {
    await browser.close();
  }
});
