import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";
import { formatExport } from "../src/features/export/formatters.ts";
import { translateText as runtimeTranslate } from "../src/platform/i18n-runtime.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

test("i18n-runtime bridges through globalThis.__aviaryTranslateText when panel chunk loads", () => {
  const prev = globalThis.__aviaryTranslateText;
  try {
    delete globalThis.__aviaryTranslateText;
    assert.equal(runtimeTranslate("es", "New since you last looked"), "New since you last looked");
    globalThis.__aviaryTranslateText = (locale, english) =>
      locale === "es" && english === "New since you last looked"
        ? "Nuevo desde la última vez que miraste"
        : english;
    assert.equal(runtimeTranslate("es", "New since you last looked"), "Nuevo desde la última vez que miraste");
  } finally {
    if (prev === undefined) delete globalThis.__aviaryTranslateText;
    else globalThis.__aviaryTranslateText = prev;
  }
});

test("formatExport HTML output uses WCAG-compliant dark/light tokens, logical properties, main landmark, and forced-colors", () => {
  const artifact = formatExport("html", [
    {
      tweetId: "1900000000000000201",
      handle: "alice",
      displayName: "Alice",
      text: "Hello export",
      capturedAt: "2026-06-01T00:00:00.000Z",
      createdAt: "2026-06-01T00:00:00.000Z",
      surface: "home",
      audience: "public",
      permalink: "https://x.com/alice/status/1900000000000000201",
      media: []
    }
  ]);
  const html = new TextDecoder().decode(artifact.data);
  assert.match(html, /<main>/);
  assert.match(html, /prefers-color-scheme:\s*light/);
  assert.match(html, /forced-colors:\s*active/);
  assert.match(html, /margin-inline-start:\s*auto/);
  assert.doesNotMatch(html, /(?:margin|padding)-(?:left|right):/, "physical sides break right-to-left exports");
  assert.match(html, /a:focus-visible/);
  assert.doesNotMatch(html, /#71767b/i, "low-contrast #71767b muted color must be replaced");
});

test("Control Center preserves JSON/CSS duplicate lines, validates integer empty values, exposes summary focus, fixes ARIA list roles, and hardens overlays", async () => {
  const temp = await mkdtemp(path.join(tmpdir(), "aviary-ui-hardening-"));
  let bundleCode;
  try {
    const entry = path.join(temp, "entry.ts");
    await writeFile(
      entry,
      `export { mountControlCenter } from ${JSON.stringify(abs("src/ui/control-center.ts"))};
export { composerSnippetsFeature } from ${JSON.stringify(abs("src/features/composer/composer-snippets.ts"))};
export { aiCommandMenuFeature } from ${JSON.stringify(abs("src/features/ai/command-menu.ts"))};
export { openCatchUpDigest, closeCatchUpDigest } from ${JSON.stringify(abs("src/features/filtering/catch-up-ui.ts"))};
export { showFeatureToast, removeFeatureToast } from ${JSON.stringify(abs("src/features/core/feature-toast.ts"))};
export { DEFAULT_SETTINGS, cloneSettings } from ${JSON.stringify(abs("src/platform/settings.ts"))};`,
      "utf8"
    );
    const built = await build({
      entryPoints: [entry],
      bundle: true,
      write: false,
      format: "iife",
      globalName: "UiHardening",
      platform: "browser",
      target: "es2022",
      define: { __AVIARY_VERSION__: JSON.stringify("1.54.3") }
    });
    bundleCode = built.outputFiles[0].text;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
    await page.setContent(`<!doctype html><html><body>
      <div id="composer-1">
        <div data-testid="tweetTextarea_0" contenteditable="true"></div>
        <div data-testid="toolBar" id="tb-1"></div>
      </div>
      <div id="composer-2">
        <div data-testid="tweetTextarea_1" contenteditable="true"></div>
        <div data-testid="toolBar" id="tb-2"></div>
      </div>
      <article data-testid="tweet" style="position:fixed;right:4px;top:40px;">
        <div data-testid="tweetText">Near right edge post</div>
        <div role="group"><button type="button" data-testid="like">Like</button></div>
      </article>
    </body></html>`);
    await page.addScriptTag({ content: bundleCode });

    const out = await page.evaluate(async () => {
      const {
        mountControlCenter,
        composerSnippetsFeature,
        aiCommandMenuFeature,
        openCatchUpDigest,
        closeCatchUpDigest,
        showFeatureToast,
        removeFeatureToast,
        DEFAULT_SETTINGS,
        cloneSettings
      } = window.UiHardening;

      const settings = cloneSettings(DEFAULT_SETTINGS);
      let importedPayload = "";
      let startCalls = 0;

      const handle = mountControlCenter({
        settings,
        diagnostics: () => [],
        async onChange() {},
        onError() {},
        async importSettings(payload) {
          importedPayload = payload;
          return { applied: true, settings, warnings: [], errors: [] };
        },
        offlineSearch(q) {
          return q === "hit"
            ? [{ document: { collection: "bookmarks", account: "alice" }, mode: "lexical", snippet: "Found" }]
            : [];
        },
        getCapturedMediaCount: () => 2,
        previewCapturedMediaBatch: () => ({
          items: [
            { id: "m1", kind: "photo", handle: "alice", tweetId: "1", filename: "a.jpg", qualityLabel: "orig", width: 100, height: 100, available: true },
            { id: "m2", kind: "photo", handle: "alice", tweetId: "2", filename: "b.jpg", qualityLabel: "orig", width: 100, height: 100, available: true }
          ],
          unavailable: [],
          kinds: ["photo"],
          overLimit: false,
          limit: 500
        }),
        runCapturedMediaBatch: async () => ({ total: 1, downloaded: 1, started: 0, opened: 0, duplicate: 0, failed: 0, cancelled: false }),
        getAccountCleanupStatus: () => ({ activeHandle: "alice", run: null, message: "Ready" }),
        getCleanupArchiveIds: () => ["1900000000000000201"],
        startAccountCleanup: async () => {
          startCalls += 1;
          return { ok: true };
        }
      });

      // Open Control Center
      const navLauncher = document.getElementById("av-control-center-nav")?.shadowRoot?.querySelector("button")
        ?? document.getElementById("av-control-center")?.shadowRoot?.querySelector(".av-launcher");
      navLauncher?.click();
      const shadow = document.getElementById("av-control-center").shadowRoot;

      // Wait for deferred section load
      const clickNav = async (id) => {
        const moreToggle = shadow.querySelector(".av-nav-group-toggle");
        if (moreToggle?.getAttribute("aria-expanded") === "false") moreToggle.click();
        shadow.querySelector(`[data-av-section="${id}"]`)?.click();
        await new Promise((r) => setTimeout(r, 80));
      };

      // 1. JSON import preserves duplicate closing braces `}`
      await clickNav("backup");
      const jsonRow = shadow.querySelector('[data-av-label="Import settings (JSON)"]');
      const jsonArea = jsonRow.querySelector("textarea");
      const multilineJson = '{\n  "a": {\n    "b": 1\n  }\n}';
      jsonArea.value = multilineJson;
      jsonRow.querySelector("button").click();
      await new Promise((r) => setTimeout(r, 20));
      const jsonPreserved = importedPayload === multilineJson;

      // 2. Integer input is required (rejects empty string)
      await clickNav("filtering");
      const firstNumberInput = shadow.querySelector('input[type="number"]');
      const integerRequired = firstNumberInput?.required === true;

      // 3. Library ARIA list role absent when empty, present when matches exist, and indeterminate select-all + focus restore
      await clickNav("library");
      const libraryRow = shadow.querySelector('[data-av-label="Search all local collections"]');
      const searchResults = libraryRow.querySelector(".av-search-results");
      const emptyListRole = searchResults?.getAttribute("role");
      const searchInput = libraryRow.querySelector('input[type="search"]');
      searchInput.value = "hit";
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 20));
      const populatedListRole = searchResults?.getAttribute("role");

      const dlBtn = shadow.querySelector(".av-library-media-download");
      dlBtn.click();
      const selectAll = shadow.querySelector(".av-media-review-all");
      const firstBox = shadow.querySelector('.av-media-review-list input[type="checkbox"]');
      firstBox.checked = false;
      firstBox.dispatchEvent(new Event("change", { bubbles: true }));
      const selectAllIndeterminate = selectAll.indeterminate === true;
      shadow.querySelector(".av-media-review-cancel").click();
      const focusReturnedToDownload = shadow.activeElement === dlBtn;

      // 4. Account cleanup: Finish remaining validates numeric inputs before starting
      await clickNav("account");
      const advanced = shadow.querySelector("details.av-cleanup-advanced");
      advanced.open = true;
      const ageInput = shadow.querySelector("input.av-cleanup-number");
      ageInput.value = "-5";
      const archiveRunBtn = [...shadow.querySelectorAll(".av-cleanup-buttons button")].find((b) =>
        b.textContent?.includes("Finish remaining")
      );
      archiveRunBtn?.click();
      const archiveValidationBlockedStart = startCalls === 0;

      // 5. handle.close() closes Control Center cleanly
      handle.close();
      const closedCleanly = !shadow.querySelector(".av-panel")?.matches(":popover-open");
      handle.destroy();

      // 6. Composer snippets: surrogate-safe truncation + multi-composer targeting + right-edge clamp
      const snipSettings = cloneSettings(DEFAULT_SETTINGS);
      snipSettings.i18n.locale = "ar";
      const longEmoji = "😀".repeat(85);
      snipSettings.composer.snippets = [longEmoji];
      const snipCtx = {
        settings: snipSettings,
        diagnostics: { info() {}, warn() {}, error() {} },
        auditLog: { record() { return Promise.resolve(); } }
      };
      composerSnippetsFeature.init(snipCtx);
      const trigger2 = document.querySelector("#tb-2 [data-av-snippet-palette='trigger']");
      trigger2.click();
      const popover = document.querySelector("[data-av-snippet-palette='popover']");
      const optionText = popover.querySelector(".av-snippet-option").textContent;
      const noBrokenSurrogate = !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(optionText);
      const popoverDir = popover.dir;
      let focusedId = "";
      const origExec = document.execCommand;
      document.execCommand = () => {
        focusedId = document.activeElement?.getAttribute("data-testid") ?? "";
        return true;
      };
      popover.querySelector(".av-snippet-option").click();
      document.execCommand = origExec;
      composerSnippetsFeature.destroy(snipCtx);

      // 7. AI command menu: clamps within viewport right edge and inherits RTL dir
      const aiSettings = cloneSettings(DEFAULT_SETTINGS);
      aiSettings.ai.commandMenu = true;
      aiSettings.i18n.locale = "he";
      const aiCtx = {
        settings: aiSettings,
        diagnostics: { info() {}, warn() {}, error() {} },
        auditLog: { record() { return Promise.resolve(); } }
      };
      aiCommandMenuFeature.init(aiCtx);
      const aiTrigger = document.querySelector("[data-av-ai-trigger]");
      aiTrigger.click();
      const aiMenu = document.querySelector(".av-ai-menu");
      const aiMenuLeft = Number.parseFloat(aiMenu.style.left);
      const aiMenuDir = aiMenu.dir;
      aiCommandMenuFeature.destroy(aiCtx);

      // 8. Catch-up & toast RTL dir from explicit locale
      openCatchUpDigest(snipCtx, []);
      const catchUpDir = document.getElementById("av-catch-up-dialog")?.dir;
      closeCatchUpDigest();
      showFeatureToast("Hello", { ctx: snipCtx });
      const toastDir = document.getElementById("av-feature-toast")?.dir;
      removeFeatureToast();

      return {
        jsonPreserved,
        integerRequired,
        emptyListRole,
        populatedListRole,
        selectAllIndeterminate,
        focusReturnedToDownload,
        archiveValidationBlockedStart,
        closedCleanly,
        noBrokenSurrogate,
        popoverDir,
        focusedId,
        aiMenuLeft,
        aiMenuDir,
        catchUpDir,
        toastDir
      };
    });

    assert.equal(out.jsonPreserved, true, "JSON settings import must preserve duplicate closing brace lines");
    assert.equal(out.integerRequired, true, "integerInputRow must set required=true");
    assert.equal(out.emptyListRole, null, "empty search results container must not have role=list");
    assert.equal(out.populatedListRole, "list", "populated search results container must have role=list");
    assert.equal(out.selectAllIndeterminate, true, "selectAll must become indeterminate on partial selection");
    assert.equal(out.focusReturnedToDownload, true, "closing media review must return focus to Download media");
    assert.equal(out.archiveValidationBlockedStart, true, "Finish remaining must validate numeric inputs before starting");
    assert.equal(out.closedCleanly, true);
    assert.equal(out.noBrokenSurrogate, true, "emoji truncation must not split surrogate pairs");
    assert.equal(out.popoverDir, "rtl");
    assert.equal(out.focusedId, "tweetTextarea_1", "snippet must insert into the owning composer");
    assert.ok(out.aiMenuLeft <= 1000 - 12, "AI command menu must clamp within right viewport edge");
    assert.equal(out.aiMenuDir, "rtl");
    assert.equal(out.catchUpDir, "rtl");
    assert.equal(out.toastDir, "rtl");
  } finally {
    await browser.close();
  }
});
