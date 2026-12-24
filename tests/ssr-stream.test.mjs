import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";
import { importSourceModule } from "./helpers/source-import.mjs";

/**
 * The posts X streams into its own page.
 *
 * `fixtures/ssr-stream-chunks.json` is the text the real serializer writes for a router stream, not
 * a hand-made imitation. It matters: the first version of this observer was tested with
 * `$R.tsr.push(...)`, which the serializer never calls. It assigns each value to the next index.
 */
const { chunks } = JSON.parse(
  await readFile(new URL("./fixtures/ssr-stream-chunks.json", import.meta.url), "utf8")
);

const HOME_POST = "1900000000000000438";
const SAVED_POST = "1900000000000000439";

function pageWindow() {
  const listeners = new Map();
  const target = {
    fetch: async () => new Response("", { status: 200 }),
    navigator: { sendBeacon: () => true },
    XMLHttpRequest: { prototype: { open() {}, send() {} } },
    location: { origin: "https://x.com" },
    ReadableStream,
    // What the router's own start-up script defines before the first chunk.
    $_TSR: {},
    postMessage() {},
    addEventListener(type, handler) {
      listeners.set(type, handler);
    },
    removeEventListener(type) {
      listeners.delete(type);
    },
    say: (event) => listeners.get("message")(event)
  };
  target.self = target;
  target.window = target;
  return vm.createContext(target);
}

/** Runs a chunk the way an inline script would, with every global looked up on the page's window. */
function runChunk(target, source) {
  vm.runInContext(source, target);
}

async function readRouterStream(target) {
  const seen = [];
  const reader = target.$_TSR.router.dehydratedData.queryStream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return seen;
    seen.push(value);
  }
}

function operations(events) {
  return events.filter((event) => event.kind === "graphql").map((event) => event.payload.operation);
}

for (let installAt = 0; installAt <= chunks.length; installAt += 1) {
  test(`streamed posts arrive once each when Aviary starts before chunk ${installAt} of ${chunks.length}`, async () => {
    const { installPageAgent, getLastUninstallOutcomes } = await importSourceModule("src/page/page-agent.ts");
    const target = pageWindow();
    const events = [];
    let uninstall;
    for (const [index, chunk] of chunks.entries()) {
      if (index === installAt) uninstall = installPageAgent(target, (event) => events.push(event));
      runChunk(target, chunk);
    }
    uninstall ??= installPageAgent(target, (event) => events.push(event));

    try {
      assert.deepEqual(operations(events), ["HomeTimeline", "Bookmarks"]);
      const [home, saved] = events.filter((event) => event.kind === "graphql");
      assert.ok(home.payload.body.includes(HOME_POST));
      assert.ok(saved.payload.body.includes(SAVED_POST));
      assert.deepEqual(
        (await readRouterStream(target)).map((message) => [message.kind, message.requestId]),
        [[0, 7], [0, 11], [1, 7], [1, 11]],
        "X's own reader must still get every message"
      );
    } finally {
      uninstall();
    }
    assert.equal(getLastUninstallOutcomes().ssr, "restored");
  });
}

test("removing Aviary puts back the page's own array", async () => {
  const { installPageAgent, getLastUninstallOutcomes } = await importSourceModule("src/page/page-agent.ts");
  const target = pageWindow();
  const own = [];
  target.$R = { tsr: own };
  const events = [];
  const uninstall = installPageAgent(target, (event) => events.push(event));

  assert.equal(target.$R.tsr, target.$R.tsr, "the page must see one stable object");
  assert.equal(Array.isArray(target.$R.tsr), true);
  target.$R.tsr = target.$R.tsr || [];
  for (const chunk of chunks.slice(1, 4)) runChunk(target, chunk);
  const kept = target.$R.tsr;
  uninstall();

  assert.equal(target.$R.tsr, own, "the original array must come back, not a copy or a wrapper");
  assert.equal("get" in Object.getOwnPropertyDescriptor(target.$R, "tsr"), false);
  assert.equal("get" in Object.getOwnPropertyDescriptor(target, "$R"), false);
  assert.equal(getLastUninstallOutcomes().ssr, "restored");

  const before = events.length;
  kept[kept.length] = { kind: 0, requestId: 90, key: "Late", name: "HomeTimeline" };
  kept[kept.length] = { kind: 1, requestId: 90, key: "Late", result: { kind: 0, value: "{}" } };
  assert.equal(events.length, before, "a reference the page kept must be inert");
  assert.equal(own.at(-1).requestId, 90, "and must still write through");
});

test("the page dropping its stream after it starts up isn't reported as a conflict", async () => {
  const { installPageAgent, getLastUninstallOutcomes } = await importSourceModule("src/page/page-agent.ts");
  const target = pageWindow();
  const uninstall = installPageAgent(target, () => {});
  for (const chunk of chunks) runChunk(target, chunk);
  // The router's own clean-up, word for word.
  runChunk(target, "delete self.$_TSR,delete self.$R.tsr");
  uninstall();
  assert.equal(Object.hasOwn(target.$R, "tsr"), false, "what the page deleted must stay deleted");
  assert.equal(getLastUninstallOutcomes().ssr, "restored");
});

test("a page that refuses a write still sees its own error", async () => {
  const { installPageAgent } = await importSourceModule("src/page/page-agent.ts");
  const target = pageWindow();
  target.$R = { tsr: Object.freeze([]) };
  const events = [];
  const uninstall = installPageAgent(target, (event) => events.push(event));
  try {
    assert.throws(() => {
      "use strict";
      target.$R.tsr[0] = { kind: 0, requestId: 1, key: "k", name: "HomeTimeline" };
    }, TypeError);
    assert.deepEqual(operations(events), []);
  } finally {
    uninstall();
  }
});

/* The isolated world: what happens to a response that arrives before anything is listening. */

async function withUserscriptBridge(target, run) {
  const { createPageBridge } = await importSourceModule("src/platform/page-bridge.ts");
  const previousUnsafe = Object.getOwnPropertyDescriptor(globalThis, "unsafeWindow");
  const previousLocation = Object.getOwnPropertyDescriptor(globalThis, "location");
  Object.defineProperty(globalThis, "unsafeWindow", { value: target, configurable: true });
  Object.defineProperty(globalThis, "location", { value: { origin: "https://x.com" }, configurable: true });
  const warnings = [];
  const bridge = createPageBridge({
    source: "userscript",
    diagnostics: { info() {}, error() {}, warn: (message, details) => warnings.push({ message, details }) }
  });
  try {
    await run(bridge, warnings);
  } finally {
    bridge.destroy();
    for (const [name, previous] of [["unsafeWindow", previousUnsafe], ["location", previousLocation]]) {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else delete globalThis[name];
    }
  }
}

const config = (captureGraphql) => ({
  blockAds: false,
  blockBeacons: false,
  captureGraphql,
  captureMediaMetadata: true,
  forceVideoQuality: false
});

test("responses that arrive before anything listens go to the first listener, once", async () => {
  const target = pageWindow();
  for (const chunk of chunks) runChunk(target, chunk);
  await withUserscriptBridge(target, (bridge, warnings) => {
    bridge.configure(config(false), { provisional: true });
    bridge.configure(config(true));
    const first = [];
    const second = [];
    bridge.on("graphql", (payload) => first.push(payload.operation));
    bridge.on("graphql", (payload) => second.push(payload.operation));
    assert.deepEqual(first, ["HomeTimeline", "Bookmarks"]);
    assert.deepEqual(second, []);
    assert.deepEqual(warnings, []);
  });
});

test("held responses are dropped as soon as the saved settings say capture is off", async () => {
  const target = pageWindow();
  for (const chunk of chunks) runChunk(target, chunk);
  await withUserscriptBridge(target, (bridge) => {
    bridge.configure(config(false), { provisional: true });
    bridge.configure(config(false));
    bridge.configure(config(true));
    const seen = [];
    bridge.on("graphql", (payload) => seen.push(payload.operation));
    assert.deepEqual(seen, []);
  });
});

test("an extension that connects late still hears about every early response", async () => {
  const { installPageAgent, uninstallPageAgent, PAGE_CHANNEL } = await importSourceModule("src/page/page-agent.ts");
  const target = pageWindow();
  const heard = [];
  target.$R = {
    tsr: Array.from({ length: 200 }, (_, index) => [
      { kind: 0, requestId: index, key: `Q${index}`, name: "HomeTimeline" },
      { kind: 1, requestId: index, key: `Q${index}`, result: { kind: 0, value: `{"n":${index}}` } }
    ]).flat()
  };
  installPageAgent(target);
  try {
    target.say({
      source: target,
      origin: "https://x.com",
      ports: [{ onmessage: null, start() {}, close() {}, postMessage: (message) => heard.push(message) }],
      data: { channel: PAGE_CHANNEL, kind: "hello", nonce: "nonce-1234567890abcdef" }
    });
    const responses = heard.filter(({ kind }) => kind === "graphql");
    assert.equal(responses.length, 200);
    assert.equal(responses.filter(({ payload }) => payload.body).length, 16, "the rest arrive as a count only");
  } finally {
    uninstallPageAgent();
  }
});

test("only so many early responses are held, and the rest are counted", async () => {
  const { EARLY_RESPONSE_LIMIT, EARLY_RESPONSE_OVERFLOW_CODE } = await importSourceModule("src/platform/page-bridge.ts");
  const target = pageWindow();
  const tsr = [];
  for (let index = 0; index < EARLY_RESPONSE_LIMIT + 3; index += 1) {
    tsr.push(
      { kind: 0, requestId: index, key: `Q${index}`, name: "HomeTimeline" },
      { kind: 1, requestId: index, key: `Q${index}`, result: { kind: 0, value: `{"n":${index}}` } }
    );
  }
  target.$R = { tsr };
  await withUserscriptBridge(target, (bridge, warnings) => {
    bridge.configure(config(true));
    const seen = [];
    bridge.on("graphql", (payload) => seen.push(payload.body));
    assert.equal(seen.length, EARLY_RESPONSE_LIMIT);
    assert.equal(seen[0], '{"n":0}', "the first responses are the ones on screen");
    assert.deepEqual(
      warnings.map((entry) => entry.details),
      [{ code: EARLY_RESPONSE_OVERFLOW_CODE, dropped: 3 }]
    );
  });
});

test("capture keeps the early responses through its own start-up", async () => {
  const { networkCaptureFeature, getRecentCapturedPayloads } = await importSourceModule(
    "src/features/export/network-capture.ts"
  );
  // Only a response that was saved is counted, so the store has to be open, as it is in the app.
  const { exportFeature } = await importSourceModule("src/features/export/export-feature.ts");
  const target = pageWindow();
  for (const chunk of chunks) runChunk(target, chunk);
  await withUserscriptBridge(target, async (bridge) => {
    bridge.configure(config(true));
    const ctx = {
      settings: { export: { preserveRawPayloads: true, enabled: false, autoDiscoverQueryIds: false } },
      route: { surface: "home", href: "https://x.com/home", path: "/home" },
      storage: { get: async (_key, fallback) => fallback, set: async () => {}, remove: async () => {} },
      diagnostics: { info() {}, warn() {}, error() {} },
      auditLog: { record: async () => {} },
      pageBridge: bridge,
      requestApply() {}
    };
    await exportFeature.init(ctx);
    await networkCaptureFeature.init(ctx);
    await networkCaptureFeature.apply(ctx);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(
      getRecentCapturedPayloads().map((entry) => entry.url.split("/").at(-1)),
      ["HomeTimeline", "Bookmarks"]
    );
    await networkCaptureFeature.destroy(ctx);
    await exportFeature.destroy(ctx);
  });
});

test("view counts in the first posts are kept when the saved settings want them", async () => {
  const counted = (id, count) => JSON.stringify({ data: { post: { rest_id: id, views: { count } } } });
  const target = pageWindow();
  target.$R = { tsr: [
    { kind: 0, requestId: 1, key: "Q1", name: "HomeTimeline" },
    { kind: 1, requestId: 1, key: "Q1", result: { kind: 0, value: counted(HOME_POST, "321") } }
  ] };
  await withUserscriptBridge(target, (bridge) => {
    bridge.configure(config(false), { provisional: true });
    let told = 0;
    bridge.onViewCounts(() => { told += 1; });
    assert.equal(bridge.viewCount(HOME_POST), undefined, "nothing is read until the settings are known");
    bridge.configure({ ...config(false), captureViewCounts: true });
    assert.equal(bridge.viewCount(HOME_POST), 321);
    assert.equal(told, 1);
    bridge.configure(config(false));
    assert.equal(bridge.viewCount(HOME_POST), undefined, "turning it off forgets them");
  });
});

test("capture taking the first posts doesn't cost view counts their share", async () => {
  const target = pageWindow();
  target.$R = { tsr: [
    { kind: 0, requestId: 1, key: "Q1", name: "HomeTimeline" },
    { kind: 1, requestId: 1, key: "Q1", result: { kind: 0, value: JSON.stringify({ rest_id: SAVED_POST, views: { count: "4" } }) } }
  ] };
  await withUserscriptBridge(target, (bridge) => {
    bridge.configure(config(true), { provisional: true });
    bridge.on("graphql", () => {});
    bridge.configure({ ...config(true), captureViewCounts: true });
    assert.equal(bridge.viewCount(SAVED_POST), 4);
  });
});

test("who follows you is read from the first posts' authors, in both of X's user shapes", async () => {
  const author = (screen, perspectives, legacy = false) => ({
    __typename: "User",
    ...(legacy ? { legacy: { screen_name: screen } } : { core: { screen_name: screen } }),
    relationship_perspectives: perspectives
  });
  const timeline = JSON.stringify({ data: { home: { entries: [
    { core: { user_results: { result: author("Fan_One", { followed_by: true, following: false }) } } },
    { core: { user_results: { result: author("pal", { followed_by: true, following: true }, true) } } },
    { core: { user_results: { result: author("stranger", {}) } } }
  ] } } });
  const target = pageWindow();
  target.$R = { tsr: [
    { kind: 0, requestId: 1, key: "Q1", name: "HomeTimeline" },
    { kind: 1, requestId: 1, key: "Q1", result: { kind: 0, value: timeline } }
  ] };
  await withUserscriptBridge(target, (bridge) => {
    bridge.configure(config(false), { provisional: true });
    let told = 0;
    bridge.onRelationships(() => { told += 1; });
    bridge.configure({ ...config(false), captureRelationships: true });
    assert.deepEqual(bridge.relationship("fan_one"), { followsYou: true, youFollow: false });
    assert.deepEqual(bridge.relationship("pal"), { followsYou: true, youFollow: true });
    assert.deepEqual(bridge.relationship("stranger"), { followsYou: false, youFollow: false });
    assert.equal(bridge.relationship("nobody"), undefined);
    assert.equal(told, 1);
    bridge.configure(config(false));
    assert.equal(bridge.relationship("fan_one"), undefined, "turning it off forgets them");
  });
});
