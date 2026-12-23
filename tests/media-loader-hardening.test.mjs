import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { FeatureRegistry } from "../src/features/registry.ts";
import { runCapturedMediaBatch } from "../src/features/media/batch-downloader.ts";
import { cloneSettings, DEFAULT_SETTINGS } from "../src/platform/settings.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function stubCtx(overrides = {}) {
  const settings = cloneSettings(DEFAULT_SETTINGS);
  const store = new Map();
  return {
    settings,
    storage: {
      async get(key, fallback) {
        return store.has(key) ? store.get(key) : fallback;
      },
      async set(key, value) {
        store.set(key, value);
      },
      async remove(key) {
        store.delete(key);
      }
    },
    diagnostics: {
      info() {},
      warn() {},
      error() {}
    },
    auditLog: {
      async record() {}
    },
    limiter: {
      async waitForToken() {}
    },
    requestApply() {},
    ...overrides
  };
}

test("FeatureRegistry.applyAll schedules a follow-up full pass when requested mid-pass (F403)", async () => {
  const registry = new FeatureRegistry();
  let firstRuns = 0;
  let secondRuns = 0;
  let releaseFirst;
  const firstGate = new Promise((resolve) => {
    releaseFirst = resolve;
  });

  registry.register({
    id: "test.first",
    title: "First",
    category: "core",
    init() {},
    async apply() {
      firstRuns += 1;
      if (firstRuns === 1) {
        await firstGate;
      }
    },
    destroy() {}
  });
  registry.register({
    id: "test.second",
    title: "Second",
    category: "core",
    init() {},
    apply() {
      secondRuns += 1;
    },
    destroy() {}
  });

  const ctx = stubCtx();
  await registry.initAll(ctx);

  const pass1 = registry.applyAll(ctx, {});
  // Wait for pass1 to enter test.first
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(firstRuns, 1);

  // Trigger a second full pass while pass1 is still in flight
  const pass2 = registry.applyAll(ctx, {});
  assert.notEqual(pass2, pass1, "mid-pass full apply must not coalesce onto the already-running pass");

  releaseFirst();
  await Promise.all([pass1, pass2]);
  assert.equal(firstRuns, 2, "follow-up full pass must re-run test.first");
  assert.equal(secondRuns, 2, "follow-up full pass must re-run test.second");
});

test("runCapturedMediaBatch deduplicates colliding template filenames case-insensitively (F405)", async () => {
  const ctx = stubCtx();
  ctx.settings.media.filenameTemplate = "same-name.{ext}";
  ctx.settings.media.downloadHistory = false;

  const filenames = [];
  const prevChrome = globalThis.chrome;
  globalThis.chrome = {
    runtime: {
      async sendMessage(message) {
        if (message?.filename) filenames.push(message.filename);
        return { ok: true };
      }
    }
  };
  const records = [
    {
      tweetId: "1900000000000000020",
      handle: "alice",
      displayName: "Alice",
      text: "first",
      capturedAt: "2026-06-01T00:00:00.000Z",
      surface: "home",
      permalink: "https://x.com/alice/status/1900000000000000020",
      media: [{ kind: "photo", url: "https://pbs.twimg.com/media/AviaryFixtureA?format=jpg&name=orig", type: "image/jpeg" }]
    },
    {
      tweetId: "1900000000000000021",
      handle: "bob",
      displayName: "Bob",
      text: "second",
      capturedAt: "2026-06-01T00:01:00.000Z",
      surface: "home",
      permalink: "https://x.com/bob/status/1900000000000000021",
      media: [{ kind: "photo", url: "https://pbs.twimg.com/media/AviaryFixtureB?format=jpg&name=orig", type: "image/jpeg" }]
    }
  ];

  try {
    const result = await runCapturedMediaBatch(ctx, records);
    assert.equal(result.downloaded, 2);
    assert.deepEqual(filenames.sort(), ["same-name-2.jpg", "same-name.jpg"]);
  } finally {
    globalThis.chrome = prevChrome;
  }
});

test("media-buttons, batch-downloader, extension-background, and control-center hardening contracts (F403, F404, F405, F416)", async () => {
  const mediaButtons = await readFile(path.join(root, "src/features/media/media-buttons.ts"), "utf8");
  const batchDownloader = await readFile(path.join(root, "src/features/media/batch-downloader.ts"), "utf8");
  const background = await readFile(path.join(root, "src/entrypoints/extension-background.ts"), "utf8");
  const controlCenter = await readFile(path.join(root, "src/ui/control-center.ts"), "utf8");

  // F403: full rescan when clearDecorations ran during incremental pass + re-assert toggle class
  assert.ok(mediaButtons.includes("if (needsFullScan) {\n      applyToggleClass(ctx);"));
  assert.ok(mediaButtons.includes("if (needsFullScan || !addedNodes || addedNodes.length === 0)"));

  // F404: immediate complete branch reads downloadWatcher.receipt(downloadId)
  assert.ok(mediaButtons.includes("result.downloadId !== undefined ? downloadWatcher.receipt(result.downloadId) : undefined"));

  // F405: a refreshed target releases the claim it replaces before claiming again
  const refreshIdx = batchDownloader.indexOf("refreshTaskTarget(task, job, queue)) {");
  assert.ok(refreshIdx > 0);
  const refreshSnippet = batchDownloader.slice(refreshIdx, refreshIdx + 300);
  const releaseIdx = refreshSnippet.indexOf("await history?.release(claim.token)");
  assert.ok(releaseIdx > 0);
  assert.ok(refreshSnippet.indexOf("claim = await claimSave(") > releaseIdx);

  // F416: AVIARY_LOAD_PANEL responds from executeScript Promise and returns true
  const loadPanelIdx = background.indexOf('if (isType(message, "AVIARY_LOAD_PANEL"))');
  assert.ok(loadPanelIdx > 0);
  const loadPanelSnippet = background.slice(loadPanelIdx, loadPanelIdx + 1000);
  assert.ok(loadPanelSnippet.includes("Promise.resolve(scripting.executeScript("));
  assert.ok(loadPanelSnippet.includes("sendResponse({ ok: false, error: errorMessage(error) })"));
  assert.ok(loadPanelSnippet.includes("return true;"));

  // F416: deferred section completion sets dirtyWhileBusy if dirty/saving and retries via ensureDeferredGroup
  assert.ok(controlCenter.includes("const renderAfterDeferredLoad = (): void => {"));
  assert.ok(controlCenter.includes("dirtyWhileBusy = true;"));
  const retryIdx = controlCenter.indexOf('actionRow(\n          "Retry loading section"');
  assert.ok(retryIdx > 0);
  const retrySnippet = controlCenter.slice(retryIdx, retryIdx + 300);
  assert.ok(retrySnippet.includes("ensureDeferredGroup(group)"));
  assert.ok(!retrySnippet.includes("await loadDeferredSectionGroup"));
});
