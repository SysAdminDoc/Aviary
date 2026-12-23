import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";
import { loadBackground } from "./helpers/background-harness.mjs";

/**
 * Saves that don't go straight through: the page closes, two tabs want the same file, the browser
 * doesn't answer, the reader presses Cancel. What's stored is kept here, so it outlives a page and
 * is shared between tabs as it is in a browser.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const from = (file) => JSON.stringify(path.resolve(root, "src", file).replace(/\\/g, "/"));
const CLIP = "https://video.twimg.com/tweet_video/GkQxyz123.mp4";
const NAME = "alice_1900000000000000001_01";
const QUEUE = "aviary.media.queue.v1";

let browser;
let temp;
let context;
let clip;
const stored = new Map();
/** Every file that was really saved: by link, or by the browser's own downloads. */
let files;
let answer;
let clipGate;

before(async () => {
  clip = await readFile(path.join(root, "tests/fixtures/gif-post.mp4"));
  temp = await mkdtemp(path.join(tmpdir(), "aviary-save-recovery-"));
  const options = { bundle: true, format: "iife", platform: "browser", target: "es2022", logLevel: "silent" };
  const worker = await build({ ...options, entryPoints: [path.join(root, "src/entrypoints/gif-worker.ts")], write: false, minify: true });
  await build({
    ...options,
    stdin: {
      contents: [
        `export { mediaButtonsFeature } from ${from("features/media/media-buttons.ts")};`,
        `export { cancelMediaBatch, resumePendingMediaJobs, runMediaBatch, suspendMediaBatch } from ${from("features/media/batch-downloader.ts")};`,
        `export { DEFAULT_SETTINGS, cloneSettings } from ${from("platform/settings.ts")};`
      ].join("\n"),
      resolveDir: root,
      loader: "ts"
    },
    outfile: path.join(temp, "aviary.js"),
    globalName: "Aviary",
    footer: { js: "globalThis.Aviary = Aviary;" },
    define: { __AVIARY_GIF_WORKER_SOURCE__: JSON.stringify(worker.outputFiles[0].text) }
  });
  browser = await chromium.launch({ headless: true });
  context = await browser.newContext({ viewport: { width: 1000, height: 800 }, acceptDownloads: true });
  await context.exposeFunction("nodeGet", (key) => stored.get(key) ?? null);
  await context.exposeFunction("nodeSet", (key, value) => void stored.set(key, value));
  await context.exposeFunction("nodeRemove", (key) => void stored.delete(key));
  await context.exposeFunction("nodeBackground", (message) => answer(message));
  await context.route("https://x.com/**", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>X</title><body></body>" }));
  await context.route("https://video.twimg.com/**", async (route) => {
    if (route.request().resourceType() === "fetch") await clipGate;
    await route.fulfill({ contentType: "video/mp4", headers: { "access-control-allow-origin": "https://x.com" }, body: clip }).catch(() => {});
  });
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

beforeEach(async () => {
  for (const page of context.pages()) await page.close();
  stored.clear();
  files = [];
  answer = null;
  clipGate = undefined;
});

const queue = () => JSON.parse(stored.get(QUEUE) ?? '{"jobs":[]}').jobs;
const states = () => queue().map(({ status }) => status);
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function until(check, what) {
  for (const end = Date.now() + 8000; Date.now() < end; await sleep(20)) if (await check()) return;
  throw new Error(`This never happened: ${what}`);
}

/** Jobs an earlier page left behind. */
function leave(status, count) {
  stored.set(QUEUE, JSON.stringify({ sequence: count, jobs: Array.from({ length: count }, (_, index) => ({
    id: `job-${index + 1}-x`, url: `https://video.twimg.com/tweet_video/Clip${index}abc.mp4`, filename: `alice_${index}.mp4`,
    kind: "video", mediaId: `Clip${index}abc`, status, resumeOnBoot: true
  })) }));
}

async function open({ gifs = true, history = true, extension = false } = {}) {
  const page = await context.newPage();
  page.on("download", (download) => files.push(`link:${download.suggestedFilename()}`));
  await page.addInitScript({ path: path.join(temp, "aviary.js") });
  await page.goto("https://x.com/home");
  await page.evaluate(async ({ gifs, history, extension }) => {
    const settings = Aviary.cloneSettings(Aviary.DEFAULT_SETTINGS);
    Object.assign(settings.media, { convertGifs: gifs, downloadHistory: history });
    window.audit = [];
    window.ctx = {
      settings,
      route: { surface: "home", path: "/home" },
      storage: {
        get: async (key, fallback) => { const raw = await nodeGet(key); return raw === null ? fallback : JSON.parse(raw); },
        set: (key, value) => nodeSet(key, JSON.stringify(value)),
        remove: (key) => nodeRemove(key)
      },
      auditLog: { async record(kind, { filename }) { audit.push([kind, filename]); } },
      limiter: { waited: 0, async waitForToken() { this.waited += 1; await window.limit; } },
      requestApply() {},
      diagnostics: { info() {}, warn() {}, error() {} }
    };
    if (extension) {globalThis.chrome = { ...globalThis.chrome, runtime: { sendMessage: async (message) => {
      const reply = await nodeBackground(message);
      if (reply?.rejects) throw new Error(reply.rejects);
      return reply ?? undefined;
    } } };}
    window.press = () => document.querySelector('[data-av-media-button="video"]').click();
    window.shown = () => document.querySelector('[data-av-media-button="video"]').textContent;
    const counts = ({ total, downloaded, started, duplicate, failed }) => ({ total, downloaded, started, duplicate, failed });
    window.resume = () => Aviary.resumePendingMediaJobs(ctx).then(counts);
    window.batch = (gifs) => { ctx.settings.media.convertGifs = gifs; return Aviary.runMediaBatch(ctx).then(counts); };
    document.body.innerHTML = `<article data-testid="tweet">
      <div data-testid="User-Name"><a href="/alice">@alice</a><a href="/alice/status/1900000000000000001"><time datetime="2026-12-01T10:00:00.000Z"></time></a></div>
      <div data-testid="tweetText">a loop</div>
      <div data-testid="videoPlayer" style="width:400px;height:260px"><div data-testid="videoComponent"><video src="https://video.twimg.com/tweet_video/GkQxyz123.mp4" style="width:400px;height:260px"></video></div></div>
      <div role="group"><button data-testid="reply">Reply</button></div></article>`;
    await Aviary.mediaButtonsFeature.init(ctx);
    await Aviary.mediaButtonsFeature.apply(ctx, document);
  }, { gifs, history, extension });
  return page;
}

test("a GIF the browser finished after the page closed is remembered as the GIF", async () => {
  const downloadStates = {};
  const background = await loadBackground({ downloadStates });
  answer = (message) => background.send(message, { tab: { id: 7 } });
  const page = await open({ extension: true });
  await page.evaluate(() => press());
  await until(() => queue()[0]?.downloadId === 1, "the GIF is handed over");
  assert.equal(background.downloads[0].filename, `${NAME}.gif`);
  await page.close();
  background.onDownloadChanged({ id: 1, state: { current: "complete" } });
  await background.settled();

  const next = await open({ extension: true });
  assert.deepEqual(await next.evaluate(() => resume()), { total: 1, downloaded: 1, started: 0, duplicate: 0, failed: 0 });
  assert.deepEqual(await next.evaluate(() => batch(false)), { total: 1, downloaded: 0, started: 1, duplicate: 0, failed: 0 }, "the MP4 was never saved");
  assert.deepEqual(await next.evaluate(() => batch(true)), { total: 1, downloaded: 0, started: 0, duplicate: 1, failed: 0 }, "the GIF was");
  assert.deepEqual(background.downloads.map(({ filename }) => filename), [`${NAME}.gif`, `${NAME}.mp4`]);
});

test("a save that broke off with its page isn't called saved", async () => {
  for (const [name, reply, handedOver] of [
    ["the browser never answered", () => new Promise(() => {}), () => states()[0] === "running"],
    ["the transfer broke off", () => ({ ok: true, id: 41, pending: true }), () => queue()[0]?.downloadId === 41]
  ]) {
    for (const gifs of [true, false]) {
      for (const again of ["resume", "press"]) {
        const what = `${name}, ${gifs ? "GIF" : "MP4"}, ${again}`;
        stored.clear();
        const handed = [];
        answer = ({ type, id, filename }) => {
          if (type !== "AVIARY_DOWNLOAD") return { ok: true, id, state: "interrupted" };
          handed.push(filename);
          return handed.length === 1 ? reply() : { ok: true, id: 42, pending: true };
        };
        const page = await open({ extension: true, gifs });
        await page.evaluate(() => press());
        await until(() => handed.length === 1 && handedOver(), what);
        await page.close();

        const next = await open({ extension: true, gifs });
        await next.evaluate((again) => void window[again](), again);
        await until(() => handed.length === 2 || /saved/i.test(states().at(-1)) || states().at(-1) === "duplicate", `${what}: an end`);
        const file = `${NAME}.${gifs ? "gif" : "mp4"}`;
        assert.deepEqual(handed, [file, file], what);
        await next.close();
      }
    }
  }
});

test("Resume leaves a file alone that's still being saved, in this tab or another", async () => {
  for (const [history, tabs] of [[false, 1], [false, 2], [true, 2]]) {
    const what = `${tabs} tab(s), history ${history}`;
    stored.clear();
    files = [];
    let letGo;
    clipGate = new Promise((resolve) => { letGo = resolve; });
    const page = await open({ history });
    const other = tabs === 2 ? await open({ history }) : page;
    const asked = page.waitForRequest((request) => request.url() === CLIP && request.resourceType() === "fetch");
    await page.evaluate(() => press());
    await asked;
    await until(() => states()[0] === "queued", what);
    await other.evaluate(() => { window.resumed = resume(); });
    await sleep(300);
    letGo();
    assert.equal((await other.evaluate(() => resumed)).total, 0, what);
    await until(() => states()[0] === "completed" && files.length > 0, what);
    await sleep(300);
    assert.deepEqual(files, [`link:${NAME}.gif`], what);
    await page.close();
    if (other !== page) await other.close();
  }
});

test("a download that may have started isn't saved again by link", async () => {
  const saves = async (rejects) => {
    files = [];
    stored.clear();
    let asked = 0;
    answer = ({ type }) => {
      if (type === "AVIARY_DOWNLOAD") asked += 1;
      return { rejects };
    };
    const page = await open({ extension: true });
    await page.evaluate(() => press());
    await until(() => ["completed", "failed"].includes(states()[0]), rejects);
    await sleep(300);
    await page.close();
    return [asked, states()[0], files];
  };
  for (const sent of [
    "The message port closed before a response was received.",
    "A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received",
    "An unexpected error occurred"
  ]) assert.deepEqual(await saves(sent), [1, "failed", []], sent);
  for (const unsent of ["Could not establish connection. Receiving end does not exist.", "Extension context invalidated."]) {
    assert.deepEqual(await saves(unsent), [1, "completed", [`link:${NAME}.gif`]], unsent);
  }
});

test("Cancel drops what's waiting, even when Aviary is turned off right after", async () => {
  for (const left of ["queued", "running"]) {
    for (const off of [false, true]) {
      const what = `${left}, ${off ? "turned off" : "left on"}`;
      leave(left, 3);
      const page = await open();
      await page.evaluate(() => {
        window.limit = new Promise((resolve) => { window.letGo = resolve; });
        window.resumed = resume();
      });
      await page.waitForFunction(() => ctx.limiter.waited === 1);
      // The page may close before the batch has wound down, so they're dropped at once.
      await page.evaluate((off) => {
        Aviary.cancelMediaBatch();
        if (off) Aviary.suspendMediaBatch();
      }, off);
      await until(() => states().every((status) => status === "cancelled"), what);
      await page.evaluate(() => { letGo(); return resumed; });
      assert.deepEqual(states(), ["cancelled", "cancelled", "cancelled"], what);
      await page.close();
    }
  }
});

test("Cancel leaves a file that's already on its way", async () => {
  leave("queued", 2);
  answer = ({ type, id }) => (type === "AVIARY_DOWNLOAD" ? { ok: true, id: 41, pending: true } : { ok: true, id, state: "in_progress" });
  const page = await open({ extension: true });
  await page.evaluate(() => {
    const wait = ctx.limiter.waitForToken;
    ctx.limiter.waitForToken = async function () {
      await wait.call(this);
      if (this.waited === 2) await new Promise((resolve) => { window.letGo = resolve; });
    };
    window.resumed = resume();
  });
  await page.waitForFunction(() => ctx.limiter.waited === 2);
  await page.evaluate(() => { Aviary.cancelMediaBatch(); letGo(); return resumed; });
  assert.deepEqual(queue().map(({ status, downloadId }) => [status, downloadId]), [["running", 41], ["cancelled", undefined]]);
});

test("the queue and the log name a saved GIF as the file it is", async () => {
  const page = await open();
  await page.evaluate(() => press());
  await until(() => states()[0] === "completed" && files.length === 1, "the GIF is saved");
  assert.deepEqual(files, [`link:${NAME}.gif`]);
  await until(() => queue()[0].filename === `${NAME}.gif`, "the queue has its name");
  assert.deepEqual(await page.evaluate(() => audit), [["media.download", `${NAME}.gif`]]);
});
