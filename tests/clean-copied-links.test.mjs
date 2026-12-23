import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";
import { importSourceModule } from "./helpers/source-import.mjs";

/**
 * "Clean tracking from links" promises that what you copy is the plain address. X's own Copy link
 * builds its text in script, so rewriting the links on the page never reached it.
 *
 * Playwright's headless shell keeps a clipboard of its own, so nothing here touches the real one.
 */

const POST = "https://x.com/ann/status/1900000000000000001";
const TRACKED = `${POST}?s=20&t=abcDEF123&a=xyz`;

let browser;
let context;
let page;
let dir;

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "aviary-copy-"));
  const outfile = path.join(dir, "bundle.js");
  await build({
    entryPoints: ["src/page/page-agent.ts"], bundle: true, format: "iife", globalName: "AviaryPage",
    outfile, platform: "browser", target: "es2022"
  });
  browser = await chromium.launch({ headless: true });
  context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
  page = await context.newPage();
  // Served locally: the clipboard needs a secure page, and no request leaves this machine.
  await context.route("**/*", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><textarea id=box></textarea><p id=words>words</p>" }));
  await page.goto("https://x.com/home");
  await page.addScriptTag({ path: outfile });
  await page.evaluate(() => {
    const nonce = "test-nonce-0123456789";
    window.natives = [navigator.clipboard.writeText, navigator.clipboard.write, document.execCommand];
    window.start = (on) => {
      window.stop?.();
      window.stop = AviaryPage.installPageAgent(window, () => {}, { initialNonce: nonce });
      window.postMessage({ channel: AviaryPage.PAGE_CHANNEL, kind: "config", nonce, payload: { cleanCopiedLinks: on } }, "*");
      return new Promise((resolve) => setTimeout(resolve, 50));
    };
    window.copy = {
      text: (value) => navigator.clipboard.writeText(value),
      item: (value) => navigator.clipboard.write([new ClipboardItem({ "text/plain": new Blob([value], { type: "text/plain" }) })]),
      rich: (value) => navigator.clipboard.write([new ClipboardItem({
        "text/plain": new Blob([value], { type: "text/plain" }),
        "text/html": new Blob([`<a href="${value.replaceAll("&", "&amp;")}">post</a>`], { type: "text/html" })
      })]),
      selection: async (value) => {
        const box = document.getElementById("box");
        box.value = value;
        box.select();
        if (!document.execCommand("copy")) throw new Error("copy refused");
      },
      handler: async (value) => {
        document.addEventListener("copy", (event) => { event.clipboardData.setData("text/plain", value); event.preventDefault(); }, { once: true });
        if (!document.execCommand("copy")) throw new Error("copy refused");
      }
    };
  });
});

after(async () => {
  await browser?.close();
  await rm(dir, { recursive: true, force: true });
});

async function copied(way, value) {
  await page.bringToFront();
  return page.evaluate(async ([how, text]) => {
    await navigator.clipboard.writeText("before");
    await window.copy[how](text);
    // Chromium writes Windows line ends to the clipboard by itself, with or without Aviary.
    return (await navigator.clipboard.readText()).replaceAll("\r\n", "\n");
  }, [way, value]);
}

for (const way of ["text", "item", "rich", "selection", "handler"]) {
  test(`a post's copied link is the plain address (${way})`, async () => {
    await page.evaluate(() => window.start(true));
    assert.equal(await copied(way, TRACKED), POST);
  });

  test(`everything else is copied as it was (${way})`, async () => {
    await page.evaluate(() => window.start(true));
    for (const value of [POST, `look at this ${TRACKED}`, `${TRACKED}\n${TRACKED}`, "https://shop.example/?a=1&t=2&utm_source=x", "plain words"]) {
      assert.equal(await copied(way, value), value);
    }
  });

  test(`off, the link keeps what X put in it (${way})`, async () => {
    await page.evaluate(() => window.start(false));
    assert.equal(await copied(way, TRACKED), TRACKED);
  });
}

test("the rich half of a copied link is cleaned too", async () => {
  await page.evaluate(() => window.start(true));
  await copied("rich", TRACKED);
  const html = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    return (await item.getType("text/html")).text();
  });
  assert.match(html, /href="https:\/\/x\.com\/ann\/status\/1900000000000000001"/);
});

test("someone copying a link by hand gets exactly what they selected", async () => {
  await page.evaluate(() => window.start(true));
  await page.evaluate((value) => { const box = document.getElementById("box"); box.value = value; box.select(); }, TRACKED);
  await page.keyboard.press("Control+C");
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), TRACKED);
});

test("a copied picture goes through untouched", async () => {
  await page.evaluate(() => window.start(true));
  const types = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 2;
    const blob = await new Promise((resolve) => canvas.toBlob(resolve));
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    const [item] = await navigator.clipboard.read();
    return [...item.types];
  });
  assert.deepEqual(types, ["image/png"]);
});

test("removing Aviary puts X's own copy functions back", async () => {
  const same = await page.evaluate(async () => {
    await window.start(true);
    const wrapped = navigator.clipboard.writeText !== window.natives[0];
    window.stop();
    window.stop = undefined;
    return [wrapped, navigator.clipboard.writeText === window.natives[0], navigator.clipboard.write === window.natives[1],
      document.execCommand === window.natives[2], Object.hasOwn(navigator.clipboard, "writeText"), Object.hasOwn(document, "execCommand")];
  });
  assert.deepEqual(same, [true, true, true, true, false, false]);
});

test("the single-letter parameters only go from X's own addresses", async () => {
  const { cleanUrl } = await importSourceModule("src/platform/clean-url.ts");
  assert.equal(cleanUrl(TRACKED), POST);
  assert.equal(cleanUrl("/ann/status/1?a=xyz"), "/ann/status/1");
  assert.equal(cleanUrl("https://shop.example/?a=1&t=2&s=3"), null);
});
