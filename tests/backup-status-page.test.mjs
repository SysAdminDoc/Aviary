import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => JSON.stringify(path.resolve(root, file).replace(/\\/g, "/"));

let browser;
let page;
let temp;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-backup-status-"));
  const entry = path.join(temp, "entry.ts");
  const bundle = path.join(temp, "bundle.js");
  await writeFile(entry, `export { mountControlCenter } from ${abs("src/ui/control-center.ts")};
export { backupReminderFeature } from ${abs("src/features/core/backup-reminder.ts")};
export { DEFAULT_SETTINGS, cloneSettings } from ${abs("src/platform/settings.ts")};`, "utf8");
  await build({
    entryPoints: [entry], outfile: bundle, bundle: true, format: "iife", globalName: "AviaryBackup",
    platform: "browser", target: "es2022", logLevel: "silent"
  });
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
  await page.addScriptTag({ path: bundle });
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

/** Opens the Backup section and answers with what a person would read there. */
async function openBackup(status, { failWith, rawResponses = true } = {}) {
  await page.evaluate(({ status, failWith, rawResponses }) => {
    window.panel?.destroy();
    const settings = AviaryBackup.cloneSettings(AviaryBackup.DEFAULT_SETTINGS);
    settings.export.backupRawResponses = rawResponses;
    window.saved = settings;
    window.panel = AviaryBackup.mountControlCenter({
      settings,
      diagnostics: () => [],
      onChange: async () => {},
      onError: () => {},
      getBackupStatus: () => (status === "counting" ? undefined : status),
      exportLibraryBackup: async () => {
        if (failWith) throw Object.assign(new Error("Backup exceeds the 100 MB limit."), { code: failWith });
        return { filename: "backup.json", collections: 19, bytes: 2048 };
      }
    });
    window.panel.openSection("backup");
  }, { status, failWith, rawResponses });
  await page.locator('#av-control-center [data-av-label="Last backup"]').waitFor();
  return page.locator('#av-control-center [data-av-label="Last backup"]').innerText();
}

async function pressExport() {
  await page.locator('#av-control-center button[data-av-action="Export full library backup"]').click();
  await page.waitForFunction(() => /backup/i.test(document.querySelector("#av-control-center").shadowRoot.querySelector(".av-status").textContent));
  return page.locator("#av-control-center .av-status").innerText();
}

test("the Backup section opens on the date of the last backup and what came in since", async () => {
  const text = await openBackup({ lastAt: "2026-12-01T12:00:00.000Z", added: 1234, total: 5000 });
  assert.match(text, /Dec(ember)? 1|12\/1/);
  assert.match(text, /1,234 items added since/);
  assert.match(await openBackup({ lastAt: "2026-12-01T12:00:00.000Z", added: 1, total: 5000 }), /1 item added since/);
  assert.match(await openBackup({ lastAt: "2026-12-01T12:00:00.000Z", added: 0, total: 5000 }), /Nothing added since/);
});

test("someone with no backup is told so, with how much is at stake", async () => {
  assert.match(await openBackup({ lastAt: null, added: 80, total: 80 }), /Never · 80 items with no backup/);
  assert.match(await openBackup({ lastAt: null, added: 0, total: 0 }), /Never\. Nothing is saved here yet\./);
  assert.match(await openBackup("counting"), /Checking/);
  assert.match(await openBackup(null), /Couldn't read your saved data/);
});

test("a backup that's too big names the switch that makes it smaller", async () => {
  const status = { lastAt: null, added: 80, total: 80 };
  await openBackup(status, { failWith: "too-large" });
  assert.match(await pressExport(), /100 MB limit\. Turn off Include raw responses in backups/);
  await openBackup(status, { failWith: "too-large", rawResponses: false });
  assert.match(await pressExport(), /even without raw responses/);
});

test("both backup switches save what was picked", async () => {
  await openBackup({ lastAt: null, added: 80, total: 80 });
  for (const label of ["Include raw responses in backups", "Remind me to back up"]) {
    const toggle = page.locator(`#av-control-center [data-av-label="${label}"] input`);
    assert.equal(await toggle.isChecked(), true);
    await toggle.click({ force: true });
  }
  await page.locator("#av-control-center .av-transaction-save").click();
  await page.waitForFunction(() => window.saved.export.backupReminder === false);
  assert.deepEqual(
    await page.evaluate(() => [window.saved.export.backupRawResponses, window.saved.export.backupReminder]),
    [false, false]
  );
});

test("the reminder waits for the page to settle, then opens the backup page", async () => {
  await page.clock.install({ time: new Date("2026-12-22T12:00:00.000Z") });
  await page.evaluate(async () => {
    window.panel?.destroy();
    window.panel = undefined;
    const records = Array.from({ length: 60 }, (_, n) => ({ tweetId: `19000000000000${1000 + n}` }));
    const data = new Map([
      ["aviary.backup.status.v1", { version: 1, since: "2026-10-01T00:00:00.000Z" }],
      ["aviary.export.checkpoints.v1", { jobs: {}, records: { capture: records } }]
    ]);
    window.opened = [];
    window.reminderCtx = {
      settings: AviaryBackup.cloneSettings(AviaryBackup.DEFAULT_SETTINGS),
      storage: {
        get: async (key, fallback) => (data.has(key) ? structuredClone(data.get(key)) : fallback),
        set: async (key, value) => void data.set(key, structuredClone(value)),
        remove: async (key) => void data.delete(key)
      },
      diagnostics: { info() {}, warn() {}, error() {} },
      loadControlCenter: async (options) => void window.opened.push(options)
    };
    await AviaryBackup.backupReminderFeature.init(window.reminderCtx);
  });
  await page.clock.runFor(10_000);
  assert.equal(await page.locator("#av-feature-toast").count(), 0);
  await page.clock.runFor(15_000);
  const toast = page.locator("#av-feature-toast");
  await toast.locator("button").waitFor();
  assert.match(await toast.locator(".av-ftoast-text").innerText(), /never been backed up\. It holds 60 items\./);
  await toast.locator("button").click();
  assert.deepEqual(await page.evaluate(() => window.opened), [{ section: "backup" }]);
  await page.evaluate(() => AviaryBackup.backupReminderFeature.destroy(window.reminderCtx));
});
