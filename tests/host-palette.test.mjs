import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";
import { translateValue } from "../src/features/appearance/host-palette.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("X palette colours map to theme tokens by role, and transparent never counts as a match", () => {
  assert.equal(translateValue("dark", "color", "rgb(231, 233, 234)"), "var(--av-text)");
  assert.equal(translateValue("dark", "background-color", "rgb(231, 233, 234)"), null, "text colour is not a surface");
  assert.equal(translateValue("light", "background-color", "rgb(239, 243, 244)"), "var(--av-surface-raised)");
  assert.equal(translateValue("light", "border-top-color", "rgb(239, 243, 244)"), "var(--av-border)");
  assert.equal(
    translateValue("light", "background-color", "rgba(15, 20, 25, 0.1)"),
    "color-mix(in srgb, var(--av-text) 10%, transparent)"
  );
  assert.equal(translateValue("light", "background-color", "rgba(0, 0, 0, 0.6)"), null, "scrims stay black");
  assert.equal(translateValue("dark", "background-color", "rgba(0, 0, 0, 0)"), null);
  assert.equal(translateValue("dark", "color", "rgb(29, 155, 240)"), null, "X's accent keeps its meaning");
});

test("the class remap keeps X's own cascade and repaints inline palette colours", async () => {
  const bundle = await bundleToText("src/features/appearance/host-palette.ts");
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<!doctype html>
      <html data-av-theme="noir" style="--av-bg: rgb(5, 8, 12); --av-text: rgb(240, 241, 242)">
      <head><style id="react-native-stylesheet">
        .css-reset { background-color: rgba(0, 0, 0, 0); }
        .r-canvas { background-color: rgb(0, 0, 0); }
        .r-badge { background-color: rgb(29, 155, 240); }
      </style></head>
      <body style="background-color: rgb(0, 0, 0)">
        <div id="canvas" class="css-reset r-canvas"></div>
        <div id="badge" class="css-reset r-canvas r-badge"></div>
        <span id="ink" style="color: rgb(231, 233, 234)">text</span>
      </body></html>`);
    await page.addScriptTag({ content: bundle });
    const result = await page.evaluate(() => {
      globalThis.__hostPalette.syncHostPalette(true);
      const bg = (id) => getComputedStyle(document.getElementById(id)).backgroundColor;
      return {
        tone: document.documentElement.getAttribute("data-av-host-tone"),
        canvas: bg("canvas"),
        badge: bg("badge"),
        ink: getComputedStyle(document.getElementById("ink")).color
      };
    });
    assert.equal(result.tone, "dark");
    assert.equal(result.canvas, "rgb(5, 8, 12)", "X's black canvas takes the theme background");
    assert.equal(result.badge, "rgb(29, 155, 240)", "a later X class must still beat a remapped earlier one");
    assert.equal(result.ink, "rgb(240, 241, 242)", "inline palette text takes the theme text colour");
  } finally {
    await browser.close();
  }
});

async function bundleToText(relativePath) {
  const temp = await mkdtemp(path.join(tmpdir(), "aviary-host-palette-"));
  const outfile = path.join(temp, "bundle.js");
  try {
    await build({
      entryPoints: [path.join(root, relativePath)],
      outfile,
      bundle: true,
      format: "iife",
      globalName: "__hostPalette",
      platform: "browser",
      target: "es2022",
      logLevel: "silent"
    });
    return await readFile(outfile, "utf8");
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
