import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { listBuildInputs, sourceFingerprint } from "../tools/build-fingerprint.mjs";
import { parseReleaseArgs, prepareReleaseArtifacts } from "../tools/release-local.mjs";
import { generateKeyPairSync } from "node:crypto";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("build-fingerprint includes README.md and tools/source-archive.mjs and sorts by UTF-16 code points (F429)", async () => {
  const inputs = (await listBuildInputs(root)).map((file) => path.relative(root, file).replace(/\\/g, "/"));
  assert.ok(inputs.includes("README.md"), "README.md must be part of build inputs");
  assert.ok(inputs.includes("tools/source-archive.mjs"), "tools/source-archive.mjs must be part of build inputs");

  const expectedOrder = [...inputs].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  assert.deepEqual(inputs, expectedOrder, "inputs must be sorted strictly by UTF-16 code points");

  const fp1 = await sourceFingerprint(root);
  const fp2 = await sourceFingerprint(root);
  assert.equal(fp1, fp2);
  assert.match(fp1, /^sha256:[0-9a-f]{64}$/);
});

test("parseReleaseArgs rejects missing or flag-shaped values for value flags (F430)", () => {
  for (const bad of [
    ["--historical"],
    ["--historical", "--publish"],
    ["--historical="],
    ["--version"],
    ["--version", "--plan"],
    ["--version="],
    ["--state-dir"],
    ["--state-dir", "--publish"],
    ["--state-dir="],
    ["--key"],
    ["--key", "--publish"],
    ["--key="]
  ]) {
    assert.throws(() => parseReleaseArgs(bad), /Missing value/, `Expected error for ${JSON.stringify(bad)}`);
  }

  const ok = parseReleaseArgs(["--publish", "--historical", "1.50.0", "--state-dir=/tmp/s", "--key=/tmp/k"]);
  assert.equal(ok.publish, true);
  assert.equal(ok.historical, "1.50.0");
});

test("prepareReleaseArtifacts isolates historical releases so dist/release is preserved (F430)", async () => {
  const temp = await mkdtemp(path.join(tmpdir(), "aviary-hist-release-"));
  try {
    const buildRoot = path.join(temp, "worktree");
    const releaseRoot = path.join(temp, "repo");
    await mkdir(path.join(buildRoot, "dist"), { recursive: true });
    await mkdir(path.join(buildRoot, "src"), { recursive: true });
    await mkdir(path.join(buildRoot, "tools"), { recursive: true });
    await mkdir(path.join(releaseRoot, "dist", "release"), { recursive: true });

    // Seed an existing current release artifact in dist/release
    const sentinel = path.join(releaseRoot, "dist", "release", "current-sentinel.txt");
    await writeFile(sentinel, "keep-me", "utf8");

    // Minimal files required by sourceFingerprint + RELEASE_ASSETS
    for (const rel of [
      "LICENSE",
      "README.md",
      "package.json",
      "package-lock.json",
      "tools/build.mjs",
      "tools/build-fingerprint.mjs",
      "tools/packed-catalog.mjs",
      "tools/release-readme.mjs",
      "tools/source-archive.mjs",
      "tools/userscript-meta.mjs",
      "src/main.ts"
    ]) {
      await writeFile(path.join(buildRoot, rel), "fixture\n", "utf8");
    }
    const version = "1.40.0";
    for (const asset of [
      "aviary.user.js",
      "aviary.meta.js",
      "README.md",
      `extension-chrome-v${version}.zip`,
      `extension-firefox-v${version}.zip`,
      `aviary-source-v${version}.zip`
    ]) {
      await writeFile(path.join(buildRoot, "dist", asset), Buffer.from("PK\x05\x06" + "\0".repeat(18), "binary"));
    }

    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const keyPath = path.join(temp, "test.pem");
    await writeFile(keyPath, privateKey.export({ type: "pkcs8", format: "pem" }), "utf8");

    const prepared = await prepareReleaseArtifacts({
      buildRoot,
      releaseRoot,
      version,
      commit: "0000000000000000000000000000000000000000",
      keyPath,
      ledger: { entries: [] },
      historical: true
    });

    assert.ok(prepared.releaseDir.includes("release-historical"), `Expected isolated historical dir, got ${prepared.releaseDir}`);
    assert.equal(await readFile(sentinel, "utf8"), "keep-me", "historical staging must not wipe dist/release");
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("preflight covers page.js/background.js/options.js and build.mjs compiles shared extension JS once (F429, F435)", async () => {
  const preflight = await readFile(path.join(root, "tools/preflight.mjs"), "utf8");
  const buildSrc = await readFile(path.join(root, "tools/build.mjs"), "utf8");
  const releaseLocal = await readFile(path.join(root, "tools/release-local.mjs"), "utf8");

  assert.ok(preflight.includes('"extension-chrome/page.js"'));
  assert.ok(preflight.includes('"extension-chrome/background.js"'));
  assert.ok(preflight.includes('"extension-chrome/options.js"'));
  assert.ok(preflight.includes("const pagePath = path.join(root, \"dist\", target, \"page.js\")"));

  assert.ok(buildSrc.includes("const SHARED_EXTENSION_BUNDLES = ["));
  assert.ok(releaseLocal.includes('state.phase = "release-created";\n    if (statePath) await writeState(statePath, state);'));
  assert.ok(releaseLocal.includes("const resumedFrom = state.phase;"));
});

test("F539: build ships MIT license in both extension ZIPs and userscript, and preflight enforces it", async () => {
  const { execFileSync } = await import("node:child_process");
  const { zipEntryNames } = await import("../tools/source-archive.mjs");
  const pkg = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  const inputs = (await listBuildInputs(root)).map((file) => path.relative(root, file).replace(/\\/g, "/"));
  assert.ok(inputs.includes("LICENSE"), "LICENSE must be part of build inputs");

  const outDir = await mkdtemp(path.join(tmpdir(), "aviary-license-dist-"));
  try {
    execFileSync(process.execPath, [path.join(root, "tools/build.mjs")], {
      cwd: root,
      env: { ...process.env, AVIARY_OUT_DIR: outDir },
      stdio: "pipe"
    });
    const userscript = await readFile(path.join(outDir, "aviary.user.js"), "utf8");
    const meta = await readFile(path.join(outDir, "aviary.meta.js"), "utf8");
    assert.match(userscript, /\/\/ @license\s+MIT\b/);
    assert.match(meta, /\/\/ @license\s+MIT\b/);
    assert.ok(userscript.includes("Permission is hereby granted, free of charge"));
    assert.ok(!meta.includes("Permission is hereby granted"), "aviary.meta.js stays metablock-only");

    for (const target of ["extension-chrome", "extension-firefox"]) {
      const copied = await readFile(path.join(outDir, target, "LICENSE"), "utf8");
      assert.ok(copied.includes("Permission is hereby granted, free of charge"));
      const zipPath = path.join(outDir, `${target}-v${pkg.version}.zip`);
      const entries = zipEntryNames(new Uint8Array(await readFile(zipPath)));
      assert.ok(entries.includes("LICENSE"), `${target} ZIP must include LICENSE`);
    }

    const preflight = await readFile(path.join(root, "tools/preflight.mjs"), "utf8");
    assert.ok(preflight.includes("userscript bundle missing @license MIT metablock header"));
    assert.ok(preflight.includes("missing LICENSE entry"));
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
