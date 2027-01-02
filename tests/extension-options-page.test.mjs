import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

/**
 * The options page, driven rather than read.
 *
 * `assert.match(controller, /permissions\.request\(/)` says the identifier appears somewhere in
 * the file. It cannot tell whether the grant button is wired to it, whether the card's state
 * label follows the answer, or whether a dismissed request is reported as a grant. This mounts
 * the shipped `options.html`, loads the compiled controller against a stubbed `chrome`, and
 * clicks the buttons.
 *
 * The static bans on the page itself — no inline script, no inline handler, no network call —
 * stay where they are, in tests/source-contracts.test.mjs, because a ban is the one claim a
 * source scan states exactly.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

let browser;
let context;
let page;
let temp;
let bundlePath;
let optionsHtml;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-options-"));
  bundlePath = path.join(temp, "options.js");
  await build({
    entryPoints: [path.join(root, "src/entrypoints/extension-options.ts")],
    outfile: bundlePath,
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2022",
    logLevel: "silent"
  });
  optionsHtml = await readFile(path.join(root, "src/extension/options.html"), "utf8");
  const optionsCss = await readFile(path.join(root, "src/extension/options.css"), "utf8");
  // Both are loaded by relative path, which resolves to nothing under `setContent`. The script is
  // injected explicitly after the chrome stub is in place; the stylesheet is inlined, because
  // dropping it would leave every layout assertion measuring an unstyled document.
  optionsHtml = optionsHtml
    .replace(/<script[^>]*src="options\.js"[^>]*>\s*<\/script>/i, "")
    .replace(/<link[^>]*href="options\.css"[^>]*>/i, `<style>${optionsCss}</style>`);
  await writeFile(path.join(temp, "options.html"), optionsHtml, "utf8");

  browser = await chromium.launch({ headless: true });
  context = await browser.newContext({ viewport: { width: 900, height: 900 } });
  page = await context.newPage();
});

after(async () => {
  await context?.close();
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

/**
 * Loads the page with a permissions stub whose answers the test controls, and records every call
 * the controller makes.
 */
async function mountOptions({ granted = [], grantOutcome = true, persistedDiagnostics = undefined, backgroundDiagnostics = [], hosts = undefined } = {}) {
  await page.setContent(optionsHtml);
  await page.evaluate(
    ({ initial, outcome, persisted, background, requiredHosts }) => {
      const held = window.__held = new Set(initial);
      const lockRosters = new Map();
      window.__calls = { request: [], remove: [], contains: [] };
      const key = (request) => JSON.stringify(request.permissions ?? request.origins);
      globalThis.chrome = {
        runtime: {
          id: "options-test",
          getManifest: () => ({ version: "9.9.9", host_permissions: requiredHosts }),
          async sendMessage(message) {
            if (message?.type === "AVIARY_STORAGE_LOCK_REGISTER") {
              const prefix = String(message.prefix ?? "");
              const entries = new Map(lockRosters.get(prefix) ?? []);
              if (message.operation === "entries") {
                return { ok: true, entries: [...entries.entries()] };
              }
              if (message.operation === "remove") entries.delete(message.key);
              else entries.set(message.key, message.value);
              if (entries.size === 0) lockRosters.delete(prefix);
              else lockRosters.set(prefix, [...entries.entries()]);
              return { ok: true };
            }
            if (message?.type === "AVIARY_STORAGE_FENCE") {
              return {
                ok: true,
                result: message.fence ?? {
                  version: 1,
                  name: String(message.name ?? "aviary.test"),
                  owner: "options-test",
                  generation: 1,
                  expiresAt: Date.now() + 60_000
                }
              };
            }
            if (message?.type === "AVIARY_DURABLE_STORAGE" && message.operation === "read") {
              if (String(message.key).endsWith(".diagnostics.v1") && persisted !== undefined) {
                return { ok: true, result: { found: true, removed: false, value: persisted } };
              }
              return { ok: true, result: { found: false, removed: false } };
            }
            if (message?.type === "AVIARY_BACKGROUND_DIAGNOSTICS") {
              return { ok: true, events: background };
            }
            return { ok: true };
          }
        },
        storage: {
          local: {
            async get() { return {}; },
            async set() {},
            async remove() {}
          }
        },
        permissions: {
          onAdded: { addListener: (listener) => { (window.__added ??= []).push(listener); } },
          onRemoved: { addListener: (listener) => { (window.__removed ??= []).push(listener); } },
          async contains(request) {
            window.__calls.contains.push(request);
            return held.has(key(request));
          },
          async request(request) {
            window.__calls.request.push(request);
            if (outcome) {
              held.add(key(request));
              // Host access is asked about one origin at a time too.
              for (const origin of request.origins ?? []) held.add(JSON.stringify([origin]));
            }
            return outcome;
          },
          async remove(request) {
            window.__calls.remove.push(request);
            return held.delete(key(request));
          }
        }
      };
    },
    { initial: granted, outcome: grantOutcome, persisted: persistedDiagnostics, background: backgroundDiagnostics, requiredHosts: hosts }
  );
  await page.addScriptTag({ path: bundlePath });
  await page.waitForTimeout(60);
}

const cardState = (id) =>
  page.evaluate((stateId) => {
    const state = document.getElementById(stateId);
    return {
      text: state?.textContent?.trim() ?? null,
      granted: state?.dataset.granted ?? null,
      busy: state?.getAttribute("aria-busy") ?? null
    };
  }, id);

test("each card reports what the browser currently holds, without being asked to change it", async () => {
  await mountOptions({ granted: ['["downloads"]'] });

  const downloads = await cardState("downloads-state");
  const media = await cardState("media-state");
  const calls = await page.evaluate(() => window.__calls);

  assert.equal(downloads.granted, "true", "a held permission must read as held");
  assert.equal(media.granted, "false");
  assert.equal(downloads.busy, "false", "the checking state must resolve");
  assert.deepEqual(calls.request, [], "reading the page must not request anything");
  assert.deepEqual(calls.remove, []);
  assert.ok(calls.contains.length >= 2, "every card must be queried");
});

test("granting asks the browser for exactly that permission and follows its answer", async () => {
  await mountOptions();

  await page.click("#downloads-grant");
  await page.waitForTimeout(60);

  const calls = await page.evaluate(() => window.__calls);
  const state = await cardState("downloads-state");
  const buttons = await page.evaluate(() => ({
    grant: document.getElementById("downloads-grant").disabled,
    revoke: document.getElementById("downloads-revoke").disabled
  }));

  assert.deepEqual(calls.request, [{ permissions: ["downloads"] }], "one request, for the named permission");
  assert.equal(state.granted, "true");
  assert.equal(buttons.grant, true, "a held permission cannot be granted again");
  assert.equal(buttons.revoke, false, "and must be revocable");
});

test("a dismissed request is reported as nothing changed, not as a grant", async () => {
  await mountOptions({ grantOutcome: false });

  await page.click("#downloads-grant");
  await page.waitForTimeout(60);

  const state = await cardState("downloads-state");
  const status = await page.evaluate(() => document.getElementById("status").textContent);

  assert.equal(state.granted, "false", "dismissing the browser prompt must leave the card ungranted");
  assert.match(status, /dismissed|nothing changed/i, "and must say so rather than claiming success");
});

test("revoking gives the permission back and re-enables the grant button", async () => {
  await mountOptions({ granted: ['["downloads"]'] });

  await page.click("#downloads-revoke");
  await page.waitForTimeout(60);

  const calls = await page.evaluate(() => window.__calls);
  const state = await cardState("downloads-state");
  const buttons = await page.evaluate(() => ({
    grant: document.getElementById("downloads-grant").disabled,
    revoke: document.getElementById("downloads-revoke").disabled
  }));

  assert.deepEqual(calls.remove, [{ permissions: ["downloads"] }]);
  assert.equal(state.granted, "false");
  assert.equal(buttons.grant, false, "a revoked permission must be grantable again");
  assert.equal(buttons.revoke, true);
});

test("a permission changed on the browser's own page is shown here too", async () => {
  await mountOptions();
  const name = await page.evaluate(async () => {
    const held = [];
    const { contains } = chrome.permissions;
    chrome.permissions.contains = async (request) => {
      held.push(JSON.stringify(request.permissions ?? request.origins));
      return contains(request);
    };
    for (const listener of window.__added) listener();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const downloads = held.find((key) => key.includes("downloads"));
    window.__held.add(downloads);
    for (const listener of window.__added) listener();
    return downloads;
  });
  await page.waitForFunction(() => document.getElementById("downloads-state").dataset.granted === "true");
  assert.equal(await page.locator("#downloads-grant").isDisabled(), true);
  await page.evaluate((key) => {
    window.__held.delete(key);
    for (const listener of window.__removed) listener();
  }, name);
  await page.waitForFunction(() => document.getElementById("downloads-state").dataset.granted === "false");
  assert.equal(await page.locator("#downloads-grant").isDisabled(), false);
});

test("the helper card asks for loopback host access and nothing else", async () => {
  await mountOptions();
  await page.click("#helper-grant");
  await page.waitForTimeout(40);
  const calls = await page.evaluate(() => window.__calls);
  assert.deepEqual(calls.request, [{ origins: ["http://127.0.0.1/*", "http://localhost/*"] }]);
  const state = await cardState("helper-state");
  assert.equal(state.granted, "true");
  assert.equal(await cardState("downloads-state").then((entry) => entry.granted), "false", "one card never grants another");
});

test("the helper card stops asking for access once it has it", async () => {
  await page.evaluate(() => Object.defineProperty(navigator, "permissions", {
    configurable: true,
    value: { query: async () => ({ state: "prompt" }) }
  }));
  try {
    await mountOptions();
    const note = page.locator("#loopback-network-state");
    await note.waitFor({ state: "visible" });
    assert.match(await note.textContent(), /Grant helper access below/);
    await page.click("#helper-grant");
    await note.waitFor({ state: "hidden" });
    await page.click("#helper-revoke");
    await note.waitFor({ state: "visible" });
  } finally {
    await page.evaluate(() => delete navigator.permissions);
  }
});

test("the version card asks for GitHub's file host and nothing else", async () => {
  await mountOptions();
  await page.click("#update-grant");
  await page.waitForFunction(() => document.getElementById("update-state").dataset.granted === "true");
  assert.deepEqual(await page.evaluate(() => window.__calls.request), [{ origins: ["https://raw.githubusercontent.com/*"] }]);
  assert.equal((await cardState("helper-state")).granted, "false", "one card never grants another");
});

test("the health summary counts what is actually held", async () => {
  await mountOptions();
  const empty = await page.evaluate(() => document.getElementById("granted-count").textContent);

  await page.click("#downloads-grant");
  await page.waitForTimeout(60);
  const afterGrant = await page.evaluate(() => ({
    count: document.getElementById("granted-count").textContent,
    message: document.getElementById("health-message").textContent
  }));

  assert.equal(empty, "0");
  assert.equal(afterGrant.count, "1");
  assert.match(afterGrant.message, /Media saves through the browser/);
});

test("a browser without the permissions API says so instead of failing silently", async () => {
  await page.setContent(optionsHtml);
  await page.evaluate(() => {
    globalThis.chrome = { runtime: { getManifest: () => ({ version: "9.9.9" }) } };
  });
  await page.addScriptTag({ path: bundlePath });
  await page.waitForTimeout(60);

  await page.click("#downloads-grant");
  await page.waitForTimeout(30);
  const status = await page.evaluate(() => document.getElementById("status").textContent);

  assert.match(status, /permissions API/i);
});

test("withheld X access shows the warning with one grant button, and granting clears it", async () => {
  const hosts = ["https://x.com/*", "https://twitter.com/*", "https://pro.x.com/*", "https://api.x.com/*"];
  const one = (origin) => JSON.stringify([origin]);
  const warning = () =>
    page.evaluate(() => ({
      shown: !document.getElementById("host-access-warning").hidden,
      grant: document.getElementById("host-access-grant") !== null,
      chips: [...document.querySelectorAll("#host-access-missing code")].map((chip) => chip.textContent)
    }));

  await mountOptions({ hosts, granted: hosts.map(one) });
  assert.deepEqual(await warning(), { shown: false, grant: true, chips: [] }, "every host granted");

  await mountOptions({ hosts, granted: hosts.filter((host) => host !== "https://api.x.com/*").map(one) });
  assert.deepEqual(await warning(), { shown: true, grant: true, chips: ["api.x.com"] }, "api.x.com alone");

  await mountOptions({ hosts, granted: hosts.filter((host) => host !== "https://x.com/*").map(one) });
  assert.deepEqual((await warning()).chips, ["x.com"]);
  await page.click("#host-access-grant");
  await page.waitForTimeout(60);
  const calls = await page.evaluate(() => window.__calls.request);
  assert.deepEqual(calls, [{ origins: hosts }], "one request, for every required host");
  assert.equal((await warning()).shown, false, "granting clears the warning");
  assert.equal(await page.evaluate(() => document.getElementById("status").dataset.tone), "success");
});

test("the page shows the build it is part of", async () => {
  await mountOptions();
  const version = await page.evaluate(() => document.getElementById("version").textContent);
  assert.equal(version, "v9.9.9", "the version comes from the manifest, not from a hardcoded string");
});

test("a permission card announces its own state change to assistive technology", async () => {
  await mountOptions();

  const wiring = await page.evaluate(() => {
    const state = document.getElementById("downloads-state");
    const grant = document.getElementById("downloads-grant");
    const card = document.getElementById("downloads-card");
    return {
      live: state.getAttribute("aria-live"),
      atomic: state.getAttribute("aria-atomic"),
      describedBy: grant.getAttribute("aria-describedby"),
      describedByExists: Boolean(document.getElementById(grant.getAttribute("aria-describedby"))),
      priority: card.dataset.priority
    };
  });

  // The state label is the only thing that changes when a grant resolves; if it is not a live
  // region, a screen-reader user gets no confirmation that anything happened.
  assert.equal(wiring.live, "polite");
  assert.equal(wiring.atomic, "true");
  assert.equal(wiring.describedByExists, true, `aria-describedby points at ${wiring.describedBy}, which is not there`);
  assert.equal(wiring.priority, "recommended", "downloads is the card that makes media saving work");
});

test("the card marks itself busy while a grant is in flight, and clears it after", async () => {
  await page.setContent(optionsHtml);
  await page.evaluate(() => {
    window.__resolve = null;
    globalThis.chrome = {
      runtime: { getManifest: () => ({ version: "9.9.9" }) },
      permissions: {
        async contains() { return false; },
        request() {
          // Held open so the in-flight state is observable rather than a frame that never lands.
          return new Promise((resolve) => { window.__resolve = resolve; });
        },
        async remove() { return true; }
      }
    };
  });
  await page.addScriptTag({ path: bundlePath });
  await page.waitForTimeout(60);

  await page.click("#downloads-grant");
  await page.waitForTimeout(30);
  const during = await cardState("downloads-state");

  await page.evaluate(() => window.__resolve(true));
  await page.waitForTimeout(60);
  const settled = await cardState("downloads-state");

  assert.equal(during.busy, "true", "an in-flight request must be announced as busy");
  assert.equal(settled.busy, "false", "and must stop being busy once it resolves");
});

test("a narrow window stacks the permission cards instead of clipping them", async () => {
  await page.setViewportSize({ width: 420, height: 900 });
  try {
    await mountOptions();
    const layout = await page.evaluate(() => {
      const card = document.querySelector(".permission-row");
      const style = getComputedStyle(card);
      return {
        columns: style.gridTemplateColumns.split(" ").length,
        overflows: document.documentElement.scrollWidth > window.innerWidth + 1,
        buttonWidth: document.getElementById("downloads-grant").getBoundingClientRect().width
      };
    });

    assert.equal(layout.columns, 1, `a 420px window lays a card out in ${layout.columns} columns`);
    assert.equal(layout.overflows, false, "the page must not scroll sideways");
    assert.ok(layout.buttonWidth > 0, "the grant button must still be on screen");
  } finally {
    await page.setViewportSize({ width: 900, height: 900 });
  }
});

test("a scrollbar takes its width from both sides of the page, not only the right", async () => {
  try {
    for (const width of [1400, 1000, 800, 420]) {
      await page.setViewportSize({ width, height: 900 });
      await mountOptions();
      const sides = await page.evaluate(() => {
        // Headless Chromium draws no scrollbars, so the page itself gives up the room one takes.
        document.documentElement.style.width = `${innerWidth - 15}px`;
        const page = document.body.getBoundingClientRect();
        const shell = document.querySelector(".shell").getBoundingClientRect();
        const bar = getComputedStyle(document.querySelector(".topbar"));
        return { page: page.width, left: shell.left - page.left, right: page.right - shell.right, bar: parseFloat(bar.paddingLeft) };
      });
      assert.equal(sides.page, width - 15, "the page made room");
      assert.ok(Math.abs(sides.left - sides.right) <= 1, `${width}px: ${sides.left} on the left, ${sides.right} on the right`);
      if (width > 900) assert.ok(Math.abs(sides.bar - sides.left) <= 1, `${width}px: the name bar lines up with the page`);
    }
  } finally {
    await page.setViewportSize({ width: 900, height: 900 });
  }
});

test("the permissions page uses one flat hierarchy with a clear download action", async () => {
  await mountOptions();
  const styles = await page.evaluate(() => {
    const list = getComputedStyle(document.querySelector(".permission-list"));
    const row = getComputedStyle(document.querySelector(".permission-row"));
    const secondRow = getComputedStyle(document.querySelectorAll(".permission-row")[1]);
    const state = getComputedStyle(document.querySelector(".state"));
    const description = getComputedStyle(document.querySelector(".card-copy > p"));
    const primary = getComputedStyle(document.getElementById("downloads-grant"));
    const topbar = document.querySelector(".topbar").getBoundingClientRect();
    return {
      listBorder: list.borderTopWidth,
      rowSideBorder: row.borderLeftWidth,
      rowDivider: secondRow.borderTopWidth,
      rowRadius: row.borderRadius,
      stateBorder: state.borderTopWidth,
      descriptionSize: Number.parseFloat(description.fontSize),
      primaryBackground: primary.backgroundColor,
      otherGrantBackgrounds: [...document.querySelectorAll(".permission-row .actions button:not(.ghost)")]
        .filter((button) => button.id !== "downloads-grant")
        .map((button) => [button.id, getComputedStyle(button).backgroundColor]),
      topbarHeight: topbar.height
    };
  });

  assert.equal(styles.listBorder, "0px");
  assert.equal(styles.rowSideBorder, "0px");
  assert.equal(styles.rowDivider, "1px");
  assert.equal(styles.rowRadius, "0px");
  assert.equal(styles.stateBorder, "0px");
  assert.ok(styles.descriptionSize >= 14, `permission copy is only ${styles.descriptionSize}px`);
  assert.notEqual(styles.primaryBackground, "rgba(0, 0, 0, 0)");
  // Download access is the one recommended grant; every other card offers a secondary button.
  assert.ok(styles.otherGrantBackgrounds.length >= 2, "the other grant buttons were not found");
  for (const [id, background] of styles.otherGrantBackgrounds) {
    assert.equal(background, "rgba(0, 0, 0, 0)", `#${id} competes with the download action`);
  }
  assert.ok(styles.topbarHeight <= 64, `the options header is ${styles.topbarHeight}px tall`);
});

test("each card explains its own grant rather than borrowing the other's", async () => {
  const messages = {};
  for (const card of ["downloads", "media", "helper"]) {
    await mountOptions();
    await page.click(`#${card}-grant`);
    await page.waitForFunction(
      () => Boolean(document.getElementById("status")?.textContent?.trim()),
      null,
      { timeout: 2_000 }
    );
    messages[card] = await page.evaluate(() => document.getElementById("status").textContent);
  }

  // Host access has nothing to do with "media saves through the browser"; both cards used to
  // report the same sentence, so granting the wrong one looked like it had worked.
  assert.match(messages.downloads, /Media saves through the browser/);
  assert.match(messages.media, /full-size media directly/);
  assert.match(messages.helper, /local helper/);
  assert.equal(new Set(Object.values(messages)).size, 3, "no two grants may share one message");
});

test("support diagnostics copy a merged redacted report after a worker restart", async () => {
  const pageAt = new Date().toISOString();
  const workerAt = new Date(Date.now() + 1).toISOString();
  await mountOptions({
    persistedDiagnostics: {
      version: 2,
      events: [
        {
          at: pageAt,
          level: "error",
          message: "SECRET-PAGE-EXCEPTION https://x.com/private/status/123",
          reason: "SECRET-PAGE-REASON",
          detailKeys: ["url"]
        }
      ]
    },
    backgroundDiagnostics: [
      {
        operation: "download-fallback",
        severity: "error",
        at: workerAt,
        filename: "SECRET-FILENAME.mp4",
        provider: "SECRET-PROVIDER"
      }
    ]
  });
  await page.evaluate(() => {
    window.__clipboard = "";
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text) => { window.__clipboard = text; } }
    });
  });

  await page.click("#diagnostics-copy");
  await page.waitForFunction(
    () =>
      /Diagnostics copied/i.test(document.getElementById("diagnostics-status")?.textContent ?? "") &&
      Boolean(window.__clipboard),
    null,
    { timeout: 2_000 }
  );
  const result = await page.evaluate(() => ({
    status: document.getElementById("diagnostics-status").textContent,
    report: window.__clipboard
  }));

  assert.match(result.status, /Diagnostics copied/i);
  const report = JSON.parse(result.report);
  assert.equal(report.surface, "extension-options");
  assert.equal(report.events.length, 1);
  assert.equal(report.background.length, 1);
  assert.match(report.events[0].messageId, /^diagnostic\./);
  assert.deepEqual(Object.keys(report.events[0]).sort(), ["at", "detailKeys", "level", "messageId"]);
  assert.deepEqual(Object.keys(report.background[0]).sort(), ["at", "operation", "severity"]);
  for (const secret of [
    "SECRET-PAGE-EXCEPTION",
    "SECRET-PAGE-REASON",
    "private/status/123",
    "SECRET-FILENAME.mp4",
    "SECRET-PROVIDER"
  ]) {
    assert.equal(result.report.includes(secret), false, `clipboard report leaked ${secret}`);
  }
});

test("options page privacy copy discloses X media fetches and everything else that can be turned on", async () => {
  await mountOptions({ granted: [] });
  const copy = await page.evaluate(() => ({
    lede: document.querySelector(".intro .lede")?.textContent?.replace(/\s+/g, " ").trim() ?? "",
    privacyNote: document.querySelector(".privacy-note")?.textContent?.replace(/\s+/g, " ").trim() ?? ""
  }));

  assert.equal(copy.lede.includes("Nothing leaves your browser."), false);
  assert.equal(copy.privacyNote.includes("Nothing leaves your browser."), false);
  // The disclosure used to be said twice, word for word. It lives in the note now.
  assert.match(copy.privacyNote, /Media downloads come straight from X's servers/i);
  // The version check isn't an integration, and it contacts GitHub once it's on.
  assert.match(copy.privacyNote, /Nothing is sent anywhere else unless you turn on a feature that needs it/i);
  assert.match(copy.lede, /one lets Aviary look for new versions/i);
});

test("F553: options loopback status distinguishes extension-origin status from x.com site permissions", async () => {
  const probe = async (state) => {
    await page.setContent(optionsHtml);
    await page.evaluate((permState) => {
      Object.defineProperty(navigator, "permissions", {
        configurable: true,
        value: {
          query: async (desc) => ({ state: desc?.name === "loopback-network" ? permState : "granted" })
        }
      });
      globalThis.chrome = {
        runtime: {
          id: "f553-test",
          getManifest: () => ({ version: "1.56.1" }),
          async sendMessage() { return { ok: true, events: [], result: { found: false, removed: false } }; }
        },
        storage: { local: { async get() { return {}; }, async set() {}, async remove() {} } },
        permissions: {
          async contains() { return false; },
          async request() { return false; },
          async remove() { return false; }
        }
      };
    }, state);
    await page.addScriptTag({ path: bundlePath });
    await page.waitForTimeout(80);
    return page.evaluate(() => {
      const note = document.getElementById("loopback-network-state");
      return {
        hidden: note?.hidden ?? true,
        state: note?.dataset.loopbackState ?? null,
        text: note?.textContent?.trim() ?? ""
      };
    });
  };

  const denied = await probe("denied");
  assert.equal(denied.hidden, false);
  assert.equal(denied.state, "denied");
  assert.match(denied.text, /extension origin/i);
  assert.match(denied.text, /x\.com.*separately/i);

  const prompt = await probe("prompt");
  assert.equal(prompt.hidden, false);
  assert.equal(prompt.state, "prompt");
  assert.match(prompt.text, /extension origin/i);
  assert.match(prompt.text, /x\.com site permissions are managed separately/i);

  const installDoc = await readFile(path.join(root, "docs/INSTALL.md"), "utf8");
  assert.match(installDoc, /Chrome 142\+/);
  assert.match(installDoc, /Firefox Desktop 153\+/);
  assert.match(installDoc, /Firefox Android 160\+/);
});
