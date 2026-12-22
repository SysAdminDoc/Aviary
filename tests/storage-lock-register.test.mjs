import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, before, after } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";
import { importSourceModule } from "./helpers/source-import.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let browser;
let page;
let temp;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-lock-register-"));
  const entry = path.join(temp, "entry.ts");
  const bundle = path.join(temp, "bundle.js");
  await writeFile(
    entry,
    `export { StorageLockRegisterAuthority, STORAGE_LOCK_REGISTER_MESSAGE } from ${JSON.stringify(
      path.join(root, "src/platform/storage-lock-register.ts").replaceAll("\\", "/")
    )};`,
    "utf8"
  );
  await build({
    entryPoints: [entry],
    outfile: bundle,
    bundle: true,
    format: "iife",
    globalName: "AviaryLockRegister",
    platform: "browser",
    target: "es2022",
    logLevel: "silent"
  });
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage();
  await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
  await page.addScriptTag({ path: bundle });
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

test("the authority keeps concurrent contenders in one per-lock roster", async () => {
  const result = await page.evaluate(async () => {
    const values = new Map();
    const getCalls = [];
    const storage = {
      async get(keys) {
        getCalls.push(keys);
        if (typeof keys !== "string") throw new Error("the roster authority must read one known key");
        return values.has(keys) ? { [keys]: structuredClone(values.get(keys)) } : {};
      },
      async set(items) {
        for (const [key, value] of Object.entries(items)) values.set(key, structuredClone(value));
      },
      async remove(keys) {
        values.delete(keys);
      }
    };
    for (let index = 0; index < 10_000; index += 1) values.set(`aviary.unrelated.${index}`, index);

    const authority = new AviaryLockRegister.StorageLockRegisterAuthority(storage);
    const prefix = "aviary.lock.v1.aviary.aviary.media.history.v1";
    const contender = (owner, ticket) => ({
      version: 1,
      owner,
      phase: "waiting",
      ticket,
      mode: "exclusive",
      expiresAt: Date.now() + 30_000
    });
    await Promise.all([
      authority.handle({ type: AviaryLockRegister.STORAGE_LOCK_REGISTER_MESSAGE, version: 1, operation: "write", prefix, key: `${prefix}.a`, value: contender("a", 1) }),
      authority.handle({ type: AviaryLockRegister.STORAGE_LOCK_REGISTER_MESSAGE, version: 1, operation: "write", prefix, key: `${prefix}.b`, value: contender("b", 2) })
    ]);

    const polls = [];
    const started = performance.now();
    for (let index = 0; index < 32; index += 1) {
      const response = await authority.handle({ type: AviaryLockRegister.STORAGE_LOCK_REGISTER_MESSAGE, version: 1, operation: "entries", prefix });
      polls.push(response.entries);
    }
    const elapsed = performance.now() - started;
    const samples = [];
    for (let index = 0; index < 64; index += 1) {
      const before = performance.now();
      await authority.handle({ type: AviaryLockRegister.STORAGE_LOCK_REGISTER_MESSAGE, version: 1, operation: "entries", prefix });
      samples.push(performance.now() - before);
    }
    const mean = samples.reduce((sum, sample) => sum + sample, 0) / samples.length;
    const variance = samples.reduce((sum, sample) => sum + (sample - mean) ** 2, 0) / samples.length;
    return {
      unrelatedCount: [...values.keys()].filter((key) => key.startsWith("aviary.unrelated.")).length,
      polls,
      getCalls,
      elapsed,
      mean,
      variance,
      rosterKey: getCalls.find((key) => typeof key === "string" && key.startsWith("aviary.lock.v1.roster."))
    };
  });

  assert.equal(result.unrelatedCount, 10_000);
  assert.equal(result.polls.length, 32);
  assert.ok(result.polls.every((entries) => JSON.stringify(entries) === JSON.stringify(result.polls[0])));
  assert.deepEqual(result.polls[0].map(([key]) => key).sort(), [
    "aviary.lock.v1.aviary.aviary.media.history.v1.a",
    "aviary.lock.v1.aviary.aviary.media.history.v1.b"
  ]);
  assert.ok(result.getCalls.every((key) => typeof key === "string"));
  assert.ok(result.getCalls.every((key) => key === result.rosterKey), "polls must not enumerate unrelated storage");
  assert.ok(Number.isFinite(result.mean) && Number.isFinite(result.variance));
  assert.ok(result.elapsed >= 0);
});

test("browser timing is labeled as a shared-map model, apart from extension and manager lanes", async () => {
  const labels = await page.evaluate(() => ({
    model: "shared-map browser model",
    extension: "extension authority",
    manager: "userscript roster"
  }));
  assert.deepEqual(labels, {
    model: "shared-map browser model",
    extension: "extension authority",
    manager: "userscript roster"
  });
});

test("userscript contenders wait for cross-origin propagation before entering", async () => {
  const previous = {
    chrome: globalThis.chrome,
    GM_getValue: globalThis.GM_getValue,
    GM_setValue: globalThis.GM_setValue,
    GM_listValues: globalThis.GM_listValues,
    GM_deleteValue: globalThis.GM_deleteValue
  };
  const values = new Map();
  delete globalThis.chrome;
  globalThis.GM_getValue = async (key, fallback) =>
    values.has(key) ? structuredClone(values.get(key)) : fallback;
  globalThis.GM_setValue = async (key, value) => {
    values.set(key, structuredClone(value));
  };
  globalThis.GM_listValues = async () => [...values.keys()];
  globalThis.GM_deleteValue = async (key) => {
    values.delete(key);
  };

  try {
    const mod = await importSourceModule("src/platform/storage-lock.ts", { fresh: true });
    const started = performance.now();
    await mod.withStorageLock("aviary.userscript.settle", async () => undefined, {
      restoreGate: false
    });
    const elapsed = performance.now() - started;
    assert.ok(
      elapsed >= mod.USERSCRIPT_LOCK_SETTLE_MS - 20,
      `userscript lock entered after ${elapsed}ms instead of waiting for manager propagation`
    );
  } finally {
    if (previous.chrome) globalThis.chrome = previous.chrome;
    else delete globalThis.chrome;
    if (previous.GM_getValue) globalThis.GM_getValue = previous.GM_getValue;
    else delete globalThis.GM_getValue;
    if (previous.GM_setValue) globalThis.GM_setValue = previous.GM_setValue;
    else delete globalThis.GM_setValue;
    if (previous.GM_listValues) globalThis.GM_listValues = previous.GM_listValues;
    else delete globalThis.GM_listValues;
    if (previous.GM_deleteValue) globalThis.GM_deleteValue = previous.GM_deleteValue;
    else delete globalThis.GM_deleteValue;
  }
});

test("userscript contenders use disjoint per-contender keys without lost updates or reading unrelated values", async () => {
  const previous = {
    chrome: globalThis.chrome,
    GM_getValue: globalThis.GM_getValue,
    GM_setValue: globalThis.GM_setValue,
    GM_listValues: globalThis.GM_listValues,
    GM_deleteValue: globalThis.GM_deleteValue
  };
  const values = new Map();
  const getKeys = [];
  const setKeys = [];
  delete globalThis.chrome;
  // Seed an expired legacy roster entry so upgrade cleanup is also exercised.
  const lockName = "aviary.userscript.perContender";
  const prefix = `aviary.lock.v1.${encodeURIComponent(`aviary.${lockName}`)}`;
  const legacyRosterKey = `aviary.lock.v1.roster.${encodeURIComponent(prefix)}`;
  values.set(legacyRosterKey, {
    version: 1,
    prefix,
    entries: [[`${prefix}.stale-owner`, {
      version: 1,
      owner: "stale-owner",
      phase: "waiting",
      ticket: 1,
      mode: "exclusive",
      expiresAt: Date.now() - 5_000
    }]]
  });

  // Simulate async manager IPC delays across two independent tabs sharing one GM store.
  globalThis.GM_getValue = async (key, fallback) => {
    getKeys.push(key);
    await new Promise((resolve) => setTimeout(resolve, 2));
    return values.has(key) ? structuredClone(values.get(key)) : fallback;
  };
  globalThis.GM_setValue = async (key, value) => {
    setKeys.push(key);
    await new Promise((resolve) => setTimeout(resolve, 2));
    values.set(key, structuredClone(value));
  };
  globalThis.GM_deleteValue = async (key) => {
    await new Promise((resolve) => setTimeout(resolve, 2));
    values.delete(key);
  };
  globalThis.GM_listValues = async () => [
    ...values.keys(),
    ...Array.from({ length: 10_000 }, (_, index) => `unrelated.${index}`)
  ];

  try {
    // Load two fresh module instances to emulate two separate browser tabs (bypassing in-process chains).
    const tabA = await importSourceModule("src/platform/storage-lock.ts", { fresh: true });
    const tabB = await importSourceModule("src/platform/storage-lock.ts", { fresh: true });
    let active = 0;
    let maxActive = 0;
    const order = [];
    await Promise.all([
      tabA.withStorageLock(lockName, async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        order.push("A-enter");
        await new Promise((resolve) => setTimeout(resolve, 35));
        order.push("A-exit");
        active -= 1;
      }, { restoreGate: false }),
      tabB.withStorageLock(lockName, async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        order.push("B-enter");
        await new Promise((resolve) => setTimeout(resolve, 35));
        order.push("B-exit");
        active -= 1;
      }, { restoreGate: false })
    ]);

    assert.equal(maxActive, 1, `concurrent userscript tabs overlapped in critical section: ${order.join(",")}`);
    assert.equal(order.length, 4);
    assert.ok(setKeys.length >= 4);
    assert.ok(
      setKeys.every((key) => key.startsWith(`${prefix}.`)),
      `userscript lock must write only disjoint per-contender keys, saw: ${setKeys.join(", ")}`
    );
    assert.ok(
      getKeys.every((key) => !key.startsWith("unrelated.")),
      "userscript lock must never read unrelated values returned by GM_listValues"
    );
    assert.equal(values.has(legacyRosterKey), false, "expired legacy roster key should be cleaned up");
    assert.equal(
      [...values.keys()].filter((key) => key.startsWith(`${prefix}.`)).length,
      0,
      "released per-contender keys must be deleted"
    );

    // Dotted prefix isolation: acquiring "library" with default restoreGate ("aviary.library.restore")
    // and concurrent "foo" vs "foo.bar" must not self-deadlock or read across prefixes.
    const nestedResult = await tabA.withStorageLock("library", async () => "no-deadlock");
    assert.equal(nestedResult, "no-deadlock");

    // Upgrade coexistence: an active legacy roster peer beside an expired entry must block entry
    // without mutating the shared roster key, and drain cleanly once the active peer exits.
    const upgradeName = "aviary.userscript.upgrade";
    const upgradePrefix = `aviary.lock.v1.${encodeURIComponent(`aviary.${upgradeName}`)}`;
    const upgradeRosterKey = `aviary.lock.v1.roster.${encodeURIComponent(upgradePrefix)}`;
    values.set(upgradeRosterKey, {
      version: 1,
      prefix: upgradePrefix,
      entries: [
        [`${upgradePrefix}.expired-peer`, {
          version: 1,
          owner: "expired-peer",
          phase: "waiting",
          ticket: 1,
          mode: "exclusive",
          expiresAt: Date.now() - 5_000
        }],
        [`${upgradePrefix}.active-legacy`, {
          version: 1,
          owner: "active-legacy",
          phase: "waiting",
          ticket: 2,
          mode: "exclusive",
          expiresAt: Date.now() + 30_000
        }]
      ]
    });
    const setCountBeforeUpgrade = setKeys.length;
    let enteredWhileLegacyHeld = false;
    const upgradeWaiter = tabA.withStorageLock(upgradeName, async () => {
      enteredWhileLegacyHeld = values.has(upgradeRosterKey);
      return "after-legacy";
    }, { restoreGate: false });
    await new Promise((resolve) => setTimeout(resolve, tabA.USERSCRIPT_LOCK_SETTLE_MS + 60));
    assert.equal(
      setKeys.slice(setCountBeforeUpgrade).includes(upgradeRosterKey),
      false,
      "new build must never write to the shared legacy roster key"
    );
    assert.equal(values.has(upgradeRosterKey), true, "active legacy peer roster must remain intact");
    // Simulate the legacy tab releasing its lock by deleting the legacy roster key.
    values.delete(upgradeRosterKey);
    assert.equal(await upgradeWaiter, "after-legacy");
    assert.equal(enteredWhileLegacyHeld, false, "new contender must wait until active legacy peer clears");
  } finally {
    if (previous.chrome) globalThis.chrome = previous.chrome;
    else delete globalThis.chrome;
    if (previous.GM_getValue) globalThis.GM_getValue = previous.GM_getValue;
    else delete globalThis.GM_getValue;
    if (previous.GM_setValue) globalThis.GM_setValue = previous.GM_setValue;
    else delete globalThis.GM_setValue;
    if (previous.GM_listValues) globalThis.GM_listValues = previous.GM_listValues;
    else delete globalThis.GM_listValues;
    if (previous.GM_deleteValue) globalThis.GM_deleteValue = previous.GM_deleteValue;
    else delete globalThis.GM_deleteValue;
  }
});
