import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

let browser;
let page;
let temp;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-account-cleanup-dom-"));
  const entry = path.join(temp, "entry.ts");
  await writeFile(
    entry,
    [
      `export * from ${JSON.stringify(abs("src/features/account-cleanup/dom.ts"))};`,
      `export { checkDeletedPostsAgain, clearConfirmedDeletions, readConfirmedDeletions, recordConfirmedDeletions, stepDeletedPostsCheck } from ${JSON.stringify(abs("src/features/account-cleanup/recheck.ts"))};`,
      `export { cleanupCopy } from ${JSON.stringify(abs("src/features/account-cleanup/state.ts"))};`,
      `export { mountControlCenter } from ${JSON.stringify(abs("src/ui/control-center.ts"))};`,
      `export { DEFAULT_SETTINGS, cloneSettings } from ${JSON.stringify(abs("src/platform/settings.ts"))};`
    ].join("\n"),
    "utf8"
  );
  const bundle = path.join(temp, "bundle.js");
  await build({
    entryPoints: [entry],
    outfile: bundle,
    bundle: true,
    format: "iife",
    globalName: "AviaryAccountCleanupDom",
    platform: "browser",
    target: "es2022",
    logLevel: "silent"
  });
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
  await page.addScriptTag({ path: bundle });
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

test("reply discovery excludes an authored parent post", async () => {
  const result = await page.evaluate(() => {
    const article = (id, replyContext = false) => {
      const node = document.createElement("article");
      node.dataset.testid = "tweet";
      const name = document.createElement("div");
      name.dataset.testid = "User-Name";
      const author = document.createElement("a");
      author.href = "/DuderBroder";
      author.textContent = "@DuderBroder";
      name.append(author);
      node.append(name);
      if (replyContext) {
        const context = document.createElement("a");
        context.href = "/someone";
        context.textContent = "Replying to @someone";
        node.append(context);
      }
      const text = document.createElement("div");
      text.dataset.testid = "tweetText";
      text.textContent = `Fixture ${id}`;
      const status = document.createElement("a");
      status.href = `/DuderBroder/status/${id}`;
      status.append(document.createElement("time"));
      const more = document.createElement("button");
      more.dataset.testid = "caret";
      node.append(text, status, more);
      document.body.append(node);
      return node;
    };
    document.body.replaceChildren();
    article("100", false);
    article("200", true);
    return AviaryAccountCleanupDom.findAccountCleanupTargets(
      "replies",
      "DuderBroder",
      document
    ).map((target) => target.id);
  });

  assert.deepEqual(result, ["200"]);
});

test("a cleanup target is found by its own status id, never through a quote or a shared prefix", async () => {
  const result = await page.evaluate(() => {
    const post = (marker, ownPath, inner = "") =>
      `<article data-testid="tweet" data-marker="${marker}">` +
      `<a href="${ownPath}"><time datetime="2026-09-01T00:00:00.000Z">1h</time></a>${inner}</article>`;
    document.body.innerHTML = [
      // A post quoting the target, rendered above it, as a quote of your own post would be.
      post("quote", "/alice/status/111", '<div role="link" tabindex="0"><a href="/alice/status/222">quoted</a></div>'),
      // A post whose id starts with the target's digits.
      post("prefix", "/alice/status/2229"),
      post("target", "/alice/status/222"),
      post("other", "/alice/status/333")
    ].join("");
    const find = (id) => AviaryAccountCleanupDom.findAccountCleanupArticleByStatusId(id, document)
      ?.dataset.marker ?? null;
    return { target: find("222"), prefix: find("2229"), quote: find("111"), missing: find("22") };
  });
  assert.deepEqual(result, { target: "target", prefix: "prefix", quote: "quote", missing: null });
});

test("delete menu selection fails closed and accepts X danger styling", async () => {
  const result = await page.evaluate(() => {
    const safeMenu = document.createElement("div");
    safeMenu.innerHTML = '<div role="menuitem"><span>Pin to profile</span></div>';
    const dangerMenu = document.createElement("div");
    dangerMenu.innerHTML = '<div role="menuitem"><span style="color: rgb(244, 33, 46)">Unknown locale</span></div>';
    document.body.replaceChildren(safeMenu, dangerMenu);
    return {
      safe: AviaryAccountCleanupDom.selectAccountCleanupDeleteMenuItem(safeMenu, window) !== null,
      danger: AviaryAccountCleanupDom.selectAccountCleanupDeleteMenuItem(dangerMenu, window) !== null
    };
  });

  assert.deepEqual(result, { safe: false, danger: true });
});

test("delete action waits for X menu and confirmation controls", async () => {
  const outcome = await page.evaluate(async () => {
    document.body.replaceChildren();
    const article = document.createElement("article");
    article.dataset.testid = "tweet";
    const status = document.createElement("a");
    status.href = "/DuderBroder/status/300";
    status.append(document.createElement("time"));
    const more = document.createElement("button");
    more.dataset.testid = "caret";
    more.addEventListener("click", () => {
      const menu = document.createElement("div");
      menu.setAttribute("role", "menu");
      const item = document.createElement("button");
      item.setAttribute("role", "menuitem");
      item.textContent = "Delete";
      item.addEventListener("click", () => {
        const confirm = document.createElement("button");
        confirm.dataset.testid = "confirmationSheetConfirm";
        confirm.addEventListener("click", () => article.remove());
        document.body.append(confirm);
      });
      menu.append(item);
      document.body.append(menu);
    });
    article.append(status, more);
    document.body.append(article);

    return AviaryAccountCleanupDom.performAccountCleanupTarget({
      category: "posts",
      kind: "delete",
      article,
      control: more,
      author: "DuderBroder",
      id: "300"
    });
  });

  assert.deepEqual(outcome, { status: "success" });
});

test("a row X reused for another post is never acted on, before or during the delete", async () => {
  const outcome = await page.evaluate(async () => {
    const clicks = [];
    const build = (reuseAt) => {
      document.body.replaceChildren();
      const article = document.createElement("article");
      article.dataset.testid = "tweet";
      const status = document.createElement("a");
      status.href = "/DuderBroder/status/300";
      status.append(document.createElement("time"));
      // X puts another of your posts in the same row, keeping the article and its buttons.
      const reuse = () => { status.href = "/DuderBroder/status/400"; };
      const more = document.createElement("button");
      more.dataset.testid = "caret";
      more.addEventListener("click", () => {
        clicks.push("menu");
        const menu = document.createElement("div");
        menu.setAttribute("role", "menu");
        const item = document.createElement("button");
        item.setAttribute("role", "menuitem");
        item.textContent = "Delete";
        item.addEventListener("click", () => {
          clicks.push("delete");
          const confirm = document.createElement("button");
          confirm.dataset.testid = "confirmationSheetConfirm";
          confirm.addEventListener("click", () => clicks.push("confirm"));
          const cancel = document.createElement("button");
          cancel.dataset.testid = "confirmationSheetCancel";
          cancel.addEventListener("click", () => {
            clicks.push("cancel");
            confirm.remove();
            cancel.remove();
          });
          document.body.append(confirm, cancel);
          if (reuseAt === "confirmation") reuse();
        });
        menu.append(item);
        document.body.append(menu);
      });
      article.append(status, more);
      document.body.append(article);
      if (reuseAt === "before") reuse();
      return { category: "posts", kind: "delete", article, control: more, author: "DuderBroder", id: "300" };
    };
    const before = await AviaryAccountCleanupDom.performAccountCleanupTarget(build("before"));
    const beforeClicks = clicks.splice(0);
    const during = await AviaryAccountCleanupDom.performAccountCleanupTarget(build("confirmation"));
    return { before, beforeClicks, during, duringClicks: clicks.splice(0) };
  });

  assert.deepEqual(outcome.before, { status: "stale", reason: "target_changed" });
  assert.deepEqual(outcome.beforeClicks, [], "nothing was clicked for the post that left the row");
  assert.deepEqual(outcome.during, { status: "stale", reason: "target_changed" });
  assert.deepEqual(outcome.duringClicks, ["menu", "delete", "cancel"], "the delete was backed out, never confirmed");
});

test("a plain confirmation dialog backed out of closes, and one left open is never confirmed by the next delete", async () => {
  const outcome = await page.evaluate(async () => {
    const clicks = [];
    const post = (id, onDelete) => {
      const article = document.createElement("article");
      article.dataset.testid = "tweet";
      const status = document.createElement("a");
      status.href = `/DuderBroder/status/${id}`;
      status.append(document.createElement("time"));
      const more = document.createElement("button");
      more.dataset.testid = "caret";
      more.addEventListener("click", () => {
        clicks.push(`menu-${id}`);
        const menu = document.createElement("div");
        menu.setAttribute("role", "menu");
        const item = document.createElement("button");
        item.setAttribute("role", "menuitem");
        item.textContent = "Delete";
        item.addEventListener("click", () => {
          menu.remove();
          onDelete(status);
        });
        menu.append(item);
        document.body.append(menu);
      });
      article.append(status, more);
      document.body.append(article);
      return { category: "posts", kind: "delete", article, control: more, author: "DuderBroder", id };
    };
    // A dialog with no test ids, the shape the confirmation finder also accepts.
    const dialog = (id, closes) => {
      const sheet = document.createElement("div");
      sheet.setAttribute("role", "dialog");
      const confirm = document.createElement("button");
      confirm.textContent = "Delete";
      confirm.addEventListener("click", () => clicks.push(`confirm-${id}`));
      const cancel = document.createElement("button");
      cancel.textContent = "Cancel";
      cancel.addEventListener("click", () => {
        clicks.push(`cancel-${id}`);
        if (closes) sheet.remove();
      });
      sheet.append(confirm, cancel);
      document.body.append(sheet);
    };

    document.body.replaceChildren();
    const changed = await AviaryAccountCleanupDom.performAccountCleanupTarget(post("300", (status) => {
      dialog("300", true);
      status.href = "/DuderBroder/status/400";
    }));
    const changedClicks = clicks.splice(0);
    const closed = document.querySelector('[role="dialog"]') === null;

    document.body.replaceChildren();
    dialog("old", false);
    const next = await AviaryAccountCleanupDom.performAccountCleanupTarget(post("500", () => dialog("500", true)));
    return { changed, changedClicks, closed, next, nextClicks: clicks.splice(0) };
  });

  assert.deepEqual(outcome.changed, { status: "stale", reason: "target_changed" });
  assert.deepEqual(outcome.changedClicks, ["menu-300", "cancel-300"]);
  assert.equal(outcome.closed, true, "the dialog was closed, not left for the next action");
  assert.deepEqual(outcome.next, { status: "failed", reason: "confirmation_open" });
  assert.deepEqual(outcome.nextClicks, [], "nothing was clicked while another post's confirmation was open");
});

test("a menu whose row X reused while it opened still closes before the next action", async () => {
  const outcome = await page.evaluate(async () => {
    document.body.replaceChildren();
    const article = document.createElement("article");
    article.dataset.testid = "tweet";
    const status = document.createElement("a");
    status.href = "/DuderBroder/status/300";
    status.append(document.createElement("time"));
    const more = document.createElement("button");
    more.dataset.testid = "caret";
    more.addEventListener("click", () => {
      const menu = document.createElement("div");
      menu.setAttribute("role", "menu");
      const item = document.createElement("button");
      item.setAttribute("role", "menuitem");
      item.textContent = "Delete";
      menu.append(item);
      // Like X's menus, Escape closes it.
      menu.addEventListener("keydown", (event) => {
        if (event.key === "Escape") menu.remove();
      });
      document.body.append(menu);
      // X reuses the row for another post: its button goes and the permalink changes.
      more.remove();
      status.href = "/DuderBroder/status/400";
    });
    article.append(status, more);
    document.body.append(article);
    const result = await AviaryAccountCleanupDom.performAccountCleanupTarget({
      category: "posts",
      kind: "delete",
      article,
      control: more,
      author: "DuderBroder",
      id: "300"
    });
    return { result, menuOpen: document.querySelector('[role="menu"]') !== null };
  });
  assert.deepEqual(outcome, { result: { status: "stale", reason: "target_changed" }, menuOpen: false });
});

test("a quote of the old post never vouches for a row that lost its own permalink", async () => {
  const result = await page.evaluate(() => {
    document.body.replaceChildren();
    const article = document.createElement("article");
    article.dataset.testid = "tweet";
    const quote = document.createElement("div");
    quote.dataset.testid = "quoteTweet";
    quote.innerHTML = '<a href="/DuderBroder/status/300"><time datetime="2026-09-01T00:00:00.000Z">1h</time></a>';
    const more = document.createElement("button");
    more.dataset.testid = "caret";
    article.append(quote, more);
    document.body.append(article);
    const target = { category: "posts", kind: "delete", article, control: more, author: "DuderBroder", id: "300" };
    const quoteOnly = AviaryAccountCleanupDom.isAccountCleanupTargetCurrent(target);
    // The rebuilt client's quote frame, before the adapter has stamped it and with no role.
    quote.removeAttribute("data-testid");
    quote.setAttribute("data-slot", "embedded-tweet-frame");
    const unstampedFrame = AviaryAccountCleanupDom.isAccountCleanupTargetCurrent(target);
    const own = document.createElement("a");
    own.href = "/DuderBroder/status/300";
    own.append(document.createElement("time"));
    article.prepend(own);
    return { quoteOnly, unstampedFrame, withOwn: AviaryAccountCleanupDom.isAccountCleanupTargetCurrent(target) };
  });
  assert.deepEqual(result, { quoteOnly: false, unstampedFrame: false, withOwn: true });
});

test("engagement routes expose only their active removal controls", async () => {
  const result = await page.evaluate(() => {
    const fixture = (id, testId) => {
      const article = document.createElement("article");
      article.dataset.testid = "tweet";
      const status = document.createElement("a");
      status.href = `/someone/status/${id}`;
      status.append(document.createElement("time"));
      const control = document.createElement("button");
      control.dataset.testid = testId;
      article.append(status, control);
      document.body.append(article);
    };
    document.body.replaceChildren();
    fixture("401", "unlike");
    fixture("402", "removeBookmark");
    fixture("403", "unretweet");
    return {
      likes: AviaryAccountCleanupDom.findAccountCleanupTargets("likes", "DuderBroder", document).map((target) => target.id),
      bookmarks: AviaryAccountCleanupDom.findAccountCleanupTargets("bookmarks", "DuderBroder", document).map((target) => target.id),
      reposts: AviaryAccountCleanupDom.findAccountCleanupTargets("reposts", "DuderBroder", document).map((target) => target.id)
    };
  });

  assert.deepEqual(result, {
    likes: ["401"],
    bookmarks: ["402"],
    reposts: ["403"]
  });
});

test("Run stays off until the reader selects what to delete", async () => {
  const result = await page.evaluate(() => {
    document.body.replaceChildren();
    const profile = document.createElement("a");
    profile.dataset.testid = "AppTabBar_Profile_Link";
    profile.href = "/alice";
    document.body.append(profile);
    const handle = AviaryAccountCleanupDom.mountControlCenter({
      settings: AviaryAccountCleanupDom.cloneSettings(AviaryAccountCleanupDom.DEFAULT_SETTINGS),
      diagnostics: () => [],
      onChange: async () => {},
      onError() {},
      getAccountCleanupStatus: () => ({
        activeHandle: "alice",
        run: null,
        runningInThisTab: false,
        message: "No account cleanup has run."
      }),
      startAccountCleanup: async () => ({ ok: true })
    });
    const shadow = document.querySelector("#av-control-center").shadowRoot;
    shadow.querySelector(".av-launcher").click();
    shadow.querySelector('[data-av-section="account"]').click();
    const read = () => {
      const run = shadow.querySelector("[data-av-cleanup-primary]");
      const hint = shadow.querySelector("#av-cleanup-selection-hint");
      return {
        checked: [...shadow.querySelectorAll(".av-cleanup-category input")].filter((input) => input.checked).length,
        runEnabled: !run.disabled,
        describedBy: run.getAttribute("aria-describedby"),
        hint: hint?.textContent ?? null,
        ready: [...shadow.querySelectorAll(".av-cleanup-guidance")]
          .some((node) => node.textContent === "Ready to run on @alice.")
      };
    };
    const initial = read();
    shadow.querySelector(".av-cleanup-category input").click();
    const afterOne = read();
    shadow.querySelector(".av-cleanup-category input").click();
    const afterClear = read();
    handle.destroy();
    return { initial, afterOne, afterClear };
  });

  assert.deepEqual(result.initial, {
    checked: 0,
    runEnabled: false,
    describedBy: "av-cleanup-selection-hint",
    hint: "Select at least one kind of activity to enable Run.",
    ready: false
  });
  assert.deepEqual(result.afterOne, {
    checked: 1,
    runEnabled: true,
    describedBy: null,
    hint: null,
    ready: true
  });
  assert.deepEqual(result.afterClear, result.initial);
});

test("cleanup progress renders in the reader's language, category labels included", async () => {
  const result = await page.evaluate(() => {
    const phases = [
      AviaryAccountCleanupDom.cleanupCopy("Deletion is running."),
      AviaryAccountCleanupDom.cleanupCopy("{category}: {count} removed.", { category: "likes", count: 12 }),
      AviaryAccountCleanupDom.cleanupCopy("Loading more {categoryLower}.", { categoryLower: "posts" }),
      AviaryAccountCleanupDom.cleanupCopy(
        "Resting for {seconds} seconds after {count} actions. Deletion continues automatically.",
        { seconds: 12, count: 60 }
      ),
      AviaryAccountCleanupDom.cleanupCopy("X's 500-action Like limit was reached. Waiting {minutes} minutes for the next window. Deletion continues automatically.", { minutes: 14 }),
      AviaryAccountCleanupDom.cleanupCopy("The signed-in account changed. No further actions were taken.")
    ];
    const rendered = {};
    for (const locale of ["en", "ja", "he"]) {
      rendered[locale] = phases.map((copy) => {
        document.body.replaceChildren();
        const profile = document.createElement("a");
        profile.dataset.testid = "AppTabBar_Profile_Link";
        profile.href = "/alice";
        document.body.append(profile);
        const settings = AviaryAccountCleanupDom.cloneSettings(AviaryAccountCleanupDom.DEFAULT_SETTINGS);
        settings.i18n.locale = locale;
        const run = {
          schema: 1, id: "cleanup-3", ownerId: "tab-1", account: "alice", status: "running", phase: "acting",
          reason: null, plan: ["likes"], stepIndex: 0,
          settings: { mode: "cleanup", categories: { likes: true }, pacing: "balanced", maxActions: 0 },
          stats: { likes: { completed: 12, previewed: 0, failed: 0, skipped: 0 } },
          processed: { likes: [] }, failures: {}, actionsThisSession: 12,
          startedAt: 1, updatedAt: 2, finishedAt: null, leaseUntil: 3
        };
        const handle = AviaryAccountCleanupDom.mountControlCenter({
          settings,
          diagnostics: () => [],
          onChange: async () => {},
          onError() {},
          getAccountCleanupStatus: () => ({ activeHandle: "alice", run, runningInThisTab: true, message: "", copy })
        });
        const shadow = document.querySelector("#av-control-center").shadowRoot;
        shadow.querySelector(".av-launcher").click();
        shadow.querySelector('[data-av-section="account"]').click();
        const text = shadow.querySelector(".av-cleanup-guidance").textContent;
        handle.destroy();
        return text;
      });
    }
    return rendered;
  });

  assert.equal(result.en[1], "Likes: 12 removed. Likes 12");
  assert.equal(result.en[2].startsWith("Loading more posts."), true);
  for (const locale of ["ja", "he"]) {
    result[locale].forEach((text, index) => {
      assert.notEqual(text, result.en[index], `${locale} phase ${index} rendered in English`);
      assert.doesNotMatch(text, /[{}]/, `${locale} phase ${index} left a placeholder: ${text}`);
      assert.doesNotMatch(text, /\b(removed|Likes|posts|Deletion|seconds|minutes)\b/, `${locale} phase ${index}: ${text}`);
    });
  }
  assert.match(result.ja[1], /いいね：12件削除しました/);
  assert.match(result.he[1], /לייקים: הוסרו 12/);
});

test("the page states that deletion cannot be undone and can cost the account, idle and running", async () => {
  const result = await page.evaluate(() => {
    document.body.replaceChildren();
    const profile = document.createElement("a");
    profile.dataset.testid = "AppTabBar_Profile_Link";
    profile.href = "/alice";
    document.body.append(profile);
    let run = null;
    const handle = AviaryAccountCleanupDom.mountControlCenter({
      settings: AviaryAccountCleanupDom.cloneSettings(AviaryAccountCleanupDom.DEFAULT_SETTINGS),
      diagnostics: () => [],
      onChange: async () => {},
      onError() {},
      getAccountCleanupStatus: () => ({
        activeHandle: "alice",
        run,
        runningInThisTab: run !== null,
        message: run ? "Deletion is running." : "No account cleanup has run."
      }),
      startAccountCleanup: async () => ({ ok: true })
    });
    const shadow = document.querySelector("#av-control-center").shadowRoot;
    shadow.querySelector(".av-launcher").click();
    shadow.querySelector('[data-av-section="account"]').click();
    const statement = () => [...shadow.querySelectorAll(".av-cleanup-workspace :is(.av-cleanup-irreversible, .av-cleanup-suspension)")]
      .map((node) => node.textContent);
    const idle = statement();
    run = {
      schema: 1,
      id: "cleanup-2",
      ownerId: "tab-1",
      account: "alice",
      status: "running",
      phase: "acting",
      reason: null,
      plan: ["posts"],
      stepIndex: 0,
      settings: { mode: "cleanup", categories: { posts: true }, pacing: "balanced", maxActions: 0 },
      stats: { posts: { completed: 3, previewed: 0, failed: 0, skipped: 0 } },
      processed: { posts: [] },
      failures: {},
      actionsThisSession: 3,
      startedAt: 1,
      updatedAt: 2,
      finishedAt: null,
      leaseUntil: 3
    };
    handle.refresh();
    const running = statement();
    handle.destroy();
    return { idle, running };
  });

  const expected = [
    "Deleted posts and replies can't be restored. Aviary can't bring back removed likes, reposts or bookmarks.",
    "X’s rules forbid scripting its website and warn that it “may result in the permanent suspension of your account”, so a cleanup can get your account suspended."
  ];
  assert.deepEqual(result.idle, expected);
  assert.deepEqual(result.running, expected);
});

test("every post Check again found back gets a link, a page at a time (F531)", async () => {
  const result = await page.evaluate(() => {
    document.body.replaceChildren();
    const profile = document.createElement("a");
    profile.dataset.testid = "AppTabBar_Profile_Link";
    profile.href = "/alice";
    document.body.append(profile);
    const cameBack = Array.from({ length: 201 }, (_, index) => String(700_000 + index));
    const handle = AviaryAccountCleanupDom.mountControlCenter({
      settings: AviaryAccountCleanupDom.cloneSettings(AviaryAccountCleanupDom.DEFAULT_SETTINGS),
      diagnostics: () => [],
      onChange: async () => {},
      onError() {},
      getAccountCleanupStatus: () => ({
        activeHandle: "alice",
        run: null,
        runningInThisTab: false,
        message: "",
        deletedOnRecord: 300,
        deletedCheck: { account: "alice", status: "complete", recorded: 300, seen: 900, cameBack, checkedAt: "2027-01-01T00:00:00.000Z" }
      })
    });
    const shadow = document.querySelector("#av-control-center").shadowRoot;
    shadow.querySelector(".av-launcher").click();
    shadow.querySelector('[data-av-section="account"]').click();
    const row = shadow.querySelector(".av-cleanup-recheck");
    const links = () => row.querySelectorAll(".av-cleanup-archive-list a").length;
    const more = [...row.querySelectorAll("button")].find((button) => /more/.test(button.textContent));
    const firstLink = getComputedStyle(row.querySelector(".av-cleanup-archive-list a"));
    const accentLinks = firstLink.color === firstLink.getPropertyValue("--av-accent").trim();
    const before = { links: links(), more: more?.textContent, hidden: more?.hidden, accentLinks };
    more.click();
    const last = row.querySelector(`a[href$="/status/700200"]`)?.getAttribute("href") ?? null;
    const after = { links: links(), hidden: more.hidden, last };
    handle.destroy();
    return { before, after };
  });
  assert.deepEqual(result.before, { links: 200, more: "Show 1 more", hidden: false, accentLinks: true });
  assert.deepEqual(result.after, { links: 201, hidden: true, last: "https://x.com/alice/status/700200" });
});

test("the Control Center starts deletion immediately from one Run button", async () => {
  const result = await page.evaluate(async () => {
    document.body.replaceChildren();
    const profile = document.createElement("a");
    profile.dataset.testid = "AppTabBar_Profile_Link";
    profile.href = "/alice";
    document.body.append(profile);
    let runOptions = null;
    const handle = AviaryAccountCleanupDom.mountControlCenter({
      settings: AviaryAccountCleanupDom.cloneSettings(AviaryAccountCleanupDom.DEFAULT_SETTINGS),
      diagnostics: () => [],
      onChange: async () => {},
      onError() {},
      getAccountCleanupStatus: () => ({
        activeHandle: "alice",
        run: null,
        runningInThisTab: false,
        message: "No account cleanup has run."
      }),
      startAccountCleanup: async (options) => {
        runOptions = options;
        return { ok: true };
      }
    });
    const shadow = document.querySelector("#av-control-center").shadowRoot;
    shadow.querySelector(".av-launcher").click();
    shadow.querySelector('[data-av-section="account"]').click();
    // Nothing is selected on a fresh page, so choose every category the way a reader would.
    // Each change re-renders the section, which is why the inputs are queried again each time.
    const categoryCount = shadow.querySelectorAll(".av-cleanup-category input").length;
    for (let index = 0; index < categoryCount; index += 1) {
      shadow.querySelectorAll(".av-cleanup-category input")[index].click();
    }
    const primaryActions = [...shadow.querySelectorAll("[data-av-cleanup-primary]")];
    const button = primaryActions[0];
    const advanced = shadow.querySelector(".av-cleanup-advanced");
    const workspace = shadow.querySelector(".av-cleanup-workspace");
    const acknowledgement = shadow.querySelector(".av-cleanup-acknowledgement");
    const safetyNotice = shadow.querySelector(".av-cleanup-notice");
    const retiredActions = [...shadow.querySelectorAll("button")]
      .filter((candidate) =>
        candidate.textContent === "Preview selected" ||
        candidate.textContent === "Delete selected account data" ||
        candidate.textContent === "Run cleanup"
      ).length;
    const actionBeforeAdvanced = Boolean(
      workspace.compareDocumentPosition(advanced) & Node.DOCUMENT_POSITION_FOLLOWING
    );
    const initialLabel = button.textContent;
    const initiallyEnabled = !button.disabled;
    button.click();
    const pendingLabel = button.textContent;
    const pendingBusy = button.getAttribute("aria-busy");
    await new Promise((resolve) => setTimeout(resolve, 20));
    handle.destroy();
    return {
      actionBeforeAdvanced,
      acknowledgementPresent: acknowledgement !== null,
      advancedOpen: advanced.open,
      initialLabel,
      initiallyEnabled,
      pendingBusy,
      pendingLabel,
      runOptions,
      primaryCount: primaryActions.length,
      retiredActions,
      safetyNoticePresent: safetyNotice !== null
    };
  });

  assert.equal(result.primaryCount, 1);
  assert.equal(result.initialLabel, "Run");
  assert.equal(result.initiallyEnabled, true);
  assert.equal(result.acknowledgementPresent, false);
  assert.equal(result.safetyNoticePresent, false);
  assert.equal(result.advancedOpen, false);
  assert.equal(result.actionBeforeAdvanced, true);
  assert.equal(result.retiredActions, 0);
  assert.equal(result.pendingLabel, "Starting deletion…");
  assert.equal(result.pendingBusy, "true");
  assert.deepEqual(result.runOptions.categories, {
    bookmarks: true,
    likes: true,
    reposts: true,
    replies: true,
    posts: true
  });
  assert.equal(result.runOptions.pacing, "balanced");
  assert.equal(result.runOptions.maxActions, 0);
});

test("active cleanup replaces the primary action with only pause resume and stop controls", async () => {
  const result = await page.evaluate(() => {
    document.body.replaceChildren();
    const profile = document.createElement("a");
    profile.dataset.testid = "AppTabBar_Profile_Link";
    profile.href = "/alice";
    document.body.append(profile);
    const categories = { bookmarks: true, likes: false, reposts: false, replies: false, posts: false };
    let statusMessage = "Cleanup is running.";
    const run = {
      schema: 1,
      id: "cleanup-1",
      ownerId: "tab-1",
      account: "alice",
      status: "running",
      phase: "bookmarks",
      reason: null,
      plan: ["bookmarks"],
      stepIndex: 0,
      settings: { mode: "cleanup", categories, pacing: "careful", maxActions: 0 },
      stats: { bookmarks: { completed: 1, previewed: 0, failed: 0, skipped: 0 } },
      processed: { bookmarks: [] },
      failures: {},
      actionsThisSession: 1,
      startedAt: 1,
      updatedAt: 2,
      finishedAt: null,
      leaseUntil: 3
    };
    const handle = AviaryAccountCleanupDom.mountControlCenter({
      settings: AviaryAccountCleanupDom.cloneSettings(AviaryAccountCleanupDom.DEFAULT_SETTINGS),
      diagnostics: () => [],
      onChange: async () => {},
      onError() {},
      getAccountCleanupStatus: () => ({
        activeHandle: "alice",
        run,
        runningInThisTab: true,
        message: statusMessage
      }),
      pauseAccountCleanup: async () => ({ ok: true }),
      resumeAccountCleanup: async () => ({ ok: true }),
      stopAccountCleanup: async () => ({ ok: true })
    });
    const shadow = document.querySelector("#av-control-center").shadowRoot;
    shadow.querySelector(".av-launcher").click();
    shadow.querySelector('[data-av-section="account"]').click();
    const labels = () => [...shadow.querySelectorAll(".av-cleanup-buttons button")]
      .map((button) => button.textContent);
    const runningLabels = labels();
    const runningPrimaryCount = shadow.querySelectorAll("[data-av-cleanup-primary]").length;
    run.phase = "batch_pause";
    statusMessage = "Resting for 12 seconds after 60 actions. Deletion continues automatically.";
    handle.refresh();
    const restGuidance = shadow.querySelector(".av-cleanup-guidance").textContent;
    run.status = "paused";
    handle.refresh();
    const pausedLabels = labels();
    const pausedPrimaryCount = shadow.querySelectorAll("[data-av-cleanup-primary]").length;
    handle.destroy();
    return { pausedLabels, pausedPrimaryCount, restGuidance, runningLabels, runningPrimaryCount };
  });

  assert.deepEqual(result.runningLabels, ["Pause", "Stop"]);
  assert.equal(result.runningPrimaryCount, 0);
  assert.match(result.restGuidance, /Resting for 12 seconds.*Deletion continues automatically\./);
  assert.deepEqual(result.pausedLabels, ["Resume", "Stop"]);
  assert.equal(result.pausedPrimaryCount, 0);
});

test("a failed deletion start restores an enabled Run button", async () => {
  const result = await page.evaluate(async () => {
    document.body.replaceChildren();
    const profile = document.createElement("a");
    profile.dataset.testid = "AppTabBar_Profile_Link";
    profile.href = "/alice";
    document.body.append(profile);
    let errors = 0;
    const handle = AviaryAccountCleanupDom.mountControlCenter({
      settings: AviaryAccountCleanupDom.cloneSettings(AviaryAccountCleanupDom.DEFAULT_SETTINGS),
      diagnostics: () => [],
      onChange: async () => {},
      onError() {
        errors += 1;
      },
      getAccountCleanupStatus: () => ({
        activeHandle: "alice",
        run: null,
        runningInThisTab: false,
        message: "No account cleanup has run."
      }),
      startAccountCleanup: async () => {
        throw new Error("Start failed");
      }
    });
    const shadow = document.querySelector("#av-control-center").shadowRoot;
    shadow.querySelector(".av-launcher").click();
    shadow.querySelector('[data-av-section="account"]').click();
    shadow.querySelector(".av-cleanup-category input").click();
    shadow.querySelector("[data-av-cleanup-primary]").click();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const button = shadow.querySelector("[data-av-cleanup-primary]");
    const response = {
      ariaBusy: button.getAttribute("aria-busy"),
      enabled: !button.disabled,
      errors,
      label: button.textContent
    };
    handle.destroy();
    return response;
  });

  assert.deepEqual(result, {
    ariaBusy: null,
    enabled: true,
    errors: 1,
    label: "Run"
  });
});

test("keep-rules read DOM timestamps, likes, reposts, and pinned markers and wire through Advanced options", async () => {
  const result = await page.evaluate(async () => {
    document.body.replaceChildren();
    const profile = document.createElement("a");
    profile.dataset.testid = "AppTabBar_Profile_Link";
    profile.href = "/alice";
    document.body.append(profile);

    const article = document.createElement("article");
    article.dataset.testid = "tweet";
    const social = document.createElement("div");
    social.dataset.testid = "socialContext";
    social.textContent = "Pinned";
    const link = document.createElement("a");
    link.href = "/alice/status/1900000000000000020";
    const time = document.createElement("time");
    time.setAttribute("datetime", "2026-12-10T00:00:00.000Z");
    link.append(time);
    const like = document.createElement("button");
    like.dataset.testid = "like";
    like.setAttribute("aria-label", "1.2K Likes");
    const repost = document.createElement("button");
    repost.dataset.testid = "retweet";
    repost.textContent = "45";
    const text = document.createElement("div");
    text.dataset.testid = "tweetText";
    text.textContent = "Keep this post";
    article.append(social, link, text, like, repost);
    document.body.append(article);

    const metrics = AviaryAccountCleanupDom.readAccountCleanupTargetMetrics({
      article,
      id: "1900000000000000020"
    });
    const record = AviaryAccountCleanupDom.extractAccountCleanupRecord({
      article,
      author: "alice",
      id: "1900000000000000020"
    });

    let startedWith = null;
    const handle = AviaryAccountCleanupDom.mountControlCenter({
      settings: AviaryAccountCleanupDom.cloneSettings(AviaryAccountCleanupDom.DEFAULT_SETTINGS),
      diagnostics: () => [],
      onChange: async () => {},
      onError: () => {},
      getAccountCleanupStatus: () => ({
        activeHandle: "alice",
        run: null,
        runningInThisTab: false,
        message: "Ready."
      }),
      startAccountCleanup: async (opts) => {
        startedWith = opts;
        return { ok: true };
      }
    });
    const shadow = document.querySelector("#av-control-center").shadowRoot;
    shadow.querySelector(".av-launcher").click();
    shadow.querySelector('[data-av-section="account"]').click();
    shadow.querySelector(".av-cleanup-category input").click();

    const row = (label) =>
      [...shadow.querySelectorAll(".av-row")].find((candidate) => candidate.dataset.avLabel === label);
    const ageInput = row("Only items older than (days)").querySelector("input");
    ageInput.value = "30";
    ageInput.dispatchEvent(new Event("input", { bubbles: true }));
    const likesInput = row("Keep posts with at least this many likes").querySelector("input");
    likesInput.value = "25";
    likesInput.dispatchEvent(new Event("input", { bubbles: true }));
    row("Keep my pinned post").querySelector("input").click();

    shadow.querySelector("[data-av-cleanup-primary]").click();
    await new Promise((resolve) => setTimeout(resolve, 20));
    handle.destroy();
    return { metrics, record, startedWith };
  });

  assert.equal(result.metrics.pinned, true);
  assert.equal(result.metrics.likes, 1200);
  assert.equal(result.metrics.reposts, 45);
  assert.equal(result.metrics.createdAtMs, Date.parse("2026-12-10T00:00:00.000Z"));
  assert.equal(result.record.text, "Keep this post");
  assert.equal(result.record.permalink, "https://x.com/alice/status/1900000000000000020");
  assert.equal(result.startedWith.archiveBeforeDelete, true);
  assert.deepEqual(result.startedWith.keepRules, {
    minAgeDays: 30,
    minLikes: 25,
    minReposts: 0,
    keepPinned: true,
    textPattern: "",
    textMatch: "only",
    keepIds: []
  });
});

test("the text rule and keep list block Run until they read, then reach the start options (F519)", async () => {
  const result = await page.evaluate(async () => {
    document.body.replaceChildren();
    const profile = document.createElement("a");
    profile.dataset.testid = "AppTabBar_Profile_Link";
    profile.href = "/alice";
    document.body.append(profile);

    // The post's own text is read; a quoted post's text inside it isn't.
    const article = document.createElement("article");
    article.dataset.testid = "tweet";
    const own = document.createElement("div");
    own.dataset.testid = "tweetText";
    own.textContent = "Nothing to see";
    const quote = document.createElement("div");
    quote.dataset.testid = "quoteTweet";
    const quoted = document.createElement("div");
    quoted.dataset.testid = "tweetText";
    quoted.textContent = "Giveaway inside a quote";
    quote.append(quoted);
    article.append(quote, own);
    document.body.append(article);
    const metrics = AviaryAccountCleanupDom.readAccountCleanupTargetMetrics({ article, id: "1900000000000000031" });

    const starts = [];
    const handle = AviaryAccountCleanupDom.mountControlCenter({
      settings: AviaryAccountCleanupDom.cloneSettings(AviaryAccountCleanupDom.DEFAULT_SETTINGS),
      diagnostics: () => [],
      onChange: async () => {},
      onError: () => {},
      getAccountCleanupStatus: () => ({ activeHandle: "alice", run: null, runningInThisTab: false, message: "Ready." }),
      startAccountCleanup: async (opts) => {
        starts.push(opts);
        return { ok: true };
      }
    });
    const shadow = document.querySelector("#av-control-center").shadowRoot;
    shadow.querySelector(".av-launcher").click();
    shadow.querySelector('[data-av-section="account"]').click();
    shadow.querySelector(".av-cleanup-category input").click();
    const row = (label) =>
      [...shadow.querySelectorAll(".av-row")].find((candidate) => candidate.dataset.avLabel === label);
    const type = (field, value) => {
      field.value = value;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const runButton = () => shadow.querySelector("[data-av-cleanup-primary]");
    const pattern = row("Text to match").querySelector("input");
    const keepList = row("Never delete these posts").querySelector("textarea");
    const visibleError = (label) => {
      const error = row(label).querySelector(".av-field-error");
      return error && !error.hidden ? error.textContent : "";
    };

    type(pattern, "/giveaway(/i");
    runButton().click();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const afterBadPattern = {
      starts: starts.length,
      error: visibleError("Text to match"),
      invalid: pattern.getAttribute("aria-invalid")
    };

    type(pattern, "giveaway, contest");
    type(keepList, "https://x.com/alice/status/1900000000000000040?s=20\nnot a post");
    runButton().click();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const afterBadList = { starts: starts.length, error: visibleError("Never delete these posts") };

    type(keepList, "https://x.com/alice/status/1900000000000000040?s=20\n\n1900000000000000041");
    const select = row("Text rule").querySelector("select");
    select.value = "keep";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    runButton().click();
    await new Promise((resolve) => setTimeout(resolve, 20));
    handle.destroy();
    return {
      metricsText: metrics.text,
      afterBadPattern,
      afterBadList,
      starts: starts.length,
      keepRules: starts[0]?.keepRules ?? null
    };
  });

  assert.equal(result.metricsText, "Nothing to see");
  assert.equal(result.afterBadPattern.starts, 0, "an invalid regular expression must block the start");
  assert.match(result.afterBadPattern.error, /valid regular expression/);
  assert.equal(result.afterBadPattern.invalid, "true");
  assert.equal(result.afterBadList.starts, 0, "a keep list line that isn't a post must block the start");
  assert.match(result.afterBadList.error, /Line 2 /);
  assert.equal(result.starts, 1);
  assert.equal(result.keepRules.textPattern, "giveaway, contest");
  assert.equal(result.keepRules.textMatch, "keep");
  assert.deepEqual(result.keepRules.keepIds, ["1900000000000000040", "1900000000000000041"]);
});

test("reply discovery ignores Tweet-User-Avatar links on classic X top-level posts (F377)", async () => {
  const result = await page.evaluate(() => {
    document.body.replaceChildren();
    const makePost = (id, withReplyContext) => {
      const article = document.createElement("article");
      article.dataset.testid = "tweet";
      const avatar = document.createElement("div");
      avatar.dataset.testid = "Tweet-User-Avatar";
      const avatarLink = document.createElement("a");
      avatarLink.href = "/alice";
      const img = document.createElement("img");
      img.alt = "Alice";
      avatarLink.append(img);
      avatar.append(avatarLink);

      const name = document.createElement("div");
      name.dataset.testid = "User-Name";
      const authorLink = document.createElement("a");
      authorLink.href = "/alice";
      authorLink.textContent = "@alice";
      name.append(authorLink);

      article.append(avatar, name);
      if (id === "1003") {
        // Self-repost banner with <span data-testid="socialContext"> nested inside <a href="/alice">
        const repostLink = document.createElement("a");
        repostLink.href = "/alice";
        const social = document.createElement("span");
        social.dataset.testid = "socialContext";
        social.textContent = "You reposted";
        repostLink.append(social);
        article.prepend(repostLink);
      }
      if (withReplyContext) {
        const replyRow = document.createElement("div");
        replyRow.textContent = "Replying to ";
        const replyLink = document.createElement("a");
        replyLink.href = "/bob";
        replyLink.textContent = "@bob";
        replyRow.append(replyLink);
        article.append(replyRow);
      }

      const text = document.createElement("div");
      text.dataset.testid = "tweetText";
      text.textContent = `Post ${id}`;
      const status = document.createElement("a");
      status.href = `/alice/status/${id}`;
      status.append(document.createElement("time"));
      const caret = document.createElement("button");
      caret.dataset.testid = "caret";
      article.append(text, status, caret);
      document.body.append(article);
    };

    makePost("1001", false);
    makePost("1002", true);
    makePost("1003", false);
    return AviaryAccountCleanupDom.findAccountCleanupTargets("replies", "alice", document).map(
      (target) => target.id
    );
  });

  assert.deepEqual(result, ["1002"]);
});

test("French pinned labels and European/multi-comma metric counts parse accurately (F380)", async () => {
  const result = await page.evaluate(() => {
    document.body.replaceChildren();
    const make = (socialText, likeText, repostText) => {
      const article = document.createElement("article");
      article.dataset.testid = "tweet";
      const social = document.createElement("span");
      social.dataset.testid = "socialContext";
      social.textContent = socialText;
      const like = document.createElement("button");
      like.dataset.testid = "like";
      like.textContent = likeText;
      const repost = document.createElement("button");
      repost.dataset.testid = "retweet";
      repost.textContent = repostText;
      article.append(social, like, repost);
      document.body.append(article);
      return AviaryAccountCleanupDom.readAccountCleanupTargetMetrics({ article, id: "1900000000000000020" });
    };

    return {
      frenchPinned: make("Épinglé par Alice", "1.234", "1,234,567"),
      frenchLower: make("E\u0301pingle\u0301e", "1,5M", "12.345"),
      cjkAndDecimals: make("", "21件のいいね", "1,234件のいいね"),
      cjkCompact: make("", "1.2K件", "1000개"),
      decimalsAndMixed: make("", "1.2345", "1,234.567"),
      euroMixed: make("", "1.234,567", "12 Me gusta")
    };
  });

  assert.equal(result.frenchPinned.pinned, true);
  assert.equal(result.frenchPinned.likes, 1234);
  assert.equal(result.frenchPinned.reposts, 1234567);
  assert.equal(result.frenchLower.pinned, true);
  assert.equal(result.frenchLower.likes, 1500000);
  assert.equal(result.frenchLower.reposts, 12345);
  assert.equal(result.cjkAndDecimals.likes, 21);
  assert.equal(result.cjkAndDecimals.reposts, 1234);
  assert.equal(result.cjkCompact.likes, 1200);
  assert.equal(result.cjkCompact.reposts, 1000);
  assert.equal(result.decimalsAndMixed.likes, 1);
  assert.equal(result.decimalsAndMixed.reposts, 1235);
  assert.equal(result.euroMixed.likes, 1235);
  assert.equal(result.euroMixed.reposts, 12);
});

test("performAccountCleanupTarget throws AbortError without clicking when signal is already aborted (F379)", async () => {
  const result = await page.evaluate(async () => {
    document.body.replaceChildren();
    let clicked = false;
    const article = document.createElement("article");
    const button = document.createElement("button");
    button.dataset.testid = "unlike";
    button.addEventListener("click", () => {
      clicked = true;
    });
    article.append(button);
    document.body.append(article);

    const controller = new AbortController();
    controller.abort();
    let errorName = null;
    try {
      await AviaryAccountCleanupDom.performAccountCleanupTarget(
        { category: "likes", kind: "unlike", id: "55", author: "alice", article, control: button },
        { documentObject: document, windowObject: window, signal: controller.signal }
      );
    } catch (error) {
      errorName = error?.name ?? null;
    }
    return { clicked, errorName };
  });

  assert.deepEqual(result, { clicked: false, errorName: "AbortError" });
});

test("Check again lists only recorded deletions that came back, and says when it couldn't finish (F531)", async () => {
  const result = await page.evaluate(async () => {
    const D = AviaryAccountCleanupDom;
    const values = new Map();
    const storage = {
      async get(key, fallback) { return values.has(key) ? structuredClone(values.get(key)) : fallback; },
      async set(key, value) { values.set(key, structuredClone(value)); },
      async remove(key) { values.delete(key); }
    };
    const post = (id, author = "DuderBroder") =>
      `<article data-testid="tweet"><a href="/${author}/status/${id}"><time datetime="2026-09-01T00:00:00.000Z">1h</time></a></article>`;
    // 501 and 502 were deleted by a finished run and are back. 503 and 504 were never deleted here.
    // Someone else's post with the id 599 says nothing about this account's 599.
    document.body.innerHTML = [post("501"), post("502"), post("503"), post("504"), post("599", "someone")].join("");
    await D.recordConfirmedDeletions(storage, "DuderBroder", ["501", "502", "599"]);
    const base = {
      storage,
      account: "DuderBroder",
      activeHandle: () => "DuderBroder",
      scroll: async () => ({ changed: false, atEnd: true }),
      sleep: async () => {},
      locationObject: { pathname: "/DuderBroder/with_replies" }
    };
    const complete = await D.checkDeletedPostsAgain(base);
    const otherAccount = await D.checkDeletedPostsAgain({ ...base, activeHandle: () => "someone_else" });
    const cutShort = await D.checkDeletedPostsAgain({ ...base, scroll: async () => ({ changed: true, atEnd: false }), maxScrolls: 4 });
    // The account changes, or the page moves to someone else's profile, during the last look.
    let looks = 0;
    let handle = "DuderBroder";
    const switched = await D.checkDeletedPostsAgain({
      ...base,
      activeHandle: () => handle,
      scroll: async () => {
        looks += 1;
        if (looks === 3) handle = "someone_else";
        return { changed: false, atEnd: true };
      }
    });
    const leftPage = await D.checkDeletedPostsAgain({ ...base, locationObject: { pathname: "/someone/with_replies" } });
    const posts = document.body.innerHTML;
    // A profile that never drew a post or X's empty profile can't say nothing came back.
    document.body.innerHTML = "<main></main>";
    const neverLoaded = await D.checkDeletedPostsAgain(base);
    document.body.innerHTML = '<main><div data-testid="emptyState">@DuderBroder hasn’t posted</div></main>';
    const emptyProfile = await D.checkDeletedPostsAgain(base);
    document.body.innerHTML = `${posts}<div role="progressbar"></div>`;
    const stillLoading = await D.checkDeletedPostsAgain(base);
    document.body.innerHTML = posts;
    await D.clearConfirmedDeletions(storage, "DuderBroder");
    return {
      complete,
      otherAccount: { status: otherAccount.status, cameBack: otherAccount.cameBack },
      cutShort: { status: cutShort.status, cameBack: cutShort.cameBack },
      switched: switched.status,
      leftPage: leftPage.status,
      neverLoaded: neverLoaded.status,
      emptyProfile: emptyProfile.status,
      stillLoading: stillLoading.status,
      cleared: await D.readConfirmedDeletions(storage, "DuderBroder"),
      afterClear: (await D.checkDeletedPostsAgain(base)).status
    };
  });
  assert.equal(result.complete.status, "complete");
  assert.deepEqual(result.complete.cameBack, ["501", "502"]);
  assert.equal(result.complete.recorded, 3);
  assert.equal(result.complete.seen, 4);
  assert.deepEqual(result.otherAccount, { status: "wrong_account", cameBack: [] }, "another account's profile is never read as this one's");
  assert.equal(result.cutShort.status, "incomplete", "a scan that never reached the end can't say nothing came back");
  assert.equal(result.switched, "wrong_account", "an account switch during the last look still stops the check");
  assert.equal(result.leftPage, "incomplete", "someone else's profile is never read as this account's");
  assert.equal(result.neverLoaded, "incomplete", "a profile that drew nothing can't say nothing came back");
  assert.equal(result.emptyProfile, "complete", "X's empty profile is a real end");
  assert.equal(result.stillLoading, "incomplete", "X still loading at the bottom isn't the end");
  assert.deepEqual(result.cleared, []);
  assert.equal(result.afterClear, "nothing_recorded");
});

test("Check again reads the rows X keeps in the page only while they're near the screen (F531)", async () => {
  const result = await page.evaluate(async () => {
    const D = AviaryAccountCleanupDom;
    const values = new Map();
    const storage = {
      async get(key, fallback) { return values.has(key) ? structuredClone(values.get(key)) : fallback; },
      async set(key, value) { values.set(key, structuredClone(value)); },
      async remove(key) { values.delete(key); }
    };
    const rowHeight = Math.ceil(window.innerHeight / 3);
    const ids = Array.from({ length: 9 }, (_, index) => String(601 + index));
    document.body.innerHTML = `<main><div id="feed" style="position: relative; height: ${rowHeight * ids.length}px"></div></main>`;
    const feed = document.getElementById("feed");
    // Like X's timeline, only the rows on screen are in the page. 605 is in the middle screen.
    const mount = () => {
      const top = window.scrollY;
      feed.replaceChildren(...ids.flatMap((id, index) => {
        const y = index * rowHeight;
        if (y + rowHeight <= top || y >= top + window.innerHeight) return [];
        const row = document.createElement("div");
        row.style.cssText = `position: absolute; top: ${y}px; height: ${rowHeight}px`;
        row.innerHTML = `<article data-testid="tweet"><a href="/DuderBroder/status/${id}"><time datetime="2026-09-01T00:00:00.000Z">1h</time></a></article>`;
        return [row];
      }));
    };
    mount();
    window.addEventListener("scroll", mount);
    await D.recordConfirmedDeletions(storage, "DuderBroder", ["605"]);
    const check = await D.checkDeletedPostsAgain({
      storage,
      account: "DuderBroder",
      activeHandle: () => "DuderBroder",
      sleep: () => new Promise((resolve) => setTimeout(resolve, 60)),
      locationObject: { pathname: "/DuderBroder/with_replies" }
    });
    window.removeEventListener("scroll", mount);
    document.body.innerHTML = "";
    return { status: check.status, seen: check.seen, cameBack: check.cameBack };
  });
  assert.deepEqual(result, { status: "complete", seen: 9, cameBack: ["605"] });
});
