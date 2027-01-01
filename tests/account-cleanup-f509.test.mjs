import assert from "node:assert/strict";
import { test } from "node:test";
import { importSourceModule } from "./helpers/source-import.mjs";

const dom = await importSourceModule("src/features/account-cleanup/dom.ts");
const state = await importSourceModule("src/features/account-cleanup/state.ts");
const { AccountCleanupRunner } = await importSourceModule("src/features/account-cleanup/runner.ts");

function memoryStorage() {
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

function sessionStub() {
  const map = new Map();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key)
  };
}

function element(text, { insidePost = false, posts = [] } = {}) {
  return {
    textContent: text,
    closest: (selector) => (insidePost && selector.includes("article") ? {} : null),
    querySelector: (selector) => (posts.length > 0 && selector.includes("article") ? posts[0] : null)
  };
}

/** A document whose `querySelector` answers by the exact selector string the classifier asks for. */
function page({ selectors = {}, dialogs = [] } = {}) {
  return {
    querySelector: (selector) => selectors[selector] ?? null,
    querySelectorAll: (selector) => (selector.includes('[role="dialog"]') ? dialogs : [])
  };
}

function cloudflarePage(code) {
  return page({
    selectors: {
      "#cf-error-details, #cf-wrapper, .cf-error-code": element(`Error ${code}`),
      ".cf-error-code": element(code)
    }
  });
}

function onlyCategory(category) {
  const categories = state.defaultAccountCleanupCategories();
  for (const key of Object.keys(categories)) categories[key] = key === category;
  return {
    categories,
    pacing: "brisk",
    maxActions: 0,
    archiveBeforeDelete: false,
    keepRules: state.defaultAccountCleanupKeepRules()
  };
}

async function settle(runner, done, timeoutMs = 2_000) {
  const deadline = Date.now() + timeoutMs;
  let run = await runner.load();
  while (!done(run) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    run = await runner.load();
  }
  return run;
}

function makeRunner({ storage, session, documentObject, windowObject = {}, pathname, dependencies = {}, events = [], assigned = [] }) {
  return new AccountCleanupRunner({
    storage,
    sessionStorageObject: session,
    documentObject,
    windowObject,
    locationObject: { pathname, assign: (url) => assigned.push(new URL(url).pathname) },
    dependencies: {
      getActiveHandle: () => "alice",
      isChallengePresent: () => false,
      waitForValue: async (read) => read(),
      findTargets: () => [],
      scrollForMore: async () => ({ changed: false, visible: 0 }),
      sleep: async () => {},
      ...dependencies
    },
    onEvent: (event) => events.push(event)
  });
}

test("F509: identity checks, localized challenge pages, Cloudflare pages and lost connections each get a reason", () => {
  const identity = "Your account is waiting for an identity check that only works in the X app.";
  assert.equal(dom.classifyAccountCleanupBlock(page({ dialogs: [element(identity)] }), { pathname: "/alice" }), "identity_check");
  // The same words quoted inside a post, in a dialog or as the post itself, are only a post.
  assert.equal(
    dom.classifyAccountCleanupBlock(page({ dialogs: [element(identity, { insidePost: true })] }), { pathname: "/alice" }),
    null
  );
  assert.equal(
    dom.classifyAccountCleanupBlock(page({ selectors: { '[data-testid="error-detail"]': element("Verify your identity in the X app to continue.") } }), { pathname: "/alice" }),
    "identity_check"
  );

  // X localizes its challenge pages, so paths and frames decide before any wording.
  const japanese = page({ selectors: { '[data-testid="primaryColumn"]': element("アカウントがロックされています") } });
  assert.equal(dom.classifyAccountCleanupBlock(japanese, { pathname: "/account/access" }), "account_locked");
  assert.equal(dom.classifyAccountCleanupBlock(japanese, { pathname: "/i/flow/account_access" }), "challenge_detected");
  const arkose = page({ selectors: { 'iframe[src*="arkose" i]': element("") } });
  assert.equal(dom.classifyAccountCleanupBlock(arkose, { pathname: "/alice" }), "challenge_detected");

  assert.equal(dom.classifyAccountCleanupBlock(cloudflarePage("1015"), { pathname: "/alice" }), "edge_rate_limited");
  assert.equal(dom.classifyAccountCleanupBlock(cloudflarePage("1020"), { pathname: "/alice" }), "rate_limited");

  const offlineNotice = page({ selectors: { '[data-testid="error-detail"]': element("Looks like you lost your connection. Please check it and try again.") } });
  assert.equal(dom.classifyAccountCleanupBlock(offlineNotice, { pathname: "/alice" }), "connection_lost");
  assert.equal(dom.classifyAccountCleanupBlock(page(), { pathname: "/alice" }), null);
});

test("F509: each new stop has a message of its own", async () => {
  const messages = [];
  for (const [documentObject, pathname] of [
    [page({ dialogs: [element("This identity check only works in the X app.")] }), "/i/history"],
    [page({ selectors: { '[data-testid="error-detail"]': element("You're offline. Check your connection.") } }), "/i/history"]
  ]) {
    const events = [];
    const runner = makeRunner({ storage: memoryStorage(), session: sessionStub(), documentObject, pathname, events });
    await runner.start("cleanup", "alice", onlyCategory("bookmarks"));
    const run = await settle(runner, (current) => current?.status === "blocked");
    assert.equal(run.status, "blocked");
    messages.push(events.find((event) => event.type === "blocked")?.message);
    runner.teardown();
  }
  const generic = "The account cleanup is blocked and needs attention.";
  assert.equal(new Set(messages).size, 2, messages.join(" | "));
  assert.ok(messages.every((message) => message && message !== generic), messages.join(" | "));
});

test("F509: a Cloudflare 1015 page backs off from 30 seconds to 5 minutes on its own count, then stops", async () => {
  const storage = memoryStorage();
  const session = sessionStub();
  const waits = [];
  const assigned = [];
  const events = [];
  const dependencies = { sleep: async (ms) => { waits.push(ms); } };

  const first = makeRunner({ storage, session, documentObject: cloudflarePage("1015"), pathname: "/i/history", dependencies, events, assigned });
  await first.start("cleanup", "alice", onlyCategory("bookmarks"));
  let run = await settle(first, (current) => current?.phase === "recovering");
  first.teardown();
  assert.equal(run.edgeRetryAttempts, 1);
  assert.equal(run.status, "running");

  for (let load = 2; load <= 6; load += 1) {
    const reloaded = makeRunner({ storage, session, documentObject: cloudflarePage("1015"), pathname: "/i/history", dependencies, events, assigned });
    assert.equal((await reloaded.resume({ automatic: true })).ok, true, `load ${load} did not resume`);
    run = await settle(reloaded, (current) => current?.phase === "recovering" && current.edgeRetryAttempts === load || current?.status === "blocked");
    reloaded.teardown();
  }

  assert.deepEqual(waits, [30_000, 60_000, 120_000, 240_000, 300_000]);
  assert.deepEqual(assigned, ["/i/history", "/i/history", "/i/history", "/i/history", "/i/history"]);
  assert.equal(run.status, "blocked");
  assert.equal(run.reason, "edge_rate_limited");
  assert.equal(run.pageRecoveryAttempts, 0);
  assert.equal(run.categoryVerificationPasses, 0);
  assert.ok(events.some((event) => event.type === "blocked" && /15 minutes/.test(event.message)));

  // X loading normally again clears the count, so a later 1015 gets the full back-off.
  const cleared = makeRunner({ storage, session, documentObject: page(), pathname: "/i/history" });
  run.status = "running";
  run.edgeRetryAttempts = 3;
  await storage.set(state.ACCOUNT_CLEANUP_KEY, run);
  assert.equal((await cleared.resume({ automatic: true })).ok, true);
  run = await settle(cleared, (current) => current?.edgeRetryAttempts === 0);
  cleared.teardown();
  assert.equal(run.edgeRetryAttempts, 0);
});

test("F509: going offline before the verification reload waits, then reloads without spending a budget", async () => {
  const listeners = new Set();
  const windowObject = {
    navigator: { onLine: true },
    addEventListener: (type, listener) => { if (type === "online") listeners.add(listener); },
    removeEventListener: (type, listener) => { if (type === "online") listeners.delete(listener); }
  };
  let scrolls = 0;
  const assigned = [];
  const events = [];
  const runner = makeRunner({
    storage: memoryStorage(),
    session: sessionStub(),
    documentObject: page(),
    windowObject,
    pathname: "/i/history",
    assigned,
    events,
    dependencies: {
      scrollForMore: async () => {
        scrolls += 1;
        if (scrolls === 3) windowObject.navigator.onLine = false;
        return { changed: false, visible: 0 };
      }
    }
  });
  await runner.start("cleanup", "alice", onlyCategory("bookmarks"));
  let run = await settle(runner, (current) => current?.phase === "offline_wait");
  assert.equal(run.phase, "offline_wait");
  assert.deepEqual(assigned, [], "nothing may navigate while the network is down");
  assert.ok(events.some((event) => /connection dropped/.test(event.message)));

  windowObject.navigator.onLine = true;
  for (const listener of [...listeners]) listener();
  await settle(runner, () => assigned.length > 0);
  run = await runner.load();
  runner.teardown();

  assert.deepEqual(assigned, ["/i/history"]);
  assert.equal(run.status, "running");
  assert.equal(run.categoryVerificationPasses, 0, "the verification pass was spent on an offline page");
  assert.equal(run.pageRecoveryAttempts, 0, "page recovery was spent on an offline page");
  assert.equal(listeners.size, 0, "the online listener was left behind");
});

test("F509: the verification pass and page recovery each spend only their own budget", async () => {
  const verifyAssigned = [];
  const verify = makeRunner({ storage: memoryStorage(), session: sessionStub(), documentObject: page(), pathname: "/i/history", assigned: verifyAssigned });
  await verify.start("cleanup", "alice", onlyCategory("bookmarks"));
  let run = await settle(verify, (current) => current?.phase === "verification_reload");
  verify.teardown();
  assert.deepEqual(verifyAssigned, ["/i/history"]);
  assert.equal(run.categoryVerificationPasses, 1);
  assert.equal(run.pageRecoveryAttempts, 0);
  assert.equal(run.edgeRetryAttempts, 0);

  const recoverAssigned = [];
  const recover = makeRunner({
    storage: memoryStorage(),
    session: sessionStub(),
    documentObject: page(),
    pathname: "/i/history",
    assigned: recoverAssigned,
    dependencies: {
      findTargets: () => [{ category: "bookmarks", kind: "removeBookmark", article: {}, control: {}, author: "someone", id: "123" }],
      evaluateKeepRules: () => null,
      performTarget: async () => ({ status: "failed" })
    }
  });
  await recover.start("cleanup", "alice", onlyCategory("bookmarks"));
  run = await settle(recover, (current) => current?.phase === "recovering");
  recover.teardown();
  assert.deepEqual(recoverAssigned, ["/i/history"]);
  assert.equal(run.pageRecoveryAttempts, 1);
  assert.equal(run.categoryVerificationPasses, 0);
  assert.equal(run.edgeRetryAttempts, 0);
});
