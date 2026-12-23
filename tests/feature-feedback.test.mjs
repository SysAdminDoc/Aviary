import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

import { readI18nManifest } from "./helpers/i18n-manifest.mjs";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

let browser;
let page;
let temp;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-feedback-"));
  const entry = path.join(temp, "entry.ts");
  await writeFile(
    entry,
    [
      `export { showFeatureToast, removeFeatureToast } from ${JSON.stringify(
        path.resolve(root, "src/features/core/feature-toast.ts").replace(/\\/g, "/")
      )};`,
      `export { aiCommandMenuFeature } from ${JSON.stringify(
        path.resolve(root, "src/features/ai/command-menu.ts").replace(/\\/g, "/")
      )};`,
      `export { setLocalOnlyPolicy, resetLocalOnlyPolicy } from ${JSON.stringify(
        path.resolve(root, "src/features/integrations/network-policy.ts").replace(/\\/g, "/")
      )};`
    ].join("\n"),
    "utf8"
  );
  const bundle = path.join(temp, "bundle.js");
  await build({
    entryPoints: [entry],
    outfile: bundle,
    bundle: true,
    format: "iife",
    globalName: "AviaryFeedback",
    platform: "browser",
    target: "es2022",
    logLevel: "silent"
  });

  try {
    browser = await chromium.launch({ headless: true });
  } catch (error) {
    throw new Error(`chromium is required for this test.\n${error}`);
  }
  page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
  await page.addScriptTag({ path: bundle });
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

const ctxStub = { settings: { accessibility: { reduceMotion: "never" } } };

test("the toast announces itself politely and carries its message", async () => {
  const result = await page.evaluate((ctx) => {
    AviaryFeedback.showFeatureToast("Prompt copied to the clipboard.", { ctx });
    const host = document.getElementById("av-feature-toast");
    const card = host.shadowRoot.querySelector(".av-ftoast");
    return {
      role: card.getAttribute("role"),
      live: card.getAttribute("aria-live"),
      popover: card.getAttribute("popover"),
      popoverOpen: card.matches(":popover-open"),
      open: card.classList.contains("is-open"),
      text: card.textContent,
      tone: card.dataset.tone
    };
  }, ctxStub);

  assert.equal(result.role, "status");
  assert.equal(result.live, "polite");
  assert.equal(result.popover, "manual");
  assert.equal(result.popoverOpen, true);
  assert.equal(result.open, true);
  assert.equal(result.text, "Prompt copied to the clipboard.");
  assert.equal(result.tone, "info");
});

test("an error toast is distinguished by more than colour", async () => {
  const result = await page.evaluate((ctx) => {
    AviaryFeedback.showFeatureToast("Translate failed: Provider HTTP 401.", { tone: "error", ctx });
    const card = document.getElementById("av-feature-toast").shadowRoot.querySelector(".av-ftoast");
    return { tone: card.dataset.tone, text: card.textContent };
  }, ctxStub);

  assert.equal(result.tone, "error");
  // The wording itself has to carry the failure -- colour alone is not a state indicator.
  assert.match(result.text, /failed/i);
});

test("a long message gets the whole width and a short one keeps its button beside it", async () => {
  await page.setViewportSize({ width: 390, height: 700 });
  try {
    const measure = (text, tone) =>
      page.evaluate(async ({ text, tone }) => {
        const reduced = { settings: { accessibility: { reduceMotion: "always" } } };
        const action = { label: "Sichtbare Beiträge exportieren", onClick() {} };
        AviaryFeedback.showFeatureToast(text, { ctx: reduced, tone, action });
        await document.fonts.ready;
        const card = document.getElementById("av-feature-toast").shadowRoot.querySelector(".av-ftoast");
        await Promise.all(card.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => {})));
        const box = (node) => {
          const { left, right, top, bottom, width } = node.getBoundingClientRect();
          return { left, right, top, bottom, width };
        };
        const words = document.createRange();
        words.selectNodeContents(card.querySelector(".av-ftoast-text"));
        const mark = getComputedStyle(card.querySelector(".av-ftoast-text"), "::before");
        return {
          card: box(card),
          words: box(words),
          action: box(card.querySelector(".av-ftoast-action")),
          mark: { shown: mark.content !== "none", width: Number.parseFloat(mark.width) }
        };
      }, { text, tone });

    const long = "Bei den meisten Beiträgen, die X gerade gesendet hat, kann Aviary keinen Text lesen. Vielleicht hat X seine Daten geändert.";
    const plain = await measure(long, "info");
    assert.ok(plain.action.top >= plain.words.bottom, "the button sits under a long message");
    assert.ok(plain.words.width > plain.card.width * 0.8, `the text uses the width: ${plain.words.width} of ${plain.card.width}`);
    assert.ok(plain.action.right <= plain.card.right && plain.action.left >= plain.card.left, "the button stays inside");
    assert.equal(plain.mark.shown, false);

    const failed = await measure(long, "error");
    assert.equal(failed.mark.shown, true);
    // The mark stands beside the first line, so the words have to start after it.
    assert.ok(failed.words.left >= failed.card.left + 14 + failed.mark.width, "the words clear the error mark");
    assert.ok(failed.action.top >= failed.words.bottom);

    const short = await measure("Ausgeblendet", "info");
    assert.ok(short.action.left >= short.words.right, "a short message keeps its button beside it");
    assert.ok(short.action.top < short.words.bottom && short.action.bottom > short.words.top, "on the same line");
  } finally {
    await page.evaluate(() => AviaryFeedback.removeFeatureToast());
    await page.setViewportSize({ width: 1000, height: 700 });
  }
});

test("removeFeatureToast takes the host with it", async () => {
  const remaining = await page.evaluate((ctx) => {
    AviaryFeedback.showFeatureToast("still here", { ctx });
    AviaryFeedback.removeFeatureToast();
    return document.getElementById("av-feature-toast");
  }, ctxStub);

  assert.equal(remaining, null);
});

test("the AI menu flips above the trigger instead of running past the fold", async () => {
  const result = await page.evaluate(() => {
    const ctx = {
      settings: {
        ai: { commandMenu: true },
        integrations: { ai: { enabled: false, apiKey: "" } },
        i18n: { locale: "en" }
      },
      diagnostics: { info() {}, warn() {}, error() {} },
      auditLog: { record() {} }
    };
    const article = document.createElement("article");
    article.setAttribute("data-testid", "tweet");
    const group = document.createElement("div");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "actions");
    article.append(group);
    // Placed near the bottom edge, where a downward menu would be cut off.
    article.style.position = "absolute";
    article.style.top = `${window.innerHeight - 40}px`;
    document.body.append(article);

    AviaryFeedback.aiCommandMenuFeature.apply(ctx, document, [article]);
    const trigger = article.querySelector("[data-av-ai-trigger]");
    trigger.click();

    const menu = document.querySelector(".av-ai-menu");
    const rect = menu.getBoundingClientRect();
    const triggerRect = trigger.getBoundingClientRect();
    return {
      bottom: rect.bottom,
      viewport: window.innerHeight,
      above: rect.bottom <= triggerRect.top + 1
    };
  });

  assert.ok(result.above, "the menu should sit above a trigger near the bottom edge");
  assert.ok(
    result.bottom <= result.viewport,
    `the menu must stay on screen (bottom ${result.bottom} vs viewport ${result.viewport})`
  );
});

test("destroy removes an open AI menu and its native popover state", async () => {
  const result = await page.evaluate(() => {
    const ctx = {
      settings: {
        ai: { commandMenu: true },
        integrations: { ai: { enabled: false, apiKey: "" } },
        i18n: { locale: "en" }
      },
      diagnostics: { info() {}, warn() {}, error() {} },
      auditLog: { record() {} }
    };
    const article = document.createElement("article");
    article.setAttribute("data-testid", "tweet");
    const group = document.createElement("div");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "actions");
    article.append(group);
    document.body.append(article);

    AviaryFeedback.aiCommandMenuFeature.apply(ctx, document, [article]);
    article.querySelector("[data-av-ai-trigger]").click();
    const openedBefore = document.querySelectorAll(".av-ai-menu").length;

    AviaryFeedback.aiCommandMenuFeature.destroy(ctx);
    const openedAfter = document.querySelectorAll(".av-ai-menu").length;
    article.remove();
    return { openedBefore, openedAfter };
  });

  assert.equal(result.openedBefore, 1, "the menu should have opened");
  assert.equal(result.openedAfter, 0, "an orphaned menu survives teardown as an unstyled list");
});

test("a local-only AI refusal closes cleanly and restores the command item", async () => {
  const result = await page.evaluate(async () => {
    const ctx = {
      settings: {
        ai: { commandMenu: true },
        integrations: {
          ai: { enabled: true, apiKey: "key", model: "model", provider: "openai", endpoint: "" }
        },
        i18n: { locale: "en" },
        accessibility: { reduceMotion: "never" }
      },
      diagnostics: { info() {}, warn() {}, error() {} },
      auditLog: { record() {} }
    };
    AviaryFeedback.setLocalOnlyPolicy(() => true);
    const article = document.createElement("article");
    article.setAttribute("data-testid", "tweet");
    const text = document.createElement("div");
    text.setAttribute("data-testid", "tweetText");
    text.textContent = "A local-only test post";
    const group = document.createElement("div");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "actions");
    article.append(text, group);
    document.body.append(article);
    AviaryFeedback.aiCommandMenuFeature.apply(ctx, document, [article]);
    article.querySelector("[data-av-ai-trigger]").click();
    const item = document.querySelector(".av-ai-option");
    item.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const toast = document.querySelector("#av-feature-toast")?.shadowRoot?.querySelector(".av-ftoast-text")?.textContent ?? "";
    const state = { menuCount: document.querySelectorAll(".av-ai-menu").length, disabled: item.disabled, text: item.textContent, toast };
    AviaryFeedback.aiCommandMenuFeature.destroy(ctx);
    article.remove();
    AviaryFeedback.resetLocalOnlyPolicy();
    return state;
  });

  assert.equal(result.menuCount, 0);
  assert.equal(result.disabled, false);
  assert.doesNotMatch(result.text, /running/i, "the command reads as ready again, not still running");
  assert.match(result.toast, /local-only mode/i);
});

test("the AI menu asks a local server without a key, and only copies for a hosted one", async () => {
  const notes = await page.evaluate(() => {
    const noteFor = (ai) => {
      const ctx = {
        settings: {
          ai: { commandMenu: true },
          integrations: { ai: { enabled: true, apiKey: "", model: "model", provider: "openai-compatible", ...ai } },
          i18n: { locale: "en" }
        },
        diagnostics: { info() {}, warn() {}, error() {} },
        auditLog: { record() {} }
      };
      const article = document.createElement("article");
      article.setAttribute("data-testid", "tweet");
      article.innerHTML = '<div data-testid="tweetText">Post</div><div role="group" aria-label="actions"></div>';
      document.body.append(article);
      AviaryFeedback.aiCommandMenuFeature.apply(ctx, document, [article]);
      article.querySelector("[data-av-ai-trigger]").click();
      const note = document.querySelector(".av-ai-menu-note").textContent;
      AviaryFeedback.aiCommandMenuFeature.destroy(ctx);
      article.remove();
      return note;
    };
    return {
      local: noteFor({ endpoint: "http://localhost:11434/v1/chat/completions" }),
      hosted: noteFor({ endpoint: "https://ai.example.test/v1/chat/completions" })
    };
  });
  assert.equal(notes.local, "Sends the post to localhost:11434 after you confirm.");
  assert.equal(notes.hosted, "Copies a prompt to paste into your AI assistant.");
});

test("a cut-off answer says so, and a missing model links to its setting", async () => {
  const seen = await page.evaluate(async () => {
    AviaryFeedback.setLocalOnlyPolicy(() => false);
    const originalFetch = window.fetch;
    const originalWrite = navigator.clipboard?.writeText;
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => {} } });
    const ask = async (status, body) => {
      window.fetch = async () => new Response(JSON.stringify(body), { status });
      const opened = [];
      const ctx = {
        settings: {
          ai: { commandMenu: true },
          integrations: { ai: { enabled: true, apiKey: "k", model: "gpt-old", provider: "openai", endpoint: "https://ai.example.test/v1" } },
          accessibility: { reduceMotion: "never" },
          i18n: { locale: "en" }
        },
        diagnostics: { info() {}, warn() {}, error() {} },
        auditLog: { record() {} },
        loadControlCenter: async (options) => void opened.push(options)
      };
      const article = document.createElement("article");
      article.setAttribute("data-testid", "tweet");
      article.innerHTML = '<div data-testid="tweetText">Post</div><div role="group" aria-label="actions"></div>';
      document.body.append(article);
      AviaryFeedback.aiCommandMenuFeature.apply(ctx, document, [article]);
      article.querySelector("[data-av-ai-trigger]").click();
      document.querySelector(".av-ai-option").click();
      const toast = () => document.getElementById("av-feature-toast")?.shadowRoot;
      const text = () => toast()?.querySelector(".av-ftoast-text")?.textContent ?? "";
      for (let tries = 0; (!text() || /^Running/.test(text())) && tries < 100; tries += 1) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      const message = text();
      const button = toast()?.querySelector("button");
      const label = button?.textContent ?? "";
      if (label) button.click();
      AviaryFeedback.aiCommandMenuFeature.destroy(ctx);
      article.remove();
      return { message, label, opened };
    };
    try {
      return {
        half: await ask(200, { choices: [{ message: { content: "half" }, finish_reason: "length" }] }),
        empty: await ask(200, { choices: [{ message: { content: null }, finish_reason: "length" }] }),
        gone: await ask(404, { error: { message: "The model `gpt-old` does not exist" } })
      };
    } finally {
      window.fetch = originalFetch;
      if (originalWrite) delete navigator.clipboard;
      AviaryFeedback.resetLocalOnlyPolicy();
    }
  });
  assert.match(seen.half.message, /: result copied, but it was cut off before the end\.$/);
  assert.match(seen.empty.message, /used up its answer limit on thinking/);
  assert.match(seen.gone.message, /Your provider doesn't offer gpt-old, or your key can't use it\. Pick another model\./);
  assert.equal(seen.gone.label, "Choose a model");
  assert.deepEqual(seen.gone.opened, [{ section: "integrations", row: "AI model" }]);
});

test("an external AI request shows its disclosure before the first fetch", async () => {
  const result = await page.evaluate(async () => {
    const ctx = {
      settings: {
        ai: { commandMenu: true },
        integrations: {
          ai: {
            enabled: true,
            apiKey: "key",
            model: "model",
            provider: "openai",
            endpoint: "https://provider.example.test/v1/chat/completions",
            maxRequestBytes: 32000,
            dailyRequestBytes: 1000000
          }
        },
        i18n: { locale: "en" },
        accessibility: { reduceMotion: "never" }
      },
      diagnostics: { info() {}, warn() {}, error() {} },
      auditLog: { record() {} },
      integrationUsage: {
        snapshot() {
          return {
            day: "2026-08-12",
            historyDays: 31,
            ai: { requests: 0, bytes: 0 },
            embedding: { requests: 0, records: 0, bytes: 0 }
          };
        },
        async reserveAi(requestBytes) {
          return {
            allowed: true,
            kind: "ai",
            requestBytes,
            usedBytes: requestBytes,
            dailyLimitBytes: 1000000
          };
        }
      }
    };
    AviaryFeedback.setLocalOnlyPolicy(() => false);
    let fetchCalls = 0;
    const originalFetch = window.fetch;
    window.fetch = async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ choices: [{ message: { content: "done" } }] }), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    };
    const article = document.createElement("article");
    article.setAttribute("data-testid", "tweet");
    const text = document.createElement("div");
    text.setAttribute("data-testid", "tweetText");
    text.textContent = "A disclosure test post";
    const group = document.createElement("div");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "actions");
    article.append(text, group);
    document.body.append(article);
    AviaryFeedback.aiCommandMenuFeature.apply(ctx, document, [article]);
    article.querySelector("[data-av-ai-trigger]").click();
    document.querySelector(".av-ai-option").click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const review = document.querySelector(".av-ai-review");
    const beforeSend = {
      fetchCalls,
      text: review.textContent,
      sendDisabled: review.querySelector(".av-ai-review-send").disabled
    };
    review.querySelector(".av-ai-review-send").click();
    await new Promise((resolve) => setTimeout(resolve, 25));
    const afterSend = fetchCalls;
    window.fetch = originalFetch;
    AviaryFeedback.aiCommandMenuFeature.destroy(ctx);
    article.remove();
    AviaryFeedback.resetLocalOnlyPolicy();
    return { beforeSend, afterSend };
  });

  assert.equal(result.beforeSend.fetchCalls, 0);
  assert.equal(result.beforeSend.sendDisabled, false);
  assert.match(result.beforeSend.text, /provider\.example\.test/);
  assert.match(result.beforeSend.text, /The post's text in a prompt, and your model's name/);
  assert.match(result.beforeSend.text, /[\d,]+ characters, about [\d,]+ tokens \(\d+ bytes\)/, "a size a person can read");
  assert.equal(result.afterSend, 1);
});

test("every outcome the AI menu and snippets can reach is copy the user will actually see", async () => {
  // These were `assert.match(source, /result copied to the clipboard\./)`. A literal in a file is
  // not a sentence anyone sees: it can sit in a branch nothing reaches, or in a string the
  // translator never receives, in which case it ships in English for every locale. The extractor
  // walks the rendered surfaces and records what reached `ft()`, so requiring each outcome to be
  // in its manifest is the claim that matters -- reachable, translatable copy.
  const manifest = await readI18nManifest(root);

  const OUTCOMES = [
    "result copied to the clipboard.",
    "The result couldn't be copied",
    "The prompt couldn't be copied",
    "The provider sent back an empty answer",
    "This would go over your AI limit",
    "Prompt copied to the clipboard",
    "Click into the composer first"
  ];

  const missing = OUTCOMES.filter((outcome) => !manifest.manifest.some((line) => line.includes(outcome)));
  assert.deepEqual(missing, [], "these outcomes end without copy the user can read in their language");
});
