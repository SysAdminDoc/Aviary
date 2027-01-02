import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("Saved posts lists each account's muted accounts with its own download and clear", async () => {
  const temp = await mkdtemp(path.join(tmpdir(), "aviary-muted-accounts-ui-"));
  const entry = path.join(temp, "entry.ts");
  const bundle = path.join(temp, "bundle.js");
  await writeFile(
    entry,
    [
      `export { mountControlCenter } from ${JSON.stringify(path.join(root, "src/ui/control-center.ts").replace(/\\/g, "/"))};`,
      `export { DEFAULT_SETTINGS, cloneSettings } from ${JSON.stringify(path.join(root, "src/platform/settings.ts").replace(/\\/g, "/"))};`
    ].join("\n"),
    "utf8"
  );
  await build({
    entryPoints: [entry],
    outfile: bundle,
    bundle: true,
    format: "iife",
    globalName: "AviaryMutedUi",
    platform: "browser",
    target: "es2022",
    logLevel: "silent"
  });

  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  try {
    await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
    await page.addScriptTag({ path: bundle });
    await page.evaluate(() => {
      const state = {
        lists: [
          { handle: "bob", count: 1, capturedAt: "2027-01-01T01:00:00.000Z" },
          { handle: "Alice_One", count: 6, capturedAt: "2027-01-01T00:00:00.000Z" }
        ],
        exported: [],
        cleared: []
      };
      window.mutedState = state;
      AviaryMutedUi.mountControlCenter({
        settings: AviaryMutedUi.cloneSettings(AviaryMutedUi.DEFAULT_SETTINGS),
        diagnostics: () => [],
        onChange: async () => {},
        onError: () => {},
        getMutedAccountLists: () => state.lists.map((list) => ({ ...list })),
        exportMutedAccounts: async (handle) => {
          state.exported.push(handle);
          return { records: 6, filename: "aviary-muted-accounts-alice_one.csv" };
        },
        clearMutedAccounts: async (handle) => {
          state.cleared.push(handle);
          state.lists = state.lists.filter((list) => list.handle !== handle);
        }
      });
    });
    const shadow = (run, arg) => page.locator("#av-control-center").evaluate(run, arg);
    await shadow((host) => host.shadowRoot.querySelector(".av-launcher").click());
    await shadow((host) => host.shadowRoot.querySelector('[data-av-section="library"]').click());

    const lines = await shadow((host) =>
      [...host.shadowRoot.querySelectorAll('[data-av-label="Muted accounts"] .av-row-head')].map((line) => line.textContent)
    );
    assert.equal(lines.length, 2);
    assert.match(lines[0], /^@bob · 1 muted account · last captured /);
    assert.match(lines[1], /^@Alice_One · 6 muted accounts · last captured /);
    const directions = await shadow((host) => host.shadowRoot.querySelector('[data-av-label="Muted accounts"]').textContent);
    assert.match(directions, /Privacy and safety, Mute and block, Muted accounts, and scroll to the end/);

    await shadow((host) => host.shadowRoot.querySelector('button[aria-label="Download CSV: @Alice_One"]').click());
    await page.waitForFunction(() =>
      document.querySelector("#av-control-center").shadowRoot.querySelector(".av-status").textContent.includes("Exported 6 muted accounts to aviary-muted-accounts-alice_one.csv.")
    );
    await shadow((host) => host.shadowRoot.querySelector('button[aria-label="Clear: @bob"]').click());
    await page.waitForFunction(() =>
      document.querySelector("#av-control-center").shadowRoot.querySelectorAll('[data-av-label="Muted accounts"] .av-row-head').length === 1
    );
    const state = await page.evaluate(() => ({ exported: window.mutedState.exported, cleared: window.mutedState.cleared }));
    assert.deepEqual(state, { exported: ["Alice_One"], cleared: ["bob"] });
    const status = await shadow((host) => host.shadowRoot.querySelector(".av-status").textContent);
    assert.match(status, /Cleared the muted accounts kept for @bob\./);
  } finally {
    await browser.close();
    await rm(temp, { recursive: true, force: true });
  }
});
