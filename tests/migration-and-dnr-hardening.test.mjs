import assert from "node:assert/strict";
import { test } from "node:test";
import { importSourceModule } from "./helpers/source-import.mjs";

test("concurrent first-boot durable storage initialization serializes migration and preserves newer values", async () => {
  const { createDurableStorageGateway } = await importSourceModule("src/platform/durable-storage.ts");

  const sharedLegacyMap = new Map([
    ["aviary.library.bookmarks.v1", { entries: [{ id: "legacy-1" }] }]
  ]);
  const legacy = {
    async get(key, fallback) {
      return sharedLegacyMap.has(key) ? structuredClone(sharedLegacyMap.get(key)) : fallback;
    },
    async set(key, value) {
      sharedLegacyMap.set(key, structuredClone(value));
    },
    async remove(key) {
      sharedLegacyMap.delete(key);
    },
    async keys() {
      return [...sharedLegacyMap.keys()];
    }
  };

  let putManyCalls = 0;
  let activePutMany = 0;
  let maxConcurrentPutMany = 0;
  const backendMap = new Map();
  let meta = undefined;
  const backend = {
    async get(key) {
      return backendMap.has(key) ? structuredClone(backendMap.get(key)) : undefined;
    },
    async read(key) {
      if (!backendMap.has(key)) return { found: false, removed: false };
      return { found: true, removed: false, value: structuredClone(backendMap.get(key)) };
    },
    async put(key, value) {
      backendMap.set(key, structuredClone(value));
    },
    async remove(key) {
      backendMap.delete(key);
    },
    async getMeta() {
      return meta ? structuredClone(meta) : undefined;
    },
    async putMany(entries, nextMeta) {
      putManyCalls += 1;
      activePutMany += 1;
      maxConcurrentPutMany = Math.max(maxConcurrentPutMany, activePutMany);
      await new Promise((r) => setTimeout(r, 25));
      for (const [k, v] of entries) {
        if (!backendMap.has(k)) backendMap.set(k, structuredClone(v));
      }
      meta = structuredClone(nextMeta);
      activePutMany -= 1;
    },
    async stagePendingWrite() {},
    async commitPendingWrite(w) {
      return { id: w.id, key: w.key, kind: w.kind, valueHash: null };
    },
    async estimate() {
      return {};
    }
  };

  const tabA = createDurableStorageGateway(legacy, { backend });
  const tabB = createDurableStorageGateway(legacy, { backend });
  await Promise.all([
    tabA.initialize(["aviary.library.bookmarks.v1"]),
    tabB.initialize(["aviary.library.bookmarks.v1"])
  ]);

  assert.equal(maxConcurrentPutMany, 1, "first-boot migration must not overlap putMany across tabs");
  assert.equal(putManyCalls, 1, "second tab should see completed migration marker and skip redundant putMany");
  assert.deepEqual(backendMap.get("aviary.library.bookmarks.v1"), { entries: [{ id: "legacy-1" }] });
});

test("background migrate-host messages serialize across concurrent tabs without clobbering meta or keys", async () => {
  const { handleDurableStorageRequest, DURABLE_STORAGE_MESSAGE } = await importSourceModule(
    "src/extension/durable-storage-api.ts"
  );
  const { hashStorageValue } = await importSourceModule("src/platform/storage-value-hash.ts");

  const values = new Map();
  let meta = undefined;
  let activeImports = 0;
  let maxConcurrent = 0;
  const backend = {
    async get(key) {
      return values.has(key) ? structuredClone(values.get(key)) : undefined;
    },
    async read(key) {
      if (!values.has(key)) return { found: false, removed: false };
      return { found: true, removed: false, value: structuredClone(values.get(key)) };
    },
    async put(key, value) {
      values.set(key, structuredClone(value));
    },
    async remove(key) {
      values.delete(key);
    },
    async getMeta() {
      return meta ? structuredClone(meta) : undefined;
    },
    async putMany(entries, nextMeta) {
      activeImports += 1;
      maxConcurrent = Math.max(maxConcurrent, activeImports);
      await new Promise((r) => setTimeout(r, 20));
      for (const [k, v] of entries) {
        if (!values.has(k)) values.set(k, structuredClone(v));
      }
      meta = structuredClone(nextMeta);
      activeImports -= 1;
    },
    async stagePendingWrite() {},
    async commitPendingWrite(w) {
      return { id: w.id, key: w.key, kind: w.kind, valueHash: null };
    },
    async estimate() {
      return {};
    }
  };

  const entryA = { key: "aviary.settings.v1", value: { a: 1 }, hash: await hashStorageValue({ a: 1 }) };
  const entryB = { key: "aviary.settings.v1", value: { a: 2 }, hash: await hashStorageValue({ a: 2 }) };
  const entryC = { key: "aviary.userNotes.v1", value: { u: "hi" }, hash: await hashStorageValue({ u: "hi" }) };
  const metaEntry = {
    key: "__aviary_meta__",
    value: { schemaVersion: 1, migratedKeys: ["aviary.settings.v1"], migratedAt: "2026-12-21T00:00:00.000Z" },
    hash: await hashStorageValue({ schemaVersion: 1, migratedKeys: ["aviary.settings.v1"], migratedAt: "2026-12-21T00:00:00.000Z" })
  };

  const [res1, res2] = await Promise.all([
    handleDurableStorageRequest(
      { type: DURABLE_STORAGE_MESSAGE, operation: "migrate-host", entries: [entryA, metaEntry] },
      backend
    ),
    handleDurableStorageRequest(
      { type: DURABLE_STORAGE_MESSAGE, operation: "migrate-host", entries: [entryB, entryC, metaEntry] },
      backend
    )
  ]);

  assert.equal(res1.ok, true);
  assert.equal(res2.ok, true);
  assert.equal(maxConcurrent, 1, "background migrate-host calls must serialize");
  assert.deepEqual(values.get("aviary.settings.v1"), { a: 1 }, "first committed migration value must be preserved");
  assert.deepEqual(values.get("aviary.userNotes.v1"), { u: "hi" });
  assert.deepEqual(meta.migratedKeys, ["aviary.settings.v1", "aviary.userNotes.v1"]);
});

test("DNR session rules for tab 0 and tab 1 do not collide and clear independently", async () => {
  const mod = await importSourceModule("src/extension/ad-rule.ts");
  const state = new Map();
  const api = {
    declarativeNetRequest: {
      async updateSessionRules(options) {
        for (const id of options.removeRuleIds ?? []) state.delete(id);
        for (const rule of options.addRules ?? []) state.set(rule.id, rule);
      },
      async getSessionRules() {
        return [...state.values()];
      }
    }
  };

  await mod.syncSessionAdRule(api, 0, true);
  await mod.syncSessionAdRule(api, 1, true);
  assert.equal(state.size, 2, "tab 0 and tab 1 must hold distinct session rules");
  assert.equal(state.has(mod.AD_LOGGER_SESSION_RULE_ID_MAX), true);
  assert.equal(state.has(1), true);

  await mod.clearSessionAdRule(api, 0);
  assert.equal(state.size, 1, "clearing tab 0 must leave tab 1 rule intact");
  assert.equal(state.has(1), true);
});

test("lazy DurableStorageGateway initialization inside withExclusiveStorageGate does not deadlock", async () => {
  const { createDurableStorageGateway } = await importSourceModule("src/platform/durable-storage.ts");
  const { withExclusiveStorageGate } = await importSourceModule("src/platform/storage-lock.ts");

  const legacyMap = new Map([["aviary.settings.v1", { theme: "noir" }]]);
  const legacy = {
    async get(key, fb) { return legacyMap.has(key) ? structuredClone(legacyMap.get(key)) : fb; },
    async set(key, value) { legacyMap.set(key, structuredClone(value)); },
    async remove(key) { legacyMap.delete(key); },
    async keys() { return [...legacyMap.keys()]; }
  };
  const backendMap = new Map();
  let meta;
  const backend = {
    async get(key) { return backendMap.get(key); },
    async read(key) { return backendMap.has(key) ? { found: true, removed: false, value: backendMap.get(key) } : { found: false, removed: false }; },
    async put(key, value) { backendMap.set(key, structuredClone(value)); },
    async remove(key) { backendMap.delete(key); },
    async getMeta() { return meta; },
    async putMany(entries, nextMeta) {
      const skipped = [];
      for (const [k, v] of entries) {
        if (backendMap.has(k)) skipped.push(k);
        else backendMap.set(k, structuredClone(v));
      }
      meta = structuredClone(nextMeta);
      return skipped;
    },
    async stagePendingWrite() {},
    async commitPendingWrite(w) { return { id: w.id, key: w.key, kind: w.kind, valueHash: null }; },
    async estimate() { return {}; }
  };

  const gateway = createDurableStorageGateway(legacy, { backend });
  const value = await withExclusiveStorageGate(async () => gateway.get("aviary.settings.v1", null));
  assert.deepEqual(value, { theme: "noir" });
  assert.equal(gateway.getStatus().backend, "indexeddb");
});

test("putMany skippedKeys preserves concurrent writes and tombstones without falling back or failing host import", async () => {
  const { createDurableStorageGateway } = await importSourceModule("src/platform/durable-storage.ts");
  const { handleDurableStorageRequest, DURABLE_STORAGE_MESSAGE } = await importSourceModule(
    "src/extension/durable-storage-api.ts"
  );
  const { hashStorageValue } = await importSourceModule("src/platform/storage-value-hash.ts");

  const legacyMap = new Map([["aviary.settings.v1", { old: true }]]);
  const legacy = {
    async get(key, fb) { return legacyMap.has(key) ? structuredClone(legacyMap.get(key)) : fb; },
    async set(key, value) { legacyMap.set(key, structuredClone(value)); },
    async remove(key) { legacyMap.delete(key); },
    async keys() { return [...legacyMap.keys()]; }
  };
  // Simulate another tab committing a tombstone right before putMany executes
  const tombstones = new Set();
  const values = new Map();
  let meta;
  const backend = {
    async get(key) { return tombstones.has(key) ? undefined : values.get(key); },
    async read(key) {
      if (tombstones.has(key)) return { found: true, removed: true };
      if (values.has(key)) return { found: true, removed: false, value: values.get(key) };
      return { found: false, removed: false };
    },
    async put(key, value) { tombstones.delete(key); values.set(key, structuredClone(value)); },
    async remove(key) { values.delete(key); tombstones.add(key); },
    async getMeta() { return meta; },
    async putMany(entries, nextMeta) {
      // Simulate concurrent tombstone committed right before putMany runs
      tombstones.add("aviary.settings.v1");
      const skipped = [];
      for (const [k, v] of entries) {
        if (values.has(k) || tombstones.has(k)) skipped.push(k);
        else values.set(k, structuredClone(v));
      }
      meta = structuredClone(nextMeta);
      return skipped;
    },
    async stagePendingWrite() {},
    async commitPendingWrite(w) { return { id: w.id, key: w.key, kind: w.kind, valueHash: null }; },
    async estimate() { return {}; }
  };

  const gw = createDurableStorageGateway(legacy, { backend });
  const status = await gw.initialize(["aviary.settings.v1"]);
  assert.equal(status.backend, "indexeddb", "must not degrade to indexeddb-fallback when a concurrent tombstone is preserved");
  assert.equal(status.lastError, null);
  assert.equal(tombstones.has("aviary.settings.v1"), true, "concurrent tombstone must remain preserved");

  // Also test concurrent put racing migrate-host on the background serializer
  tombstones.clear();
  values.clear();
  meta = undefined;
  const entry = { key: "aviary.userNotes.v1", value: { legacy: 1 }, hash: await hashStorageValue({ legacy: 1 }) };
  const [migrateRes, putRes] = await Promise.all([
    handleDurableStorageRequest(
      { type: DURABLE_STORAGE_MESSAGE, operation: "migrate-host", entries: [entry] },
      backend
    ),
    handleDurableStorageRequest(
      { type: DURABLE_STORAGE_MESSAGE, operation: "put", key: "aviary.userNotes.v1", value: { newer: 2 } },
      backend
    )
  ]);
  assert.equal(migrateRes.ok, true);
  assert.equal(putRes.ok, true);
  assert.deepEqual(values.get("aviary.userNotes.v1"), { newer: 2 }, "serialized live put after migrate-host must survive");
});
