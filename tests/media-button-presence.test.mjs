import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

/**
 * What the media controls look like once they are on a post, and what they do to the post.
 *
 * The old form sliced `MEDIA_CSS` out of `media-buttons.ts` and matched `/opacity:\s*1/`,
 * `/min-height:\s*36px/` and `/box-shadow:/` anywhere inside it — any rule in the sheet
 * satisfies all three, including rules for something else entirely. It also parsed the sheet for
 * selectors declaring `position: relative` on a `data-testid` container, standing in for a defect
 * worth measuring directly: making `tweetPhoto` the containing block collapsed the photo, because
 * X keeps that box at height 0 and hangs the picture off it with `position:absolute; inset:0`.
 * The picture inherited the zero height and vanished the moment Save was switched on.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

/** X's real shape: a zero-height `tweetPhoto` with the picture absolutely positioned inside it. */
const FIXTURE = `
<main data-testid="primaryColumn">
  <div data-testid="cellInnerDiv">
    <article data-testid="tweet">
      <a href="/alice/status/1900000000000001"><time datetime="2026-08-18T10:00:00.000Z">now</time></a>
      <div data-testid="User-Name"><a href="/alice"><span>@alice</span></a></div>
      <div style="position: relative; width: 500px; height: 280px;">
        <div data-testid="tweetPhoto" style="height: 0;">
          <img src="https://pbs.twimg.com/media/photo1?format=jpg&name=small"
               style="position:absolute; inset:0; width:100%; height:100%;" alt="">
        </div>
      </div>
    </article>
  </div>
  <div data-testid="cellInnerDiv">
    <article data-testid="tweet">
      <a href="/alice/status/1900000000000002"><time datetime="2026-08-18T10:01:00.000Z">now</time></a>
      <div data-testid="User-Name"><a href="/alice"><span>@alice</span></a></div>
      <div data-testid="tweetPhoto" style="width: 500px; height: 280px;">
        <img src="https://pbs.twimg.com/media/photo2?format=jpg&name=small" style="width:100%; height:100%;" alt="">
      </div>
    </article>
  </div>
</main>`;

let browser;
let page;
let temp;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-media-presence-"));
  const entry = path.join(temp, "entry.ts");
  await writeFile(
    entry,
    [
      `export { mediaButtonsFeature, getMediaHistory, getMediaQueue, refreshMediaDownloadMarkers } from ${JSON.stringify(abs("src/features/media/media-buttons.ts"))};`,
      `export { runMediaBatch } from ${JSON.stringify(abs("src/features/media/batch-downloader.ts"))};`,
      `export { mediaIdentityHash } from ${JSON.stringify(abs("src/features/export/assets.ts"))};`,
      `export { DEFAULT_SETTINGS, cloneSettings } from ${JSON.stringify(abs("src/platform/settings.ts"))};`
    ].join("\n"),
    "utf8"
  );
  const bundle = path.join(temp, "bundle.js");
  await build({
    entryPoints: [entry],
    outfile: bundle,
    bundle: true,
    format: "iife",
    globalName: "AviaryMedia",
    platform: "browser",
    target: "es2022",
    logLevel: "silent"
  });

  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.setContent(`<!doctype html><meta charset=utf-8><body>${FIXTURE}</body>`);
  await page.addScriptTag({ path: bundle });
  await page.evaluate(() => {
    window.mediaCtx = (mutate) => {
      const settings = AviaryMedia.cloneSettings(AviaryMedia.DEFAULT_SETTINGS);
      mutate?.(settings);
      return {
        settings,
        route: { surface: "home", path: "/home" },
        storage: {
          async get(key, fallback) {
            // A queued handoff, so `reconcile` has work to do. With an empty history it makes no
            // network call at all and "a disabled integration is never contacted" proves nothing.
            if (String(key).includes("aria2")) {
              return {
                entries: [
                  { gid: "abc123", url: "https://video.twimg.com/a.mp4", filename: "a.mp4", queuedAt: "2026-08-18T10:00:00.000Z", status: "queued" }
                ]
              };
            }
            return fallback;
          },
          async set() {},
          async remove() {}
        },
        auditLog: { async record() {} },
        limiter: { async waitForToken() {} },
        diagnostics: { info() {}, warn() {}, error() {} }
      };
    };
  });
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

test("attaching the controls does not collapse the photo they sit on", async () => {
  const sizes = await page.evaluate(async () => {
    const photo = () => document.querySelector('[data-testid="tweetPhoto"] img').getBoundingClientRect();
    const before = photo();

    const ctx = window.mediaCtx();
    await AviaryMedia.mediaButtonsFeature.init(ctx);
    await AviaryMedia.mediaButtonsFeature.apply(ctx, document);
    await new Promise((resolve) => setTimeout(resolve, 40));
    const after = photo();
    const buttons = document.querySelectorAll("[data-av-media-button]").length;

    await AviaryMedia.mediaButtonsFeature.destroy(ctx);
    return { beforeHeight: before.height, afterHeight: after.height, buttons };
  });

  assert.ok(sizes.beforeHeight > 100, `the fixture photo must have height, saw ${sizes.beforeHeight}`);
  assert.ok(sizes.buttons > 0, "no media control was attached — this proves nothing");
  assert.equal(sizes.afterHeight, sizes.beforeHeight, "the photo collapsed when the controls attached");
});

test("a media control is visible at rest, not only on hover, and is big enough to hit", async () => {
  const control = await page.evaluate(async () => {
    const ctx = window.mediaCtx();
    await AviaryMedia.mediaButtonsFeature.init(ctx);
    await AviaryMedia.mediaButtonsFeature.apply(ctx, document);
    await new Promise((resolve) => setTimeout(resolve, 40));

    const button = document.querySelector("[data-av-media-button]");
    const style = getComputedStyle(button);
    const box = button.getBoundingClientRect();
    const resting = {
      opacity: Number(style.opacity),
      display: style.display,
      visibility: style.visibility,
      height: box.height,
      shadow: style.boxShadow,
      onScreen: box.width > 0 && box.height > 0
    };

    // A control that only appears on hover is undiscoverable and unusable by touch.
    const article = button.closest('article[data-testid="tweet"]');
    article.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    const hovered = Number(getComputedStyle(button).opacity);

    await AviaryMedia.mediaButtonsFeature.destroy(ctx);
    return { resting, hovered };
  });

  assert.equal(control.resting.onScreen, true, "the control has no box");
  assert.notEqual(control.resting.display, "none");
  assert.notEqual(control.resting.visibility, "hidden");
  assert.ok(control.resting.opacity >= 0.9, `resting opacity ${control.resting.opacity} hides the control`);
  assert.ok(control.resting.height >= 36, `the control is ${control.resting.height}px tall`);
  assert.notEqual(control.resting.shadow, "none", "the control needs separation from the photo behind it");
  assert.ok(control.hovered >= control.resting.opacity, "hover must not hide a persistent control");
});

test("the optional post action copies original URLs for owned media only", async () => {
  const result = await page.evaluate(async () => {
    const article = document.querySelector('article[data-testid="tweet"]');
    const extraPhoto = document.createElement("div");
    extraPhoto.setAttribute("data-testid", "tweetPhoto");
    extraPhoto.style.cssText = "width:500px;height:120px";
    extraPhoto.innerHTML = '<img src="https://pbs.twimg.com/media/photo-extra?format=png&name=small" alt="">';
    const quote = document.createElement("div");
    quote.setAttribute("role", "link");
    quote.setAttribute("tabindex", "0");
    quote.innerHTML = `
      <a href="/bob/status/1900000000000999"><time>now</time></a>
      <div data-testid="User-Name"><a href="/bob"><span>@bob</span></a></div>
      <div data-testid="tweetText">quoted post</div>
      <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/quoted?format=jpg&name=small" alt=""></div>`;
    const actions = document.createElement("div");
    actions.setAttribute("role", "group");
    actions.innerHTML = '<button data-testid="reply" type="button">Reply</button>';
    article.append(extraPhoto, quote, actions);

    const copied = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { async writeText(value) { copied.push(value); } }
    });
    const audits = [];
    const ctx = window.mediaCtx((settings) => {
      settings.media.copyMediaLinks = true;
    });
    ctx.auditLog = { async record(action, detail) { audits.push({ action, detail }); } };
    await AviaryMedia.mediaButtonsFeature.init(ctx);
    await AviaryMedia.mediaButtonsFeature.apply(ctx, document);
    const copy = article.querySelector("[data-av-media-copy]");
    copy.click();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const output = {
      buttonText: copy.textContent,
      copied,
      audits,
      copyButtons: article.querySelectorAll("[data-av-media-copy]").length
    };
    await AviaryMedia.mediaButtonsFeature.destroy(ctx);
    extraPhoto.remove();
    quote.remove();
    actions.remove();
    return output;
  });

  assert.equal(result.copyButtons, 1);
  assert.match(result.buttonText, /Copied/);
  assert.equal(result.copied.length, 1);
  const urls = result.copied[0].split("\n");
  assert.deepEqual(urls, [
    "https://pbs.twimg.com/media/photo1?format=jpg&name=orig",
    "https://pbs.twimg.com/media/photo-extra?format=png&name=orig"
  ]);
  assert.ok(!result.copied[0].includes("quoted"), "quoted media must keep its own attribution");
  assert.deepEqual(result.audits, [{ action: "media.links.copied", detail: { count: 2 } }]);
});

test("previously downloaded media carries a quiet visible and accessible marker", async () => {
  const marked = await page.evaluate(async () => {
    const identityHash = AviaryMedia.mediaIdentityHash(
      "photo",
      "https://pbs.twimg.com/media/photo1?format=jpg&name=orig",
      "photo1"
    );
    const ctx = window.mediaCtx();
    ctx.storage.get = async (key, fallback) => {
      if (String(key).includes("media.history")) {
        return {
          schemaVersion: 3,
          entries: [{ identityHash, at: "2026-08-21T12:00:00.000Z" }],
          reservations: [],
          matches: { identity: 0, exact: 0, perceptual: 0 },
          lastMatch: null
        };
      }
      return fallback;
    };
    await AviaryMedia.mediaButtonsFeature.init(ctx);
    const buttons = [...document.querySelectorAll("[data-av-media-button]")].map((button) => ({
      article: button.closest("article")?.querySelector("a[href*='/status/']")?.getAttribute("href"),
      downloaded: button.getAttribute("data-av-downloaded"),
      label: button.getAttribute("aria-label"),
      marker: getComputedStyle(button, "::after").content
    }));
    await AviaryMedia.getMediaHistory().clear();
    AviaryMedia.refreshMediaDownloadMarkers(ctx);
    const afterClear = [...document.querySelectorAll("[data-av-media-button]")].map((button) => ({
      article: button.closest("article")?.querySelector("a[href*='/status/']")?.getAttribute("href"),
      downloaded: button.getAttribute("data-av-downloaded"),
      label: button.getAttribute("aria-label")
    }));
    await AviaryMedia.mediaButtonsFeature.destroy(ctx);
    return { buttons, afterClear };
  });

  const saved = marked.buttons.find((entry) => entry.article?.endsWith("0001"));
  const fresh = marked.buttons.find((entry) => entry.article?.endsWith("0002"));
  assert.equal(saved.downloaded, "true");
  assert.match(saved.label, /Previously downloaded/);
  assert.notEqual(saved.marker, "none", "the saved state has no visible marker");
  assert.equal(fresh.downloaded, null);
  assert.ok(marked.afterClear.every((entry) => entry.downloaded === null));
  assert.ok(marked.afterClear.every((entry) => !/Previously downloaded/.test(entry.label)));
});

test("a completed media save emits its opted-in sidecar and persists recovery metadata", async () => {
  const result = await page.evaluate(async () => {
    const ctx = window.mediaCtx((settings) => {
      settings.media.downloadHistory = false;
      settings.media.sidecarFormat = "json";
    });
    const messages = [];
    globalThis.chrome = {
      runtime: {
        async sendMessage(message) {
          messages.push(message);
          return { ok: true };
        }
      }
    };
    const sidecars = [];
    const originalClick = HTMLAnchorElement.prototype.click;
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    HTMLAnchorElement.prototype.click = function () {
      sidecars.push({ filename: this.download, href: this.href });
    };
    URL.createObjectURL = () => "blob:aviary-sidecar";
    URL.revokeObjectURL = () => {};
    try {
      await AviaryMedia.mediaButtonsFeature.init(ctx);
      const button = document.querySelector("[data-av-media-button]");
      button.click();
      await new Promise((resolve) => setTimeout(resolve, 60));
      const queued = AviaryMedia.getMediaQueue().snapshot().recent.at(-1);
      await AviaryMedia.mediaButtonsFeature.destroy(ctx);
      return { messages, sidecars, queued };
    } finally {
      HTMLAnchorElement.prototype.click = originalClick;
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });

  assert.equal(result.messages.length, 1);
  assert.match(result.messages[0].url, /name=orig/);
  assert.ok(result.messages[0].fallbackUrls.length > 0, "the original-image fallback was not handed off");
  assert.equal(result.sidecars.length, 1);
  assert.match(result.sidecars[0].filename, /\.json$/);
  assert.equal(result.queued.status, "completed");
  assert.equal(result.queued.kind, "photo");
  assert.equal(result.queued.sidecar.format, "json");
});

test("destroy removes every control and leaves the post as it was", async () => {
  const after = await page.evaluate(async () => {
    const article = document.querySelector('article[data-testid="tweet"]');
    const before = article.outerHTML;

    const ctx = window.mediaCtx();
    await AviaryMedia.mediaButtonsFeature.init(ctx);
    await AviaryMedia.mediaButtonsFeature.apply(ctx, document);
    await new Promise((resolve) => setTimeout(resolve, 40));
    const during = document.querySelectorAll("[data-av-media-button]").length;

    await AviaryMedia.mediaButtonsFeature.destroy(ctx);
    return {
      during,
      buttons: document.querySelectorAll("[data-av-media-button]").length,
      style: Boolean(document.getElementById("av-media-buttons")),
      identical: article.outerHTML === before
    };
  });

  assert.ok(after.during > 0);
  assert.equal(after.buttons, 0, "destroy left a control behind");
  assert.equal(after.style, false, "destroy must take its stylesheet with it");
  assert.equal(after.identical, true, "the post markup did not return to what it was");
});

test("a disabled aria2 integration is never contacted, endpoint or not", async () => {
  const result = await page.evaluate(async () => {
    let reached = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = () => {
      reached += 1;
      throw new Error("network should not be reached");
    };
    try {
      // An endpoint string survives disabling the integration, so `endpoint` alone is the wrong
      // gate: a user who configures aria2 and then turns it off would still be contacted at boot.
      const ctx = window.mediaCtx((settings) => {
        settings.integrations.aria2.enabled = false;
        settings.integrations.aria2.endpoint = "http://127.0.0.1:6800/jsonrpc";
      });
      let threw = null;
      try {
        await AviaryMedia.mediaButtonsFeature.init(ctx);
        await AviaryMedia.mediaButtonsFeature.apply(ctx, document);
        await new Promise((resolve) => setTimeout(resolve, 40));
      } catch (error) {
        threw = String(error);
      }
      const buttons = document.querySelectorAll("[data-av-media-button]").length;
      await AviaryMedia.mediaButtonsFeature.destroy(ctx);
      return { reached, threw, buttons };
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  assert.equal(result.reached, 0, "a disabled integration was contacted anyway");
  assert.equal(result.threw, null, "boot must not fail");
  assert.ok(result.buttons > 0, "and the Save controls must still be drawn");
});

test("a failing aria2 reconcile does not take the Save controls down with it", async () => {
  const result = await page.evaluate(async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = () => Promise.reject(new Error("connection refused"));
    try {
      const ctx = window.mediaCtx((settings) => {
        settings.integrations.aria2.enabled = true;
        settings.integrations.aria2.endpoint = "http://127.0.0.1:6800/jsonrpc";
      });
      const warnings = [];
      ctx.diagnostics.warn = (message) => warnings.push(message);

      let threw = null;
      try {
        await AviaryMedia.mediaButtonsFeature.init(ctx);
        await AviaryMedia.mediaButtonsFeature.apply(ctx, document);
        await new Promise((resolve) => setTimeout(resolve, 60));
      } catch (error) {
        threw = String(error);
      }
      const buttons = document.querySelectorAll("[data-av-media-button]").length;
      await AviaryMedia.mediaButtonsFeature.destroy(ctx);
      return { threw, buttons };
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  // Housekeeping against an aria2 daemon that is not running must never fail the feature that
  // owns the Save buttons; the user would lose media downloads because a side integration is down.
  assert.equal(result.threw, null, "a refused aria2 connection failed the media feature");
  assert.ok(result.buttons > 0, "the Save controls disappeared");
});

test("a batch marks each job, skips what was already saved, and files each outcome separately", async () => {
  const outcome = await page.evaluate(async () => {
    // Through the media feature, so the queue and history under test are the ones it owns --
    // `runMediaBatch` reaches them through module state, not through its options.
    const stored = new Map();
    const ctx = window.mediaCtx((settings) => {
      settings.media.downloadHistory = true;
      settings.jobs.concurrentDownloads = 2;
    });
    ctx.storage = {
      async get(key, fallback) {
        return stored.has(key) ? structuredClone(stored.get(key)) : fallback;
      },
      async set(key, value) {
        stored.set(key, structuredClone(value));
      },
      async remove(key) {
        stored.delete(key);
      }
    };
    const audit = [];
    ctx.auditLog = { async record(action) { audit.push(action); } };

    const attempted = [];
    globalThis.chrome = {
      runtime: {
        async sendMessage(message) {
          attempted.push(message.url);
          // Fail one download so "failed" is an outcome this run actually reaches.
          return attempted.length === 1 ? { ok: false, error: "disk full" } : { ok: true };
        }
      }
    };

    await AviaryMedia.mediaButtonsFeature.init(ctx);
    await AviaryMedia.mediaButtonsFeature.apply(ctx, document);
    await new Promise((resolve) => setTimeout(resolve, 30));

    const first = await AviaryMedia.runMediaBatch(ctx);
    const firstJobs = AviaryMedia.getMediaQueue().snapshot();
    // The same view again: everything saved the first time is now in the history.
    const second = await AviaryMedia.runMediaBatch(ctx);
    const secondJobs = AviaryMedia.getMediaQueue().snapshot();

    await AviaryMedia.mediaButtonsFeature.destroy(ctx);
    return { first, second, firstJobs, secondJobs, audit };
  });

  assert.ok(outcome.first.total > 0, "the fixture must offer media for this to prove anything");
  assert.ok(outcome.firstJobs.failed >= 1, "a failed download must be marked failed, not left running");
  assert.ok(outcome.firstJobs.completed >= 1, "a finished download must be marked completed");
  assert.equal(outcome.firstJobs.running, 0, "no job may be left running after the batch returns");
  assert.equal(outcome.firstJobs.queued, 0, "and none may be left merely queued");

  // The second run over the same view is the whole point of the history: re-saving what is
  // already on disk is the cost the setting exists to avoid.
  assert.ok(outcome.second.duplicate >= 1, "the second run did not recognise anything as saved");
  assert.ok(outcome.secondJobs.duplicate >= 1, "a skipped item must be marked, not omitted");

  // Each outcome is filed under its own action; they used to share the nearest available label.
  assert.ok(outcome.audit.includes("media.download"), `audit recorded ${JSON.stringify(outcome.audit)}`);
  assert.ok(outcome.audit.includes("media.download.failed"));

  // A batch skip is recorded in the queue and counted, but deliberately writes no audit entry:
  // the log is bounded at 500 and one batch over an already-saved view would evict everything
  // else. A single click on an already-saved item does record one, because that is a user action.
  assert.ok(
    !outcome.audit.includes("media.download.duplicate"),
    "a batch skip must not flood the bounded action log"
  );
});

/**
 * X's full-screen photo viewer: the photos in a dialog outside the post, the second one on show,
 * X's own action bar beside them, and the post (without its photos) in a side panel.
 */
const VIEWER_FIXTURE = `
<main data-testid="primaryColumn">
  <article data-testid="tweet">
    <a href="/alice/status/1900000000000003"><time datetime="2026-08-18T10:02:00.000Z">now</time></a>
    <div data-testid="User-Name"><a href="/alice"><span>@alice</span></a></div>
    <div data-testid="tweetPhoto" style="width: 240px; height: 140px;">
      <img src="https://pbs.twimg.com/media/viewerA?format=jpg&name=small" style="width:100%; height:100%;" alt="">
    </div>
    <div data-testid="tweetPhoto" style="width: 240px; height: 140px;">
      <img src="https://pbs.twimg.com/media/viewerB?format=jpg&name=small" style="width:100%; height:100%;" alt="">
    </div>
  </article>
</main>
<div role="dialog" aria-modal="true" id="viewer" style="position: fixed; inset: 0; overflow: hidden;">
  <ul style="display: flex; margin: 0; padding: 0; width: 2560px; transform: translateX(-1280px);">
    <li style="list-style: none; width: 1280px; height: 800px;">
      <img src="https://pbs.twimg.com/media/viewerA?format=jpg&name=large" style="width:100%; height:100%;" alt="">
    </li>
    <li style="list-style: none; width: 1280px; height: 800px;">
      <img src="https://pbs.twimg.com/media/viewerB?format=jpg&name=large" style="width:100%; height:100%;" alt="">
    </li>
  </ul>
  <div role="group" id="viewer-bar"><button aria-label="Reply">r</button><button aria-label="Share post">s</button></div>
  <aside>
    <article data-testid="tweet">
      <a href="/alice/status/1900000000000003">now</a>
      <div data-testid="tweetText">The post beside the photo</div>
      <div role="group"><button aria-label="Like">l</button></div>
    </article>
  </aside>
</div>`;

test("the full-screen photo viewer gets one Download button that saves the photo on show, and loses it on close (F520)", async () => {
  const viewerPage = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  try {
    await viewerPage.route("https://x.com/**", (route) =>
      route.fulfill({ contentType: "text/html", body: `<!doctype html><meta charset=utf-8><body>${VIEWER_FIXTURE}</body>` })
    );
    await viewerPage.goto("https://x.com/alice/status/1900000000000003/photo/2");
    await viewerPage.addScriptTag({ path: path.join(temp, "bundle.js") });
    const result = await viewerPage.evaluate(async () => {
      const messages = [];
      globalThis.chrome = {
        runtime: {
          async sendMessage(message) {
            messages.push(message);
            return { ok: true };
          }
        }
      };
      const settings = AviaryMedia.cloneSettings(AviaryMedia.DEFAULT_SETTINGS);
      settings.media.downloadHistory = false;
      const ctx = {
        settings,
        route: { surface: "status", path: location.pathname },
        storage: { async get(_key, fallback) { return fallback; }, async set() {}, async remove() {} },
        auditLog: { async record() {} },
        limiter: { async waitForToken() {} },
        diagnostics: { info() {}, warn() {}, error() {} }
      };
      const feature = AviaryMedia.mediaButtonsFeature;
      await feature.init(ctx);
      await feature.apply(ctx, document, []);
      const viewerButtons = [...document.querySelectorAll("[data-av-media-viewer]")];
      const inBar = viewerButtons[0]?.parentElement?.id ?? null;
      viewerButtons[0]?.click();
      await new Promise((resolve) => setTimeout(resolve, 60));
      const fromViewer = messages.at(-1) ?? null;

      // The same photo saved from the post itself, for the file name it would normally get.
      const postButtons = [...document.querySelectorAll("main [data-av-media-button]")];
      postButtons[1]?.click();
      await new Promise((resolve) => setTimeout(resolve, 60));
      const fromPost = messages.at(-1) ?? null;

      history.pushState(null, "", "/alice/status/1900000000000003");
      await feature.apply(ctx, document, []);
      const afterLeaving = document.querySelectorAll("[data-av-media-viewer]").length;
      history.pushState(null, "", "/alice/status/1900000000000003/photo/2");
      await feature.apply(ctx, document, []);
      const reopened = document.querySelectorAll("[data-av-media-viewer]").length;
      document.getElementById("viewer").remove();
      await feature.apply(ctx, document, []);
      const afterClosing = document.querySelectorAll("[data-av-media-viewer]").length;
      await feature.destroy(ctx);
      return {
        viewerButtons: viewerButtons.length,
        inBar,
        postButtons: postButtons.length,
        messages: messages.length,
        fromViewer,
        fromPost,
        afterLeaving,
        reopened,
        afterClosing
      };
    });

    assert.equal(result.viewerButtons, 1, "exactly one Download button in the viewer");
    assert.equal(result.inBar, "viewer-bar", "it sits in the viewer's own action bar, not the side panel post's");
    assert.equal(result.postButtons, 2);
    assert.equal(result.messages, 2);
    assert.match(result.fromViewer.url, /\/media\/viewerB\?/, "the photo on show is saved, not the first one");
    assert.match(result.fromViewer.url, /name=orig/, "at full size");
    assert.equal(result.fromViewer.filename, result.fromPost.filename, "under the same file name the post's own button uses");
    assert.equal(result.afterLeaving, 0, "leaving the viewer's address removes the button");
    assert.equal(result.reopened, 1);
    assert.equal(result.afterClosing, 0, "closing the dialog takes the button with it");
  } finally {
    await viewerPage.close();
  }
});
