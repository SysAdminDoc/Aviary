import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

/**
 * The settings panel on a phone, and what a page does when you leave it or empty it.
 *
 * On a narrow window every row used to become a column, which turned each switch into a square, and
 * the section strip forgot where it was scrolled, so the open section's tab was off screen.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

let browser;
let bundle;
let temp;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-cc-narrow-"));
  const entry = path.join(temp, "entry.ts");
  await writeFile(
    entry,
    `export { mountControlCenter } from ${JSON.stringify(abs("src/ui/control-center.ts"))};
export { DEFAULT_SETTINGS, cloneSettings } from ${JSON.stringify(abs("src/platform/settings.ts"))};`,
    "utf8"
  );
  bundle = path.join(temp, "bundle.js");
  await build({
    entryPoints: [entry],
    outfile: bundle,
    bundle: true,
    format: "iife",
    globalName: "AviaryCC",
    platform: "browser",
    target: "es2022",
    logLevel: "silent"
  });
  browser = await chromium.launch({ headless: true });
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

async function openPanel(viewport) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
  await page.addScriptTag({ path: bundle });
  await page.evaluate(() => {
    const settings = AviaryCC.cloneSettings(AviaryCC.DEFAULT_SETTINGS);
    settings.i18n.locale = "en";
    window.__snapshots = 2;
    window.__hidden = 0;
    AviaryCC.mountControlCenter({
      settings,
      diagnostics: () => [],
      onChange: async () => {},
      onError: () => {},
      getSnapshotStatus: () => ({ total: window.__snapshots, latestCount: 0 }),
      clearSnapshots: async () => {
        window.__snapshots = 0;
      },
      getHiddenPostsStatus: () => ({ total: window.__hidden, recent: [] }),
      undoLastHide: async () => ({ restored: false }),
      clearHiddenPosts: async () => 0,
      exportFilterRules: () => "",
      previewFilterRuleImport: () => ({ rules: [], errors: [] }),
      applyFilterRuleImport: async () => {}
    });
    window.__shadow = document.getElementById("av-control-center").shadowRoot;
    window.__open = (id) => {
      const item = window.__shadow.querySelector(`.av-nav-item[data-av-section="${id}"]`);
      if (item.hidden) window.__shadow.querySelector(".av-nav-group-toggle").click();
      item.click();
    };
    window.__shadow.querySelector(".av-launcher").click();
  });
  return { context, page };
}

test("on a phone the panel fills the window, switches keep their shape and nothing scrolls sideways", async () => {
  const { context, page } = await openPanel({ width: 390, height: 844 });
  try {
    const seen = await page.evaluate(() => {
      const shadow = window.__shadow;
      const box = shadow.querySelector(".av-panel").getBoundingClientRect();
      const sections = [...shadow.querySelectorAll(".av-nav-item")].map((item) => item.dataset.avSection);
      const sideways = [];
      const shapes = new Set();
      const beside = [];
      const outOfSight = [];
      for (const id of sections) {
        window.__open(id);
        const content = shadow.querySelector(".av-content");
        if (content.scrollWidth > content.clientWidth + 1) sideways.push(`${id} ${content.scrollWidth}`);
        for (const toggle of content.querySelectorAll(".av-row > .av-toggle-control")) {
          const track = toggle.getBoundingClientRect();
          shapes.add(`${Math.round(track.width)}x${Math.round(track.height)}`);
          const copy = toggle.parentElement.querySelector(".av-row-copy").getBoundingClientRect();
          if (copy.right > track.left) beside.push(toggle.parentElement.dataset.avLabel);
        }
        const strip = shadow.querySelector(".av-nav").getBoundingClientRect();
        const tab = shadow.querySelector(".av-nav-item.is-active").getBoundingClientRect();
        if (tab.left < strip.left || tab.right > strip.right) outOfSight.push(id);
      }
      return {
        panel: [box.left, box.top, box.width, box.height],
        sections: sections.length,
        sideways,
        shapes: [...shapes],
        beside,
        outOfSight
      };
    });
    assert.deepEqual(seen.panel, [0, 0, 390, 844]);
    assert.ok(seen.sections >= 15);
    assert.deepEqual(seen.sideways, []);
    assert.deepEqual(seen.shapes, ["38x22"]);
    assert.deepEqual(seen.beside, [], "a switch sits beside its text, not under it");
    assert.deepEqual(seen.outOfSight, [], "the open section's tab stays in view");
  } finally {
    await context.close();
  }
});

test("another section starts at its top, and reopening the same one keeps its place", async () => {
  const { context, page } = await openPanel({ width: 1280, height: 640 });
  try {
    const seen = await page.evaluate(async () => {
      const shadow = window.__shadow;
      const content = () => shadow.querySelector(".av-content");
      window.__open("appearance");
      content().scrollTop = 400;
      const before = content().scrollTop;
      window.__open("layout");
      const next = content().scrollTop;
      content().scrollTop = 300;
      window.__open("layout");
      const same = content().scrollTop;
      const search = shadow.querySelector(".av-search-input");
      search.value = "hide";
      search.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      return { before, next, same, search: content().scrollTop };
    });
    assert.equal(seen.before, 400, "the fixture must scroll");
    assert.equal(seen.next, 0);
    assert.equal(seen.same, 300);
    assert.equal(seen.search, 0);
  } finally {
    await context.close();
  }
});

test("a button with nothing to act on is off, and clearing a list leaves focus on the page", async () => {
  const { context, page } = await openPanel({ width: 1280, height: 900 });
  try {
    const seen = await page.evaluate(async () => {
      const shadow = window.__shadow;
      const off = (label) => shadow.querySelector(`[data-av-action="${label}"]`).disabled;
      window.__open("hidden");
      const hiddenEmpty = [off("Undo last hide"), off("Clear hidden posts")];
      window.__hidden = 3;
      window.__open("hidden");
      const hiddenFull = [off("Undo last hide"), off("Clear hidden posts")];

      window.__open("snapshots");
      const before = off("Clear all snapshots");
      const row = shadow.querySelector('.av-row[data-av-label="Clear all snapshots"]');
      row.querySelector("[data-av-action]").click();
      row.querySelector(".av-confirm-button").click();
      await new Promise((resolve) => setTimeout(resolve, 80));
      return {
        hiddenEmpty,
        hiddenFull,
        before,
        after: off("Clear all snapshots"),
        focused: shadow.activeElement?.className ?? null
      };
    });
    assert.deepEqual(seen.hiddenEmpty, [true, true]);
    assert.deepEqual(seen.hiddenFull, [false, false]);
    assert.equal(seen.before, false);
    assert.equal(seen.after, true);
    assert.equal(seen.focused, "av-section-title");
  } finally {
    await context.close();
  }
});
