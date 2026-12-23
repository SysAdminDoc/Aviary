import { importSourceModule } from "./helpers/source-import.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

/**
 * A read that fails is not an empty library. These drive the real gateway and stores through a
 * backend that drops messages the way an extension background does when its worker restarts.
 */
const load = async () => ({
  ...(await importSourceModule("src/platform/durable-storage.ts")),
  ...(await importSourceModule("src/platform/storage.ts")),
  ...(await importSourceModule("src/platform/storage-lock.ts")),
  ...(await importSourceModule("src/platform/profile.ts")),
  ...(await importSourceModule("src/features/library/bookmarks.ts")),
  ...(await importSourceModule("src/features/library/archive-import-jobs.ts")),
  ...(await importSourceModule("src/features/export/jobs.ts")),
  ...(await importSourceModule("src/features/export/wacz-signing.ts")),
  ...(await importSourceModule("src/features/core/library-backup.ts")),
  ...(await importSourceModule("src/features/filtering/quick-mute.ts")),
  ...(await importSourceModule("src/features/integrations/usage.ts")),
  ...(await importSourceModule("src/features/integrations/aria2.ts")),
  ...(await importSourceModule("src/features/export/query-discovery.ts")),
  ...(await importSourceModule("src/platform/settings.ts")),
  ...(await importSourceModule("src/platform/storage-value-hash.ts"))
});

const PROBE = "aviary.seenPosts.v1";

/** The browser's own storage. Like the real gateway, `get` answers a failed read with the fallback. */
function legacyStore() {
  const values = new Map();
  return {
    values,
    /** Says which reads fail. */
    fails: () => false,
    async read(key, fallback) {
      if (this.fails(key)) return { value: fallback, ok: false };
      return { value: values.has(key) ? structuredClone(values.get(key)) : fallback, ok: true };
    },
    async get(key, fallback) { return (await this.read(key, fallback)).value; },
    async set(key, value) { values.set(key, structuredClone(value)); },
    async remove(key) { values.delete(key); },
    async keys() { return [...values.keys()]; }
  };
}

/** Keeps the newest operation per key, as the IndexedDB backend does. */
class Backend {
  records = new Map();
  meta = undefined;
  /** How many of the next calls fail. */
  failures = 0;
  /** Keys that fail on their own while the rest of the store works. */
  broken = new Set();
  /** The background answers, and its answer is that the database can't be opened. */
  closed = false;
  hash;

  constructor(hash) { this.hash = hash; }
  #call(key) {
    if (this.closed) throw Object.assign(new Error("IndexedDB could not open"), { code: "durable-storage-closed" });
    if (this.failures > 0) {
      this.failures -= 1;
      throw new Error("The message port closed before a response was received.");
    }
    if (this.broken.has(key)) throw new Error("The value could not be read.");
  }
  async read(key) {
    this.#call(key);
    const record = this.records.get(key);
    if (!record) return { found: false, removed: false };
    const { operationId, operationOrder } = record;
    return {
      found: true,
      ...(record.removed ? { removed: true } : { removed: false, value: structuredClone(record.value) }),
      ...(operationId ? { operation: { operationId, operationOrder } } : {})
    };
  }
  async get(key) {
    const record = await this.read(key);
    return record.found && !record.removed ? record.value : undefined;
  }
  async put(key, value, _fence, operation) {
    this.#call(key);
    this.records.set(key, { value: structuredClone(value), ...operation });
  }
  async remove(key, _fence, operation) {
    this.#call(key);
    this.records.set(key, { removed: true, ...operation });
  }
  async getMeta() { this.#call("meta"); return this.meta; }
  async putMany(entries, meta) {
    this.#call("meta");
    const skipped = [];
    for (const [key, value] of entries) {
      if (this.records.has(key)) skipped.push(key);
      else this.records.set(key, { value: structuredClone(value), operationOrder: 1 });
    }
    this.meta = structuredClone(meta);
    return skipped;
  }
  async stagePendingWrite(write) { this.#call(write.key); }
  async commitPendingWrite(write) {
    this.#call(write.key);
    const current = this.records.get(write.key);
    if (!current || (current.operationOrder ?? 0) < (write.operationOrder ?? 0)) {
      const { operationId, operationOrder } = write;
      this.records.set(write.key, {
        ...(write.kind === "put" ? { value: structuredClone(write.value) } : { removed: true }),
        operationId,
        operationOrder
      });
    }
    return {
      id: write.id,
      key: write.key,
      kind: write.kind,
      valueHash: write.kind === "put" ? await this.hash(write.value) : null
    };
  }
  async estimate() { return {}; }
}

async function library(count = 200) {
  const api = await load();
  const legacy = legacyStore();
  const backend = new Backend(api.hashStorageValue);
  const boot = async () => {
    const gateway = api.createDurableStorageGateway(legacy, { backend, retryDelaysMs: [0, 0], recoverAfterMs: 0 });
    await gateway.initialize([api.BOOKMARKS_KEY, api.CHECKPOINT_KEY, api.SETTINGS_KEY]);
    return gateway;
  };
  const gateway = await boot();
  await gateway.set(api.BOOKMARKS_KEY, {
    entries: Array.from({ length: count }, (_, index) => ({
      id: `bookmark-${index}`,
      tweetId: String(1000 + index),
      handle: "alice",
      text: `saved ${index}`,
      url: null,
      tags: [],
      folder: null,
      remindAt: null,
      notes: `my note ${index}`,
      capturedAt: new Date(1_700_000_000_000 + index).toISOString(),
      updatedAt: new Date(1_700_000_000_000 + index).toISOString(),
      source: "manual",
      sourceOperation: null,
      lastSeenUnavailableAt: null
    }))
  });
  const saved = () => backend.records.get(api.BOOKMARKS_KEY)?.value.entries.length ?? 0;
  /** What the first start after an update looks like: the same library, and no note that it's there. */
  const justUpdated = () => {
    for (const key of [...legacy.values.keys()]) if (key.includes("durable.ready")) legacy.values.delete(key);
  };
  assert.equal(saved(), count);
  return { api, legacy, backend, boot, saved, justUpdated };
}

test("one dropped message during a save keeps the whole library", async () => {
  const { api, backend, boot } = await library();
  const store = new api.BookmarkStore(await boot());
  await store.load();
  backend.failures = 1;
  await store.upsert({ tweetId: "9999", text: "one more" });

  const reloaded = new api.BookmarkStore(await boot());
  await reloaded.load();
  assert.equal(reloaded.size(), 201);
});

test("a save made while the library can't be read is refused, reported, and works later", async () => {
  const { api, legacy, backend, boot, saved } = await library();
  const reported = [];
  api.setStorageErrorSink((key, _error, op) => reported.push(`${op} ${key}`));
  try {
    const gateway = await boot();
    backend.failures = 1_000;
    await assert.rejects(
      api.mutateStored(gateway, api.BOOKMARKS_KEY, { entries: [] }, (stored) => ({ entries: [...stored.entries, { id: "x" }] })),
      { name: "StorageUnreadableError" }
    );
    assert.ok(reported.includes(`write ${api.BOOKMARKS_KEY}`));
    // Reading and then writing by hand is the same mistake, so the gateway refuses it too.
    await gateway.get(api.BOOKMARKS_KEY, { entries: [] });
    await assert.rejects(gateway.set(api.BOOKMARKS_KEY, { entries: [] }), { name: "StorageUnreadableError" });
    assert.equal((legacy.values.get(api.PENDING_WRITES_KEY)?.entries ?? []).length, 0);

    // The same tab, with no reload.
    backend.failures = 0;
    const store = new api.BookmarkStore(gateway);
    await store.upsert({ tweetId: "9999", text: "one more" });
    assert.equal(saved(), 201);
    assert.equal(gateway.getStatus().backend, "indexeddb");
    assert.equal(gateway.getStatus().lastError, null);
  } finally {
    api.setStorageErrorSink(undefined);
  }
});

test("a store that opened during an outage doesn't stay empty", async () => {
  const { api, backend, boot, saved } = await library();
  const gateway = await boot();
  const store = new api.BookmarkStore(gateway);
  backend.failures = 1_000;
  await assert.rejects(store.load(), { name: "StorageUnreadableError" });
  backend.failures = 0;
  await store.load();
  assert.equal(store.size(), 200);
  assert.equal(saved(), 200);
});

test("captured posts survive a page that opens during an outage", async () => {
  const { api, backend, boot } = await library(1);
  const healthy = new api.CheckpointStore(await boot());
  await healthy.start("capture-HomeTimeline", "capture", ["json"], true);
  await healthy.append("capture-HomeTimeline", Array.from({ length: 500 }, (_, index) => ({
    tweetId: String(5000 + index), handle: "alice", displayName: "Alice", text: `post ${index}`,
    capturedAt: "2026-12-20T12:00:00.000Z", surface: "graphql:HomeTimeline", media: [], permalink: null
  })));

  const gateway = await boot();
  const store = new api.CheckpointStore(gateway);
  backend.failures = 1_000;
  await store.load().catch(() => {});
  backend.failures = 0;
  // Capture starts a job it can't see, which used to clear the one on disk.
  await store.open("capture-HomeTimeline", "capture", ["json"], true);
  assert.equal(store.records("capture-HomeTimeline").length, 500);

  const reloaded = new api.CheckpointStore(await boot());
  await reloaded.load();
  assert.equal(reloaded.records("capture-HomeTimeline").length, 500);
});

test("a tab that opened first adds to another tab's capture instead of clearing it", async () => {
  const { api, boot } = await library(1);
  const post = (id) => ({
    tweetId: id, handle: "alice", displayName: "Alice", text: `post ${id}`,
    capturedAt: "2026-12-20T12:00:00.000Z", surface: "graphql:HomeTimeline", media: [], permalink: null
  });
  const early = new api.CheckpointStore(await boot());
  await early.load();
  const other = new api.CheckpointStore(await boot());
  await other.open("capture-HomeTimeline", "capture", ["json"], true);
  await other.append("capture-HomeTimeline", [post("1"), post("2")]);
  await early.open("capture-HomeTimeline", "capture", ["json"], true);
  await early.append("capture-HomeTimeline", [post("3")]);

  const reloaded = new api.CheckpointStore(await boot());
  await reloaded.load();
  assert.deepEqual(reloaded.records("capture-HomeTimeline").map((entry) => entry.tweetId), ["1", "2", "3"]);
});

test("an outage never replaces the signing identity", async () => {
  const { api, backend, boot } = await library(1);
  await new api.WaczSigningKeyStore(await boot()).exportKeypair();
  const before = structuredClone(backend.records.get(api.WACZ_SIGNING_KEY));
  assert.ok(before);
  const gateway = await boot();
  backend.failures = 1_000;
  await assert.rejects(new api.WaczSigningKeyStore(gateway).exportKeypair(), { name: "StorageUnreadableError" });
  backend.failures = 0;
  await boot();
  assert.deepEqual(backend.records.get(api.WACZ_SIGNING_KEY), before);
});

test("a backup is refused while the library can't be read", async () => {
  const { api, backend, boot } = await library();
  const gateway = await boot();
  const profile = { id: "main", label: "Main" };
  backend.failures = 1_000;
  await assert.rejects(api.createLibraryBackup(gateway), { name: "LibraryBackupError", code: "unreadable" });
  await assert.rejects(
    api.createLibraryBackup(gateway, { profiles: [profile], activeProfileId: "main" }),
    { name: "LibraryBackupError", code: "unreadable" }
  );
  backend.failures = 0;
  const { envelope } = await api.createLibraryBackup(gateway);
  assert.equal(envelope.collections.find((entry) => entry.key === api.BOOKMARKS_KEY).count, 200);
});

test("one value that can't be read leaves the rest of the library working", async () => {
  const { api, backend, boot, saved } = await library();
  backend.broken.add(api.CHECKPOINT_KEY);
  const gateway = await boot();
  assert.equal(gateway.getStatus().backend, "indexeddb");
  await new api.BookmarkStore(gateway).upsert({ tweetId: "9999", text: "one more" });
  assert.equal(saved(), 201);
  await assert.rejects(
    api.mutateStored(gateway, api.CHECKPOINT_KEY, { jobs: {}, records: {} }, (stored) => stored),
    { name: "StorageUnreadableError" }
  );
});

test("one waiting change that can't be written doesn't hold back the others", async () => {
  const { api, legacy, backend, boot } = await library();
  const gateway = await boot();
  backend.failures = 1_000;
  await gateway.set("aviary.userNotes.v1", { notes: { alice: "written during the outage" } });
  await gateway.set("aviary.catchUp.v1", { version: 1, entries: [] });
  backend.failures = 0;
  backend.broken.add("aviary.catchUp.v1");

  const next = await boot();
  assert.equal(next.getStatus().backend, "indexeddb");
  assert.deepEqual((await next.get("aviary.userNotes.v1", null)).notes, { alice: "written during the outage" });
  assert.deepEqual(legacy.values.get(api.PENDING_WRITES_KEY).entries.map((entry) => entry.key), ["aviary.catchUp.v1"]);
  assert.equal(next.getStatus().pendingWrites, 1);

  backend.broken.clear();
  const last = await boot();
  assert.equal(last.getStatus().pendingWrites, 0);
  assert.deepEqual(await last.get("aviary.catchUp.v1", null), { version: 1, entries: [] });
});

test("a browser where the database never worked can still save", async () => {
  const api = await load();
  const legacy = legacyStore();
  const backend = new Backend(api.hashStorageValue);
  backend.closed = true;
  const gateway = api.createDurableStorageGateway(legacy, { backend, retryDelaysMs: [], recoverAfterMs: 0 });
  await gateway.initialize([api.BOOKMARKS_KEY]);
  await new api.BookmarkStore(gateway).upsert({ tweetId: "1", text: "first" });
  const again = api.createDurableStorageGateway(legacy, { backend, retryDelaysMs: [], recoverAfterMs: 0 });
  const store = new api.BookmarkStore(again);
  await store.upsert({ tweetId: "2", text: "second" });
  assert.equal(store.size(), 2);
});

test("the first start after an update never saves over a library nobody answered for", async () => {
  const { api, legacy, backend, boot, justUpdated } = await library();
  justUpdated();
  backend.failures = 1_000;
  const gateway = await boot();
  const store = new api.BookmarkStore(gateway);
  await assert.rejects(store.load(), { name: "StorageUnreadableError" });
  await assert.rejects(store.upsert({ tweetId: "9999", text: "one more" }), { name: "StorageUnreadableError" });
  assert.equal((legacy.values.get(api.PENDING_WRITES_KEY)?.entries ?? []).length, 0);

  backend.failures = 0;
  await store.upsert({ tweetId: "9999", text: "one more" });
  const reloaded = new api.BookmarkStore(await boot());
  await reloaded.load();
  assert.equal(reloaded.size(), 201);
});

test("a save made while the database couldn't open never replaces the library found later", async () => {
  const { api, backend, boot, saved, justUpdated } = await library();
  justUpdated();
  backend.closed = true;
  const gateway = await boot();
  await new api.BookmarkStore(gateway).upsert({ tweetId: "9999", text: "one more" });
  await gateway.set("aviary.userNotes.v1", { notes: { alice: "new here" } });

  backend.closed = false;
  const reported = [];
  api.setStorageErrorSink((key) => reported.push(key));
  try {
    const next = await boot();
    assert.equal(saved(), 200);
    assert.ok(reported.includes(api.BOOKMARKS_KEY), "a save that was passed over has to be reported");
    assert.deepEqual((await next.get("aviary.userNotes.v1", null)).notes, { alice: "new here" }, "nothing was there to protect");
    assert.equal(next.getStatus().pendingWrites, 0);
  } finally {
    api.setStorageErrorSink(undefined);
  }
});

test("a save still waiting to go in is shown, and the next save keeps it", async () => {
  const { api, backend, boot } = await library();
  const gateway = await boot();
  const store = new api.BookmarkStore(gateway);
  await store.load();
  // Reads work and writes don't, so the save lands in the journal with the whole library in it.
  backend.put = async () => { throw new Error("The message port closed before a response was received."); };
  await store.upsert({ tweetId: "7777", text: "saved in the outage" });
  delete backend.put;

  const stage = backend.stagePendingWrite;
  backend.stagePendingWrite = async () => { throw new Error("The message port closed before a response was received."); };
  const next = await boot();
  backend.stagePendingWrite = stage;
  assert.equal(next.getStatus().pendingWrites, 1);
  const again = new api.BookmarkStore(next);
  await again.load();
  assert.ok(again.findByTweetId("7777"));
  await again.upsert({ tweetId: "8888", text: "another" });
  assert.equal(next.getStatus().pendingWrites, 0);

  const last = new api.BookmarkStore(await boot());
  await last.load();
  assert.equal(last.size(), 202);
  assert.ok(last.findByTweetId("7777"));
});

const addsToWaitingSave = async (profile) => {
  const { api, backend, boot } = await library();
  const store = async () => {
    const gateway = await boot();
    const opened = new api.BookmarkStore(profile ? api.createProfileStorageGateway(gateway, profile) : gateway);
    await opened.load();
    return opened;
  };
  const here = await store();
  const there = await store();
  // This tab's save lands in the journal. The other tab has never met the outage.
  const put = backend.put;
  backend.put = async () => { throw new Error("The message port closed before a response was received."); };
  await here.upsert({ tweetId: "7777", text: "saved in the outage" });
  delete backend.put;
  assert.equal(backend.put, put);
  await there.upsert({ tweetId: "8888", text: "saved in the other tab" });
  await here.upsert({ tweetId: "9999", text: "saved after it" });

  const last = await store();
  assert.deepEqual(["7777", "8888", "9999"].filter((id) => !last.findByTweetId(id)), []);
  assert.equal(last.size(), profile ? 3 : 203);
};
test("another tab adds to a save that is still waiting", () => addsToWaitingSave(null));
test("another tab adds to a save that is still waiting in a profile", () => addsToWaitingSave("work"));

test("another tab ignores a waiting change made without seeing the library", async () => {
  const { api, backend, boot, justUpdated } = await library();
  const there = new api.BookmarkStore(await boot());
  await there.load();
  justUpdated();
  backend.closed = true;
  const here = await boot();
  await here.set(api.BOOKMARKS_KEY, { entries: [] });
  backend.closed = false;
  await there.upsert({ tweetId: "8888", text: "saved in the other tab" });

  const last = new api.BookmarkStore(await boot());
  await last.load();
  assert.equal(last.size(), 201);
});

test("another tab saves over a waiting change it never read, and the older one stays gone", async () => {
  const { backend, boot, legacy, api } = await library();
  const here = await boot();
  const there = await boot();
  backend.put = async () => { throw new Error("The message port closed before a response was received."); };
  await here.set("aviary.userNotes.v1", { notes: { alice: "older" } });
  delete backend.put;
  await there.set("aviary.userNotes.v1", { notes: { alice: "newer" } });
  assert.equal(legacy.values.has(api.PENDING_WRITES_KEY), false);
  assert.deepEqual((await here.get("aviary.userNotes.v1", null)).notes, { alice: "newer" });
});

test("a tab that saves while part of a capture is waiting keeps every post", async () => {
  const { api, backend, boot } = await library(1);
  const post = (id) => ({
    tweetId: String(id), handle: "alice", displayName: "Alice", text: `post ${id} `.padEnd(400, "text "),
    capturedAt: "2026-12-20T12:00:00.000Z", surface: "graphql:HomeTimeline", media: [], permalink: null
  });
  const here = new api.CheckpointStore(await boot());
  await here.open("capture", "capture", ["json"], true);
  await here.append("capture", Array.from({ length: 400 }, (_, index) => post(5000 + index)));
  const there = new api.CheckpointStore(await boot());
  await there.load();

  // The disk is nearly full: the small index still fits, the part that grew doesn't.
  const { put, commitPendingWrite } = Backend.prototype;
  const full = (key, value) => /\.part\d+\./.test(key) && JSON.stringify(value).length > 1_000;
  backend.put = async function limited(key, value, ...rest) {
    if (full(key, value)) throw new Error("QuotaExceededError");
    return put.call(this, key, value, ...rest);
  };
  backend.commitPendingWrite = async function limited(write) {
    if (write.kind === "put" && full(write.key, write.value)) throw new Error("QuotaExceededError");
    return commitPendingWrite.call(this, write);
  };
  await here.append("capture", [post(6000)]);
  await here.append("capture", [post(6001)]);
  await here.load();
  delete backend.put;
  delete backend.commitPendingWrite;

  await there.append("capture", [post(7000)]);
  for (const stage of ["the next start", "the one after"]) {
    const next = new api.CheckpointStore(await boot());
    await next.load();
    const found = new Set(next.records("capture").map((entry) => entry.tweetId));
    assert.equal(found.size, 403, stage);
    assert.deepEqual(["6000", "6001", "7000"].filter((id) => !found.has(id)), [], stage);
  }
});

/** Everything after `stop` says so fails, as when a tab is closed there. */
function closing(target, stop) {
  return new Proxy(target, {
    get(of, name) {
      const member = Reflect.get(of, name, of);
      if (typeof member !== "function") return member;
      return async (...args) => {
        if (stop.closed) throw new Error("The tab was closed.");
        const result = await member.apply(of, args);
        stop.after?.(name, args[0]);
        return result;
      };
    }
  });
}

test("a save that went in after a waiting one is kept when the waiting one couldn't be cleared", async () => {
  for (const how of ["the look at the journal fails", "the journal can't be written", "the tab closes there"]) {
    const { api, backend, boot, legacy } = await library(1);
    const here = new api.BookmarkStore(await boot());
    await here.load();
    const later = new api.BookmarkStore(await boot());
    await later.load();
    const stop = { closed: false };
    const there = new api.BookmarkStore(
      await (async () => {
        const gateway = api.createDurableStorageGateway(closing(legacy, stop), {
          backend: closing(backend, stop), retryDelaysMs: [0, 0], recoverAfterMs: 0
        });
        await gateway.initialize([api.BOOKMARKS_KEY]);
        return gateway;
      })()
    );
    await there.load();

    backend.put = dropped;
    await here.upsert({ tweetId: "7777", text: "saved in the outage" });
    delete backend.put;

    const { remove } = legacy;
    stop.after = (name, key) => {
      if (name !== "put" || key !== api.BOOKMARKS_KEY) return;
      if (how.startsWith("the look")) legacy.fails = (asked) => asked === api.PENDING_WRITES_KEY;
      if (how.startsWith("the journal")) {
        legacy.remove = async (asked) => {
          if (asked === api.PENDING_WRITES_KEY) throw new Error("The browser's storage is full.");
          return remove.call(legacy, asked);
        };
      }
      if (how.startsWith("the tab")) stop.closed = true;
    };
    await there.upsert({ tweetId: "8888", text: "saved over it" }).catch(() => undefined);
    legacy.fails = () => false;
    legacy.remove = remove;
    assert.equal(legacy.values.get(api.PENDING_WRITES_KEY)?.entries.length, 1, `${how}: the old change is still there`);
    assert.equal(backend.records.get(api.BOOKMARKS_KEY).value.entries.length, 3, how);

    // A tab that was open all along is the next to save.
    await later.upsert({ tweetId: "9999", text: "the next save" });
    const last = new api.BookmarkStore(await boot());
    await last.load();
    assert.deepEqual(["1000", "7777", "8888", "9999"].filter((id) => !last.findByTweetId(id)), [], how);
  }
});

test("the same goes for the part of a capture that was waiting", async () => {
  const { api, backend, boot, legacy } = await library(1);
  const post = (id) => ({
    tweetId: String(id), handle: "alice", displayName: "Alice", text: `post ${id}`,
    capturedAt: "2026-12-20T12:00:00.000Z", surface: "graphql:HomeTimeline", media: [], permalink: null
  });
  const store = async () => {
    const opened = new api.CheckpointStore(await boot());
    await opened.load();
    return opened;
  };
  const here = await store();
  await here.open("capture", "capture", ["json"], true);
  await here.append("capture", [post(6001)]);
  const there = await store();
  const later = await store();
  const part = (key) => /\.part\d+\./.test(key);
  const { put, commitPendingWrite } = Backend.prototype;
  backend.put = async function full(key, ...rest) {
    if (part(key)) throw new Error("QuotaExceededError");
    return put.call(this, key, ...rest);
  };
  backend.commitPendingWrite = async function full(write) {
    if (part(write.key)) throw new Error("QuotaExceededError");
    return commitPendingWrite.call(this, write);
  };
  await here.append("capture", [post(6002)]);
  delete backend.commitPendingWrite;
  // The other tab's part goes in, and then it can't get to the journal until its index is written.
  let missed = false;
  backend.put = async function thenLost(key, ...rest) {
    if (!part(key)) legacy.fails = () => false;
    await put.call(this, key, ...rest);
    if (part(key)) {
      missed = true;
      legacy.fails = (asked) => asked === api.PENDING_WRITES_KEY;
    }
  };
  await there.append("capture", [post(6003)]);
  delete backend.put;
  legacy.fails = () => false;
  assert.equal(missed, true);
  assert.ok(legacy.values.get(api.PENDING_WRITES_KEY)?.entries.some((entry) => part(entry.key)), "the old part is still waiting");

  await later.append("capture", [post(6004)]);
  const last = await store();
  assert.deepEqual(last.records("capture").map((entry) => entry.tweetId), ["6001", "6002", "6003", "6004"]);
});

test("a save outranks the waiting change it was built on, even after the clock was set back", async () => {
  const { api, backend, boot, legacy } = await library(1);
  const gateway = await boot();
  const notes = "aviary.userNotes.v1";
  const hourAhead = (Date.now() + 3_600_000) * 1000;
  legacy.values.set(api.PENDING_WRITES_KEY, {
    schemaVersion: 2,
    entries: [{ id: "waiting", key: notes, kind: "put", value: { notes: { alice: "waiting" } }, operationId: "waiting", operationOrder: hourAhead }]
  });
  const { remove } = legacy;
  legacy.remove = async (key) => {
    if (key === api.PENDING_WRITES_KEY) throw new Error("The browser's storage is full.");
    return remove.call(legacy, key);
  };
  await gateway.set(notes, { notes: { alice: "newer" } });
  legacy.remove = remove;
  assert.ok(backend.records.get(notes).operationOrder > hourAhead);
  assert.deepEqual((await gateway.get(notes, null)).notes, { alice: "newer" });
  assert.deepEqual((await (await boot()).get(notes, null)).notes, { alice: "newer" });
});

test("a change made while the database is out outranks what came before it, even after the clock was set back", async () => {
  const { api, backend, boot, legacy } = await library(1);
  const notes = "aviary.userNotes.v1";
  const hourAhead = (Date.now() + 3_600_000) * 1000;
  const operation = { operationId: "clock-ahead", operationOrder: hourAhead };

  // The older change waits in the journal, and the database is out from the start.
  legacy.values.set(api.PENDING_WRITES_KEY, {
    schemaVersion: 2,
    entries: [{ id: "waiting", key: notes, kind: "put", value: { notes: { alice: "older" } }, ...operation }]
  });
  backend.closed = true;
  const during = await boot();
  assert.deepEqual((await during.get(notes, null)).notes, { alice: "older" });
  await during.set(notes, { notes: { alice: "newer" } });
  assert.deepEqual((await during.get(notes, null)).notes, { alice: "newer" });
  backend.closed = false;
  assert.deepEqual((await (await boot()).get(notes, null)).notes, { alice: "newer" });
  await (await boot()).set(notes, { notes: {} });

  // The older one went into the database, and the outage starts after this tab read it.
  const muted = "aviary.quickMutes.v1";
  backend.records.set(muted, { value: { muted: "older" }, ...operation, operationOrder: hourAhead * 2 });
  const gateway = await boot();
  assert.deepEqual(await gateway.get(muted, null), { muted: "older" });
  backend.closed = true;
  await gateway.set(muted, { muted: "newer" });
  assert.deepEqual(await gateway.get(muted, null), { muted: "newer" });
  backend.closed = false;
  assert.deepEqual(await (await boot()).get(muted, null), { muted: "newer" });
  await gateway.remove(muted);
  assert.equal(await (await boot()).get(muted, null), null);

  // Another tab's change waits, this tab hasn't seen it, and the other tab puts it in the database.
  const pinned = "aviary.readingMarkers.v1";
  backend.closed = true;
  await gateway.set(muted, { muted: "the outage is known by now" });
  const theirs = { value: { pinned: "older" }, operationId: "other-tab", operationOrder: hourAhead * 3 };
  legacy.values.set(api.PENDING_WRITES_KEY, {
    schemaVersion: 2,
    entries: [{ id: "other-tab", key: pinned, kind: "put", ...theirs }]
  });
  await gateway.set(pinned, { pinned: "newer" });
  backend.closed = false;
  backend.records.set(pinned, theirs);
  assert.deepEqual(await (await boot()).get(pinned, null), { pinned: "newer" });
});

test("a part that couldn't be read once doesn't stop captures after it's gone", async () => {
  const { api, backend, boot } = await library(1);
  const post = (id) => ({
    tweetId: String(id), handle: "alice", displayName: "Alice", text: `post ${id}`,
    capturedAt: "2026-12-20T12:00:00.000Z", surface: "graphql:HomeTimeline", media: [], permalink: null
  });
  const here = new api.CheckpointStore(await boot());
  await here.open("capture", "capture", ["json"], true);
  await here.append("capture", [post(6001)]);
  const gateway = await boot();
  backend.broken.add("aviary.export.checkpoints.part0.v1");
  assert.equal((await gateway.read(api.CHECKPOINT_KEY, null)).ok, false);
  backend.broken.clear();
  await here.remove("capture");

  const there = new api.CheckpointStore(gateway);
  await there.open("capture", "capture", ["json"], true);
  await there.append("capture", [post(6002)]);
  const last = new api.CheckpointStore(await boot());
  await last.load();
  assert.deepEqual(last.records("capture").map((entry) => entry.tweetId), ["6002"]);
});

test("clearing something works again as soon as it can be read, and not before", async () => {
  const { api, backend, boot } = await library(1);
  const gateway = await boot();
  const notes = "aviary.userNotes.v1";
  await gateway.set(notes, { notes: { alice: "met in May" } });
  backend.broken.add(notes);
  assert.equal((await gateway.read(notes, null)).ok, false);
  await assert.rejects(api.replaceStored(gateway, notes, { notes: {} }), refused);
  backend.broken.clear();
  // A value that may have been built on the failed read is still refused.
  await assert.rejects(gateway.set(notes, { notes: { bob: "new" } }), refused);
  await api.replaceStored(gateway, notes, { notes: {} });
  assert.deepEqual(backend.records.get(notes).value, { notes: {} });
});

test("an old library that is moved late doesn't replace what another tab saved since", async () => {
  const { backend, boot, legacy } = await library(1);
  const notes = "aviary.userNotes.v1";
  legacy.values.set(notes, { notes: { alice: "from before the update" } });
  // The first tab misses the old copy as it starts, and finds it on a later read.
  legacy.fails = (key) => key === notes;
  const slow = await boot();
  legacy.fails = () => false;
  let saved = false;
  const { read } = legacy;
  legacy.read = async function meanwhile(key, fallback) {
    const found = await read.call(this, key, fallback);
    if (key === notes && !saved) {
      saved = true;
      const other = await boot();
      assert.deepEqual((await other.get(notes, null)).notes, { alice: "from before the update" });
      await other.set(notes, { notes: { alice: "from before the update", bob: "new" } });
    }
    return found;
  };
  const seen = await slow.read(notes, null);
  legacy.read = read;
  assert.equal(saved, true);
  assert.deepEqual(seen, { value: { notes: { alice: "from before the update", bob: "new" } }, ok: true });
  assert.deepEqual(backend.records.get(notes).value.notes, { alice: "from before the update", bob: "new" });
});

const refused = /could not be read|couldn't be read/i;
const dropped = async () => { throw new Error("The message port closed before a response was received."); };

test("no failed look at the journal, whichever one it is, drops what is waiting there", async () => {
  // A save looks before it starts and again as it adds its own entry.
  for (const nth of [0, 1]) {
    const { api, backend, boot, legacy } = await library(3);
    const store = new api.BookmarkStore(await boot());
    await store.load();
    backend.put = dropped;
    backend.stagePendingWrite = dropped;
    await store.upsert({ tweetId: "7777", text: "saved in the outage" });
    const other = await boot();
    let looks = 0;
    legacy.fails = (key) => key === api.PENDING_WRITES_KEY && looks++ === nth;
    await other.set("aviary.userNotes.v1", { notes: { alice: "met in May" } });
    legacy.fails = () => false;
    assert.ok(looks > nth, `look ${nth + 1} happened`);
    delete backend.put;
    delete backend.stagePendingWrite;

    const next = await boot();
    const last = new api.BookmarkStore(next);
    await last.load();
    assert.ok(last.findByTweetId("7777"), `look ${nth + 1}`);
    assert.equal(last.size(), 4, `look ${nth + 1}`);
    assert.deepEqual((await next.get("aviary.userNotes.v1", null))?.notes, { alice: "met in May" }, `look ${nth + 1}`);
  }
});

test("while the journal can't be read a save is refused, and what waits there is kept", async () => {
  const { api, backend, boot, legacy } = await library(3);
  const here = new api.BookmarkStore(await boot());
  await here.load();
  const elsewhere = await boot();
  const there = new api.BookmarkStore(elsewhere);
  await there.load();
  backend.put = dropped;
  await here.upsert({ tweetId: "7777", text: "saved in the outage" });
  delete backend.put;

  legacy.fails = (key) => key === api.PENDING_WRITES_KEY;
  await assert.rejects(there.upsert({ tweetId: "8888", text: "another tab" }), refused);
  await assert.rejects(elsewhere.set("aviary.userNotes.v1", { notes: {} }), refused);
  await assert.rejects(elsewhere.remove(api.BOOKMARKS_KEY), refused);
  assert.equal((await elsewhere.read(api.BOOKMARKS_KEY, null, true)).ok, false);
  const started = await boot();
  assert.equal((await started.read(api.BOOKMARKS_KEY, null, true)).ok, false);
  legacy.fails = () => false;

  await there.upsert({ tweetId: "8888", text: "another tab" });
  const last = new api.BookmarkStore(await boot());
  await last.load();
  assert.equal(last.size(), 5);
  assert.ok(last.findByTweetId("7777"));
});

test("a journal that can't be read during an outage isn't replaced by the next save", async () => {
  const { api, backend, boot, legacy } = await library(3);
  const gateway = await boot();
  backend.put = dropped;
  await gateway.set("aviary.userNotes.v1", { notes: { alice: "met in May" } });
  legacy.fails = (key) => key === api.PENDING_WRITES_KEY;
  const reads = await gateway.read("aviary.userNotes.v1", null);
  assert.equal(reads.ok, false, "what is waiting is newer than the database");
  await assert.rejects(gateway.set("aviary.settings.v1", {}), refused);
  legacy.fails = () => false;
  assert.deepEqual((await gateway.read("aviary.userNotes.v1", null)), { value: { notes: { alice: "met in May" } }, ok: true });
  await gateway.set("aviary.userNotes.v1", { notes: { alice: "met in June" } });
  delete backend.put;
  assert.deepEqual((await (await boot()).get("aviary.userNotes.v1", null)).notes, { alice: "met in June" });
});

test("a waiting save that can't be looked up reads as failed, then as itself", async () => {
  const { api, backend, boot, legacy } = await library(3);
  const NOTES = "aviary.userNotes.v1";
  const gateway = await boot();
  backend.put = dropped;
  await gateway.set(NOTES, { notes: { alice: "met in May" } });
  delete backend.put;
  // Reads work again, and the waiting save still can't go in.
  backend.stagePendingWrite = dropped;
  const next = await boot();
  delete backend.stagePendingWrite;
  assert.equal(next.getStatus().pendingWrites, 1);

  legacy.fails = (key) => key === api.PENDING_WRITES_KEY;
  assert.deepEqual(await next.read(NOTES, null), { value: null, ok: false });
  legacy.fails = () => false;
  assert.deepEqual(await next.read(NOTES, null), { value: { notes: { alice: "met in May" } }, ok: true });
  await next.set(NOTES, { notes: { alice: "met in June" } });
  assert.deepEqual((await (await boot()).get(NOTES, null)).notes, { alice: "met in June" });
});

test("a library still in the browser's storage survives a first start that can't read it", async () => {
  const { api, backend, legacy, boot } = await library(50);
  // As an older release left it: nothing in the database yet.
  legacy.values.clear();
  legacy.values.set(api.BOOKMARKS_KEY, backend.records.get(api.BOOKMARKS_KEY).value);
  backend.records.clear();
  backend.meta = undefined;

  legacy.fails = (key) => key === api.BOOKMARKS_KEY;
  const gateway = await boot();
  assert.deepEqual(await gateway.read(api.BOOKMARKS_KEY, "nothing"), { value: "nothing", ok: false });
  const store = new api.BookmarkStore(gateway);
  await assert.rejects(store.upsert({ tweetId: "9999", text: "new" }), refused);
  await assert.rejects((await boot()).set(api.BOOKMARKS_KEY, { entries: [] }), refused, "nor by a save that never read it");
  assert.ok(legacy.values.has(api.BOOKMARKS_KEY));
  legacy.fails = () => false;

  await store.upsert({ tweetId: "9999", text: "new" });
  const last = new api.BookmarkStore(await boot());
  await last.load();
  assert.equal(last.size(), 51);
});

test("a journal from an old version waits when one of its values can't be read", async () => {
  const { api, legacy, boot } = await library(3);
  const NOTES = "aviary.userNotes.v1";
  legacy.values.set(NOTES, { notes: { alice: "met in May" } });
  legacy.values.set(api.PENDING_WRITES_KEY, [NOTES]);
  legacy.fails = (key) => key === NOTES;
  const during = await boot();
  assert.equal((await during.read(NOTES, null, true)).ok, false);
  legacy.fails = () => false;
  assert.deepEqual((await (await boot()).get(NOTES, null)).notes, { alice: "met in May" });
});

test("a closed database counts as holding data when nobody can say it doesn't", async () => {
  const { api, backend, legacy, boot } = await library(3);
  backend.closed = true;
  legacy.fails = (key) => key.includes("durable.ready");
  const gateway = await boot();
  assert.equal((await gateway.read(api.BOOKMARKS_KEY, null)).ok, false);
});

test("with the database closed, a failed read of the browser's own copy is still a failed read", async () => {
  const { api, backend, legacy, boot, justUpdated } = await library(3);
  justUpdated();
  backend.closed = true;
  const gateway = await boot();
  assert.equal((await gateway.read(api.BOOKMARKS_KEY, null)).ok, true, "nothing says the database holds any");
  legacy.fails = (key) => key === api.BOOKMARKS_KEY;
  assert.equal((await gateway.read(api.BOOKMARKS_KEY, null)).ok, false);
});

test("a failed read of something kept outside the database is reported as failed", async () => {
  const { boot, legacy } = await library(1);
  const gateway = await boot();
  legacy.fails = (key) => key === "aviary.somethingSmall";
  assert.deepEqual(await gateway.read("aviary.somethingSmall", 7), { value: 7, ok: false });
});

test("a tab closed halfway through a save doesn't hide the part another tab has waiting", async () => {
  const { api, backend, legacy, boot } = await library(1);
  const post = (id) => ({
    tweetId: String(id), handle: "alice", displayName: "Alice", text: `post ${id} `.padEnd(400, "text "),
    capturedAt: "2026-12-20T12:00:00.000Z", surface: "graphql:HomeTimeline", media: [], permalink: null
  });
  const open = async (gateway) => new api.CheckpointStore(gateway ?? await boot());
  const one = await open();
  await one.open("capture", "capture", ["json"], true);
  await one.append("capture", [post(1001)]);

  // Tab two closes between its two writes: the part that grew is in, the index isn't.
  let gone = false;
  const closing = (target) => new Proxy(target, {
    get(of, name) {
      const member = Reflect.get(of, name, of);
      if (typeof member !== "function") return member;
      return async (...args) => {
        if (gone) throw new Error("The tab closed.");
        const result = await member.apply(of, args);
        if (name === "put" && /\.part\d+\./.test(args[0])) gone = true;
        return result;
      };
    }
  });
  const dying = api.createDurableStorageGateway(closing(legacy), {
    backend: closing(backend), retryDelaysMs: [0, 0], recoverAfterMs: 0
  });
  await dying.initialize([api.CHECKPOINT_KEY]);
  await (await open(dying)).append("capture", [post(2000)]).catch(() => undefined);
  assert.equal(gone, true, "the part went in");
  const between = await open();
  await between.load();
  assert.deepEqual(between.records("capture").map((entry) => entry.tweetId), ["1001"], "the index still counts one");

  const threeOwn = await boot();
  const three = await open(threeOwn);
  const { put, commitPendingWrite } = Backend.prototype;
  const full = (key, value) => /\.part\d+\./.test(key) && value.items.some((item) => item.tweetId === "6000");
  backend.put = async function limited(key, value, ...rest) {
    if (full(key, value)) throw new Error("QuotaExceededError");
    return put.call(this, key, value, ...rest);
  };
  backend.commitPendingWrite = async function limited(write) {
    if (write.kind === "put" && full(write.key, write.value)) throw new Error("QuotaExceededError");
    return commitPendingWrite.call(this, write);
  };
  await one.append("capture", [post(6000)]);
  delete backend.put;
  delete backend.commitPendingWrite;
  legacy.fails = (key) => key === api.PENDING_WRITES_KEY;
  assert.equal((await threeOwn.read(api.CHECKPOINT_KEY, null)).ok, false, "a part is missing and nobody can say why");
  legacy.fails = () => false;
  await three.append("capture", [post(7000)]);

  for (const stage of ["the next start", "the one after"]) {
    const next = await open();
    await next.load();
    assert.deepEqual(next.records("capture").map((entry) => entry.tweetId), ["1001", "6000", "7000"], stage);
  }
});

test("a part that is shorter than the index says keeps the posts it has", async () => {
  const { api, backend, boot } = await library(1);
  const post = (id) => ({
    tweetId: String(id), handle: "alice", displayName: "Alice", text: `post ${id} `.padEnd(400, "text "),
    capturedAt: "2026-12-20T12:00:00.000Z", surface: "graphql:HomeTimeline", media: [], permalink: null
  });
  const store = new api.CheckpointStore(await boot());
  await store.open("capture", "capture", ["json"], true);
  await store.append("capture", Array.from({ length: 400 }, (_, index) => post(5000 + index)));
  const [key, record] = [...backend.records].filter(([name]) => /\.part\d+\./.test(name)).at(-1);
  const older = structuredClone(record);
  older.value.items.pop();
  backend.records.set(key, older);

  const reported = [];
  api.setStorageErrorSink((name, error) => reported.push(error.message));
  try {
    const next = new api.CheckpointStore(await boot());
    await next.load();
    assert.equal(next.records("capture").length, 399);
    assert.deepEqual([...new Set(reported)], ["1 of 2 saved parts are missing."]);
    await next.append("capture", [post(7000)]);
    reported.length = 0;
    const last = new api.CheckpointStore(await boot());
    await last.load();
    assert.equal(last.records("capture").length, 400);
    assert.deepEqual(reported, [], "what was lost is said once, not at every start");
  } finally {
    api.setStorageErrorSink(undefined);
  }
});

test("a userscript manager that fails to read is not an empty library", async () => {
  const api = await load();
  const manager = new Map();
  let failing = "";
  const names = ["GM_getValue", "GM_setValue", "GM_deleteValue", "GM_listValues"];
  const before = names.map((name) => globalThis[name]);
  globalThis.GM_getValue = (key, fallback) => {
    if (failing && key.includes(failing)) throw new Error("The manager's storage is busy.");
    return manager.has(key) ? structuredClone(manager.get(key)) : fallback;
  };
  globalThis.GM_setValue = (key, value) => { manager.set(key, structuredClone(value)); };
  globalThis.GM_deleteValue = (key) => { manager.delete(key); };
  globalThis.GM_listValues = () => [...manager.keys()];
  const reported = [];
  api.setStorageErrorSink((key, _error, op) => reported.push([key, op]));
  try {
    const open = () => api.createDurableStorageGateway(
      api.createStorageGateway("aviary", { mode: "userscript" }),
      { backend: null, legacyBackend: "userscript-manager" }
    );
    const file = (name) => ({ gid: `gid-${name}`, url: `https://video.twimg.com/${name}.mp4`, filename: `${name}.mp4` });
    const first = new api.Aria2History(open());
    await first.load();
    await first.rememberQueued(file("one"));
    await first.rememberQueued(file("two"));

    failing = "aria2";
    const gateway = open();
    assert.deepEqual(await gateway.read(api.ARIA2_HISTORY_KEY, null), { value: null, ok: false });
    assert.ok(reported.some(([key, op]) => key.includes("aria2") && op === "read"));
    const during = new api.Aria2History(gateway);
    await during.load();
    await during.rememberQueued(file("three"));
    failing = "";
    await during.rememberQueued(file("four"));
    const last = new api.Aria2History(open());
    await last.load();
    assert.deepEqual(
      ["one", "two", "three", "four"].filter((name) => !last.hasUrl(file(name).url)),
      []
    );
  } finally {
    api.setStorageErrorSink(undefined);
    names.forEach((name, index) => {
      if (before[index] === undefined) delete globalThis[name];
      else globalThis[name] = before[index];
    });
  }
});

test("a read that works doesn't vouch for another one that failed", async () => {
  const { api, backend, boot, saved } = await library();
  const gateway = await boot();
  const read = backend.read.bind(backend);
  let failing = 3;
  backend.read = async (key) => {
    if (key === api.BOOKMARKS_KEY && failing-- > 0) throw new Error("The message port closed before a response was received.");
    return read(key);
  };
  const getMeta = backend.getMeta.bind(backend);
  backend.getMeta = async () => {
    await gateway.get(api.BOOKMARKS_KEY, null);
    return getMeta();
  };
  await assert.rejects(
    api.mutateStored(gateway, api.BOOKMARKS_KEY, { entries: [] }, (stored) => ({ entries: [...stored.entries, { id: "x" }] })),
    { name: "StorageUnreadableError" }
  );
  assert.equal(saved(), 200);
});

test("settings that couldn't be read aren't replaced when the database comes back mid-save", async () => {
  const { api, backend, boot } = await library(1);
  const gateway = await boot();
  const stored = api.cloneSettings(api.DEFAULT_SETTINGS);
  stored.filter.rules = ["hide: text contains \"one\"", "hide: text contains \"two\""];
  await gateway.set(api.SETTINGS_KEY, stored);
  const ctx = { settings: api.cloneSettings(api.DEFAULT_SETTINGS), storage: gateway };
  // Three tries at the value and one at the database fail. The write that follows would work.
  backend.failures = 4;
  await assert.rejects(api.applyQuickMuteAddAtomic(ctx, "hide: text contains \"three\""), { name: "StorageUnreadableError" });
  assert.equal(backend.records.get(api.SETTINGS_KEY).value.filter.rules.length, 2);
  await api.applyQuickMuteAddAtomic(ctx, "hide: text contains \"three\"");
  assert.equal(backend.records.get(api.SETTINGS_KEY).value.filter.rules.length, 3);
});

test("a daily AI budget that can't be read blocks the request instead of starting from zero", async () => {
  const { api, backend, boot } = await library(1);
  const gateway = await boot();
  const budget = { maxRequestBytes: 1_000, dailyBytes: 1_000 };
  const first = new api.IntegrationUsageLedger(gateway);
  assert.equal((await first.reserveAi(900, budget)).allowed, true);

  const second = new api.IntegrationUsageLedger(gateway);
  backend.failures = 1_000;
  assert.equal((await second.reserveAi(900, budget)).allowed, false);
  backend.failures = 0;
  assert.equal((await second.reserveAi(900, budget)).allowed, false, "900 of today's 1,000 are already spent");
  assert.equal((await second.reserveAi(50, budget)).allowed, true);
});

test("marking a job as failed never throws, even when the job list can't be read", async () => {
  const { api, backend, boot } = await library(1);
  const store = new api.CheckpointStore(await boot());
  backend.failures = 1_000;
  assert.equal(await store.fail("job-1", new Error("no room")), false);
});

test("a failed read of one post list is passed through profiles", async () => {
  const { api, backend, boot } = await library(1);
  const gateway = await boot();
  const scoped = api.createProfileStorageGateway(gateway, "main");
  await scoped.set(PROBE, { version: 1, seen: ["1"] });
  backend.failures = 1_000;
  assert.deepEqual(await scoped.read(PROBE, null), { value: null, ok: false });
  await assert.rejects(scoped.set(PROBE, { version: 1, seen: [] }), { name: "StorageUnreadableError" });
  backend.failures = 0;
  assert.deepEqual(await scoped.read(PROBE, null), { value: { version: 1, seen: ["1"] }, ok: true });
});

const PEOPLE = [
  { id: "offline-default", label: "Offline library", kind: "offline", createdAt: "2026-01-01T00:00:00.000Z", lastUsedAt: "2026-01-01T00:00:00.000Z" },
  { id: "account-b", label: "Work", kind: "x-account", createdAt: "2026-02-01T00:00:00.000Z", lastUsedAt: "2026-02-01T00:00:00.000Z" }
];

async function twoProfiles() {
  const setup = await library(3);
  const { api, boot } = setup;
  const start = async () => {
    const manager = new api.ProfileManager(await boot());
    await manager.load();
    await manager.legacyDataSettled();
    return manager;
  };
  const gateway = await boot();
  await gateway.set(api.PROFILE_REGISTRY_KEY, { profiles: PEOPLE });
  await gateway.set(api.ACTIVE_PROFILE_KEY, "account-b");
  return { ...setup, start };
}

test("a start that can't read the profile list stays in the profile it was in", async () => {
  const { api, backend, start } = await twoProfiles();
  assert.equal((await start()).activeId, "account-b");
  for (const outage of [{ closed: true }, { failures: 1_000 }]) {
    Object.assign(backend, outage);
    const manager = await start();
    assert.equal(manager.activeKnown, true);
    assert.equal(manager.activeId, "account-b");
    assert.equal(manager.status().activeLabel, "Work");
    Object.assign(backend, { closed: false, failures: 0 });
  }
  backend.broken.add(api.PROFILE_REGISTRY_KEY);
  const listless = await start();
  assert.equal(listless.activeId, "account-b");
  assert.equal(listless.status().activeLabel, "Work");
});

test("switching profiles is remembered for a start that can't read the database", async () => {
  const { backend, start } = await twoProfiles();
  const manager = await start();
  await manager.switchTo("offline-default");
  backend.failures = 1_000;
  assert.equal((await start()).activeId, "offline-default");
});

test("nothing is saved when nobody can say which profile is active", async () => {
  const { api, legacy, backend, start } = await twoProfiles();
  backend.failures = 1_000;
  const manager = await start();
  assert.equal(manager.activeKnown, false);
  const storage = manager.activeStorage();
  assert.deepEqual(await storage.read(api.SETTINGS_KEY, null), { value: null, ok: false });
  backend.failures = 0;
  const before = new Set(backend.records.keys());
  await assert.rejects(storage.set("aviary.retention.maxJobs", 5), { name: "StorageUnreadableError" });
  await assert.rejects(new api.BookmarkStore(storage).upsert({ tweetId: "1", text: "mine" }), { name: "StorageUnreadableError" });
  assert.deepEqual([...backend.records.keys()].filter((key) => !before.has(key)), []);
  assert.equal([...legacy.values.keys()].some((key) => key.includes("offline-default")), false);
  assert.equal(legacy.values.has(api.ACTIVE_PROFILE_COPY_KEY), false, "a guess must not become the remembered profile");
  assert.equal((await start()).activeId, "account-b");
});

test("one profile needs no list to be sure", async () => {
  const { api, backend, boot } = await library(1);
  backend.broken.add(api.ACTIVE_PROFILE_KEY);
  const manager = new api.ProfileManager(await boot());
  await manager.load();
  assert.equal(manager.activeKnown, true);
  assert.equal(manager.activeId, "offline-default");
});

/** A store that says a read failed, then takes writes. `down` is how long the reads fail for. */
function flakyStore(key, value) {
  const store = {
    values: new Map([[key, value]]),
    writes: 0,
    down: true,
    async read(name, fallback) {
      if (store.down) return { value: fallback, ok: false };
      return { value: store.values.has(name) ? structuredClone(store.values.get(name)) : fallback, ok: true };
    },
    async get(name, fallback) { return (await store.read(name, fallback)).value; },
    async set(name, next) { if (name === key) { store.writes += 1; store.values.set(name, structuredClone(next)); } },
    async remove(name) { store.values.delete(name); },
    async keys() { return [...store.values.keys()]; }
  };
  return store;
}

test("the query list isn't written over while it can't be read", async () => {
  const api = await load();
  const known = { queries: { HomeTimeline: "abcdef" }, observedAt: "2026-12-01T00:00:00.000Z" };
  const store = flakyStore(api.QUERY_REGISTRY_KEY, known);
  globalThis.document = {
    querySelectorAll: () => [{ getAttribute: () => "https://x.com/i/api/graphql/ghijkl/UserTweets", textContent: "" }]
  };
  try {
    assert.deepEqual((await api.discoverQueryIds(store)).queries, { UserTweets: "ghijkl" }, "what the page shows still counts");
    assert.equal(store.writes, 0);
    assert.deepEqual(store.values.get(api.QUERY_REGISTRY_KEY), known);

    store.down = false;
    const both = { HomeTimeline: "abcdef", UserTweets: "ghijkl" };
    assert.deepEqual((await api.discoverQueryIds(store)).queries, both);
    assert.deepEqual(store.values.get(api.QUERY_REGISTRY_KEY).queries, both);
  } finally {
    delete globalThis.document;
  }
});

test("the aria2 history isn't written over while it can't be read, and catches up after", async () => {
  const api = await load();
  const file = (name) => ({ gid: `gid-${name}`, url: `https://video.twimg.com/${name}.mp4`, filename: `${name}.mp4` });
  const old = { ...file("old"), status: "complete", queuedAt: "2026-12-01T00:00:00.000Z", completedAt: "2026-12-01T00:01:00.000Z" };
  const store = flakyStore(api.ARIA2_HISTORY_KEY, { entries: [old] });
  const history = new api.Aria2History(store);
  await history.load();
  await history.rememberQueued(file("old"));
  await history.rememberQueued(file("during"));
  assert.ok(history.hasUrl(file("during").url), "a file sent in the outage isn't sent again from this tab");
  assert.equal(store.writes, 0);

  store.down = false;
  await history.rememberQueued(file("after"));
  assert.deepEqual(
    store.values.get(api.ARIA2_HISTORY_KEY).entries.map((entry) => entry.gid),
    ["gid-old", "gid-during", "gid-after"]
  );
  // The same file is on record already, so nothing is written twice.
  const writes = store.writes;
  await history.rememberQueued(file("old"));
  assert.equal(store.writes, writes);
});
