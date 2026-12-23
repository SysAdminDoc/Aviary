import assert from "node:assert/strict";
import { test } from "node:test";

import { importSourceEntry } from "./helpers/source-import.mjs";

const BOOKMARKS_KEY = "aviary.library.bookmarks.v1";
const POST = { tweetId: "1900000000000000021", handle: "alice", text: "about to be deleted" };

/** The storage an extension page really uses: library, gateway, message bridge, IndexedDB. */
async function openLibrary({ profile } = {}) {
  const api = await importSourceEntry([
    "src/extension/durable-storage-api.ts",
    "src/platform/durable-storage.ts",
    "src/platform/profile.ts",
    "src/features/library/bookmarks.ts"
  ]);
  const database = new FakeDatabase();
  const background = new api.IndexedDbStorageBackend(database.factory);
  const client = new api.ExtensionDurableStorageBackend((message) => {
    const sent = structuredClone(message);
    if (!api.isDurableStorageRequest(sent)) throw new Error(`refused ${sent.operation}`);
    return api.handleDurableStorageRequest(sent, background);
  });
  const legacy = new MemoryStorage();
  const gateway = api.createDurableStorageGateway(legacy, { backend: client });
  const storage = profile ? api.createProfileStorageGateway(gateway, profile) : gateway;
  return { api, database, legacy, storage, store: new api.BookmarkStore(storage) };
}

for (const profile of [undefined, "account-a"]) {
  test(`the copy saved before a deletion waits for the disk${profile ? " in a profile" : ""}`, async () => {
    const { database, store } = await openLibrary({ profile });
    const key = profile ? BOOKMARKS_KEY.replace("aviary.", `aviary.profile.${profile}.`) : BOOKMARKS_KEY;

    await store.upsert({ tweetId: "1900000000000000001", text: "an everyday save" });
    assert.deepEqual(database.writes.filter((write) => write.key === key).map((write) => write.durability), ["default"]);

    let release;
    database.holdStrict = new Promise((resolve) => { release = resolve; });
    let result;
    const saving = store.saveCleanupCopy(POST).then((value) => { result = value; });
    await Promise.race([database.sawStrict, saving]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(result, undefined, "the caller may delete the post as soon as this resolves");

    release();
    await saving;
    assert.equal(result, "saved");
    const write = database.writes.filter((entry) => entry.key === key).at(-1);
    assert.equal(write.durability, "strict");
    assert.ok(database.values.get(key).value.entries.some((entry) => entry.tweetId === POST.tweetId));

    await store.upsert({ tweetId: "1900000000000000002", text: "another everyday save" });
    assert.equal(database.writes.filter((entry) => entry.key === key).at(-1).durability, "default");
  });
}

test("a copy the database can't confirm doesn't count as saved", async () => {
  const { database, storage, store, legacy } = await openLibrary();
  await store.load();
  database.failStrict = true;
  assert.equal(await store.saveCleanupCopy(POST), "failed", "the commit failed");
  assert.equal(await store.saveCleanupCopy(POST), "failed", "and the database is still out of use");

  // An everyday write in the same outage is still kept to one side, as before. A strict one isn't.
  await storage.set("aviary.userNotes.v1", { notes: { alice: "kept for later" } });
  await assert.rejects(storage.set("aviary.userNotes.v1", { notes: POST }, undefined, { strict: true }));
  const keptAside = JSON.stringify([...legacy.values]);
  assert.match(keptAside, /kept for later/);
  assert.doesNotMatch(keptAside, /about to be deleted/);
});

test("the database says which save a value came from, so an older one left waiting doesn't win", async () => {
  const { api, storage, legacy, database } = await openLibrary();
  const notes = "aviary.userNotes.v1";
  for (const [ahead, expected] of [[-60_000, "saved later"], [60_000, "still waiting"]]) {
    await storage.set(notes, { notes: { alice: "saved later" } });
    assert.deepEqual(database.values.get(notes).value.notes, { alice: "saved later" });
    const operationId = "waiting-change";
    const operationOrder = (Date.now() + ahead) * 1000;
    legacy.values.set(api.PENDING_WRITES_KEY, {
      schemaVersion: 2,
      entries: [{ id: operationId, key: notes, kind: "put", value: { notes: { alice: "still waiting" } }, operationId, operationOrder }]
    });
    const { value, ok } = await storage.read(notes, null, true);
    assert.equal(ok, true);
    assert.deepEqual(value.notes, { alice: expected });
  }
});

test("the bridge refuses a strict flag it doesn't know", async () => {
  const { api } = await openLibrary();
  const put = { type: api.DURABLE_STORAGE_MESSAGE, operation: "put", key: BOOKMARKS_KEY, value: {} };
  assert.equal(api.isDurableStorageRequest({ ...put, strict: true }), true);
  assert.equal(api.isDurableStorageRequest({ ...put, strict: "yes" }), false);
  assert.equal(api.isDurableStorageRequest({ ...put, operation: "remove", strict: true }), false);
});

class MemoryStorage {
  values = new Map();
  async get(key, fallback) { return this.values.has(key) ? structuredClone(this.values.get(key)) : fallback; }
  async set(key, value) { this.values.set(key, structuredClone(value)); }
  async remove(key) { this.values.delete(key); }
  async keys() { return [...this.values.keys()]; }
}

/** Just enough IndexedDB to see how each write was asked for, and to hold or fail a strict one. */
class FakeDatabase {
  values = new Map();
  writes = [];
  holdStrict = null;
  failStrict = false;
  sawStrict = new Promise((resolve) => { this.noteStrict = resolve; });

  factory = {
    open: () => {
      const request = { result: this };
      setTimeout(() => request.onsuccess?.(), 0);
      return request;
    }
  };

  objectStoreNames = { contains: () => true };
  addEventListener() {}
  close() {}

  transaction(_store, mode, options) {
    const durability = options?.durability ?? "default";
    const staged = new Map();
    let pending = 0;
    let aborted = false;
    const transaction = {
      error: null,
      abort: () => { aborted = true; setTimeout(() => transaction.onabort?.(), 0); },
      objectStore: () => ({
        get: (key) => ask(() => structuredClone(this.values.get(key))),
        getAllKeys: () => ask(() => [...this.values.keys()]),
        put: (record) => { staged.set(record.key, structuredClone(record)); return ask(() => record.key); }
      })
    };
    const ask = (answer) => {
      const request = {};
      pending += 1;
      setTimeout(() => {
        if (aborted) return;
        request.result = answer();
        request.onsuccess?.();
        pending -= 1;
        if (pending === 0) void commit();
      }, 0);
      return request;
    };
    const commit = async () => {
      if (aborted) return;
      if (durability === "strict" && staged.size > 0) {
        this.noteStrict();
        await this.holdStrict;
        if (this.failStrict) {
          transaction.error = new Error("the disk is full");
          transaction.onabort?.();
          return;
        }
      }
      for (const [key, record] of staged) {
        this.values.set(key, record);
        this.writes.push({ key, durability, mode });
      }
      transaction.oncomplete?.();
    };
    return transaction;
  }
}
