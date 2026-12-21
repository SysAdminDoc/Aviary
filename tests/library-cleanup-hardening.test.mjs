import assert from "node:assert/strict";
import { test } from "node:test";

import { importSourceModule } from "./helpers/source-import.mjs";

test("archive-repair and link-unshorten handle 150k-element arrays without stack overflow and never parse /intent/user as handle", async () => {
  const { ArchiveRepairIndex } = await importSourceModule("src/features/library/archive-repair.ts");
  const { collectKnownShortLinks } = await importSourceModule("src/features/library/link-unshorten.ts");
  const { importOfficialArchive } = await importSourceModule("src/features/library/archive-import.ts");
  const { buildStoreZip } = await importSourceModule("src/features/export/zip-store.ts");

  const big = Array.from({ length: 150_000 }, (_, i) => ({
    follower: { accountId: String(1000 + i), userLink: `https://twitter.com/intent/user?user_id=${1000 + i}` }
  }));
  const repairIndex = new ArchiveRepairIndex([]);
  repairIndex.ingestArchivePayload(big);
  const dm = {
    id: "m1",
    conversationId: "c1",
    senderId: "1000",
    recipientIds: [],
    text: "hello",
    createdAt: null,
    mediaUrls: [],
    sender: { id: "1000", handle: null, resolution: "unresolved" },
    recipients: []
  };
  repairIndex.repair([], {
    directMessages: [dm],
    media: [],
    followers: [],
    following: [],
    lists: [],
    profile: null,
    account: null
  });
  assert.equal(dm.sender.handle, null, "twitter.com/intent/user links must never resolve as handle 'intent'");
  assert.deepEqual(collectKnownShortLinks(big), []);

  const encoder = new TextEncoder();
  const zip = buildStoreZip([
    {
      filename: "data/like.js",
      data: encoder.encode('window.YTD.like.part0 = [{"like":{"tweetId":"999","fullText":"liked stub"}}]')
    },
    {
      filename: "data/tweets.js",
      data: encoder.encode(
        'window.YTD.tweets.part0 = [{"tweet":{"id_str":"999","full_text":"full authored text","user":{"screen_name":"alice"}}}]'
      )
    },
    {
      filename: "data/follower-part1.js",
      data: encoder.encode(
        'window.YTD.follower.part1 = [{"follower":{"accountId":"777","userLink":"https://twitter.com/intent/user?user_id=777"}}]'
      )
    },
    {
      filename: "data/direct-messages-group-part1.js",
      data: encoder.encode(
        'window.YTD.direct_messages_group.part1 = [{"dmConversation":{"conversationId":"g1","messages":[{"messageCreate":{"id":"m1","text":"hi group","senderId":"777"}}]}}]'
      )
    }
  ]);

  const imported = await importOfficialArchive(zip);
  assert.equal(imported.errors.length, 0);
  assert.equal(imported.records.length, 1);
  assert.equal(imported.records[0].handle, "alice", "authored tweet must beat sparse like stub on equal vintage");
  assert.equal(imported.records[0].text, "full authored text");
  assert.equal(imported.records[0].createdAt, undefined, "missing created_at must not fabricate import time");
  assert.equal(imported.collections.followers.length, 1, "follower-part1.js must be classified");
  assert.equal(imported.collections.followers[0].handle, null, "intent/user link must not produce handle 'intent'");
  assert.equal(imported.collections.directMessages.length, 1, "direct-messages-group-part1.js must be classified");
});

test("serializeExportMedia preserves poster, attribution, and reduction metadata", async () => {
  const { serializeExportMedia } = await importSourceModule("src/features/export/assets.ts");
  const serialized = serializeExportMedia({
    kind: "video",
    url: "https://video.twimg.com/v.mp4",
    poster: "https://pbs.twimg.com/poster.jpg",
    attribution: { scope: "quote", handle: "bob" },
    reduction: { posterFrameOnly: true, originalWidth: 1920, originalHeight: 1080 }
  });
  assert.equal(serialized.poster, "https://pbs.twimg.com/poster.jpg");
  assert.deepEqual(serialized.attribution, { scope: "quote", handle: "bob" });
  assert.deepEqual(serialized.reduction, { posterFrameOnly: true, originalWidth: 1920, originalHeight: 1080 });
});

test("filter rules keep and/or inside quotes and regex literals, and withRuleWindow handles equal timestamps", async () => {
  const { compileRules, withRuleWindow, renewRuleLine } = await importSourceModule("src/features/filtering/rules.ts");
  const compiled = compileRules([
    'text contains "cats and dogs"',
    "text matches /buy or sell/i"
  ]);
  assert.equal(compiled.errors.length, 0, JSON.stringify(compiled.errors));
  assert.equal(compiled.rules.length, 2);

  const sameInstant = Date.parse("2026-08-19T10:00:00.000Z");
  const updated = withRuleWindow("hide for 7d from 2026-08-19T10:00:00.000Z: text contains crypto", 14, "d", sameInstant);
  assert.equal(updated, "hide for 14d from 2026-08-19T10:00:00.000Z: text contains crypto");
  assert.equal(compileRules([updated]).errors.length, 0);

  // renewRuleLine must not touch text inside a windowless rule's condition value.
  const windowless = 'text contains "for 7d from 2026-01-01T00:00:00.000Z: promo"';
  assert.equal(renewRuleLine(windowless, sameInstant), windowless);
});

test("ReadingMarkerStore.clear() waits for in-flight flush without repopulating memory", async () => {
  const { ReadingMarkerStore } = await importSourceModule("src/features/filtering/seen-posts.ts");
  let releaseSet;
  const backing = new Map();
  const storage = {
    async get(key, fallback) {
      return backing.has(key) ? backing.get(key) : fallback;
    },
    async set(key, value) {
      if (!releaseSet) {
        await new Promise((resolve) => {
          releaseSet = resolve;
        });
      }
      backing.set(key, value);
    },
    async remove(key) {
      backing.delete(key);
    }
  };
  const store = new ReadingMarkerStore(storage);
  store.set("home", "1900000000000000020", 1000);
  store.flush();
  const clearPromise = store.clear();
  await new Promise((r) => setTimeout(r, 10));
  releaseSet?.();
  await clearPromise;
  assert.deepEqual(store.snapshot().markers, {});
});

test("CleanupQueue.clear() increments generation from storage under lock across tabs", async () => {
  const { CleanupQueue } = await importSourceModule("src/features/library/cleanup-queue.ts");
  const backing = new Map();
  const storage = {
    async get(key, fallback) {
      return backing.has(key) ? structuredClone(backing.get(key)) : fallback;
    },
    async set(key, value) {
      backing.set(key, structuredClone(value));
    },
    async remove(key) {
      backing.delete(key);
    }
  };
  const tabA = new CleanupQueue(storage);
  const tabB = new CleanupQueue(storage);
  await tabA.load();
  await tabB.load();
  await tabA.clear(); // gen 0 -> 1
  await tabB.clear(); // must read stored gen 1 and write gen 2, not stale 1
  const stored = await storage.get("aviary.cleanupQueue.v1", null);
  assert.equal(stored.generation, 2);
});

test("OfflineQueryIndex disambiguates duplicate document IDs without corrupting token maps", async () => {
  const { OfflineQueryIndex } = await importSourceModule("src/features/library/query-model.ts");
  const index = new OfflineQueryIndex();
  index.add({
    id: "archive:dup",
    collection: "archive-followers",
    account: "alice",
    text: "alpha unique term",
    tags: [],
    folders: [],
    capturedAt: "2026-12-20T00:00:00Z"
  });
  index.add({
    id: "archive:dup",
    collection: "archive-followers",
    account: "bob",
    text: "beta distinct term",
    tags: [],
    folders: [],
    capturedAt: "2026-12-20T00:00:01Z"
  });
  const alphaHits = index.search("alpha");
  assert.equal(alphaHits.length, 1);
  assert.equal(alphaHits[0].document.account, "alice");
  const betaHits = index.search("beta");
  assert.equal(betaHits.length, 1);
  assert.equal(betaHits[0].document.account, "bob");
});

test("SnapshotStore normalizes mixed-case handles and Under the Hood trims date-only strings", async () => {
  const { SnapshotStore } = await importSourceModule("src/features/library/snapshots.ts");
  const { parseUnderTheHoodJson } = await importSourceModule("src/features/library/under-the-hood.ts");
  const backing = new Map();
  const storage = {
    async get(key, fallback) {
      return backing.has(key) ? structuredClone(backing.get(key)) : fallback;
    },
    async set(key, value) {
      backing.set(key, structuredClone(value));
    },
    async remove(key) {
      backing.delete(key);
    }
  };
  const store = new SnapshotStore(storage);
  await store.record({ kind: "followers", handle: "AliceDev", accounts: ["bob"] });
  assert.equal(store.list("followers", "alicedev").length, 1);
  assert.equal(store.list("followers", "ALICEDEV").length, 1);

  const parsed = parseUnderTheHoodJson(
    JSON.stringify({
      period: { startDate: " 2026-11-01 ", endDate: " 2026-11-30 " },
      posts: []
    })
  );
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.report?.period.startDate, "2026-11-01");
});

test("Account Cleanup F350: kept posts stay out of deletedIds, manual claim clears archiveNavigatedId, preview mode never deletes", async () => {
  const { AccountCleanupStore, AccountCleanupRunner } = await importSourceModule(
    "src/features/account-cleanup/runner.ts"
  );
  const { readProfilePostCount } = await importSourceModule("src/features/account-cleanup/dom.ts");
  const backing = new Map();
  const storage = {
    async get(key, fallback) {
      return backing.has(key) ? structuredClone(backing.get(key)) : fallback;
    },
    async set(key, value) {
      backing.set(key, structuredClone(value));
    },
    async remove(key) {
      backing.delete(key);
    }
  };
  const store = new AccountCleanupStore(storage, () => 1_000_000);
  const started = await store.start("alice", "owner-1", "cleanup", {
    categories: { bookmarks: false, likes: false, reposts: false, replies: false, posts: false },
    pacing: "brisk",
    maxActions: 0,
    archiveIds: ["111", "222"]
  });
  assert.equal(started.ok, true);
  started.run.archiveNavigatedId = "111";
  await store.save(started.run, "owner-1");
  await store.pause("owner-1");
  const paused = await store.load();
  assert.equal(paused.archiveNavigatedId, null, "pause must clear archiveNavigatedId");

  // Preview mode on archiveIds must never invoke performTarget.
  let performed = 0;
  const loc = { pathname: "/alice/status/111", origin: "https://pro.x.com", assign() {} };
  const runner = new AccountCleanupRunner({
    storage,
    documentObject: {},
    windowObject: {},
    locationObject: loc,
    dependencies: {
      getActiveHandle: () => "alice",
      isChallengePresent: () => false,
      findStatusTarget: (id, author) => ({
        category: "posts",
        kind: "delete",
        id,
        author,
        article: {},
        control: { isConnected: true }
      }),
      isStatusMissing: () => false,
      evaluateKeepRules: () => null,
      performTarget: async () => {
        performed += 1;
        return { status: "success" };
      },
      sleep: async () => undefined
    }
  });
  await runner.start("preview", "alice", {
    categories: { bookmarks: false, likes: false, reposts: false, replies: false, posts: false },
    pacing: "brisk",
    maxActions: 0,
    archiveIds: ["111"]
  });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(performed, 0, "preview mode must never call performTarget on archiveIds");

  // Chinese & French profile post count parsing
  const fakeDoc = (text) => ({
    querySelector: () => ({
      querySelectorAll: (sel) =>
        sel === "h1, h2"
          ? [
              {
                closest: () => null,
                parentElement: {
                  closest: () => null,
                  querySelectorAll: () => [{ closest: () => null, children: [], textContent: text }]
                }
              }
            ]
          : []
    })
  });
  assert.equal(readProfilePostCount(fakeDoc("1,234 条帖子")), 1234);
  assert.equal(readProfilePostCount(fakeDoc("2.5万 帖子")), 25000);
  assert.equal(readProfilePostCount(fakeDoc("456 publications")), 456);
});

test("splitOnConnective preserves unquoted apostrophes and non-regex leading slashes", async () => {
  const { compileRules } = await importSourceModule("src/features/filtering/rules.ts");
  const r1 = compileRules(["hide: text contains don't and handle is alice"]);
  assert.equal(r1.errors.length, 0);
  assert.equal(r1.rules[0].conditions.length, 2);
  assert.equal(r1.rules[0].conditions[0].value, "don't");
  assert.equal(r1.rules[0].conditions[1].value, "alice");

  const r2 = compileRules(["hide: text contains can't or text contains won't"]);
  assert.equal(r2.errors.length, 0);
  assert.equal(r2.rules[0].conditions.length, 2);
  assert.equal(r2.rules[0].combinator, "or");

  const r3 = compileRules(["hide: text starts /announce and handle is bot"]);
  assert.equal(r3.errors.length, 0);
  assert.equal(r3.rules[0].conditions.length, 2);
  assert.equal(r3.rules[0].conditions[0].value, "/announce");
  assert.equal(r3.rules[0].conditions[1].value, "bot");
});

test("Account cleanup persists archiveConsecutiveFailures across reloads and ignores quote metrics", async () => {
  const { AccountCleanupRunner, AccountCleanupStore } = await importSourceModule(
    "src/features/account-cleanup/runner.ts"
  );
  const { readAccountCleanupTargetMetrics } = await importSourceModule("src/features/account-cleanup/dom.ts");
  const map = new Map();
  const storage = {
    async get(k, f) { return map.has(k) ? structuredClone(map.get(k)) : f; },
    async set(k, v) { map.set(k, structuredClone(v)); },
    async remove(k) { map.delete(k); }
  };
  const store = new AccountCleanupStore(storage, () => 1_000_000);
  const started = await store.start("alice", "owner-cb", "cleanup", {
    categories: { bookmarks: false, likes: false, reposts: false, replies: false, posts: false },
    pacing: "brisk",
    maxActions: 0,
    archiveIds: ["1", "2", "3", "4", "5", "6"]
  });
  assert.equal(started.ok, true);
  started.run.archiveConsecutiveFailures = 4;
  started.run.archiveIndex = 4;
  await store.save(started.run, "owner-cb");

  const runner = new AccountCleanupRunner({
    storage,
    documentObject: {},
    windowObject: {},
    locationObject: { pathname: "/alice/status/5", origin: "https://x.com", assign() {} },
    ownerId: "owner-cb",
    dependencies: {
      getActiveHandle: () => "alice",
      isChallengePresent: () => false,
      findStatusTarget: () => null,
      isStatusMissing: () => false,
      waitForValue: async (read) => read(),
      evaluateKeepRules: () => null,
      performTarget: async () => ({ status: "failed" }),
      sleep: async () => undefined
    }
  });
  await runner.resume();
  await new Promise((r) => setTimeout(r, 40));
  const after = await store.load();
  assert.equal(after.status, "blocked", "5th persisted archive failure across reload must trip circuit breaker");
  assert.equal(after.reason, "repeated_action_failures");

  // Quote-card like/repost/pinned markers must be ignored in readAccountCleanupTargetMetrics
  const quoteNode = { id: "quote" };
  const makeEl = (text, insideQuote) => ({
    textContent: text,
    getAttribute: () => "",
    closest: () => (insideQuote ? quoteNode : null)
  });
  const fakeArticle = {
    contains: (node) => node === quoteNode,
    querySelector: () => null,
    querySelectorAll: (sel) => {
      if (sel.includes("like")) return [makeEl("999", true), makeEl("2", false)];
      if (sel.includes("retweet")) return [makeEl("500", true), makeEl("1", false)];
      if (sel.includes("socialContext")) return [makeEl("Pinned", true)];
      return [];
    }
  };
  const metrics = readAccountCleanupTargetMetrics({ article: fakeArticle, id: "1900000000000000300" });
  assert.equal(metrics.likes, 2);
  assert.equal(metrics.reposts, 1);
  assert.equal(metrics.pinned, false);
});

test("importOfficialArchive handles 130,000 follower entries without call-stack overflow", async () => {
  const { importOfficialArchive } = await importSourceModule("src/features/library/archive-import.ts");
  const { buildStoreZip } = await importSourceModule("src/features/export/zip-store.ts");
  const enc = new TextEncoder();
  const entries = [];
  for (let i = 0; i < 130_000; i += 1) {
    entries.push(`{"follower":{"accountId":"${i}"}}`);
  }
  const zip = buildStoreZip([
    { filename: "data/tweets.js", data: enc.encode("window.YTD.tweets.part0 = []") },
    { filename: "data/follower.js", data: enc.encode(`window.YTD.follower.part0 = [${entries.join(",")}]`) }
  ]);
  const result = await importOfficialArchive(zip, "archive");
  assert.equal(result.errors.length, 0);
  assert.equal(result.collections.followers.length, 130_000);
});
