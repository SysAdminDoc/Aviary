import assert from "node:assert/strict";
import { test } from "node:test";
import { importSourceModule } from "./helpers/source-import.mjs";

function makeMemoryStorage() {
  const map = new Map();
  return {
    async get(key, fallback) {
      return map.has(key) ? structuredClone(map.get(key)) : structuredClone(fallback);
    },
    async set(key, value) {
      map.set(key, structuredClone(value));
    },
    async remove(key) {
      map.delete(key);
    }
  };
}

function makeSession() {
  const map = new Map();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

function makeDoc({ errorDetail = "", primaryText = "", hasTweet = false, captcha = false } = {}) {
  const makeEl = (text, insideTweet = false) => ({
    textContent: text,
    closest: (sel) => (insideTweet && sel.includes("article") ? {} : null),
    querySelector: (sel) => (hasTweet && sel.includes("article") ? {} : null)
  });
  return {
    querySelector(sel) {
      if (sel === '[data-testid="captcha"]') return captcha ? {} : null;
      if (sel === '[data-testid="error-detail"]') return errorDetail ? makeEl(errorDetail, false) : null;
      if (sel === '[data-testid="primaryColumn"]') return primaryText ? makeEl(primaryText, false) : null;
      return null;
    }
  };
}

test("F448: route guards accept known X redirect pairs without resetting the pass", async () => {
  const state = await importSourceModule("src/features/account-cleanup/state.ts");

  assert.equal(state.accountCleanupRouteMatches("likes", "alice", "/i/history/likes"), true);
  assert.equal(state.accountCleanupRouteMatches("likes", "alice", "/alice/likes"), true);
  assert.equal(state.accountCleanupRouteMatches("likes", "alice", "/likes"), true);
  assert.equal(state.accountCleanupRouteMatches("likes", "alice", "/bob/likes"), false);

  assert.equal(state.accountCleanupRouteMatches("posts", "alice", "/alice"), true);
  assert.equal(state.accountCleanupRouteMatches("posts", "alice", "/alice/with_replies"), false, "posts must navigate to /alice first before accepting redirect");
  assert.equal(state.accountCleanupRouteMatches("posts", "alice", "/alice/with_replies", { allowRedirect: true }), true);
  assert.equal(state.accountCleanupRouteMatches("replies", "alice", "/alice/with_replies"), true);
  assert.equal(state.accountCleanupRouteMatches("replies", "alice", "/alice"), false, "replies must navigate to /with_replies first before accepting redirect");
  assert.equal(state.accountCleanupRouteMatches("replies", "alice", "/alice", { allowRedirect: true }), true);
  assert.equal(state.accountCleanupRouteMatches("replies", "alice", "/bob/with_replies", { allowRedirect: true }), false);

  assert.equal(state.accountCleanupRouteMatches("bookmarks", "alice", "/i/history"), true);
  assert.equal(state.accountCleanupRouteMatches("bookmarks", "alice", "/i/bookmarks"), true);
});

test("F448: classifyAccountCleanupBlock detects rate-limit, account-lock, and challenge walls without false positives on tweets", async () => {
  const { classifyAccountCleanupBlock } = await importSourceModule("src/features/account-cleanup/dom.ts");

  assert.equal(
    classifyAccountCleanupBlock(makeDoc({ primaryText: "Something went wrong. Try reloading." }), { pathname: "/alice" }),
    "rate_limited"
  );
  assert.equal(
    classifyAccountCleanupBlock(makeDoc({ errorDetail: "Rate limit exceeded. Try again later." }), { pathname: "/i/history/likes" }),
    "rate_limited"
  );
  assert.equal(
    classifyAccountCleanupBlock(makeDoc({ primaryText: "Your account is locked." }), { pathname: "/alice" }),
    "account_locked"
  );
  assert.equal(
    classifyAccountCleanupBlock(makeDoc(), { pathname: "/account/access" }),
    "account_locked"
  );
  assert.equal(
    classifyAccountCleanupBlock(makeDoc(), { pathname: "/i/flow/challenge" }),
    "challenge_detected"
  );
  // A user post mentioning "Something went wrong. Try reloading." inside a populated timeline must NOT trigger a wall!
  assert.equal(
    classifyAccountCleanupBlock(makeDoc({ primaryText: "Something went wrong. Try reloading.", hasTweet: true }), { pathname: "/alice" }),
    null
  );
});

test("F448: runner surfaces rate_limited block instead of empty timeline and keeps archiveOutcomes bounded at 5,000", async () => {
  const { AccountCleanupRunner } = await importSourceModule("src/features/account-cleanup/runner.ts");
  const {
    defaultAccountCleanupCategories,
    defaultAccountCleanupKeepRules,
    createAccountCleanupRun,
    recordAccountCleanupArchiveOutcome
  } = await importSourceModule("src/features/account-cleanup/state.ts");

  // 1. Rate-limit wall surfaces blocked reason instead of completing as "empty timeline"
  const events = [];
  const storage = makeMemoryStorage();
  const session = makeSession();
  let assignedUrl = null;
  const runner = new AccountCleanupRunner({
    storage,
    sessionStorageObject: session,
    documentObject: makeDoc({ primaryText: "Something went wrong. Try reloading." }),
    windowObject: {},
    locationObject: {
      pathname: "/likes",
      assign(url) { assignedUrl = url; }
    },
    dependencies: {
      getActiveHandle: () => "alice",
      isChallengePresent: () => false,
      findTargets: () => [],
      scrollForMore: async () => ({ changed: false, visible: 0 }),
      sleep: async () => {},
      waitForValue: async (fn) => fn()
    },
    onEvent: (ev) => events.push(ev)
  });

  const categories = defaultAccountCleanupCategories();
  categories.likes = true;
  await runner.start("cleanup", "alice", {
    categories,
    pacing: "brisk",
    maxActions: 0,
    archiveBeforeDelete: false,
    keepRules: defaultAccountCleanupKeepRules()
  });
  await new Promise((r) => setTimeout(r, 60));
  const finalRun = await runner.load();

  assert.equal(assignedUrl, null, "/likes redirect must be accepted without re-navigating");
  assert.equal(finalRun?.status, "blocked");
  assert.equal(finalRun?.reason, "rate_limited");
  assert.ok(events.some((e) => e.type === "blocked" && /rate-limited/i.test(e.message)));

  // 2. archiveOutcomes stays strictly bounded at 5,000, preserves newly inserted pre-2010 IDs,
  //    preserves legacy >5,000 deleted counts on normalize, and decrements if replaced
  const { normalizeAccountCleanupRun } = await importSourceModule("src/features/account-cleanup/state.ts");
  const run = createAccountCleanupRun({
    account: "alice",
    ownerId: "tab-1",
    mode: "cleanup",
    options: { categories, pacing: "brisk", maxActions: 0 }
  });
  for (let i = 1; i <= 5_050; i += 1) {
    recordAccountCleanupArchiveOutcome(run, String(1900000000000000000n + BigInt(i)), "deleted");
  }
  assert.equal(Object.keys(run.archiveOutcomes).length, 5_000);
  assert.equal(run.archiveDeletedCount, 5_050);
  // Pre-2010 numeric ID (< 2^32 - 1) must NOT be immediately evicted on insertion
  recordAccountCleanupArchiveOutcome(run, "12345678", "deleted");
  assert.equal(run.archiveOutcomes["12345678"], "deleted");
  assert.equal(run.archiveDeletedCount, 5_051);
  // Replacing a deleted outcome decrements archiveDeletedCount
  recordAccountCleanupArchiveOutcome(run, "12345678", "skipped");
  assert.equal(run.archiveDeletedCount, 5_050);

  // Legacy run without archiveDeletedCount (or null) preserves raw >5,000 deletion count on normalize
  const legacyOutcomes = {};
  for (let i = 1; i <= 5_020; i += 1) legacyOutcomes[String(1900000000000000000n + BigInt(i))] = "deleted";
  const normalizedLegacy = normalizeAccountCleanupRun({ ...run, archiveOutcomes: legacyOutcomes, archiveDeletedCount: null });
  assert.equal(Object.keys(normalizedLegacy.archiveOutcomes).length, 5_000);
  assert.equal(normalizedLegacy.archiveDeletedCount, 5_020);

  // 3. Account-lock wall on /account/access blocks immediately even when activeHandle is absent (never "login_required")
  const lockStorage = makeMemoryStorage();
  const lockRunner = new AccountCleanupRunner({
    storage: lockStorage,
    sessionStorageObject: makeSession(),
    documentObject: makeDoc({ primaryText: "Your account is locked." }),
    windowObject: {},
    locationObject: { pathname: "/account/access", assign() {} },
    dependencies: {
      getActiveHandle: () => null,
      isChallengePresent: () => false,
      sleep: async () => {},
      waitForValue: async (fn) => fn()
    }
  });
  await lockRunner.start("cleanup", "alice", {
    categories,
    pacing: "brisk",
    maxActions: 0,
    archiveBeforeDelete: false,
    keepRules: defaultAccountCleanupKeepRules()
  });
  await new Promise((r) => setTimeout(r, 40));
  const lockedRun = await lockRunner.load();
  assert.equal(lockedRun?.status, "blocked");
  assert.equal(lockedRun?.reason, "account_locked");
});
