import assert from "node:assert/strict";
import { test } from "node:test";
import { importSourceModule } from "./helpers/source-import.mjs";

const { StorageLockRegisterAuthority, STORAGE_LOCK_REGISTER_MESSAGE } = await importSourceModule(
  "src/platform/storage-lock-register.ts"
);
const { ExtensionStorageFenceAuthority } = await importSourceModule("src/extension/storage-fence.ts");
const { browserSessionSource, BROWSER_SESSION_KEY } = await importSourceModule(
  "src/platform/browser-session.ts"
);

/** chrome.storage.local's promise shape, over a Map that clones like the real area. */
function localArea() {
  const values = new Map();
  return {
    values,
    async get(keys) {
      if (keys === null || keys === undefined) return Object.fromEntries(structuredClone([...values]));
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const key of list) if (values.has(key)) out[key] = structuredClone(values.get(key));
      return out;
    },
    async set(items) {
      for (const [key, value] of Object.entries(items)) values.set(key, structuredClone(value));
    },
    async remove(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) values.delete(key);
    },
    async getKeys() {
      return [...values.keys()];
    }
  };
}

const session = (id) => async () => id;
const PREFIX = "aviary.lock.v1.aviary.aviary.durable.pendingWrites";

function contender(owner, ticket, phase = "waiting") {
  return { version: 1, owner, phase, ticket, mode: "exclusive", expiresAt: Date.now() + 30_000 };
}

function registerRequest(operation, extra = {}) {
  return { type: STORAGE_LOCK_REGISTER_MESSAGE, version: 1, operation, prefix: PREFIX, ...extra };
}

test("a contender left by a page from an earlier browser session stops blocking the lock at once", async () => {
  const storage = localArea();
  // The browser was killed while a tab sat in the register: its entry outlives the process with
  // half a minute of lease left.
  const before = new StorageLockRegisterAuthority(storage, session("session-before-restart"));
  await before.handle(registerRequest("write", { key: `${PREFIX}.dead`, value: contender("dead", 1, "choosing") }));
  assert.equal((await before.handle(registerRequest("entries"))).entries.length, 1);

  const after = new StorageLockRegisterAuthority(storage, session("session-after-restart"));
  assert.deepEqual((await after.handle(registerRequest("entries"))).entries, []);

  await after.handle(registerRequest("write", { key: `${PREFIX}.live`, value: contender("live", 1) }));
  const { entries } = await after.handle(registerRequest("entries"));
  assert.deepEqual(entries.map(([key]) => key), [`${PREFIX}.live`]);
  // Pages never see the stamp, so the contender they read back is the one they wrote.
  assert.equal("browserSession" in entries[0][1], false);
  // The next write of the roster drops the dead entry from storage, not just from the answer.
  const stored = [...storage.values.values()][0];
  assert.deepEqual(stored.entries.map(([key]) => key), [`${PREFIX}.live`]);
});

test("a contender from this browser session, or one with no stamp, still waits for its lease", async () => {
  const storage = localArea();
  const first = new StorageLockRegisterAuthority(storage, session("same-session"));
  await first.handle(registerRequest("write", { key: `${PREFIX}.busy`, value: contender("busy", 1) }));
  // A service-worker restart builds a new authority but keeps the session id.
  const restarted = new StorageLockRegisterAuthority(storage, session("same-session"));
  assert.equal((await restarted.handle(registerRequest("entries"))).entries.length, 1);

  // An entry written before stamps existed proves nothing about which browser wrote it.
  const legacy = localArea();
  await new StorageLockRegisterAuthority(legacy, session(undefined)).handle(
    registerRequest("write", { key: `${PREFIX}.old`, value: contender("old", 1) })
  );
  const stamped = new StorageLockRegisterAuthority(legacy, session("new-session"));
  assert.equal((await stamped.handle(registerRequest("entries"))).entries.length, 1);
});

function fence(owner, generation, expiresAt) {
  return { version: 1, name: "aviary.aviary.durable.pendingWrites", owner, generation, expiresAt };
}

test("a fence held when the browser died is free in the next session and its generation still counts", async () => {
  const storage = localArea();
  const before = new ExtensionStorageFenceAuthority(storage, session("session-before-restart"));
  const held = await before.acquire(fence("dead-tab", 4, Date.now() + 30_000));
  await assert.rejects(
    new ExtensionStorageFenceAuthority(storage, session("session-before-restart")).acquire(
      fence("other-tab", 1, Date.now() + 30_000)
    ),
    /still holds/
  );

  const after = new ExtensionStorageFenceAuthority(storage, session("session-after-restart"));
  const next = await after.acquire(fence("new-tab", 1, Date.now() + 30_000));
  assert.equal(next.owner, "new-tab");
  assert.ok(next.generation > held.generation, "the generation never moves backwards");
  assert.equal("browserSession" in next, false);
  // The dead owner's fence can no longer commit anything.
  await assert.rejects(after.mutate(held, async () => undefined), /expired|changed|fence/i);
  await after.mutate(next, async () => undefined);
});

test("the session id is made once, reused across worker restarts, and absent without a session area", async () => {
  const area = localArea();
  const first = browserSessionSource(area);
  const [a, b] = await Promise.all([first(), first()]);
  assert.equal(typeof a, "string");
  assert.equal(a, b);
  assert.equal(area.values.get(BROWSER_SESSION_KEY), a);
  assert.equal(await browserSessionSource(area)(), a, "a restarted worker keeps the same session");

  assert.equal(await browserSessionSource(undefined)(), undefined);
  const broken = { get: async () => { throw new Error("session storage unavailable"); }, set: async () => {} };
  assert.equal(await browserSessionSource(broken)(), undefined);
});
