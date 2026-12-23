import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";
import { buildZip } from "../src/features/export/zip-store.ts";

/** What someone sees on the page and in the panel when their browser has no room left. */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => JSON.stringify(path.resolve(root, file).replace(/\\/g, "/"));

const post = (i) => `
  <div data-testid="cellInnerDiv">
    <article data-testid="tweet">
      <a href="/alice/status/19000000000000${String(i).padStart(2, "0")}"><time datetime="2026-08-18T10:00:00.000Z">now</time></a>
      <div data-testid="User-Name"><a href="/alice"><span>@alice</span></a></div>
      <div data-testid="tweetText">post ${i}</div>
      <div role="group" aria-label="Post actions"></div>
    </article>
  </div>`;

let browser;
let page;
let temp;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-save-failures-"));
  const entry = path.join(temp, "entry.ts");
  await writeFile(
    entry,
    [
      `export { controlCenterFeature } from ${abs("src/features/core/control-center.ts")};`,
      `export { exportFeature, exportStandaloneHtmlSnapshot, getCheckpointStore, rebuildCapturedThreads, runExportOfVisibleTweets } from ${abs("src/features/export/export-feature.ts")};`,
      `export { networkCaptureFeature, getRecentCapturedPayloads } from ${abs("src/features/export/network-capture.ts")};`,
      `export { bookmarksFeature, getBookmarks } from ${abs("src/features/library/bookmarks-feature.ts")};`,
      `export { DEFAULT_SETTINGS, cloneSettings } from ${abs("src/platform/settings.ts")};`
    ].join("\n"),
    "utf8"
  );
  const bundle = path.join(temp, "bundle.js");
  await build({
    entryPoints: [entry],
    outfile: bundle,
    bundle: true,
    format: "iife",
    globalName: "Aviary",
    platform: "browser",
    target: "es2022",
    logLevel: "silent"
  });
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
  await page.addScriptTag({ path: bundle });
  await page.evaluate(() => {
    window.CHECKPOINTS = "aviary.export.checkpoints.v1";
    window.settle = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));
    window.toast = () => document.getElementById("av-feature-toast")?.shadowRoot?.textContent ?? "";
    window.makeCtx = () => {
      const settings = Aviary.cloneSettings(Aviary.DEFAULT_SETTINGS);
      settings.i18n.locale = "en";
      settings.export.autoDiscoverQueryIds = false;
      const values = new Map();
      const ctx = {
        settings,
        values,
        /** Keys that refuse to be written, or "*" for all of them. */
        full: new Set(),
        /** Nothing can be read, the way it is while the extension restarts. */
        outage: false,
        errors: [],
        route: { surface: "home", path: "/home", href: "https://x.com/home" },
        storage: {
          async get(key, fallback) {
            return structuredClone(values.has(key) ? values.get(key) : fallback);
          },
          async set(key, value) {
            if (ctx.full.has("*") || ctx.full.has(key)) throw new Error("QuotaExceededError");
            values.set(key, structuredClone(value));
          },
          async remove(key) {
            values.delete(key);
          },
          async read(key, fallback) {
            return ctx.outage ? { value: fallback, ok: false } : { value: await this.get(key, fallback), ok: true };
          }
        },
        auditLog: { snapshot: () => ({ entries: [] }), size: () => 0, async clear() {}, async record() {} },
        diagnostics: { info() {}, warn() {}, error(message) { ctx.errors.push(message); } },
        async saveSettings() {},
        requestApply() {}
      };
      return ctx;
    };
  });
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

test("Save locally goes back to its resting label and says the save didn't work", async () => {
  const result = await page.evaluate(async (html) => {
    document.body.innerHTML = `<main>${html}</main>`;
    const ctx = window.makeCtx();
    await Aviary.bookmarksFeature.init(ctx);
    const button = document.querySelector("[data-av-local-bookmark]");
    ctx.full.add("*");
    button.click();
    await window.settle();
    const failed = {
      text: button.textContent,
      disabled: button.disabled,
      saved: Aviary.getBookmarks().length,
      toast: window.toast()
    };
    ctx.full.clear();
    button.click();
    await window.settle();
    const retried = { text: button.textContent, saved: Aviary.getBookmarks().length };
    await Aviary.bookmarksFeature.destroy(ctx);
    return { failed, retried };
  }, post(1));

  assert.equal(result.failed.text, "Save locally");
  assert.equal(result.failed.disabled, false);
  assert.equal(result.failed.saved, 0);
  assert.match(result.failed.toast, /That didn't save\. Try again\./);
  assert.deepEqual(result.retried, { text: "Saved locally", saved: 1 });
});

test("an export still gives the file when the job list can't be saved", async () => {
  const result = await page.evaluate(async (html) => {
    document.body.innerHTML = `<main data-testid="primaryColumn">${html}</main>`;
    const ctx = window.makeCtx();
    await Aviary.exportFeature.init(ctx);
    ctx.full.add(window.CHECKPOINTS);
    const run = await Aviary.runExportOfVisibleTweets(ctx);
    const running = Aviary.getCheckpointStore().list().filter((job) => job.status === "running").length;
    await Aviary.exportFeature.destroy(ctx);
    return { records: run.records, artifacts: run.artifacts.length, bytes: run.artifacts[0]?.data.length ?? 0, running };
  }, post(1) + post(2));

  assert.equal(result.records, 2);
  assert.equal(result.artifacts, 1);
  assert.ok(result.bytes > 0);
  assert.equal(result.running, 0, "no job may look busy after the export is over");
});

test("an export or a snapshot still gives the file when the job list can't be read", async () => {
  const result = await page.evaluate(async (html) => {
    document.body.innerHTML = `<main data-testid="primaryColumn">${html}</main>`;
    const ctx = window.makeCtx();
    ctx.outage = true;
    const run = await Aviary.runExportOfVisibleTweets(ctx);
    const snapshot = await Aviary.exportStandaloneHtmlSnapshot(ctx);
    const threads = await Aviary.rebuildCapturedThreads(ctx).then(() => "built", (error) => error.name);
    ctx.outage = false;
    const later = await Aviary.runExportOfVisibleTweets(ctx);
    const jobs = Aviary.getCheckpointStore().list().map((job) => job.status);
    await Aviary.exportFeature.destroy(ctx);
    return { records: run.records, artifacts: run.artifacts.length, snapshot: snapshot.records, threads, later: later.records, jobs };
  }, post(1) + post(2));

  assert.deepEqual(result, {
    records: 2,
    artifacts: 1,
    snapshot: 2,
    threads: "StorageUnreadableError",
    later: 2,
    jobs: ["completed"]
  });
});

test("capture says once that posts aren't being saved, then saves them when it can", async () => {
  const result = await page.evaluate(async ([first, second, third]) => {
    document.getElementById("av-feature-toast")?.remove();
    document.body.innerHTML = `<main data-testid="primaryColumn">${first}</main>`;
    const column = document.querySelector("main");
    const ctx = window.makeCtx();
    ctx.settings.export.enabled = true;
    await Aviary.exportFeature.init(ctx);
    await Aviary.exportFeature.apply(ctx, document);
    ctx.full.add(window.CHECKPOINTS);
    column.insertAdjacentHTML("beforeend", second);
    await Aviary.exportFeature.apply(ctx, column);
    const toast = window.toast();
    document.getElementById("av-feature-toast")?.remove();
    column.insertAdjacentHTML("beforeend", third);
    await Aviary.exportFeature.apply(ctx, column);
    const again = window.toast();
    ctx.full.clear();
    await Aviary.exportFeature.apply(ctx, column);
    const stored = Object.values(ctx.values.get(window.CHECKPOINTS).records).flat().map((entry) => entry.text);
    await Aviary.exportFeature.destroy(ctx);
    return { toast, again, stored };
  }, [post(1), post(2), post(3)]);

  assert.match(result.toast, /couldn't save the posts it just captured/);
  assert.equal(result.again, "", "one message for one outage");
  assert.deepEqual(result.stored, ["post 1", "post 2", "post 3"]);
});

test("a response that couldn't be stored isn't counted as captured", async () => {
  const result = await page.evaluate(async () => {
    const ctx = window.makeCtx();
    ctx.settings.export.preserveRawPayloads = true;
    let emit;
    ctx.pageBridge = {
      status: () => "connected",
      reason: () => "",
      on(kind, handler) { if (kind === "graphql") emit = handler; },
      off() {}
    };
    const body = JSON.stringify({ data: {} });
    const payload = {
      url: "https://x.com/i/api/graphql/abc/HomeTimeline",
      operation: "HomeTimeline",
      status: 200,
      bytes: body.length,
      at: new Date().toISOString(),
      body
    };
    await Aviary.exportFeature.init(ctx);
    await Aviary.networkCaptureFeature.init(ctx);
    ctx.full.add(window.CHECKPOINTS);
    emit(payload);
    await window.settle();
    const failed = { count: Aviary.getRecentCapturedPayloads().length, status: Aviary.networkCaptureFeature.getStatus().message };
    ctx.full.clear();
    emit(payload);
    await window.settle();
    const worked = Aviary.getRecentCapturedPayloads().length;
    await Aviary.networkCaptureFeature.destroy(ctx);
    await Aviary.exportFeature.destroy(ctx);
    return { failed, worked };
  });
  assert.equal(result.failed.count, 0);
  assert.match(result.failed.status, /1 rejected/);
  assert.equal(result.worked, 1);
});

test("an archive import reports what was stored, and trying again after a failure works", async () => {
  const tweet = (n) => ({
    tweet: {
      id_str: `190000000000000000${n}`,
      full_text: `archived ${n}`,
      created_at: "Tue Aug 18 10:00:00 +0000 2026",
      entities: {}
    }
  });
  const encode = (text) => new TextEncoder().encode(text);
  const zip = await buildZip([
    { filename: "data/account.js", data: encode('window.YTD.account.part0 = [{"account":{"username":"alice","accountId":"1","accountDisplayName":"Alice"}}]') },
    { filename: "data/tweets.js", data: encode(`window.YTD.tweets.part0 = ${JSON.stringify([1, 2, 3].map(tweet))}`) }
  ]);
  await page.evaluate(async () => {
    document.body.innerHTML = "";
    const ctx = window.makeCtx();
    window.importCtx = ctx;
    await Aviary.exportFeature.init(ctx);
    await Aviary.controlCenterFeature.init(ctx);
    ctx.full.add(window.CHECKPOINTS);
    const shadow = document.getElementById("av-control-center").shadowRoot;
    shadow.querySelector(".av-launcher").click();
    shadow.querySelector('.av-nav-item[data-av-section="snapshots"]').click();
  });
  const status = () => page.evaluate(() => {
    const jobs = window.importCtx.values.get("aviary.archive.imports.v1").jobs;
    const job = Object.values(jobs).at(-1);
    const records = window.importCtx.values.get(window.CHECKPOINTS)?.records?.[job.jobId] ?? [];
    return {
      status: job.status,
      reported: job.recordCount,
      stored: records.length,
      text: document.getElementById("av-control-center").shadowRoot.querySelector(".av-status")?.textContent ?? ""
    };
  });

  await page.locator("#av-import-archive").setInputFiles({
    name: "twitter.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(zip)
  });
  await page.waitForFunction(() => window.importCtx.errors.length > 0 || /failed/.test(
    document.getElementById("av-control-center").shadowRoot.querySelector(".av-status")?.textContent ?? ""
  ));
  const failed = await status();
  assert.equal(failed.status, "failed");
  assert.equal(failed.stored, 0);
  assert.equal(failed.reported, 0, "nothing was stored, so nothing may be counted");
  assert.match(failed.text, /Archive import failed/);

  await page.evaluate(() => window.importCtx.full.clear());
  await page.locator('#av-control-center [data-av-action="retry"], #av-control-center button:text-is("Retry")').first().click();
  await page.waitForFunction(() => Object.values(window.importCtx.values.get("aviary.archive.imports.v1").jobs).at(-1).status === "completed");
  const retried = await status();
  assert.equal(retried.stored, 3);
  assert.equal(retried.reported, 3);

  // A file that isn't an archive says so, and leaves no failed import behind.
  const jobs = () => page.evaluate(() => Object.keys(window.importCtx.values.get("aviary.archive.imports.v1").jobs).length);
  const before = await jobs();
  await page.locator("#av-import-archive").setInputFiles({
    name: "holiday.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(await buildZip([{ filename: "beach.jpg", data: encode("not a photo") }]))
  });
  await page.waitForFunction(() => /isn't an X archive/.test(
    document.getElementById("av-control-center").shadowRoot.querySelector(".av-status")?.textContent ?? ""
  ));
  assert.equal(await jobs(), before);

  // Another tab's Cancel counts too, as long as nothing has been stored yet.
  await page.evaluate(() => {
    const { storage, values } = window.importCtx;
    const { set } = storage;
    storage.set = async (key, value) => {
      await set.call(storage, key, value);
      const job = key === "aviary.archive.imports.v1" && Object.values(values.get(key).jobs).at(-1);
      if (job?.status !== "running") return;
      storage.set = set;
      job.status = "cancelled";
    };
  });
  await page.locator("#av-import-archive").setInputFiles({ name: "again.zip", mimeType: "application/zip", buffer: Buffer.from(zip) });
  await page.waitForFunction(() => /Import cancelled|Imported/.test(
    document.getElementById("av-control-center").shadowRoot.querySelector(".av-status")?.textContent ?? ""
  ));
  const cancelled = await status();
  assert.match(cancelled.text, /Import cancelled\. No records were saved\./);
  assert.deepEqual([cancelled.status, cancelled.stored], ["cancelled", 0]);
  await page.evaluate(async () => {
    await Aviary.controlCenterFeature.destroy(window.importCtx);
    await Aviary.exportFeature.destroy(window.importCtx);
  });
});
