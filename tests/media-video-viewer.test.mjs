import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";

const viewerButton = "[data-av-media-viewer]";
const poster = "https://pbs.twimg.com/media/clipPoster?format=jpg&name=large";
const manifest = {
  url: "https://video.twimg.com/ext_tw_video/123/pu/pl/master.m3u8",
  type: "application/x-mpegURL", height: 1440, width: 2560, bitrate: null
};
const mp4 = (height) => ({
  url: `https://video.twimg.com/ext_tw_video/123/pu/vid/clip-${height}.mp4`,
  type: "video/mp4", height, width: null, bitrate: null
});
let browser;
let bundle;

before(async () => {
  const result = await build({
    stdin: {
      resolveDir: import.meta.dirname,
      contents: `
        export { mediaButtonsFeature } from "../src/features/media/media-buttons.ts";
        export { DEFAULT_SETTINGS } from "../src/platform/settings.ts";
        export { setLocalOnlyPolicy } from "../src/features/integrations/network-policy.ts";`
    },
    bundle: true, write: false, format: "iife", globalName: "AviaryMedia", target: "es2022"
  });
  bundle = result.outputFiles[0].text;
  browser = await chromium.launch({ headless: true });
});

after(async () => { await browser?.close(); });

async function openViewer(t, { kind = "video", bar = true } = {}) {
  const page = await browser.newPage();
  t.after(() => page.close());
  const url = `https://x.com/alice/status/123456789/${kind}/1`;
  const fixture = `<!doctype html>
    <main><article data-testid="tweet">
      <a href="/bob/status/987654321"><time>now</time></a>
      <div data-testid="videoPlayer"><video src="https://video.twimg.com/behind.mp4"></video></div>
    </article></main>
    <div id="viewer" role="dialog" aria-modal="true" style="position:fixed;inset:0">
      <button id="close" style="position:absolute;right:10px;top:10px;width:40px">X</button>
      <article><div role="group"></div><video src="https://video.twimg.com/side.mp4"></video></article>
      ${kind === "video" ? `
        <div data-testid="videoPlayer"><div data-testid="videoComponent">
          <video src="blob:https://x.com/player" poster="${poster}"></video>
          <div role="group" aria-label="Playback controls"></div>
        </div></div>` : `<img src="https://pbs.twimg.com/media/photoABC?format=jpg&name=large">`}
      ${bar ? '<div role="group" id="bar"><button>Reply</button></div>' : ""}
    </div>`;
  await page.route("**/*", (route) => route.request().url() === url
    ? route.fulfill({ contentType: "text/html", body: fixture })
    : route.abort());
  await page.goto(url);
  await page.addScriptTag({ content: bundle });
  await page.evaluate(async (poster) => {
    const { mediaButtonsFeature: feature, DEFAULT_SETTINGS, setLocalOnlyPolicy } = window.AviaryMedia;
    setLocalOnlyPolicy(() => false);
    const settings = structuredClone(DEFAULT_SETTINGS);
    settings.media.downloadHistory = false;
    settings.media.videoDownloadHeight = "720";
    settings.integrations.ytDlp = { enabled: true, endpoint: "http://127.0.0.1:8787", secret: "fixture" };
    window.downloads = [];
    window.jobs = [];
    window.chrome = { runtime: {
      id: "fixture",
      async sendMessage(message) {
        if (message.type === "AVIARY_DOWNLOAD") window.downloads.push(message);
        if (message.type === "AVIARY_YTDLP_PROXY") {
          if (message.call.method === "POST") window.jobs.push(JSON.parse(message.call.body));
          return { ok: true, status: 200, payload: { jobId: "fixture_123", state: "completed" } };
        }
        return { ok: true };
      }
    } };
    let observe;
    const ctx = {
      settings,
      route: { surface: "status", path: location.pathname },
      storage: { async get(_key, fallback) { return fallback; }, async set() {}, async remove() {} },
      diagnostics: { info() {}, warn() {}, error() {} },
      auditLog: { async record() {} },
      limiter: { async waitForToken() {} },
      pageBridge: {
        onMediaMetadata(callback) { observe = callback; },
        offMediaMetadata() { observe = undefined; }
      },
      requestApply() { feature.apply(ctx, document, []); }
    };
    window.publish = (variants) => observe({
      tweetId: "123456789", mediaId: "clipPoster", poster, variants,
      audioVariants: [], subtitleTracks: [], isGif: false
    });
    window.refresh = ctx.requestApply;
    window.destroyMedia = () => feature.destroy(ctx);
    await feature.init(ctx);
    window.refresh();
  }, poster);
  return page;
}

test("the video action bar saves the best capped MP4 and keeps only eligible fallbacks", async (t) => {
  const page = await openViewer(t);
  await page.evaluate((variants) => {
    window.publish(variants);
    window.refresh();
  }, [mp4(1080), manifest, mp4(360), mp4(720)]);
  assert.equal(await page.locator("#viewer [data-av-media-button]").count(), 1);
  assert.equal(await page.locator("main [data-av-media-button]").count(), 1);
  const button = page.locator(`#bar > ${viewerButton}`);
  assert.match(await button.innerText(), /Download/);
  await button.click();
  await page.waitForFunction(() => window.downloads.length > 0);
  const downloads = await page.evaluate(() => window.downloads);
  assert.equal(downloads.length, 1);
  assert.equal(downloads[0].url, mp4(720).url);
  assert.equal(downloads[0].quality.height, 720);
  assert.deepEqual(downloads[0].fallbackUrls, [mp4(360).url]);
  assert.equal(downloads[0].filename, "alice_123456789_01.mp4");
  await page.evaluate(() => {
    history.pushState(null, "", "/alice/status/123456789");
    window.refresh();
  });
  assert.equal(await page.locator(viewerButton).count(), 0);
  assert.equal(await page.locator("main [data-av-media-button]").count(), 1);
});

test("the corner button avoids the close control and follows late metadata and bar updates", async (t) => {
  const page = await openViewer(t, { bar: false });
  const button = page.locator(viewerButton);
  assert.equal(await button.isDisabled(), true);
  await page.evaluate((variants) => window.publish(variants), [mp4(360)]);
  assert.equal(await button.getAttribute("data-av-viewer-placement"), "corner");
  const box = await button.boundingBox();
  const close = await page.locator("#close").boundingBox();
  assert.ok(box.x + box.width <= close.x);
  await page.evaluate((variants) => window.publish(variants), [mp4(720)]);
  await button.click();
  await page.waitForFunction(() => window.downloads.length > 0);
  assert.equal(await page.evaluate(() => window.downloads[0].url), mp4(720).url);
  await page.evaluate(() => {
    const bar = document.createElement("div");
    bar.setAttribute("role", "group");
    document.querySelector("#viewer").append(bar);
    window.refresh();
  });
  assert.equal(await button.count(), 1);
  assert.equal(await button.getAttribute("data-av-viewer-placement"), "bar");
  await page.evaluate(() => window.destroyMedia());
  assert.equal(await page.locator("[data-av-media-button], [data-av-media-processed], #av-media-buttons").count(), 0);
});

test("an adaptive-only viewer hands the observed manifest to yt-dlp and disappears on close", async (t) => {
  const page = await openViewer(t);
  await page.evaluate((variant) => window.publish([variant]), manifest);
  await page.locator(`#bar ${viewerButton}[data-av-media-helper-action="send"]`).click();
  await page.waitForFunction(() => window.jobs.length > 0);
  assert.equal(await page.evaluate(() => window.jobs[0].manifestUrl), manifest.url);
  assert.deepEqual(await page.evaluate(() => window.downloads), []);
  const remaining = await page.evaluate(() => {
    const dialog = document.querySelector("#viewer");
    dialog.remove();
    window.refresh();
    return dialog.querySelectorAll("[data-av-media-button]").length;
  });
  assert.equal(remaining, 0);
  assert.equal(await page.locator(viewerButton).count(), 0);
});

test("the photo viewer still saves the original image from its own bar", async (t) => {
  const page = await openViewer(t, { kind: "photo" });
  await page.locator(`#bar > ${viewerButton}`).click();
  await page.waitForFunction(() => window.downloads.length > 0);
  assert.match(await page.evaluate(() => window.downloads[0].url), /\/media\/photoABC\?.*name=orig/);
});
