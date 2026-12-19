import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";
import {
  SETTINGS_VISUAL_THRESHOLD,
  comparePngBuffers
} from "../../tools/settings-visual-harness.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");
const baselineDir = path.join(root, "tests", "visual", "baselines", "post-card");
const updateBaselines = process.env.AVIARY_UPDATE_VISUALS === "1";

const SAMPLE_POST = {
  tweetId: "1900000000000000020",
  displayName: "Alice Example",
  handle: "alice",
  text: "Local-first post card carrying explicit author, timestamp, permalink, media ownership, and ALT text with zero remote requests.",
  timestamp: "2025-03-13 01:44 UTC",
  permalink: "https://x.com/alice/status/1900000000000000020",
  media: [
    {
      kind: "photo",
      ownership: "own",
      ownerHandle: "alice",
      altText: "Sunset ridge above coastal fog with clear horizon line."
    },
    {
      kind: "photo",
      ownership: "quote",
      ownerHandle: "bob",
      altText: "Quarterly throughput comparison chart."
    }
  ]
};

test("Post-to-image card visual baselines match in dark and light themes", async () => {
  const temp = await mkdtemp(path.join(tmpdir(), "aviary-postcard-vis-"));
  let bundleCode;
  try {
    const entry = path.join(temp, "entry.ts");
    await writeFile(
      entry,
      `export { renderPostCardPng } from ${JSON.stringify(abs("src/features/media/post-card.ts"))};`,
      "utf8"
    );
    const built = await build({
      entryPoints: [entry],
      bundle: true,
      write: false,
      format: "iife",
      globalName: "PostCardVis",
      platform: "browser",
      target: "es2022"
    });
    bundleCode = built.outputFiles[0].text;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 800 } });
    await page.setContent("<!doctype html><html><body></body></html>");
    await page.addScriptTag({ content: bundleCode });

    await mkdir(baselineDir, { recursive: true });
    for (const theme of ["dark", "light"]) {
      const pngArray = await page.evaluate(
        async ({ sample, mode }) => {
          const blob = await window.PostCardVis.renderPostCardPng({ ...sample, theme: mode });
          return [...new Uint8Array(await blob.arrayBuffer())];
        },
        { sample: SAMPLE_POST, mode: theme }
      );
      const actual = Buffer.from(pngArray);
      const baselinePath = path.join(baselineDir, `${theme}.png`);
      if (updateBaselines) {
        await writeFile(baselinePath, actual);
        continue;
      }
      const expected = await readFile(baselinePath);
      const diff = await comparePngBuffers(page, expected, actual);
      assert.equal(diff.dimensionsMatch, true, `post-card ${theme} dimensions drifted`);
      assert.ok(
        diff.diffPixelRatio <= SETTINGS_VISUAL_THRESHOLD.maxDiffPixelRatio,
        `post-card ${theme} visual diff ${(diff.diffPixelRatio * 100).toFixed(3)}% exceeded ${(SETTINGS_VISUAL_THRESHOLD.maxDiffPixelRatio * 100).toFixed(2)}%`
      );
    }
  } finally {
    await browser.close();
  }
});
