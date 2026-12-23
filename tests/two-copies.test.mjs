import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

let browser;
let context;
let page;
let cdp;
let temp;
let app;
let agent;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-two-copies-"));
  const entry = path.join(temp, "entry.ts");
  await writeFile(entry, `export { boot } from ${JSON.stringify(abs("src/main.ts"))};`, "utf8");
  const options = { bundle: true, format: "iife", platform: "browser", target: "es2022", logLevel: "silent", write: false };
  const [appBuild, agentBuild] = await Promise.all([
    build({ ...options, entryPoints: [entry], globalName: "Aviary" }),
    build({ ...options, entryPoints: [abs("src/entrypoints/extension-page.ts")] })
  ]);
  app = appBuild.outputFiles[0].text;
  agent = agentBuild.outputFiles[0].text;
  const fixture = await readFile(path.join(root, "tests/smoke/current-x-home.html"), "utf8");
  browser = await chromium.launch({ headless: true });
  context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.route("**/*", (route) => route.request().url() === "https://x.com/home"
    ? route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: fixture })
    : route.fulfill({ status: 204, body: "" }));
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

beforeEach(async () => {
  page = await context.newPage();
  cdp = await context.newCDPSession(page);
  await page.goto("https://x.com/home");
});

afterEach(() => page?.close());

/** A script world of its own, sharing only the page, the way each build really runs. */
async function openCopy(source) {
  const { frameTree } = await cdp.send("Page.getFrameTree");
  const { executionContextId } = await cdp.send("Page.createIsolatedWorld", {
    frameId: frameTree.frame.id,
    worldName: `${source}-${Math.random()}`
  });
  const run = async (expression, awaitPromise = true) => {
    const { result, exceptionDetails } = await cdp.send("Runtime.evaluate", {
      expression, contextId: executionContextId, awaitPromise, returnByValue: true
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  await run(`${app}\nglobalThis.Aviary = Aviary; undefined`);
  return {
    start: () => run(`globalThis.booted = Aviary.boot({ source: "${source}" }).then((app) => (globalThis.app = app, Boolean(app)))`),
    startWithoutWaiting: () => run(`void (globalThis.booted = Aviary.boot({ source: "${source}" }).then((app) => (globalThis.app = app, Boolean(app))))`, false),
    started: () => run("globalThis.booted"),
    stop: () => run("globalThis.app.destroy()")
  };
}

const look = () => page.evaluate(() => {
  const notices = [...document.querySelectorAll("#av-boot-notice")];
  return {
    attributes: [...document.documentElement.attributes].map((entry) => `${entry.name}=${entry.value}`).sort(),
    styles: document.querySelectorAll("style").length,
    panels: document.querySelectorAll("#av-control-center").length,
    notices: notices.map((host) => host.shadowRoot.querySelector(".body").textContent),
    roles: notices.map((host) => host.shadowRoot.querySelector(".card").getAttribute("role"))
  };
});

for (const [first, second, says] of [
  ["userscript", "extension", "The userscript started first, so the browser extension is off on this page."],
  ["extension", "userscript", "The browser extension started first, so the userscript is off on this page."]
]) {
  test(`the ${second} stops when the ${first} is already running`, async () => {
    const [one, two] = [await openCopy(first), await openCopy(second)];
    assert.equal(await one.start(), true);
    const alone = await look();
    assert.equal(alone.panels, 1);
    assert.deepEqual(alone.notices, []);

    // X can write the page's own element again after Aviary has started.
    await page.evaluate(() => {
      delete document.documentElement.dataset.avReady;
      delete document.documentElement.dataset.avSource;
    });
    assert.equal(await two.start(), false, "the second copy must not start");
    const both = await look();
    assert.deepEqual(
      both.attributes,
      alone.attributes.filter((entry) => !entry.startsWith("data-av-ready")),
      "and it must leave the page as it was"
    );
    assert.equal(both.styles, alone.styles);
    assert.equal(both.panels, 1);
    assert.equal(both.notices.length, 1);
    assert.ok(both.notices[0].includes(says), both.notices[0]);
    assert.deepEqual(both.roles, ["status"], "nothing went wrong, so it isn't an alert");

    assert.equal(await two.start(), false);
    assert.equal((await look()).notices.length, 1, "one notice, however often it's asked");
  });
}

test("two copies of the same build don't both start", async () => {
  assert.equal(await (await openCopy("userscript")).start(), true);
  assert.equal(await (await openCopy("userscript")).start(), false);
  assert.ok((await look()).notices[0].includes("Another copy of Aviary started first, so the userscript is off"));
});

test("a copy that starts while the other is still starting stops too", async () => {
  const [one, two] = [await openCopy("extension"), await openCopy("userscript")];
  await one.startWithoutWaiting();
  assert.equal(await two.start(), false);
  assert.equal(await one.started(), true);
  const { notices, panels } = await look();
  assert.equal(panels, 1);
  assert.match(notices[0], /^Aviary is already running hereThe browser extension started first/);
});

test("with the first one turned off, a reload starts the other", async () => {
  assert.equal(await (await openCopy("extension")).start(), true);
  assert.equal(await (await openCopy("userscript")).start(), false);
  await page.reload();
  assert.equal(await (await openCopy("userscript")).start(), true);
  const { notices, attributes } = await look();
  assert.deepEqual(notices, []);
  assert.ok(attributes.includes("data-av-source=userscript"));
});

test("a copy that shuts down lets another start", async () => {
  const [one, two] = [await openCopy("userscript"), await openCopy("extension")];
  await one.start();
  await one.stop();
  assert.equal(await two.start(), true);
});

test("what a copy that's gone left on the page doesn't stop its replacement", async () => {
  // Firefox puts a reloaded extension into open tabs. The old script is gone, its attributes aren't.
  await page.evaluate(() => Object.assign(document.documentElement.dataset, { avReady: "true", avSource: "extension" }));
  assert.equal(await (await openCopy("extension")).start(), true);
  assert.deepEqual((await look()).notices, []);
});

for (const [name, left, says] of [
  ["still starting", { avReady: "booting" }, "Another copy of Aviary started first"],
  ["running", { avReady: "true", avSource: "extension" }, "The browser extension started first"]
]) {
  test(`an older version that's ${name} is noticed without an answer`, async () => {
    await page.evaluate((value) => Object.assign(document.documentElement.dataset, value), left);
    assert.equal(await (await openCopy("userscript")).start(), false);
    assert.ok((await look()).notices[0].includes(says));
  });
}

test("an extension that stops takes its page script with it", async () => {
  await page.evaluate(() => {
    window.__fetch = window.fetch;
    window.__send = XMLHttpRequest.prototype.send;
  });
  await page.addScriptTag({ content: agent });
  assert.equal(await page.evaluate(() => window.fetch === window.__fetch), false, "the page script is in place");
  await (await openCopy("userscript")).start();
  assert.equal(await (await openCopy("extension")).start(), false);
  await page.waitForFunction(() => window.fetch === window.__fetch && XMLHttpRequest.prototype.send === window.__send, null, { timeout: 5_000 });
});
