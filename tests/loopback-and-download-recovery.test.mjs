import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";
import { importSourceModule } from "./helpers/source-import.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

let browser;
let page;
let temp;
let optionsBundle;
let optionsHtml;
let mediaBundle;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-f443-"));
  optionsBundle = path.join(temp, "options.js");
  await build({
    entryPoints: [path.join(root, "src/entrypoints/extension-options.ts")],
    outfile: optionsBundle,
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2022",
    logLevel: "silent"
  });
  const rawHtml = await readFile(path.join(root, "src/extension/options.html"), "utf8");
  const rawCss = await readFile(path.join(root, "src/extension/options.css"), "utf8");
  optionsHtml = rawHtml
    .replace(/<script[^>]*src="options\.js"[^>]*>\s*<\/script>/i, "")
    .replace(/<link[^>]*href="options\.css"[^>]*>/i, `<style>${rawCss}</style>`);

  const mediaEntry = path.join(temp, "media-entry.ts");
  await writeFile(
    mediaEntry,
    [
      `export { mediaButtonsFeature, getMediaQueue } from ${JSON.stringify(abs("src/features/media/media-buttons.ts"))};`,
      `export { sharedDownloadWatcher } from ${JSON.stringify(abs("src/features/media/download-watch.ts"))};`,
      `export { DEFAULT_SETTINGS, cloneSettings } from ${JSON.stringify(abs("src/platform/settings.ts"))};`
    ].join("\n"),
    "utf8"
  );
  mediaBundle = path.join(temp, "media.js");
  await build({
    entryPoints: [mediaEntry],
    outfile: mediaBundle,
    bundle: true,
    format: "iife",
    globalName: "AviaryF443Media",
    platform: "browser",
    target: "es2022",
    logLevel: "silent"
  });

  browser = await chromium.launch({ headless: true });
  page = await browser.newPage();
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

test("F443: queryLoopbackNetworkPermission and loopback failure diagnostics report denied and prompt states", async () => {
  const { queryLoopbackNetworkPermission, describeLoopbackFailure } = await importSourceModule(
    "src/platform/loopback-permission.ts"
  );
  const { pingAria2Version } = await importSourceModule("src/features/integrations/aria2.ts");
  const { performYtDlpCall } = await importSourceModule("src/features/media/yt-dlp-transport.ts");
  const { setLocalOnlyPolicy, resetLocalOnlyPolicy } = await importSourceModule(
    "src/features/integrations/network-policy.ts"
  );

  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const origFetch = globalThis.fetch;
  const setMockPermissions = (impl) => {
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { permissions: { query: impl } }
    });
  };

  try {
    setLocalOnlyPolicy(() => false);
    setMockPermissions(async ({ name }) => {
      assert.equal(name, "loopback-network");
      return { state: "denied" };
    });
    assert.equal(await queryLoopbackNetworkPermission(), "denied");
    const deniedMsg = await describeLoopbackFailure("http://127.0.0.1:6800", "Failed to fetch");
    assert.match(deniedMsg, /loopback-network.*denied/i);
    // Non-loopback URLs must not attach loopback advice
    assert.equal(await describeLoopbackFailure("https://remote.example/jsonrpc", "Failed to fetch"), "Failed to fetch");

    globalThis.fetch = async () => {
      throw new TypeError("Failed to fetch");
    };
    const ariaDenied = await pingAria2Version({ endpoint: "http://127.0.0.1:6800", secret: "" });
    assert.equal(ariaDenied.ok, false);
    assert.match(ariaDenied.error ?? "", /loopback-network.*denied/i);

    setMockPermissions(async () => ({ state: "prompt" }));
    await assert.rejects(
      () => performYtDlpCall({ method: "GET", url: "http://127.0.0.1:8787/v1/jobs/abcdefgh", secret: "tok" }),
      /loopback-network.*approval/i
    );

    setMockPermissions(async () => {
      throw new TypeError("Invalid permission name");
    });
    assert.equal(await queryLoopbackNetworkPermission(), "unsupported");
  } finally {
    resetLocalOnlyPolicy();
    globalThis.fetch = origFetch;
    if (origNavDesc) Object.defineProperty(globalThis, "navigator", origNavDesc);
    else delete globalThis.navigator;
  }
});

test("F443: Options page surfaces denied and prompt loopback-network states and includes loopbackNetwork in diagnostics", async () => {
  const runState = async (permState) => {
    await page.setContent(optionsHtml);
    await page.evaluate((state) => {
      window.__copied = null;
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: async (text) => { window.__copied = text; } }
      });
      Object.defineProperty(navigator, "permissions", {
        configurable: true,
        value: {
          query: async (desc) => {
            if (desc?.name === "loopback-network") {
              if (state === "throw") throw new TypeError("Unknown permission");
              return { state };
            }
            return { state: "granted" };
          }
        }
      });
      const lockRosters = new Map();
      globalThis.chrome = {
        runtime: {
          id: "f443-test",
          getManifest: () => ({ version: "1.54.3" }),
          async sendMessage(msg) {
            if (msg?.type === "AVIARY_STORAGE_LOCK_REGISTER") {
              const prefix = String(msg.prefix ?? "");
              const entries = new Map(lockRosters.get(prefix) ?? []);
              if (msg.operation === "entries") return { ok: true, entries: [...entries.entries()] };
              if (msg.operation === "remove") entries.delete(msg.key);
              else entries.set(msg.key, msg.value);
              if (entries.size === 0) lockRosters.delete(prefix);
              else lockRosters.set(prefix, [...entries.entries()]);
              return { ok: true };
            }
            if (msg?.type === "AVIARY_STORAGE_FENCE") {
              return {
                ok: true,
                result: msg.fence ?? {
                  version: 1,
                  name: String(msg.name ?? "aviary.test"),
                  owner: "f443-test",
                  generation: 1,
                  expiresAt: Date.now() + 60_000
                }
              };
            }
            if (msg?.type === "AVIARY_BACKGROUND_DIAGNOSTICS") return { ok: true, events: [] };
            if (msg?.type === "AVIARY_DURABLE_STORAGE") return { ok: true, result: { found: false, removed: false } };
            return { ok: true };
          }
        },
        storage: { local: { async get() { return {}; }, async set() {}, async remove() {} } },
        permissions: {
          async contains() { return false; },
          async request() { return false; },
          async remove() { return false; }
        }
      };
    }, permState);
    await page.addScriptTag({ path: optionsBundle });
    await page.waitForTimeout(80);
    await page.click("#diagnostics-copy");
    await page.waitForFunction(() => window.__copied !== null, null, { timeout: 2000 });
    return page.evaluate(() => {
      const note = document.getElementById("loopback-network-state");
      return {
        exists: Boolean(note),
        hidden: note?.hidden ?? true,
        state: note?.dataset.loopbackState ?? null,
        text: note?.textContent?.trim() ?? "",
        diagnostics: window.__copied ? JSON.parse(window.__copied) : null
      };
    });
  };

  const denied = await runState("denied");
  assert.equal(denied.hidden, false);
  assert.equal(denied.state, "denied");
  assert.match(denied.text, /loopback-network/i);
  assert.equal(denied.diagnostics?.loopbackNetwork, "denied");

  const prompt = await runState("prompt");
  assert.equal(prompt.hidden, false);
  assert.equal(prompt.state, "prompt");
  assert.match(prompt.text, /loopback-network/i);
  assert.equal(prompt.diagnostics?.loopbackNetwork, "prompt");

  const granted = await runState("granted");
  assert.equal(granted.hidden, true);
  assert.equal(granted.diagnostics?.loopbackNetwork, "granted");

  const unsupported = await runState("throw");
  assert.equal(unsupported.hidden, true);
  assert.equal(unsupported.diagnostics?.loopbackNetwork, "unsupported");
});

test("F443: captureMediaBytes recovers from Firefox FPI uncached fetch drop, and stalled GM/extension downloads time out cleanly", async () => {
  const { captureMediaBytes, createDownloader } = await importSourceModule("src/features/media/downloader.ts");
  const { DownloadWatcher } = await importSourceModule("src/features/media/download-watch.ts");

  // 1. FPI uncached fetch failure retries once with cache: force-cache, credentials: omit
  const origFetch = globalThis.fetch;
  const fetchCalls = [];
  globalThis.fetch = async (url, init) => {
    fetchCalls.push({ url, cache: init?.cache, credentials: init?.credentials });
    if (fetchCalls.length === 1) {
      throw new TypeError("NetworkError when attempting to fetch resource.");
    }
    return new Response(new Uint8Array([1, 2, 3, 4]), {
      status: 200,
      headers: { "content-type": "image/jpeg" }
    });
  };
  try {
    const captured = await captureMediaBytes("https://pbs.twimg.com/media/FpiTest?format=jpg&name=orig");
    assert.equal(captured.byteLength, 4);
    assert.equal(fetchCalls.length, 2);
    assert.equal(fetchCalls[1].cache, "force-cache");
    assert.equal(fetchCalls[1].credentials, "omit");
  } finally {
    globalThis.fetch = origFetch;
  }

  // 2. Stalled GM_download times out immediately (even if abort() synchronously fires onerror, and without
  //    multiplying wait time across fallback URLs or masking a fallback stall after an earlier 404).
  const origGm = globalThis.GM_download;
  let aborted = false;
  let gmAttempts = 0;
  globalThis.GM_download = (opts) => {
    gmAttempts += 1;
    if (opts.url.includes("name=orig")) {
      opts.onerror?.(new Error("404"));
      return {};
    }
    return {
      abort: () => {
        aborted = true;
        opts.onerror?.(new Error("aborted"));
      }
    };
  };
  try {
    const dl = createDownloader({ gmTimeoutMs: 40 });
    await assert.rejects(
      () =>
        dl({
          url: "https://pbs.twimg.com/media/Stall.jpg?name=orig",
          fallbackUrls: [
            "https://pbs.twimg.com/media/Stall.jpg?name=4096x4096",
            "https://pbs.twimg.com/media/Stall.jpg?name=large"
          ],
          filename: "stall.jpg"
        }),
      /blocked or stalled/i
    );
    assert.equal(aborted, true, "stalled GM_download handle should be aborted on timeout");
    assert.equal(gmAttempts, 2, "must stop after the first stalled candidate rather than stalling across remaining fallbacks");
  } finally {
    if (origGm === undefined) delete globalThis.GM_download;
    else globalThis.GM_download = origGm;
  }

  // 2b. F538: GM_download not_permitted and explicit user_canceled abort immediately without
  //     retrying fallback URLs or falling through to <a download>, while generic not_succeeded
  //     continues retrying fallback URLs.
  const origDoc = globalThis.document;
  let anchorClicks = 0;
  globalThis.document = {
    body: { append() {} },
    createElement() {
      return { style: {}, click() { anchorClicks += 1; }, remove() {} };
    }
  };
  try {
    const dl = createDownloader({ gmTimeoutMs: 200 });

    // not_permitted stops immediately on first candidate
    let calls = 0;
    globalThis.GM_download = (opts) => {
      calls += 1;
      opts.onerror?.({ error: "not_permitted", details: "Permission denied by user" });
      return {};
    };
    await assert.rejects(
      () =>
        dl({
          url: "https://pbs.twimg.com/media/Refused.jpg?name=orig",
          fallbackUrls: ["https://pbs.twimg.com/media/Refused.jpg?name=large"],
          filename: "refused.jpg"
        }),
      (err) => err?.name === "UserscriptDownloadPermissionError" && err?.reason === "not_permitted"
    );
    assert.equal(calls, 1, "not_permitted must not retry fallback URLs");
    assert.equal(anchorClicks, 0, "not_permitted must not fall through to triggerAnchor");

    // explicit USER_CANCELED stops immediately without retrying fallbacks
    calls = 0;
    globalThis.GM_download = (opts) => {
      calls += 1;
      opts.onerror?.({ error: "not_succeeded", details: "USER_CANCELED" });
      return {};
    };
    await assert.rejects(
      () =>
        dl({
          url: "https://pbs.twimg.com/media/Cancel.jpg?name=orig",
          fallbackUrls: ["https://pbs.twimg.com/media/Cancel.jpg?name=large"],
          filename: "cancel.jpg"
        }),
      (err) => err?.name === "UserscriptDownloadPermissionError" && err?.reason === "canceled"
    );
    assert.equal(calls, 1, "explicit user cancel must not retry fallback URLs");
    assert.equal(anchorClicks, 0, "explicit user cancel must not fall through to triggerAnchor");

    // generic not_succeeded (without explicit USER_CANCELED) still retries fallback URLs
    calls = 0;
    globalThis.GM_download = (opts) => {
      calls += 1;
      if (calls === 1) {
        opts.onerror?.({ error: "not_succeeded", details: "HTTP 404" });
      } else {
        opts.onload?.();
      }
      return {};
    };
    const recovered = await dl({
      url: "https://pbs.twimg.com/media/Retry.jpg?name=orig",
      fallbackUrls: ["https://pbs.twimg.com/media/Retry.jpg?name=large"],
      filename: "retry.jpg"
    });
    assert.equal(recovered.via, "gm");
    assert.equal(calls, 2, "generic not_succeeded must still retry fallback URLs");
  } finally {
    if (origGm === undefined) delete globalThis.GM_download;
    else globalThis.GM_download = origGm;
    if (origDoc === undefined) delete globalThis.document;
    else globalThis.document = origDoc;
  }

  // 3. Stalled extension AVIARY_DOWNLOAD handoff times out cleanly
  const origChrome = globalThis.chrome;
  globalThis.chrome = {
    runtime: {
      sendMessage: () => new Promise(() => {})
    }
  };
  try {
    const dl = createDownloader({ handoffTimeoutMs: 40 });
    await assert.rejects(
      () => dl({ url: "https://pbs.twimg.com/media/StallExt.jpg", filename: "stall-ext.jpg" }),
      /did not respond.*in time/i
    );
  } finally {
    if (origChrome === undefined) delete globalThis.chrome;
    else globalThis.chrome = origChrome;
  }

  // 4. DownloadWatcher probes stalled transfers, preserves quality receipts on completion, and settles on missing
  const watcher = new DownloadWatcher();
  let probes = 0;
  const outcome = await watcher.wait(77, 1000, {
    probeIntervalMs: 30,
    probe: async (id) => {
      assert.equal(id, 77);
      probes += 1;
      return probes >= 2 ? { state: "missing" } : { state: "in_progress" };
    }
  });
  assert.equal(outcome, "interrupted");
  assert.ok(probes >= 2);

  const fallbackQuality = { label: "fallback", fallbackUsed: true, mime: "image/jpeg" };
  const completeOutcome = await watcher.wait(78, 1000, {
    probeIntervalMs: 25,
    probe: async () => ({ state: "complete", quality: fallbackQuality })
  });
  assert.equal(completeOutcome, "complete");
  assert.deepEqual(watcher.receipt(78), fallbackQuality);
});

test("F443: media download button recovers to clickable Retry when browser blocks or drops a download", async () => {
  await page.route("https://pbs.twimg.com/**", (route) =>
    route.fulfill({
      status: 200,
      headers: { "access-control-allow-origin": "*", "content-type": "image/jpeg" },
      body: Buffer.from([0xff, 0xd8, 0xff, 0xd9])
    })
  );
  await page.setContent(`<!doctype html><meta charset=utf-8><body>
    <article data-testid="tweet">
      <div data-testid="User-Name"><a href="/alice"><span>@alice</span></a></div>
      <a href="/alice/status/1900000000000001"><time datetime="2026-08-18T10:00:00.000Z">now</time></a>
      <div data-testid="tweetPhoto" style="width:400px;height:240px">
        <img src="https://pbs.twimg.com/media/BlockedPhoto?format=jpg&name=small" style="width:100%;height:100%" alt="">
      </div>
      <div role="group"><button data-testid="reply">Reply</button></div>
    </article>
  </body>`);
  await page.addScriptTag({ path: mediaBundle });

  const state = await page.evaluate(async () => {
    // Simulate a browser blocking/failing the extension download immediately with a stalled message
    globalThis.chrome = {
      runtime: {
        id: "f443-media",
        onMessage: { addListener() {}, removeListener() {} },
        async sendMessage(message) {
          if (message?.type === "AVIARY_DOWNLOAD") {
            return { ok: false, error: "The browser blocked or stalled this download." };
          }
          return { ok: true };
        }
      }
    };
    const ctx = {
      settings: AviaryF443Media.cloneSettings(AviaryF443Media.DEFAULT_SETTINGS),
      route: { surface: "home", path: "/home" },
      storage: { async get(_k, fb) { return fb; }, async set() {}, async remove() {} },
      auditLog: { async record() {} },
      limiter: { async waitForToken() {} },
      diagnostics: { info() {}, warn() {}, error() {} }
    };
    await AviaryF443Media.mediaButtonsFeature.init(ctx);
    await AviaryF443Media.mediaButtonsFeature.apply(ctx, document);
    const button = document.querySelector("[data-av-media-button]");
    button.click();
    for (let tries = 0; button.dataset.state !== "error" && tries < 100; tries += 1) {
      await new Promise((r) => setTimeout(r, 50));
    }
    const snapshot = {
      label: button.textContent?.trim() ?? "",
      disabled: button.disabled,
      busy: button.getAttribute("aria-busy"),
      ariaLabel: button.getAttribute("aria-label") ?? "",
      state: button.dataset.state ?? "",
      queue: (AviaryF443Media.getMediaQueue()?.snapshot().recent ?? []).map((j) => j.status)
    };
    await AviaryF443Media.mediaButtonsFeature.destroy(ctx);
    return snapshot;
  });

  assert.match(state.label, /Retry/);
  assert.equal(state.disabled, false, "button must recover and remain clickable after blocked download");
  assert.equal(state.busy, "false");
  assert.match(state.ariaLabel, /blocked or stalled/i);
  assert.equal(state.state, "error");
  assert.deepEqual(state.queue, ["failed"]);
});
