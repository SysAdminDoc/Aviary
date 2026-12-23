import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";

/**
 * X's rebuilt client sends its usage and speed reports to two addresses the old patterns missed.
 *
 * It also keeps a report that failed and sends it again, and counts failures as an ad blocker. So a
 * refused report has to come back as delivered through every route the client can use.
 */

const REPORTS = [
  "https://x.com/i/api/1.1/flow/timeline.json",
  "https://api.x.com/1.1/flow/timeline.json",
  "https://x.com/i/api/1.1/graphql/viewer_context.json",
  "https://api.x.com/1.1/graphql/viewer_context.json",
  "https://x.com/i/api/1.1/jot/client_event.json"
];

let browser;
let page;
let dir;
let reached;

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "aviary-reports-"));
  const outfile = path.join(dir, "bundle.js");
  await build({
    stdin: {
      contents: `export * from "./src/page/page-agent.ts";
export { adBlockerNoticeFeature } from "./src/features/privacy/ad-blocker-notice.ts";
export { normalizeSettings } from "./src/platform/settings.ts";`,
      resolveDir: process.cwd(), loader: "ts"
    },
    bundle: true, format: "iife", globalName: "Aviary", outfile, platform: "browser", target: "es2022"
  });
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage();
  reached = [];
  // Everything is answered here. Nothing goes to X.
  await page.route("**/*", async (route) => {
    const request = route.request();
    if (request.resourceType() !== "document") reached.push(`${request.method()} ${request.url()}`);
    await route.fulfill({
      status: 200,
      headers: { "access-control-allow-origin": "https://x.com", "access-control-allow-credentials": "true" },
      contentType: request.resourceType() === "document" ? "text/html" : "application/json",
      body: request.resourceType() === "document" ? "<!doctype html><html lang=en><body><main id=main></main></body></html>" : "{\"posts\":[1]}"
    });
  });
  await page.goto("https://x.com/home");
  await page.addScriptTag({ path: outfile });
  await page.evaluate(() => {
    const nonce = "test-nonce-0123456789";
    window.start = (payload) => {
      window.stop?.();
      window.seen = [];
      window.stop = Aviary.installPageAgent(window, (event) => window.seen.push(event), { initialNonce: nonce });
      window.postMessage({ channel: Aviary.PAGE_CHANNEL, kind: "config", nonce, payload }, "*");
      return new Promise((resolve) => setTimeout(resolve, 50));
    };
    // The reading half of X's own request helper: a status of 0 or an error event is a failure.
    window.viaXhr = (method, url) => new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open(method, url);
      xhr.onload = () => {
        if (xhr.status === 0) { reject(new TypeError("Network request failed")); return; }
        const headers = new Headers();
        for (const line of xhr.getAllResponseHeaders().split("\r\n")) {
          const at = line.indexOf(":");
          if (at > 0) headers.append(line.slice(0, at).trim(), line.slice(at + 1).trim());
        }
        const empty = [101, 103, 204, 205, 304].includes(xhr.status);
        resolve(new Response(empty ? null : xhr.responseText, { status: xhr.status, statusText: xhr.statusText, headers }));
      };
      xhr.onerror = () => reject(new TypeError("Network request failed"));
      xhr.send(method === "POST" ? new URLSearchParams({ log: "[]" }) : undefined);
    });
    window.via = {
      xhr: window.viaXhr,
      fetch: (method, url) => fetch(url, { method, ...(method === "POST" ? { body: new URLSearchParams({ log: "[]" }) } : {}) }),
      request: (method, url) => fetch(new Request(url, { method, ...(method === "POST" ? { body: "log=[]" } : {}) }))
    };
    window.ask = async (how, method, url) => {
      const response = await window.via[how](method, url);
      return { ok: response.ok, body: await response.text() };
    };
  });
});

after(async () => {
  await browser?.close();
  await rm(dir, { recursive: true, force: true });
});

for (const how of ["xhr", "fetch", "request"]) {
  test(`a usage report looks delivered and never leaves (${how})`, async () => {
    await page.evaluate(() => window.start({ blockBeacons: true }));
    for (const url of REPORTS) {
      reached.length = 0;
      assert.deepEqual(await page.evaluate(([a, b]) => window.ask(a, "POST", b), [how, url]), { ok: true, body: "" }, url);
      assert.deepEqual(reached, [], url);
    }
    const categories = await page.evaluate(() => window.seen.filter((event) => event.kind === "blocked").map((event) => event.payload.category));
    assert.deepEqual(categories, REPORTS.map(() => "analytics"));
  });

  test(`reading from the same addresses still works (${how})`, async () => {
    await page.evaluate(() => window.start({ blockBeacons: true }));
    for (const url of REPORTS.slice(0, 4)) {
      assert.deepEqual(await page.evaluate(([a, b]) => window.ask(a, "GET", b), [how, url]), { ok: true, body: "{\"posts\":[1]}" }, url);
    }
  });

  test(`off, reports go out as X sent them (${how})`, async () => {
    await page.evaluate(() => window.start({ blockBeacons: false }));
    reached.length = 0;
    await page.evaluate(([a, b]) => window.ask(a, "POST", b), [how, REPORTS[0]]);
    assert.deepEqual(reached, [`POST ${REPORTS[0]}`]);
  });
}

test("a report sent as a beacon is accepted and stays here", async () => {
  await page.evaluate(() => window.start({ blockBeacons: true }));
  reached.length = 0;
  assert.equal(await page.evaluate((url) => navigator.sendBeacon(url, "log=[]"), REPORTS[1]), true);
  await page.waitForTimeout(50);
  assert.deepEqual(reached, []);
});

test("addresses that only look alike are left alone", async () => {
  await page.evaluate(() => window.start({ blockBeacons: true, blockAds: true }));
  for (const url of [
    "https://x.com/i/api/graphql/abc/HomeTimeline",
    "https://x.com/i/api/1.1/flow/viewer.json",
    "https://x.com/i/api/1.1/flow/timeline.json/more",
    "https://x.com/i/api/1.1/statuses/update.json",
    "https://api.x.com/1.1/onboarding/task.json"
  ]) {
    reached.length = 0;
    await page.evaluate((to) => window.ask("fetch", "POST", to), url);
    assert.deepEqual(reached, [`POST ${url}`]);
  }
});

test("X's ad logging call looks delivered on both of its addresses", async () => {
  await page.evaluate(() => window.start({ blockAds: true }));
  for (const url of ["https://x.com/i/api/1.1/promoted_content/log.json", "https://api.x.com/1.1/promoted_content/log.json"]) {
    reached.length = 0;
    assert.deepEqual(await page.evaluate((to) => window.ask("xhr", "POST", to), url), { ok: true, body: "" });
    assert.deepEqual(reached, []);
  }
});

/* The notice X shows in place of For You when it decides an ad blocker is on. */

const NOTICE = `<div><svg data-icon="icon-person-sparkle" aria-hidden="true"></svg><h2>Tu bloqueador</h2><p>…<button type="button">refresh</button></p></div>`;

async function visit({ settings, markup = NOTICE, surface = "home" }) {
  await page.evaluate(async ([given, html, where]) => {
    if (window.ctx) await Aviary.adBlockerNoticeFeature.destroy(window.ctx);
    document.getElementById("main").innerHTML = "";
    window.saves = [];
    window.applies = 0;
    window.ctx = {
      settings: Aviary.normalizeSettings({ privacy: given }),
      route: { surface: where },
      diagnostics: { info() {}, warn() {}, error() {} },
      async saveSettings() { window.saves.push({ ...window.ctx.settings.privacy }); },
      requestApply() { window.applies += 1; }
    };
    await Aviary.adBlockerNoticeFeature.init(window.ctx);
    const main = document.getElementById("main");
    main.innerHTML = html;
    await Aviary.adBlockerNoticeFeature.apply(window.ctx, document, [main.firstElementChild]);
    await Aviary.adBlockerNoticeFeature.apply(window.ctx, document);
  }, [settings, markup, surface]);
}
const toast = () => page.evaluate(() => document.querySelector("#av-feature-toast")?.shadowRoot?.querySelector(".av-ftoast-text")?.textContent ?? null);

test("the notice brings one message naming the setting, and one press turns it off", async () => {
  await visit({ settings: { blockAnalyticsBeacons: true } });
  assert.match(await toast(), /ad blocker.*Refuse X's analytics beacons/);
  await page.locator("#av-feature-toast button", { hasText: "Turn it off" }).click();
  await page.waitForFunction(() => window.applies === 1);
  await page.waitForFunction(() => /Reload/.test(document.querySelector("#av-feature-toast")?.shadowRoot?.querySelector(".av-ftoast-text")?.textContent ?? ""));
  const saved = await page.evaluate(() => window.saves);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].blockAnalyticsBeacons, false);
  assert.equal(saved[0].blockAds, true, "ads stay hidden");
});

test("with reports allowed, the ad logging switch is the one it names", async () => {
  await visit({ settings: { blockAnalyticsBeacons: false } });
  assert.match(await toast(), /Refuse X's ad logging call/);
});

test("it stays quiet when no Aviary setting could be the cause, off Home, and without the notice", async () => {
  for (const visitWith of [
    { settings: { blockAnalyticsBeacons: false, networkShield: false } },
    { settings: { blockAnalyticsBeacons: true }, surface: "profile" },
    { settings: { blockAnalyticsBeacons: true }, markup: "<div><svg data-icon=\"icon-search\"></svg></div>" },
    { settings: { blockAnalyticsBeacons: true }, markup: `<article data-testid="tweet">${NOTICE}</article>` }
  ]) {
    await visit(visitWith);
    assert.equal(await toast(), null);
  }
});
