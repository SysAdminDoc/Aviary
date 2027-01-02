import assert from "node:assert/strict";
import { test } from "node:test";
import { importSourceEntry, importSourceModule } from "./helpers/source-import.mjs";

const source = await importSourceEntry([
  "src/features/account-cleanup/state.ts",
  "src/features/account-cleanup/runner.ts",
  "src/features/account-cleanup/account-cleanup-feature.ts",
  "src/features/account-cleanup/recheck.ts"
]);

function memoryStorage(seed = {}) {
  const data = new Map(Object.entries(seed));
  return {
    async get(key, fallback) {
      return data.has(key) ? structuredClone(data.get(key)) : structuredClone(fallback);
    },
    async set(key, value) {
      data.set(key, structuredClone(value));
    },
    async remove(key) {
      data.delete(key);
    },
    raw: data
  };
}

function sessionStorageStub() {
  const data = new Map();
  return {
    getItem(key) {
      return data.get(key) ?? null;
    },
    setItem(key, value) {
      data.set(key, String(value));
    },
    removeItem(key) {
      data.delete(key);
    }
  };
}

function selected(category) {
  return Object.fromEntries(
    source.ACCOUNT_CLEANUP_CATEGORIES.map((entry) => [entry, entry === category])
  );
}

async function finishEmptyCleanupVerification({ storage, session, category = "likes", events = [] }) {
  const stored = source.normalizeAccountCleanupRun(
    await storage.get(source.ACCOUNT_CLEANUP_KEY, null)
  );
  const runner = new source.AccountCleanupRunner({
    storage,
    documentObject: {},
    windowObject: {},
    locationObject: {
      pathname: source.accountCleanupRouteFor(category, stored.account),
      assign() {}
    },
    sessionStorageObject: session,
    dependencies: {
      getActiveHandle: () => stored.account,
      waitForValue: async (read) => read(),
      isChallengePresent: () => false,
      findTargets: () => [],
      performTarget: async () => ({ status: "success" }),
      scrollForMore: async () => ({ changed: false, visible: 0 }),
      sleep: async () => {}
    },
    onEvent: (event) => events.push(event)
  });

  assert.deepEqual(await runner.resume({ automatic: true }), { ok: true });
  const deadline = Date.now() + 1_000;
  let run = await runner.load();
  while (run?.status !== "complete" && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    run = await runner.load();
  }
  runner.teardown();
  return run;
}

test("account cleanup runs references before authored content", () => {
  assert.deepEqual(source.ACCOUNT_CLEANUP_CATEGORIES, [
    "bookmarks",
    "likes",
    "reposts",
    "replies",
    "posts"
  ]);
  assert.equal(source.accountCleanupRouteFor("bookmarks", "alice"), "/i/history");
  assert.equal(source.accountCleanupRouteFor("likes", "alice"), "/i/history/likes");
  assert.equal(source.accountCleanupRouteFor("reposts", "alice"), "/alice/reposts");
  assert.equal(source.accountCleanupRouteMatches("likes", "Alice", "/alice/likes/"), true);
  assert.equal(source.accountCleanupRouteMatches("posts", "Alice", "/bob"), false);
});

test("deletion starts with nothing selected and a stored plan never gains a category", () => {
  const none = Object.fromEntries(source.ACCOUNT_CLEANUP_CATEGORIES.map((category) => [category, false]));
  assert.deepEqual(source.defaultAccountCleanupCategories(), none);
  assert.deepEqual(source.normalizeAccountCleanupSettings({}).categories, none);
  assert.deepEqual(source.normalizeAccountCleanupSettings(undefined).categories, none);

  // A stored run written without some keys keeps exactly what it named, and a truthy
  // non-boolean is not a selection either.
  const partial = source.normalizeAccountCleanupSettings({ categories: { posts: true, likes: 1 } });
  assert.deepEqual(partial.categories, { ...none, posts: true });

  const run = source.createAccountCleanupRun({
    account: "alice",
    ownerId: "tab-a",
    mode: "cleanup",
    options: { categories: { bookmarks: true }, pacing: "balanced", maxActions: 0 }
  });
  const reloaded = source.normalizeAccountCleanupRun(structuredClone(run));
  assert.deepEqual(reloaded.plan, ["bookmarks"]);
  assert.deepEqual(reloaded.settings.categories, { ...none, bookmarks: true });
});

test("every cleanup status sentence is a literal the i18n extractor can require", async () => {
  // The runner and controller build their sentences away from any render, so the extractor finds
  // them only as cleanupCopy("…") literals. A template string, a variable or a bare string handed
  // to the panel would ship English in every locale while the coverage gate stayed green.
  const { readFile } = await import("node:fs/promises");
  const files = [
    "src/features/account-cleanup/runner.ts",
    "src/features/account-cleanup/account-cleanup-feature.ts",
    "src/ui/control-center/sections/account.ts"
  ];
  const offenders = [];
  let calls = 0;
  for (const file of files) {
    const text = await readFile(new URL(`../${file}`, import.meta.url), "utf8");
    for (const match of text.matchAll(/\bcleanupCopy\(\s*(.)/g)) {
      calls += 1;
      if (match[1] !== '"') offenders.push(`${file}: cleanupCopy(${match[1]}…`);
    }
    // A status must travel as copy; a raw string argument to #emit would bypass translation.
    for (const match of text.matchAll(/#emit\([^,]+,[^,]+,\s*[`"']/g)) offenders.push(`${file}: ${match[0]}`);
    // A hand-built copy object carries a sentence the extractor never sees. The type is nominal so
    // the compiler refuses one too; this names the file when someone casts around it.
    for (const match of text.matchAll(/\{\s*text\s*:/g)) offenders.push(`${file}: ${match[0]}`);
  }
  assert.ok(calls > 40, `only ${calls} cleanupCopy calls found; the scan is not reading the sources`);
  assert.deepEqual(offenders, []);
});

test("stored cleanup state is bounded and rejects malformed identity", () => {
  assert.equal(source.normalizeAccountCleanupHandle("@valid_name"), "valid_name");
  assert.equal(source.normalizeAccountCleanupHandle("@home"), null);
  assert.equal(source.normalizeAccountCleanupHandle("bad-name"), null);
  assert.equal(source.normalizeAccountCleanupSettings({}).pacing, "balanced");

  const run = source.createAccountCleanupRun({
    account: "alice",
    ownerId: "tab-a",
    mode: "preview",
    options: {
      categories: selected("posts"),
      pacing: "careful",
      maxActions: 0
    },
    now: 100
  });
  run.processed.posts = Array.from({ length: 5_100 }, (_, index) => String(index + 1));
  run.failures = {
    "posts:44": 900,
    "posts:45": 0,
    "other:55": 2,
    unsafe: 3
  };
  run.likeRateWindowStartedAt = 42;
  run.likeRateWindowActions = 900;
  run.categoryVerificationPasses = 900;
  const normalized = source.normalizeAccountCleanupRun(run);

  assert.equal(normalized.processed.posts.length, 5_000);
  assert.equal(normalized.processed.posts[0], "101");
  assert.deepEqual(normalized.failures, { "posts:44": 20 });
  assert.equal(normalized.likeRateWindowStartedAt, 42);
  assert.equal(
    normalized.likeRateWindowActions,
    source.ACCOUNT_CLEANUP_TIMING.likeRateWindowActionLimit
  );
  assert.equal(
    normalized.categoryVerificationPasses,
    source.ACCOUNT_CLEANUP_TIMING.requiredEmptyVerificationPasses
  );
});

test("cleanup starts directly without a preview", async () => {
  const storage = memoryStorage();
  const store = new source.AccountCleanupStore(storage, () => 1_000);
  const options = {
    categories: selected("likes"),
    pacing: "careful",
    maxActions: 0
  };
  const cleanup = await store.start("alice", "tab-a", "cleanup", options);
  assert.equal(cleanup.ok, true);
  assert.equal(cleanup.run.settings.mode, "cleanup");
  assert.deepEqual(cleanup.run.plan, ["likes"]);
});

test("an unexpired cleanup lease cannot be stolen by another tab", async () => {
  const storage = memoryStorage();
  const store = new source.AccountCleanupStore(storage, () => 5_000);
  const started = await store.start("alice", "tab-a", "preview", {
    categories: selected("bookmarks"),
    pacing: "balanced",
    maxActions: 0
  });
  assert.equal(started.ok, true);

  const otherTab = await store.claim("tab-b");
  assert.deepEqual(otherTab, { ok: false, reason: "active_in_another_tab" });
  assert.equal((await store.load()).ownerId, "tab-a");
});

test("automatic route resumes preserve the user's action limit progress", async () => {
  const storage = memoryStorage();
  let now = 5_000;
  const store = new source.AccountCleanupStore(storage, () => now);
  const started = await store.start("alice", "tab-a", "cleanup", {
    categories: selected("likes"),
    pacing: "balanced",
    maxActions: 25
  });
  started.run.actionsThisSession = 12;
  await store.save(started.run, "tab-a");

  now += source.ACCOUNT_CLEANUP_TIMING.leaseMs + 1;
  const automatic = await store.claim("tab-a");
  assert.equal(automatic.run.actionsThisSession, 12);

  const manual = await store.claim("tab-a", true);
  assert.equal(manual.run.actionsThisSession, 0);
});

test("preview scans matching controls without invoking an account action", async () => {
  const storage = memoryStorage();
  const events = [];
  let calls = 0;
  let performed = 0;
  const runner = new source.AccountCleanupRunner({
    storage,
    documentObject: {},
    windowObject: {},
    locationObject: { pathname: "/i/history", assign() {} },
    sessionStorageObject: sessionStorageStub(),
    dependencies: {
      getActiveHandle: () => "alice",
      waitForValue: async (read) => read(),
      isChallengePresent: () => false,
      findTargets: () => {
        calls += 1;
        return [{
          category: "bookmarks",
          kind: "removeBookmark",
          article: {},
          control: {},
          author: "someone",
          id: "123"
        }];
      },
      performTarget: async () => {
        performed += 1;
        return { status: "success" };
      },
      scrollForMore: async () => ({ changed: false, visible: 1 }),
      sleep: async () => {}
    },
    onEvent: (event) => events.push(event.type)
  });

  const result = await runner.start("preview", "alice", {
    categories: selected("bookmarks"),
    pacing: "careful",
    maxActions: 0
  });
  assert.equal(result.ok, true);

  const deadline = Date.now() + 1_000;
  let run = await runner.load();
  while (run?.status !== "complete" && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    run = await runner.load();
  }

  assert.equal(run.status, "complete");
  assert.equal(run.stats.bookmarks.previewed, 1);
  assert.equal(performed, 0, "preview must never invoke the account action callback");
  assert.equal(run.processed.bookmarks.length, 0, "terminal state must not retain status IDs");
  assert.ok(calls > 1);
  assert.ok(events.includes("complete"));
  runner.teardown();
});

test("the owning tab resumes a preview after an X route navigation", async () => {
  const storage = memoryStorage();
  const session = sessionStorageStub();
  let navigatedTo = null;
  const sharedDependencies = {
    getActiveHandle: () => "alice",
    waitForValue: async (read) => read(),
    isChallengePresent: () => false,
    performTarget: async () => ({ status: "success" }),
    scrollForMore: async () => ({ changed: false, visible: 1 }),
    sleep: async () => {}
  };
  const beforeNavigation = new source.AccountCleanupRunner({
    storage,
    documentObject: {},
    windowObject: {},
    locationObject: {
      pathname: "/home",
      assign(url) {
        navigatedTo = url;
      }
    },
    sessionStorageObject: session,
    dependencies: {
      ...sharedDependencies,
      findTargets: () => []
    }
  });

  assert.deepEqual(await beforeNavigation.start("preview", "alice", {
    categories: selected("likes"),
    pacing: "careful",
    maxActions: 0
  }), { ok: true });
  const navigationDeadline = Date.now() + 1_000;
  while (Date.now() < navigationDeadline) {
    if (navigatedTo) break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(navigatedTo, "https://x.com/i/history/likes");
  assert.equal((await beforeNavigation.load()).phase, "navigating");
  beforeNavigation.teardown();

  const afterNavigation = new source.AccountCleanupRunner({
    storage,
    documentObject: {},
    windowObject: {},
    locationObject: { pathname: "/i/history/likes", assign() {} },
    sessionStorageObject: session,
    dependencies: {
      ...sharedDependencies,
      findTargets: () => [{
        category: "likes",
        kind: "unlike",
        article: {},
        control: {},
        author: "someone",
        id: "456"
      }]
    }
  });
  assert.deepEqual(await afterNavigation.resume({ automatic: true }), { ok: true });
  const completionDeadline = Date.now() + 1_000;
  let resumed = await afterNavigation.load();
  while (resumed?.status !== "complete" && Date.now() < completionDeadline) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    resumed = await afterNavigation.load();
  }
  assert.equal(resumed.status, "complete");
  assert.equal(resumed.stats.likes.previewed, 1);
  afterNavigation.teardown();
});

test("an account mismatch blocks before any target is scanned", async () => {
  const storage = memoryStorage();
  let scans = 0;
  const runner = new source.AccountCleanupRunner({
    storage,
    documentObject: {},
    windowObject: {},
    locationObject: { pathname: "/i/history", assign() {} },
    sessionStorageObject: sessionStorageStub(),
    dependencies: {
      getActiveHandle: () => "bob",
      waitForValue: async (read) => read(),
      isChallengePresent: () => false,
      findTargets: () => {
        scans += 1;
        return [];
      },
      performTarget: async () => ({ status: "success" }),
      scrollForMore: async () => ({ changed: false, visible: 0 }),
      sleep: async () => {}
    }
  });
  assert.deepEqual(await runner.start("preview", "alice", {
    categories: selected("bookmarks"),
    pacing: "careful",
    maxActions: 0
  }), { ok: true });
  const deadline = Date.now() + 1_000;
  let run = await runner.load();
  while (run?.status !== "blocked" && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    run = await runner.load();
  }
  assert.equal(run.status, "blocked");
  assert.equal(run.reason, "account_changed");
  assert.equal(scans, 0);
  runner.teardown();
});

test("cleanup keeps scanning while X is still extending the timeline", async () => {
  const storage = memoryStorage();
  let scrolls = 0;
  const runner = new source.AccountCleanupRunner({
    storage,
    documentObject: {},
    windowObject: {},
    locationObject: { pathname: "/i/history", assign() {} },
    sessionStorageObject: sessionStorageStub(),
    dependencies: {
      getActiveHandle: () => "alice",
      waitForValue: async (read) => read(),
      isChallengePresent: () => false,
      findTargets: () => [],
      performTarget: async () => ({ status: "success" }),
      scrollForMore: async () => ({
        changed: ++scrolls <= 20,
        visible: 0
      }),
      sleep: async () => {}
    }
  });

  assert.deepEqual(await runner.start("preview", "alice", {
    categories: selected("bookmarks"),
    pacing: "brisk",
    maxActions: 0
  }), { ok: true });

  const deadline = Date.now() + 1_000;
  let run = await runner.load();
  while (run?.status !== "complete" && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    run = await runner.load();
  }

  assert.equal(run.status, "complete");
  assert.equal(
    scrolls,
    20 + source.ACCOUNT_CLEANUP_TIMING.idleScrollLimit,
    "timeline movement must reset the consecutive empty-scroll count"
  );
  runner.teardown();
});

test("cleanup reports automatic rests and resumes visibly", async () => {
  const storage = memoryStorage();
  const session = sessionStorageStub();
  const events = [];
  const sleeps = [];
  const pacing = source.ACCOUNT_CLEANUP_PACING.brisk;
  let performed = 0;
  let verificationUrl = null;
  const runner = new source.AccountCleanupRunner({
    storage,
    documentObject: {},
    windowObject: {},
    locationObject: {
      pathname: "/i/history/likes",
      assign(url) {
        verificationUrl = url;
      }
    },
    sessionStorageObject: session,
    random: () => 0,
    dependencies: {
      getActiveHandle: () => "alice",
      waitForValue: async (read) => read(),
      isChallengePresent: () => false,
      findTargets: () => performed < pacing.batchSize
        ? [{
            category: "likes",
            kind: "unlike",
            article: {},
            control: {},
            author: "someone",
            id: String(performed + 1)
          }]
        : [],
      performTarget: async () => {
        performed += 1;
        return { status: "success" };
      },
      scrollForMore: async () => ({ changed: false, visible: 0 }),
      sleep: async (milliseconds) => {
        sleeps.push(milliseconds);
      }
    },
    onEvent: (event) => events.push(event)
  });

  assert.deepEqual(await runner.start("cleanup", "alice", {
    categories: selected("likes"),
    pacing: "brisk",
    maxActions: 0
  }), { ok: true });

  const deadline = Date.now() + 3_000;
  let run = await runner.load();
  while (Date.now() < deadline) {
    if (verificationUrl) break;
    await new Promise((resolve) => setTimeout(resolve, 5));
    run = await runner.load();
  }
  runner.teardown();
  assert.equal(verificationUrl, "https://x.com/i/history/likes");
  run = await finishEmptyCleanupVerification({ storage, session, events });

  assert.equal(run.status, "complete");
  assert.equal(run.stats.likes.completed, pacing.batchSize);
  assert.equal(events.filter((event) => event.type === "action").length, pacing.batchSize);
  assert.equal(
    events.some((event) => / visible .* pending\.$/.test(event.message)),
    false,
    "the runner must not redraw progress immediately after every action"
  );
  assert.equal(sleeps.filter((milliseconds) => milliseconds === pacing.batchPauseMs).length, 1);
  assert.ok(events.some((event) => event.message ===
    `Resting for ${Math.ceil(pacing.batchPauseMs / 1_000)} seconds after ${pacing.batchSize} actions. Deletion continues automatically.`));
  assert.ok(events.some((event) => event.message === "Continuing Likes."));
  assert.ok(events.some((event) =>
    event.message === "Fresh verification found no more likes."));
});

test("cleanup reloads from the top until a fresh pass finds nothing", async () => {
  const storage = memoryStorage();
  const session = sessionStorageStub();
  const events = [];
  let performed = 0;
  let verificationUrl = null;
  const target = (id) => ({
    category: "likes",
    kind: "unlike",
    article: {},
    control: {},
    author: "someone",
    id
  });

  const first = new source.AccountCleanupRunner({
    storage,
    documentObject: {},
    windowObject: {},
    locationObject: {
      pathname: "/i/history/likes",
      assign(url) {
        verificationUrl = url;
      }
    },
    sessionStorageObject: session,
    dependencies: {
      getActiveHandle: () => "alice",
      waitForValue: async (read) => read(),
      isChallengePresent: () => false,
      findTargets: () => performed === 0 ? [target("1")] : [],
      performTarget: async () => {
        performed += 1;
        return { status: "success" };
      },
      scrollForMore: async () => ({ changed: false, visible: 0 }),
      sleep: async () => {}
    },
    onEvent: (event) => events.push(event)
  });

  assert.deepEqual(await first.start("cleanup", "alice", {
    categories: selected("likes"),
    pacing: "brisk",
    maxActions: 0
  }), { ok: true });
  const firstDeadline = Date.now() + 1_000;
  while (Date.now() < firstDeadline) {
    if (verificationUrl) break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  first.teardown();
  assert.equal(verificationUrl, "https://x.com/i/history/likes");

  verificationUrl = null;
  const second = new source.AccountCleanupRunner({
    storage,
    documentObject: {},
    windowObject: {},
    locationObject: {
      pathname: "/i/history/likes",
      assign(url) {
        verificationUrl = url;
      }
    },
    sessionStorageObject: session,
    dependencies: {
      getActiveHandle: () => "alice",
      waitForValue: async (read) => read(),
      isChallengePresent: () => false,
      findTargets: () => performed === 1 ? [target("2")] : [],
      performTarget: async () => {
        performed += 1;
        return { status: "success" };
      },
      scrollForMore: async () => ({ changed: false, visible: 0 }),
      sleep: async () => {}
    },
    onEvent: (event) => events.push(event)
  });

  assert.deepEqual(await second.resume({ automatic: true }), { ok: true });
  const secondDeadline = Date.now() + 1_000;
  while (Date.now() < secondDeadline) {
    if (verificationUrl) break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  second.teardown();
  assert.equal(verificationUrl, "https://x.com/i/history/likes");

  const completed = await finishEmptyCleanupVerification({ storage, session, events });
  assert.equal(completed.status, "complete");
  assert.equal(completed.stats.likes.completed, 2);
  assert.equal(performed, 2);
  assert.equal(
    events.filter((event) =>
      event.message === "Reloading Likes from the top to verify that nothing was missed.").length,
    2
  );
  assert.ok(events.some((event) =>
    event.message === "Fresh verification found no more likes."));
});

test("cleanup pacing avoids long silent pauses", () => {
  assert.deepEqual(source.ACCOUNT_CLEANUP_PACING, {
    careful: {
      label: "Careful",
      minDelayMs: 2_000,
      maxDelayMs: 3_500,
      batchSize: 40,
      batchPauseMs: 20_000
    },
    balanced: {
      label: "Balanced",
      minDelayMs: 1_000,
      maxDelayMs: 1_800,
      batchSize: 60,
      batchPauseMs: 12_000
    },
    brisk: {
      label: "Brisk",
      minDelayMs: 400,
      maxDelayMs: 900,
      batchSize: 80,
      batchPauseMs: 6_000
    }
  });
});

test("cleanup reloads an unresponsive X page and retries the same action", async () => {
  const storage = memoryStorage();
  const session = sessionStorageStub();
  const events = [];
  const sleeps = [];
  let navigatedTo = null;
  const target = {
    category: "likes",
    kind: "unlike",
    article: {},
    control: {},
    author: "someone",
    id: "909"
  };
  const stalled = new source.AccountCleanupRunner({
    storage,
    documentObject: {},
    windowObject: {},
    locationObject: {
      pathname: "/i/history/likes",
      assign(url) {
        navigatedTo = url;
      }
    },
    sessionStorageObject: session,
    dependencies: {
      getActiveHandle: () => "alice",
      waitForValue: async (read) => read(),
      isChallengePresent: () => false,
      findTargets: () => [target],
      performTarget: async () => ({ status: "failed", reason: "action_not_applied" }),
      scrollForMore: async () => ({ changed: false, visible: 0 }),
      sleep: async (milliseconds) => {
        sleeps.push(milliseconds);
      }
    },
    onEvent: (event) => events.push(event)
  });

  assert.deepEqual(await stalled.start("cleanup", "alice", {
    categories: selected("likes"),
    pacing: "brisk",
    maxActions: 0
  }), { ok: true });

  const reloadDeadline = Date.now() + 1_000;
  while (Date.now() < reloadDeadline) {
    if (navigatedTo) break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  const stalledRun = await stalled.load();
  assert.equal(navigatedTo, "https://x.com/i/history/likes");
  assert.equal(stalledRun.status, "running");
  assert.equal(stalledRun.phase, "recovering");
  assert.equal(stalledRun.pageRecoveryAttempts, 1);
  assert.deepEqual(stalledRun.processed.likes, []);
  assert.equal(stalledRun.failures["likes:909"], 2);
  assert.ok(sleeps.includes(source.ACCOUNT_CLEANUP_TIMING.recoveryPauseBaseMs));
  assert.ok(events.some((event) =>
    event.message === "X didn't apply the action twice. Waiting 30 seconds before reloading Likes (1/5)."));
  assert.ok(events.some((event) =>
    event.message === "Reloading Likes now. Deletion continues automatically."));
  stalled.teardown();

  let performed = 0;
  let verificationUrl = null;
  const recovered = new source.AccountCleanupRunner({
    storage,
    documentObject: {},
    windowObject: {},
    locationObject: {
      pathname: "/i/history/likes",
      assign(url) {
        verificationUrl = url;
      }
    },
    sessionStorageObject: session,
    dependencies: {
      getActiveHandle: () => "alice",
      waitForValue: async (read) => read(),
      isChallengePresent: () => false,
      findTargets: () => performed === 0 ? [target] : [],
      performTarget: async () => {
        performed += 1;
        return { status: "success" };
      },
      scrollForMore: async () => ({ changed: false, visible: 0 }),
      sleep: async () => {}
    }
  });

  assert.deepEqual(await recovered.resume({ automatic: true }), { ok: true });
  const completionDeadline = Date.now() + 1_000;
  let completed = await recovered.load();
  while (Date.now() < completionDeadline) {
    if (verificationUrl) break;
    await new Promise((resolve) => setTimeout(resolve, 5));
    completed = await recovered.load();
  }
  completed = await recovered.load();
  assert.equal(completed.likeRateWindowActions, 1);
  assert.equal(typeof completed.likeRateWindowStartedAt, "number");
  recovered.teardown();
  assert.equal(verificationUrl, "https://x.com/i/history/likes");
  completed = await finishEmptyCleanupVerification({ storage, session });

  assert.equal(completed.status, "complete");
  assert.equal(completed.stats.likes.completed, 1);
  assert.equal(completed.stats.likes.failed, 2);
  assert.equal(completed.pageRecoveryAttempts, 0);
  assert.deepEqual(completed.failures, {});
});

/** A runner on the Likes route with harmless defaults; each test overrides what it exercises. */
function likesRunner({ storage = memoryStorage(), dependencies = {}, clock, events = [], assigned = [] } = {}) {
  return new source.AccountCleanupRunner({
    storage,
    documentObject: {},
    windowObject: {},
    locationObject: {
      pathname: "/i/history/likes",
      assign(url) {
        assigned.push(url);
      }
    },
    sessionStorageObject: sessionStorageStub(),
    ...(clock ? { clock } : {}),
    dependencies: {
      getActiveHandle: () => "alice",
      waitForValue: async (read) => read(),
      isChallengePresent: () => false,
      findTargets: () => [],
      performTarget: async () => ({ status: "success" }),
      scrollForMore: async () => ({ changed: false, visible: 0 }),
      sleep: async () => {},
      ...dependencies
    },
    onEvent: (event) => events.push(event)
  });
}

function likeTarget(id) {
  return { category: "likes", kind: "unlike", article: {}, control: {}, author: "someone", id };
}

async function waitForRun(runner, predicate) {
  const deadline = Date.now() + 1_000;
  let run = await runner.load();
  while (!predicate(run) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    run = await runner.load();
  }
  return run;
}

const likesOnly = () => ({ categories: selected("likes"), pacing: "brisk", maxActions: 0 });

test("an item that keeps going stale counts as a failed action and enters page recovery", async () => {
  const assigned = [];
  const events = [];
  let attempts = 0;
  const runner = likesRunner({
    assigned,
    events,
    dependencies: {
      findTargets: () => [likeTarget("909")],
      performTarget: async () => {
        attempts += 1;
        // An unbounded stale loop never yields to timers, which also starves --test-timeout. Throwing
        // turns that regression into a failed assertion below instead of a hung suite.
        if (attempts > 50) throw new Error("stale retries are unbounded");
        return { status: "stale", reason: "control_missing" };
      }
    }
  });
  assert.deepEqual(await runner.start("cleanup", "alice", likesOnly()), { ok: true });
  const run = await waitForRun(runner, () => assigned.length > 0);
  runner.teardown();

  // Two stale retries then a failure, twice over, and the second failure starts the reload.
  assert.equal(attempts, 2 * source.ACCOUNT_CLEANUP_TIMING.staleRetryLimit);
  assert.deepEqual(assigned, ["https://x.com/i/history/likes"]);
  assert.equal(run.phase, "recovering");
  assert.equal(run.failures["likes:909"], 2);
  assert.equal(run.stats.likes.failed, 2);
  // The reader sees a translated sentence; the internal reason code is not user copy.
  assert.ok(events.some((event) => event.message === "An account action didn't take effect. Aviary will try it again."));
});

test("a signed-in handle that stays unreadable blocks the run before any action", async () => {
  let now = 1_000_000;
  let reads = 0;
  let attempts = 0;
  const runner = likesRunner({
    clock: () => now,
    dependencies: {
      // The pass starts with a readable handle, then the profile link disappears for good.
      getActiveHandle: () => (reads++ === 0 ? "alice" : null),
      findTargets: () => [likeTarget("1")],
      performTarget: async () => {
        attempts += 1;
        return { status: "success" };
      },
      sleep: async (milliseconds) => {
        now += milliseconds;
      }
    }
  });
  assert.deepEqual(await runner.start("cleanup", "alice", likesOnly()), { ok: true });
  const run = await waitForRun(runner, (current) => current?.status === "blocked");
  runner.teardown();

  assert.equal(run.status, "blocked");
  assert.equal(run.reason, "login_required");
  assert.equal(attempts, 0, "nothing may be deleted while the account cannot be read");
});

test("an account that vanishes during the pacing wait gets no action", async () => {
  let now = 1_000_000;
  let paced = false;
  let attempts = 0;
  const runner = likesRunner({
    clock: () => now,
    dependencies: {
      // Readable at the scan, gone by the time the randomized wait before the action ends.
      getActiveHandle: () => (paced ? null : "alice"),
      findTargets: () => [likeTarget("1")],
      performTarget: async () => {
        attempts += 1;
        return { status: "success" };
      },
      sleep: async (milliseconds) => {
        paced = true;
        now += milliseconds;
      }
    }
  });
  assert.deepEqual(await runner.start("cleanup", "alice", likesOnly()), { ok: true });
  const run = await waitForRun(runner, (current) => current?.status === "blocked");
  runner.teardown();
  assert.equal(attempts, 0, "the handle is checked again after the wait, before acting");
  assert.equal(run.reason, "login_required");
});

test("a handle that disappears briefly resumes the pass on the same account", async () => {
  let now = 1_000_000;
  const handles = ["alice", null, null, "alice"];
  let attempts = 0;
  const runner = likesRunner({
    clock: () => now,
    dependencies: {
      getActiveHandle: () => (handles.length > 1 ? handles.shift() : handles[0]),
      findTargets: () => (attempts === 0 ? [likeTarget("1")] : []),
      performTarget: async () => {
        attempts += 1;
        return { status: "success" };
      },
      sleep: async (milliseconds) => {
        now += milliseconds;
      }
    }
  });
  assert.deepEqual(await runner.start("cleanup", "alice", likesOnly()), { ok: true });
  const run = await waitForRun(runner, (current) => current?.stats.likes.completed === 1);
  runner.teardown();
  assert.equal(run.stats.likes.completed, 1);
  assert.notEqual(run.status, "blocked");
});

test("a handle change or a challenge mid-scan stops the pass before the next action", async () => {
  for (const [scenario, reason] of [["handle", "account_changed"], ["challenge", "challenge_detected"]]) {
    let attempts = 0;
    let next = 0;
    const runner = likesRunner({
      dependencies: {
        // The account changes once the first action has gone through.
        getActiveHandle: () => (scenario === "handle" && attempts > 0 ? "bob" : "alice"),
        isChallengePresent: () => scenario === "challenge" && attempts > 0,
        findTargets: () => [likeTarget(String(++next))],
        performTarget: async () => {
          attempts += 1;
          return { status: "success" };
        }
      }
    });
    assert.deepEqual(await runner.start("cleanup", "alice", likesOnly()), { ok: true });
    const run = await waitForRun(runner, (current) => current?.status === "blocked");
    runner.teardown();
    assert.equal(run.reason, reason, scenario);
    assert.equal(attempts, 1, `${scenario}: exactly the action taken before the change`);
  }
});

test("a skipped item is recorded once and never retried", async () => {
  const assigned = [];
  const performed = [];
  const runner = likesRunner({
    assigned,
    dependencies: {
      findTargets: () => [likeTarget("77")],
      performTarget: async (target) => {
        performed.push(target.id);
        return { status: "skipped", reason: "control_missing" };
      }
    }
  });
  assert.deepEqual(await runner.start("cleanup", "alice", likesOnly()), { ok: true });
  // With the only item skipped, the scan runs dry and asks for the fresh verification reload.
  const run = await waitForRun(runner, () => assigned.length > 0);
  runner.teardown();
  assert.deepEqual(performed, ["77"]);
  assert.equal(run.stats.likes.skipped, 1);
  assert.equal(run.phase, "verification_reload");
});

test("a pass whose lease another tab took stops without overwriting that tab's run", async () => {
  const storage = memoryStorage();
  const events = [];
  let attempts = 0;
  const runner = likesRunner({
    storage,
    events,
    dependencies: {
      findTargets: () => [likeTarget(String(attempts + 1))],
      performTarget: async () => {
        attempts += 1;
        // Another tab claims the run while this one is mid-action.
        const stored = storage.raw.get(source.ACCOUNT_CLEANUP_KEY);
        stored.ownerId = "another-tab";
        return { status: "success" };
      }
    }
  });
  assert.deepEqual(await runner.start("cleanup", "alice", likesOnly()), { ok: true });
  const deadline = Date.now() + 1_000;
  while (!events.some((event) => event.type === "error") && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  runner.teardown();
  assert.ok(events.some((event) => event.message === "This cleanup moved to another X tab."));
  assert.equal(attempts, 1);
  assert.equal(storage.raw.get(source.ACCOUNT_CLEANUP_KEY).ownerId, "another-tab");
});

test("the controller resumes only the pass this tab owns when the page loads", async () => {
  const saved = {
    document: globalThis.document,
    window: globalThis.window,
    location: globalThis.location,
    sessionStorage: globalThis.sessionStorage
  };
  const run = source.createAccountCleanupRun({
    account: "alice",
    ownerId: "tab-1",
    mode: "cleanup",
    options: likesOnly()
  });
  const context = (storage) => ({
    storage,
    diagnostics: { info() {}, warn() {} },
    auditLog: { record: async () => {} },
    refreshControlCenter() {}
  });
  try {
    // No profile link renders, so a resumed pass waits for the account instead of acting.
    globalThis.document = { querySelector: () => null, querySelectorAll: () => [] };
    globalThis.window = globalThis;
    globalThis.location = { pathname: "/i/history/likes", assign() {} };
    globalThis.sessionStorage = sessionStorageStub();

    source.writeAccountCleanupTabToken("tab-1");
    await source.accountCleanupFeature.init(context(memoryStorage({ [source.ACCOUNT_CLEANUP_KEY]: run })));
    assert.equal(source.getAccountCleanupStatus().runningInThisTab, true, "the owning tab resumes");
    source.accountCleanupFeature.destroy(context(memoryStorage()));

    source.writeAccountCleanupTabToken("tab-2");
    await source.accountCleanupFeature.init(context(memoryStorage({ [source.ACCOUNT_CLEANUP_KEY]: run })));
    assert.equal(source.getAccountCleanupStatus().runningInThisTab, false, "another tab leaves it alone");
    source.accountCleanupFeature.destroy(context(memoryStorage()));
  } finally {
    Object.assign(globalThis, saved);
  }
});

test("cleanup waits for X's 500-action Like window before action 501", async () => {
  let now = 10 * 60_000;
  const ownerId = "tab-rate-window";
  const run = source.createAccountCleanupRun({
    account: "alice",
    ownerId,
    mode: "cleanup",
    options: {
      categories: selected("likes"),
      pacing: "brisk",
      maxActions: 0
    },
    now
  });
  run.likeRateWindowStartedAt = now - (5 * 60_000);
  run.likeRateWindowActions = source.ACCOUNT_CLEANUP_TIMING.likeRateWindowActionLimit;
  run.stats.likes.completed = source.ACCOUNT_CLEANUP_TIMING.likeRateWindowActionLimit;
  run.leaseUntil = 0;

  const storage = memoryStorage({ [source.ACCOUNT_CLEANUP_KEY]: run });
  const session = sessionStorageStub();
  source.writeAccountCleanupTabToken(ownerId, session);
  const sleeps = [];
  const events = [];
  let performed = 0;
  let navigatedTo = null;
  const runner = new source.AccountCleanupRunner({
    storage,
    documentObject: {},
    windowObject: {},
    locationObject: {
      pathname: "/i/history/likes",
      assign(url) {
        navigatedTo = url;
      }
    },
    sessionStorageObject: session,
    clock: () => now,
    dependencies: {
      getActiveHandle: () => "alice",
      waitForValue: async (read) => read(),
      isChallengePresent: () => false,
      findTargets: () => [{
        category: "likes",
        kind: "unlike",
        article: {},
        control: {},
        author: "someone",
        id: "501"
      }],
      performTarget: async () => {
        performed += 1;
        return { status: "success" };
      },
      scrollForMore: async () => ({ changed: false, visible: 0 }),
      sleep: async (milliseconds) => {
        sleeps.push(milliseconds);
        now += milliseconds;
      }
    },
    onEvent: (event) => events.push(event)
  });

  assert.deepEqual(await runner.resume({ automatic: true }), { ok: true });
  const deadline = Date.now() + 1_000;
  while (Date.now() < deadline) {
    if (navigatedTo) break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }

  const waited = (10 * 60_000) + source.ACCOUNT_CLEANUP_TIMING.rateWindowGraceMs;
  const saved = await runner.load();
  assert.equal(performed, 0);
  assert.deepEqual(sleeps, [waited]);
  assert.equal(navigatedTo, "https://x.com/i/history/likes");
  assert.equal(saved.phase, "recovering");
  assert.equal(saved.likeRateWindowStartedAt, null);
  assert.equal(saved.likeRateWindowActions, 0);
  assert.ok(events.some((event) => event.message ===
    "X's 500-action Like limit was reached. Waiting 10 minutes for the next window. Deletion continues automatically."));
  assert.ok(events.some((event) =>
    event.message === "Reloading Likes for the next X rate window."));
  runner.teardown();
});

test("archive-before-delete captures posts tagged Deleted by cleanup before clicking delete and fails closed on capture error", async () => {
  const { BookmarkStore } = await importSourceModule("src/features/library/bookmarks.ts");
  const storage = memoryStorage();
  const session = sessionStorageStub();
  const order = [];
  const performed = [];
  let visible = [
    { category: "posts", kind: "delete", article: {}, control: {}, author: "alice", id: "1001" },
    { category: "posts", kind: "delete", article: {}, control: {}, author: "alice", id: "1002" }
  ];
  const bookmarks = new BookmarkStore(storage);
  const assigned = [];

  const runner = new source.AccountCleanupRunner({
    storage,
    documentObject: {},
    windowObject: {},
    locationObject: {
      pathname: "/alice",
      assign(url) {
        assigned.push(url);
      }
    },
    sessionStorageObject: session,
    dependencies: {
      getActiveHandle: () => "alice",
      waitForValue: async (read) => read(),
      isChallengePresent: () => false,
      findTargets: () => visible,
      captureBeforeDelete: async (target) => {
        order.push(`capture:${target.id}`);
        if (target.id === "1002") {
          throw new Error("storage quota exceeded");
        }
        return source.archiveCleanupTarget(bookmarks, target);
      },
      performTarget: async (target) => {
        order.push(`delete:${target.id}`);
        performed.push(target.id);
        visible = visible.filter((item) => item.id !== target.id);
        return { status: "success" };
      },
      scrollForMore: async () => ({ changed: false, visible: visible.length }),
      sleep: async () => {}
    }
  });

  const started = await runner.start("cleanup", "alice", {
    categories: selected("posts"),
    pacing: "brisk",
    maxActions: 0
  });
  assert.equal(started.ok, true);
  const run = await waitForRun(runner, () => assigned.length > 0);
  runner.teardown();

  assert.deepEqual(order, ["capture:1001", "delete:1001", "capture:1002"]);
  assert.deepEqual(performed, ["1001"], "post 1002 must never be deleted when capture fails");
  assert.equal(run.stats.posts.completed, 1);
  assert.equal(run.stats.posts.skipped, 1);

  const savedStore = new BookmarkStore(storage);
  await savedStore.load();
  const archived = savedStore.findByTweetId("1001");
  assert.ok(archived, "deleted post must be saved in the local library");
  assert.ok(archived.tags.includes("deleted-by-cleanup"));
  assert.equal(archived.folder, "Deleted by cleanup");
  const article = { category: "posts", kind: "delete", article: {}, control: {}, author: "alice", id: "1003" };
  await source.archiveCleanupTarget(savedStore, article, "Eliminadas en la limpieza");
  assert.equal(savedStore.findByTweetId("1003").folder, "Eliminadas en la limpieza", "named in the reader's language");
  await source.archiveCleanupTarget(savedStore, article, "Deleted by cleanup");
  assert.equal(savedStore.findByTweetId("1003").folder, "Eliminadas en la limpieza", "a copy stays in its folder");
  assert.equal(archived.url, "https://x.com/alice/status/1001");
  assert.equal(savedStore.findByTweetId("1002"), null);
});

test("a post whose row keeps showing another post is skipped after a few looks, never deleted", async () => {
  const storage = memoryStorage();
  const session = sessionStorageStub();
  const captured = [];
  const performed = [];
  const assigned = [];
  const visible = [{ category: "posts", kind: "delete", article: {}, control: {}, author: "alice", id: "1001" }];

  const runner = new source.AccountCleanupRunner({
    storage,
    documentObject: {},
    windowObject: {},
    locationObject: { pathname: "/alice", assign: (url) => assigned.push(url) },
    sessionStorageObject: session,
    dependencies: {
      getActiveHandle: () => "alice",
      waitForValue: async (read) => read(),
      isChallengePresent: () => false,
      findTargets: () => visible,
      captureBeforeDelete: async (target) => {
        captured.push(target.id);
        return "stale";
      },
      performTarget: async (target) => {
        performed.push(target.id);
        return { status: "success" };
      },
      scrollForMore: async () => ({ changed: false, visible: visible.length }),
      sleep: async () => {}
    }
  });

  const started = await runner.start("cleanup", "alice", {
    categories: selected("posts"),
    pacing: "brisk",
    maxActions: 0
  });
  assert.equal(started.ok, true);
  const run = await waitForRun(runner, (current) => current.stats.posts.skipped > 0 || assigned.length > 0);
  runner.teardown();

  assert.deepEqual(performed, [], "a post whose copy never matched must not be deleted");
  assert.equal(run.stats.posts.skipped, 1);
  assert.equal(captured.length, source.ACCOUNT_CLEANUP_TIMING.staleRetryLimit, "it looks again a bounded number of times");
});

test("an archived post found again after its row changed is checked against the keep rules before it goes", async () => {
  const storage = memoryStorage();
  const performed = [];
  let looks = 0;
  const runner = new source.AccountCleanupRunner({
    storage,
    documentObject: {},
    windowObject: {},
    locationObject: { pathname: "/alice/status/111", assign: () => {} },
    sessionStorageObject: sessionStorageStub(),
    dependencies: {
      getActiveHandle: () => "alice",
      waitForValue: async (read) => read(),
      isChallengePresent: () => false,
      isStatusMissing: () => false,
      // The first look reads a row X was reusing; every later look finds the post itself.
      findStatusTarget: (id, author) => {
        looks += 1;
        const text = looks === 1 ? "someone else's post" : "keep this one";
        return { category: "posts", kind: "delete", article: { text }, control: {}, author, id };
      },
      evaluateKeepRules: (target) => (target.article.text === "keep this one" ? "keyword" : null),
      captureBeforeDelete: async () => "stale",
      performTarget: async (target) => {
        performed.push(target.id);
        return { status: "success" };
      },
      sleep: async () => {}
    }
  });

  const started = await runner.start("cleanup", "alice", {
    categories: selected(),
    pacing: "brisk",
    maxActions: 0,
    archiveBeforeDelete: true,
    archiveIds: ["111"]
  });
  assert.equal(started.ok, true);
  const run = await waitForRun(runner, (current) => current.archiveOutcomes?.["111"] !== undefined);
  runner.teardown();

  assert.deepEqual(performed, [], "a post the keep rules protect must never be deleted");
  assert.equal(run.archiveOutcomes["111"], "kept");
});

test("only a delete the run made goes on the record Check again reads, never a post that was already gone (F531)", async () => {
  const archivePass = async (id, { missing, failRecord = false }) => {
    const storage = memoryStorage();
    const recordErrors = [];
    const runner = new source.AccountCleanupRunner({
      storage,
      onRecordError: (error) => recordErrors.push(error.message),
      documentObject: {},
      windowObject: {},
      locationObject: { pathname: `/alice/status/${id}`, assign: () => {} },
      sessionStorageObject: sessionStorageStub(),
      dependencies: {
        getActiveHandle: () => "alice",
        waitForValue: async (read) => read(),
        isChallengePresent: () => false,
        isStatusMissing: () => missing,
        findStatusTarget: (statusId, author) =>
          missing ? null : { category: "posts", kind: "delete", article: {}, control: {}, author, id: statusId },
        evaluateKeepRules: () => null,
        performTarget: async () => ({ status: "success" }),
        sleep: async () => {},
        ...(failRecord
          ? { recordDeletion: async () => { throw new Error("quota exceeded"); } }
          : {})
      }
    });
    await runner.start("cleanup", "alice", {
      categories: selected(),
      pacing: "brisk",
      maxActions: 0,
      archiveBeforeDelete: false,
      archiveIds: [id]
    });
    const run = await waitForRun(runner, (current) => current.archiveOutcomes?.[id] !== undefined || current.status === "blocked");
    runner.teardown();
    return {
      outcome: run.archiveOutcomes[id],
      record: await source.readConfirmedDeletions(storage, "Alice"),
      ...(failRecord ? { status: run.status, recordErrors } : {})
    };
  };

  assert.deepEqual(await archivePass("111", { missing: false }), { outcome: "deleted", record: ["111"] });
  assert.deepEqual(await archivePass("222", { missing: true }), { outcome: "already_gone", record: [] });
  // The record only feeds Check again. A write that fails never costs the delete its outcome.
  const unrecorded = await archivePass("333", { missing: false, failRecord: true });
  assert.equal(unrecorded.outcome, "deleted");
  assert.notEqual(unrecorded.status, "blocked");
  assert.deepEqual(unrecorded.recordErrors, ["quota exceeded"]);
});

test("a post Check again found back is tried again by the next run, and the old run keeps its totals (F531)", async () => {
  const storage = memoryStorage();
  const store = new source.AccountCleanupStore(storage, () => 1_000);
  const options = { categories: selected("posts"), pacing: "brisk", maxActions: 0 };
  const first = await store.start("alice", "tab-a", "cleanup", options);
  await storage.set(source.ACCOUNT_CLEANUP_KEY, {
    ...first.run,
    status: "complete",
    deletedIds: ["111", "222"],
    archiveOutcomes: { 111: "deleted", 222: "deleted", 333: "kept" },
    archiveDeletedCount: 2
  });

  await store.forgetDeletions("Alice", ["111", "333"]);
  const finished = await store.load();
  assert.deepEqual(finished.deletedIds, ["222"]);
  assert.deepEqual(Object.keys(finished.archiveOutcomes).sort(), ["222", "333"], "a kept post's outcome stays");
  assert.equal(finished.archiveDeletedCount, 2, "the finished run's totals stay as they were");

  const next = await store.start("alice", "tab-a", "cleanup", options);
  assert.deepEqual(next.run.deletedIds, ["222"], "only 111 is tried again");

  await storage.set(source.ACCOUNT_CLEANUP_KEY, { ...next.run, status: "complete", account: "bob", deletedIds: ["222"] });
  await store.forgetDeletions("alice", ["222"]);
  assert.deepEqual((await store.load()).deletedIds, ["222"], "another account's run is never touched");
});

test("a tab Check again sent to its posts and replies asks for the cleanup code at startup (F531)", () => {
  const session = sessionStorageStub();
  assert.equal(source.deletedPostsCheckPending("/Alice/with_replies", session), false);
  session.setItem(source.DELETED_CHECK_PENDING_KEY, "alice");
  assert.equal(source.deletedPostsCheckPending("/Alice/with_replies/", session), true);
  assert.equal(source.deletedPostsCheckPending("/alice", session), false, "only on the page it was sent to");
  assert.equal(session.getItem(source.DELETED_CHECK_PENDING_KEY), "alice", "reading it at startup leaves it for the check");
  const blocked = { getItem() { throw new Error("The operation is insecure."); } };
  assert.equal(source.deletedPostsCheckPending("/alice/with_replies", blocked), false);
});

/** Runs a posts cleanup over two posts against a real library, with whatever storage is given. */
async function runPostsWithLibrary(bookmarks, targets) {
  const performed = [];
  const events = [];
  const assigned = [];
  const storage = memoryStorage();
  let visible = targets;
  const runner = new source.AccountCleanupRunner({
    storage,
    documentObject: {},
    windowObject: {},
    locationObject: { pathname: "/alice", assign: (url) => assigned.push(url) },
    sessionStorageObject: sessionStorageStub(),
    dependencies: {
      getActiveHandle: () => "alice",
      waitForValue: async (read) => read(),
      isChallengePresent: () => false,
      findTargets: () => visible,
      captureBeforeDelete: (target) => source.archiveCleanupTarget(bookmarks, target),
      performTarget: async (target) => {
        performed.push(target.id);
        visible = visible.filter((item) => item.id !== target.id);
        return { status: "success" };
      },
      scrollForMore: async () => ({ changed: false, visible: visible.length }),
      sleep: async () => {}
    },
    onEvent: (event) => events.push(event)
  });
  await runner.start("cleanup", "alice", { categories: selected("posts"), pacing: "brisk", maxActions: 0 });
  const run = await waitForRun(runner, (state) => assigned.length > 0 || state.status === "blocked");
  runner.teardown();
  return { performed, events, run };
}

/** The smallest library BookmarkStore allows. */
const LIBRARY_LIMIT = 64;

const savedPosts = (count, from = Date.parse("2026-01-01T00:00:00.000Z")) =>
  Array.from({ length: count }, (_, index) => ({
    tweetId: `19000000000000001${String(index).padStart(2, "0")}`,
    handle: "bob",
    text: `saved ${index}`,
    url: null,
    capturedAt: new Date(from + index * 1_000).toISOString(),
    sourceOperation: "Bookmarks"
  }));

const ownPost = (id) => ({ category: "posts", kind: "delete", article: {}, control: {}, author: "alice", id });

test("a copy the browser refuses to store stops the delete it was made for", async () => {
  const { BookmarkStore } = await importSourceModule("src/features/library/bookmarks.ts");
  const refusing = memoryStorage();
  refusing.set = async () => {
    throw new Error("QuotaExceededError");
  };
  const { performed, run } = await runPostsWithLibrary(new BookmarkStore(refusing), [
    ownPost("1900000000000000001"),
    ownPost("1900000000000000002")
  ]);
  assert.deepEqual(performed, [], "nothing may be deleted while its copy exists only in memory");
  assert.equal(run.stats.posts.skipped, 2);
});

test("a full library pauses the cleanup instead of trading saved posts for copies", async () => {
  const { BookmarkStore, BOOKMARKS_KEY } = await importSourceModule("src/features/library/bookmarks.ts");
  const library = memoryStorage();
  const bookmarks = new BookmarkStore(library, LIBRARY_LIMIT);
  await bookmarks.mirror(savedPosts(LIBRARY_LIMIT - 1));
  const { performed, run, events } = await runPostsWithLibrary(bookmarks, [
    ownPost("1900000000000000012"),
    ownPost("1900000000000000013")
  ]);
  assert.deepEqual(performed, ["1900000000000000012"], "the one free slot is used, then it stops");
  assert.equal(run.status, "blocked");
  assert.equal(run.reason, "library_full");
  assert.match(events.at(-1).message, /Saved posts is full/);
  const kept = library.raw.get(BOOKMARKS_KEY).entries.map((entry) => entry.tweetId);
  assert.equal(kept.length, LIBRARY_LIMIT);
  assert.ok(savedPosts(LIBRARY_LIMIT - 1).every((post) => kept.includes(post.tweetId)));
});

test("a library over its limit drops ordinary bookmarks before copies of deleted posts", async () => {
  const { BookmarkStore, CLEANUP_COPY_TAG } = await importSourceModule("src/features/library/bookmarks.ts");
  const store = new BookmarkStore(memoryStorage(), LIBRARY_LIMIT);
  assert.equal(
    await store.saveCleanupCopy({ tweetId: "1900000000000000021", text: "gone from X", tags: [CLEANUP_COPY_TAG] }),
    "saved"
  );
  // Newer than the copy, so trimming by age alone would drop the copy first.
  await store.mirror(savedPosts(LIBRARY_LIMIT + 5, Date.now() + 60_000));
  const kept = store.list().map((entry) => entry.tweetId);
  assert.equal(kept.length, LIBRARY_LIMIT);
  assert.ok(kept.includes("1900000000000000021"));
  await store.upsert({ tweetId: "1900000000000000022", text: "one more" });
  const after = store.list().map((entry) => entry.tweetId);
  assert.equal(after.length, LIBRARY_LIMIT);
  assert.ok(after.includes("1900000000000000021") && after.includes("1900000000000000022"));
});

test("keep-rules protect pinned, recent, and high-engagement posts without ever deleting them", async () => {
  const nowMs = Date.parse("2026-12-18T12:00:00.000Z");
  const oldDateMs = Date.parse("2026-01-01T12:00:00.000Z");
  const recentDateMs = Date.parse("2026-12-15T12:00:00.000Z");
  const domMod = await importSourceModule("src/features/account-cleanup/dom.ts");

  const rules = { minAgeDays: 30, minLikes: 50, minReposts: 10, keepPinned: true };
  assert.equal(
    domMod.shouldKeepAccountCleanupTarget("posts", { createdAtMs: oldDateMs, likes: 0, reposts: 0, pinned: true }, rules, nowMs),
    "pinned"
  );
  assert.equal(
    domMod.shouldKeepAccountCleanupTarget("posts", { createdAtMs: recentDateMs, likes: 0, reposts: 0, pinned: false }, rules, nowMs),
    "age"
  );
  assert.equal(
    domMod.shouldKeepAccountCleanupTarget("posts", { createdAtMs: oldDateMs, likes: 50, reposts: 0, pinned: false }, rules, nowMs),
    "likes"
  );
  assert.equal(
    domMod.shouldKeepAccountCleanupTarget("posts", { createdAtMs: oldDateMs, likes: 5, reposts: 10, pinned: false }, rules, nowMs),
    "reposts"
  );
  assert.equal(
    domMod.shouldKeepAccountCleanupTarget("posts", { createdAtMs: oldDateMs, likes: 5, reposts: 2, pinned: false }, rules, nowMs),
    null
  );
  // Likes apply only the date rule where a date exists; engagement/pinned thresholds do not apply.
  assert.equal(
    domMod.shouldKeepAccountCleanupTarget("likes", { createdAtMs: oldDateMs, likes: 9999, reposts: 500, pinned: true }, rules, nowMs),
    null
  );
  assert.equal(
    domMod.shouldKeepAccountCleanupTarget("likes", { createdAtMs: recentDateMs, likes: 0, reposts: 0, pinned: false }, rules, nowMs),
    "age"
  );
  assert.equal(
    domMod.shouldKeepAccountCleanupTarget("bookmarks", { createdAtMs: null, likes: 9999, reposts: 500, pinned: true }, rules, nowMs),
    null
  );

  const storage = memoryStorage();
  const session = sessionStorageStub();
  const performed = [];
  const assigned = [];
  let visible = [
    { category: "posts", kind: "delete", article: {}, control: {}, author: "alice", id: "2001" },
    { category: "posts", kind: "delete", article: {}, control: {}, author: "alice", id: "2002" }
  ];
  const runner = new source.AccountCleanupRunner({
    storage,
    documentObject: {},
    windowObject: {},
    locationObject: {
      pathname: "/alice",
      assign(url) {
        assigned.push(url);
      }
    },
    sessionStorageObject: session,
    clock: () => nowMs,
    dependencies: {
      getActiveHandle: () => "alice",
      waitForValue: async (read) => read(),
      isChallengePresent: () => false,
      findTargets: () => visible,
      evaluateKeepRules: (target) => (target.id === "2001" ? "likes" : null),
      captureBeforeDelete: async () => true,
      performTarget: async (target) => {
        performed.push(target.id);
        visible = visible.filter((item) => item.id !== target.id);
        return { status: "success" };
      },
      scrollForMore: async () => ({ changed: false, visible: visible.length }),
      sleep: async () => {}
    }
  });

  assert.deepEqual(
    await runner.start("cleanup", "alice", {
      categories: selected("posts"),
      pacing: "brisk",
      maxActions: 0,
      keepRules: rules
    }),
    { ok: true }
  );
  const run = await waitForRun(runner, () => assigned.length > 0);
  runner.teardown();

  assert.deepEqual(performed, ["2002"], "kept post 2001 must never receive a delete click");
  assert.equal(run.stats.posts.kept, 1);
  assert.equal(run.stats.posts.completed, 1);
});

test("the profile post count is read once X draws it, not only at the first look", async () => {
  const storage = memoryStorage();
  const assigned = [];
  const counts = [null, null, 0];
  const runner = new source.AccountCleanupRunner({
    storage,
    documentObject: {},
    windowObject: {},
    locationObject: { pathname: "/alice", assign(url) { assigned.push(url); } },
    sessionStorageObject: sessionStorageStub(),
    dependencies: {
      getActiveHandle: () => "alice",
      waitForValue: async (read) => {
        for (let attempt = 0; attempt < 5; attempt += 1) {
          const value = read();
          if (value) return value;
        }
        return null;
      },
      readProfilePostCount: () => (counts.length > 0 ? counts.shift() : 0),
      isChallengePresent: () => false,
      findTargets: () => [],
      evaluateKeepRules: () => null,
      captureBeforeDelete: async () => true,
      performTarget: async () => ({ status: "success" }),
      scrollForMore: async () => ({ changed: false, visible: 0 }),
      sleep: async () => {}
    }
  });
  await runner.start("cleanup", "alice", {
    categories: selected("posts"),
    pacing: "brisk",
    maxActions: 0,
    keepRules: { minAgeDays: 0, minLikes: 0, minReposts: 0, keepPinned: false }
  });
  const run = await waitForRun(runner, (current) => current?.profilePostCountBefore !== null || assigned.length > 0);
  runner.teardown();
  assert.equal(run.profilePostCountBefore, 0, "a header drawn a moment late, even one saying zero, is still read");
});

test("pause and stop mid-capture never fire destructive clicks or overwrite status back to running (F379)", async () => {
  for (const action of ["pause", "stop"]) {
    const storage = memoryStorage();
    const session = sessionStorageStub();
    const events = [];
    const performed = [];
    let releaseCapture = null;
    let captureEntered = null;
    const enteredPromise = new Promise((resolve) => {
      captureEntered = resolve;
    });

    const runner = new source.AccountCleanupRunner({
      storage,
      documentObject: {},
      windowObject: {},
      locationObject: { pathname: "/alice", assign() {} },
      sessionStorageObject: session,
      onEvent: (event) => events.push(event),
      dependencies: {
        getActiveHandle: () => "alice",
        waitForValue: async (read) => read(),
        isChallengePresent: () => false,
        findTargets: () => [
          { category: "posts", kind: "delete", id: "3001", author: "alice", article: {}, control: { isConnected: true } }
        ],
        evaluateKeepRules: () => null,
        captureBeforeDelete: async () => {
          captureEntered();
          await new Promise((resolve) => {
            releaseCapture = resolve;
          });
          return true;
        },
        performTarget: async (target) => {
          performed.push(target.id);
          return { status: "success" };
        },
        scrollForMore: async () => ({ changed: false, visible: 0 }),
        sleep: async () => {}
      }
    });

    assert.deepEqual(
      await runner.start("cleanup", "alice", {
        categories: selected("posts"),
        pacing: "brisk",
        maxActions: 0,
        archiveBeforeDelete: true
      }),
      { ok: true }
    );
    await enteredPromise;
    const outcome = action === "pause" ? await runner.pause() : await runner.stop();
    assert.equal(outcome.ok, true, `${action} must succeed`);
    releaseCapture();
    await new Promise((resolve) => setTimeout(resolve, 25));
    runner.teardown();

    const persisted = await runner.load();
    assert.equal(performed.length, 0, `${action}: no destructive click may fire after abort`);
    assert.equal(persisted.status, action === "pause" ? "paused" : "stopped", `${action}: status must remain ${action}d`);
    assert.equal(
      events.some((event) => event.type === "error"),
      false,
      `${action}: must not emit spurious lock-lost error`
    );
  }
});
