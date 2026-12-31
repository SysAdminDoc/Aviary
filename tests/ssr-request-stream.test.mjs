import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";
import { importSourceModule } from "./helpers/source-import.mjs";

/**
 * X's JSON request stream: `<script type="application/json" data-graphql-request-stream>` arrays of
 * `kind: 0` starts and `kind: 1` answers, with each answer as an object. A start and its answer can
 * sit in different scripts, and an inline script removes each one right after it is parsed. The
 * shape follows a page X served on 2026-12-30 (six starts, four answers, one failure, one request
 * that never finishes); every id and value here is synthetic.
 */
const POST = "1900000000000000497";

const FIRST_SCRIPT = [
  { kind: 0, requestId: 0, key: "viewerQueryId{}", name: "viewerQuery" },
  { kind: 0, requestId: 1, key: "paymentsQueryId{}", name: "sidebarPaymentsQuery" },
  { kind: 0, requestId: 2, key: "timelinesQueryId{}", name: "pinnedTimelinesQuery" },
  { kind: 1, requestId: 1, key: "paymentsQueryId{}", result: { kind: 0, value: { data: { payments: { enabled: false } } } } },
  { kind: 1, requestId: 2, key: "timelinesQueryId{}", result: { kind: 1, value: null } },
  { kind: 1, requestId: 0, key: "viewerQueryId{}", result: { kind: 0, value: { data: { viewer: { screen_name: "AviaryFixture" } } } } }
];

const SECOND_SCRIPT = [
  { kind: 0, requestId: 3, key: `tweetResultQueryId{"restId":"${POST}"}`, name: "TweetResultByRestId" },
  { kind: 0, requestId: 4, key: `tweetDetailQueryId{"focalTweetId":"${POST}"}`, name: "TweetDetail" },
  { kind: 0, requestId: 5, key: "trendsQueryId{}", name: "sidebarTrendsQuery" },
  {
    kind: 1,
    requestId: 3,
    key: `tweetResultQueryId{"restId":"${POST}"}`,
    result: { kind: 0, value: { data: { tweetResult: { result: { rest_id: POST } } } } }
  },
  {
    kind: 1,
    requestId: 4,
    key: `tweetDetailQueryId{"focalTweetId":"${POST}"}`,
    result: { kind: 0, value: { data: { threaded_conversation_with_injections_v2: { instructions: [{ focal: POST }] } } } }
  }
];

function streamScript(text) {
  return {
    nodeName: "SCRIPT",
    textContent: text,
    getAttribute: (name) => (name === "type" ? "application/json" : null),
    hasAttribute: (name) => name === "data-graphql-request-stream"
  };
}

/** A page still being parsed, whose parser adds and removes nodes the way X's inline scripts do. */
function loadingPage() {
  const listeners = new Map();
  const documentListeners = new Map();
  const attached = [];
  let notify;
  let observing = false;
  class StandInObserver {
    constructor(callback) {
      notify = callback;
    }
    observe() {
      observing = true;
    }
    takeRecords() {
      return [];
    }
    disconnect() {
      observing = false;
    }
  }
  const document = {
    readyState: "loading",
    querySelectorAll: (selectors) => (selectors.includes("data-graphql-request-stream") ? [...attached] : []),
    addEventListener: (type, listener) => documentListeners.set(type, listener),
    removeEventListener: (type) => documentListeners.delete(type)
  };
  const target = {
    fetch: async () => new Response("", { status: 200 }),
    navigator: { sendBeacon: () => true },
    XMLHttpRequest: { prototype: { open() {}, send() {} } },
    location: { origin: "https://x.com" },
    ReadableStream,
    document,
    MutationObserver: StandInObserver,
    postMessage() {},
    addEventListener: (type, handler) => listeners.set(type, handler),
    removeEventListener: (type) => listeners.delete(type),
    say: (event) => listeners.get("message")(event)
  };
  target.self = target;
  target.window = target;
  const page = vm.createContext(target);
  return {
    page,
    get observing() {
      return observing;
    },
    add(node) {
      attached.push(node);
      if (observing) notify([{ addedNodes: [node], removedNodes: [] }]);
    },
    remove(node) {
      attached.splice(attached.indexOf(node), 1);
      if (observing) notify([{ addedNodes: [], removedNodes: [node] }]);
    },
    loaded() {
      document.readyState = "interactive";
      documentListeners.get("DOMContentLoaded")?.();
    }
  };
}

/** Parses both scripts; the second arrives in two pieces, so its first read can't parse yet. */
function parseStream(page) {
  const first = streamScript(JSON.stringify(FIRST_SCRIPT));
  page.add(first);
  page.remove(first);
  const full = JSON.stringify(SECOND_SCRIPT);
  const second = streamScript(full.slice(0, Math.floor(full.length / 2)));
  page.add(second);
  second.textContent = full;
  page.remove(second);
}

test("each answer in X's request stream is captured once, under X's own operation name", async () => {
  const { installPageAgent } = await importSourceModule("src/page/page-agent.ts");
  const page = loadingPage();
  const events = [];
  const uninstall = installPageAgent(page.page, (event) => events.push(event));
  try {
    parseStream(page);
    const responses = events.filter((event) => event.kind === "graphql").map((event) => event.payload);
    assert.deepEqual(
      responses.map((payload) => payload.operation),
      ["sidebarPaymentsQuery", "viewerQuery", "TweetResultByRestId", "TweetDetail"],
      "the failed and the unfinished requests must not be reported"
    );
    assert.equal(responses[3].url, "https://api.x.com/graphql/tweetDetailQueryId/TweetDetail");
    assert.deepEqual(JSON.parse(responses[3].body), SECOND_SCRIPT[4].result.value);

    page.loaded();
    assert.equal(page.observing, false, "the stream is only watched while the page is parsed");
    page.add(streamScript(JSON.stringify(FIRST_SCRIPT)));
    assert.equal(events.filter((event) => event.kind === "graphql").length, 4);
  } finally {
    uninstall();
  }
});

test("an extension that connects after the stream was parsed still gets every answer", async () => {
  const { installPageAgent, uninstallPageAgent, PAGE_CHANNEL } = await importSourceModule("src/page/page-agent.ts");
  const page = loadingPage();
  const heard = [];
  installPageAgent(page.page);
  try {
    parseStream(page);
    page.page.say({
      source: page.page,
      origin: "https://x.com",
      ports: [{ onmessage: null, start() {}, close() {}, postMessage: (message) => heard.push(message) }],
      data: { channel: PAGE_CHANNEL, kind: "hello", nonce: "nonce-1234567890abcdef" }
    });
    const responses = heard.filter(({ kind }) => kind === "graphql");
    assert.equal(responses.length, 4);
    assert.ok(responses.every(({ payload }) => payload.body.length > 0));
  } finally {
    uninstallPageAgent();
  }
});
