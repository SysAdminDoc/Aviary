import { execFileSync } from "node:child_process";
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { captureAgeReport, readCaptureManifest } from "./capture-manifest.mjs";
import { browserFloorFailures, readBrowserFloors } from "./browser-floors.mjs";
import { fileDigest, sourceFingerprint } from "./build-fingerprint.mjs";
import { ignoredPaths, isExcludedSourcePath, zipEntryNames } from "./source-archive.mjs";
import { sourceExportReferences } from "./source-exports.mjs";
import { versionMarkerFailures } from "./version-markers.mjs";
import { repositoryUrl, userscriptUrls } from "./userscript-meta.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const extensionIconSizes = [16, 32, 48, 128];
const expectedExtensionIcons = Object.fromEntries(
  extensionIconSizes.map((size) => [String(size), `icons/icon-${size}.png`])
);
const matchLines = [
  "https://x.com/*",
  "https://twitter.com/*",
  "https://pro.x.com/*"
];

/**
 * Delivery size is a shipped contract, so it gets a gate like every other one.
 *
 * Nothing here measured it. The userscript grew 27 KB across two days in August 2026 with no
 * signal, and it is the artifact most sensitive to growth: a userscript manager re-downloads the
 * whole file on every update, and Tampermonkey has a reported ceiling on the update path that a
 * fresh install does not hit. The ceilings below are deliberately close to current size -- the
 * point is to make growth a decision someone makes on purpose, not a thing that happens.
 *
 * Raising one is fine. Raising one without saying why in the commit is not.
 */
const DELIVERY_BUDGETS = [
  // The catalog used to store the English source string beside every translation, so each string
  // shipped nine times: once in PANEL_STRINGS and once inside each of the eight locale bundles.
  // Storing translations positionally against that manifest took 349 kB out of the bundle and,
  // more to the point, stopped the ratchet -- this ceiling had moved four times in one session for
  // catalog growth alone. A new translated string now costs eight translations, not eight copies
  // of its own English text as well.
  //
  // Headroom is deliberately modest. The remaining catalog is 438 kB of real translated text, and
  // shrinking that further means compressing it, which means decompressing before the first
  // translated render -- trading away the laziness that keeps the catalog off the document-start
  // path entirely. Not worth it for the bytes.
  // F278 also adds the retry outcome copy to every locale, so keep the same modest headroom above
  // the measured bundle rather than letting a localized status silently trip the release gate.
  // The readable userscript remains a single file. Its small F298 loader shim keeps the existing
  // cap close to the measured artifact without inheriting the extension's split-chunk budget.
  // F284 adds the shared quality-receipt protocol, original-image retry state, and receipt-aware
  // history UI to the readable userscript. Keep the increase narrow and leave room for future
  // changes to make another explicit size decision.
  // F319 adds audience provenance to every export path and two share-safety controls. The
  // generated single-file and lazy panel artifacts need only a few kilobytes of measured headroom.
  // F320 adds the staged archive source reader and its recovery surface. Keep the headroom narrow
  // and explicit so a future archive feature cannot quietly inflate the document-start bundle.
  // F324 adds the bounded feature-timing store, Long Animation Frame correlation, the Trust
  // readout, and five translated status strings. The measured increase is kept under 30 KB here,
  // with the decision recorded instead of silently weakening the gate.
  // F325 adds the reversible Home tab control and four localized strings. Keep the measured
  // headroom narrow for both the readable userscript and the lazy panel chunk.
  // F283 adds observed-adaptive video actions, the local yt-dlp settings, and the authenticated
  // handoff client. The single-file userscript carries the client, while the lazy panel carries
  // the settings controls. The measured increase is explicit here rather than weakening all
  // artifact checks.
  // F314 adds the Library storage view, the soft cap, and the two capture-size controls. Most of
  // the increase is not code: F283 shipped 28 panel strings that were never translated, and F314
  // adds 24 more, so 416 translations entered the catalog at once. Measured 2.62 MB against the
  // 2.575 MB that stood before; the new ceiling is 30 kB above the measurement, which is the same
  // narrow headroom every entry above it keeps.
  // F294 adds the batch review list and F293 the Scrollmark bundle reader, with the eight locale
  // strings each of those needs. Measured 2.66 MB against the 2.655 MB that stood before.
  // The post-open guard adds a feature module and four panel strings, which is 32 translations
  // across the eight locales, and the catalog is where most of that lands. Measured 2,702,647
  // bytes against the 2,690,000 that stood before; the new ceiling keeps the same narrow headroom
  // every entry above it does rather than buying room for the next feature as well.
  // Delete X activity adds the five-route runner and fail-closed DOM contracts. The clearer
  // Control Center adds task guidance and translated navigation. Measured 2,856,034 bytes; this
  // keeps about 34 kB of headroom without hiding another feature-sized increase.
  // v1.51 adds two reading-continuity modules, the owned-media link action, and their complete
  // nine-language copy. Measured 2,901,587 bytes; the new ceiling keeps about 33 kB of headroom.
  // F351 translates Delete X activity's 52 progress and failure sentences, which had shipped in
  // English in every locale: 416 translations, almost all of the increase. Measured 2,976,246
  // bytes; about 30 kB of headroom again.
  // X's rebuilt web client (2026-12-16): the DOM adapter that translates its markup back to the
  // ids every feature reads, plus browser-session stamps on storage locks. Measured 3,033,386
  // bytes from a clean checkout; about 30 kB of headroom again.
  // F357 + UTF-8 output (`charset: "utf8"` in tools/build.mjs): emitting real UTF-8 instead of
  // `\uXXXX` escapes for non-ASCII locales cut ~480 kB from the readable userscript while making
  // non-English translations readable in the artifact itself. Measured 2,616,565 bytes including
  // F348/F349/F355/F361/F362/F363/F364/F371 and the working-tree consent code; 2,920,000 keeps
  // ~11.6% headroom.
  // F438-F448 + dynamic i18n across 10 locales (TanStack SSR capture, repost/authorId/ZIP dates,
  // x-web declutter, loopback/stall diagnostics, quick-mute popover, vanished-post indicator,
  // Bluesky video upload, For You lock + long-post collapse, Account Cleanup hardening):
  // measured 3,103,940 bytes including working-tree consent; 3,280,000 keeps ~5.7% headroom.
  // F450-F494 (failure messages, storage recovery and exports, about 300 new strings in 10 languages):
  // measured 3,643,016 bytes; 3,720,000 keeps ~2% headroom.
  // The theme repaint of X's own palette, then F507 and F509 (Delete X activity stops at identity
  // checks, Cloudflare's 1015 page and lost connections, six new sentences in 10 languages):
  // measured 3,738,398 bytes; 3,810,000 keeps ~1.9% headroom.
  // F517 packs each language (deflate-raw, base64) and unpacks only the one in use: measured
  // 3,091,558 bytes, down from 3,798,904 on the build before; 3,280,000 keeps ~6% headroom.
  // F518-F553 (deleted-post re-check, portable rule layers, incremental Obsidian export, bookmark
  // folders, muted accounts, remote feature switch, XMP metadata, video viewer download, delete
  // rate-limit headers, on-device Explain, Library media ZIP, snapshot rest_id tracking, bulk
  // bookmark auto-tagging, profile library indicator, and their 10-locale translations): measured
  // 3,302,926 bytes; 3,360,000 keeps ~1.7% headroom.
  { file: "aviary.user.js", maxBytes: 3_360_000 },
  { file: "aviary.meta.js", maxBytes: 4_000 },
  // F298 keeps the document-start bootstrap below half of the previous 2.42 MB ceiling. The
  // panel, archive, WACZ worker, viewer, and translated catalog live in the separately budgeted
  // web-accessible chunk below. F518-F553 measured 1,228,498 bytes; 1,260,000 keeps ~2.6% headroom.
  { file: "extension-chrome/content.js", maxBytes: 1_260_000 },
  { file: "extension-firefox/content.js", maxBytes: 1_260_000 },
  // F357 splits the extension panel by destination: `extension-panel-data.js` for Downloads, Saved
  // posts, Import & export and Delete X activity, `extension-panel-more.js` for the More tools
  // pages, and `extension-panel-i18n.js` for the translations, which only a language other than
  // English ever loads. F518-F553 measured panel 1,713,723, i18n 1,322,426, data 175,293 bytes.
  { file: "extension-chrome/chunks/extension-panel.js", maxBytes: 1_760_000 },
  { file: "extension-firefox/chunks/extension-panel.js", maxBytes: 1_760_000 },
  { file: "extension-chrome/chunks/extension-panel-i18n.js", maxBytes: 1_360_000 },
  { file: "extension-firefox/chunks/extension-panel-i18n.js", maxBytes: 1_360_000 },
  // 1.55.0 put the "Label photos without a description" row on the Downloads page (140.5 kB);
  // F548/F550/F551/F552 added Saved posts and X archive rows (measured 175,293 bytes).
  { file: "extension-chrome/chunks/extension-panel-data.js", maxBytes: 185_000 },
  { file: "extension-firefox/chunks/extension-panel-data.js", maxBytes: 185_000 },
  { file: "extension-chrome/chunks/extension-panel-more.js", maxBytes: 130_000 },
  { file: "extension-firefox/chunks/extension-panel-more.js", maxBytes: 130_000 },
  // F438 TanStack Router SSR passive observer adds ~1.6 kB (measured 29,573 bytes).
  // Reading the rebuilt client's own responses and refusing its new report addresses: 35,843 bytes.
  // F497 reading X's JSON request stream adds ~3.3 kB (measured 39,267 bytes).
  // F541 passive delete rate-limit header observation adds ~2.9 kB (measured 42,204 bytes).
  { file: "extension-chrome/page.js", maxBytes: 44_000 },
  { file: "extension-firefox/page.js", maxBytes: 44_000 },
  { file: "extension-chrome/background.js", maxBytes: 120_000 },
  { file: "extension-firefox/background.js", maxBytes: 120_000 },
  // F553 LNA/extension-origin clarification measured 165,198 bytes; 172,000 keeps ~4.1% headroom.
  { file: "extension-chrome/options.js", maxBytes: 172_000 },
  { file: "extension-firefox/options.js", maxBytes: 172_000 },
  // F518-F553 source + tests measured 10,908,103 bytes; 11,200,000 keeps ~2.7% headroom.
  { file: `aviary-source-v${pkg.version}.zip`, maxBytes: 11_200_000 }
];

/**
 * Exports nothing refers to are abandoned entry points, and they read as supported API.
 *
 * An entry here is a deliberate exception and has to say why it exists, in a sentence, not a
 * placeholder. Deleting the symbol or wiring it up is the expected fix; the allowlist is for a
 * symbol that is genuinely referenced somewhere this scan cannot see.
 */
const ALLOWED_UNREFERENCED_EXPORTS = new Map();

/** Long enough that "ok" or a space cannot stand in for a reason. */
const ALLOWLIST_REASON_MIN_LENGTH = 30;


const failures = [];
const warnings = [];

checkDeclaredRepository();
await checkCaptureFreshness();
await checkManifests();
await checkBundles();
await checkPermissions();
await checkSourcePolicy();
await checkSourceExportReferences();
await checkDependencyPolicy();
await checkReleaseMetadata();
failures.push(...(await versionMarkerFailures(root, pkg.version)));
await checkDeliverySize();
await checkSourceArchiveContents();
await checkArtifactManifests();

if (failures.length > 0) {
  console.error("Preflight failed:");
  for (const issue of failures) {
    console.error(`  - ${issue}`);
  }
  if (warnings.length > 0) {
    console.error("Warnings:");
    for (const warning of warnings) {
      console.error(`  - ${warning}`);
    }
  }
  process.exit(1);
}

console.log(`Preflight passed for Aviary v${pkg.version}.`);
if (warnings.length > 0) {
  console.log("Warnings:");
  for (const warning of warnings) {
    console.log(`  - ${warning}`);
  }
}

async function checkManifests() {
  const floors = await readBrowserFloors();
  const nativeMessages = await readNativeMessageDefinition();
  const nativeLocales = ["en", "es", "pt", "fr", "de", "ja", "ko", "zh_CN", "zh_TW", "ar", "he"];
  for (const target of ["extension-chrome", "extension-firefox"]) {
    const manifestPath = path.join(root, "dist", target, "manifest.json");
    let manifest;
    try {
      manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    } catch (error) {
      failures.push(`${target}: manifest missing or unreadable (${(error).message})`);
      continue;
    }
    if (manifest.manifest_version !== 3) {
      failures.push(`${target}: manifest_version must be 3`);
    }
    if (manifest.version !== pkg.version) {
      failures.push(`${target}: manifest.version (${manifest.version}) != package.json (${pkg.version})`);
    }
    if (manifest.default_locale !== "en") {
      failures.push(`${target}: default_locale must be en for the shared browser message catalog`);
    }
    for (const [field, key] of [
      ["name", "extensionName"],
      ["description", "extensionDescription"],
      ["action.default_title", "actionTitle"]
    ]) {
      const value = field === "action.default_title" ? manifest.action?.default_title : manifest[field];
      if (value !== `__MSG_${key}__`) {
        failures.push(`${target}: ${field} must use __MSG_${key}__`);
      }
    }
    // The floor decides whether a platform feature needs a detection branch, so it cannot be
    // changed by editing one manifest. src/extension/browser-floors.ts is the declaration.
    failures.push(...browserFloorFailures(target, manifest, floors));
    const text = JSON.stringify(manifest);
    if (text.includes("<all_urls>")) {
      failures.push(`${target}: manifest must not request <all_urls>`);
    }
    if (/unsafe-eval|wasm-eval/.test(text)) {
      failures.push(`${target}: manifest must not enable unsafe-eval or wasm-eval`);
    }
    if (!Array.isArray(manifest.permissions) || !manifest.permissions.includes("storage")) {
      failures.push(`${target}: missing required permission 'storage'`);
    }
    if (!manifest.permissions?.includes("declarativeNetRequestWithHostAccess")) {
      failures.push(`${target}: missing narrow declarativeNetRequestWithHostAccess permission`);
    }
    if (!manifest.permissions?.includes("contextMenus")) {
      failures.push(`${target}: missing contextMenus permission for right-click media downloads`);
    }
    if (manifest.permissions?.includes("declarativeNetRequestFeedback")) {
      failures.push(`${target}: test-only declarativeNetRequestFeedback must not ship`);
    }
    const optional = manifest.optional_permissions ?? [];
    if (!optional.includes("downloads")) {
      warnings.push(`${target}: optional permission 'downloads' missing (used by media buttons)`);
    }
    const hosts = manifest.host_permissions ?? [];
    if (hosts.length === 0) {
      failures.push(`${target}: host_permissions is empty`);
    }
    // The options page remains the durable grant/revoke surface even though the native media
    // context-menu click can request download access inline.
    const optionsPage = manifest.options_ui?.page;
    if (optionsPage !== "options.html") {
      failures.push(`${target}: options_ui.page must be options.html (optional permissions need a grant surface)`);
    }
    if (JSON.stringify(manifest.icons) !== JSON.stringify(expectedExtensionIcons)) {
      failures.push(`${target}: manifest icons must declare the complete Aviary size set`);
    }
    if (JSON.stringify(manifest.action?.default_icon) !== JSON.stringify(expectedExtensionIcons)) {
      failures.push(`${target}: action.default_icon must declare the complete Aviary size set`);
    }
    for (const size of extensionIconSizes) {
      const iconPath = path.join(root, "dist", target, expectedExtensionIcons[String(size)]);
      try {
        const png = await readFile(iconPath);
        const dimensions = readPngDimensions(png);
        if (dimensions.width !== size || dimensions.height !== size) {
          failures.push(
            `${target}: icon-${size}.png PNG dimensions are ${dimensions.width}x${dimensions.height}`
          );
        }
        if (dimensions.colorType !== 6) {
          failures.push(`${target}: icon-${size}.png must retain RGBA transparency`);
        }
      } catch (error) {
        failures.push(`${target}: icon-${size}.png missing or invalid (${error.message})`);
      }
    }
    if (target === "extension-chrome" && manifest.background?.service_worker !== "background.js") {
      failures.push(`${target}: MV3 background service worker is missing`);
    }
    if (target === "extension-firefox") {
      if (!manifest.background?.scripts?.includes("background.js")) {
        failures.push(`${target}: Firefox event-page background script is missing`);
      }
      const resources = manifest.declarative_net_request?.rule_resources ?? [];
      const compat = resources.find((resource) => resource.id === "aviary_dynamic_compat");
      if (!compat?.enabled || compat.path !== "dnr-empty-rules.json") {
        failures.push(`${target}: enabled dynamic-rule compatibility ruleset is missing`);
      } else {
        try {
          const rules = JSON.parse(
            await readFile(path.join(root, "dist", target, compat.path), "utf8")
          );
          if (!Array.isArray(rules) || rules.length !== 0) {
            failures.push(`${target}: compatibility ruleset must stay empty`);
          }
        } catch (error) {
          failures.push(`${target}: compatibility ruleset is unreadable (${error.message})`);
        }
      }
    }
    const resources = manifest.web_accessible_resources ?? [];
    const panelResource = resources.find((resource) =>
      Array.isArray(resource.resources) &&
      resource.resources.includes("chunks/extension-panel.js") &&
      resource.resources.includes("chunks/extension-panel-data.js") &&
      resource.resources.includes("chunks/extension-panel-more.js") &&
      resource.resources.includes("chunks/extension-panel-i18n.js")
    );
    if (!panelResource || JSON.stringify(panelResource.matches) !== JSON.stringify(matchLines)) {
      failures.push(`${target}: web-accessible panel chunks must be limited to the three X match patterns`);
    }
    if (resources.some((resource) => resource.resources?.some((entry) => entry.includes("*")))) {
      failures.push(`${target}: web-accessible resources must name exact chunks, not a wildcard`);
    }
    await checkNativeMessageBundles(target, nativeMessages, nativeLocales);
  }
}

async function readNativeMessageDefinition() {
  const source = await readFile(path.join(root, "src/extension/native-i18n.ts"), "utf8");
  const start = source.indexOf("export const NATIVE_I18N_COPY = {");
  const end = source.indexOf("} as const;", start);
  if (start < 0 || end < 0) {
    failures.push("native extension i18n source is missing NATIVE_I18N_COPY");
    return {};
  }
  const definition = {};
  for (const match of source.slice(start, end).matchAll(/^\s+(\w+):\s*"((?:[^"\\]|\\.)*)"/gm)) {
    definition[match[1]] = JSON.parse(`"${match[2]}"`);
  }
  if (Object.keys(definition).length === 0) {
    failures.push("native extension i18n source contains no messages");
  }
  return definition;
}

async function checkNativeMessageBundles(target, definition, locales) {
  const expectedKeys = Object.keys(definition).sort();
  for (const locale of locales) {
    const filePath = path.join(root, "dist", target, "_locales", locale, "messages.json");
    let messages;
    try {
      messages = JSON.parse(await readFile(filePath, "utf8"));
    } catch (error) {
      failures.push(`${target}: _locales/${locale}/messages.json missing or invalid (${error.message})`);
      continue;
    }
    const actualKeys = Object.keys(messages).sort();
    if (JSON.stringify(actualKeys) !== JSON.stringify(expectedKeys)) {
      failures.push(
        `${target}: _locales/${locale}/messages.json keys are stale (expected ${expectedKeys.join(", ")})`
      );
      continue;
    }
    for (const key of expectedKeys) {
      const message = messages[key]?.message;
      if (typeof message !== "string" || message.trim().length === 0) {
        failures.push(`${target}: _locales/${locale}/messages.json has an empty ${key} message`);
      }
      if (locale !== "en" && key !== "actionTitle" && message === definition[key]) {
        failures.push(`${target}: _locales/${locale}/${key} fell back to English`);
      }
    }
  }
}

function readPngDimensions(data) {
  if (
    data.length < 26 ||
    data[0] !== 0x89 ||
    data.subarray(1, 4).toString("ascii") !== "PNG"
  ) {
    throw new Error("not a PNG file");
  }
  return {
    width: data.readUInt32BE(16),
    height: data.readUInt32BE(20),
    colorType: data[25]
  };
}

/**
 * Every selector this project ships is proved against an observation of X's DOM, which makes that
 * observation the authority — and an authority with no expiry is how "measured: 0 hits, blocked"
 * quietly turns into a statement about a version of X that no longer exists. What ages is the
 * observation, not the generated markup: fixtures are rebuilt from `_decoded/dom-schema.json` on
 * every run, so regenerating them proves nothing about how current they are. The ceiling and the
 * waiver live in that schema, so the repository states its own tolerance instead of drifting.
 */
async function checkCaptureFreshness() {
  let manifest;
  try {
    manifest = await readCaptureManifest();
  } catch (error) {
    failures.push(`capture manifest: ${(error).message}`);
    return;
  }
  const report = captureAgeReport(manifest);
  // Name the captures that are actually stale rather than only the newest -- one fresh capture
  // used to mask an arbitrarily old sibling, and a selector proved against the old one is exactly
  // as speculative as one proved against nothing.
  const describe = (items) =>
    items.map((item) => `${item.file} ${item.ageDays}d (captured ${item.capturedOn})`).join(", ");
  const age = report.stale.length > 0 ? describe(report.stale) : describe([report.newest]);
  if (report.blocking) {
    failures.push(
      `stale DOM observation: ${age}, past the ${manifest.ceilingDays}-day ceiling this ` +
        "repository declares. Refresh it — save an authenticated X page as MHTML, run " +
        "`npm run capture:decode -- \"<saved.mhtml>\" <name>`, measure the decoded page into " +
        "_decoded/dom-schema.json and delete it — or record a dated acknowledgedStaleUntil in " +
        "that schema saying why not."
    );
    return;
  }
  if (report.overCeiling) {
    warnings.push(
      `stale DOM observation: ${age}, past the ${manifest.ceilingDays}-day ceiling; ` +
        `waived until ${report.waiverUntil}, after which preflight fails`
    );
  } else if (report.overWarn) {
    warnings.push(
      `ageing DOM observation: ${describe(report.ages.filter((item) => item.overWarn))}; ` +
        `the ceiling is ${manifest.ceilingDays} days`
    );
  }
}

/**
 * The userscript's `@updateURL` is derived from package.json's `repository`, and it resolves through
 * `raw.githubusercontent.com` -- which, unlike github.com, does not follow a repository rename. So a
 * rename that nobody carried into package.json leaves every installed copy polling a path that will
 * never answer, and the only local signal is git printing "This repository moved" during a push.
 *
 * Comparing the declared repository against the `origin` remote catches the divergence, which is
 * what a rename actually produces once either side is updated. It cannot catch a rename that nobody
 * has reflected anywhere yet -- the two would still agree -- so the message says which question was
 * answered rather than implying the URL was proved reachable.
 */
function checkDeclaredRepository() {
  let declared;
  try {
    declared = repositoryUrl(pkg);
  } catch (error) {
    failures.push(`package.json repository: ${(error).message}`);
    return;
  }
  let origin;
  try {
    origin = execFileSync("git", ["remote", "get-url", "origin"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    }).trim();
  } catch {
    // A source archive or a checkout with no remote cannot answer this. Say so rather than pass.
    warnings.push(
      "repository identity unchecked: no `origin` remote here, so a rename could not be compared against package.json"
    );
    return;
  }
  const normalized = origin
    .replace(/^git\+/, "")
    .replace(/^git@github\.com:/, "https://github.com/")
    .replace(/\.git$/, "")
    .replace(/\/+$/, "");
  if (normalized !== declared) {
    failures.push(
      `package.json declares repository "${declared}" but the origin remote is "${normalized}" — ` +
        "the userscript's @updateURL follows package.json, and raw.githubusercontent.com does not " +
        "redirect after a rename"
    );
  }
}

function checkUserscriptUpdateUrls(source) {
  let expected;
  try {
    expected = userscriptUrls(pkg);
  } catch (error) {
    failures.push(`userscript update metadata: ${(error).message}`);
    return;
  }
  const read = (key) => source.match(new RegExp(`@${key}\\s+(\\S+)`))?.[1] ?? null;
  // @updateURL is polled on a schedule and must resolve to the metadata-only companion; @downloadURL
  // is fetched only once a newer version is seen and must resolve to the full script. Pointing both
  // at the full script made every poll pull the entire bundle to read one line.
  for (const [key, want] of [["updateURL", expected.meta], ["downloadURL", expected.script]]) {
    const value = read(key);
    if (value !== want) {
      failures.push(
        `userscript @${key} is "${value ?? "missing"}" but package.json repository resolves to "${want}"`
      );
    }
  }
  const namespace = read("namespace");
  if (namespace !== expected.namespace) {
    failures.push(`userscript @namespace is "${namespace ?? "missing"}" but should be "${expected.namespace}"`);
  }
}

/**
 * A userscript manager reads `@version` from the poll target and again from the download target. If
 * they disagree it either re-installs in a loop or never updates at all, so the two files have to
 * carry the same metablock byte for byte -- not merely the same version number.
 */
async function checkUserscriptMetaCompanion(fullSource) {
  const metaPath = path.join(root, "dist", "aviary.meta.js");
  let meta;
  try {
    meta = await readFile(metaPath, "utf8");
  } catch {
    failures.push("dist/aviary.meta.js: missing, so @updateURL polls a file that does not exist");
    return;
  }
  const block = (source) => source.match(/\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==/)?.[0] ?? null;
  const fullBlock = block(fullSource);
  const metaBlock = block(meta);
  if (!metaBlock) {
    failures.push("dist/aviary.meta.js: no userscript metablock");
    return;
  }
  if (metaBlock !== fullBlock) {
    failures.push("dist/aviary.meta.js: metablock differs from dist/aviary.user.js");
  }
  if (meta.trim() !== metaBlock.trim()) {
    failures.push("dist/aviary.meta.js: must contain the metablock and nothing else");
  }
}

async function checkBundles() {
  const userscriptPath = path.join(root, "dist", "aviary.user.js");
  let source;
  try {
    source = await readFile(userscriptPath, "utf8");
  } catch (error) {
    failures.push(`userscript bundle missing: ${(error).message}`);
    return;
  }
  if (!source.includes("==UserScript==")) {
    failures.push("userscript bundle missing metablock");
  }
  if (!source.includes(`@version      ${pkg.version}`)) {
    failures.push(`userscript bundle version banner != ${pkg.version}`);
  }
  if (!/\/\/\s*@license\s+MIT\b/.test(source)) {
    failures.push("userscript bundle missing @license MIT metablock header");
  }
  if (!source.includes("Permission is hereby granted, free of charge")) {
    failures.push("userscript bundle missing the MIT copyright and permission notice");
  }
  if (/\beval\s*\(/.test(source)) {
    failures.push("userscript bundle contains eval() — drop it before publishing");
  }
  checkUserscriptUpdateUrls(source);
  await checkUserscriptMetaCompanion(source);

  for (const target of ["extension-chrome", "extension-firefox"]) {
    const licensePath = path.join(root, "dist", target, "LICENSE");
    try {
      const licenseText = await readFile(licensePath, "utf8");
      if (!licenseText.includes("Permission is hereby granted, free of charge")) {
        failures.push(`${target}: LICENSE does not carry the MIT permission notice`);
      }
    } catch (error) {
      failures.push(`${target}: LICENSE missing (${error.message})`);
    }
    const zipRelative = `dist/${target}-v${pkg.version}.zip`;
    try {
      const entries = zipEntryNames(new Uint8Array(await readFile(path.join(root, zipRelative))));
      if (!entries.includes("LICENSE")) {
        failures.push(`${zipRelative}: missing LICENSE entry`);
      }
    } catch (error) {
      failures.push(`${zipRelative}: could not verify LICENSE entry (${error.message})`);
    }
    const contentPath = path.join(root, "dist", target, "content.js");
    const bgPath = path.join(root, "dist", target, "background.js");
    const optionsPath = path.join(root, "dist", target, "options.js");
    const pagePath = path.join(root, "dist", target, "page.js");
    for (const filePath of [contentPath, bgPath, optionsPath, pagePath]) {
      try {
        const text = await readFile(filePath, "utf8");
        if (/\beval\s*\(/.test(text)) {
          failures.push(`${path.relative(root, filePath)} contains eval()`);
        }
        if (/new\s+Function\s*\(/.test(text)) {
          failures.push(`${path.relative(root, filePath)} constructs new Function() — MV3 forbids this`);
        }
        if (filePath === pagePath && /\b(?:innerHTML|insertAdjacentHTML)\b/.test(text)) {
          failures.push(`${path.relative(root, filePath)} contains forbidden HTML injection sink`);
        }
      } catch (error) {
        failures.push(`${target}: ${path.basename(filePath)} missing (${(error).message})`);
      }
    }

    const panelPath = path.join(root, "dist", target, "chunks", "extension-panel.js");
    try {
      const panel = await readFile(panelPath, "utf8");
      if (!panel.includes("startControlCenter") || !panel.includes("optionalFeatureModules")) {
        failures.push(`${target}: panel chunk is missing its named lazy entry points`);
      }
      if (panel.includes("PANEL_CATALOG_JSON")) {
        failures.push(`${target}: panel chunk carries the translation catalog instead of loading it on demand`);
      }
      if (/\beval\s*\(/.test(panel) || /new\s+Function\s*\(/.test(panel)) {
        failures.push(`${target}: panel chunk contains a forbidden dynamic-code primitive`);
      }
    } catch (error) {
      failures.push(`${target}: panel chunk missing (${error.message})`);
    }
    for (const [chunkName, marker] of [
      ["extension-panel-data.js", "dataSectionBuilders"],
      ["extension-panel-more.js", "specialistSectionBuilders"],
      ["extension-panel-i18n.js", "panelCatalog"]
    ]) {
      const chunkPath = path.join(root, "dist", target, "chunks", chunkName);
      try {
        const chunkText = await readFile(chunkPath, "utf8");
        if (!chunkText.includes(marker)) {
          failures.push(`${target}: ${chunkName} is missing its ${marker} export`);
        }
        if (/\beval\s*\(/.test(chunkText) || /new\s+Function\s*\(/.test(chunkText)) {
          failures.push(`${target}: ${chunkName} contains a forbidden dynamic-code primitive`);
        }
      } catch (error) {
        failures.push(`${target}: ${chunkName} missing (${error.message})`);
      }
    }

    try {
      const [content, background, options] = await Promise.all([
        readFile(contentPath, "utf8"),
        readFile(bgPath, "utf8"),
        readFile(optionsPath, "utf8")
      ]);
      if (content.includes("function createIndexedDbStorageBackend") || content.includes("class IndexedDbStorageBackend")) {
        failures.push(`${target}: content bundle contains the active IndexedDB backend`);
      }
      // Timeline controls translate through `ft()`, which brings the small lazy accessor from
      // `src/extension/i18n-catalog-lazy.ts` (it has a `panelCatalog` function) into this bundle.
      // That's expected. The catalog itself must stay in its own chunk.
      if (content.includes("PANEL_STRINGS") || content.includes("src/platform/i18n-catalog.ts")) {
        failures.push(`${target}: document-start content bundle contains the deferred translation catalog`);
      }
      if (!content.includes("chunks/extension-panel.js")) {
        failures.push(`${target}: document-start content bundle has no named panel chunk loader`);
      }
      if (options.includes("indexedDB")) {
        failures.push(`${target}: options bundle opens IndexedDB instead of using the background API`);
      }
      if (
        !background.includes("createIndexedDbStorageBackend") ||
        !background.includes("AVIARY_DURABLE_STORAGE")
      ) {
        failures.push(`${target}: background bundle does not own the typed durable-storage API`);
      }
      if (
        !background.includes("stage-pending") ||
        !background.includes("commit-pending") ||
        !background.includes("__aviary_pending__:")
      ) {
        failures.push(`${target}: background bundle is missing atomic fallback reconciliation`);
      }
      if (!content.includes("migrateLegacyHostDurableStorage") || !content.includes("deleteDatabase")) {
        failures.push(`${target}: content bundle is missing verified legacy-host migration cleanup`);
      }
    } catch (error) {
      failures.push(`${target}: durable-storage bundle audit failed (${(error).message})`);
    }

    // MV3's page CSP rejects inline script; catch it here rather than at store review.
    const htmlPath = path.join(root, "dist", target, "options.html");
    try {
      const html = await readFile(htmlPath, "utf8");
      if (/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?\S[\s\S]*?<\/script>/i.test(html)) {
        failures.push(`${target}: options.html contains inline script — MV3 page CSP blocks it`);
      }
      if (/\son[a-z]+\s*=/i.test(html)) {
        failures.push(`${target}: options.html uses an inline event handler attribute`);
      }
    } catch (error) {
      failures.push(`${target}: options.html missing (${(error).message})`);
    }
  }
}

async function checkPermissions() {
  // The release ZIP is built here and attached to a GitHub release by hand; this repository does
  // not build in CI. The check is that the artifact exists under the name the release step will
  // look for, so a version bump that missed the build is caught before the release and not during.
  const expectedZip = `extension-chrome-v${pkg.version}.zip`;
  const distEntries = await readdir(path.join(root, "dist"));
  if (!distEntries.includes(expectedZip)) {
    warnings.push(`dist/${expectedZip} not yet produced (run npm run build first)`);
  }
}

async function checkSourcePolicy() {
  const files = await listFiles(path.join(root, "src"), ".ts");
  // Without this the whole source policy -- the innerHTML ban, the keyboard-shortcut ban, the
  // backdrop-filter ban -- passes by finding nothing to check. A gate that cannot see its input
  // reports success, which is the worst answer it can give. The floor is well under the real
  // count so ordinary growth or pruning never trips it; only a broken walk does.
  if (files.length < 50) {
    failures.push(
      `source policy scanned only ${files.length} files under src/, which is too few to be real; ` +
        "the walk is broken and every source-policy check below it would pass vacuously"
    );
    return;
  }
  for (const file of files) {
    const rel = path.relative(root, file);
    if (rel.endsWith(path.join("platform", "trusted-types.ts"))) continue;
    const text = await readFile(file, "utf8");
    if (/innerHTML|insertAdjacentHTML/.test(text)) {
      failures.push(`${rel}: HTML injection sink — use TrustedTypes helper`);
    }
    if (/keydown|keyup|keypress/.test(text) && !isScopedKeyboardInteraction(rel, text)) {
      failures.push(`${rel}: keyboard shortcut handler detected — only scoped dialog/menu navigation is allowed`);
    }
    if (/backdrop-filter/.test(text)) {
      failures.push(`${rel}: backdrop-filter detected — banned for content scripts`);
    }
  }
}

async function checkSourceExportReferences() {
  const graph = await sourceExportReferences(root);
  // Same reasoning as the source-policy floor above: a broken walk finds no exports, reports no
  // unreferenced ones, and passes. The floors sit well under the real counts so ordinary pruning
  // never trips them.
  if (graph.sourceFileCount < 50 || graph.exportCount < 200) {
    failures.push(
      `export reference scan saw only ${graph.exportCount} exports across ${graph.sourceFileCount} ` +
        "source files, which is too few to be real; the walk is broken and the check would pass vacuously"
    );
    return;
  }
  // A form the scan cannot check by name is not a form it may silently pass over.
  for (const entry of graph.refused) {
    failures.push(`${entry.file}:${entry.line + 1}: ${entry.reason}, so this gate cannot check it`);
  }
  for (const entry of graph.unreferenced) {
    const reason = ALLOWED_UNREFERENCED_EXPORTS.get(`${entry.file}:${entry.name}`);
    if (typeof reason === "string" && reason.trim().length >= ALLOWLIST_REASON_MIN_LENGTH) continue;
    if (reason !== undefined) {
      failures.push(
        `${entry.file}:${entry.name} is allowlisted with no real reason; say why the export stays`
      );
      continue;
    }
    failures.push(
      `${entry.file}:${entry.line + 1}: exported ${entry.name} is referenced from nowhere in ` +
        "src/, tests/, or tools/ — delete it, wire it up, or allowlist it with a reason"
    );
  }
  for (const key of ALLOWED_UNREFERENCED_EXPORTS.keys()) {
    const [file, name] = key.split(":");
    if (!graph.unreferenced.some((entry) => entry.file === file && entry.name === name)) {
      failures.push(`${key} is allowlisted as unreferenced but now has a reference; remove the allowlist entry`);
    }
  }
}

function isScopedKeyboardInteraction(relative, text) {
  if (relative === path.join("src", "features", "layout", "timeline-position.ts")) {
    // This is user-intent detection, not a command. Native scrolling keys only cancel a bounded
    // Back-navigation restore, and the handler neither consumes the event nor invokes an action.
    return /const scrollKeys = new Set\(\[[\s\S]*"PageUp"[\s\S]*"PageDown"[\s\S]*"Home"[\s\S]*"End"[\s\S]*\]\);/.test(text) &&
      /if \(scrollKeys\.has\(event\.code\) \|\| scrollKeys\.has\(event\.key\)\) registerUserIntent\(event\);/.test(text) &&
      !/preventDefault\(|stopPropagation\(|location\s*=|\.click\(\)/.test(text);
  }
  if (relative === path.join("src", "features", "account-cleanup", "dom.ts")) {
    // Nothing here listens for keys. When X reuses a row, the button that opened its menu is gone,
    // so cleanup closes X's own menu the way X does: one Escape keydown sent to that menu.
    return /menu\.dispatchEvent\(new KeyboardEventType\("keydown", \{ key: "Escape", code: "Escape"/.test(text) &&
      !/addEventListener\(\s*["']key(?:down|up|press)["']|\.onkey(?:down|up|press)\s*=/.test(text);
  }
  const allowed = new Set([
    path.join("src", "ui", "control-center.ts"),
    path.join("src", "features", "ai", "command-menu.ts"),
    path.join("src", "features", "composer", "composer-snippets.ts"),
    path.join("src", "features", "library", "user-notes.ts")
  ]);
  if (!allowed.has(relative)) return false;
  return /\.key\s*(?:===|!==)\s*["'](?:Escape|Tab|Arrow(?:Up|Down|Left|Right)|Home|End|Enter|\s)["']/.test(text);
}

async function checkDependencyPolicy() {
  for (const [name, version] of Object.entries(pkg.devDependencies ?? {})) {
    if (/^[~^*]/.test(version)) {
      failures.push(`devDependency ${name} must be pinned to an exact version (saw ${version})`);
    }
  }
  if (Object.keys(pkg.dependencies ?? {}).length > 0) {
    warnings.push("runtime dependencies present — confirm they are reviewed for the MV3 supply-chain audit");
  }
}



async function checkReleaseMetadata() {
  const required = [
    ["README.md", "shields.io/badge/version-" + pkg.version + "-"],
    ["ROADMAP.md", "Version: " + String.fromCharCode(96) + pkg.version + String.fromCharCode(96)],
    ["CHANGELOG.md", "## " + pkg.version + " ("]
  ];
  const optional = [["CLAUDE.md", "**Current version:** " + pkg.version]];
  const contents = new Map();

  for (const [relative, expected] of [...required, ...optional]) {
    let text;
    try {
      text = await readFile(path.join(root, relative), "utf8");
    } catch (error) {
      if (optional.some(([candidate]) => candidate === relative) && error.code === "ENOENT") {
        continue;
      }
      failures.push(relative + ": release metadata is unreadable (" + error.message + ")");
      continue;
    }
    contents.set(relative, text);
    if (!text.includes(expected)) {
      failures.push(relative + ": does not advertise package version " + pkg.version);
    }
  }

  for (const relative of ["src/extension/manifest.chrome.json", "src/extension/manifest.firefox.json"]) {
    try {
      const manifest = JSON.parse(await readFile(path.join(root, relative), "utf8"));
      if (manifest.version !== pkg.version) {
        failures.push(relative + ": version (" + manifest.version + ") != package.json (" + pkg.version + ")");
      }
    } catch (error) {
      failures.push(relative + ": source manifest is unreadable (" + error.message + ")");
    }
  }

  const readme = contents.get("README.md") ?? "";
  if (/\*\*Sensitive content\*\*\s*[—-]/i.test(readme)) {
    failures.push("README.md: removed Sensitive content control is still advertised");
  }
  if (/insertion(?: into[^)]*)? lands? in a later release|insertion landing in a later release/i.test(readme)) {
    failures.push("README.md: shipped composer insertion is still described as future work");
  }
  if (/v1\.5\.0 closes the .*batch/i.test(readme)) {
    failures.push("README.md: roadmap paragraph still claims v1.5.0 is current");
  }

  const panel = await readFile(path.join(root, "src/ui/control-center.ts"), "utf8");
  if (/insertion landing in a later release/i.test(panel)) {
    failures.push("src/ui/control-center.ts: composer insertion is still described as future work");
  }
  if (!panel.includes("__AVIARY_VERSION__") || !panel.includes("av-version")) {
    failures.push("src/ui/control-center.ts: Control Center version stamp contract is missing");
  }
  const userscript = await readFile(path.join(root, "dist", "aviary.user.js"), "utf8");
  if (!userscript.includes("AVIARY_VERSION") || !userscript.includes('"' + pkg.version + '"')) {
    failures.push("dist/aviary.user.js: Control Center/build version stamp " + pkg.version + " is missing");
  }
}


async function checkDeliverySize() {
  const sizes = [];
  for (const budget of DELIVERY_BUDGETS) {
    const target = path.join(root, "dist", budget.file);
    let bytes;
    try {
      bytes = (await stat(target)).size;
    } catch {
      failures.push(`dist/${budget.file}: missing, so its size budget cannot be checked`);
      continue;
    }
    sizes.push(`${budget.file} ${formatBytes(bytes)}`);
    if (bytes > budget.maxBytes) {
      failures.push(
        `dist/${budget.file} is ${formatBytes(bytes)}, over its ${formatBytes(budget.maxBytes)} budget. ` +
          "Shrink it, or raise the budget in tools/preflight.mjs and say why."
      );
    }
  }
  if (sizes.length > 0) {
    console.log(`Delivery size: ${sizes.join(" · ")}`);
  }
}

/**
 * The published source archive is read back, not trusted to the rule that wrote it.
 *
 * v1.48.1 shipped `CLAUDE.md` and `tools/i18n-manifest.json` inside it, because the build's file
 * walk skipped a fixed list of directories and never consulted `.gitignore`. The build filters on
 * git's answer now, so this gate exists to catch the next way that goes wrong: a stale archive, an
 * edit to the walk, or a newly ignored file nobody thought about. Reading the bytes that would be
 * published is the only check that can see all three.
 */
async function checkSourceArchiveContents() {
  const relative = `dist/aviary-source-v${pkg.version}.zip`;
  let names;
  try {
    names = zipEntryNames(new Uint8Array(await readFile(path.join(root, relative))));
  } catch (error) {
    failures.push(`${relative}: its entries cannot be read (${error.message})`);
    return;
  }

  // The declared floor is checked first, and without git, so the paths that are never source stay
  // refused even where the ignore rules cannot be read at all.
  for (const size of [...extensionIconSizes, 512]) {
    const icon = `src/extension/icons/icon-${size}.png`;
    if (!names.includes(icon)) failures.push(`${relative} is missing the build input ${icon}`);
  }
  for (const name of names.filter(isExcludedSourcePath)) {
    failures.push(
      `${relative} ships ${name}, which is never a checkout input. The archive is published; ` +
        "exclude it in the source walk in tools/build.mjs."
    );
  }

  const { checked, ignored } = ignoredPaths(root, names);
  if (!checked) {
    warnings.push(
      `${relative}: git could not report which paths it ignores, so only the declared floor was checked`
    );
    return;
  }
  for (const name of ignored.filter((name) => !isExcludedSourcePath(name))) {
    failures.push(
      `${relative} ships ${name}, which git ignores. The archive is published, so it carries ` +
        "checkout inputs only. Exclude it in the source walk in tools/build.mjs."
    );
  }
}

async function checkArtifactManifests() {
  const expectedSource = await sourceFingerprint(root);
  const targets = [
    ["extension-chrome", path.join(root, "dist", "extension-chrome")],
    ["extension-firefox", path.join(root, "dist", "extension-firefox")],
    ["userscript", path.join(root, "dist")]
  ];

  for (const [target, directory] of targets) {
    const infoPath = path.join(directory, "build-info.json");
    let info;
    try {
      info = JSON.parse(await readFile(infoPath, "utf8"));
    } catch (error) {
      failures.push(`${target}: build-info.json is missing or unreadable (${error.message})`);
      continue;
    }
    if (info.format !== 1 || info.product !== "Aviary" || info.target !== target) {
      failures.push(`${target}: build-info.json identity does not match the shipped target`);
    }
    if (info.version !== pkg.version) {
      failures.push(`${target}: build-info.json version (${info.version}) != package.json (${pkg.version})`);
    }
    if (info.sourceFingerprint !== expectedSource) {
      failures.push(`${target}: build-info.json source fingerprint is stale`);
    }
    const actual = {};
    for (const relative of Object.keys(info.artifacts ?? {}).sort()) {
      try {
        actual[relative] = await fileDigest(path.join(directory, relative));
      } catch (error) {
        failures.push(`${target}: build artifact missing: ${relative} (${error.message})`);
      }
    }
    if (JSON.stringify(actual) !== JSON.stringify(info.artifacts ?? {})) {
      failures.push(`${target}: build artifact digest does not match build-info.json`);
    }
  }
}

function formatBytes(bytes) {
  return bytes >= 1_000_000
    ? `${(bytes / 1_000_000).toFixed(2)} MB`
    : `${(bytes / 1_000).toFixed(1)} kB`;
}

async function listFiles(directory, suffix) {
  const entries = await readdir(directory, { withFileTypes: true });
  const results = [];
  for (const entry of entries) {
    const next = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await listFiles(next, suffix)));
    } else if (entry.name.endsWith(suffix)) {
      results.push(next);
    }
  }
  return results;
}
