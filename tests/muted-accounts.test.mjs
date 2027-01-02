import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";
import { importSourceModule } from "./helpers/source-import.mjs";

/**
 * X has no export for muted accounts, so Aviary keeps the list X shows on its own settings page.
 * The fixture is the response shape of X's MutedAccounts operation with invented ids and handles.
 */
const fixture = JSON.parse(
  await readFile(new URL("./fixtures/muted-accounts-pages.json", import.meta.url), "utf8")
);
const MUTED_URL = "https://x.com/i/api/graphql/Fx0MuTeD/MutedAccounts?variables=%7B%7D";
const HOME_URL = "https://x.com/i/api/graphql/Hm0TiMe/HomeTimeline";
const BLOCKED_URL = "https://x.com/i/api/graphql/Bl0cKeD/BlockedAccountsAll";
const pageBodies = fixture.pages.map((page) => JSON.stringify(page));
const response = (operation, body) => ({ operation, status: 200, body });
const settle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("every muted account in X's list is read, and no other operation's users are", async () => {
  const { extractMutedAccounts } = await importSourceModule("src/platform/muted-accounts.ts");
  const rows = pageBodies.flatMap((body) => extractMutedAccounts(response("MutedAccounts", body)));
  assert.deepEqual(rows, fixture.expected, "both pages, the suspended account by its entry id, no cursors");

  assert.deepEqual(extractMutedAccounts(response("BlockedAccountsAll", JSON.stringify(fixture.other))), []);
  assert.deepEqual(
    extractMutedAccounts(response("HomeTimeline", pageBodies[0])),
    [],
    "the same shape under another operation's name is still not the mute list"
  );
  assert.deepEqual(extractMutedAccounts({ operation: "MutedAccounts", status: 429, body: pageBodies[0] }), []);
  assert.deepEqual(extractMutedAccounts(response("MutedAccounts", "{not json")), []);
});

test("with every other capture off, the page passes on the muted-accounts answer and nothing else", async () => {
  const { installPageAgent, PAGE_CHANNEL } = await importSourceModule("src/page/page-agent.ts");
  const target = fakeWindow(async (url) => {
    const address = String(url);
    const body = address.includes("/MutedAccounts") || address.includes("/HomeTimeline") ? pageBodies[0] : "{}";
    return new Response(body, { status: 200 });
  });
  const events = [];
  const uninstall = installPageAgent(target, (envelope) => events.push(envelope));
  const off = { blockAds: false, blockBeacons: false, captureGraphql: false, captureMediaMetadata: false, forceVideoQuality: false };
  const nonce = "muted-accounts-session-1234";
  try {
    target.postMessage({ channel: PAGE_CHANNEL, kind: "hello", nonce });
    target.postMessage({ channel: PAGE_CHANNEL, kind: "config", nonce, payload: { ...off, captureMutedAccounts: true } });
    await target.fetch(HOME_URL);
    await target.fetch(MUTED_URL);
    await target.fetch(BLOCKED_URL);
    await settle(20);
    assert.deepEqual(
      events.filter((event) => event.kind === "graphql").map((event) => event.payload.operation),
      ["MutedAccounts"]
    );

    target.postMessage({ channel: PAGE_CHANNEL, kind: "config", nonce, payload: off });
    await target.fetch(MUTED_URL);
    await settle(20);
    assert.equal(events.filter((event) => event.kind === "graphql").length, 1, "off means not even that one");
  } finally {
    uninstall();
  }
});

test("the bridge hands over parsed pages only, holds the early ones, and drops them when unwanted", async () => {
  const bodies = new Map([
    ["/MutedAccounts", pageBodies[0]],
    ["/HomeTimeline", pageBodies[1]],
    ["/BlockedAccountsAll", JSON.stringify(fixture.other)]
  ]);
  const target = pageWindow(async (url) => {
    const found = [...bodies].find(([operation]) => String(url).includes(operation));
    return new Response(found?.[1] ?? "{}", { status: 200 });
  });
  await withUserscriptBridge(target, async (bridge) => {
    const seen = [];
    // Opened from the address bar: X answers before the settings are read or anyone listens.
    await target.fetch(MUTED_URL);
    await target.fetch(HOME_URL);
    await target.fetch(BLOCKED_URL);
    await settle(20);
    bridge.configure({ ...config(), captureMutedAccounts: true });
    bridge.onMutedAccounts((rows) => seen.push(rows.map((row) => row.id)));
    assert.deepEqual(seen, [fixture.expected.slice(0, 4).map((row) => row.id)], "only the MutedAccounts page, once");

    bodies.set("/MutedAccounts", pageBodies[1]);
    await target.fetch(MUTED_URL);
    await settle(20);
    assert.deepEqual(seen[1], fixture.expected.slice(4).map((row) => row.id), "the next scroll's page comes live");

    bridge.configure({ ...config(), captureMutedAccounts: false });
    await target.fetch(MUTED_URL);
    await settle(20);
    assert.equal(seen.length, 2, "turned off, nothing more is read");
  });
});

test("two signed-in accounts keep separate lists, export separate CSVs, and clear one at a time", async () => {
  const muted = await importSourceModule("src/features/library/muted-accounts.ts");
  const { extractMutedAccounts } = await importSourceModule("src/platform/muted-accounts.ts");
  const store = new Map();
  const storage = storageFrom(store);
  const handlers = new Set();
  const bridge = {
    onMutedAccounts: (handler) => handlers.add(handler),
    offMutedAccounts: (handler) => handlers.delete(handler)
  };
  const warnings = [];
  const ctx = {
    storage,
    pageBridge: bridge,
    diagnostics: { info() {}, error() {}, warn: (message, details) => warnings.push({ message, details }) }
  };
  let signedIn = "Alice_One";
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      querySelector: (selector) =>
        selector.includes("AppTabBar_Profile_Link") ? { getAttribute: () => `/${signedIn}` } : null
    }
  });
  const deliver = async (body) => {
    const rows = extractMutedAccounts(response("MutedAccounts", body));
    for (const handler of handlers) handler(rows);
    await settle(400);
  };
  try {
    await muted.mutedAccountsFeature.init(ctx);
    await deliver(pageBodies[0]);
    await deliver(pageBodies[1]);
    // The same account again after a rename on X: one row, the newest handle.
    await deliver(JSON.stringify(renamed(fixture.pages[0], "1900000000000000101", "renamed_heron")));
    signedIn = "bob";
    await deliver(pageBodies[1]);

    const stored = store.get(muted.MUTED_ACCOUNTS_KEY);
    assert.equal(stored.version, 1);
    assert.deepEqual(Object.keys(stored.lists).sort(), ["alice_one", "bob"]);
    assert.deepEqual(
      muted.getMutedAccountLists().map(({ handle, count }) => [handle, count]).sort(),
      [["Alice_One", 6], ["bob", 2]]
    );

    const alice = await muted.exportMutedAccounts(storage, "alice_one", "2027-01-01T12:00:00.000Z");
    const bob = await muted.exportMutedAccounts(storage, "BOB", "2027-01-01T12:00:00.000Z");
    assert.equal(alice.filename, "aviary-muted-accounts-alice_one-2027-01-01T12-00-00-000Z.csv");
    const aliceLines = new TextDecoder().decode(alice.data).trimEnd().split("\n");
    const bobLines = new TextDecoder().decode(bob.data).trimEnd().split("\n");
    assert.equal(aliceLines[0], "id,handle,name,captured_at");
    assert.deepEqual(
      aliceLines.slice(1).map((line) => line.split(",").slice(0, 2).join(",")),
      [
        "1900000000000000101,renamed_heron",
        "1900000000000000102,LoudPelican",
        "1900000000000000103,legacy_wren",
        "1900000000000000104,",
        "1900000000000000105,owl_at_noon",
        "1900000000000000106,module_kite"
      ]
    );
    assert.ok(
      aliceLines[2].includes(`"'=SUM(1,2) Pelican, loud"`),
      "a name that looks like a formula or holds a comma stays one plain cell"
    );
    assert.ok(aliceLines[3].includes(`"Wren ""the old shape"""`), "quotes are doubled");
    assert.deepEqual(
      bobLines.slice(1).map((line) => line.split(",")[0]),
      ["1900000000000000105", "1900000000000000106"],
      "the second account's file holds only its own list"
    );

    await muted.clearMutedAccounts(storage, "alice_one");
    assert.deepEqual(Object.keys(store.get(muted.MUTED_ACCOUNTS_KEY).lists), ["bob"]);
    assert.equal(await muted.exportMutedAccounts(storage, "alice_one"), null);
    assert.deepEqual(muted.getMutedAccountLists().map(({ handle }) => handle), ["bob"]);
    assert.deepEqual(warnings, []);
  } finally {
    await muted.mutedAccountsFeature.destroy(ctx);
    if (previousDocument) Object.defineProperty(globalThis, "document", previousDocument);
    else delete globalThis.document;
  }
  assert.equal(handlers.size, 0, "destroy stops listening");
});

test("an account named after an object key keeps its own list, and a full profile says which limit it hit", async () => {
  const muted = await importSourceModule("src/features/library/muted-accounts.ts");
  const row = { id: "101", handle: "someone", name: "Someone" };
  const read = muted.normalizeMutedAccountsStore(
    JSON.parse('{"version":1,"lists":{"__proto__":{"handle":"__proto__","capturedAt":"","entries":[{"id":"7"}]}}}')
  );
  assert.equal(Object.getPrototypeOf(read.lists), Object.prototype, "the store's prototype is untouched");
  assert.deepEqual(Object.keys(read.lists), ["__proto__"]);

  const first = muted.mergeMutedAccounts(muted.emptyMutedAccountsStore(), "constructor", [row], "2027-01-01T00:00:00.000Z");
  assert.equal(first.added, 1);
  assert.deepEqual(first.store.lists.constructor.entries.map((entry) => entry.id), ["101"]);

  const stored = new Map();
  assert.equal(await muted.exportMutedAccounts(storageFrom(stored), "toString"), null, "nothing kept is null, not a crash");

  let full = muted.emptyMutedAccountsStore();
  for (let index = 0; index < muted.MUTED_ACCOUNT_LIST_LIMIT; index += 1) {
    full = muted.mergeMutedAccounts(full, `account${index}`, [row], "2027-01-01T00:00:00.000Z").store;
  }
  const refused = muted.mergeMutedAccounts(full, "valueOf", [row], "2027-01-01T00:00:00.000Z");
  assert.equal(refused.dropped, 1, "a 51st account is refused even when its name is on Object.prototype");
  assert.equal(refused.limit, muted.MUTED_ACCOUNT_LIST_LIMIT);
});

test("the library backup carries the muted lists as their own section and restores them whole", async () => {
  const { createLibraryBackup, parseLibraryBackup, restoreLibraryBackup, LIBRARY_BACKUP_COLLECTIONS } =
    await importSourceModule("src/features/core/library-backup.ts");
  const muted = await importSourceModule("src/features/library/muted-accounts.ts");
  const { extractMutedAccounts } = await importSourceModule("src/platform/muted-accounts.ts");
  const rows = pageBodies.flatMap((body) => extractMutedAccounts(response("MutedAccounts", body)));
  const lists = muted.mergeMutedAccounts(muted.emptyMutedAccountsStore(), "Alice_One", rows, "2027-01-01T00:00:00.000Z").store;
  const value = muted.mergeMutedAccounts(lists, "bob", rows.slice(0, 2), "2027-01-01T01:00:00.000Z").store;
  assert.ok(LIBRARY_BACKUP_COLLECTIONS.some((entry) => entry.key === muted.MUTED_ACCOUNTS_KEY && entry.label === "Muted accounts"));

  const source = new Map([[muted.MUTED_ACCOUNTS_KEY, value]]);
  const { artifact } = await createLibraryBackup(storageFrom(source), {
    selectedKeys: [muted.MUTED_ACCOUNTS_KEY],
    profile: { id: "offline-1", label: "Offline library" },
    createdAt: "2027-01-01T02:00:00.000Z"
  });
  const text = new TextDecoder().decode(artifact.data);
  const section = parseLibraryBackup(text).collections.find((entry) => entry.key === muted.MUTED_ACCOUNTS_KEY);
  assert.equal(section.present, true);
  assert.equal(section.count, 8, "counted by the accounts in every list");

  const target = new Map();
  const restored = await restoreLibraryBackup(storageFrom(target), text, { profileId: "offline-1" });
  assert.equal(restored.applied, true);
  assert.deepEqual(target.get(muted.MUTED_ACCOUNTS_KEY), value);
  assert.deepEqual(muted.normalizeMutedAccountsStore(target.get(muted.MUTED_ACCOUNTS_KEY)), value);
});

function renamed(page, id, handle) {
  const copy = structuredClone(page);
  for (const entry of copy.data.viewer.muting_timeline.timeline.instructions[1].entries) {
    const user = entry.content.itemContent?.user_results?.result;
    if (user?.rest_id === id) user.core.screen_name = handle;
  }
  return copy;
}

function storageFrom(store) {
  return {
    async get(key, fallback) {
      return store.has(key) ? store.get(key) : fallback;
    },
    async set(key, value) {
      store.set(key, value);
    },
    async remove(key) {
      store.delete(key);
    }
  };
}

function config() {
  return { blockAds: false, blockBeacons: false, captureGraphql: false, captureMediaMetadata: false, forceVideoQuality: false };
}

function fakeWindow(fetchImpl) {
  const listeners = new Map();
  const target = {
    fetch: fetchImpl,
    navigator: { sendBeacon: () => true },
    XMLHttpRequest: { prototype: { open() {}, send() {} } },
    location: { origin: "https://x.com" },
    postMessage(message) {
      for (const handler of listeners.get("message") ?? []) handler({ data: message });
    },
    addEventListener(type, handler) {
      listeners.set(type, [...(listeners.get(type) ?? []), handler]);
    },
    removeEventListener(type, handler) {
      listeners.set(type, (listeners.get(type) ?? []).filter((entry) => entry !== handler));
    }
  };
  return target;
}

function pageWindow(fetchImpl) {
  const target = {
    fetch: fetchImpl,
    navigator: { sendBeacon: () => true },
    XMLHttpRequest: { prototype: { open() {}, send() {} } },
    location: { origin: "https://x.com" },
    ReadableStream,
    postMessage() {},
    addEventListener() {},
    removeEventListener() {}
  };
  target.self = target;
  target.window = target;
  return vm.createContext(target);
}

async function withUserscriptBridge(target, run) {
  const { createPageBridge } = await importSourceModule("src/platform/page-bridge.ts");
  const previousUnsafe = Object.getOwnPropertyDescriptor(globalThis, "unsafeWindow");
  const previousLocation = Object.getOwnPropertyDescriptor(globalThis, "location");
  Object.defineProperty(globalThis, "unsafeWindow", { value: target, configurable: true });
  Object.defineProperty(globalThis, "location", { value: { origin: "https://x.com" }, configurable: true });
  const bridge = createPageBridge({ source: "userscript", diagnostics: { info() {}, error() {}, warn() {} } });
  try {
    await run(bridge);
  } finally {
    bridge.destroy();
    for (const [name, previous] of [["unsafeWindow", previousUnsafe], ["location", previousLocation]]) {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else delete globalThis[name];
    }
  }
}
