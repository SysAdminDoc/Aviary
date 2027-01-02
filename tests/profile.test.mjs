import { importSourceModule } from "./helpers/source-import.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

test("profile storage isolates values and adopts legacy data only explicitly", async () => {
  const {
    ProfileManager,
    PROFILE_MIGRATION_KEYS,
    createProfileStorageGateway
  } = await importSourceModule("src/platform/profile.ts");
  const store = new Map([["aviary.settings.v1", { legacy: true }]]);
  const base = {
    async get(key, fallback) {
      return store.has(key) ? store.get(key) : fallback;
    },
    async set(key, value) {
      store.set(key, JSON.parse(JSON.stringify(value)));
    },
    async remove(key) {
      store.delete(key);
    }
  };

  const manager = new ProfileManager(base);
  await manager.load();
  assert.equal(manager.status().activeId, "offline-default");
  // Awaited rather than read straight off status(). The legacy sweep covers every migration key whose
  // only consumer is one optional panel row, so load() starts it and does not wait for it; a
  // caller that needs the answer now asks for it.
  assert.equal(await manager.legacyDataSettled(), true);

  const first = createProfileStorageGateway(base, manager.activeId);
  await first.set("aviary.settings.v1", { first: true });
  const secondProfile = await manager.create("Second account", "x-account");
  const second = createProfileStorageGateway(base, secondProfile.id);
  assert.deepEqual(await second.get("aviary.settings.v1", null), null);
  assert.deepEqual(await first.get("aviary.settings.v1", null), { first: true });

  assert.deepEqual(await manager.adoptLegacyIntoActive(), {
    moved: 0,
    skipped: 0,
    completedAfterRetry: 0,
    conflicted: 1,
    failed: 0
  });
  assert.equal(store.has("aviary.settings.v1"), true, "existing profile data must not consume legacy data");

  await manager.switchTo(secondProfile.id);
  assert.deepEqual(await manager.adoptLegacyIntoActive(), {
    moved: 1,
    skipped: 0,
    completedAfterRetry: 0,
    conflicted: 0,
    failed: 0
  });
  assert.equal(store.has("aviary.settings.v1"), false);
  assert.deepEqual(await second.get("aviary.settings.v1", null), { legacy: true });
  // adoptLegacyIntoActive does wait for its own re-sweep, so this one is settled already.
  assert.equal(manager.status().legacyDataAvailable, false);
  assert.equal(await manager.legacyDataSettled(), false);
  assert.ok(PROFILE_MIGRATION_KEYS.includes("aviary.settings.v1"));
});

test("legacy profile adoption completes the source deletion after an interrupted retry", async () => {
  const { ProfileManager, PROFILE_MIGRATION_JOURNAL_KEY, createProfileStorageGateway } =
    await importSourceModule("src/platform/profile.ts");
  const store = new Map([["aviary.settings.v1", { legacy: true }]]);
  let removeFailures = 1;
  const base = {
    async get(key, fallback) {
      return store.has(key) ? store.get(key) : fallback;
    },
    async set(key, value) {
      store.set(key, structuredClone(value));
    },
    async remove(key) {
      if (key === "aviary.settings.v1" && removeFailures > 0) {
        removeFailures -= 1;
        throw new Error("source remove interrupted");
      }
      store.delete(key);
    }
  };

  const manager = new ProfileManager(base);
  await manager.load();
  await manager.legacyDataSettled();
  assert.deepEqual(await manager.adoptLegacyIntoActive(), {
    moved: 0,
    skipped: 0,
    completedAfterRetry: 0,
    conflicted: 0,
    failed: 1
  });
  const scoped = createProfileStorageGateway(base, manager.activeId);
  assert.deepEqual(await scoped.get("aviary.settings.v1", null), { legacy: true });
  assert.equal(store.has("aviary.settings.v1"), true);
  const interrupted = store.get(PROFILE_MIGRATION_JOURNAL_KEY).entries["aviary.settings.v1"];
  assert.equal(interrupted.phase, "destination-written");
  assert.equal(interrupted.destinationProfileId, manager.activeId);

  const restarted = new ProfileManager(base);
  await restarted.load();
  assert.deepEqual(await restarted.adoptLegacyIntoActive(), {
    moved: 0,
    skipped: 0,
    completedAfterRetry: 1,
    conflicted: 0,
    failed: 0
  });
  assert.equal(store.has("aviary.settings.v1"), false);
  assert.equal(
    store.get(PROFILE_MIGRATION_JOURNAL_KEY).entries["aviary.settings.v1"].phase,
    "completed"
  );
});

test("legacy profile adoption records conflicts without overwriting the destination", async () => {
  const { ProfileManager, PROFILE_MIGRATION_JOURNAL_KEY, createProfileStorageGateway } =
    await importSourceModule("src/platform/profile.ts");
  const store = new Map([["aviary.settings.v1", { legacy: true }]]);
  const base = {
    async get(key, fallback) {
      return store.has(key) ? store.get(key) : fallback;
    },
    async set(key, value) {
      store.set(key, structuredClone(value));
    },
    async remove(key) {
      store.delete(key);
    }
  };
  const manager = new ProfileManager(base);
  await manager.load();
  const scoped = createProfileStorageGateway(base, manager.activeId);
  await scoped.set("aviary.settings.v1", { profile: true });

  const result = await manager.adoptLegacyIntoActive();
  assert.equal(result.conflicted, 1);
  assert.equal(result.failed, 0);
  assert.deepEqual(await scoped.get("aviary.settings.v1", null), { profile: true });
  assert.deepEqual(store.get("aviary.settings.v1"), { legacy: true });
  const entry = store.get(PROFILE_MIGRATION_JOURNAL_KEY).entries["aviary.settings.v1"];
  assert.equal(entry.phase, "conflicted");
  assert.equal(entry.destinationProfileId, manager.activeId);
  assert.equal(typeof entry.sourceHash, "string");
  assert.equal(typeof entry.destinationHash, "string");
});

test("concurrent adopters claim a legacy source for only one profile", async () => {
  const { ProfileManager, DEFAULT_PROFILE_ID, createProfileStorageGateway } = await importSourceModule(
    "src/platform/profile.ts"
  );
  const store = new Map([["aviary.settings.v1", { legacy: true }]]);
  const base = {
    async get(key, fallback) {
      await new Promise((resolve) => setTimeout(resolve, 2));
      return store.has(key) ? structuredClone(store.get(key)) : fallback;
    },
    async set(key, value) {
      await new Promise((resolve) => setTimeout(resolve, 2));
      store.set(key, structuredClone(value));
    },
    async remove(key) {
      await new Promise((resolve) => setTimeout(resolve, 2));
      store.delete(key);
    }
  };

  const bootstrap = new ProfileManager(base);
  await bootstrap.load();
  const secondProfile = await bootstrap.create("Second account", "x-account");
  const first = new ProfileManager(base);
  const second = new ProfileManager(base);
  await first.load();
  await second.load();
  await first.switchTo(DEFAULT_PROFILE_ID);
  await second.switchTo(secondProfile.id);

  const [firstResult, secondResult] = await Promise.all([
    first.adoptLegacyIntoActive(),
    second.adoptLegacyIntoActive()
  ]);
  const moved = [firstResult, secondResult].filter((result) => result.moved === 1);
  assert.equal(moved.length, 1, "both profiles claimed the same source");
  assert.equal(
    firstResult.moved + secondResult.moved,
    1,
    "concurrent adoption copied the source more than once"
  );
  const firstScoped = createProfileStorageGateway(base, first.activeId);
  const secondScoped = createProfileStorageGateway(base, second.activeId);
  const destinations = await Promise.all([
    firstScoped.get("aviary.settings.v1", undefined),
    secondScoped.get("aviary.settings.v1", undefined)
  ]);
  assert.equal(destinations.filter((value) => value !== undefined).length, 1);
  assert.equal(store.has("aviary.settings.v1"), false);
});

test("a destination race keeps the legacy source and records a conflict", async () => {
  const { ProfileManager, PROFILE_MIGRATION_JOURNAL_KEY, createProfileStorageGateway } =
    await importSourceModule("src/platform/profile.ts");
  const store = new Map([["aviary.settings.v1", { legacy: true }]]);
  let injected = false;
  const base = {
    async get(key, fallback) {
      return store.has(key) ? structuredClone(store.get(key)) : fallback;
    },
    async set(key, value) {
      store.set(key, structuredClone(value));
    },
    async remove(key) {
      if (key === "aviary.settings.v1" && !injected) {
        injected = true;
        store.set("aviary.profile.offline-default.settings.v1", { newer: true });
      }
      store.delete(key);
    }
  };
  const manager = new ProfileManager(base);
  await manager.load();

  const result = await manager.adoptLegacyIntoActive();
  assert.deepEqual(result, {
    moved: 0,
    skipped: 0,
    completedAfterRetry: 0,
    conflicted: 1,
    failed: 0
  });
  assert.deepEqual(store.get("aviary.settings.v1"), { legacy: true });
  assert.deepEqual(
    await createProfileStorageGateway(base, manager.activeId).get("aviary.settings.v1", null),
    { newer: true }
  );
  assert.equal(
    store.get(PROFILE_MIGRATION_JOURNAL_KEY).entries["aviary.settings.v1"].phase,
    "conflicted"
  );
});

/**
 * Boot does not wait for a question only the panel asks.
 *
 * `load()` is awaited by main.ts before any feature initializes, and it used to end with a walk of
 * all legacy keys, one await at a time. Most of those are durable keys, so each was a
 * separate IndexedDB transaction. On a fresh install none of them hit, so the whole walk always
 * ran to completion -- to decide whether to offer one row in a panel most sessions never open.
 */
test("loading a profile does not walk the legacy keys before boot continues", async () => {
  const { ProfileManager, PROFILE_MIGRATION_KEYS } = await importSourceModule(
    "src/platform/profile.ts"
  );

  const store = new Map();
  let reads = 0;
  const base = {
    async get(key, fallback) {
      reads += 1;
      return store.has(key) ? store.get(key) : fallback;
    },
    async set(key, value) {
      store.set(key, value);
    },
    async remove(key) {
      store.delete(key);
    }
  };

  const manager = new ProfileManager(base);
  await manager.load();
  const duringBoot = reads;

  assert.ok(
    duringBoot < PROFILE_MIGRATION_KEYS.length,
    `boot read ${duringBoot} keys; the legacy walk alone is ${PROFILE_MIGRATION_KEYS.length}`
  );
  assert.ok(duringBoot <= 4, `boot should read a small constant number of keys, read ${duringBoot}`);

  // The answer still arrives, and the walk still happens -- just not on the path features wait on.
  assert.equal(await manager.legacyDataSettled(), false);
  assert.ok(
    reads >= duringBoot + PROFILE_MIGRATION_KEYS.length,
    "the sweep must still cover every migration key"
  );
});

test("a tab that loads while another creates and switches profiles uses the new profile", async () => {
  const { ProfileManager, ACTIVE_PROFILE_KEY, ACTIVE_PROFILE_COPY_KEY, DEFAULT_PROFILE_ID } =
    await importSourceModule("src/platform/profile.ts");
  const store = new Map();
  const base = {
    async get(key, fallback) {
      return store.has(key) ? structuredClone(store.get(key)) : fallback;
    },
    async set(key, value) {
      store.set(key, structuredClone(value));
    },
    async remove(key) {
      store.delete(key);
    }
  };
  const first = new ProfileManager(base);
  const work = await first.create("Work");
  await first.switchTo(work.id);

  // Tab A has read the profile list when tab B makes "Side" and switches to it.
  const other = new ProfileManager(base);
  let side = null;
  const tabA = new ProfileManager({
    ...base,
    async get(key, fallback) {
      if (key === ACTIVE_PROFILE_KEY && !side) {
        side = await other.create("Side");
        await other.switchTo(side.id);
      }
      return base.get(key, fallback);
    }
  });
  await tabA.load();
  await tabA.legacyDataSettled();

  assert.equal(tabA.activeId, side.id, "it follows the profile that was switched to");
  assert.notEqual(tabA.activeId, DEFAULT_PROFILE_ID);
  assert.equal(store.get(ACTIVE_PROFILE_COPY_KEY).id, side.id, "the recovery copy still names it");
});

test("a stored choice naming a profile that's gone falls back to the default, never a ghost profile", async () => {
  const { ProfileManager, ACTIVE_PROFILE_KEY, DEFAULT_PROFILE_ID } = await importSourceModule("src/platform/profile.ts");
  const store = new Map();
  const base = {
    async get(key, fallback) {
      return store.has(key) ? structuredClone(store.get(key)) : fallback;
    },
    async set(key, value) {
      store.set(key, structuredClone(value));
    },
    async remove(key) {
      store.delete(key);
    }
  };
  const first = new ProfileManager(base);
  await first.load();
  // A restored profile list that doesn't have the profile this install last used.
  store.set(ACTIVE_PROFILE_KEY, "profile-that-was-deleted");

  const tab = new ProfileManager(base);
  await tab.load();
  await tab.legacyDataSettled();
  assert.equal(tab.activeId, DEFAULT_PROFILE_ID);
  assert.equal(tab.activeKnown, true);
  assert.ok(!tab.status().profiles.some((profile) => profile.id === "profile-that-was-deleted"), "no made-up profile joins the list");
});
