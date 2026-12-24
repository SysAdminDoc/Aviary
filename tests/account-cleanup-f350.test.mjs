import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

test("F350: profile post count reader, unreachable remainder reporting, archive status-page pass, and Control Center UI", async () => {
  const temp = await mkdtemp(path.join(tmpdir(), "aviary-f350-"));
  let bundleCode;
  try {
    const entry = path.join(temp, "entry.ts");
    await writeFile(
      entry,
      `export { AccountCleanupRunner } from ${JSON.stringify(abs("src/features/account-cleanup/runner.ts"))};
export { defaultAccountCleanupCategories, defaultAccountCleanupKeepRules } from ${JSON.stringify(abs("src/features/account-cleanup/state.ts"))};
export { readProfilePostCount, findStatusPageDeleteTarget, isStatusPageMissing } from ${JSON.stringify(abs("src/features/account-cleanup/dom.ts"))};
export { mountControlCenter } from ${JSON.stringify(abs("src/ui/control-center.ts"))};
export { DEFAULT_SETTINGS, cloneSettings } from ${JSON.stringify(abs("src/platform/settings.ts"))};`,
      "utf8"
    );
    const built = await build({
      entryPoints: [entry],
      bundle: true,
      write: false,
      format: "iife",
      globalName: "F350Test",
      platform: "browser",
      target: "es2022",
      define: { __AVIARY_VERSION__: JSON.stringify("1.54.0") }
    });
    bundleCode = built.outputFiles[0].text;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.setContent(`<!doctype html><html><body>
      <main data-testid="primaryColumn">
        <div id="profile-header">
          <h2 role="heading">Alice</h2>
          <div id="post-count">3,412 posts</div>
        </div>
        <article data-testid="tweet">
          <a href="/alice/status/1900000000000000020"><time datetime="2025-03-13T01:44:34.949Z">Mar 13</time></a>
          <div data-testid="tweetText">999,999 posts in a tweet body must never spoof the header</div>
          <button type="button" data-testid="caret">More</button>
        </article>
      </main>
    </body></html>`);
    await page.addScriptTag({ content: bundleCode });

    const out = await page.evaluate(async () => {
      const {
        AccountCleanupRunner,
        defaultAccountCleanupCategories,
        defaultAccountCleanupKeepRules,
        readProfilePostCount,
        findStatusPageDeleteTarget,
        isStatusPageMissing,
        mountControlCenter,
        DEFAULT_SETTINGS,
        cloneSettings
      } = window.F350Test;

      // 1. readProfilePostCount parses English, compact, localized counts, rebuilt X numeric display name, and ignores bio/tweet bodies
      const countEn = readProfilePostCount(document);
      document.getElementById("post-count").textContent = "4.2K posts";
      const countCompact = readProfilePostCount(document);
      document.getElementById("post-count").textContent = "1.5万 件のポスト";
      const countJa = readProfilePostCount(document);
      document.getElementById("post-count").textContent = "25 publicaciones";
      const countEs = readProfilePostCount(document);
      document.getElementById("post-count").textContent = "1 Beitrag";
      const countDe = readProfilePostCount(document);
      document.getElementById("post-count").textContent = "게시물 1,234개";
      const countKo = readProfilePostCount(document);
      // Numeric display name + bio spoof resistance (rebuilt X plain <h1>)
      document.getElementById("profile-header").innerHTML = `
        <h1>42</h1>
        <div>5 posts</div>
        <div data-testid="UserDescription"><span>999 posts</span></div>
      `;
      const countNumericName = readProfilePostCount(document);
      // X's rebuilt profile: the count sits in the top bar beside Back, with no heading, and a
      // numeric display name in that bar must not be read as the count.
      const legacyHeader = document.getElementById("profile-header");
      legacyHeader.remove();
      const rebuiltBar = document.createElement("div");
      rebuiltBar.innerHTML = `<div>
        <button data-slot="xds-button" aria-label="Back" type="button"><span></span></button>
        <div><div><span><div dir="auto">12 posts</div></span></div><div>74.6K posts</div></div>
        <button data-slot="xds-button" aria-label="Search" type="button"><span></span></button>
      </div>`;
      document.querySelector("main").prepend(rebuiltBar);
      const countRebuiltBar = readProfilePostCount(document);
      rebuiltBar.remove();
      document.querySelector("main").prepend(legacyHeader);

      // 2. findStatusPageDeleteTarget matches exact status id + author
      const statusTargetHit = findStatusPageDeleteTarget("1900000000000000020", "alice", document);
      const statusTargetWrongId = findStatusPageDeleteTarget("1900000000000000021", "alice", document);
      const statusTargetWrongAuthor = findStatusPageDeleteTarget("1900000000000000020", "bob", document);

      // Helper in-memory storage & sessionStorage
      const makeMemoryStorage = () => {
        const map = new Map();
        return {
          async get(k, fallback) { return map.has(k) ? structuredClone(map.get(k)) : fallback; },
          async set(k, v) { map.set(k, structuredClone(v)); },
          async remove(k) { map.delete(k); }
        };
      };
      const makeSession = () => {
        const map = new Map();
        return {
          getItem(k) { return map.get(k) ?? null; },
          setItem(k, v) { map.set(k, String(v)); },
          removeItem(k) { map.delete(k); }
        };
      };

      // 3. Timeline pass with posts still showing on profile reports unreachable count instead of "complete"
      const store1 = makeMemoryStorage();
      const session1 = makeSession();
      let pathname1 = "/alice";
      let profileReads = 0;
      const events1 = [];
      const runner1 = new AccountCleanupRunner({
        storage: store1,
        sessionStorageObject: session1,
        locationObject: {
          get pathname() { return pathname1; },
          assign(url) { pathname1 = new URL(url).pathname; }
        },
        dependencies: {
          getActiveHandle: () => "alice",
          isChallengePresent: () => false,
          readProfilePostCount: () => {
            profileReads += 1;
            return profileReads === 1 ? 3500 : 300;
          },
          findTargets: () => [],
          scrollForMore: async () => ({ changed: false }),
          sleep: async () => {},
          waitForValue: async (fn) => fn()
        },
        onEvent: (e) => events1.push(e)
      });

      const cats = defaultAccountCleanupCategories();
      // X's profile count covers replies and reposts too, so only a run over all three can say
      // that what is left was out of reach.
      cats.posts = true;
      cats.replies = true;
      cats.reposts = true;
      await runner1.start("cleanup", "alice", {
        categories: cats,
        pacing: "brisk",
        maxActions: 0,
        archiveBeforeDelete: false,
        keepRules: defaultAccountCleanupKeepRules()
      });
      // Each category navigates once and reloads once to verify, so resume until it settles.
      for (let i = 0; i < 12; i += 1) {
        await new Promise((r) => setTimeout(r, 20));
        const st = await runner1.load();
        if (st?.status === "complete") break;
        await runner1.resume({ automatic: true });
      }
      const finalRun1 = await runner1.load();
      const completeEvent1 = events1.find((e) => e.type === "complete");

      // 4. Archive-driven status-page pass visits each id one by one, handles redirect without looping,
      //    fails closed on timeout (not already_gone), respects pacing & keep rules & missing status
      const store2 = makeMemoryStorage();
      const session2 = makeSession();
      let pathname2 = "/alice";
      const visitedPaths = [];
      const sleepDurations = [];
      const performCalls = [];
      const runner2 = new AccountCleanupRunner({
        storage: store2,
        sessionStorageObject: session2,
        locationObject: {
          get pathname() { return pathname2; },
          assign(url) {
            const p = new URL(url).pathname;
            // Simulate X redirecting an RT status ID to another author's handle
            pathname2 = p.endsWith("/1900000000000000023") ? "/other/status/1900000000000000099" : p;
            visitedPaths.push(p);
          }
        },
        dependencies: {
          getActiveHandle: () => "alice",
          isChallengePresent: () => false,
          findStatusTarget: (id) => {
            if (id === "1900000000000000021" || id === "1900000000000000024") return null;
            return {
              category: "posts",
              kind: "delete",
              article: document.querySelector('article[data-testid="tweet"]'),
              control: document.querySelector('[data-testid="caret"]'),
              author: "alice",
              id
            };
          },
          isStatusMissing: () => pathname2.endsWith("/1900000000000000021"),
          evaluateKeepRules: (target) => (target.id === "1900000000000000022" ? "likes" : null),
          performTarget: async (target) => {
            performCalls.push(target.id);
            return { status: "success" };
          },
          sleep: async (ms) => { sleepDurations.push(ms); },
          waitForValue: async (fn) => fn()
        }
      });

      await runner2.start("cleanup", "alice", {
        categories: defaultAccountCleanupCategories(),
        pacing: "balanced",
        maxActions: 0,
        archiveBeforeDelete: false,
        keepRules: defaultAccountCleanupKeepRules(),
        archiveIds: [
          "1900000000000000020",
          "1900000000000000021",
          "1900000000000000022",
          "1900000000000000023",
          "1900000000000000024"
        ]
      });
      // Simulate page reload resume after each navigation
      for (let i = 0; i < 10; i += 1) {
        await new Promise((r) => setTimeout(r, 20));
        const st = await runner2.load();
        if (st?.status === "complete") break;
        await runner2.resume({ automatic: true });
      }
      const finalRun2 = await runner2.load();

      // 4a. An archive-only pass with keep pinned learns the pinned post from the profile first: a
      //     post's own page carries no "Pinned" label, so the status page alone would delete it.
      const storePinned = makeMemoryStorage();
      let pathnamePinned = "/alice/status/1900000000000000099";
      const pinnedVisits = [];
      const pinnedDeletes = [];
      const runnerPinned = new AccountCleanupRunner({
        storage: storePinned,
        sessionStorageObject: makeSession(),
        locationObject: {
          get pathname() { return pathnamePinned; },
          assign(url) { pathnamePinned = new URL(url).pathname; pinnedVisits.push(pathnamePinned); }
        },
        dependencies: {
          getActiveHandle: () => "alice",
          isChallengePresent: () => false,
          readPinnedPostIds: () => (pathnamePinned === "/alice" ? ["1900000000000000030"] : null),
          findStatusTarget: (id) => ({
            category: "posts",
            kind: "delete",
            article: document.querySelector('article[data-testid="tweet"]'),
            control: document.querySelector('[data-testid="caret"]'),
            author: "alice",
            id
          }),
          isStatusMissing: () => false,
          evaluateKeepRules: () => null,
          performTarget: async (target) => { pinnedDeletes.push(target.id); return { status: "success" }; },
          sleep: async () => {},
          waitForValue: async (fn) => fn()
        }
      });
      const noCategories = Object.fromEntries(Object.keys(defaultAccountCleanupCategories()).map((key) => [key, false]));
      await runnerPinned.start("cleanup", "alice", {
        categories: noCategories,
        pacing: "balanced",
        maxActions: 0,
        archiveBeforeDelete: false,
        keepRules: { ...defaultAccountCleanupKeepRules(), keepPinned: true },
        archiveIds: ["1900000000000000030", "1900000000000000031"]
      });
      for (let i = 0; i < 10; i += 1) {
        await new Promise((r) => setTimeout(r, 20));
        const st = await runnerPinned.load();
        if (st?.status === "complete") break;
        await runnerPinned.resume({ automatic: true });
      }
      const finalPinned = await runnerPinned.load();

      // 4b. Replies-only pass does NOT report profile's total posts as unreachable
      const store3 = makeMemoryStorage();
      const session3 = makeSession();
      let pathname3 = "/alice/with_replies";
      const runner3 = new AccountCleanupRunner({
        storage: store3,
        sessionStorageObject: session3,
        locationObject: {
          get pathname() { return pathname3; },
          assign(url) { pathname3 = new URL(url).pathname; }
        },
        dependencies: {
          getActiveHandle: () => "alice",
          isChallengePresent: () => false,
          readProfilePostCount: () => 500,
          findTargets: () => [],
          scrollForMore: async () => ({ changed: false }),
          sleep: async () => {},
          waitForValue: async (fn) => fn()
        }
      });
      const repliesOnly = defaultAccountCleanupCategories();
      repliesOnly.replies = true;
      await runner3.start("cleanup", "alice", {
        categories: repliesOnly,
        pacing: "brisk",
        maxActions: 0,
        archiveBeforeDelete: false,
        keepRules: defaultAccountCleanupKeepRules()
      });
      await new Promise((r) => setTimeout(r, 30));
      await runner3.resume({ automatic: true });
      await new Promise((r) => setTimeout(r, 30));
      const finalRun3 = await runner3.load();

      // 4c. A posts-only pass can't call the replies it left alone unreachable, and a kept post
      //     seen again by the verification pass is still one kept post
      const store4 = makeMemoryStorage();
      const session4 = makeSession();
      let pathname4 = "/alice";
      const keptPost = {
        category: "posts",
        kind: "delete",
        article: document.querySelector('article[data-testid="tweet"]'),
        control: document.querySelector('[data-testid="caret"]'),
        author: "alice",
        id: "1900000000000000031"
      };
      const latePost = { ...keptPost, id: "1900000000000000032" };
      let postsVisible = [keptPost];
      let reloads4 = 0;
      const runner4 = new AccountCleanupRunner({
        storage: store4,
        sessionStorageObject: session4,
        locationObject: {
          get pathname() { return pathname4; },
          assign(url) {
            pathname4 = new URL(url).pathname;
            reloads4 += 1;
            // The first verification reload turns up a post the first pass missed.
            if (reloads4 === 1) postsVisible = [latePost, keptPost];
          }
        },
        dependencies: {
          getActiveHandle: () => "alice",
          isChallengePresent: () => false,
          readProfilePostCount: () => 500,
          evaluateKeepRules: (target) => (target.id === keptPost.id ? "likes" : null),
          findTargets: () => postsVisible,
          performTarget: async (target) => {
            postsVisible = postsVisible.filter((item) => item.id !== target.id);
            return { status: "success" };
          },
          scrollForMore: async () => ({ changed: false }),
          sleep: async () => {},
          waitForValue: async (fn) => fn()
        }
      });
      const postsOnly = defaultAccountCleanupCategories();
      postsOnly.posts = true;
      await runner4.start("cleanup", "alice", {
        categories: postsOnly,
        pacing: "brisk",
        maxActions: 0,
        archiveBeforeDelete: false,
        keepRules: defaultAccountCleanupKeepRules()
      });
      for (let i = 0; i < 12; i += 1) {
        await new Promise((r) => setTimeout(r, 20));
        const st = await runner4.load();
        if (st?.status === "complete") break;
        await runner4.resume({ automatic: true });
      }
      const finalRun4 = await runner4.load();

      // 5. Missing status DOM check vs transient 429 error-detail
      document.querySelector('[data-testid="primaryColumn"]').innerHTML = '<div data-testid="error-detail">Something went wrong. Try reloading.</div>';
      const transientErrorNotMissing = isStatusPageMissing(document);
      document.querySelector('[data-testid="primaryColumn"]').innerHTML = '<div data-testid="error-detail">Hmm...this page doesn\'t exist.</div>';
      const missingDetected = isStatusPageMissing(document);
      // X's rebuilt client: no error-detail, a curly apostrophe, and a data-not-found state.
      document.querySelector('[data-testid="primaryColumn"]').innerHTML = '<div><h2>Post</h2></div><div data-not-found><div>Hmm...this page doesn’t exist. Try searching for something else.</div></div>';
      const rebuiltMissing = isStatusPageMissing(document, "1900000000000000020");
      document.querySelector('[data-testid="primaryColumn"]').innerHTML = '<div data-not-found><div>Esta página no existe.</div></div>';
      const rebuiltMissingOtherLanguage = isStatusPageMissing(document, "1900000000000000020");

      // 6. Control Center Delete X activity renders unreachable notice, archive pass button, and per-id outcomes
      const settings = cloneSettings(DEFAULT_SETTINGS);
      let startedArchiveOpts = null;
      const handle = mountControlCenter({
        settings,
        onChange: async () => {},
        onError: () => {},
        diagnostics: () => [],
        getAccountCleanupStatus: () => ({
          activeHandle: "alice",
          run: {
            ...finalRun1,
            archiveOutcomes: finalRun2.archiveOutcomes
          },
          runningInThisTab: false,
          message: completeEvent1.message,
          copy: completeEvent1.copy
        }),
        getCleanupArchiveIds: () => ["1900000000000000020", "1900000000000000021"],
        startAccountCleanup: async (opts) => {
          startedArchiveOpts = opts;
          return { ok: true };
        }
      });
      const shadow = document.getElementById("av-control-center").shadowRoot;
      shadow.querySelector(".av-launcher").click();
      shadow.querySelector('[data-av-section="account"]').click();
      const unreachableText = shadow.querySelector(".av-cleanup-unreachable")?.textContent ?? "";
      const archiveSummary = shadow.querySelector(".av-cleanup-archive-outcomes summary")?.textContent ?? "";
      const archiveBtn = [...shadow.querySelectorAll(".av-cleanup-buttons button")].find(
        (b) => b.textContent === "Finish remaining from X archive"
      );
      archiveBtn?.click();
      await new Promise((r) => setTimeout(r, 20));
      handle.destroy();

      return {
        countEn,
        countCompact,
        countJa,
        countEs,
        countDe,
        countKo,
        countNumericName,
        countRebuiltBar,
        statusTargetHitId: statusTargetHit?.id ?? null,
        statusTargetWrongId,
        statusTargetWrongAuthor,
        finalRun1Unreachable: finalRun1.unreachablePostCount,
        finalRun1Before: finalRun1.profilePostCountBefore,
        finalRun1After: finalRun1.profilePostCountAfter,
        completeMessage1: completeEvent1?.message ?? "",
        visitedPaths,
        performCalls,
        sleepCount: sleepDurations.length,
        archiveOutcomes: finalRun2.archiveOutcomes,
        repliesOnlyUnreachable: finalRun3.unreachablePostCount,
        postsOnly: {
          status: finalRun4.status,
          unreachable: finalRun4.unreachablePostCount,
          kept: finalRun4.stats.posts.kept,
          completed: finalRun4.stats.posts.completed
        },
        transientErrorNotMissing,
        missingDetected,
        pinnedArchive: {
          firstVisit: pinnedVisits[0] ?? null,
          deletes: pinnedDeletes,
          status: finalPinned?.status ?? null,
          outcomes: finalPinned?.archiveOutcomes ?? null
        },
        rebuiltMissing,
        rebuiltMissingOtherLanguage,
        unreachableText,
        archiveSummary,
        startedArchiveIds: startedArchiveOpts?.archiveIds ?? null
      };
    });

    assert.equal(out.countEn, 3412);
    assert.equal(out.countCompact, 4200);
    assert.equal(out.countJa, 15000);
    assert.equal(out.countEs, 25);
    assert.equal(out.countDe, 1);
    assert.equal(out.countKo, 1234);
    assert.equal(out.countNumericName, 5);
    assert.equal(out.countRebuiltBar, 74600);
    assert.equal(out.statusTargetHitId, "1900000000000000020");
    assert.equal(out.statusTargetWrongId, null);
    assert.equal(out.statusTargetWrongAuthor, null);
    assert.equal(out.finalRun1Before, 3500);
    assert.equal(out.finalRun1After, 300);
    assert.equal(out.finalRun1Unreachable, 300);
    assert.match(out.completeMessage1, /300.*unreachable/i);
    assert.doesNotMatch(out.completeMessage1, /Deletion complete\./i);
    assert.deepEqual(out.visitedPaths, [
      "/alice/status/1900000000000000020",
      "/alice/status/1900000000000000021",
      "/alice/status/1900000000000000022",
      "/alice/status/1900000000000000023",
      "/alice/status/1900000000000000024"
    ]);
    assert.deepEqual(out.performCalls, ["1900000000000000020"]);
    assert.ok(out.sleepCount >= 3, "archive pass must pace between status pages");
    assert.deepEqual(out.archiveOutcomes, {
      "1900000000000000020": "deleted",
      "1900000000000000021": "already_gone",
      "1900000000000000022": "kept",
      "1900000000000000023": "skipped",
      "1900000000000000024": "failed"
    });
    assert.equal(out.repliesOnlyUnreachable, null);
    assert.deepEqual(out.postsOnly, { status: "complete", unreachable: null, kept: 1, completed: 1 });
    assert.equal(out.transientErrorNotMissing, false);
    assert.equal(out.missingDetected, true);
    assert.equal(out.pinnedArchive.firstVisit, "/alice", "the profile is read before any archived post");
    assert.deepEqual(out.pinnedArchive.deletes, ["1900000000000000031"], "the pinned post must never receive a delete click");
    assert.equal(out.pinnedArchive.status, "complete");
    assert.equal(out.pinnedArchive.outcomes["1900000000000000030"], "kept");
    assert.equal(out.rebuiltMissing, true);
    assert.equal(out.rebuiltMissingOtherLanguage, true);
    assert.match(out.unreachableText, /300.*unreachable/i);
    assert.match(out.archiveSummary, /1 deleted.*1 already gone.*1 kept/i);
    assert.deepEqual(out.startedArchiveIds, ["1900000000000000020", "1900000000000000021"]);
  } finally {
    await browser.close();
  }
});
