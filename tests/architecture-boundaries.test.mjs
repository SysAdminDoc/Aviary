import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { errorDetails } from "../src/platform/errors.ts";
import { normalizeHandle } from "../src/platform/handles.ts";
import { mergeVideoVariants } from "../src/platform/media-variants.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function walkTs(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walkTs(full)));
    } else if (entry.name.endsWith(".ts")) {
      files.push(full);
    }
  }
  return files;
}

function extractImportSpecifiers(source) {
  const specifiers = [];
  const staticPattern = /\b(?:import|export)\s+(?:type\s+)?[\s\S]*?\bfrom\s*["']([^"']+)["']/g;
  const sideEffectPattern = /\bimport\s*["']([^"']+)["']/g;
  const dynamicPattern = /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;
  for (const pattern of [staticPattern, sideEffectPattern, dynamicPattern]) {
    for (const match of source.matchAll(pattern)) {
      if (match[1]) specifiers.push(match[1]);
    }
  }
  return specifiers;
}

test("src/platform/* never imports from src/features/*", async () => {
  const platformDir = path.join(root, "src", "platform");
  const featuresDir = path.join(root, "src", "features");
  const platformFiles = await walkTs(platformDir);
  assert.ok(platformFiles.length > 0, "expected platform modules to inspect");

  const violations = [];
  for (const file of platformFiles) {
    const source = await readFile(file, "utf8");
    for (const specifier of extractImportSpecifiers(source)) {
      if (!specifier.startsWith(".")) continue;
      const resolved = path.resolve(path.dirname(file), specifier);
      const relToFeatures = path.relative(featuresDir, resolved);
      if (!relToFeatures.startsWith("..") && !path.isAbsolute(relToFeatures)) {
        violations.push(`${path.relative(root, file).replace(/\\/g, "/")} -> ${specifier}`);
      }
    }
  }

  assert.deepEqual(
    violations,
    [],
    `platform layer must not depend upward on features:\n${violations.join("\n")}`
  );
});

test("shared platform utilities consolidate errorDetails and normalizeHandle", async () => {
  assert.deepEqual(errorDetails(new TypeError("boom")), { name: "TypeError", message: "boom" });
  assert.deepEqual(errorDetails("plain"), { message: "plain" });

  assert.equal(normalizeHandle(" @Alice_1 "), "alice_1");
  assert.equal(normalizeHandle("@Alice_1", { lowercase: false }), "Alice_1");
  assert.equal(normalizeHandle("@@alice"), null);
  assert.equal(normalizeHandle("@ alice"), null);
  assert.equal(normalizeHandle("@alice", { stripLeadingAt: false }), null);
  assert.equal(normalizeHandle("@@123456789012345", { lowercase: false, truncate: true }), null);
  assert.equal(normalizeHandle("@invalid-handle"), null);
  assert.equal(normalizeHandle("toolonghandle_123456"), null);
  assert.equal(normalizeHandle("toolonghandle_123456", { maxLength: 30 }), "toolonghandle_123456");

  const merged = mergeVideoVariants(
    [{ url: "https://video.twimg.com/a.mp4", type: "video/mp4", width: 640, height: 360, bitrate: null }],
    [{ url: "https://video.twimg.com/a.mp4", type: "video/mp4", width: 1280, height: 720, bitrate: 2176000 }]
  );
  assert.equal(merged.length, 1);
  assert.equal(merged[0].width, 1280);
  assert.equal(merged[0].bitrate, 2176000);

  const srcFiles = await walkTs(path.join(root, "src"));
  const duplicateErrorDetails = [];
  for (const file of srcFiles) {
    const rel = path.relative(root, file).replace(/\\/g, "/");
    if (rel === "src/platform/errors.ts") continue;
    const source = await readFile(file, "utf8");
    if (/^(?:export\s+)?function\s+errorDetails\b/m.test(source)) {
      duplicateErrorDetails.push(rel);
    }
  }
  assert.deepEqual(duplicateErrorDetails, [], "errorDetails should only be defined in src/platform/errors.ts");
});

test("Control Center styles and data sections are split into dedicated modules", async () => {
  const stylesSource = await readFile(path.join(root, "src/ui/control-center/styles.ts"), "utf8");
  assert.match(stylesSource, /export const CONTROL_CENTER_CSS = `/);
  const navLauncherSource = await readFile(path.join(root, "src/ui/control-center/nav-launcher.ts"), "utf8");
  assert.match(navLauncherSource, /export const NAV_LAUNCHER_CSS = `/);

  const dataBarrel = await readFile(path.join(root, "src/ui/control-center/sections/data.ts"), "utf8");
  for (const name of ["snapshots", "library", "export", "media"]) {
    assert.match(dataBarrel, new RegExp(`from "\\./${name}\\.ts"`));
    const sectionSource = await readFile(
      path.join(root, `src/ui/control-center/sections/${name}.ts`),
      "utf8"
    );
    assert.ok(sectionSource.length > 500, `expected non-trivial module for sections/${name}.ts`);
  }
});
