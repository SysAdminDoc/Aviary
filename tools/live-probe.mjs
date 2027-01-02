// A repeatable live look at X for contributors, on either web client. Never runs in CI.
//
//   AVIARY_PROBE_PROFILE=<Chromium profile folder> node tools/live-probe.mjs [options] <path or URL>...
//
//   --logged-out     start from an empty profile instead of a copy of AVIARY_PROBE_PROFILE
//   --rebuilt        enter through /i/oauth2/authorize, which puts this one tab on X's rebuilt
//                    client, then reach each page by in-app navigation in that tab. X drops the
//                    tab back to the account's own client on a reload or in a new tab, so this
//                    mode can't check a first page load.
//   --no-extension   probe X without loading Aviary
//   --out <file>     write the report there instead of printing it
//
//   AVIARY_PROBE_BROWSER=<chrome.exe>  use that Chromium-family browser instead of Playwright's
//
// The profile is copied to a temp folder, used headless, and deleted afterward even when the run
// fails. The report holds structure only (see tools/live-probe-page.mjs), never post text or
// handles, and each step is named by its position in the list, never by its path.

import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

import { buildProbeReport, withProfileCopy } from "./live-probe-report.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REBUILT_ENTRY = "https://x.com/i/oauth2/authorize";
const X_HOSTS = new Set(["x.com", "twitter.com", "pro.x.com"]);
const SETTLE_MS = 5_000;
/** The longest any one page load or read may take. A renderer refused memory hangs, never throws. */
const STEP_TIMEOUT_MS = 45_000;
/** Video bytes are the heaviest thing X loads and the probe never looks at them. */
const SKIPPED_MEDIA = /^https:\/\/video\.twimg\.com\/|\.(?:mp4|m3u8|m4s)(?:\?|$)/;

export function withTimeout(promise, label, ms = STEP_TIMEOUT_MS) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} took longer than ${Math.round(ms / 1000)} s`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * A browser that dies mid-run (a refused allocation under a memory cap) can leave a Playwright call
 * pending forever, so the run as a whole gets a budget: one load, settle and read per page, plus
 * the entry page and the browser start.
 */
export function runBudgetMs(targets) {
  return (targets + 2) * (2 * STEP_TIMEOUT_MS + SETTLE_MS);
}
const USAGE =
  "Usage: AVIARY_PROBE_PROFILE=<Chromium profile folder> node tools/live-probe.mjs [--logged-out] [--rebuilt] [--no-extension] [--out <file>] <path or URL>...";

export function parseProbeArgs(argv, env = {}) {
  const options = { loggedOut: false, rebuilt: false, extension: true, out: null, targets: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--logged-out") options.loggedOut = true;
    else if (arg === "--rebuilt") options.rebuilt = true;
    else if (arg === "--no-extension") options.extension = false;
    else if (arg === "--out") options.out = argv[++index] ?? null;
    else if (arg.startsWith("--")) throw new Error(`Unknown option ${arg}\n${USAGE}`);
    else options.targets.push(toXUrl(arg));
  }
  options.profile = options.loggedOut ? null : env.AVIARY_PROBE_PROFILE || null;
  options.executablePath = env.AVIARY_PROBE_BROWSER || null;
  if (!options.loggedOut && !options.profile) throw new Error(`Set AVIARY_PROBE_PROFILE or pass --logged-out.\n${USAGE}`);
  if (options.targets.length === 0) throw new Error(`Name at least one page.\n${USAGE}`);
  return options;
}

function toXUrl(target) {
  const url = new URL(target, "https://x.com");
  if (url.protocol !== "https:" || !X_HOSTS.has(url.hostname)) throw new Error(`Not an X page: ${target}`);
  return url.href;
}

export async function bundleCollector() {
  const page = path.join(root, "tools/live-probe-page.mjs").replace(/\\/g, "/");
  const result = await build({
    stdin: { contents: `export { collectProbeStep } from ${JSON.stringify(page)};`, resolveDir: root, loader: "js" },
    bundle: true,
    format: "iife",
    globalName: "AviaryLiveProbe",
    platform: "browser",
    target: "es2022",
    write: false,
    logLevel: "silent"
  });
  return result.outputFiles[0].text;
}

/**
 * Full Chromium, never the headless shell, which ignores `--load-extension`. A browser named by
 * AVIARY_PROBE_BROWSER (say Brave, to match the profile) is used as is.
 */
function launchTarget(executablePath) {
  return executablePath ? { executablePath } : { channel: "chromium" };
}

/**
 * Cloudflare answers X's pages with a bare 403 when the user agent says HeadlessChrome, so the
 * probe sends the plain Chrome agent for the same version.
 */
async function plainUserAgent(executablePath) {
  const browser = await chromium.launch({ ...launchTarget(executablePath), headless: true, timeout: STEP_TIMEOUT_MS });
  try {
    const major = browser.version().split(".")[0];
    return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
  } finally {
    await browser.close();
  }
}

/** Follows X's own link to the page when there is one, else moves the router through history. */
async function navigateInApp(page, href) {
  const target = new URL(href);
  const method = await withTimeout(page.evaluate((route) => {
    const link = Array.from(document.querySelectorAll("a[href]")).find(
      (anchor) => anchor.getAttribute("href") === route
    );
    if (link) {
      link.click();
      return "in-app link";
    }
    history.pushState({}, "", route);
    dispatchEvent(new PopStateEvent("popstate", { state: {} }));
    return "in-app history";
  }, target.pathname + target.search), "moving in the app");
  await page.waitForTimeout(SETTLE_MS);
  return method;
}

export async function runLiveProbe(options) {
  const extensionDir = path.join(root, "dist", "extension-chrome");
  if (options.extension && !existsSync(path.join(extensionDir, "manifest.json"))) {
    throw new Error("dist/extension-chrome is missing. Run npm run build first, or pass --no-extension.");
  }
  const collector = await bundleCollector();
  const collect = (page) =>
    withTimeout(page.evaluate(`${collector}\nAviaryLiveProbe.collectProbeStep()`), "reading the page");

  const userAgent = await plainUserAgent(options.executablePath);
  return withProfileCopy(options.profile, async (profileDir) => {
    const args = ["--disable-blink-features=AutomationControlled", "--autoplay-policy=user-gesture-required", "--mute-audio"];
    if (options.extension) args.push(`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`);
    const context = await chromium.launchPersistentContext(profileDir, {
      ...launchTarget(options.executablePath),
      headless: true,
      timeout: STEP_TIMEOUT_MS,
      userAgent,
      args
    });
    const gone = new Promise((_, reject) => {
      context.once("close", () => reject(new Error("The browser closed during the run (often a refused allocation)")));
    });
    // Closing the browser on the way out rejects this too, after the race is settled.
    gone.catch(() => undefined);
    try {
      const visit = visitTargets(context, options, collect);
      return await withTimeout(Promise.race([visit, gone]), "the whole run", runBudgetMs(options.targets.length));
    } finally {
      // The profile copy is deleted only after this returns, so a wedged browser can't keep it.
      await withTimeout(context.close(), "closing the browser").catch((error) => console.error(error.message));
    }
  });
}

async function visitTargets(context, options, collect) {
  await context.route(SKIPPED_MEDIA, (route) => route.abort());
  const page = context.pages()[0] ?? (await context.newPage());
  page.setDefaultTimeout(STEP_TIMEOUT_MS);
  const steps = [];
  if (options.rebuilt) {
    await page.goto(REBUILT_ENTRY, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(SETTLE_MS);
    steps.push({ label: "entry", method: "load", observed: await collect(page) });
  }
  for (const [index, target] of options.targets.entries()) {
    let method = "load";
    if (options.rebuilt) method = await navigateInApp(page, target);
    else {
      await page.goto(target, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(SETTLE_MS);
    }
    steps.push({ label: `page ${index + 1}`, method, observed: await collect(page) });
  }
  return buildProbeReport(steps, { mode: options.loggedOut ? "logged-out" : "signed-in", rebuilt: options.rebuilt });
}

async function main() {
  if (process.env.CI) {
    console.error("The live probe reaches x.com with a real profile and never runs in CI.");
    process.exit(2);
  }
  let options;
  try {
    options = parseProbeArgs(process.argv.slice(2), process.env);
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }
  const report = await runLiveProbe(options);
  const text = `${JSON.stringify(report, null, 2)}\n`;
  if (options.out) await writeFile(options.out, text, "utf8");
  else process.stdout.write(text);
  if (report.fellBack) console.error("The tab left the rebuilt client during the run; see fellBack in the report.");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.stack ?? error.message : String(error));
    process.exit(1);
  });
}
