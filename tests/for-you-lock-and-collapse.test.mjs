import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright";
import { importSourceModule } from "./helpers/source-import.mjs";

const root = process.cwd();

async function bundleEntry(source) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "aviary-f447-"));
  const outfile = path.join(dir, "bundle.js");
  await build({
    stdin: {
      contents: source,
      resolveDir: root,
      loader: "ts"
    },
    bundle: true,
    format: "iife",
    globalName: "AviaryF447",
    outfile,
    platform: "browser",
    target: "es2022"
  });
  return { dir, outfile };
}

test("F447: forYouLockUntil and collapseLongPosts normalize safely and format countdown", async () => {
  const { DEFAULT_SETTINGS, normalizeSettings } = await importSourceModule("src/platform/settings.ts");
  const { forYouLockRemainingMs, formatForYouLockRemaining } = await importSourceModule(
    "src/features/layout/force-following.ts"
  );

  assert.equal(DEFAULT_SETTINGS.layout.forYouLockUntil, 0);
  assert.equal(DEFAULT_SETTINGS.layout.collapseLongPosts, false);

  const normalized = normalizeSettings({
    layout: { forYouLockUntil: 2_000_000_000_000, collapseLongPosts: true }
  });
  assert.equal(normalized.layout.forYouLockUntil, 2_000_000_000_000);
  assert.equal(normalized.layout.collapseLongPosts, true);

  const invalid = normalizeSettings({
    layout: { forYouLockUntil: -50, collapseLongPosts: "yes" }
  });
  assert.equal(invalid.layout.forYouLockUntil, 0);
  assert.equal(invalid.layout.collapseLongPosts, false);

  assert.equal(forYouLockRemainingMs(1_000, 2_000), 0);
  assert.equal(forYouLockRemainingMs(5_000, 2_000), 3_000);
  assert.equal(formatForYouLockRemaining(3_000), "3s");
  assert.equal(formatForYouLockRemaining(125_000), "2m 5s");
  assert.equal(formatForYouLockRemaining(3_660_000), "1h 1m");
  assert.equal(formatForYouLockRemaining(90_060_000), "1d 1h 1m");
});

test("F447: commitment lock UI activation, timer lifecycle, Reset all preferences, and long-post collapse edge cases", async (t) => {
  const { dir, outfile } = await bundleEntry(`
    export { DEFAULT_SETTINGS, cloneSettings } from "./src/platform/settings.ts";
    export { forceFollowingFeature } from "./src/features/layout/force-following.ts";
    export { layoutDeclutterFeature } from "./src/features/layout/declutter.ts";
    export { mountControlCenter } from "./src/ui/control-center.ts";
  `);
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

  await page.setContent(`
    <!doctype html>
    <html>
      <body>
        <div role="tablist" data-testid="ScrollSnap-List">
          <a role="tab" aria-selected="true" id="tab-foryou">For you</a>
          <a role="tab" aria-selected="false" id="tab-following">Following</a>
        </div>
        <main>
          <article data-testid="tweet" id="short-post">
            <a href="/alice/status/1900000000000000020">time</a>
            <div data-testid="tweetText">Short post body.</div>
          </article>
          <article data-testid="tweet" id="long-post">
            <a href="/bob/status/1900000000000000021">time</a>
            <div data-testid="tweetText" style="font-size: 16px; line-height: 24px; width: 400px;">
              <a href="/top-link" id="visible-link">Visible link</a><br>
              ${Array.from({ length: 24 }, (_, i) => `Paragraph line ${i + 1} with enough words to wrap and exceed the clamp height cleanly.`).join("<br>")}
              <br><a href="/bottom-link" id="clipped-link">Clipped link</a>
            </div>
            <div data-testid="card.wrapper">
              <div data-testid="tweetText" style="font-size: 16px; line-height: 24px;">
                ${Array.from({ length: 20 }, (_, i) => `Quoted card line ${i + 1}`).join("<br>")}
              </div>
            </div>
          </article>
          <article data-testid="tweet" id="bare-quote-post">
            <a href="/carol/status/1900000000000000022">time</a>
            <div data-slot="embedded-tweet-frame" data-testid="quoteTweet">
              <article>
                <div data-testid="tweetText" style="font-size: 16px; line-height: 24px; width: 400px;">
                  ${Array.from({ length: 24 }, (_, i) => `Rewritten quote line ${i + 1}`).join("<br>")}
                </div>
              </article>
            </div>
          </article>
        </main>
      </body>
    </html>
  `);

  await page.addScriptTag({ path: outfile });

  const result = await page.evaluate(async () => {
    const { DEFAULT_SETTINGS, cloneSettings, forceFollowingFeature, layoutDeclutterFeature, mountControlCenter } =
      window.AviaryF447;

    // Instrument setInterval / clearInterval to verify zero timer leaks
    const activeIntervals = new Set();
    const origSetInterval = window.setInterval.bind(window);
    const origClearInterval = window.clearInterval.bind(window);
    window.setInterval = (...args) => {
      const id = origSetInterval(...args);
      activeIntervals.add(id);
      return id;
    };
    window.clearInterval = (id) => {
      activeIntervals.delete(id);
      return origClearInterval(id);
    };

    const settings = cloneSettings(DEFAULT_SETTINGS);
    let saveCount = 0;
    const noopDiag = { info() {}, warn() {}, error() {} };
    const ctx = {
      settings,
      route: { surface: "home", href: "https://x.com/home", path: "/home" },
      diagnostics: noopDiag
    };

    const handle = mountControlCenter({
      settings,
      diagnostics: () => [],
      onChange: async () => {
        saveCount += 1;
      },
      resetSettings: async () => {
        Object.assign(settings, cloneSettings(DEFAULT_SETTINGS));
      },
      onError: () => {}
    });

    const shadow = document.getElementById("av-control-center").shadowRoot;
    shadow.querySelector("button.av-launcher").click();
    const openSection = (label) => {
      const btn = Array.from(shadow.querySelectorAll(".av-nav button")).find((b) =>
        b.textContent.includes(label)
      );
      if (!btn) {
        const more = shadow.querySelector(".av-nav-group-toggle");
        if (more) more.click();
      }
      const target = Array.from(shadow.querySelectorAll(".av-nav button")).find((b) =>
        b.textContent.includes(label)
      );
      target.click();
    };
    openSection("Page cleanup");

    // 1. Activate lock through the real <select> control (action mode commits immediately)
    const lockSelect = shadow.querySelector('[data-av-label="For You commitment lock"] select');
    lockSelect.value = "24h";
    lockSelect.dispatchEvent(new Event("change", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 30));

    const forceRow = shadow.querySelector('[data-av-label="Open Following instead of For you"]');
    const forceInput = forceRow.querySelector('input[type="checkbox"]');
    const hideRow = shadow.querySelector('[data-av-label="Hide For You tab"]');
    const hideInput = hideRow.querySelector('input[type="checkbox"]');
    const lockRow = shadow.querySelector('[data-av-label="For You commitment lock"]');
    const lockDesc = lockRow?.querySelector(".av-row-description")?.textContent ?? "";

    const activatedCheck = {
      saveCount,
      lockUntilSet: settings.layout.forYouLockUntil > Date.now(),
      forceSettingTrue: settings.layout.forceFollowing,
      hideSettingTrue: settings.layout.hideForYouTab,
      forceChecked: forceInput.checked,
      forceDisabled: forceInput.disabled,
      hideChecked: hideInput.checked,
      hideDisabled: hideInput.disabled,
      countdownHasTime: /\d+[hmsd]/.test(lockDesc),
      intervalsWhileOpen: activeIntervals.size
    };

    // 2. Unrelated search query must NOT leak extra intervals for discarded rows
    const searchInput = shadow.querySelector(".av-search-input");
    searchInput.value = "unrelated-xyz-term";
    searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));
    const intervalsDuringUnrelatedSearch = activeIntervals.size;
    searchInput.value = "";
    searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));

    // 3. Closing panel clears interval cleanly
    handle.close();
    const intervalsAfterClose = activeIntervals.size;

    // 4. Re-open and test forceFollowingFeature enforcement while locked
    let followingClicked = 0;
    const tabFollowing = document.getElementById("tab-following");
    tabFollowing.addEventListener("click", () => {
      followingClicked += 1;
      tabFollowing.setAttribute("aria-selected", "true");
    });
    forceFollowingFeature.init(ctx);
    forceFollowingFeature.apply(ctx, document);
    const forYouHiddenWhileLocked =
      document.getElementById("tab-foryou").getAttribute("data-av-hide-for-you") === "true";

    // 5. Click real "Reset all preferences" (two-step confirm) in Backup & reset
    shadow.querySelector("button.av-launcher").click();
    openSection("Backup & reset");
    const resetRow = shadow.querySelector('[data-av-label="Reset all preferences"]');
    resetRow.querySelector("button").click();
    const confirmBtn = resetRow.querySelector(".av-confirm-button");
    confirmBtn.click();
    await new Promise((r) => setTimeout(r, 30));

    openSection("Page cleanup");
    const forceInputAfterReset = shadow
      .querySelector('[data-av-label="Open Following instead of For you"]')
      .querySelector('input[type="checkbox"]');
    const lockSelectAfterReset = shadow.querySelector('[data-av-label="For You commitment lock"] select');
    const afterResetCheck = {
      lockUntilCleared: settings.layout.forYouLockUntil === 0,
      forceDisabled: forceInputAfterReset.disabled,
      forceChecked: forceInputAfterReset.checked,
      hasSelectAgain: Boolean(lockSelectAfterReset),
      intervalsAfterReset: activeIntervals.size
    };

    // 5b. Lock auto-expires on countdown tick and re-enables toggle without reload
    settings.layout.forYouLockUntil = Date.now() + 350;
    settings.layout.forceFollowing = true;
    handle.refresh();
    await new Promise((r) => setTimeout(r, 1150));
    const forceInputAfterExpiry = shadow
      .querySelector('[data-av-label="Open Following instead of For you"]')
      .querySelector('input[type="checkbox"]');
    const expiryCheck = {
      forceDisabledAfterExpiry: forceInputAfterExpiry.disabled,
      hasSelectAfterExpiry: Boolean(shadow.querySelector('[data-av-label="For You commitment lock"] select')),
      intervalsAfterExpiry: activeIntervals.size
    };

    handle.destroy();
    const intervalsAfterDestroy = activeIntervals.size;
    window.setInterval = origSetInterval;
    window.clearInterval = origClearInterval;

    // 6. Long-post collapsing: clamps tall own post, excludes short post & both legacy and rewritten quote frames,
    // suppresses clipped link tabbing while keeping visible link tabbable, expands via keyboard & click
    settings.layout.collapseLongPosts = true;
    let articleClicks = 0;
    document.getElementById("long-post").addEventListener("click", () => {
      articleClicks += 1;
    });

    layoutDeclutterFeature.init(ctx);
    layoutDeclutterFeature.apply(ctx, document);

    const shortText = document.querySelector("#short-post [data-testid='tweetText']");
    const longText = document.querySelector("#long-post > [data-testid='tweetText']");
    const quoteCardText = document.querySelector("#long-post [data-testid='card.wrapper'] [data-testid='tweetText']");
    const rewrittenQuoteText = document.querySelector("#bare-quote-post [data-testid='tweetText']");
    const visibleLink = document.getElementById("visible-link");
    const clippedLink = document.getElementById("clipped-link");
    const toggleBtn = document.querySelector("#long-post [data-av-long-post-toggle]");

    const clampedHeight = longText.getBoundingClientRect().height;
    const clampedState = {
      shortClamped: shortText.hasAttribute("data-av-long-post"),
      quoteCardClamped: quoteCardText.hasAttribute("data-av-long-post"),
      rewrittenQuoteClamped: rewrittenQuoteText.hasAttribute("data-av-long-post"),
      bareQuoteHasToggle: Boolean(document.querySelector("#bare-quote-post [data-av-long-post-toggle]")),
      longAttr: longText.getAttribute("data-av-long-post"),
      hasToggle: Boolean(toggleBtn),
      ariaExpanded: toggleBtn?.getAttribute("aria-expanded"),
      ariaControlsMatches: toggleBtn?.getAttribute("aria-controls") === longText.getAttribute("id"),
      visibleLinkTabIndex: visibleLink.getAttribute("tabindex"),
      clippedLinkTabIndex: clippedLink.getAttribute("tabindex"),
      clampedHeight
    };

    // Expand via button click
    toggleBtn.click();
    const expandedHeight = longText.getBoundingClientRect().height;
    const expandedState = {
      longAttr: longText.getAttribute("data-av-long-post"),
      ariaExpanded: toggleBtn.getAttribute("aria-expanded"),
      label: toggleBtn.textContent,
      clippedLinkRestored: clippedLink.getAttribute("tabindex") === null,
      expandedHeight,
      articleClicks
    };

    // Re-collapse via toggle button
    toggleBtn.click();
    const recollapsedAttr = longText.getAttribute("data-av-long-post");

    // 7. Focal status post exemption on /bob/status/1900000000000000021
    ctx.route = {
      surface: "status",
      href: "https://x.com/bob/status/1900000000000000021",
      path: "/bob/status/1900000000000000021"
    };
    layoutDeclutterFeature.apply(ctx, document);
    const focalExempt = {
      longHasAttr: longText.hasAttribute("data-av-long-post"),
      longHasToggle: Boolean(document.querySelector("#long-post [data-av-long-post-toggle]")),
      clippedLinkRestoredOnFocal: clippedLink.getAttribute("tabindex") === null
    };

    // Restore home route and test virtualized article recycling into media-only post
    ctx.route = { surface: "home", href: "https://x.com/home", path: "/home" };
    layoutDeclutterFeature.apply(ctx, document);
    const hadToggleBeforeRecycle = Boolean(document.querySelector("#long-post [data-av-long-post-toggle]"));
    longText.remove();
    layoutDeclutterFeature.apply(ctx, document);
    const toggleAfterRecycle = Boolean(document.querySelector("#long-post [data-av-long-post-toggle]"));

    // 8. Re-add long text and toggle collapseLongPosts OFF via apply() (without destroy)
    document.getElementById("long-post").prepend(longText);
    layoutDeclutterFeature.apply(ctx, document);
    settings.layout.collapseLongPosts = false;
    layoutDeclutterFeature.apply(ctx, document);
    const afterToggleOff = {
      remainingButtons: document.querySelectorAll("[data-av-long-post-toggle]").length,
      remainingAttrs: document.querySelectorAll("[data-av-long-post]").length,
      clippedLinkRestored: clippedLink.getAttribute("tabindex") === null,
      rootHasClass: document.documentElement.classList.contains("av-collapse-long-posts")
    };

    // 9. Re-enable then destroy() cleans up everything including stylesheet
    settings.layout.collapseLongPosts = true;
    layoutDeclutterFeature.apply(ctx, document);
    layoutDeclutterFeature.destroy(ctx);
    forceFollowingFeature.destroy(ctx);
    const afterDestroy = {
      remainingButtons: document.querySelectorAll("[data-av-long-post-toggle]").length,
      remainingAttrs: document.querySelectorAll("[data-av-long-post]").length,
      remainingSyntheticIds: document.querySelectorAll("[data-av-long-post-id]").length,
      longIdRemoved: longText.hasAttribute("id"),
      rootHasClass: document.documentElement.classList.contains("av-collapse-long-posts"),
      styleRemoved: !document.getElementById("av-layout-declutter")
    };

    return {
      activatedCheck,
      intervalsDuringUnrelatedSearch,
      intervalsAfterClose,
      followingClicked,
      forYouHiddenWhileLocked,
      afterResetCheck,
      expiryCheck,
      intervalsAfterDestroy,
      clampedState,
      expandedState,
      recollapsedAttr,
      focalExempt,
      hadToggleBeforeRecycle,
      toggleAfterRecycle,
      afterToggleOff,
      afterDestroy
    };
  });

  // Also test real Playwright keyboard Enter activation on .av-long-post-toggle
  await page.evaluate(() => {
    const { DEFAULT_SETTINGS, cloneSettings, layoutDeclutterFeature } = window.AviaryF447;
    const settings = cloneSettings(DEFAULT_SETTINGS);
    settings.layout.collapseLongPosts = true;
    const ctx = {
      settings,
      route: { surface: "home", href: "https://x.com/home", path: "/home" },
      diagnostics: { info() {}, warn() {}, error() {} }
    };
    layoutDeclutterFeature.init(ctx);
    layoutDeclutterFeature.apply(ctx, document);
  });
  await page.focus("#long-post [data-av-long-post-toggle]");
  await page.keyboard.press("Enter");
  const expandedByEnter = await page.getAttribute("#long-post [data-av-long-post-toggle]", "aria-expanded");
  await page.keyboard.press("Space");
  const collapsedBySpace = await page.getAttribute("#long-post [data-av-long-post-toggle]", "aria-expanded");

  assert.equal(result.activatedCheck.saveCount, 1);
  assert.equal(result.activatedCheck.lockUntilSet, true);
  assert.equal(result.activatedCheck.forceSettingTrue, true);
  assert.equal(result.activatedCheck.hideSettingTrue, true);
  assert.equal(result.activatedCheck.forceChecked, true);
  assert.equal(result.activatedCheck.forceDisabled, true);
  assert.equal(result.activatedCheck.hideChecked, true);
  assert.equal(result.activatedCheck.hideDisabled, true);
  assert.equal(result.activatedCheck.countdownHasTime, true);
  assert.equal(result.activatedCheck.intervalsWhileOpen, 1);
  assert.equal(result.intervalsDuringUnrelatedSearch, 0);
  assert.equal(result.intervalsAfterClose, 0);
  assert.equal(result.followingClicked, 1);
  assert.equal(result.forYouHiddenWhileLocked, true);
  assert.deepEqual(result.afterResetCheck, {
    lockUntilCleared: true,
    forceDisabled: false,
    forceChecked: false,
    hasSelectAgain: true,
    intervalsAfterReset: 0
  });
  assert.deepEqual(result.expiryCheck, {
    forceDisabledAfterExpiry: false,
    hasSelectAfterExpiry: true,
    intervalsAfterExpiry: 0
  });
  assert.equal(result.intervalsAfterDestroy, 0);
  assert.equal(result.clampedState.shortClamped, false);
  assert.equal(result.clampedState.quoteCardClamped, false);
  assert.equal(result.clampedState.rewrittenQuoteClamped, false);
  assert.equal(result.clampedState.bareQuoteHasToggle, false);
  assert.equal(result.clampedState.longAttr, "collapsed");
  assert.equal(result.clampedState.hasToggle, true);
  assert.equal(result.clampedState.ariaExpanded, "false");
  assert.equal(result.clampedState.ariaControlsMatches, true);
  assert.equal(result.clampedState.visibleLinkTabIndex, null);
  assert.equal(result.clampedState.clippedLinkTabIndex, "-1");
  assert.ok(result.clampedState.clampedHeight <= 245, `expected clamped height <= 245, got ${result.clampedState.clampedHeight}`);
  assert.equal(result.expandedState.longAttr, "expanded");
  assert.equal(result.expandedState.ariaExpanded, "true");
  assert.equal(result.expandedState.label, "Collapse post");
  assert.equal(result.expandedState.clippedLinkRestored, true);
  assert.ok(
    result.expandedState.expandedHeight > result.clampedState.clampedHeight + 100,
    `expected expanded height > clamped + 100 (${result.expandedState.expandedHeight} vs ${result.clampedState.clampedHeight})`
  );
  assert.equal(result.expandedState.articleClicks, 0);
  assert.equal(result.recollapsedAttr, "collapsed");
  assert.deepEqual(result.focalExempt, {
    longHasAttr: false,
    longHasToggle: false,
    clippedLinkRestoredOnFocal: true
  });
  assert.equal(result.hadToggleBeforeRecycle, true);
  assert.equal(result.toggleAfterRecycle, false);
  assert.deepEqual(result.afterToggleOff, {
    remainingButtons: 0,
    remainingAttrs: 0,
    clippedLinkRestored: true,
    rootHasClass: false
  });
  assert.deepEqual(result.afterDestroy, {
    remainingButtons: 0,
    remainingAttrs: 0,
    remainingSyntheticIds: 0,
    longIdRemoved: false,
    rootHasClass: false,
    styleRemoved: true
  });
  assert.equal(expandedByEnter, "true");
  assert.equal(collapsedBySpace, "false");
});
