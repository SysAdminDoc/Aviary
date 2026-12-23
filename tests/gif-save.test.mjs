import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";
import { importSourceModule } from "./helpers/source-import.mjs";

/**
 * Saving a GIF post as a GIF.
 *
 * `fixtures/gif-post.mp4` is a clip like the ones X makes: H.264 with B-frames, one keyframe and
 * uneven frame times. ffmpeg 9.0.1 made it, 96 by 64 pixels on grey: in frame n a red 24-pixel
 * square has its corner at (6n, 8) and a blue 16-pixel one at (72, 40 - 3n), and the frame goes up
 * at 100n + 20(n mod 3) ms. The table below is what ffprobe says is in the file.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");
const CLIP = "https://video.twimg.com/tweet_video/GkQxyz123.mp4";
/** Shown at, size, offset, keyframe, in the order they decode. */
const PACKETS = [
  [0, 880, 1020, true], [0.3, 51, 1900, false], [0.12, 37, 1951, false], [0.24, 24, 1988, false],
  [0.54, 46, 2012, false], [0.42, 31, 2058, false], [0.72, 50, 2089, false], [0.6, 65, 2139, false],
  [0.9, 166, 2204, false], [0.84, 95, 2370, false], [1.14, 108, 2465, false], [1.02, 62, 2573, false]
];

let browser;
let temp;
let clip;
const bundles = {};

before(async () => {
  clip = await readFile(path.join(root, "tests/fixtures/gif-post.mp4"));
  temp = await mkdtemp(path.join(tmpdir(), "aviary-gif-save-"));
  const entry = path.join(temp, "entry.ts");
  await writeFile(
    entry,
    [
      `export { convertGifOffThread } from ${JSON.stringify(abs("src/features/media/gif-worker-client.ts"))};`,
      `export { convertMp4ToGif } from ${JSON.stringify(abs("src/features/media/gif-convert.ts"))};`,
      `export { createDownloader } from ${JSON.stringify(abs("src/features/media/downloader.ts"))};`,
      `export { gifInstead } from ${JSON.stringify(abs("src/features/media/gif-save.ts"))};`,
      `export { mediaButtonsFeature } from ${JSON.stringify(abs("src/features/media/media-buttons.ts"))};`,
      `export { previewCapturedMediaBatch, retryFailedMediaJobs, runMediaBatch } from ${JSON.stringify(abs("src/features/media/batch-downloader.ts"))};`,
      `export { DEFAULT_SETTINGS, cloneSettings, normalizeSettings } from ${JSON.stringify(abs("src/platform/settings.ts"))};`
    ].join("\n"),
    "utf8"
  );
  const options = { bundle: true, format: "iife", platform: "browser", target: "es2022", logLevel: "silent" };
  const worker = await build({ ...options, entryPoints: [path.join(root, "src/entrypoints/gif-worker.ts")], write: false, minify: true });
  const workers = {
    real: worker.outputFiles[0].text,
    tooLarge: 'onmessage = () => postMessage({ error: { name: "GifTooLargeError", message: "too large" } });',
    broken: "throw new Error('no');"
  };
  for (const [name, source] of Object.entries(workers)) {
    bundles[name] = path.join(temp, `${name}.js`);
    await build({
      ...options,
      entryPoints: [entry],
      outfile: bundles[name],
      globalName: "Aviary",
      footer: { js: "globalThis.Aviary = Aviary;" },
      define: { __AVIARY_GIF_WORKER_SOURCE__: JSON.stringify(source) }
    });
  }
  browser = await chromium.launch({ headless: true });
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

/** X's page with the parts of its content policy a conversion has to live with. */
async function open({ worker = "real", on = true, served = clip } = {}) {
  const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
  await page.route("https://x.com/**", (route) => route.fulfill({
    contentType: "text/html",
    headers: { "content-security-policy": "default-src 'self'; connect-src 'self' blob: https://*.twimg.com; media-src blob: https://*.twimg.com; worker-src 'self' blob:; style-src 'unsafe-inline'" },
    body: "<!doctype html><title>X</title><body></body>"
  }));
  await page.route("https://video.twimg.com/**", (route) => route.fulfill({
    contentType: "video/mp4",
    headers: { "access-control-allow-origin": "https://x.com" },
    body: served
  }));
  await page.addInitScript({ path: bundles[worker] });
  await page.goto("https://x.com/home");
  await page.evaluate((convertGifs) => {
    const settings = Aviary.cloneSettings(Aviary.DEFAULT_SETTINGS);
    settings.media.convertGifs = convertGifs;
    settings.accessibility.reduceMotion = "never";
    const stored = new Map();
    window.warnings = [];
    window.ctx = {
      settings,
      route: { surface: "home", path: "/home" },
      storage: {
        stored,
        get: async (key, fallback) => (stored.has(key) ? structuredClone(stored.get(key)) : fallback),
        set: async (key, value) => void stored.set(key, structuredClone(value)),
        remove: async (key) => void stored.delete(key)
      },
      auditLog: { async record() {} },
      limiter: { async waitForToken() {} },
      requestApply() {},
      diagnostics: { info() {}, warn: (message) => warnings.push(message), error: (message, details) => warnings.push(`${message} ${JSON.stringify(details)}`) }
    };
    window.toast = () => document.querySelector("#av-feature-toast")?.shadowRoot.querySelector(".av-ftoast-text")?.textContent ?? null;
  }, on);
  return page;
}

async function saved(page, act) {
  const [download] = await Promise.all([page.waitForEvent("download", { timeout: 15_000 }), act()]);
  return { name: download.suggestedFilename(), bytes: await readFile(await download.path()) };
}

/** What the browser's own decoder makes of a GIF: when each frame goes up, and some of its colors. */
function readGif(page, bytes, points) {
  return page.evaluate(async ({ data, points }) => {
    const decoder = new ImageDecoder({ type: "image/gif", data: Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0)) });
    await decoder.tracks.ready;
    await decoder.completed;
    const { frameCount, repetitionCount } = decoder.tracks.selectedTrack;
    const frames = [];
    for (let index = 0; index < frameCount; index += 1) {
      const { image } = await decoder.decode({ frameIndex: index });
      const canvas = new OffscreenCanvas(image.displayWidth, image.displayHeight);
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0);
      frames.push({
        size: [canvas.width, canvas.height],
        lasts: image.duration / 1000,
        colors: points[index]?.map(([x, y]) => [...context.getImageData(x, y, 1, 1).data])
      });
      image.close();
    }
    return { repetitionCount, frames };
  }, { data: Buffer.from(bytes).toString("base64"), points });
}

/** The same points as the browser's own player shows them in the frame that starts at each time. */
function readVideo(page, points) {
  return page.evaluate(async ({ url, points }) => {
    // The routed address doesn't answer range requests, so a player can't seek in it.
    const src = URL.createObjectURL(await (await fetch(url)).blob());
    const video = Object.assign(document.createElement("video"), { muted: true, src });
    await new Promise((resolve, reject) => Object.assign(video, { onloadeddata: resolve, onerror: reject }));
    const context = Object.assign(document.createElement("canvas"), { width: 96, height: 64 }).getContext("2d");
    const colors = [];
    for (const { starts, spots } of points) {
      video.currentTime = (starts + 30) / 1000;
      // "seeked" comes before the new frame can be drawn.
      for (let tries = 0, at = null; at !== starts; tries += 1) {
        if (tries === 200) throw new Error(`the player stayed at ${at}, not ${starts}`);
        await new Promise((resolve) => { setTimeout(resolve, 10); });
        const frame = new VideoFrame(video);
        at = Math.round(frame.timestamp / 1000);
        frame.close();
      }
      context.drawImage(video, 0, 0);
      colors.push(spots.map(([x, y]) => [...context.getImageData(x, y, 1, 1).data]));
    }
    return colors;
  }, { url: CLIP, points });
}

test("a GIF post saves as a looping GIF with the clip's frames, times and colors", async () => {
  const page = await open();
  const file = await saved(page, () => page.evaluate(async (url) => {
    // The page itself can't decode or encode, so only a worker can have done it.
    delete window.VideoDecoder;
    delete window.OffscreenCanvas;
    window.result = await Aviary.createDownloader({ convert: (request) => Aviary.gifInstead(ctx, request) })({
      url,
      filename: "alice/alice_190.mp4",
      quality: { label: "best-direct", width: 96, height: 64, bitrate: 0, mime: "video/mp4", codec: null, codecSource: null, playbackProven: true }
    });
  }, CLIP));
  assert.equal(file.name, "alice_alice_190.gif");
  assert.deepEqual(await page.evaluate(() => window.result), {
    ok: true,
    via: "anchor",
    quality: { label: "best-direct", width: 96, height: 64, bitrate: null, mime: "image/gif", codec: null, codecSource: null, playbackProven: false }
  });
  assert.equal(await page.evaluate(() => toast()), null);
  await page.close();

  const other = await open();
  const spots = PACKETS.map((_, n) => [[6 * n + 6, 28], [80, 48 - 3 * n], [48, 60]]);
  const shown = await readVideo(other, spots.map((spots, n) => ({ starts: 100 * n + 20 * (n % 3), spots })));
  const gif = await readGif(other, file.bytes, spots);
  await other.close();
  assert.equal(gif.repetitionCount, Infinity);
  assert.deepEqual(gif.frames.map(({ lasts }) => lasts), [120, 120, 60, 120, 120, 60, 120, 120, 60, 120, 120, 100]);
  gif.frames.forEach(({ size, colors }, n) => {
    assert.deepEqual(size, [96, 64]);
    const [red, blue, grey] = shown[n];
    assert.ok(red[0] > red[2] + 150 && blue[2] > blue[0] + 150 && Math.abs(grey[0] - grey[2]) < 10, `frame ${n} of the video: ${shown[n].join(" / ")}`);
    colors.forEach((color, spot) => assert.ok(
      color.every((value, channel) => Math.abs(value - shown[n][spot][channel]) <= 10),
      `frame ${n}: ${color} in the GIF, ${shown[n][spot]} in the video`
    ));
  });
});

test("a bigger clip is scaled to the limit, and one past the size limit stops", async () => {
  const page = await open();
  const result = await page.evaluate(async (url) => {
    const bytes = async () => new Uint8Array(await (await fetch(url)).arrayBuffer());
    const [small, refused, after] = await Promise.all([
      Aviary.convertGifOffThread(await bytes(), { maxSide: 48, maxBytes: 1e6, tolerance: 4 }),
      Aviary.convertGifOffThread(await bytes(), { maxSide: 48, maxBytes: 900 }).then(() => "converted", (error) => [error instanceof Error, error.name]),
      Aviary.convertGifOffThread(await bytes(), { maxSide: 1000, maxBytes: 1e6 })
    ]);
    return { small: [small.width, small.height, small.frames], refused, after: [after.width, after.height, after.frames] };
  }, CLIP);
  assert.deepEqual(result, { small: [48, 32, 12], refused: [true, "GifTooLargeError"], after: [96, 64, 12] });
  await page.close();
});

test("a clip that can't become a GIF says so and saves the MP4", async () => {
  const cases = [
    [{ worker: "tooLarge" }, "This GIF is too large to convert. Saving the MP4 instead."],
    [{ worker: "broken" }, "This GIF couldn't be converted. Saving the MP4 instead."],
    [{ served: Buffer.from("not a video") }, "This GIF couldn't be converted. Saving the MP4 instead."],
    // One frame isn't a picture.
    [{ served: Buffer.concat([clip.subarray(0, 1955), Buffer.from([0x0c]), clip.subarray(1956)]) }, "This GIF couldn't be converted. Saving the MP4 instead."],
    // Half the frames are missing from the end of the file.
    [{ served: clip.subarray(0, 2100) }, "This GIF couldn't be converted. Saving the MP4 instead."]
  ];
  for (const [options, says] of cases) {
    const page = await open(options);
    const saves = await page.evaluate(async (url) => {
      const saves = [];
      window.GM_download = (request) => { saves.push([request.url, request.name]); request.onload(); };
      const result = await Aviary.createDownloader({ convert: (request) => Aviary.gifInstead(ctx, request) })({ url, filename: "alice_190.mp4" });
      return [result.via, saves];
    }, CLIP);
    assert.deepEqual(saves, ["gm", [[CLIP, "alice_190.mp4"]]], says);
    assert.equal(await page.evaluate(() => toast()), says);
    await page.close();
  }
});

test("a decoder that drops a frame without saying so makes no GIF", async () => {
  const page = await open();
  const convert = (drops) => page.evaluate(async ({ url, drops }) => {
    const Real = window.VideoDecoder;
    window.VideoDecoder = class extends Real {
      constructor({ output, error }) {
        super({ error, output: (frame) => (drops.includes(frame.timestamp) ? frame.close() : output(frame)) });
      }
    };
    try {
      const { frames } = await Aviary.convertMp4ToGif(new Uint8Array(await (await fetch(url)).arrayBuffer()), { maxSide: 640, maxBytes: 1e6, tolerance: 4 });
      return frames;
    } catch (error) {
      return error.message;
    } finally {
      window.VideoDecoder = Real;
    }
  }, { url: CLIP, drops });
  assert.equal(await convert([]), 12);
  assert.equal(await convert([540_000]), "Some of the video's frames didn't decode.");
  await page.close();
});

test("a browser that hides canvas pixels saves the MP4, not a picture of noise", async () => {
  const worker = path.join(temp, "hidden-canvas.js");
  const source = await readFile(bundles.real, "utf8");
  // What Firefox answers with `privacy.resistFingerprinting` on.
  const hides = "OffscreenCanvasRenderingContext2D.prototype.getImageData = (x, y, w, h) => new ImageData(new Uint8ClampedArray(w * h * 4).fill(255), w, h);";
  const marker = "new Blob([source]";
  assert.equal(source.split(marker).length, 2);
  await writeFile(worker, source.replace(marker, `new Blob([${JSON.stringify(hides)} + source]`), "utf8");
  bundles.hiddenCanvas = worker;
  const page = await open({ worker: "hiddenCanvas" });
  assert.equal(await page.evaluate((url) => Aviary.gifInstead(ctx, { url, filename: "a.mp4" }), CLIP), null);
  assert.match(await page.evaluate(() => toast()), /couldn't be converted/);
  await page.close();
});

test("only GIF posts are converted, and only with the setting on", async () => {
  const page = await open();
  const asked = [];
  page.on("request", (request) => asked.push(request.url()));
  const others = [
    "https://video.twimg.com/amplify_video/1900000000000000001/vid/avc1/720x1280/abc.mp4",
    "https://pbs.twimg.com/tweet_video_thumb/GkQxyz123.jpg",
    "https://example.com/tweet_video/GkQxyz123.mp4"
  ];
  assert.deepEqual(await page.evaluate((urls) => Promise.all(urls.map((url) => Aviary.gifInstead(ctx, { url, filename: "a.mp4" }))), others), [null, null, null]);
  await page.evaluate(() => { ctx.settings.media.convertGifs = false; });
  assert.equal(await page.evaluate((url) => Aviary.gifInstead(ctx, { url, filename: "a.mp4" }), CLIP), null);
  assert.deepEqual([asked, await page.evaluate(() => toast())], [[], null]);
  assert.deepEqual(
    await page.evaluate(() => [{}, { convertGifs: true }, { convertGifs: "yes" }].map((media) => Aviary.normalizeSettings({ media }).media.convertGifs)),
    [false, true, false]
  );
  await page.close();
});

test("in the extension the browser saves it to its folder, or a link does when it won't", async () => {
  const page = await open();
  const run = (reply) => page.evaluate(async ({ url, reply }) => {
    window.sent = [];
    globalThis.chrome = { ...globalThis.chrome, runtime: { sendMessage: async (message) => {
      sent.push({ ...message, bytes: (await (await fetch(message.url)).arrayBuffer()).byteLength });
      return reply;
    } } };
    const result = await Aviary.createDownloader({ convert: (request) => Aviary.gifInstead(ctx, request) })({ url, filename: "alice/190.mp4", fallbackUrls: [] });
    return { result, sent };
  }, { url: CLIP, reply });

  const accepted = await run({ ok: true, id: 41, pending: true });
  assert.deepEqual([accepted.result.via, accepted.result.pending, accepted.result.downloadId, accepted.result.quality.mime], ["extension", true, 41, "image/gif"]);
  assert.equal(accepted.sent.length, 1);
  assert.match(accepted.sent[0].url, /^blob:https:\/\/x\.com\//);
  assert.equal(accepted.sent[0].filename, "alice/190.gif");
  assert.ok(accepted.sent[0].bytes > 1000);

  let refused;
  const file = await saved(page, async () => { refused = await run({ ok: false, error: "Access denied for URL blob:" }); });
  assert.deepEqual([file.name, refused.result.via, file.bytes.subarray(0, 6).toString()], ["alice_190.gif", "anchor", "GIF89a"]);
  await page.close();
});

test("a post's Download saves the GIF, and one saved as MP4 before isn't a duplicate", async () => {
  const page = await open({ on: false });
  await page.evaluate(async (url) => {
    document.body.innerHTML = `<article data-testid="tweet">
      <div data-testid="User-Name"><a href="/alice">@alice</a><a href="/alice/status/1900000000000000001"><time datetime="2026-12-01T10:00:00.000Z"></time></a></div>
      <div data-testid="tweetText">a loop</div>
      <div data-testid="videoPlayer" style="width:400px;height:260px"><div data-testid="videoComponent"><video src="${url}" style="width:400px;height:260px"></video></div></div>
      <div role="group"><button data-testid="reply">Reply</button></div></article>`;
    ctx.settings.media.sidecarFormat = "json";
    window.mp4s = [];
    window.GM_download = (request) => { mp4s.push(request.name); request.onload(); };
    await Aviary.mediaButtonsFeature.init(ctx);
    await Aviary.mediaButtonsFeature.apply(ctx, document);
  }, CLIP);
  const button = () => page.locator('[data-av-media-button="video"]');
  const names = [];
  page.on("download", (download) => names.push(download.suggestedFilename()));
  const files = (count) => page.waitForFunction((wanted) => window.mp4s.length === wanted, count, { timeout: 8000 });
  const downloads = async (count) => {
    for (let tries = 0; names.length < count && tries < 160; tries += 1) await page.waitForTimeout(50);
    assert.equal(names.length, count, names.join(", "));
  };
  const last = () => page.evaluate(() => {
    const { url, filename } = ctx.storage.stored.get("aviary.media.last-download.v1");
    return [url, filename];
  });

  await button().click();
  await files(1);
  await downloads(1);
  assert.deepEqual([await page.evaluate(() => mp4s), names], [["alice_1900000000000000001_01.mp4"], ["alice_1900000000000000001_01.json"]]);
  await page.waitForFunction(() => document.querySelector('[data-av-media-button="video"]').hasAttribute("data-av-downloaded"));

  await page.evaluate(async () => {
    ctx.settings.media.convertGifs = true;
    await Aviary.mediaButtonsFeature.apply(ctx, document);
  });
  assert.equal(await button().getAttribute("data-av-downloaded"), null, "not saved as a GIF yet");
  await button().click();
  await downloads(3);
  assert.deepEqual(names.slice(1).sort(), ["alice_1900000000000000001_01.gif", "alice_1900000000000000001_01.json"]);
  assert.equal((await page.evaluate(() => mp4s)).length, 1);
  await page.waitForFunction(() => document.querySelector('[data-av-media-button="video"]').hasAttribute("data-av-downloaded"));
  // Attaching the last save to a crosspost fetches it again, and X only has the MP4.
  assert.deepEqual(await last(), [CLIP, "alice_1900000000000000001_01.mp4"]);

  await page.waitForFunction(() => !document.querySelector('[data-av-media-button="video"]').disabled, null, { timeout: 8000 });
  await button().click();
  await page.waitForFunction(() => /Skipped/.test(document.querySelector('[data-av-media-button="video"]').getAttribute("aria-label")), null, { timeout: 4000 });
  assert.equal(names.length, 3, "a second GIF is a duplicate");

  // The same post through a batch, with its history cleared.
  await page.evaluate(async () => { await Aviary.mediaButtonsFeature.destroy(ctx); ctx.storage.stored.clear(); await Aviary.mediaButtonsFeature.init(ctx); });
  const batch = await page.evaluate(() => Aviary.runMediaBatch(ctx).then(({ downloaded, duplicate, failed }) => ({ downloaded, duplicate, failed })));
  assert.deepEqual(batch, { downloaded: 1, duplicate: 0, failed: 0 });
  await downloads(5);
  assert.ok(names.slice(3).includes("alice_1900000000000000001_01.gif"));
  const again = () => page.evaluate(() => Aviary.runMediaBatch(ctx).then(({ downloaded, duplicate }) => ({ downloaded, duplicate })));
  assert.deepEqual(await again(), { downloaded: 0, duplicate: 1 });
  await page.evaluate(() => { ctx.settings.media.convertGifs = false; });
  assert.deepEqual(await again(), { downloaded: 1, duplicate: 0 }, "the MP4 isn't saved yet");
  assert.deepEqual(await page.evaluate(() => warnings), []);
  await page.close();
});

test("a failed MP4 save that's tried again comes out as a GIF, and the review list says so first", async () => {
  const page = await open({ on: false });
  const media = { kind: "video", url: CLIP, variants: [{ url: CLIP, contentType: "video/mp4", bitrate: 0 }] };
  const name = () => page.evaluate((media) => Aviary.previewCapturedMediaBatch(ctx, [
    { tweetId: "1900000000000000001", handle: "alice", text: "a loop", permalink: null, media: [media] }
  ]).items.map(({ filename }) => filename), media);
  assert.deepEqual(await name(), ["alice_1900000000000000001_01.mp4"]);

  await page.evaluate(async (url) => {
    await Aviary.mediaButtonsFeature.init(ctx);
    document.body.innerHTML = `<article data-testid="tweet">
      <div data-testid="User-Name"><a href="/alice">@alice</a><a href="/alice/status/1900000000000000001"><time datetime="2026-12-01T10:00:00.000Z"></time></a></div>
      <div data-testid="videoPlayer"><div data-testid="videoComponent"><video src="${url}"></video></div></div></article>`;
    window.GM_download = (request) => request.onload();
  }, CLIP);
  const run = (which) => page.evaluate((which) => Aviary[which](ctx).then(({ downloaded, duplicate, failed }) => ({ downloaded, duplicate, failed })), which);
  // Saved once as an MP4, then saved again with the history off, which fails.
  assert.deepEqual(await run("runMediaBatch"), { downloaded: 1, duplicate: 0, failed: 0 });
  await page.evaluate(() => {
    delete window.GM_download;
    globalThis.chrome = { ...globalThis.chrome, runtime: { sendMessage: async () => ({ ok: false, error: "disk full" }) } };
    ctx.settings.media.downloadHistory = false;
  });
  assert.deepEqual(await run("runMediaBatch"), { downloaded: 0, duplicate: 0, failed: 1 });

  await page.evaluate(() => { Object.assign(ctx.settings.media, { convertGifs: true, downloadHistory: true }); });
  assert.deepEqual(await name(), ["alice_1900000000000000001_01.gif"]);
  let result;
  const file = await saved(page, async () => { result = await run("retryFailedMediaJobs"); });
  assert.deepEqual([result, file.name], [{ downloaded: 1, duplicate: 0, failed: 0 }, "alice_1900000000000000001_01.gif"]);
  assert.deepEqual(await run("runMediaBatch"), { downloaded: 0, duplicate: 1, failed: 0 });
  await page.close();
});

test("the clip's frames are read as ffprobe reads them, and a damaged file is refused", async () => {
  const { readMp4Video } = await importSourceModule("src/features/media/mp4-samples.ts");
  const video = readMp4Video(new Uint8Array(clip));
  assert.deepEqual([video.codec, video.width, video.height, video.duration], ["avc1.64000a", 96, 64, 1.24]);
  assert.deepEqual(video.samples.map(({ time, size, offset, key }) => [Number(time.toFixed(3)), size, offset, key]), PACKETS);

  // The same bytes seen through a view that doesn't start at 0.
  const padded = new Uint8Array(clip.length + 7);
  padded.set(clip, 7);
  assert.deepEqual(readMp4Video(padded.subarray(7)).samples, video.samples);

  const changed = (find, change) => {
    const copy = new Uint8Array(clip);
    // The first "avc1" is a brand name in the file's header.
    const at = clip.lastIndexOf(find, PACKETS[0][2]);
    assert.ok(at > 0, find);
    change(new DataView(copy.buffer), at);
    return copy;
  };
  for (const [name, bytes, says] of [
    ["empty", new Uint8Array(0), /no moov box/],
    ["cut short", new Uint8Array(clip.subarray(0, 2100)), /damaged|cut short/],
    ["not H.264", changed("avc1", (view, at) => view.setUint8(at, 0x68)), /no avc1 box/],
    ["sound only", changed("vide", (view, at) => view.setUint8(at, 0x73)), /no video track/],
    ["a million frames", changed("stsz", (view, at) => view.setUint32(at + 12, 1_000_000)), /unexpected number/],
    ["a frame outside the file", changed("stco", (view, at) => view.setUint32(at + 12, 0xfffffff0)), /cut short/],
    ["a box larger than its parent", changed("stbl", (view, at) => view.setUint32(at - 4, 0x7fffffff)), /damaged/]
  ]) {
    assert.throws(() => readMp4Video(bytes), says, name);
  }
});

test("frames too short to be shown are left out without moving the others", async () => {
  const { gifFrameStarts } = await importSourceModule("src/features/media/gif-convert.ts");
  const starts = (times, duration) => [...gifFrameStarts({ samples: times.map((time) => ({ time })), duration }).values()];
  assert.deepEqual(starts([0, 0.033, 0.067, 0.1], 0.133), [0, 3, 7, 10]);
  // At 60 a second, 3 is too soon after 2 and 7 too close to the end at 8.
  assert.deepEqual(starts([0, 0.0167, 0.0333, 0.05, 0.0667], 0.0833), [0, 2, 5]);
  // X's clips end on a frame of 1 ms.
  assert.deepEqual(starts([0, 0.5, 1], 1.001), [0, 50]);
  assert.deepEqual(starts([0], 0.001), [0]);
});
