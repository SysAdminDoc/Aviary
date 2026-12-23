import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { ExtensionStorageFenceAuthority } from "../src/extension/storage-fence.ts";
import {
  ExtensionDurableStorageBackend,
  handleDurableStorageRequest,
  isDurableStorageRequest,
  migrateLegacyHostDurableStorage
} from "../src/extension/durable-storage-api.ts";
import {
  DURABLE_META_KEY,
  DurableStorageGateway,
  IndexedDbStorageBackend
} from "../src/platform/durable-storage.ts";
import { createProfileStorageGateway } from "../src/platform/profile.ts";
import { resolveFencedValue } from "../src/platform/storage-fence-records.ts";
import { withStorageFenceContext } from "../src/platform/storage-fence.ts";
import { hashStorageValue } from "../src/platform/storage-value-hash.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function memoryExtensionLocal() {
  const map = new Map();
  return {
    map,
    async get(keys) {
      if (keys === null || keys === undefined) return Object.fromEntries(map.entries());
      const list = Array.isArray(keys) ? keys : typeof keys === "string" ? [keys] : Object.keys(keys);
      const out = {};
      for (const key of list) {
        if (map.has(key)) out[key] = map.get(key);
      }
      return out;
    },
    async set(items) {
      for (const [k, v] of Object.entries(items)) map.set(k, structuredClone(v));
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const key of list) map.delete(key);
    },
    async getKeys() {
      return [...map.keys()];
    }
  };
}

function memoryDurableBackend() {
  const records = new Map();
  return {
    records,
    async get(key) {
      const entry = records.get(key);
      return entry && !entry.removed ? structuredClone(entry.value) : undefined;
    },
    async read(key) {
      const entry = records.get(key);
      if (!entry) return { found: false, removed: false };
      return entry.removed
        ? { found: true, removed: true }
        : { found: true, removed: false, value: structuredClone(entry.value) };
    },
    async put(key, value) {
      records.set(key, { value: structuredClone(value), removed: false });
    },
    async remove(key) {
      records.set(key, { value: null, removed: true });
    },
    async getMeta() {
      return this.get(DURABLE_META_KEY);
    },
    async putMany(entries, meta) {
      for (const [key, value] of entries) {
        records.set(key, { value: structuredClone(value), removed: false });
      }
      records.set(DURABLE_META_KEY, { value: structuredClone(meta), removed: false });
    },
    async stagePendingWrite() {},
    async commitPendingWrite() {
      return { key: "", kind: "put", applied: true, valueHash: null, operationId: "op", operationOrder: 1, committedAt: Date.now() };
    },
    async estimate() {
      return { usageBytes: null, quotaBytes: null };
    },
    async ensurePersisted() {
      return "unknown";
    }
  };
}

test("renewed storage fence commits with the authoritative renewed expiresAt (F381)", async () => {
  const local = memoryExtensionLocal();
  const authority = new ExtensionStorageFenceAuthority(local, async () => "session-1");
  const now = Date.now();
  const initialFence = {
    version: 1,
    name: "aviary.test.key.v1",
    owner: "tab-1",
    generation: 1,
    expiresAt: now + 5_000
  };

  const acquired = await authority.handle({ type: "AVIARY_STORAGE_FENCE", version: 1, operation: "acquire", fence: initialFence });
  assert.equal(acquired.ok, true);
  const liveFence = acquired.result;

  // First write under initial lease.
  const firstWrite = await authority.handle({
    type: "AVIARY_STORAGE_FENCE",
    version: 1,
    operation: "set",
    key: "aviary.test.key.v1",
    value: { step: 1 },
    fence: liveFence
  });
  assert.equal(firstWrite.ok, true);

  // Renew lease forward, then submit a second write carrying a stale expiresAt (< Date.now()).
  const renewedFence = { ...liveFence, expiresAt: now + 60_000 };
  const renewed = await authority.handle({ type: "AVIARY_STORAGE_FENCE", version: 1, operation: "renew", fence: renewedFence });
  assert.equal(renewed.ok, true);

  const staleRequestFence = { ...liveFence, expiresAt: now - 1_000 };
  const secondWrite = await authority.handle({
    type: "AVIARY_STORAGE_FENCE",
    version: 1,
    operation: "set",
    key: "aviary.test.key.v1",
    value: { step: 2 },
    fence: staleRequestFence
  });
  assert.equal(secondWrite.ok, true);

  const all = await local.get(null);
  const resolved = resolveFencedValue(all, "aviary.test.key.v1", null);
  assert.deepEqual(resolved, { found: true, value: { step: 2 } }, "renewed write must not revert to the earlier committed value");
});

test("profile storage gateway infers active fence from unscoped key when fence arg is omitted (F382)", async () => {
  const seenFences = [];
  const base = {
    async get(_k, fallback) {
      return fallback;
    },
    async set(key, _value, fence) {
      seenFences.push({ op: "set", key, fence });
    },
    async remove(key, fence) {
      seenFences.push({ op: "remove", key, fence });
    }
  };
  const profileStorage = createProfileStorageGateway(base, "offline-default");
  const activeFence = {
    version: 1,
    name: "aviary.aviary.integrations.usage.v1",
    owner: "tab-1",
    generation: 1,
    expiresAt: Date.now() + 30_000
  };

  await withStorageFenceContext(activeFence, "aviary.integrations.usage.v1", false, async () => {
    await profileStorage.set("aviary.integrations.usage.v1", { count: 1 });
    await profileStorage.remove("aviary.integrations.usage.v1");
  });

  assert.equal(seenFences.length, 2);
  assert.equal(seenFences[0].key, "aviary.profile.offline-default.integrations.usage.v1");
  assert.deepEqual(seenFences[0].fence, activeFence);
  assert.deepEqual(seenFences[1].fence, activeFence);
});

test("legacy host migration preserves newer shared DB entries and skips removed tombstones (F383)", async () => {
  const backend = memoryDurableBackend();
  await backend.put("aviary.settings.v1", { version: "newer-shared" });
  await backend.remove("aviary.deleted.v1");

  const staleSettingsHash = await hashStorageValue({ version: "older-host" });
  const missingKeyHash = await hashStorageValue({ migrated: true });
  const deletedKeyHash = await hashStorageValue({ resurrectMe: true });

  const response = await handleDurableStorageRequest(
    {
      type: "AVIARY_DURABLE_STORAGE",
      operation: "migrate-host",
      entries: [
        { key: "aviary.settings.v1", value: { version: "older-host" }, hash: staleSettingsHash },
        { key: "aviary.missing.v1", value: { migrated: true }, hash: missingKeyHash },
        { key: "aviary.deleted.v1", value: { resurrectMe: true }, hash: deletedKeyHash }
      ]
    },
    backend
  );
  assert.equal(response.ok, true);
  assert.deepEqual(await backend.get("aviary.settings.v1"), { version: "newer-shared" });
  assert.deepEqual(await backend.get("aviary.missing.v1"), { migrated: true });
  assert.deepEqual(await backend.read("aviary.deleted.v1"), { found: true, removed: true });

  // Also test tombstone skipping + __aviary_meta__ migration into a fresh shared DB.
  const freshBackend = memoryDurableBackend();
  const hostRecords = [
    {
      key: DURABLE_META_KEY,
      value: { schemaVersion: 1, migratedKeys: [], migratedAt: "2026-01-01T00:00:00.000Z" },
      updatedAt: "2026-01-01T00:00:00.000Z"
    },
    { key: "aviary.live.v1", value: { ok: 1 }, updatedAt: "2026-01-01T00:00:00.000Z" },
    { key: "aviary.tombstone.v1", value: null, updatedAt: "2026-01-01T00:00:00.000Z", removed: true }
  ];
  const migratedBatches = [];
  const sendMessage = async (message) => {
    assert.equal(isDurableStorageRequest(message), true);
    if (message.operation === "migrate-host") {
      migratedBatches.push(...message.entries);
    }
    return handleDurableStorageRequest(message, freshBackend);
  };
  let deleted = false;
  const fakeIdb = {
    async databases() {
      return deleted ? [] : [{ name: "aviary.durable.v1", version: 1 }];
    },
    open() {
      const req = { result: null, onsuccess: null, onerror: null, onupgradeneeded: null };
      queueMicrotask(() => {
        req.result = {
          version: 1,
          objectStoreNames: { contains: (name) => name === "values" },
          close() {},
          transaction() {
            return {
              objectStore() {
                return {
                  getAll() {
                    const getReq = { result: hostRecords, onsuccess: null, onerror: null };
                    queueMicrotask(() => getReq.onsuccess?.());
                    return getReq;
                  }
                };
              }
            };
          }
        };
        req.onsuccess?.();
      });
      return req;
    },
    deleteDatabase() {
      deleted = true;
      const req = { onsuccess: null, onerror: null, onblocked: null };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    }
  };

  const extBackend = new ExtensionDurableStorageBackend(sendMessage);
  await migrateLegacyHostDurableStorage(extBackend, fakeIdb);
  assert.deepEqual([...new Set(migratedBatches.map((e) => e.key))], [DURABLE_META_KEY, "aviary.live.v1"]);
  assert.deepEqual(await freshBackend.get("aviary.live.v1"), { ok: 1 });
  assert.deepEqual(await freshBackend.read("aviary.tombstone.v1"), { found: false, removed: false });
});

test("DurableStorageGateway.initialize chunks >64 keys across extension put-many IPC limit (F390)", async () => {
  const backend = memoryDurableBackend();
  let putManyCalls = 0;
  const sendMessage = async (message) => {
    assert.equal(isDurableStorageRequest(message), true, "every IPC message must satisfy 64-entry cap");
    if (message.operation === "put-many") {
      putManyCalls += 1;
      assert.ok(message.entries.length <= 64);
    }
    return handleDurableStorageRequest(message, backend);
  };
  const legacyMap = new Map();
  for (let i = 0; i < 80; i += 1) {
    legacyMap.set(`aviary.profile.p${Math.floor(i / 20)}.store${i}.v1`, { index: i });
  }
  const legacy = {
    async get(key, fallback) {
      return legacyMap.has(key) ? legacyMap.get(key) : fallback;
    },
    async set(key, value) {
      legacyMap.set(key, value);
    },
    async remove(key) {
      legacyMap.delete(key);
    },
    async keys() {
      return [...legacyMap.keys()];
    }
  };

  const gateway = new DurableStorageGateway(legacy, new ExtensionDurableStorageBackend(sendMessage));
  const status = await gateway.initialize([]);
  assert.equal(status.backend, "indexeddb");
  assert.equal(status.lastError, null);
  assert.equal(putManyCalls, 2);
  // Every value moved. What stays is the note that the database has worked here.
  assert.deepEqual([...legacyMap.keys()], ["aviary.durable.ready"]);
  assert.deepEqual(await backend.get("aviary.profile.p3.store79.v1"), { index: 79 });
});

test("DurableStorageGateway awaits in-flight initialize and IndexedDbStorageBackend recovers after error/onclose (F414)", async () => {
  const backend = memoryDurableBackend();
  let releaseMeta = null;
  const metaStarted = new Promise((resolve) => {
    const origGetMeta = backend.getMeta.bind(backend);
    backend.getMeta = async () => {
      resolve();
      await new Promise((r) => {
        releaseMeta = r;
      });
      return origGetMeta();
    };
  });
  const legacyMap = new Map([["aviary.notes.v1", { note: "hello" }]]);
  const legacy = {
    async get(key, fallback) {
      return legacyMap.has(key) ? legacyMap.get(key) : fallback;
    },
    async set(key, value) {
      legacyMap.set(key, value);
    },
    async remove(key) {
      legacyMap.delete(key);
    },
    async keys() {
      return [...legacyMap.keys()];
    }
  };
  const gateway = new DurableStorageGateway(legacy, backend);
  const initPromise = gateway.initialize(["aviary.notes.v1"]);
  await metaStarted;

  let readSettled = false;
  const concurrentRead = gateway.get("aviary.notes.v1", null).then((v) => {
    readSettled = true;
    return v;
  });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(readSettled, false, "concurrent get() must await in-flight initialize()");
  releaseMeta();
  await initPromise;
  assert.deepEqual(await concurrentRead, { note: "hello" });

  // IndexedDbStorageBackend: fail first open, succeed second open, simulate onclose, succeed third open.
  let openCount = 0;
  let lastDb = null;
  const factory = {
    open() {
      openCount += 1;
      const attempt = openCount;
      const req = { result: null, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
      queueMicrotask(() => {
        if (attempt === 1) {
          req.error = new Error("transient open failure");
          req.onerror?.();
          return;
        }
        const db = {
          onclose: null,
          onversionchange: null,
          close() {},
          transaction() {
            return {
              objectStore() {
                return {
                  get() {
                    const getReq = { result: { key: "k", value: attempt, updatedAt: "" }, onsuccess: null, onerror: null };
                    queueMicrotask(() => getReq.onsuccess?.());
                    return getReq;
                  }
                };
              }
            };
          }
        };
        lastDb = db;
        req.result = db;
        req.onsuccess?.();
      });
      return req;
    }
  };
  const idbBackend = new IndexedDbStorageBackend(factory);
  await assert.rejects(() => idbBackend.get("k"), /transient open failure/);
  assert.equal(await idbBackend.get("k"), 2, "must reopen after initial failure");
  lastDb.onclose();
  assert.equal(await idbBackend.get("k"), 3, "must reopen after db.onclose");
});

test("extension-background shares a single browserSessionSource across fence and lock-register authorities (F415)", async () => {
  const source = await readFile(path.join(root, "src/entrypoints/extension-background.ts"), "utf8");
  assert.match(source, /const\s+sharedBrowserSession\s*=\s*browserSessionSource\(\)/);
  assert.match(source, /new ExtensionStorageFenceAuthority\(undefined,\s*sharedBrowserSession\)/);
  assert.match(source, /new StorageLockRegisterAuthority\(undefined,\s*sharedBrowserSession\)/);
});
