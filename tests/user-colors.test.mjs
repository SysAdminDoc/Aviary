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
  temp = await mkdtemp(path.join(tmpdir(), "aviary-user-colors-"));
  const entry = path.join(temp, "entry.ts");
  await writeFile(
    entry,
    `export * from ${JSON.stringify(abs("src/features/library/user-notes.ts"))};`,
    "utf8"
  );
  const bundle = path.join(temp, "bundle.js");
  await build({
    entryPoints: [entry],
    outfile: bundle,
    bundle: true,
    format: "iife",
    globalName: "AviaryNotes",
    platform: "browser",
    target: "es2022",
    logLevel: "silent"
  });

  browser = await chromium.launch({ headless: true });
  page = await browser.newPage();
  await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
  await page.addScriptTag({ path: bundle });
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

// Absolute profile hrefs, exactly as the saved captures store them.
const TIMELINE = `
  <article data-testid="tweet" id="a">
    <div data-testid="User-Name"><a href="https://x.com/tagged">Tagged</a></div>
  </article>
  <article data-testid="tweet" id="b">
    <div data-testid="User-Name"><a href="https://x.com/noted">Noted</a></div>
  </article>
  <article data-testid="tweet" id="c">
    <div data-testid="User-Name"><a href="https://x.com/plain">Plain</a></div>
  </article>
`;

async function run(seed) {
  return page.evaluate(
    async ({ markup, seed }) => {
      document.body.innerHTML = markup;
      document.getElementById("av-user-notes")?.remove();
      const values = new Map([["aviary.userNotes.v1", seed]]);
      const storage = {
        async get(key, fallback) {
          return values.has(key) ? values.get(key) : fallback;
        },
        async set(key, value) {
          values.set(key, JSON.parse(JSON.stringify(value)));
        }
      };
      const ctx = {
        storage,
        settings: { i18n: { locale: "en" } },
        route: { href: "https://x.com/home", path: "/home", surface: "home" },
        diagnostics: { info() {}, warn() {}, error() {} }
      };
      const feature = AviaryNotes.userNotesFeature;
      await feature.init(ctx);

      const badgeOf = (id) => {
        const badge = document.querySelector(`#${id} [data-av-note-badge]`);
        if (!badge) return null;
        return {
          text: badge.textContent,
          color: badge.getAttribute("data-av-note-color"),
          label: badge.getAttribute("aria-label"),
          background: getComputedStyle(badge).backgroundColor
        };
      };

      const applied = { a: badgeOf("a"), b: badgeOf("b"), c: badgeOf("c") };
      // Read the store before destroy: teardown clears the module cache by design.
      const colors = AviaryNotes.getUserColors();
      feature.destroy(ctx);
      const afterDestroy = document.querySelectorAll("[data-av-note-badge]").length;
      return { applied, afterDestroy, colors };
    },
    { markup: TIMELINE, seed }
  );
}

test("a colour tag alone earns a badge, and names the colour to assistive tech", async () => {
  const { applied } = await run({
    notes: {},
    colors: { tagged: "violet" },
    updatedAt: null
  });

  assert.ok(applied.a, "a tagged handle must get a badge even with no note");
  assert.equal(applied.a.color, "violet");
  assert.match(applied.a.label, /violet/, "colour must not be the only carrier of meaning");
  assert.ok(applied.a.text.length > 0, "the badge keeps visible text, not just a colour");
  assert.equal(applied.c, null, "an untagged handle gets nothing");
});

test("a note keeps its own badge, and a colour tints it", async () => {
  const { applied } = await run({
    notes: { noted: "met at a conference" },
    colors: { noted: "sky" },
    updatedAt: null
  });

  assert.ok(applied.b);
  assert.equal(applied.b.color, "sky");
  assert.match(applied.b.label, /met at a conference/, "the note stays in the accessible label");
  assert.notEqual(applied.b.background, "rgba(0, 0, 0, 0)", "the palette rule must apply");
});

test("only palette colours survive a load; anything else is dropped", async () => {
  const { applied, colors } = await run({
    notes: {},
    colors: { tagged: "chartreuse", noted: "green" },
    updatedAt: null
  });

  assert.equal(colors.tagged, undefined, "an unknown colour must not be stored");
  assert.equal(colors.noted, "green");
  assert.equal(applied.a, null, "a handle whose colour was rejected gets no badge");
  assert.equal(applied.b.color, "green");
});

test("a payload written before colours existed still loads", async () => {
  // The shipped shape was { notes, updatedAt } with no colors key at all.
  const { applied, colors } = await run({ notes: { noted: "older note" }, updatedAt: null });
  assert.deepEqual(colors, {});
  assert.ok(applied.b, "the note must still render");
  assert.equal(applied.b.color, null);
});

test("destroy removes every badge", async () => {
  const { afterDestroy } = await run({ notes: {}, colors: { tagged: "rose" }, updatedAt: null });
  assert.equal(afterDestroy, 0);
});

test("clearing every account note keeps the account colors", async () => {
  const kept = await page.evaluate(async () => {
    const values = new Map([["aviary.userNotes.v1", {
      notes: { noted: "met at a conference", other: "a note" },
      colors: { tagged: "rose" },
      updatedAt: null
    }]]);
    const storage = {
      async get(key, fallback) { return values.has(key) ? values.get(key) : fallback; },
      async set(key, value) { values.set(key, JSON.parse(JSON.stringify(value))); },
      async remove(key) { values.delete(key); }
    };
    const ctx = {
      storage,
      settings: { i18n: { locale: "en" } },
      route: { href: "https://x.com/home", path: "/home", surface: "home" },
      diagnostics: { info() {}, warn() {}, error() {} }
    };
    const feature = AviaryNotes.userNotesFeature;
    await feature.init(ctx);
    await AviaryNotes.clearUserNotes();
    const result = { notes: AviaryNotes.getUserNotes(), colors: AviaryNotes.getUserColors(), stored: values.get("aviary.userNotes.v1") };
    feature.destroy(ctx);
    return result;
  });
  assert.deepEqual(kept.notes, {});
  assert.deepEqual(kept.colors, { tagged: "rose" });
  assert.deepEqual(kept.stored.notes, {});
  assert.deepEqual(kept.stored.colors, { tagged: "rose" });
});

test("F537: account note cards work without native Popover API (Chrome 111-113 fallback)", async () => {
  const fallbackPage = await browser.newPage();
  try {
    await fallbackPage.setContent("<!doctype html><meta charset=utf-8><body></body>");
    const entry = path.join(temp, "bundle.js");
    await fallbackPage.addScriptTag({ path: entry });

    const outcome = await fallbackPage.evaluate(async () => {
      // Simulate Chrome 111-113: no showPopover/hidePopover, and :popover-open throws SyntaxError.
      const origShow = HTMLElement.prototype.showPopover;
      const origHide = HTMLElement.prototype.hidePopover;
      const origMatches = Element.prototype.matches;
      Object.defineProperty(HTMLElement.prototype, "showPopover", { value: undefined, configurable: true, writable: true });
      Object.defineProperty(HTMLElement.prototype, "hidePopover", { value: undefined, configurable: true, writable: true });
      Element.prototype.matches = function patchedMatches(selector) {
        if (typeof selector === "string" && selector.includes(":popover-open")) {
          throw new DOMException("':popover-open' is not a valid selector.", "SyntaxError");
        }
        return origMatches.call(this, selector);
      };

      try {
        document.body.innerHTML = `
          <div id="outside" style="padding: 12px;">Outside</div>
          <article data-testid="tweet" id="b">
            <div data-testid="User-Name"><a href="https://x.com/noted">Noted</a></div>
          </article>
        `;
        const values = new Map([["aviary.userNotes.v1", {
          notes: { noted: "chrome 111 fallback note" },
          colors: { noted: "sky" },
          updatedAt: null
        }]]);
        const storage = {
          async get(key, fallback) { return values.has(key) ? values.get(key) : fallback; },
          async set(key, value) { values.set(key, JSON.parse(JSON.stringify(value))); }
        };
        const ctx = {
          storage,
          settings: { i18n: { locale: "en" } },
          route: { href: "https://x.com/home", path: "/home", surface: "home" },
          diagnostics: { info() {}, warn() {}, error() {} }
        };
        const feature = AviaryNotes.userNotesFeature;
        await feature.init(ctx);

        const badge = document.querySelector("#b [data-av-note-badge]");
        const card = document.querySelector(".av-note-card");
        const initial = {
          badgeTag: badge?.tagName,
          expanded: badge?.getAttribute("aria-expanded"),
          cardHidden: card?.hidden
        };

        // 1. Open on click
        badge.click();
        const opened = {
          expanded: badge.getAttribute("aria-expanded"),
          cardHidden: card.hidden,
          hasFallbackClass: card.classList.contains("av-popover-unavailable"),
          text: card.textContent,
          topSet: card.style.top.length > 0,
          leftSet: card.style.left.length > 0
        };

        // 2. Dismiss on outside click
        document.getElementById("outside").click();
        const afterOutside = {
          expanded: badge.getAttribute("aria-expanded"),
          cardHidden: card.hidden,
          hasFallbackClass: card.classList.contains("av-popover-unavailable")
        };

        // 3. Re-open and dismiss on re-click
        badge.click();
        const reopened = !card.hidden && badge.getAttribute("aria-expanded") === "true";
        badge.click();
        const afterReclick = {
          expanded: badge.getAttribute("aria-expanded"),
          cardHidden: card.hidden
        };

        // 4. Re-open and dismiss on Escape, returning focus to trigger
        badge.click();
        document.getElementById("outside").focus?.();
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        const afterEscape = {
          expanded: badge.getAttribute("aria-expanded"),
          cardHidden: card.hidden,
          focusReturned: document.activeElement === badge
        };

        // 5. Open again and verify destroy() cleans up card and badges cleanly
        badge.click();
        feature.destroy(ctx);
        const afterDestroy = {
          cards: document.querySelectorAll(".av-note-card").length,
          badges: document.querySelectorAll("[data-av-note-badge]").length
        };

        return { initial, opened, afterOutside, reopened, afterReclick, afterEscape, afterDestroy };
      } finally {
        Object.defineProperty(HTMLElement.prototype, "showPopover", { value: origShow, configurable: true, writable: true });
        Object.defineProperty(HTMLElement.prototype, "hidePopover", { value: origHide, configurable: true, writable: true });
        Element.prototype.matches = origMatches;
      }
    });

    assert.equal(outcome.initial.badgeTag, "BUTTON");
    assert.equal(outcome.initial.expanded, "false");
    assert.equal(outcome.initial.cardHidden, true);
    assert.equal(outcome.opened.expanded, "true");
    assert.equal(outcome.opened.cardHidden, false);
    assert.equal(outcome.opened.hasFallbackClass, true);
    assert.match(outcome.opened.text, /chrome 111 fallback note/);
    assert.equal(outcome.opened.topSet, true);
    assert.equal(outcome.opened.leftSet, true);
    assert.equal(outcome.afterOutside.expanded, "false");
    assert.equal(outcome.afterOutside.cardHidden, true);
    assert.equal(outcome.afterOutside.hasFallbackClass, false);
    assert.equal(outcome.reopened, true);
    assert.equal(outcome.afterReclick.expanded, "false");
    assert.equal(outcome.afterReclick.cardHidden, true);
    assert.equal(outcome.afterEscape.expanded, "false");
    assert.equal(outcome.afterEscape.cardHidden, true);
    assert.equal(outcome.afterEscape.focusReturned, true);
    assert.equal(outcome.afterDestroy.cards, 0);
    assert.equal(outcome.afterDestroy.badges, 0);
  } finally {
    await fallbackPage.close();
  }
});
