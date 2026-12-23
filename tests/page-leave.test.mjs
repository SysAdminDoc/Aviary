import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";
import { importSourceEntry } from "./helpers/source-import.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

let browser;
let context;
let page;
let server;
let origin;
let temp;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-page-leave-"));
  const entry = path.join(temp, "entry.ts");
  await writeFile(
    entry,
    [
      `export { boot } from ${JSON.stringify(abs("src/main.ts"))};`,
      `export { cancelExportJob, getCheckpointStore } from ${JSON.stringify(abs("src/features/export/export-feature.ts"))};`
    ].join("\n"),
    "utf8"
  );
  const { outputFiles } = await build({
    entryPoints: [entry], bundle: true, format: "iife", globalName: "Aviary",
    platform: "browser", target: "es2022", logLevel: "silent", write: false
  });
  const fixture = (await readFile(path.join(root, "tests/smoke/current-x-home.html"), "utf8"))
    .replace("</body>", '<script src="/aviary.js"></script></body>');
  server = http.createServer((request, response) => {
    const [type, body] = {
      "/home": ["text/html; charset=utf-8", fixture],
      "/other": ["text/html; charset=utf-8", "<!doctype html><title>Somewhere else</title>"],
      "/aviary.js": ["text/javascript; charset=utf-8", outputFiles[0].text]
    }[request.url] ?? [];
    // An answer in no time at all, which no real site gives, can cut the last save short.
    setTimeout(() => {
      response.writeHead(type ? 200 : 204, type ? { "content-type": type } : {});
      response.end(body);
    }, request.url === "/other" ? 400 : 0);
  });
  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true });
});

after(async () => {
  await browser?.close();
  server?.close();
  await rm(temp, { recursive: true, force: true });
});

beforeEach(async () => {
  context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  page = await openTab();
});

async function openTab() {
  const tab = await context.newPage();
  await tab.goto(`${origin}/home`);
  await tab.evaluate(async () => {
    window.placePost = (tweetId) => {
      const cell = document.querySelector("article").closest('[data-testid="cellInnerDiv"]') ?? document.querySelector("article");
      const copy = cell.cloneNode(true);
      copy.querySelectorAll("[data-av-media-slot], [class^='av-']").forEach((node) => node.remove());
      copy.querySelectorAll('a[href*="/status/"]').forEach((link) => {
        link.href = link.getAttribute("href").replace(/status\/\d+/, `status/${tweetId}`);
      });
      cell.after(copy);
      return copy;
    };
    window.app = await Aviary.boot({ source: "userscript" });
    app.context.settings.export.enabled = true;
    await app.context.saveSettings();
    await app.context.requestApply();
  });
  return tab;
}

afterEach(() => context?.close());

const look = () => page.evaluate(() => ({
  ready: document.documentElement.dataset.avReady,
  panels: document.querySelectorAll("#av-control-center").length,
  features: app.registry.ids().filter((id) => app.registry.isActive(id)).length,
  sessions: (Aviary.getCheckpointStore()?.list() ?? []).map((job) => job.status)
}));

const jobs = (tab = page) => tab.evaluate(() => {
  const store = Aviary.getCheckpointStore();
  return store.list().map(({ jobId, status }) => ({
    jobId, status, posts: store.records(jobId).map((record) => record.tweetId)
  }));
});

/** Adds a post the way X does, and waits for Aviary to find it. */
const addPost = (id, tab = page) => tab.evaluate(async (tweetId) => {
  placePost(tweetId);
  const found = () => Aviary.getCheckpointStore()?.list()
    .some((job) => Aviary.getCheckpointStore().records(job.jobId).some((record) => record.tweetId === tweetId)) === true;
  const deadline = Date.now() + 8000;
  while (!found() && Date.now() < deadline) {
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
  }
  return found();
}, id);

test("choosing Stay when X asks \"Leave site?\" keeps Aviary running", async () => {
  const before = await look();
  assert.equal(before.ready, "true");
  assert.equal(await addPost("1900000000000000501"), true, "the test needs a post Aviary can find");

  await page.evaluate(() => {
    addEventListener("beforeunload", (event) => event.preventDefault());
  });
  // The browser only asks once the reader has touched the page.
  await page.mouse.click(640, 5);
  const asked = page.waitForEvent("dialog");
  await page.evaluate(() => {
    setTimeout(() => {
      location.href = "/other";
    });
  });
  const dialog = await asked;
  assert.equal(dialog.type(), "beforeunload");
  await dialog.dismiss();

  assert.equal(await addPost("1900000000000000502"), true, "posts must still be saved");
  const after = await look();
  assert.equal(new URL(page.url()).pathname, "/home");
  assert.deepEqual([after.ready, after.panels, after.features], [before.ready, before.panels, before.features]);
});

test("a page the browser brings back still has Aviary", async () => {
  const before = await look();
  // Headless Chromium never keeps a page, so these are the events it would send.
  const goAndReturn = (id) => page.evaluate(async (tweetId) => {
    dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    await new Promise((resolve) => {
      setTimeout(resolve, 200);
    });
    const away = {
      ready: document.documentElement.dataset.avReady,
      sessions: Aviary.getCheckpointStore().list().map((job) => job.status)
    };
    dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    return { away, tweetId };
  }, id);

  for (const id of ["1900000000000000503", "1900000000000000504"]) {
    const { away } = await goAndReturn(id);
    assert.ok(!away.sessions.includes("running"), `a kept page can be dropped without another word: ${away.sessions}`);
    assert.equal(away.ready, "true");
    assert.equal(await addPost(id), true, "posts must still be saved");
  }
  const after = await look();
  assert.deepEqual([after.ready, after.panels, after.features], [before.ready, before.panels, before.features]);
});

test("a page that stays goes on with the same capture and keeps the posts that passed by", async () => {
  assert.equal(await addPost("1900000000000000506"), true);
  const before = await jobs();
  assert.equal(before.length, 1, "the test needs one capture under way");

  for (const [passed, next] of [["1900000000000000507", "1900000000000000508"], ["1900000000000000509", "1900000000000000510"]]) {
    await page.evaluate(async (tweetId) => {
      const pause = (ms) => new Promise((resolve) => {
        setTimeout(resolve, ms);
      });
      dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
      await pause(300);
      const passing = placePost(tweetId);
      await pause(400);
      passing.remove();
      dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    }, passed);
    assert.equal(await addPost(next), true);
  }
  const after = await jobs();
  assert.deepEqual(after.map(({ jobId, status }) => [jobId, status]), [[before[0].jobId, "running"]]);
  for (const id of ["506", "507", "508", "509", "510"]) {
    assert.ok(after[0].posts.includes(`1900000000000000${id}`), `${id} is missing from ${after[0].posts}`);
  }
  assert.equal(new Set(after[0].posts).size, after[0].posts.length, "each post is stored once");
});

test("the browser's last word that a page is gone still shuts Aviary down", async () => {
  await page.evaluate(() => {
    dispatchEvent(new PageTransitionEvent("pagehide", { persisted: false }));
  });
  await page.waitForFunction(() => document.documentElement.dataset.avReady === undefined, undefined, { timeout: 8000 });
  assert.equal(await page.evaluate(() => document.querySelectorAll("#av-control-center").length), 0);
});

test("a page that really closes has saved its posts and left no lock behind", async () => {
  assert.equal(await addPost("1900000000000000505"), true);
  await page.evaluate(() => {
    location.href = "/other";
  });
  await page.waitForURL("**/other");
  await page.goto(`${origin}/home`);
  const left = await page.evaluate(async () => {
    const locks = Object.keys(localStorage).filter((key) => key.includes(".lock."));
    const started = performance.now();
    window.app = await Aviary.boot({ source: "userscript" });
    const jobs = Aviary.getCheckpointStore();
    return {
      locks,
      took: performance.now() - started,
      sessions: jobs.list().map((job) => job.status),
      posts: jobs.list().flatMap((job) => jobs.records(job.jobId).map((record) => record.tweetId))
    };
  });
  assert.deepEqual(left.locks, []);
  assert.ok(left.took < 10_000, `starting again took ${Math.round(left.took)} ms`);
  assert.ok(left.posts.includes("1900000000000000505"));
  assert.ok(left.sessions.includes("completed"), left.sessions.join());
});

test("a tab goes on saving posts when the one it shares a capture with closes or cancels it", async () => {
  for (const [end, posts] of [["closes", [511, 512, 513]], ["cancels", [514, 515, 516]]]) {
    const [first, second, third] = posts.map((number) => `1900000000000000${number}`);
    const other = await openTab();
    assert.equal(await addPost(first), true);
    const shared = (await jobs()).at(-1).jobId;
    assert.equal((await jobs(other)).at(-1).jobId, shared, "the test needs both tabs on one capture");
    assert.equal(await addPost(second, other), true);
    assert.equal((await jobs(other)).find(({ jobId }) => jobId === shared).status, "running");

    if (end === "closes") {
      await page.goto(`${origin}/other`);
    } else {
      await page.evaluate(async (jobId) => {
        app.context.settings.export.enabled = false;
        await Aviary.cancelExportJob(jobId);
      }, shared);
    }
    // This one is off the page again as soon as it's been read, so there's one chance to save it.
    await other.evaluate(async (tweetId) => {
      const store = Aviary.getCheckpointStore();
      const { append } = store;
      const passing = placePost(tweetId);
      await new Promise((resolve) => {
        store.append = (jobId, records) => {
          if (records.some((record) => record.tweetId === tweetId)) {
            passing.remove();
            store.append = append;
            resolve();
          }
          return append.call(store, jobId, records);
        };
      });
    }, third);
    await addPost("1900000000000000599", other);

    const late = await openTab();
    const kept = (await jobs(late)).flatMap((job) => job.posts);
    for (const id of [first, second, third, "1900000000000000599"]) assert.ok(kept.includes(id), `${end}: ${id} is gone`);
    await late.close();
    if (end === "closes") {
      await page.close();
      page = other;
    }
  }
});

test("the history entries Back passes over are still known after a reload, and gone with the setting", async () => {
  const KEY = "aviary.sort-order.hops";
  const set = (searchLatest) => page.evaluate(async (on) => {
    app.context.settings.layout.searchLatest = on;
    await app.context.saveSettings();
    await app.context.requestApply();
  }, searchLatest);
  const noted = () => page.evaluate((key) => sessionStorage.getItem(key), KEY);
  await set(true);
  for (const leave of ["reload", "another page", "no warning"]) {
    await page.evaluate((key) => sessionStorage.setItem(key, '[["later","earlier"]]'), KEY);
    if (leave === "reload") await page.reload();
    else if (leave === "another page") {
      await page.goto(`${origin}/other`);
      await page.goto(`${origin}/home`);
    } else {
      // A phone can drop a page without `beforeunload`.
      await page.evaluate(() => {
        dispatchEvent(new PageTransitionEvent("pagehide", { persisted: false }));
      });
      await page.waitForFunction(() => document.documentElement.dataset.avReady === undefined, undefined, { timeout: 8000 });
    }
    assert.equal(await noted(), '[["later","earlier"]]', leave);
    await page.evaluate(async () => {
      window.app = await Aviary.boot({ source: "userscript" });
    });
  }
  await set(false);
  assert.equal(await noted(), null);
});

/** Capture on its own, with a store that takes a moment, the way a real one does. */
async function openCapture() {
  const { networkCaptureFeature, exportFeature } = await importSourceEntry([
    "src/features/export/network-capture.ts",
    "src/features/export/export-feature.ts"
  ]);
  const values = new Map();
  let hear;
  const ctx = {
    pageBridge: {
      status: () => "connected",
      reason: () => "",
      on(_kind, handler) {
        hear = handler;
      },
      off() {}
    },
    route: { href: "https://x.com/home", surface: "home", path: "/home" },
    settings: { export: { preserveRawPayloads: true, enabled: false, autoDiscoverQueryIds: false, formats: ["json"] } },
    storage: {
      async get(key, fallback) {
        return values.has(key) ? structuredClone(values.get(key)) : fallback;
      },
      async set(key, value) {
        await new Promise((resolve) => {
          setTimeout(resolve, 20);
        });
        values.set(key, structuredClone(value));
      },
      async remove(key) {
        values.delete(key);
      }
    },
    diagnostics: { info() {}, warn() {}, error() {} },
    auditLog: { record: async () => {} }
  };
  await exportFeature.init(ctx);
  networkCaptureFeature.init(ctx);
  return {
    capture: networkCaptureFeature,
    ctx,
    respond(operation, part = 1) {
      const body = JSON.stringify({ data: { from: operation, part } });
      hear({
        url: `https://x.com/i/api/graphql/abc/${operation}`, operation, status: 200,
        bytes: body.length, at: new Date().toISOString(), body
      });
    },
    saved: (operation) => JSON.stringify([...values.values()]).includes(`graphql:${operation}`)
  };
}

const wait = (ms) => new Promise((resolve) => {
  setTimeout(resolve, ms);
});

test("while the page may be closing, the response being saved is finished and later ones wait", async () => {
  const { capture, ctx, respond, saved } = await openCapture();
  respond("HomeTimeline");
  await wait(5);
  assert.equal(saved("HomeTimeline"), false, "the test needs to leave in the middle of a save");

  ctx.leaving = true;
  await capture.leave(ctx);
  assert.equal(saved("HomeTimeline"), true, "leaving must wait for the save under way");
  respond("UserTweets");
  capture.apply(ctx);
  await wait(200);
  assert.equal(saved("UserTweets"), false, "a save started now could be cut off halfway");

  ctx.leaving = false;
  capture.apply(ctx);
  await wait(300);
  assert.equal(saved("UserTweets"), true, "nothing X sent in between may be lost when the page stays");
  await capture.destroy(ctx);
});

test("a page that stays keeps every response, however many came in during the wait", async () => {
  const { capture, ctx, respond, saved } = await openCapture();
  ctx.leaving = true;
  await capture.leave(ctx);
  const names = Array.from({ length: 40 }, (_, index) => `Timeline${index}x`);
  names.forEach((name) => respond(name));
  ctx.leaving = false;
  capture.apply(ctx);
  const deadline = Date.now() + 10_000;
  while (!saved(names.at(-1)) && Date.now() < deadline) await wait(50);
  assert.deepEqual(names.filter((name) => !saved(name)), []);
  await capture.destroy(ctx);
});

test("responses are still kept after another tab cancels or clears their capture", async () => {
  const { capture, ctx, respond } = await openCapture();
  const { CheckpointStore } = await importSourceEntry(["src/features/export/jobs.ts"]);
  const job = async () => {
    const other = new CheckpointStore(ctx.storage);
    await other.load();
    return { other, now: other.list().find(({ jobId }) => jobId === "capture-HomeTimeline") };
  };
  const until = async (count) => {
    for (const deadline = Date.now() + 5000; Date.now() < deadline; await wait(50)) {
      const { now } = await job();
      if (now?.recordCount === count && now.status !== "cancelled") return true;
    }
    return false;
  };
  respond("HomeTimeline");
  assert.equal(await until(1), true);
  await (await job()).other.cancel("capture-HomeTimeline");
  respond("HomeTimeline", 2);
  assert.equal(await until(2), true, "after a cancel");
  await (await job()).other.remove("capture-HomeTimeline");
  respond("HomeTimeline", 3);
  assert.equal(await until(1), true, "after a clear");
  await capture.destroy(ctx);
});

test("losing a save to another tab isn't reported as a full disk", async () => {
  const { noteCaptureSave } = await importSourceEntry(["src/features/export/export-feature.ts"]);
  const warnings = [];
  const ctx = { diagnostics: { info() {}, warn: (text) => warnings.push(text) } };
  noteCaptureSave(ctx, Object.assign(new Error("Another tab saved this first."), { code: "storage-fence-lost" }));
  assert.deepEqual(warnings, []);
});

test("a page that closes while responses wait still shuts down", async () => {
  const { capture, ctx, respond, saved } = await openCapture();
  ctx.leaving = true;
  await capture.leave(ctx);
  respond("HomeTimeline");
  const ended = await Promise.race([capture.destroy(ctx).then(() => "stopped"), wait(2000).then(() => "stuck")]);
  assert.equal(ended, "stopped");
  assert.equal(saved("HomeTimeline"), false);
});
