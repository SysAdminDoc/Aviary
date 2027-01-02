import { execFileSync, spawn } from "node:child_process";
import { rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MIN_NPM_VERSION = "11.17.0";

export function parseSemver(version) {
  const match = String(version ?? "").trim().match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function isNpmVersionSupported(version, minimum = MIN_NPM_VERSION) {
  const actual = parseSemver(version);
  const floor = parseSemver(minimum);
  if (!actual || !floor) return false;
  for (let i = 0; i < 3; i += 1) {
    if (actual[i] !== floor[i]) return actual[i] > floor[i];
  }
  return true;
}

export function npmVersionFailureMessage(detected, minimum = MIN_NPM_VERSION) {
  const seen = String(detected ?? "").trim() || "unknown";
  return (
    `[verify:release] npm ${minimum} or newer is required (found ${seen}). ` +
    `npm audit signatures fails with ETARGET under .npmrc min-release-age=7 on older npm ` +
    `(Node 22 bundles npm 10.9.9). Switch to the Node version in .node-version or upgrade npm.`
  );
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const npm = process.platform === "win32" ? process.execPath : "npm";
const npmCli = process.platform === "win32"
  ? path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js")
  : null;
const visualTests = [
  "tests/visual/settings-visual-regression.test.mjs",
  "tests/visual/injected-visual-regression.test.mjs",
  "tests/visual/reflow-visual-regression.test.mjs"
];
const steps = [
  // Compares each installed package with the signature npm's registry holds for it.
  [npm, npmCli ? [npmCli, "audit", "signatures"] : ["audit", "signatures"]],
  [npm, npmCli ? [npmCli, "run", "typecheck"] : ["run", "typecheck"]],
  [npm, npmCli ? [npmCli, "run", "lint"] : ["run", "lint"]],
  [npm, npmCli ? [npmCli, "run", "test"] : ["run", "test"]],
  [npm, npmCli ? [npmCli, "run", "build"] : ["run", "build"]],
  [npm, npmCli ? [npmCli, "run", "preflight"] : ["run", "preflight"]],
  // `--test-concurrency=1` for the same reason the `test:visual` script carries it: each of these
  // lanes launches its own headless Chromium against a persistent profile, and `node --test`
  // otherwise runs the files at `os.availableParallelism() - 1`. The browsers then starve each
  // other and the Control Center takes tens of seconds to mount, which surfaces as a WebDriver-side
  // timeout on a different viewport every run rather than as a pixel difference. Serial is also
  // faster here, measured 239s against 265-278s.
  [process.execPath, ["--test", "--test-concurrency=1", ...visualTests]],
  [npm, npmCli ? [npmCli, "run", "smoke"] : ["run", "smoke"]]
];

if (path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  const detectedNpm = execFileSync(npm, npmCli ? [npmCli, "--version"] : ["--version"], {
    cwd: root,
    encoding: "utf8",
    windowsHide: true
  }).trim();
  if (!isNpmVersionSupported(detectedNpm)) {
    console.error(npmVersionFailureMessage(detectedNpm));
    process.exit(1);
  }

  await rm(path.join(root, "dist"), { recursive: true, force: true });

  try {
    for (const [command, args] of steps) {
      await run(command, args);
    }
    console.log("[verify:release] package signatures, typecheck, lint, tests, build, preflight, visual, and smoke gates passed.");
  } catch (error) {
    await rm(path.join(root, "dist"), { recursive: true, force: true });
    console.error(`[verify:release] rejected artifacts were removed: ${error.message}`);
    process.exitCode = 1;
  }
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, env: process.env, stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (signal) reject(new Error(`${command} ${args.join(" ")} stopped by ${signal}`));
      else if (code !== 0) reject(new Error(`${command} ${args.join(" ")} exited with ${code}`));
      else resolve();
    });
  });
}
