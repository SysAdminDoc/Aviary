import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

/**
 * What a media batch does to the rate limiter and to a refused download permission.
 *
 * Both were asserted as regexes: `/await ctx\.limiter\.waitForToken\(\)/` in the batch, and
 * `/if \(needsDownloadPermission\) return;/`. Neither can tell whether the token is drawn once
 * per item or once per batch, and the second matches a `return` inside a branch that is never
 * reached. The batch is run here against a fixture with a limiter that counts.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

const FIXTURE = `
<main data-testid="primaryColumn">
  ${Array.from({ length: 10 }, (_, i) => `
  <div data-testid="cellInnerDiv">
    <article data-testid="tweet">
      <a href="/alice/status/190000000000000${i}"><time datetime="2026-08-18T10:0${i}:00.000Z">now</time></a>
      <div data-testid="User-Name"><a href="/alice">@alice</a></div>
      <div data-testid="tweetPhoto">
        <img src="https://pbs.twimg.com/media/photo${i}&format=jpg&name=small" alt="">
      </div>
    </article>
  </div>`).join("")}
</main>`;

let browser;
let page;
let temp;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-batch-"));
  const entry = path.join(temp, "entry.ts");
  await writeFile(
    entry,
    [
      `export { resumePendingMediaJobs, runMediaBatch, runCapturedMediaBatch, previewCapturedMediaBatch, countCapturedMedia } from ${JSON.stringify(abs("src/features/media/batch-downloader.ts"))};`,
      `export { mediaButtonsFeature, getMediaQueue, ingestMediaMetadata } from ${JSON.stringify(abs("src/features/media/media-buttons.ts"))};`,
      `export { sharedDownloadWatcher } from ${JSON.stringify(abs("src/features/media/download-watch.ts"))};`,
      `export { DownloadPermissionError, createDownloader } from ${JSON.stringify(abs("src/features/media/downloader.ts"))};`,
      `export { controlCenterFeature } from ${JSON.stringify(abs("src/features/core/control-center.ts"))};`,
      `export { TokenBucket } from ${JSON.stringify(abs("src/platform/rate-limit.ts"))};`,
      // The page bundle carries its own copy of the outbound policy, and nothing is permitted
      // until one is installed. The cases below drive a configured integration, so they say so.
      `export { setLocalOnlyPolicy } from ${JSON.stringify(abs("src/features/integrations/network-policy.ts"))};`,
      `export { DEFAULT_SETTINGS, cloneSettings } from ${JSON.stringify(abs("src/platform/settings.ts"))};`
    ].join("\n"),
    "utf8"
  );
  const bundle = path.join(temp, "bundle.js");
  await build({
    entryPoints: [entry],
    outfile: bundle,
    bundle: true,
    format: "iife",
    globalName: "AviaryBatch",
    platform: "browser",
    target: "es2022",
    logLevel: "silent"
  });

  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.setContent(`<!doctype html><meta charset=utf-8><body>${FIXTURE}</body>`);
  await page.addScriptTag({ path: bundle });
  // Not in local-only mode, said once and explicitly. The module refuses everything until a policy
  // is installed, which is what stops a boot-order bug from letting a request out.
  await page.evaluate(() => AviaryBatch.setLocalOnlyPolicy(() => false));
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

/** Runs a batch with a counting limiter and a download stub the test controls. */
function runBatch({ failWith } = {}) {
  return page.evaluate(async (mode) => {
    const settings = AviaryBatch.cloneSettings(AviaryBatch.DEFAULT_SETTINGS);
    settings.media.downloadHistory = false;

    let draws = 0;
    const limiter = {
      async waitForToken() {
        draws++;
      }
    };

    const attempts = [];
    globalThis.chrome = {
      runtime: {
        async sendMessage(message) {
          attempts.push(message.url);
          if (mode === "permission") {
            return { ok: false, code: "downloads-permission-missing", error: "downloads permission not granted" };
          }
          return { ok: true };
        }
      }
    };

    const result = await AviaryBatch.runMediaBatch({
      settings,
      route: { surface: "home", path: "/home" },
      limiter,
      auditLog: { async record() {} },
      diagnostics: { info() {}, warn() {}, error() {} }
    });

    return { draws, attempts: new Set(attempts).size, result };
  }, failWith);
}

test("a batch draws one token per item it enqueues, not one per batch", async () => {
  const { draws, attempts, result } = await runBatch();

  assert.ok(result.total >= 10, `the fixture must offer work, saw ${result.total}`);
  assert.equal(result.enqueued, result.total, "every task should have been enqueued");
  assert.equal(
    draws,
    result.enqueued,
    "pacing is per download — one token for the whole batch paces nothing"
  );
  assert.equal(attempts, result.enqueued, "each drawn token must be followed by a download");
});

test("a refused download permission stops the batch instead of failing every item the same way", async () => {
  const { attempts, result } = await runBatch({ failWith: "permission" });

  assert.equal(result.needsDownloadPermission, true, "the batch must say why it stopped");
  assert.ok(
    attempts < result.total,
    `the batch must stop early, but tried all ${attempts} of ${result.total}`
  );
  assert.ok(result.failed >= 1, "the item that hit the refusal is still a failure");
});

test("conservative and standard differ in sustained rate, not only opening burst", async () => {
  const timings = await page.evaluate(async () => {
    const drain = async (bucket, n) => {
      const started = performance.now();
      for (let i = 0; i < n; i++) await bucket.waitForToken();
      return performance.now() - started;
    };
    // Both buckets start full, so their burst is free. The wait shows on the token after it —
    // if the two modes only differed in capacity, these numbers would match.
    const conservative = await drain(new AviaryBatch.TokenBucket(4, 1), 5);
    const standard = await drain(new AviaryBatch.TokenBucket(8, 4), 9);
    return { conservative, standard };
  });

  assert.ok(timings.conservative > 500, `conservative refills at 1/s, waited ${timings.conservative}ms`);
  assert.ok(
    timings.conservative > timings.standard,
    `conservative must pace harder (${timings.conservative}ms vs ${timings.standard}ms)`
  );
});

test("changing the mode reconfigures a bucket that is already running", async () => {
  const waited = await page.evaluate(async () => {
    const bucket = new AviaryBatch.TokenBucket(8, 4);
    for (let i = 0; i < 8; i++) await bucket.waitForToken();
    // The live change the settings panel makes: same bucket, new pacing, tokens already earned
    // are not thrown away.
    bucket.configure(4, 1);
    const started = performance.now();
    await bucket.waitForToken();
    return performance.now() - started;
  });

  assert.ok(waited > 400, `a reconfigured bucket must pace at the new rate, waited ${waited}ms`);
});

test("a refused aria2 handoff is reported before falling back to the browser", async () => {
  const result = await page.evaluate(async () => {
    const warnings = [];
    const sent = [];
    globalThis.chrome = {
      runtime: {
        async sendMessage(message) {
          sent.push(message.url);
          return { ok: true };
        }
      }
    };
    // Aria2 answers, and answers no. Falling back is right; falling back silently is not — the
    // user configured a downloader and has no way to notice it stopped being used.
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ error: { code: 1, message: "Unauthorized" } }), { status: 200 });

    const downloader = AviaryBatch.createDownloader({
      integrations: {
        aria2: { enabled: true, endpoint: "http://127.0.0.1:6800/jsonrpc", secret: "", dir: "" }
      },
      onWarn: (message, details) => warnings.push({ message, details })
    });

    const outcome = await downloader({ url: "https://video.twimg.com/a.mp4", filename: "a.mp4" });
    return { outcome, warnings, sent };
  });

  assert.equal(result.outcome.ok, true, "the download must still happen");
  assert.equal(result.outcome.via, "extension", "and must fall back to the browser");
  assert.equal(result.sent.length, 1, "the fallback must actually reach the download path");
  assert.equal(result.warnings.length, 1, "the refusal must be reported exactly once");
  assert.match(result.warnings[0].message, /Aria2 refused the handoff/);
});

test("the original-image preference reaches the URL the batch actually asks for", async () => {
  const urls = async (preferOriginalImages) =>
    page.evaluate(async (prefer) => {
      const settings = AviaryBatch.cloneSettings(AviaryBatch.DEFAULT_SETTINGS);
      settings.media.downloadHistory = false;
      settings.media.preferOriginalImages = prefer;

      const requested = [];
      globalThis.chrome = {
        runtime: {
          async sendMessage(message) {
            requested.push(message.url);
            return { ok: true };
          }
        }
      };

      await AviaryBatch.runMediaBatch({
        settings,
        route: { surface: "home", path: "/home" },
        limiter: { async waitForToken() {} },
        auditLog: { async record() {} },
        diagnostics: { info() {}, warn() {}, error() {} }
      });
      return requested;
    }, preferOriginalImages);

  const original = await urls(true);
  const asRendered = await urls(false);

  assert.ok(original.length > 0 && asRendered.length > 0, "the fixture must offer media both ways");
  // The setting is only meaningful if it changes what is fetched; the fixture's `name=small`
  // thumbnails are exactly what "prefer original" is supposed to replace.
  assert.ok(
    original.every((url) => /name=orig/.test(url)),
    `preferOriginalImages did not reach extraction: ${original[0]}`
  );
  assert.ok(
    asRendered.every((url) => !/name=orig/.test(url)),
    `turning it off still requested originals: ${asRendered[0]}`
  );
});

for (const [id, downloadHistory] of [["late-quality", false], ["late-remembered", true]]) {
  test(`a late high-quality observation updates an unstarted queued batch target, history ${downloadHistory ? "on" : "off"}`, async () => {
    const observed = await page.evaluate(async ({ id, downloadHistory }) => {
      const originalBody = document.body.innerHTML;
      const poster = `https://pbs.twimg.com/media/${id}?format=jpg&name=small`;
      const lowUrl = `https://video.twimg.com/ext_tw_video/${id}/pu/vid/640x360/low.mp4`;
      const highUrl = `https://video.twimg.com/ext_tw_video/${id}/pu/vid/1920x1080/high.mp4`;
      const payload = (variants) => JSON.stringify({
        data: {
          tweetResult: {
            rest_id: id,
            legacy: {
              extended_entities: {
                media: [{
                  type: "video",
                  media_key: `7_${id}`,
                  preview_image_url_https: poster,
                  video_info: { variants }
                }]
              }
            }
          }
        }
      });
      document.body.innerHTML = `
        <main data-testid="primaryColumn">
          <article data-testid="tweet">
            <a href="/alice/status/${id}"><time datetime="2026-09-06T10:00:00.000Z">now</time></a>
            <div data-testid="User-Name"><a href="/alice">@alice</a></div>
            <div data-testid="videoPlayer"><video poster="${poster}" src="blob:https://x.com/${id}"></video></div>
          </article>
        </main>`;
      const settings = AviaryBatch.cloneSettings(AviaryBatch.DEFAULT_SETTINGS);
      settings.media.buttons = true;
      settings.media.downloadHistory = downloadHistory;
      const stored = new Map();
      const storage = {
        async get(key, fallback) {
          return stored.has(key) ? structuredClone(stored.get(key)) : structuredClone(fallback);
        },
        async set(key, value) {
          stored.set(key, structuredClone(value));
        },
        async remove(key) {
          stored.delete(key);
        }
      };
      const attempts = [];
      globalThis.chrome = {
        runtime: {
          id: "aviary-test",
          onMessage: { addListener() {}, removeListener() {} },
          async sendMessage(message) {
            if (message.url) attempts.push(message.url);
            return { ok: true };
          }
        }
      };
      AviaryBatch.ingestMediaMetadata(payload([{
        content_type: "video/mp4",
        url: lowUrl,
        width: 640,
        height: 360,
        bitrate: 500000
      }]));
      const ctx = {
        settings,
        route: { surface: "home", path: "/home" },
        storage,
        limiter: {
          release: null,
          async waitForToken() {
            await new Promise((resolve) => { this.release = resolve; });
          }
        },
        auditLog: { async record() {} },
        diagnostics: { info() {}, warn() {}, error() {} }
      };
      try {
        await AviaryBatch.mediaButtonsFeature.init(ctx);
        const batch = AviaryBatch.runMediaBatch(ctx, { filterKind: "video" });
        while (!ctx.limiter.release) await new Promise((resolve) => setTimeout(resolve, 0));
        AviaryBatch.ingestMediaMetadata(payload([
          {
            content_type: "video/mp4",
            url: lowUrl,
            width: 640,
            height: 360,
            bitrate: 500000
          },
          {
            content_type: "video/mp4",
            url: highUrl,
            width: 1920,
            height: 1080,
            bitrate: 8000000
          }
        ]));
        ctx.limiter.release();
        const result = await batch;
        return { attempts, result, queued: stored.get("aviary.media.queue.v1"), history: stored.get("aviary.media.history.v1") };
      } finally {
        await AviaryBatch.mediaButtonsFeature.destroy(ctx);
        document.body.innerHTML = originalBody;
      }
    }, { id, downloadHistory });

    assert.equal(observed.result.downloaded, 1);
    assert.deepEqual(observed.attempts, [`https://video.twimg.com/ext_tw_video/${id}/pu/vid/1920x1080/high.mp4`]);
    assert.equal(observed.queued.jobs[0].url, observed.attempts[0]);
    if (downloadHistory) {
      assert.deepEqual([observed.history.entries.length, observed.history.reservations], [1, []], "the claim on the low-quality file is given back");
    }
  });
}

test("a captured-library batch checkpoints every task before media handoff and originates no GraphQL", async () => {
  const observed = await page.evaluate(async () => {
    const settings = AviaryBatch.cloneSettings(AviaryBatch.DEFAULT_SETTINGS);
    settings.media.downloadHistory = false;
    const stored = new Map();
    const storage = {
      async get(key, fallback) {
        return stored.has(key) ? structuredClone(stored.get(key)) : structuredClone(fallback);
      },
      async set(key, value) {
        stored.set(key, structuredClone(value));
      },
      async remove(key) {
        stored.delete(key);
      }
    };
    const handed = [];
    const checkpointSizes = [];
    globalThis.chrome = {
      runtime: {
        async sendMessage(message) {
          handed.push(message.url);
          checkpointSizes.push(stored.get("aviary.media.queue.v1")?.jobs?.length ?? 0);
          return { ok: true };
        }
      }
    };
    const fetched = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      fetched.push(String(url));
      throw new Error("captured-library batch must not originate a request");
    };
    const ctx = {
      settings,
      route: { surface: "home", path: "/home" },
      storage,
      limiter: { async waitForToken() {} },
      auditLog: { async record() {} },
      diagnostics: { info() {}, warn() {}, error() {} }
    };
    const records = [{
      tweetId: "199",
      handle: "alice",
      displayName: "Alice",
      text: "captured once",
      capturedAt: "2026-08-21T12:00:00.000Z",
      surface: "home",
      permalink: "https://x.com/alice/status/199",
      media: [
        { kind: "photo", url: "https://pbs.twimg.com/media/CapturedOne?format=jpg&name=small", type: "image/jpeg" },
        { kind: "video", url: "https://video.twimg.com/ext_tw_video/199/pu/vid/1280x720/video199.mp4", type: "video/mp4", bitrate: 2176000 }
      ]
    }];

    try {
      await AviaryBatch.mediaButtonsFeature.init(ctx);
      const result = await AviaryBatch.runCapturedMediaBatch(ctx, records);
      await AviaryBatch.mediaButtonsFeature.destroy(ctx);
      return { result, handed, checkpointSizes, fetched };
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  assert.equal(observed.result.total, 2);
  assert.equal(observed.handed.length, 2);
  assert.deepEqual(observed.checkpointSizes, [2, 2], "the first handoff happened before the full checkpoint");
  assert.equal(observed.fetched.some((url) => /graphql/i.test(url)), false);
  assert.match(observed.handed[0], /name=orig/);
  assert.match(observed.handed[1], /video199\.mp4/);
});

test("a failed queue checkpoint aborts before the first media handoff", async () => {
  const observed = await page.evaluate(async () => {
    const settings = AviaryBatch.cloneSettings(AviaryBatch.DEFAULT_SETTINGS);
    settings.media.downloadHistory = false;
    let handed = 0;
    globalThis.chrome = {
      runtime: {
        async sendMessage() {
          handed += 1;
          return { ok: true };
        }
      }
    };
    const storage = {
      async get(_key, fallback) {
        return structuredClone(fallback);
      },
      async set(key) {
        if (key === "aviary.media.queue.v1") throw new Error("quota exceeded");
      },
      async remove() {}
    };
    const ctx = {
      settings,
      route: { surface: "home", path: "/home" },
      storage,
      limiter: { async waitForToken() {} },
      auditLog: { async record() {} },
      diagnostics: { info() {}, warn() {}, error() {} }
    };
    const records = [{
      tweetId: "checkpoint-failure",
      handle: "alice",
      text: "captured",
      capturedAt: "2026-08-21T12:00:00.000Z",
      media: [{ kind: "photo", url: "https://pbs.twimg.com/media/Checkpoint?format=jpg&name=small" }]
    }];
    let error = "";
    try {
      await AviaryBatch.mediaButtonsFeature.init(ctx);
      await AviaryBatch.runCapturedMediaBatch(ctx, records);
    } catch (caught) {
      error = String(caught?.message ?? caught);
    } finally {
      await AviaryBatch.mediaButtonsFeature.destroy(ctx);
    }
    return { error, handed };
  });

  assert.match(observed.error, /quota exceeded/);
  assert.equal(observed.handed, 0, "the downloader ran without a durable checkpoint");
});

test("a pending batch handoff stays durable and becomes saved only on terminal completion", async () => {
  const observed = await page.evaluate(async () => {
    const settings = AviaryBatch.cloneSettings(AviaryBatch.DEFAULT_SETTINGS);
    settings.media.downloadHistory = false;
    settings.media.sidecarFormat = "text";
    const stored = new Map();
    const storage = {
      async get(key, fallback) {
        return stored.has(key) ? structuredClone(stored.get(key)) : structuredClone(fallback);
      },
      async set(key, value) {
        stored.set(key, structuredClone(value));
      },
      async remove(key) {
        stored.delete(key);
      }
    };
    const listeners = new Set();
    globalThis.chrome = {
      runtime: {
        id: "fixture",
        onMessage: {
          addListener(listener) { listeners.add(listener); },
          removeListener(listener) { listeners.delete(listener); }
        },
        async sendMessage(message) {
          if (message?.type === "AVIARY_DOWNLOAD") return { ok: true, id: 701, pending: true };
          return { ok: true };
        }
      }
    };
    const audits = [];
    const sidecarBlobs = [];
    const originalClick = HTMLAnchorElement.prototype.click;
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    HTMLAnchorElement.prototype.click = function () {};
    URL.createObjectURL = (blob) => {
      sidecarBlobs.push(blob);
      return "blob:batch-sidecar";
    };
    URL.revokeObjectURL = () => {};
    const ctx = {
      settings,
      route: { surface: "home", path: "/home" },
      storage,
      limiter: { async waitForToken() {} },
      auditLog: { async record(action, detail) { audits.push({ action, detail }); } },
      diagnostics: { info() {}, warn() {}, error() {} }
    };
    const records = [{
      tweetId: "pending-batch",
      handle: "alice",
      text: "captured",
      capturedAt: "2026-08-21T12:00:00.000Z",
      permalink: "https://x.com/alice/status/pending-batch",
      media: [{ kind: "photo", url: "https://pbs.twimg.com/media/Pending?format=jpg&name=small" }]
    }];
    try {
      await AviaryBatch.mediaButtonsFeature.init(ctx);
      const result = await AviaryBatch.runCapturedMediaBatch(ctx, records);
      const beforeJob = structuredClone(AviaryBatch.getMediaQueue().snapshot().recent.at(-1));
      const persistedBefore = stored.get("aviary.media.queue.v1")?.jobs?.at(-1);
      const before = {
        result,
        job: beforeJob,
        persistedDownloadId: persistedBefore?.downloadId,
        sidecars: sidecarBlobs.length,
        saves: audits.filter((entry) => entry.action === "media.download").length
      };

      const reportedAt = Date.now();
      for (const listener of [...listeners]) {
        listener({ type: "AVIARY_DOWNLOAD_STATE", id: 701, state: "complete" }, {}, () => {});
      }
      await new Promise((resolve) => setTimeout(resolve, 120));
      const sidecarText = sidecarBlobs.length > 0 ? await sidecarBlobs[0].text() : "";
      const savedAt = /^Saved: (.+)$/m.exec(sidecarText)?.[1] ?? "";
      const after = {
        job: AviaryBatch.getMediaQueue().snapshot().recent.at(-1),
        sidecars: sidecarBlobs.length,
        saves: audits.filter((entry) => entry.action === "media.download").length,
        savedAt: Date.parse(savedAt),
        reportedAt
      };
      await AviaryBatch.mediaButtonsFeature.destroy(ctx);
      return { before, after };
    } finally {
      HTMLAnchorElement.prototype.click = originalClick;
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });

  assert.equal(observed.before.result.downloaded, 0);
  assert.equal(observed.before.result.started, 1);
  assert.equal(observed.before.job.status, "running");
  assert.equal(observed.before.job.downloadId, 701);
  assert.equal(observed.before.persistedDownloadId, 701);
  assert.equal(observed.before.sidecars, 0);
  assert.equal(observed.before.saves, 0);
  assert.equal(observed.after.job.status, "completed");
  assert.equal(observed.after.job.downloadId, undefined);
  assert.equal(observed.after.sidecars, 1);
  assert.equal(observed.after.saves, 1);
  assert.ok(observed.after.savedAt >= observed.after.reportedAt, "the sidecar kept its queue timestamp");
});

test("a second batch is rejected before it can mutate the durable queue", async () => {
  const observed = await page.evaluate(async () => {
    const settings = AviaryBatch.cloneSettings(AviaryBatch.DEFAULT_SETTINGS);
    settings.media.downloadHistory = false;
    const stored = new Map();
    const storage = {
      async get(key, fallback) {
        return stored.has(key) ? structuredClone(stored.get(key)) : structuredClone(fallback);
      },
      async set(key, value) {
        stored.set(key, structuredClone(value));
      },
      async remove(key) {
        stored.delete(key);
      }
    };
    let holding = true;
    const releases = [];
    globalThis.chrome = {
      runtime: {
        sendMessage() {
          if (!holding) return Promise.resolve({ ok: true });
          return new Promise((resolve) => releases.push(() => resolve({ ok: true })));
        }
      }
    };
    const ctx = {
      settings,
      route: { surface: "home", path: "/home" },
      storage,
      limiter: { async waitForToken() {} },
      auditLog: { async record() {} },
      diagnostics: { info() {}, warn() {}, error() {} }
    };
    await AviaryBatch.mediaButtonsFeature.init(ctx);
    const first = AviaryBatch.runMediaBatch(ctx);
    while (releases.length === 0) await new Promise((resolve) => setTimeout(resolve, 0));
    const before = AviaryBatch.getMediaQueue().snapshot().total;
    let error = "";
    try {
      await AviaryBatch.runMediaBatch(ctx);
    } catch (caught) {
      error = String(caught?.message ?? caught);
    }
    const after = AviaryBatch.getMediaQueue().snapshot().total;
    holding = false;
    for (const release of releases) release();
    await first;
    await AviaryBatch.mediaButtonsFeature.destroy(ctx);
    return { before, after, error };
  });

  assert.match(observed.error, /already running/i);
  assert.equal(observed.after, observed.before, "the rejected batch appended jobs before checking the active batch");
});

test("resumed jobs retain fallback URLs and save sidecars only after completion", async () => {
  const observed = await page.evaluate(async () => {
    const settings = AviaryBatch.cloneSettings(AviaryBatch.DEFAULT_SETTINGS);
    settings.media.downloadHistory = false;
    const stored = new Map([["aviary.media.queue.v1", {
      sequence: 4,
      jobs: [{
        id: "job-4",
        url: "https://pbs.twimg.com/media/resume?format=jpg&name=orig",
        fallbackUrls: ["https://pbs.twimg.com/media/resume?format=jpg&name=4096x4096"],
        filename: "resume.jpg",
        kind: "photo",
        mediaId: "resume",
        sidecar: {
          format: "text",
          mediaFilename: "resume.jpg",
          kind: "photo",
          handle: "alice",
          tweetId: "204",
          text: "resumed capture",
          permalink: "https://x.com/alice/status/204",
          savedAt: "2026-08-21T12:00:00.000Z"
        },
        status: "queued",
        resumeOnBoot: true
      }]
    }]]);
    const storage = {
      async get(key, fallback) {
        return stored.has(key) ? structuredClone(stored.get(key)) : structuredClone(fallback);
      },
      async set(key, value) {
        stored.set(key, structuredClone(value));
      },
      async remove(key) {
        stored.delete(key);
      }
    };
    const messages = [];
    globalThis.chrome = {
      runtime: {
        async sendMessage(message) {
          messages.push(message);
          return { ok: true };
        }
      }
    };
    const sidecars = [];
    const originalClick = HTMLAnchorElement.prototype.click;
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    HTMLAnchorElement.prototype.click = function () {
      sidecars.push(this.download);
    };
    URL.createObjectURL = () => "blob:resume-sidecar";
    URL.revokeObjectURL = () => {};
    const ctx = {
      settings,
      route: { surface: "home", path: "/home" },
      storage,
      limiter: { async waitForToken() {} },
      auditLog: { async record() {} },
      diagnostics: { info() {}, warn() {}, error() {} }
    };
    try {
      await AviaryBatch.mediaButtonsFeature.init(ctx);
      const result = await AviaryBatch.resumePendingMediaJobs(ctx);
      const job = AviaryBatch.getMediaQueue().snapshot().recent.at(-1);
      await AviaryBatch.mediaButtonsFeature.destroy(ctx);
      return { result, messages, sidecars, job };
    } finally {
      HTMLAnchorElement.prototype.click = originalClick;
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });

  assert.deepEqual(observed.messages[0].fallbackUrls, [
    "https://pbs.twimg.com/media/resume?format=jpg&name=4096x4096"
  ]);
  assert.deepEqual(observed.sidecars, ["resume.txt"]);
  assert.equal(observed.job.status, "completed");
  assert.equal(observed.result.downloaded, 1);
});

test("resuming a retained browser transfer does not create a duplicate download", async () => {
  const observed = await page.evaluate(async () => {
    const settings = AviaryBatch.cloneSettings(AviaryBatch.DEFAULT_SETTINGS);
    settings.media.downloadHistory = false;
    const stored = new Map([[
      "aviary.media.queue.v1",
      {
        sequence: 4,
        jobs: [{
          id: "job-4",
          url: "https://pbs.twimg.com/media/retained?format=mp4&name=orig",
          filename: "retained.mp4",
          kind: "video",
          mediaId: "retained",
          status: "running",
          downloadId: 701,
          resumeOnBoot: true
        }]
      }
    ]]);
    const storage = {
      async get(key, fallback) {
        return stored.has(key) ? structuredClone(stored.get(key)) : structuredClone(fallback);
      },
      async set(key, value) {
        stored.set(key, structuredClone(value));
      },
      async remove(key) {
        stored.delete(key);
      }
    };
    const listeners = new Set();
    const messages = [];
    globalThis.chrome = {
      runtime: {
        onMessage: {
          addListener(listener) { listeners.add(listener); },
          removeListener(listener) { listeners.delete(listener); }
        },
        async sendMessage(message) {
          messages.push(message);
          if (message?.type === "AVIARY_DOWNLOAD_QUERY") {
            return { ok: true, id: 701, state: "in_progress" };
          }
          return { ok: true };
        }
      }
    };
    const ctx = {
      settings,
      route: { surface: "home", path: "/home" },
      storage,
      limiter: { async waitForToken() {} },
      auditLog: { async record() {} },
      diagnostics: { info() {}, warn() {}, error() {} }
    };
    await AviaryBatch.mediaButtonsFeature.init(ctx);
    const result = await AviaryBatch.resumePendingMediaJobs(ctx);
    const before = structuredClone(AviaryBatch.getMediaQueue().snapshot().recent.at(-1));
    for (const listener of [...listeners]) {
      listener({ type: "AVIARY_DOWNLOAD_STATE", id: 701, state: "complete" }, {}, () => {});
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
    const after = AviaryBatch.getMediaQueue().snapshot().recent.at(-1);
    await AviaryBatch.mediaButtonsFeature.destroy(ctx);
    return {
      result,
      before,
      after,
      queries: messages.filter((message) => message.type === "AVIARY_DOWNLOAD_QUERY").length,
      downloads: messages.filter((message) => message.type === "AVIARY_DOWNLOAD").length
    };
  });

  assert.equal(observed.result.started, 1);
  assert.equal(observed.result.downloaded, 0);
  assert.equal(observed.queries, 1);
  assert.equal(observed.downloads, 0, "an in-progress retained id was downloaded again");
  assert.equal(observed.before.status, "running");
  assert.equal(observed.after.status, "completed");
});

test("the preview describes the batch without touching the network or the queue", async () => {
  // The action used to queue the whole local result set the moment it was clicked. The preview is
  // what makes that a decision, so it has to be readable, complete, and free of side effects.
  const result = await page.evaluate(async () => {
    const requests = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      requests.push(String(url));
      throw new Error("the preview must not reach the network");
    };

    const ctx = {
      settings: {
        media: {
          preferOriginalImages: true,
          filenameTemplate: "{handle}-{tweetId}-{index}.{ext}",
          sidecarFormat: "off"
        },
        integrations: {},
        jobs: { concurrentDownloads: 2 }
      },
      diagnostics: { info() {}, warn() {}, error() {} }
    };

    const records = [
      {
        tweetId: "1",
        handle: "fixture_alpha",
        text: "one",
        permalink: "https://x.com/fixture_alpha/status/1",
        media: [
          { kind: "photo", url: "https://pbs.twimg.com/media/AAA?format=jpg&name=orig" },
          // A blob handle is only valid in the tab that made it, so it is unavailable with a reason.
          { kind: "video", url: "blob:https://x.com/9a1f" }
        ]
      },
      {
        tweetId: "2",
        handle: "fixture_alpha",
        text: "two",
        permalink: "https://x.com/fixture_alpha/status/2",
        media: [
          { kind: "photo", url: "https://pbs.twimg.com/media/BBB?format=jpg&name=orig" },
          // A streaming manifest is not a file.
          { kind: "video", url: "https://video.twimg.com/amplify_video/2/pl/playlist.m3u8", type: "application/x-mpegURL" }
        ]
      }
    ];

    try {
      const preview = AviaryBatch.previewCapturedMediaBatch(ctx, records);
      const filtered = AviaryBatch.previewCapturedMediaBatch(ctx, records, { filterKind: "photo" });
      return {
        requests,
        items: preview.items.map((item) => ({
          id: item.id,
          kind: item.kind,
          filename: item.filename,
          quality: item.qualityLabel
        })),
        unavailable: preview.unavailable.map((item) => ({ kind: item.kind, reason: item.reason })),
        kinds: preview.kinds,
        filteredKinds: [...new Set(filtered.items.map((item) => item.kind))],
        filteredCount: filtered.items.length,
        // The count the summary shows has to be the number of files the run produces.
        counted: AviaryBatch.countCapturedMedia(records, true, "all")
      };
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  assert.deepEqual(result.requests, [], "the preview must originate no request at all");
  assert.equal(result.items.length, 2, "both downloadable photos are listed");
  assert.equal(result.items.length, result.counted, "the listed count is the count the run will make");
  assert.deepEqual(
    result.items.map((item) => item.id),
    ["1:0:photo", "2:0:photo"],
    "each row carries the id the run selects on"
  );
  assert.deepEqual(
    result.unavailable,
    [
      { kind: "video", reason: "The player handle is only valid in the tab that made it." },
      { kind: "video", reason: "A streaming manifest, not a file." }
    ],
    "an item that cannot be downloaded is named with its reason rather than dropped"
  );
  assert.deepEqual(result.kinds, ["photo", "video"], "the filter offers only the kinds present");
  assert.deepEqual(result.filteredKinds, ["photo"]);
  assert.equal(result.filteredCount, 2);
  for (const item of result.items) {
    assert.match(item.filename, /^fixture_alpha-\d-\d+\.jpg$/, `unexpected filename ${item.filename}`);
  }
});

test("two captures that render the same name do not become one file", async () => {
  // The queue writes by filename. Two rows promising the same name is one file on disk and a count
  // that over-promised, so the preview makes the second name unique.
  const filenames = await page.evaluate(() => {
    const ctx = {
      settings: {
        media: {
          preferOriginalImages: true,
          // Deliberately collision-prone: no id in the name at all.
          filenameTemplate: "{handle}.{ext}",
          sidecarFormat: "off"
        },
        integrations: {},
        jobs: { concurrentDownloads: 2 }
      },
      diagnostics: { info() {}, warn() {}, error() {} }
    };
    const records = [1, 2, 3].map((id) => ({
      tweetId: String(id),
      handle: "fixture_alpha",
      text: "post",
      permalink: `https://x.com/fixture_alpha/status/${id}`,
      media: [{ kind: "photo", url: `https://pbs.twimg.com/media/ID${id}?format=jpg&name=orig` }]
    }));
    return AviaryBatch.previewCapturedMediaBatch(ctx, records).items.map((item) => item.filename);
  });

  assert.equal(new Set(filenames).size, filenames.length, `names collided: ${filenames.join(", ")}`);
  assert.deepEqual(filenames, ["fixture_alpha.jpg", "fixture_alpha-2.jpg", "fixture_alpha-3.jpg"]);
});

test("only the selected ids reach the queue", async () => {
  const outcome = await page.evaluate(async () => {
    const ctx = {
      settings: {
        media: {
          preferOriginalImages: true,
          filenameTemplate: "{handle}-{tweetId}.{ext}",
          sidecarFormat: "off"
        },
        integrations: {},
        jobs: { concurrentDownloads: 1 }
      },
      diagnostics: { info() {}, warn() {}, error() {} },
      limiter: { async waitForToken() {} },
      auditLog: { async record() {} }
    };
    const records = [1, 2, 3].map((id) => ({
      tweetId: String(id),
      handle: "fixture_alpha",
      text: "post",
      permalink: `https://x.com/fixture_alpha/status/${id}`,
      media: [{ kind: "photo", url: `https://pbs.twimg.com/media/ID${id}?format=jpg&name=orig` }]
    }));

    const selected = await AviaryBatch.runCapturedMediaBatch(ctx, records, {
      selectedIds: ["1:0:photo", "3:0:photo"]
    });
    const everything = await AviaryBatch.runCapturedMediaBatch(ctx, records, {});
    return { selected: selected.total, everything: everything.total };
  });

  // The run sizes itself to the selection, not to the library. The contrast is the point: without
  // a selection the same records produce three, so two is a decision rather than a coincidence.
  assert.equal(outcome.selected, 2, "an item nobody ticked must not be queued");
  assert.equal(outcome.everything, 3, "control: with no selection the whole result set still runs");
});

test("turning Aviary off stops a running batch, and its files wait for Resume", async () => {
  const observed = await page.evaluate(async () => {
    const settings = AviaryBatch.cloneSettings(AviaryBatch.DEFAULT_SETTINGS);
    settings.media.downloadHistory = false;
    settings.jobs.concurrentDownloads = 1;
    const stored = new Map();
    const sent = [];
    globalThis.chrome = {
      runtime: { async sendMessage(message) { sent.push(message.url); return { ok: true }; } }
    };
    let draws = 0;
    let reachedThird;
    const third = new Promise((resolve) => { reachedThird = resolve; });
    let goOn;
    const held = new Promise((resolve) => { goOn = resolve; });
    const ctx = {
      settings,
      route: { surface: "home", path: "/home" },
      storage: {
        get: async (key, fallback) => structuredClone(stored.has(key) ? stored.get(key) : fallback),
        set: async (key, value) => void stored.set(key, structuredClone(value)),
        remove: async (key) => void stored.delete(key)
      },
      limiter: {
        async waitForToken() {
          draws += 1;
          if (draws < 3) return;
          reachedThird();
          await held;
        }
      },
      auditLog: { async record() {} },
      diagnostics: { info() {}, warn() {}, error() {} }
    };
    await AviaryBatch.mediaButtonsFeature.init(ctx);
    const batch = AviaryBatch.runMediaBatch(ctx);
    await third;
    // The order the app closes in: the panel first, then every feature.
    await AviaryBatch.controlCenterFeature.destroy(ctx);
    await AviaryBatch.mediaButtonsFeature.destroy(ctx);
    goOn();
    const { total, downloaded, failed, cancelled } = await batch;
    const jobs = stored.get("aviary.media.queue.v1").jobs.map(({ status }) => status);
    return { total, downloaded, failed, cancelled, sent: new Set(sent).size, jobs };
  });

  assert.ok(observed.total > 3, `the fixture must offer work, saw ${observed.total}`);
  assert.deepEqual(
    [observed.sent, observed.downloaded, observed.failed, observed.cancelled],
    [2, 2, 0, true],
    "nothing may be sent once Aviary is off"
  );
  assert.deepEqual(observed.jobs, [
    "completed", "completed", ...Array(observed.total - 2).fill("queued")
  ]);
});

/**
 * X's rebuilt client draws the profile Photos view (seen live 2026-12-24) as a grid of links with
 * no post around them, so a batch that only read posts found nothing to save there.
 */
test("a batch on the profile Photos grid saves every photo tile", async () => {
  const grid = `<main><div role="list">${[0, 1, 2].map((i) => `
    <div role="listitem"><div role="link" tabindex="0" data-href="/alice/status/190000000000000002${i}">
      <a aria-hidden="true" href="/alice/status/190000000000000002${i}" tabindex="-1"></a>
      <a href="/alice/status/190000000000000002${i}/photo/1"><div>
        <img alt="Image" src="https://pbs.twimg.com/media/AviaryFixtureGrid${i}?format=jpg&name=small">
      </div></a>
    </div></div>`).join("")}</div></main>`;
  await page.setContent(`<!doctype html><meta charset=utf-8><body>${grid}</body>`);
  await page.addScriptTag({ path: path.join(temp, "bundle.js") });
  await page.evaluate(() => AviaryBatch.setLocalOnlyPolicy(() => false));
  const { attempts, result } = await page.evaluate(async () => {
    const settings = AviaryBatch.cloneSettings(AviaryBatch.DEFAULT_SETTINGS);
    settings.media.downloadHistory = false;
    const urls = [];
    globalThis.chrome = { runtime: { async sendMessage(message) { urls.push(message.url); return { ok: true }; } } };
    const result = await AviaryBatch.runMediaBatch({
      settings,
      route: { surface: "profile", path: "/alice/media" },
      limiter: { async waitForToken() {} },
      auditLog: { async record() {} },
      diagnostics: { info() {}, warn() {}, error() {} }
    });
    return { attempts: [...new Set(urls)], result };
  });
  assert.equal(result.total, 3, "one task per tile");
  assert.equal(result.enqueued, 3);
  assert.deepEqual(
    attempts.map((url) => new URL(url).pathname).sort(),
    ["/media/AviaryFixtureGrid0", "/media/AviaryFixtureGrid1", "/media/AviaryFixtureGrid2"]
  );
  assert.ok(attempts.every((url) => /name=orig/.test(url)), "the full-size photo, not the grid thumbnail");
});

test("F538: GM_download not_permitted stops serial batch and resumed queue without opening extension Options", async () => {
  await page.setContent(`<!doctype html><meta charset=utf-8><body>${FIXTURE}</body>`);
  await page.addScriptTag({ path: path.join(temp, "bundle.js") });
  await page.evaluate(() => AviaryBatch.setLocalOnlyPolicy(() => false));

  const outcome = await page.evaluate(async () => {
    const settings = AviaryBatch.cloneSettings(AviaryBatch.DEFAULT_SETTINGS);
    settings.media.downloadHistory = false;
    settings.jobs.concurrentDownloads = 1;

    const stored = new Map();
    const storage = {
      async get(key, fallback) { return stored.has(key) ? structuredClone(stored.get(key)) : fallback; },
      async set(key, value) { stored.set(key, structuredClone(value)); },
      async remove(key) { stored.delete(key); }
    };
    let optionsOpened = 0;
    let gmCalls = 0;
    const origChrome = globalThis.chrome;
    const origGm = globalThis.GM_download;

    globalThis.chrome = {
      runtime: {
        async sendMessage(msg) {
          if (msg?.type === "AVIARY_OPEN_OPTIONS") optionsOpened += 1;
          return { ok: true };
        }
      }
    };
    globalThis.GM_download = (opts) => {
      gmCalls += 1;
      opts.onerror?.({ error: "not_permitted" });
      return {};
    };

    try {
      const ctx = {
        storage,
        settings,
        route: { surface: "home", path: "/home" },
        limiter: { async waitForToken() {} },
        auditLog: { async record() {} },
        diagnostics: { info() {}, warn() {}, error() {} }
      };
      await AviaryBatch.mediaButtonsFeature.init(ctx);
      const batchResult = await AviaryBatch.runMediaBatch(ctx);
      const afterBatchCalls = gmCalls;
      const afterBatchOptions = optionsOpened;

      // Resume the remaining queued jobs — should also stop after the first refusal without opening Options.
      const resumeResult = await AviaryBatch.resumePendingMediaJobs(ctx);
      const afterResumeCalls = gmCalls - afterBatchCalls;
      const afterResumeOptions = optionsOpened;
      await AviaryBatch.mediaButtonsFeature.destroy(ctx);

      return {
        batchTotal: batchResult.total,
        batchFailed: batchResult.failed,
        batchStopped: batchResult.needsDownloadPermission,
        afterBatchCalls,
        afterBatchOptions,
        resumeTotal: resumeResult.total,
        resumeFailed: resumeResult.failed,
        resumeStopped: resumeResult.needsDownloadPermission,
        afterResumeCalls,
        afterResumeOptions
      };
    } finally {
      globalThis.chrome = origChrome;
      if (origGm === undefined) delete globalThis.GM_download;
      else globalThis.GM_download = origGm;
    }
  });

  assert.ok(outcome.batchTotal >= 10);
  assert.equal(outcome.afterBatchCalls, 1, "serial batch must stop after the first GM_download not_permitted");
  assert.equal(outcome.batchStopped, true);
  assert.equal(outcome.afterBatchOptions, 0, "must never open extension Options for a userscript refusal");
  assert.ok(outcome.resumeTotal >= 9, "remaining queued jobs stay ready to resume");
  assert.equal(outcome.afterResumeCalls, 1, "resumed queue must also stop on the first GM_download not_permitted");
  assert.equal(outcome.resumeStopped, true);
  assert.equal(outcome.afterResumeOptions, 0, "resumed queue must never open extension Options for a userscript refusal");
});
