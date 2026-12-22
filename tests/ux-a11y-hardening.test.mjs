import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";
import { buildExportViewer } from "../src/features/export/viewer.ts";
import { buildStaticArchive } from "../src/features/export/static-archive.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

test("Export Viewer removes aria-live from scrolling container and Static Archive post pages carry h1, nav aria-label, and focus-visible (F427)", () => {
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

  const viewerHtml = new TextDecoder().decode(buildExportViewer(records));
  assert.ok(
    viewerHtml.includes('<div id="records" class="records" role="region" aria-label="Aviary records">'),
    "viewer #records must not carry aria-live=polite"
  );
  assert.ok(viewerHtml.includes('id="summary" class="summary" role="status"'));

  const entries = buildStaticArchive(records, { generatedAt: new Date("2026-06-01T00:00:00.000Z") });
  const postEntry = entries.find((e) => e.filename.startsWith("posts/"));
  assert.ok(postEntry, "expected a post page entry");
  const postHtml = new TextDecoder().decode(postEntry.data);
  assert.ok(postHtml.includes("<h1><bdi>Alice</bdi></h1>"), "static archive post page must contain semantic <h1>");
  assert.ok(postHtml.includes('<nav class="back" aria-label="Archive navigation">'), "back link must sit in labeled <nav>");
  assert.ok(postHtml.includes(":focus-visible"), "static archive styles must define :focus-visible outlines");
});

test("Control Center two-step destructive confirm, dirty-draft close warning, live validation, semantic search alert/list, media review placement, and Focus Mode inert (F418, F419, F420, F427, F437)", async () => {
  const temp = await mkdtemp(path.join(tmpdir(), "aviary-ux-a11y-"));
  let bundleCode;
  try {
    const entry = path.join(temp, "entry.ts");
    await writeFile(
      entry,
      `export { mountControlCenter } from ${JSON.stringify(abs("src/ui/control-center.ts"))};
export { focusModeFeature, resetFocusModeState } from ${JSON.stringify(abs("src/features/layout/focus-mode.ts"))};
export { aiCommandMenuFeature } from ${JSON.stringify(abs("src/features/ai/command-menu.ts"))};
export { setLocalOnlyPolicy, resetLocalOnlyPolicy } from ${JSON.stringify(abs("src/features/integrations/network-policy.ts"))};
export { DEFAULT_SETTINGS, cloneSettings } from ${JSON.stringify(abs("src/platform/settings.ts"))};`,
      "utf8"
    );
    const built = await build({
      entryPoints: [entry],
      bundle: true,
      write: false,
      format: "iife",
      globalName: "UxTest",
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
    await page.setContent(`<!doctype html><html><body>
      <main data-testid="primaryColumn">
        <div id="feed-child">Feed content</div>
        <article data-testid="tweet">
          <div data-testid="tweetText">Sample post text for AI review test</div>
          <div role="group"><button type="button" data-testid="like">Like</button></div>
        </article>
      </main>
    </body></html>`);
    await page.addScriptTag({ content: bundleCode });

    const out = await page.evaluate(async () => {
      const {
        mountControlCenter,
        focusModeFeature,
        resetFocusModeState,
        aiCommandMenuFeature,
        setLocalOnlyPolicy,
        resetLocalOnlyPolicy,
        DEFAULT_SETTINGS,
        cloneSettings
      } = window.UxTest;

      const settings = cloneSettings(DEFAULT_SETTINGS);
      let clearedBookmarks = 0;
      let resetCount = 0;
      let semMode = "error";
      const handle = mountControlCenter({
        settings,
        onChange: async () => {},
        onError: () => {},
        diagnostics: () => [],
        resetSettings: async () => {
          resetCount += 1;
        },
        getUserColors: () => ({ alice: "blue" }),
        setUserColor: async () => {},
        getBookmarkStatus: () => ({ total: 2, mirrored: 0, due: 0, tags: [], folders: [] }),
        searchBookmarks: () => [],
        updateBookmark: async () => {},
        removeBookmark: async () => {},
        clearBookmarks: async () => {
          clearedBookmarks += 1;
          return 2;
        },
        offlineSearch: () => [],
        runCapturedMediaBatch: async () => ({ total: 0, enqueued: 0, downloaded: 0, started: 0, opened: 0, duplicate: 0, failed: 0, jobIds: [], cancelled: false }),
        previewCapturedMediaBatch: () => undefined,
        semanticSearchQuery: async () => {
          if (semMode === "error") throw new Error("embedding host down");
          return [{ handle: "alice", tweetId: "1900000000000000020", score: 0.91, text: "Matched post" }];
        },
        crosspost: async () => ({ ok: true })
      });

      const host = document.getElementById("av-control-center");
      const shadow = host.shadowRoot;
      shadow.querySelector(".av-launcher").click();

      // 1. F418: Single click on Clear local bookmarks arms confirmation without wiping
      shadow.querySelector('[data-av-section="library"]').click();
      const clearRow = shadow.querySelector('[data-av-label="Clear local bookmarks"]');
      const triggerBtn = clearRow.querySelector("button:not([hidden])");
      triggerBtn.click();
      const afterFirstClick = { clearedBookmarks, armed: clearRow.getAttribute("data-av-confirm-armed") };
      clearRow.querySelector(".av-confirm-cancel").click();
      const afterCancel = { clearedBookmarks, armed: clearRow.getAttribute("data-av-confirm-armed") };
      triggerBtn.click();
      clearRow.querySelector(".av-confirm-button").click();
      await new Promise((r) => setTimeout(r, 20));
      const afterConfirm = clearedBookmarks;

      // 2. F420: Download media recovers button when preview returns undefined, and review sits AFTER search row
      const downloadBtn = shadow.querySelector(".av-library-media-download");
      downloadBtn.click();
      const downloadDisabledAfterEmpty = downloadBtn.disabled;
      const libraryRows = [...shadow.querySelectorAll('.av-section[data-av-section="library"] .av-page-grid > *')];
      const searchIdx = libraryRows.findIndex((el) => el.querySelector(".av-library-media-download"));
      const reviewIdx = libraryRows.findIndex((el) => el.classList.contains("av-media-review"));

      // 2b. F419(4): Account colors immediate live validation on same input event
      const colorTextarea = shadow.querySelector('[data-av-label="Account colors"] textarea');
      colorTextarea.value = "alice: neon";
      colorTextarea.dispatchEvent(new Event("input", { bubbles: true }));
      const colorInvalidImmediate = colorTextarea.getAttribute("aria-invalid");
      shadow.querySelector(".av-transaction-bar button:not(.av-button-primary)").click();

      // 2c. F419(4): Export formats can't be emptied, and says why the moment the last one is unticked
      shadow.querySelector('[data-av-section="export"]').click();
      const formatChips = [...shadow.querySelectorAll('[data-av-label="Export formats"] input[type="checkbox"]')];
      for (const chip of formatChips) if (chip.checked) chip.click();
      const formatsLeft = formatChips.filter((chip) => chip.checked).length;
      const formatsProblem = shadow.querySelector('[data-av-label="Export formats"] .av-field-error:not([hidden])')?.textContent ?? "";
      shadow.querySelector(".av-transaction-bar button:not(.av-button-primary)").click();

      // 3. F419 & F437: Connections Semantic Search error renders role=alert without list role; hits render role=list & match count
      const moreToggle = shadow.querySelector(".av-nav-group-toggle");
      if (moreToggle) moreToggle.click();
      shadow.querySelector('[data-av-section="integrations"]').click();
      const crosspostCheckbox = shadow.querySelector("#av-crosspost-thread");
      const crosspostWrappedInLabel = crosspostCheckbox?.closest("label") !== null;
      const semInput = shadow.querySelector("#av-semantic-search");
      semInput.value = "test query";
      semInput.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 300));
      const semAlertText = shadow.querySelector('.av-search-results [role="alert"]')?.textContent ?? "";
      const semResultsRoleOnError = shadow.querySelector(".av-search-results")?.getAttribute("role");

      semMode = "hits";
      semInput.value = "match query";
      semInput.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 300));
      const semResultsRoleOnHits = shadow.querySelector(".av-search-results")?.getAttribute("role");
      const semCountText = shadow.querySelector(".av-search-count")?.textContent ?? "";

      // Reset all preferences also requires confirmation
      shadow.querySelector('[data-av-section="backup"]').click();
      const resetRow = shadow.querySelector('[data-av-label="Reset all preferences"]');
      resetRow.querySelector("button:not([hidden])").click();
      const resetAfterFirst = resetCount;

      // 4. F419: Reading hours start rejects empty & bad time; dirty draft warns on first Close click & closes on second
      shadow.querySelector('[data-av-section="layout"]').click();
      const startInput = shadow.querySelector('[data-av-label="Reading hours start"] input');
      startInput.value = "";
      startInput.dispatchEvent(new Event("input", { bubbles: true }));
      const startEmptyInvalid = startInput.getAttribute("aria-invalid");
      startInput.value = "99:99";
      startInput.dispatchEvent(new Event("input", { bubbles: true }));
      const startInvalid = startInput.getAttribute("aria-invalid");
      const closeBtn = [...shadow.querySelectorAll("button")].find((b) => b.textContent === "Close");
      closeBtn.click();
      const stillOpenAfterFirstClose = shadow.querySelector(".av-overlay").getAttribute("aria-hidden") === "false";
      closeBtn.click();
      const closedAfterSecondClose = shadow.querySelector(".av-overlay").getAttribute("aria-hidden") === "true";

      handle.destroy();

      // 5. F427: Focus mode sets inert on primaryColumn children (including late-added children) and restores on destroy
      resetFocusModeState();
      const focusSettings = cloneSettings(DEFAULT_SETTINGS);
      focusSettings.layout.focusMode = true;
      const now = new Date();
      const startMin = (now.getHours() * 60 + now.getMinutes() + 120) % 1440;
      const endMin = (startMin + 60) % 1440;
      const fmt = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
      focusSettings.layout.focusStart = fmt(startMin);
      focusSettings.layout.focusEnd = fmt(endMin);
      const fCtx = { settings: focusSettings, diagnostics: { info() {}, warn() {}, error() {} } };
      focusModeFeature.init(fCtx);
      const feedInertWhileActive = document.getElementById("feed-child").hasAttribute("inert");
      const lateChild = document.createElement("div");
      lateChild.id = "late-feed-child";
      document.querySelector('[data-testid="primaryColumn"]').append(lateChild);
      focusModeFeature.apply(fCtx, document, [lateChild]);
      const lateChildInert = lateChild.hasAttribute("inert");
      focusModeFeature.destroy(fCtx);
      const feedInertAfterDestroy = document.getElementById("feed-child").hasAttribute("inert");
      const lateChildInertAfterDestroy = lateChild.hasAttribute("inert");

      // 6. F427: AI review dialog traps Tab focus, makes siblings inert, and restores focus to trigger
      setLocalOnlyPolicy(() => false);
      const aiSettings = cloneSettings(DEFAULT_SETTINGS);
      aiSettings.ai.commandMenu = true;
      aiSettings.integrations.localOnly = false;
      aiSettings.integrations.ai.enabled = true;
      aiSettings.integrations.ai.provider = "openai";
      aiSettings.integrations.ai.endpoint = "https://api.openai.com/v1/chat/completions";
      aiSettings.integrations.ai.apiKey = "sk-test-token";
      aiSettings.integrations.ai.model = "gpt-4o-mini";
      const aiCtx = {
        settings: aiSettings,
        diagnostics: { info() {}, warn() {}, error() {} },
        integrationUsage: {
          snapshot: () => ({
            day: "2026-12-18",
            historyDays: 1,
            ai: { requests: 0, bytes: 0, records: 0, blocked: 0 },
            embedding: { requests: 0, bytes: 0, records: 0, blocked: 0 }
          })
        }
      };
      aiCommandMenuFeature.init(aiCtx);
      aiCommandMenuFeature.apply(aiCtx, document, []);
      const aiTrigger = document.querySelector("[data-av-ai-trigger]");
      aiTrigger.click();
      const firstItem = document.querySelector('.av-ai-menu [role="menuitem"]');
      firstItem.click();
      await new Promise((r) => setTimeout(r, 20));
      const dialog = document.querySelector(".av-ai-review");
      const mainInertDuringAiReview = document.querySelector('[data-testid="primaryColumn"]').hasAttribute("inert");
      const cancelBtn = dialog?.querySelector(".av-ai-review-cancel");
      const sendBtn = dialog?.querySelector(".av-ai-review-send");
      // Focus starts on send; Tab wraps to cancel; Shift+Tab wraps back to send
      const initialFocusIsSend = document.activeElement === sendBtn;
      dialog?.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
      const afterTabIsCancel = document.activeElement === cancelBtn;
      dialog?.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true }));
      const afterShiftTabIsSend = document.activeElement === sendBtn;
      cancelBtn?.click();
      await new Promise((r) => setTimeout(r, 20));
      const mainInertAfterAiCancel = document.querySelector('[data-testid="primaryColumn"]').hasAttribute("inert");
      const focusRestoredToTrigger = document.activeElement === aiTrigger;
      aiCommandMenuFeature.destroy(aiCtx);
      resetLocalOnlyPolicy();

      return {
        afterFirstClick,
        afterCancel,
        afterConfirm,
        downloadDisabledAfterEmpty,
        reviewAfterSearch: reviewIdx > searchIdx && searchIdx >= 0,
        colorInvalidImmediate,
        formatsLeft,
        formatsProblem,
        crosspostWrappedInLabel,
        semAlertText,
        semResultsRoleOnError,
        semResultsRoleOnHits,
        semCountText,
        resetAfterFirst,
        startEmptyInvalid,
        startInvalid,
        stillOpenAfterFirstClose,
        closedAfterSecondClose,
        feedInertWhileActive,
        lateChildInert,
        feedInertAfterDestroy,
        lateChildInertAfterDestroy,
        mainInertDuringAiReview,
        initialFocusIsSend,
        afterTabIsCancel,
        afterShiftTabIsSend,
        mainInertAfterAiCancel,
        focusRestoredToTrigger
      };
    });

    assert.deepEqual(out.afterFirstClick, { clearedBookmarks: 0, armed: "true" });
    assert.deepEqual(out.afterCancel, { clearedBookmarks: 0, armed: null });
    assert.equal(out.afterConfirm, 1);
    assert.equal(out.downloadDisabledAfterEmpty, false);
    assert.equal(out.reviewAfterSearch, true);
    assert.equal(out.colorInvalidImmediate, "true");
    assert.equal(out.formatsLeft, 1, "an export needs at least one format");
    assert.match(out.formatsProblem, /at least one/i);
    assert.equal(out.crosspostWrappedInLabel, true);
    assert.ok(out.semAlertText.length > 0, "Semantic search failure must render an alert inside results");
    assert.equal(out.semResultsRoleOnError, null, "role=list must be omitted when rendering an error alert");
    assert.equal(out.semResultsRoleOnHits, "list");
    assert.ok(out.semCountText.includes("1"), "semantic match status should announce count");
    assert.equal(out.resetAfterFirst, 0);
    assert.equal(out.startEmptyInvalid, "true");
    assert.equal(out.startInvalid, "true");
    assert.equal(out.stillOpenAfterFirstClose, true);
    assert.equal(out.closedAfterSecondClose, true);
    assert.equal(out.feedInertWhileActive, true);
    assert.equal(out.lateChildInert, true);
    assert.equal(out.feedInertAfterDestroy, false);
    assert.equal(out.lateChildInertAfterDestroy, false);
    assert.equal(out.mainInertDuringAiReview, true);
    assert.equal(out.initialFocusIsSend, true);
    assert.equal(out.afterTabIsCancel, true);
    assert.equal(out.afterShiftTabIsSend, true);
    assert.equal(out.mainInertAfterAiCancel, false);
    assert.equal(out.focusRestoredToTrigger, true);
  } finally {
    await browser.close();
  }
});
