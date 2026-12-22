import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";
import { DownloadWatcher } from "../src/features/media/download-watch.ts";
import {
  buildProfileMediaGallery,
  parseProfileMediaRoute
} from "../src/features/media/profile-gallery.ts";
import { buildExportViewer } from "../src/features/export/viewer.ts";
import { buildStaticArchive } from "../src/features/export/static-archive.ts";
import { buildBookmarkManagerArtifacts } from "../src/features/library/bookmarks.ts";
import { ArchiveImportJobStore } from "../src/features/library/archive-import-jobs.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

test("DownloadWatcher evicts quality receipts alongside settled entries when bounded buffer overflows", () => {
  const watcher = new DownloadWatcher();
  for (let id = 1; id <= 70; id += 1) {
    watcher.settle(id, "complete", {
      label: "original",
      width: 1200,
      height: 800,
      bitrate: null,
      mime: "image/jpeg",
      codec: null,
      codecSource: null,
      playbackProven: false
    });
  }
  assert.equal(watcher.receipt(1), undefined, "evicted oldest entry must not leak its quality receipt");
  assert.equal(watcher.receipt(6), undefined);
  assert.equal(watcher.receipt(70)?.label, "original");
});

test("Profile media gallery recognizes extended reserved segments and keeps empty-URL media uncollapsed", () => {
  for (const reserved of ["/bookmarks", "/communities", "/premium", "/jobs", "/lists", "/spaces", "/signup", "/verified-choose"]) {
    assert.equal(parseProfileMediaRoute(reserved), null, `${reserved} must not parse as a profile handle`);
  }

  const gallery = buildProfileMediaGallery([
    {
      tweetId: "1900000000000000101",
      handle: "alice",
      displayName: "Alice",
      text: "Two media items without URLs",
      capturedAt: "2026-06-01T00:00:00.000Z",
      createdAt: "2026-06-01T00:00:00.000Z",
      surface: "profile",
      permalink: "https://x.com/alice/status/1900000000000000101",
      media: [
        { kind: "photo", url: "", altText: "First missing URL photo" },
        { kind: "photo", url: "", altText: "Second missing URL photo" }
      ]
    }
  ]);
  assert.equal(gallery.items.length, 2, "distinct empty-URL media must not collapse into one item");
  assert.equal(gallery.duplicateCount, 0);
});

test("Static archive replies map and bookmark manager export produce accurate results", () => {
  const files = buildStaticArchive(
    [
      {
        tweetId: "1900000000000000110",
        handle: "alice",
        displayName: "Alice",
        text: "Root post",
        capturedAt: "2026-06-01T00:00:00.000Z",
        createdAt: "2026-06-01T00:00:00.000Z",
        surface: "status",
        audience: "public",
        permalink: "https://x.com/alice/status/1900000000000000110",
        media: []
      },
      {
        tweetId: "1900000000000000111",
        parentId: "1900000000000000110",
        handle: "bob",
        displayName: "Bob",
        text: "First reply",
        capturedAt: "2026-06-01T00:01:00.000Z",
        createdAt: "2026-06-01T00:01:00.000Z",
        surface: "status",
        audience: "public",
        permalink: "https://x.com/bob/status/1900000000000000111",
        media: []
      }
    ],
    { generatedAt: new Date("2026-06-02T00:00:00.000Z") }
  );
  const rootHtml = new TextDecoder().decode(
    files.find((f) => f.filename === "posts/1900000000000000110.html")?.data
  );
  assert.match(rootHtml, /First reply/);

  const bmArtifacts = buildBookmarkManagerArtifacts([
    {
      id: "bm-1",
      tweetId: "1900000000000000110",
      handle: "alice",
      text: "Folder item one",
      url: "https://x.com/alice/status/1900000000000000110",
      tags: ["dev"],
      folder: "Reading",
      remindAt: null,
      notes: "",
      capturedAt: "2026-06-01T00:00:00.000Z",
      updatedAt: "2026-06-01T00:00:00.000Z",
      source: "manual",
      sourceOperation: null
    },
    {
      id: "bm-2",
      tweetId: "1900000000000000111",
      handle: "bob",
      text: "Folder item two",
      url: "https://x.com/bob/status/1900000000000000111",
      tags: [],
      folder: "Reading",
      remindAt: null,
      notes: "",
      capturedAt: "2026-06-01T00:01:00.000Z",
      updatedAt: "2026-06-01T00:01:00.000Z",
      source: "manual",
      sourceOperation: null
    }
  ]);
  const netscape = new TextDecoder().decode(bmArtifacts[0].data);
  assert.match(netscape, /Folder item one/);
  assert.match(netscape, /Folder item two/);
});

test("ArchiveImportJobStore caches the active decoded chunk across sequential reads in the same chunk", async () => {
  const map = new Map();
  let chunkReads = 0;
  const countingStorage = {
    get: async (key, fallback) => {
      if (key.includes(".chunk.")) chunkReads += 1;
      return map.has(key) ? structuredClone(map.get(key)) : fallback;
    },
    set: async (key, value) => {
      map.set(key, structuredClone(value));
    },
    remove: async (key) => {
      map.delete(key);
    }
  };
  const store = new ArchiveImportJobStore(countingStorage);
  const payload = new Uint8Array(2048);
  for (let i = 0; i < payload.length; i += 1) payload[i] = i & 0xff;
  const job = await store.start("sample.zip", payload);
  const reader = await store.sourceReader(job.jobId);
  assert.ok(reader);
  const first = await reader.read(0, 64);
  const second = await reader.read(128, 64);
  const third = await reader.read(512, 64);
  assert.equal(chunkReads, 1, "repeated reads inside chunk 0 must reuse the decoded chunk cache");
  assert.deepEqual(first, payload.slice(0, 64));
  assert.deepEqual(second, payload.slice(128, 192));
  assert.deepEqual(third, payload.slice(512, 576));
});

test("Browser DOM hardening: post-card ownership/emoji/menu, profile gallery HLS/RTL/cleanup, inline-original recycling, video-playback blur reset, and viewer photo rendering", async () => {
  const temp = await mkdtemp(path.join(tmpdir(), "aviary-media-hardening-"));
  let bundleCode;
  try {
    const entry = path.join(temp, "entry.ts");
    await writeFile(
      entry,
      `export { extractPostCardFromArticle, renderPostCardCanvas } from ${JSON.stringify(abs("src/features/media/post-card.ts"))};
export { postCardFeature } from ${JSON.stringify(abs("src/features/media/post-card-feature.ts"))};
export { openProfileMediaGallery, closeProfileMediaGallery } from ${JSON.stringify(abs("src/features/media/profile-gallery.ts"))};
export { inlineOriginalImagesFeature, upgradeImage, restoreImage } from ${JSON.stringify(abs("src/features/media/inline-original-images.ts"))};
export { videoPlaybackFeature, resetVideoPlaybackState } from ${JSON.stringify(abs("src/features/performance/video-playback.ts"))};
export { DEFAULT_SETTINGS, cloneSettings } from ${JSON.stringify(abs("src/platform/settings.ts"))};`,
      "utf8"
    );
    const built = await build({
      entryPoints: [entry],
      bundle: true,
      write: false,
      format: "iife",
      globalName: "MediaHardening",
      platform: "browser",
      target: "es2022",
      define: { __AVIARY_VERSION__: JSON.stringify("1.54.3") }
    });
    bundleCode = built.outputFiles[0].text;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }

  const viewerHtml = new TextDecoder().decode(
    buildExportViewer([
      {
        tweetId: "1900000000000000120",
        handle: "alice",
        displayName: "Alice",
        text: "Photo without explicit MIME type",
        capturedAt: "2026-06-01T00:00:00.000Z",
        createdAt: "2026-06-01T00:00:00.000Z",
        surface: "home",
        audience: "public",
        permalink: "https://x.com/alice/status/1900000000000000120",
        media: [
          {
            kind: "photo",
            url: "https://pbs.twimg.com/media/AviaryNoMime.jpg",
            assetPath: "media/no-mime.jpg",
            captureStatus: "captured-bytes",
            bytes: new Uint8Array([1, 2, 3])
          }
        ]
      }
    ])
  );

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.setContent(`<!doctype html><html><body>
      <button id="outside-btn" type="button">Outside</button>
      <article data-testid="tweet" id="own-anchor-post">
        <div data-testid="User-Name">
          <a href="/alice"><div><span><span>Alice </span><img alt="🔥" src="data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs="><span> Dev</span></span></div></a>
          <a href="/alice"><span>@alice</span></a>
          <a href="/alice/status/1900000000000000121"><time datetime="2025-03-13T01:44:34.949Z">Mar 13</time></a>
        </div>
        <div data-testid="tweetText">Own photo wrapped in role=link anchor</div>
        <a href="/alice/status/1900000000000000121/photo/1" role="link">
          <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/AviaryOwnAnchor.jpg" alt="Own photo"></div>
        </a>
        <div role="group"><button type="button" data-testid="like">Like</button></div>
      </article>
      <img id="recycle-img" src="https://pbs.twimg.com/media/AviaryRecycle1.jpg?name=medium">
    </body></html>`);
    await page.addScriptTag({ content: bundleCode });

    const out = await page.evaluate(async () => {
      const {
        extractPostCardFromArticle,
        postCardFeature,
        openProfileMediaGallery,
        closeProfileMediaGallery,
        inlineOriginalImagesFeature,
        videoPlaybackFeature,
        resetVideoPlaybackState,
        DEFAULT_SETTINGS,
        cloneSettings
      } = window.MediaHardening;

      // 1. Post-card own photo inside <a role="link"> + emoji display name
      const article = document.getElementById("own-anchor-post");
      const extracted = extractPostCardFromArticle(article, "dark");

      // 2. Post-card menu: data-av-ui, toggle-close, Escape focus restore, outside light-dismiss
      const settings = cloneSettings(DEFAULT_SETTINGS);
      settings.media.postCardButton = true;
      const ctx = { settings, diagnostics: { info() {}, warn() {}, error() {} } };
      postCardFeature.init(ctx);
      const trigger = article.querySelector("[data-av-card-trigger]");
      const triggerHasUiAttr = trigger?.getAttribute("data-av-ui") === "1";
      trigger.click();
      const menu = document.querySelector(".av-card-menu");
      const menuHasUiAttr = menu?.getAttribute("data-av-ui") === "1";

      // Simulate pointerdown on trigger (which light-dismisses popover in Chromium) followed by click
      trigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      if (typeof menu.hidePopover === "function") {
        try { menu.hidePopover(); } catch {}
      }
      trigger.click();
      const menuClosedAfterToggleClick = document.querySelector(".av-card-menu") === null;

      // Reopen, hide popover while focus is inside menu -> closes and restores focus to trigger
      trigger.click();
      const menu2 = document.querySelector(".av-card-menu");
      if (typeof menu2.hidePopover === "function") {
        menu2.hidePopover();
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      const focusBackAfterEscape = document.activeElement === trigger;
      postCardFeature.destroy(ctx);

      // 3. Profile gallery: HLS .m3u8 falls back to poster img, RTL dir, style cleaned on close, opener focus restored
      const outsideBtn = document.getElementById("outside-btn");
      outsideBtn.focus();
      const arSettings = cloneSettings(DEFAULT_SETTINGS);
      arSettings.i18n.locale = "ar";
      const arCtx = { settings: arSettings, diagnostics: { info() {}, warn() {}, error() {} } };
      openProfileMediaGallery(arCtx, [
        {
          tweetId: "1900000000000000122",
          handle: "alice",
          displayName: "Alice",
          text: "HLS video",
          capturedAt: "2026-06-01T00:00:00.000Z",
          createdAt: "2026-06-01T00:00:00.000Z",
          surface: "profile",
          permalink: "https://x.com/alice/status/1900000000000000122",
          media: [
            {
              kind: "video",
              url: "https://video.twimg.com/ext_tw_video/1/pl/master.m3u8",
              poster: "https://pbs.twimg.com/ext_tw_video_thumb/1.jpg"
            }
          ]
        }
      ]);
      const dialog = document.getElementById("av-profile-gallery-dialog");
      const dialogDir = dialog?.dir;
      const dialogUiAttr = dialog?.getAttribute("data-av-ui");
      dialog.querySelector(".av-gallery-tile-btn")?.click();
      const detailHasVideoTag = dialog.querySelector(".av-gallery-stage video") !== null;
      const detailHasPosterImg = dialog.querySelector(".av-gallery-stage img")?.src.includes("ext_tw_video_thumb");
      dialog.close();
      await new Promise((resolve) => setTimeout(resolve, 0));
      const styleCleanedAfterNativeClose = document.getElementById("av-profile-gallery-style") === null;
      const openerRestored = document.activeElement === outsideBtn;
      closeProfileMediaGallery();

      // 4. Inline original images: React recycling to another URL must not be clobbered on restore/scan
      const img = document.getElementById("recycle-img");
      const imgSettings = cloneSettings(DEFAULT_SETTINGS);
      imgSettings.media.inlineOriginalImages = true;
      const imgCtx = { settings: imgSettings, diagnostics: { info() {}, warn() {}, error() {} } };
      inlineOriginalImagesFeature.init(imgCtx);
      const upgradedSrc = img.getAttribute("src");
      // React recycles this <img> to an avatar outside pbs.twimg.com/media
      img.setAttribute("src", "https://pbs.twimg.com/profile_images/123/avatar.jpg");
      inlineOriginalImagesFeature.apply(imgCtx, document, [img]);
      const avatarPreserved = img.getAttribute("src") === "https://pbs.twimg.com/profile_images/123/avatar.jpg";
      // React recycles it to a second media photo -> should upgrade to name=orig
      img.setAttribute("src", "https://pbs.twimg.com/media/AviaryRecycle2.jpg?name=small");
      inlineOriginalImagesFeature.apply(imgCtx, document, [img]);
      const recycledMediaUpgraded = img.getAttribute("src")?.includes("AviaryRecycle2.jpg") && img.getAttribute("src")?.includes("name=orig");
      inlineOriginalImagesFeature.destroy(imgCtx);

      // 5. Video playback: toggling keepVideoPlaying off clears pausedByBlur
      const video = document.createElement("video");
      let playCalls = 0;
      let isPaused = false;
      Object.defineProperty(video, "paused", { get: () => isPaused });
      Object.defineProperty(video, "ended", { get: () => false });
      video.play = () => {
        playCalls += 1;
        isPaused = false;
        return Promise.resolve();
      };
      document.body.append(video);
      let visState = "visible";
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visState });
      const vpSettings = cloneSettings(DEFAULT_SETTINGS);
      vpSettings.performance.keepVideoPlaying = true;
      const vpCtx = { settings: vpSettings, diagnostics: { info() {}, warn() {}, error() {} } };
      videoPlaybackFeature.init(vpCtx);
      visState = "hidden";
      document.dispatchEvent(new Event("visibilitychange"));
      isPaused = true;
      // Disable then re-enable while still hidden/paused; old pausedByBlur must be cleared
      vpSettings.performance.keepVideoPlaying = false;
      videoPlaybackFeature.apply(vpCtx, document);
      vpSettings.performance.keepVideoPlaying = true;
      videoPlaybackFeature.apply(vpCtx, document);
      visState = "visible";
      document.dispatchEvent(new Event("visibilitychange"));
      const playCallsAfterToggleOffOn = playCalls;
      resetVideoPlaybackState();

      return {
        extracted,
        triggerHasUiAttr,
        menuHasUiAttr,
        menuClosedAfterToggleClick,
        focusBackAfterEscape,
        dialogDir,
        dialogUiAttr,
        detailHasVideoTag,
        detailHasPosterImg,
        styleCleanedAfterNativeClose,
        openerRestored,
        upgradedSrc,
        avatarPreserved,
        recycledMediaUpgraded,
        playCallsAfterToggleOffOn
      };
    });

    assert.equal(out.extracted.displayName, "Alice 🔥 Dev");
    assert.equal(out.extracted.media[0]?.ownership, "own", "own photo inside <a role=link> must stay own");
    assert.equal(out.extracted.media[0]?.ownerHandle, "alice");
    assert.equal(out.triggerHasUiAttr, true);
    assert.equal(out.menuHasUiAttr, true);
    assert.equal(out.menuClosedAfterToggleClick, true);
    assert.equal(out.focusBackAfterEscape, true);
    assert.equal(out.dialogDir, "rtl");
    assert.equal(out.dialogUiAttr, "1");
    assert.equal(out.detailHasVideoTag, false, "HLS .m3u8 URL must not be placed in <video src>");
    assert.equal(out.detailHasPosterImg, true, "HLS video must fall back to poster image");
    assert.equal(out.styleCleanedAfterNativeClose, true);
    assert.equal(out.openerRestored, true);
    assert.match(out.upgradedSrc, /name=orig/);
    assert.equal(out.avatarPreserved, true, "recycled <img> must never be clobbered with prior photo URL");
    assert.equal(out.recycledMediaUpgraded, true, "recycled <img> with new media URL must be upgraded");
    assert.equal(out.playCallsAfterToggleOffOn, 0, "disabling keepVideoPlaying must clear stale pausedByBlur entries");

    // 6. Export viewer renders captured photo without explicit entry.type and localizes #records aria-label
    const viewerPage = await browser.newPage({ viewport: { width: 1000, height: 800 } });
    await viewerPage.setContent(viewerHtml);
    const viewerOut = await viewerPage.evaluate(() => {
      const img = document.querySelector(".media-item img");
      const regionLabel = document.getElementById("records")?.getAttribute("aria-label");
      return {
        hasPhotoImg: img !== null && img.getAttribute("src") === "media/no-mime.jpg",
        regionLabel
      };
    });
    assert.equal(viewerOut.hasPhotoImg, true, "captured photo without entry.type must still render <img>");
    assert.ok(viewerOut.regionLabel && viewerOut.regionLabel === "Aviary archive");
  } finally {
    await browser.close();
  }
});
