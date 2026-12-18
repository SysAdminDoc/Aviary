import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { performYtDlpCall } from "../src/features/media/yt-dlp-transport.ts";
import { installPageAgent, uninstallPageAgent } from "../src/page/page-agent.ts";
import { createYtDlpHelper, FORMAT_POLICY, safeFilename } from "../tools/yt-dlp-helper.mjs";

test("uninstallPageAgent leaves wrapped fetch/XHR/sendBeacon inert even when another wrapper blocks unwrapping (F391, F417)", async () => {
  let fetchCount = 0;
  let cloneCount = 0;
  let beaconCount = 0;
  let xhrSendCount = 0;

  class FakeXhr {
    constructor() {
      this.events = [];
      this.onerrorCount = 0;
      this.onerror = () => {
        this.onerrorCount += 1;
      };
    }
    open() {}
    send() {
      xhrSendCount += 1;
    }
    dispatchEvent(evt) {
      this.events.push(evt.type);
      const handler = this[`on${evt.type}`];
      if (typeof handler === "function") handler.call(this, evt);
      return true;
    }
  }

  const target = {
    location: { origin: "https://x.com" },
    navigator: {
      sendBeacon() {
        beaconCount += 1;
        return false;
      }
    },
    XMLHttpRequest: FakeXhr,
    addEventListener() {},
    removeEventListener() {},
    async fetch() {
      fetchCount += 1;
      return {
        ok: true,
        status: 200,
        clone() {
          cloneCount += 1;
          return {
            async text() {
              throw new Error("aborted stream");
            }
          };
        }
      };
    }
  };

  installPageAgent(target);

  // Verify XHR error handler fires once (not twice) when blocking while installed,
  // and aborted GraphQL fetch does not leak unhandledrejection.
  const origProgressEvent = globalThis.ProgressEvent;
  if (typeof globalThis.ProgressEvent !== "function") {
    globalThis.ProgressEvent = class FakeProgressEvent {
      constructor(type) {
        this.type = type;
      }
    };
  }
  let unhandled = 0;
  const onUnhandled = () => {
    unhandled += 1;
  };
  process.on("unhandledRejection", onUnhandled);
  try {
    const blockedXhr = new FakeXhr();
    blockedXhr.open("POST", "https://x.com/i/api/1.1/promoted_content/log.json");
    blockedXhr.send();
    assert.equal(blockedXhr.onerrorCount, 1, "XHR onerror must fire exactly once via dispatchEvent");
    assert.ok(blockedXhr.events.includes("error"), "ProgressEvent dispatchEvent branch must have executed");

    await target.fetch("https://api.x.com/graphql/abc/HomeTimeline");
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(unhandled, 0, "aborted GraphQL response clone must not leak unhandledRejection");

    // Simulate another extension wrapping fetch, sendBeacon, and XHR.send after Aviary.
    const aviaryFetch = target.fetch;
    target.fetch = (...args) => aviaryFetch(...args);
    const aviaryBeacon = target.navigator.sendBeacon;
    target.navigator.sendBeacon = (...args) => aviaryBeacon.apply(target.navigator, args);
    const aviarySend = FakeXhr.prototype.send;
    FakeXhr.prototype.send = function (...args) {
      return aviarySend.apply(this, args);
    };

    uninstallPageAgent();

    // After teardown, our wrapper must pass straight through: ad URLs NOT blocked, GraphQL NOT cloned.
    const fetchBefore = fetchCount;
    const cloneBefore = cloneCount;
    await target.fetch("https://x.com/i/api/1.1/promoted_content/log.json");
    await target.fetch("https://api.x.com/graphql/abc/HomeTimeline");
    assert.equal(fetchCount - fetchBefore, 2, "post-uninstall fetch wrapper must pass ad and GraphQL calls through");
    assert.equal(cloneCount, cloneBefore, "post-uninstall fetch wrapper must not clone GraphQL responses");

    const beaconRes = target.navigator.sendBeacon("https://x.com/i/api/1.1/promoted_content/log.json");
    assert.equal(beaconRes, false);
    assert.equal(beaconCount, 1, "post-uninstall sendBeacon wrapper must delegate to original");

    const afterXhr = new FakeXhr();
    afterXhr.open("POST", "https://x.com/i/api/1.1/promoted_content/log.json");
    afterXhr.send();
    assert.equal(xhrSendCount, 1, "post-uninstall XHR wrapper must delegate to original");
  } finally {
    if (origProgressEvent === undefined) delete globalThis.ProgressEvent;
    else globalThis.ProgressEvent = origProgressEvent;
    process.off("unhandledRejection", onUnhandled);
    uninstallPageAgent();
  }
});

test("yt-dlp-helper uses ignored stdout, rejects leading-dash filenames, and handles IPv6/malformed URLs without crashing (F392)", async () => {
  assert.equal(safeFilename("-"), null);
  assert.equal(safeFilename("-o"), null);
  assert.equal(safeFilename("sub/-flag.mp4"), null);
  assert.equal(safeFilename("clip.mp4"), "clip.mp4");

  const tempDir = await mkdtemp(path.join(tmpdir(), "aviary-ytdlp-hard-"));
  let capturedStdio = null;
  let unhandled = 0;
  const onUnhandled = () => {
    unhandled += 1;
  };
  process.on("unhandledRejection", onUnhandled);

  const helper = createYtDlpHelper({
    host: "::1",
    port: 0,
    token: "0123456789abcdef0123456789abcdef",
    outputDir: tempDir,
    spawnProcess(_cmd, _args, options) {
      capturedStdio = options.stdio;
      const child = new EventEmitter();
      child.stderr = new EventEmitter();
      queueMicrotask(() => child.emit("close", 0));
      return child;
    }
  });

  try {
    const addr = await helper.listen();
    const port = addr.port;

    // Valid IPv6 loopback request works without ERR_INVALID_URL
    const okRes = await fetch(`http://[::1]:${port}/v1/jobs`, {
      method: "POST",
      headers: {
        origin: "https://x.com",
        authorization: "Bearer 0123456789abcdef0123456789abcdef",
        "content-type": "application/json"
      },
      body: JSON.stringify({
        manifestUrl: "https://video.twimg.com/ext_tw_video/1/pl/master.m3u8",
        filename: "video.mp4",
        formatPolicy: FORMAT_POLICY
      })
    });
    assert.equal(okRes.status, 202);
    await new Promise((r) => setTimeout(r, 25));
    assert.deepEqual(capturedStdio, ["ignore", "ignore", "pipe"]);

    // Malformed URL returns 400 cleanly instead of unhandledRejection crash
    const badRes = await fetch(`http://[::1]:${port}//[`, {
      method: "GET",
      headers: {
        origin: "https://x.com",
        authorization: "Bearer 0123456789abcdef0123456789abcdef"
      }
    });
    assert.equal(badRes.status, 400);
    assert.equal(unhandled, 0);
  } finally {
    process.off("unhandledRejection", onUnhandled);
    await helper.close();
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("performYtDlpCall sets redirect=error and passes an AbortSignal timeout (F412)", async () => {
  const originalFetch = globalThis.fetch;
  let capturedInit = null;
  globalThis.fetch = async (_url, init) => {
    capturedInit = init;
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  try {
    const res = await performYtDlpCall({
      url: "http://127.0.0.1:8787/v1/jobs",
      method: "GET",
      secret: "0123456789abcdef"
    });
    assert.equal(res.status, 200);
    assert.equal(capturedInit.redirect, "error");
    assert.ok(capturedInit.signal instanceof AbortSignal);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
