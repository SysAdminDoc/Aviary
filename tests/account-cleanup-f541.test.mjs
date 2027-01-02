import assert from "node:assert/strict";
import { test } from "node:test";
import { importSourceModule } from "./helpers/source-import.mjs";

const { installPageAgent, sanitizeDeleteRateLimitPayload } = await importSourceModule("src/page/page-agent.ts");
const { ACCOUNT_CLEANUP_TIMING, computeDeleteRateLimitWaitMs } = await importSourceModule(
  "src/features/account-cleanup/state.ts"
);
const { AccountCleanupRunner } = await importSourceModule("src/features/account-cleanup/runner.ts");

function memoryStorage() {
  const data = new Map();
  return {
    async get(key, fallback) {
      return data.has(key) ? structuredClone(data.get(key)) : fallback;
    },
    async set(key, value) {
      data.set(key, structuredClone(value));
    },
    async remove(key) {
      data.delete(key);
    }
  };
}

function memorySessionStorage() {
  const map = new Map();
  return {
    get length() { return map.size; },
    clear() { map.clear(); },
    key(index) { return [...map.keys()][index] ?? null; },
    getItem(key) { return map.has(key) ? map.get(key) : null; },
    setItem(key, value) { map.set(key, String(value)); },
    removeItem(key) { map.delete(key); }
  };
}

test("F541: page-agent passively forwards rate-limit headers only for delete mutations (fetch and XHR) and ignores peripheral operations", async () => {
  const emitted = [];
  class FakeXhr {
    constructor() {
      this._listeners = [];
      this.status = 200;
      this._headers = {};
    }
    open(_method, _url) {}
    addEventListener(type, fn) {
      this._listeners.push({ type, fn });
    }
    getResponseHeader(name) {
      return this._headers[name.toLowerCase()] ?? null;
    }
    send() {
      for (const listener of this._listeners) {
        if (listener.type === "loadend") listener.fn();
      }
    }
  }

  const target = {
    location: { origin: "https://x.com" },
    addEventListener() {},
    removeEventListener() {},
    postMessage() {},
    fetch: async (url) => {
      if (String(url).includes("DeleteTweet")) {
        return new Response("{}", {
          status: 200,
          headers: {
            "x-rate-limit-remaining": "2",
            "x-rate-limit-reset": "1800000060"
          }
        });
      }
      if (String(url).includes("UnfavoriteTweet")) {
        return new Response("{}", { status: 200 });
      }
      return new Response("{}", {
        status: 200,
        headers: {
          "x-rate-limit-remaining": "0",
          "x-rate-limit-reset": "1800000060"
        }
      });
    },
    XMLHttpRequest: FakeXhr
  };

  const uninstall = installPageAgent(target, (envelope) => {
    if (envelope.kind === "rate-limit") emitted.push(envelope.payload);
  }, { initialNonce: "nonce-1234567890abcdef" });

  try {
    // DeleteTweet via fetch with headers exposed
    await target.fetch("https://api.x.com/graphql/abc123/DeleteTweet", { method: "POST" });
    // UnfavoriteTweet via fetch with headers hidden by CORS
    await target.fetch("https://x.com/i/api/graphql/abc123/UnfavoriteTweet", { method: "POST" });
    // Peripheral GraphQL operation with remaining=0 must NOT emit rate-limit
    await target.fetch("https://api.x.com/graphql/abc123/HomeTimeline", { method: "GET" });

    // DeleteBookmark via XHR with headers exposed
    const xhr = new FakeXhr();
    xhr._headers = { "x-rate-limit-remaining": "1", "x-rate-limit-reset": "1800000120" };
    xhr.open("POST", "https://x.com/i/api/graphql/abc123/DeleteBookmark");
    xhr.send();

    // Peripheral XHR operation must NOT emit rate-limit
    const xhrOther = new FakeXhr();
    xhrOther._headers = { "x-rate-limit-remaining": "0", "x-rate-limit-reset": "1800000120" };
    xhrOther.open("GET", "https://x.com/i/api/graphql/abc123/UserTweets");
    xhrOther.send();
  } finally {
    uninstall();
  }

  assert.equal(emitted.length, 3);
  assert.equal(emitted[0].operation, "DeleteTweet");
  assert.equal(emitted[0].remaining, 2);
  assert.equal(emitted[0].reset, 1800000060);
  assert.equal(emitted[1].operation, "UnfavoriteTweet");
  assert.equal(emitted[1].remaining, null);
  assert.equal(emitted[1].reset, null);
  assert.equal(emitted[2].operation, "DeleteBookmark");
  assert.equal(emitted[2].remaining, 1);
  assert.equal(emitted[2].reset, 1800000120);

  // Sanitizer accepts valid delete operations and rejects peripheral/malformed ones.
  assert.ok(sanitizeDeleteRateLimitPayload(emitted[0]));
  assert.ok(sanitizeDeleteRateLimitPayload(emitted[1]));
  assert.equal(sanitizeDeleteRateLimitPayload({ ...emitted[0], operation: "HomeTimeline" }), null);
  assert.equal(sanitizeDeleteRateLimitPayload({ ...emitted[0], remaining: -1 }), null);
});

test("F541: computeDeleteRateLimitWaitMs clamps at 20 minutes and ignores past, non-finite, ms-skewed, or high remaining values", () => {
  const nowMs = 1_800_000_000_000; // 1800000000s
  // Remaining <= 2 with future reset -> wait + grace
  assert.equal(
    computeDeleteRateLimitWaitMs({ operation: "DeleteTweet", remaining: 2, reset: 1_800_000_060 }, nowMs),
    60_000 + ACCOUNT_CLEANUP_TIMING.rateWindowGraceMs
  );
  // Clamps waits above 20 minutes to exactly 20 minutes
  assert.equal(
    computeDeleteRateLimitWaitMs({ operation: "DeleteRetweet", remaining: 0, reset: 1_800_003_600 }, nowMs),
    ACCOUNT_CLEANUP_TIMING.deleteRateLimitMaxWaitMs
  );
  // Ignores remaining > 2
  assert.equal(
    computeDeleteRateLimitWaitMs({ operation: "DeleteTweet", remaining: 3, reset: 1_800_000_060 }, nowMs),
    null
  );
  // Ignores past reset
  assert.equal(
    computeDeleteRateLimitWaitMs({ operation: "DeleteTweet", remaining: 0, reset: 1_799_999_999 }, nowMs),
    null
  );
  // Ignores millisecond-skewed reset (>= 1e11)
  assert.equal(
    computeDeleteRateLimitWaitMs({ operation: "DeleteTweet", remaining: 0, reset: 1_800_000_060_000 }, nowMs),
    null
  );
  // Ignores non-finite / null / peripheral
  assert.equal(computeDeleteRateLimitWaitMs({ operation: "DeleteTweet", remaining: null, reset: 1_800_000_060 }, nowMs), null);
  assert.equal(computeDeleteRateLimitWaitMs({ operation: "DeleteTweet", remaining: 0, reset: Number.NaN }, nowMs), null);
  assert.equal(computeDeleteRateLimitWaitMs({ operation: "HomeTimeline", remaining: 0, reset: 1_800_000_060 }, nowMs), null);
});

test("F541: AccountCleanupRunner pauses on low delete rate-limit header, clamps wait, cancels on Stop, and logs observed vs hidden diagnostics", async () => {
  let nowMs = 1_800_000_000_000;
  const events = [];
  const diagnostics = [];
  const sleeps = [];
  let deleted = 0;

  const sleepGate = { resolve: null };
  const runner = new AccountCleanupRunner({
    storage: memoryStorage(),
    sessionStorageObject: memorySessionStorage(),
    locationObject: { pathname: "/alice", assign() {} },
    documentObject: {},
    windowObject: { navigator: { onLine: true } },
    clock: () => nowMs,
    random: () => 0,
    onEvent: (event) => events.push(event),
    onRateLimitHeaderState: (diag) => diagnostics.push(diag),
    dependencies: {
      getActiveHandle: () => "alice",
      isChallengePresent: () => false,
      classifyBlock: () => null,
      isOffline: () => false,
      waitForOnline: async () => {},
      waitForValue: async (read) => read(),
      readProfilePostCount: () => null,
      readPinnedPostIds: () => new Set(),
      scrollForMore: async () => false,
      evaluateKeepRules: () => null,
      captureBeforeDelete: async () => "saved",
      recordDeletion: async () => {},
      findTargets: () => {
        if (deleted >= 2) return [];
        return [{
          id: String(100 + deleted),
          category: "posts",
          kind: "delete",
          handle: "alice",
          text: "sample",
          permalink: `https://x.com/alice/status/${100 + deleted}`,
          createdAt: null,
          mediaUrls: [],
          article: {},
          control: { isConnected: true }
        }];
      },
      performTarget: async () => {
        deleted += 1;
        if (deleted === 1) {
          // Synthetic HTTP 200 DeleteTweet with remaining=1 and reset 45s in the future
          runner.observeDeleteRateLimit({
            operation: "DeleteTweet",
            status: 200,
            remaining: 1,
            reset: Math.floor(nowMs / 1000) + 45,
            at: new Date(nowMs).toISOString()
          });
        }
        return { status: "success" };
      },
      sleep: async (ms, signal) => {
        sleeps.push(ms);
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        if (ms >= 40_000) {
          // Simulate waiting during the header-driven pause and allow abort check
          await new Promise((resolve, reject) => {
            const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
            signal?.addEventListener("abort", onAbort, { once: true });
            sleepGate.resolve = () => {
              signal?.removeEventListener("abort", onAbort);
              nowMs += ms;
              resolve();
            };
          });
        }
      }
    }
  });

  // Hidden headers record "hidden" diagnostic without pausing
  runner.observeDeleteRateLimit({
    operation: "UnfavoriteTweet",
    status: 200,
    remaining: null,
    reset: null,
    at: new Date(nowMs).toISOString()
  });
  assert.equal(runner.rateLimitHeaderState, "hidden");
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].state, "hidden");

  const started = await runner.start("cleanup", "alice", {
    categories: { bookmarks: false, likes: false, reposts: false, replies: false, posts: true },
    pacing: "brisk",
    archiveBeforeDelete: false,
    maxActions: 0
  });
  try {
    assert.equal(started.ok, true, `expected start ok, got ${JSON.stringify(started)}`);

    // Wait for the runner to enter the header-driven rate_limit_wait sleep
    const deadline = Date.now() + 2000;
    while (!sleepGate.resolve && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.ok(
      sleepGate.resolve,
      `runner must pause on DeleteTweet remaining <= 2; deleted=${deleted} sleeps=${JSON.stringify(sleeps)} events=${JSON.stringify(events.map((e) => [e.type, e.run?.phase, e.run?.reason, e.copy?.template]))}`
    );
    assert.equal(runner.rateLimitHeaderState, "observed");
    assert.equal(diagnostics.at(-1)?.state, "observed");
    assert.ok(
      sleeps.some((ms) => ms === 45_000 + ACCOUNT_CLEANUP_TIMING.rateWindowGraceMs),
      `expected 50s sleep, saw ${JSON.stringify(sleeps)}`
    );
    assert.ok(
      events.some((ev) => (ev.message ?? "").includes("X's deletion rate limit is nearly reached")),
      `must announce remaining wait time; events=${JSON.stringify(events.map((e) => e.message))}`
    );

    // Stopping during the rate-limit sleep cancels immediately
    const stopped = await runner.stop();
    assert.equal(stopped.ok, true);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(runner.isRunning, false);
  } finally {
    runner.teardown();
  }
});
