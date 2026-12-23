import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { importSourceModule } from "./helpers/source-import.mjs";

const root = process.cwd();

async function bundleEntry(source) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "aviary-f444-"));
  const outfile = path.join(dir, "bundle.js");
  await build({
    stdin: {
      contents: source,
      resolveDir: root,
      loader: "ts"
    },
    bundle: true,
    format: "iife",
    globalName: "AviaryF444",
    outfile,
    platform: "browser",
    target: "es2022"
  });
  return { dir, outfile };
}

test("F444: buildQuickMuteRule validates, strips control chars, escapes quotes/connectives, and atomic store merges across tabs", async () => {
  const {
    buildQuickMuteRule,
    extractQuickMuteSuggestions,
    applyQuickMuteAddAtomic,
    applyQuickMuteUndoAtomic
  } = await importSourceModule("src/features/filtering/quick-mute.ts");
  const { compileRules, evaluateRules } = await importSourceModule("src/features/filtering/rules.ts");
  const { DEFAULT_SETTINGS, cloneSettings, SETTINGS_KEY } = await importSourceModule("src/platform/settings.ts");

  assert.deepEqual(buildQuickMuteRule("   \n\t "), { ok: false, reason: "empty" });
  assert.deepEqual(buildQuickMuteRule("\u0007\u001b\u007f"), { ok: false, reason: "empty" });
  assert.deepEqual(buildQuickMuteRule("a".repeat(121)), { ok: false, reason: "too-long" });

  const strippedCtrl = buildQuickMuteRule("hello\u000bworld");
  assert.equal(strippedCtrl.ok, true);
  assert.equal(strippedCtrl.phrase, "helloworld");
  assert.equal(strippedCtrl.rule, 'hide: text contains "helloworld"');

  // Phrase containing `and`, `or`, quotes, and backslashes round-trips safely
  const complex = buildQuickMuteRule('free "airdrop" and \\giveaway');
  assert.equal(complex.ok, true);
  assert.equal(complex.rule, 'hide: text contains "free \\"airdrop\\" and \\\\giveaway"');

  const compiled = compileRules([complex.rule]);
  assert.equal(compiled.errors.length, 0);
  assert.equal(compiled.rules.length, 1);
  assert.equal(
    evaluateRules(
      {
        text: 'Claim your free "airdrop" and \\giveaway now!',
        handle: "promo",
        media: [],
        verified: false,
        hasLink: false
      },
      compiled.rules
    ),
    "hide"
  );

  const suggestions = extractQuickMuteSuggestions(
    "Check @alice about #CryptoAlert and giveaway https://example.com/foo 12345 cryptoAlert"
  );
  assert.deepEqual(suggestions, ["Check", "#CryptoAlert", "giveaway"]);

  // Cross-tab atomic persistence: Tab A and Tab B mute different words without clobbering each other,
  // and Tab A Undo removes only alpha while keeping beta and filter.enabled = true.
  const backing = new Map();
  const storage = {
    async get(key, fallback) {
      return backing.has(key) ? structuredClone(backing.get(key)) : fallback;
    },
    async set(key, value) {
      backing.set(key, structuredClone(value));
    }
  };
  const tabA = { settings: cloneSettings(DEFAULT_SETTINGS), storage, saveSettings: async () => {} };
  const tabB = { settings: cloneSettings(DEFAULT_SETTINGS), storage, saveSettings: async () => {} };

  const addA = await applyQuickMuteAddAtomic(tabA, 'hide: text contains "alpha"');
  assert.deepEqual(addA, { ok: true, enabledFilter: true });
  const addB = await applyQuickMuteAddAtomic(tabB, 'hide: text contains "beta"');
  assert.deepEqual(addB, { ok: true, enabledFilter: false });
  assert.deepEqual(backing.get(SETTINGS_KEY).filter.rules, [
    'hide: text contains "alpha"',
    'hide: text contains "beta"'
  ]);

  await applyQuickMuteUndoAtomic(tabA, 'hide: text contains "alpha"', true);
  assert.deepEqual(backing.get(SETTINGS_KEY).filter.rules, ['hide: text contains "beta"']);
  assert.equal(backing.get(SETTINGS_KEY).filter.enabled, true);
});

test("F444: opt-in quick mute popover appends validated rule, supports Undo via toast, passes axe-core a11y, and tears down cleanly", async (t) => {
  const { dir, outfile } = await bundleEntry(`
    export { DEFAULT_SETTINGS, cloneSettings } from "./src/platform/settings.ts";
    export { THEME_CSS } from "./src/features/appearance/theme.ts";
    export { quickMuteFeature } from "./src/features/filtering/quick-mute-feature.ts";
    export { filterEngineFeature } from "./src/features/filtering/filter-engine.ts";
  `);
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  t.after(() => context.close());
  const page = await context.newPage();

  await page.setContent(`
    <!doctype html>
    <html lang="en">
      <body style="background:#16181c;color:#eff3f4;">
        <main>
          <div data-testid="cellInnerDiv" id="cell-1">
            <article data-testid="tweet" id="post-1">
              <div data-testid="User-Name"><a href="/alice">@alice</a></div>
              <a href="/alice/status/1900000000000000020"><time datetime="2025-03-13T01:44:34.949Z">Mar 13</time></a>
              <div data-testid="tweetText">Exclusive #CryptoSpam airdrop and giveaway today!</div>
              <div role="group">
                <button type="button" data-testid="reply">Reply</button>
                <button type="button" data-testid="like">Like</button>
              </div>
            </article>
          </div>
          <div data-testid="cellInnerDiv" id="cell-2">
            <article data-testid="tweet" id="post-2">
              <div data-testid="User-Name"><a href="/bob">@bob</a></div>
              <a href="/bob/status/1900000000000000021"><time datetime="2025-03-13T01:45:34.949Z">Mar 13</time></a>
              <div data-testid="tweetText">Quiet gardening update with tomatoes.</div>
              <div role="group">
                <button type="button" data-testid="reply">Reply</button>
                <button type="button" data-testid="like">Like</button>
              </div>
            </article>
          </div>
        </main>
      </body>
    </html>
  `);

  await page.addScriptTag({ path: outfile });

  // 1. Default off: zero mute triggers injected
  const defaultOffTriggers = await page.evaluate(() => {
    const { DEFAULT_SETTINGS, cloneSettings, quickMuteFeature } = window.AviaryF444;
    const settings = cloneSettings(DEFAULT_SETTINGS);
    const ctx = {
      settings,
      route: { surface: "home", href: "https://x.com/home", path: "/home" },
      diagnostics: { info() {}, warn() {}, error() {} },
      saveSettings: async () => {},
      requestApply: () => {}
    };
    quickMuteFeature.init(ctx);
    return document.querySelectorAll("[data-av-mute-trigger]").length;
  });
  assert.equal(defaultOffTriggers, 0);

  // 2. Enable opt-in setting and open popover to check axe-core a11y + suggestions
  await page.evaluate(() => {
    const { DEFAULT_SETTINGS, cloneSettings, quickMuteFeature, filterEngineFeature } = window.AviaryF444;
    const settings = cloneSettings(DEFAULT_SETTINGS);
    settings.filter.quickMuteAction = true;
    let saves = 0;
    const ctx = {
      settings,
      route: { surface: "home", href: "https://x.com/home", path: "/home" },
      diagnostics: { info() {}, warn() {}, error() {} },
      saveSettings: async () => {
        saves += 1;
      },
      requestApply: () => {
        filterEngineFeature.apply(ctx, document);
        quickMuteFeature.apply(ctx, document);
      }
    };
    window.__f444 = { ctx, getSaves: () => saves };
    filterEngineFeature.init(ctx);
    quickMuteFeature.init(ctx);
    document.querySelector("#post-1 [data-av-mute-trigger]").click();
  });

  // Run axe-core on the open popover dialog in dark mode
  const axeDark = await new AxeBuilder({ page }).include("[data-av-mute-popover]").analyze();
  assert.deepEqual(axeDark.violations, [], `dark axe-core violations: ${JSON.stringify(axeDark.violations)}`);

  // Also test axe-core in light mode (appearance.theme === "off" + data-av-page-tone="light" + THEME_CSS)
  await page.evaluate(() => {
    const style = document.createElement("style");
    style.id = "av-theme-test";
    style.textContent = window.AviaryF444.THEME_CSS;
    document.head.append(style);
    document.documentElement.setAttribute("data-av-page-tone", "light");
    document.body.style.background = "#ffffff";
    document.body.style.color = "#0f1419";
  });
  // The colors fade into the new theme. Read halfway, a legible button measures as a failing one.
  await page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await Promise.all(document.getAnimations().map((animation) => animation.finished));
  });
  const axeLight = await new AxeBuilder({ page }).include("[data-av-mute-popover]").analyze();
  assert.deepEqual(axeLight.violations, [], `light axe-core violations: ${JSON.stringify(axeLight.violations)}`);

  // Verify aborted pointerdown followed by keyboard Enter still opens the popover
  await page.evaluate(() => {
    const trigger = document.querySelector("#post-1 [data-av-mute-trigger]");
    trigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    window.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true }));
    document.querySelector("[data-av-mute-popover]")?.hidePopover?.();
  });
  await page.waitForTimeout(20);
  await page.focus("#post-1 [data-av-mute-trigger]");
  await page.keyboard.press("Enter");
  const reopenedByEnter = await page.evaluate(() => Boolean(document.querySelector("[data-av-mute-popover]")));
  assert.equal(reopenedByEnter, true);

  // 3. Submit via suggestion chip, verify rule persisted + post-1 hidden + post-2 visible + Undo restores both
  const flow = await page.evaluate(async () => {
    const { ctx, getSaves } = window.__f444;
    const { quickMuteFeature, filterEngineFeature } = window.AviaryF444;

    const chips = Array.from(document.querySelectorAll("[data-av-mute-popover] .av-mute-chip")).map(
      (b) => b.textContent
    );
    const cryptoChip = Array.from(document.querySelectorAll("[data-av-mute-popover] .av-mute-chip")).find(
      (b) => b.textContent === "#CryptoSpam"
    );
    cryptoChip.click();
    await new Promise((r) => setTimeout(r, 30));

    const afterMute = {
      saves: getSaves(),
      rules: [...ctx.settings.filter.rules],
      filterEnabled: ctx.settings.filter.enabled,
      popoverClosed: !document.querySelector("[data-av-mute-popover]"),
      post1Hidden: document.getElementById("post-1").getAttribute("data-av-filter-result") === "hide",
      post2Result: document.getElementById("post-2").getAttribute("data-av-filter-result"),
      toastText: document.getElementById("av-feature-toast")?.shadowRoot?.querySelector(".av-ftoast-text")?.textContent ?? ""
    };

    // Click Undo in toast shadow root
    const undoBtn = document
      .getElementById("av-feature-toast")
      .shadowRoot.querySelector(".av-ftoast-action");
    undoBtn.click();
    await new Promise((r) => setTimeout(r, 30));

    const afterUndo = {
      saves: getSaves(),
      rules: [...ctx.settings.filter.rules],
      filterEnabled: ctx.settings.filter.enabled,
      post1Hidden: document.getElementById("post-1").getAttribute("data-av-filter-result") === "hide",
      toastText: document.getElementById("av-feature-toast")?.shadowRoot?.querySelector(".av-ftoast-text")?.textContent ?? ""
    };

    // Test custom phrase via form submit and duplicate rejection
    document.querySelector("#post-1 [data-av-mute-trigger]").click();
    const input = document.querySelector("[data-av-mute-popover] .av-mute-input");
    input.value = "airdrop and giveaway";
    document.querySelector("[data-av-mute-popover] form").dispatchEvent(new Event("submit", { cancelable: true }));
    await new Promise((r) => setTimeout(r, 30));
    const afterCustom = [...ctx.settings.filter.rules];

    // Re-open and attempt duplicate
    document.querySelector("#post-2 [data-av-mute-trigger]").click();
    const dupInput = document.querySelector("[data-av-mute-popover] .av-mute-input");
    dupInput.value = "airdrop and giveaway";
    document.querySelector("[data-av-mute-popover] form").dispatchEvent(new Event("submit", { cancelable: true }));
    await new Promise((r) => setTimeout(r, 20));
    const dupError = document.querySelector("[data-av-mute-popover] .av-mute-error")?.textContent ?? "";

    // Test save failure rollback (rules stay intact and submit button re-enables)
    const origSave = ctx.saveSettings;
    ctx.saveSettings = async () => {
      throw new Error("disk full");
    };
    dupInput.value = "rollback phrase";
    dupInput.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector("[data-av-mute-popover] form").dispatchEvent(new Event("submit", { cancelable: true }));
    await new Promise((r) => setTimeout(r, 20));
    const rollbackCheck = {
      rulesUnchanged: [...ctx.settings.filter.rules],
      errorText: document.querySelector("[data-av-mute-popover] .av-mute-error")?.textContent ?? "",
      submitDisabled: document.querySelector("[data-av-mute-popover] .av-mute-submit")?.disabled
    };
    ctx.saveSettings = origSave;

    // Non-filtered surface (notifications) removes triggers cleanly
    ctx.route = { surface: "notifications", href: "https://x.com/notifications", path: "/notifications" };
    quickMuteFeature.apply(ctx, document);
    const triggersOnUnfilteredSurface = document.querySelectorAll("[data-av-mute-trigger]").length;
    ctx.route = { surface: "home", href: "https://x.com/home", path: "/home" };
    quickMuteFeature.apply(ctx, document);

    // Destroy cleans up triggers, popover, toast host, and stylesheet
    quickMuteFeature.destroy(ctx);
    filterEngineFeature.destroy(ctx);
    const afterDestroy = {
      triggers: document.querySelectorAll("[data-av-mute-trigger]").length,
      popovers: document.querySelectorAll("[data-av-mute-popover]").length,
      toastHost: Boolean(document.getElementById("av-feature-toast")),
      style: Boolean(document.getElementById("av-quick-mute-style"))
    };

    return { chips, afterMute, afterUndo, afterCustom, dupError, rollbackCheck, triggersOnUnfilteredSurface, afterDestroy };
  });

  assert.ok(flow.chips.includes("#CryptoSpam"));
  assert.equal(flow.afterMute.saves, 1);
  assert.deepEqual(flow.afterMute.rules, ['hide: text contains "#CryptoSpam"']);
  assert.equal(flow.afterMute.filterEnabled, true);
  assert.equal(flow.afterMute.popoverClosed, true);
  assert.equal(flow.afterMute.post1Hidden, true);
  assert.notEqual(flow.afterMute.post2Result, "hide");
  assert.match(flow.afterMute.toastText, /#CryptoSpam/);

  assert.equal(flow.afterUndo.saves, 2);
  assert.deepEqual(flow.afterUndo.rules, []);
  assert.equal(flow.afterUndo.filterEnabled, false);
  assert.equal(flow.afterUndo.post1Hidden, false);
  assert.match(flow.afterUndo.toastText, /undone/i);

  assert.deepEqual(flow.afterCustom, ['hide: text contains "airdrop and giveaway"']);
  assert.match(flow.dupError, /already/i);
  assert.deepEqual(flow.rollbackCheck.rulesUnchanged, ['hide: text contains "airdrop and giveaway"']);
  assert.match(flow.rollbackCheck.errorText, /didn't save/i);
  assert.equal(flow.rollbackCheck.submitDisabled, false);
  assert.equal(flow.triggersOnUnfilteredSurface, 0);
  assert.deepEqual(flow.afterDestroy, {
    triggers: 0,
    popovers: 0,
    toastHost: false,
    style: false
  });
});
