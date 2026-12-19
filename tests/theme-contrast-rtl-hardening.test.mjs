import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { buildExportViewer } from "../src/features/export/viewer.ts";
import { THEME_CSS } from "../src/features/appearance/theme.ts";
import { THEME_PALETTE_VARS } from "../src/platform/theme-palettes.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function parseColor(value) {
  const srgb = String(value).match(/color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\s*\)/i);
  if (srgb) {
    return [
      Number(srgb[1]) * 255,
      Number(srgb[2]) * 255,
      Number(srgb[3]) * 255,
      srgb[4] === undefined ? 1 : Number(srgb[4])
    ];
  }
  const m = String(value).match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+))?/i);
  if (!m) return [0, 0, 0, 1];
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
}

function composite([fr, fg, fb, fa], [br, bg, bb]) {
  return [fr * fa + br * (1 - fa), fg * fa + bg * (1 - fa), fb * fa + bb * (1 - fa)];
}

function luminance([r, g, b]) {
  const ch = (v) => {
    const n = v / 255;
    return n <= 0.03928 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

function contrastRatio(fgStr, bgStr, baseBg = [0, 0, 0]) {
  const bg = composite(parseColor(bgStr), baseBg);
  const fg = composite(parseColor(fgStr), bg);
  const [hi, lo] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05);
}

test("Control Center light/dark contrast, theme forwarding, high-contrast, danger button, and document-start launcher (F395, F396, F423)", async () => {
  const ccSource = await readFile(path.join(root, "src/ui/control-center.ts"), "utf8");
  const ccStylesSource = await readFile(path.join(root, "src/ui/control-center/styles.ts"), "utf8");
  const launcherSource = await readFile(path.join(root, "src/extension/control-center-launcher.ts"), "utf8");
  assert.ok(ccSource.includes("host.dataset.avTheme = draftSettings.appearance.theme"));
  assert.ok(ccSource.includes("host.dataset.avHighContrast = draftSettings.accessibility.highContrast"));
  assert.ok(ccStylesSource.includes(':host([data-av-color-mode="light"]) .av-launcher'));
  assert.ok(launcherSource.includes("detectPageColorMode(ctx.settings)"));

  const startMarker = "export const CONTROL_CENTER_CSS = `";
  const start = ccStylesSource.indexOf(startMarker) + startMarker.length;
  const end = ccStylesSource.indexOf("`;", start);
  let css = ccStylesSource.slice(start, end);
  for (const [key, vars] of Object.entries(THEME_PALETTE_VARS)) {
    css = css.replace(`\${THEME_PALETTE_VARS.${key}}`, vars);
  }

  const lStartMarker = "style.textContent = `";
  const lStart = launcherSource.indexOf(lStartMarker) + lStartMarker.length;
  const lEnd = launcherSource.indexOf("`;", lStart);
  const extLauncherCss = launcherSource.slice(lStart, lEnd);

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const samples = await page.evaluate(
      ({ cssText, launcherCssText }) => {
        const out = { dark: {}, light: {}, extLauncher: {} };
        for (const mode of ["dark", "light"]) {
          const host = document.createElement("div");
          host.dataset.avColorMode = mode;
          const shadow = host.attachShadow({ mode: "open" });
          const style = document.createElement("style");
          style.textContent = cssText;
          const panel = document.createElement("div");
          panel.className = "av-panel";
          panel.style.setProperty("--av-page-accent", "var(--av-accent)");

          const launcher = document.createElement("button");
          launcher.className = "av-launcher";
          launcher.style.position = "static";
          launcher.textContent = "Aviary";

          const task = document.createElement("div");
          task.className = "av-start-task";
          const taskAction = document.createElement("span");
          taskAction.className = "av-start-task-action";
          taskAction.textContent = "Open";
          task.append(taskAction);

          const presetVal = document.createElement("span");
          presetVal.className = "av-preset-highlight-value";
          presetVal.textContent = "On";

          const primaryBtn = document.createElement("button");
          primaryBtn.className = "av-button av-button-primary";
          primaryBtn.textContent = "Save";

          const dangerBtn = document.createElement("button");
          dangerBtn.className = "av-button av-button-danger";
          dangerBtn.textContent = "Run";

          panel.append(task, presetVal, primaryBtn, dangerBtn);
          shadow.append(style, launcher, panel);
          document.body.append(host);

          out[mode] = {
            panelBg: getComputedStyle(panel).backgroundColor,
            taskBg: getComputedStyle(task).backgroundColor,
            launcher: { fg: getComputedStyle(launcher).color, bg: getComputedStyle(launcher).backgroundColor },
            taskAction: { fg: getComputedStyle(taskAction).color, bg: getComputedStyle(task).backgroundColor },
            presetValue: { fg: getComputedStyle(presetVal).color, bg: getComputedStyle(panel).backgroundColor },
            primaryBtn: { fg: getComputedStyle(primaryBtn).color, bg: getComputedStyle(primaryBtn).backgroundColor },
            dangerBtn: { fg: getComputedStyle(dangerBtn).color, bg: getComputedStyle(dangerBtn).backgroundColor },
            dangerHoverFill: getComputedStyle(host).getPropertyValue("--av-danger-fill-hover").trim()
          };
          host.remove();

          // Document-start extension launcher (F395)
          const extHost = document.createElement("div");
          extHost.dataset.avColorMode = mode;
          const extShadow = extHost.attachShadow({ mode: "open" });
          const extStyle = document.createElement("style");
          extStyle.textContent = launcherCssText;
          const extBtn = document.createElement("button");
          extBtn.textContent = "Aviary";
          const extErrBtn = document.createElement("button");
          extErrBtn.dataset.state = "error";
          extErrBtn.textContent = "Retry";
          extShadow.append(extStyle, extBtn, extErrBtn);
          document.body.append(extHost);
          out.extLauncher[mode] = {
            resting: { fg: getComputedStyle(extBtn).color, bg: getComputedStyle(extBtn).backgroundColor },
            error: { fg: getComputedStyle(extErrBtn).color, bg: getComputedStyle(extErrBtn).backgroundColor }
          };
          extHost.remove();
        }

        const themed = document.createElement("div");
        themed.dataset.avTheme = "plum";
        themed.dataset.avHighContrast = "true";
        const tShadow = themed.attachShadow({ mode: "open" });
        const tStyle = document.createElement("style");
        tStyle.textContent = cssText;
        const probe = document.createElement("div");
        tShadow.append(tStyle, probe);
        document.body.append(themed);
        out.plumAccent = getComputedStyle(probe).getPropertyValue("--av-accent").trim();
        out.hcBorder = getComputedStyle(probe).getPropertyValue("--av-border").trim();
        themed.remove();
        return out;
      },
      { cssText: css, launcherCssText: extLauncherCss }
    );

    for (const mode of ["dark", "light"]) {
      const pageBase = mode === "light" ? [255, 255, 255] : [0, 0, 0];
      const surfaceBase = composite(parseColor(samples[mode].panelBg), pageBase);
      const checks = [
        ["launcher", samples[mode].launcher.fg, samples[mode].launcher.bg, pageBase],
        ["taskAction", samples[mode].taskAction.fg, samples[mode].taskAction.bg, surfaceBase],
        ["presetValue", samples[mode].presetValue.fg, samples[mode].presetValue.bg, pageBase],
        ["primaryBtn", samples[mode].primaryBtn.fg, samples[mode].primaryBtn.bg, surfaceBase],
        ["dangerBtn", samples[mode].dangerBtn.fg, samples[mode].dangerBtn.bg, surfaceBase],
        ["dangerHover", "rgb(255, 255, 255)", samples[mode].dangerHoverFill, surfaceBase],
        ["extLauncher", samples.extLauncher[mode].resting.fg, samples.extLauncher[mode].resting.bg, pageBase],
        ["extLauncherError", samples.extLauncher[mode].error.fg, samples.extLauncher[mode].error.bg, pageBase]
      ];
      for (const [name, fg, bg, base] of checks) {
        const ratio = contrastRatio(fg, bg, base);
        assert.ok(ratio >= 4.5, `${mode} ${name} contrast ${ratio.toFixed(2)}:1 (${fg} on ${bg}) is below 4.5:1`);
      }
    }
    assert.equal(samples.plumAccent, "rgb(205, 142, 255)");
    assert.ok(samples.hcBorder.length > 0);
  } finally {
    await browser.close();
  }
});

test("AI review Send button, Export Viewer thread gaps, options.css RTL + light hover + forced-colors, and Focus Mode RTL (F396, F397, F423, F428, F434)", async () => {
  const aiSource = await readFile(path.join(root, "src/features/ai/command-menu.ts"), "utf8");
  const optionsCss = await readFile(path.join(root, "src/extension/options.css"), "utf8");

  const fcMatches = optionsCss.match(/@media\s*\(forced-colors:\s*active\)/g) ?? [];
  assert.equal(fcMatches.length, 1, `Expected 1 forced-colors block in options.css, found ${fcMatches.length}`);
  const fcBlock = optionsCss.slice(optionsCss.indexOf("@media (forced-colors: active)"));
  assert.ok(!fcBlock.includes("color-scheme: light"), "forced-colors block must not force color-scheme: light");

  const viewerHtml = new TextDecoder().decode(
    buildExportViewer([
      {
        tweetId: "root-1",
        handle: "alice",
        displayName: "Alice",
        authorId: "author-a",
        conversationId: "root-1",
        rootId: "root-1",
        text: "root post",
        createdAt: "2026-06-01T00:00:00.000Z",
        capturedAt: "2026-06-01T00:00:00.000Z",
        permalink: "https://x.com/alice/status/root-1",
        surface: "conversation",
        media: [],
        audience: "public"
      },
      {
        tweetId: "reply-2",
        handle: "bob",
        displayName: "Bob",
        authorId: "author-b",
        conversationId: "root-1",
        rootId: "root-1",
        parentId: "missing-parent-95",
        text: "Reply with missing parent",
        createdAt: "2026-06-01T00:02:00.000Z",
        capturedAt: "2026-06-01T00:02:00.000Z",
        permalink: "https://x.com/bob/status/reply-2",
        surface: "conversation",
        media: [],
        audience: "public"
      }
    ])
  );

  const aiCssStart = aiSource.indexOf("const AI_MENU_CSS = `") + "const AI_MENU_CSS = `".length;
  const aiCssEnd = aiSource.indexOf("`;", aiCssStart);
  const aiCss = aiSource.slice(aiCssStart, aiCssEnd);

  const browser = await chromium.launch();
  try {
    // 1. Export Viewer light + dark contrast on .thread-gap and .thread-gap code
    for (const scheme of ["dark", "light"]) {
      const ctx = await browser.newContext({ colorScheme: scheme });
      const page = await ctx.newPage();
      await page.setContent(viewerHtml);
      await page.check("#thread");
      await page.waitForSelector(".thread-gap code");
      const colors = await page.evaluate(() => {
        const gap = document.querySelector(".thread-gap");
        const code = document.querySelector(".thread-gap code");
        const count = document.querySelector(".thread-gap-count");
        const conv = document.querySelector(".thread-conversation");
        return {
          bodyBg: getComputedStyle(document.body).backgroundColor,
          gapBg: getComputedStyle(gap).backgroundColor,
          gapFg: getComputedStyle(gap).color,
          codeFg: getComputedStyle(code).color,
          countFg: count ? getComputedStyle(count).color : null,
          convFg: conv ? getComputedStyle(conv).color : null
        };
      });
      const bodyBase = parseColor(colors.bodyBg).slice(0, 3);
      assert.ok(contrastRatio(colors.gapFg, colors.gapBg, bodyBase) >= 4.5, `${scheme} .thread-gap contrast < 4.5`);
      assert.ok(contrastRatio(colors.codeFg, colors.gapBg, bodyBase) >= 4.5, `${scheme} .thread-gap code contrast < 4.5`);
      if (colors.countFg) {
        assert.ok(contrastRatio(colors.countFg, colors.bodyBg, bodyBase) >= 4.5, `${scheme} .thread-gap-count contrast < 4.5`);
      }
      if (colors.convFg) {
        assert.ok(contrastRatio(colors.convFg, colors.bodyBg, bodyBase) >= 4.5, `${scheme} .thread-conversation contrast < 4.5`);
      }
      await ctx.close();
    }

    // 2. AI review Send button under Noir, Light X, and fallback
    const page = await browser.newPage();
    const aiColors = await page.evaluate(
      ({ themeCss, menuCss }) => {
        const st = document.createElement("style");
        st.textContent = `${themeCss}\n${menuCss}`;
        document.head.append(st);
        const btn = document.createElement("button");
        btn.className = "av-ai-review-button av-ai-review-send";
        btn.textContent = "Send";
        document.body.append(btn);
        const read = () => ({ fg: getComputedStyle(btn).color, bg: getComputedStyle(btn).backgroundColor });
        const fallback = read();
        document.documentElement.className = "av-theme-noir";
        const noir = read();
        document.documentElement.className = "";
        document.documentElement.dataset.avPageTone = "light";
        const lightX = read();
        return { fallback, noir, lightX };
      },
      { themeCss: THEME_CSS, menuCss: aiCss }
    );
    for (const [label, pair] of Object.entries(aiColors)) {
      const ratio = contrastRatio(pair.fg, pair.bg, label === "lightX" ? [250, 252, 253] : [15, 20, 25]);
      assert.ok(ratio >= 4.5, `AI review Send (${label}) contrast ${ratio.toFixed(2)}:1 < 4.5:1`);
    }
    await page.close();

    // 3. Extension options.css RTL Quick Start geometry + light mode button hover contrast (F397, F423)
    const lightCtx = await browser.newContext({ colorScheme: "light", viewport: { width: 1120, height: 800 } });
    const optPage = await lightCtx.newPage();
    await optPage.setContent(`<!doctype html><html dir="rtl" lang="ar"><head><style>${optionsCss}</style></head><body>
      <button id="primary-btn" type="button">Grant</button>
      <aside class="quick-start"><h3>البدء</h3><ol>
        <li><strong>الخطوة الأولى</strong><span>افتح X ثم اضغط على Aviary</span></li>
        <li><strong>الخطوة الثانية</strong><span>اختر الإعدادات</span></li>
      </ol></aside>
    </body></html>`);
    await optPage.hover("#primary-btn");
    const optCheck = await optPage.evaluate(() => {
      const items = [...document.querySelectorAll(".quick-start li")];
      const rtlGeometry = items.map((li) => {
        const liRect = li.getBoundingClientRect();
        const strongRect = li.querySelector("strong").getBoundingClientRect();
        const badgeLeft = liRect.right - 34;
        return { badgeLeft, textRight: strongRect.right, clearGap: badgeLeft - strongRect.right };
      });
      const btn = document.getElementById("primary-btn");
      return {
        rtlGeometry,
        btnFg: getComputedStyle(btn).color,
        btnBg: getComputedStyle(btn).backgroundColor
      };
    });
    for (const row of optCheck.rtlGeometry) {
      assert.ok(
        row.clearGap >= 10,
        `RTL Quick Start badge overlaps step text (badgeLeft=${row.badgeLeft}, textRight=${row.textRight}, gap=${row.clearGap})`
      );
    }
    const hoverRatio = contrastRatio(optCheck.btnFg, optCheck.btnBg, [250, 252, 253]);
    assert.ok(hoverRatio >= 4.5, `Options light-mode button hover contrast ${hoverRatio.toFixed(2)}:1 < 4.5:1`);
    await lightCtx.close();

    // 4. Focus mode RTL centering (F434)
    const focusSource = await readFile(path.join(root, "src/features/layout/focus-mode.ts"), "utf8");
    const focusCssStart = focusSource.indexOf("const PANEL_CSS = `") + "const PANEL_CSS = `".length;
    const focusCssEnd = focusSource.indexOf("`;", focusCssStart);
    const focusCss = focusSource.slice(focusCssStart, focusCssEnd);
    const rtlPage = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    await rtlPage.setContent(`<!doctype html><html dir="rtl"><body></body></html>`);
    const centerDelta = await rtlPage.evaluate((cssText) => {
      const host = document.createElement("div");
      host.dir = "rtl";
      const shadow = host.attachShadow({ mode: "open" });
      const style = document.createElement("style");
      style.textContent = cssText;
      const card = document.createElement("div");
      card.className = "card";
      card.textContent = "Outside reading hours";
      shadow.append(style, card);
      document.body.append(host);
      const rect = card.getBoundingClientRect();
      return Math.abs((rect.left + rect.right) / 2 - window.innerWidth / 2);
    }, focusCss);
    assert.ok(centerDelta <= 2, `Focus mode card off-center in RTL by ${centerDelta}px`);
    await rtlPage.close();
  } finally {
    await browser.close();
  }
});

test("Reduced motion & theme selector contracts (F423, F428, F434)", async () => {
  const readingMarker = await readFile(path.join(root, "src/features/filtering/reading-marker-feature.ts"), "utf8");
  const featureToast = await readFile(path.join(root, "src/features/core/feature-toast.ts"), "utf8");
  const hiddenPosts = await readFile(path.join(root, "src/features/filtering/hidden-posts-feature.ts"), "utf8");
  const mediaButtons = await readFile(path.join(root, "src/features/media/media-buttons.ts"), "utf8");
  const copyPostLink = await readFile(path.join(root, "src/features/library/copy-post-link.ts"), "utf8");

  assert.ok(!readingMarker.includes('data-av-motion="reduce"'), "reading-marker must not reference nonexistent data-av-motion");
  assert.ok(readingMarker.includes("html.av-reduce-motion .av-reading-mark-button"));
  assert.ok(!featureToast.includes("@media (prefers-reduced-motion: reduce)"), "feature-toast must rely on host data-av-motion");
  assert.ok(!hiddenPosts.includes("@media (prefers-reduced-motion: reduce)"), "hidden-posts toast must rely on host data-av-motion");
  assert.ok(mediaButtons.includes("html:not(.av-motion-allow)"), "media-buttons must gate prefers-reduced-motion against reduceMotion=never");
  assert.ok(!copyPostLink.includes("@media (prefers-reduced-motion: no-preference)"), "copy-post-link must respect reduceMotion setting");

  assert.ok(THEME_CSS.includes('html[data-av-page-tone="light"]'));
  assert.ok(THEME_CSS.includes(":not([data-av-media-copy]):hover:not(:disabled)"));
  assert.ok(THEME_CSS.includes("border-inline-end: 1px solid"));
  assert.ok(THEME_CSS.includes('html[dir="rtl"].av-theme-noir'));
});
