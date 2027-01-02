import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function missingPlaywrightBrowsers(browsers, fileExists = existsSync) {
  const missing = [];
  for (const [name, browserType] of Object.entries(browsers)) {
    let executable = "";
    try {
      executable = browserType?.executablePath?.() ?? "";
    } catch {
      executable = "";
    }
    if (!executable || !fileExists(executable)) {
      missing.push(name);
    }
  }
  return missing;
}

export function missingPlaywrightMessage(missing) {
  return (
    `[verify:fast] Playwright browser binaries are missing (${missing.join(", ")}). ` +
    "Install them before running tests: npx playwright install chromium firefox"
  );
}

const npm = process.platform === "win32" ? process.execPath : "npm";
const npmCli = process.platform === "win32"
  ? path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js")
  : null;
const steps = ["typecheck", "lint", "test", "build", "preflight"];

if (path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  const { chromium, firefox } = await import("playwright");
  const missing = missingPlaywrightBrowsers({ chromium, firefox });
  if (missing.length > 0) {
    console.error(missingPlaywrightMessage(missing));
    process.exit(1);
  }

  for (const script of steps) {
    await run(npm, npmCli ? [npmCli, "run", script] : ["run", script]);
  }

  console.log("[verify:fast] passed; visual checks and all browser smoke lanes are omitted. Use npm run verify:release before publishing.");
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: process.cwd(), env: process.env, stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (signal) reject(new Error(`${command} ${args.join(" ")} stopped by ${signal}`));
      else if (code !== 0) reject(new Error(`${command} ${args.join(" ")} exited with ${code}`));
      else resolve();
    });
  });
}
