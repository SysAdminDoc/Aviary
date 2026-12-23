import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";
import {
  buildProfileMediaGallery,
  mediaDedupeKey,
  parseProfileMediaRoute
} from "../src/features/media/profile-gallery.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

test("parseProfileMediaRoute recognizes X profile media routes and ignores reserved routes", () => {
  assert.deepEqual(parseProfileMediaRoute("/alice/media"), { handle: "alice", tab: "media" });
  assert.deepEqual(parseProfileMediaRoute("/alice/media/photos"), { handle: "alice", tab: "photos" });
  assert.deepEqual(parseProfileMediaRoute("/alice/media/videos"), { handle: "alice", tab: "videos" });
  assert.deepEqual(parseProfileMediaRoute("/alice/photo"), { handle: "alice", tab: "photos" });
  assert.deepEqual(parseProfileMediaRoute("/alice"), { handle: "alice", tab: "profile" });
  assert.equal(parseProfileMediaRoute("/home"), null);
  assert.equal(parseProfileMediaRoute("/i/bookmarks"), null);
  assert.equal(parseProfileMediaRoute("/explore"), null);
  assert.equal(parseProfileMediaRoute("/alice/status/1900000000000000020"), null);
});

test("buildProfileMediaGallery labels ownership, collapses duplicates keeping best quality, and supports ungrouped mode", () => {
  const records = [
    {
      tweetId: "1900000000000000020",
      handle: "alice",
      displayName: "Alice",
      text: "Original landscape photo",
      capturedAt: "2026-06-02T00:00:00.000Z",
      createdAt: "2026-06-02T00:00:00.000Z",
      surface: "profile",
      permalink: "https://x.com/alice/status/1900000000000000020",
      media: [
        {
          kind: "photo",
          url: "https://pbs.twimg.com/media/AviaryFixtureOne.jpg?name=small",
          width: 680,
          height: 510,
          altText: "Mountain ridge at sunrise"
        }
      ]
    },
    {
      tweetId: "1900000000000000021",
      handle: "alice",
      displayName: "Alice",
      text: "Same photo higher res + quote video + link preview",
      capturedAt: "2026-06-03T00:00:00.000Z",
      createdAt: "2026-06-03T00:00:00.000Z",
      surface: "profile",
      permalink: "https://x.com/alice/status/1900000000000000021",
      media: [
        {
          kind: "photo",
          url: "https://pbs.twimg.com/media/AviaryFixtureOne.jpg?name=orig",
          width: 2048,
          height: 1536
        },
        {
          kind: "video",
          url: "https://video.twimg.com/ext_tw_video/AviaryVideoPostOne.mp4",
          poster: "https://pbs.twimg.com/ext_tw_video_thumb/AviaryVideoPostOne.jpg",
          attribution: { scope: "quote", handle: "bob" }
        },
        {
          kind: "photo",
          url: "https://pbs.twimg.com/card_img/AviaryFixtureCard.jpg",
          attribution: { scope: "card", handle: null }
        }
      ]
    },
    {
      tweetId: "1900000000000000022",
      handle: "carol",
      displayName: "Carol",
      text: "Another account with anonymous quote",
      capturedAt: "2026-06-01T00:00:00.000Z",
      createdAt: "2026-06-01T00:00:00.000Z",
      surface: "home",
      permalink: "https://x.com/carol/status/1900000000000000022",
      media: [
        { kind: "photo", url: "https://pbs.twimg.com/media/AviaryFixtureOther.jpg" },
        {
          kind: "photo",
          url: "https://pbs.twimg.com/media/AviaryFixtureAnonQuote.jpg",
          attribution: { scope: "quote", handle: null }
        }
      ]
    }
  ];

  assert.equal(
    mediaDedupeKey(records[0].media[0]),
    mediaDedupeKey(records[1].media[0]),
    "pbs.twimg.com size variants must share a canonical dedupe key"
  );

  const deduped = buildProfileMediaGallery(records, { handle: "alice", hideDuplicates: true });
  assert.equal(deduped.totalRaw, 4);
  assert.equal(deduped.duplicateCount, 1);
  assert.equal(deduped.items.length, 3);
  assert.deepEqual(deduped.handles, ["alice", "carol"]);

  const mergedPhoto = deduped.items.find((i) => i.ownership === "own");
  assert.ok(mergedPhoto);
  assert.equal(mergedPhoto.media.width, 2048, "higher-resolution variant should win deduplication");
  assert.equal(mergedPhoto.altText, "Mountain ridge at sunrise", "alt text should be preserved across duplicate merge");
  assert.equal(mergedPhoto.duplicateCount, 2);

  const quoteVideo = deduped.items.find((i) => i.ownership === "quote");
  assert.equal(quoteVideo?.ownerHandle, "bob");
  assert.equal(quoteVideo?.kind, "video");

  const cardPreview = deduped.items.find((i) => i.ownership === "card");
  assert.ok(cardPreview);

  const ungrouped = buildProfileMediaGallery(records, { handle: "alice", hideDuplicates: false });
  assert.equal(ungrouped.items.length, 4);

  const carolGallery = buildProfileMediaGallery(records, { handle: "carol" });
  const anonQuote = carolGallery.items.find((i) => i.ownership === "quote");
  assert.equal(anonQuote?.ownerHandle, null, "null quote author must never fall back to quoting post handle");
});

test("Profile Media Gallery dialog supports keyboard/screen-reader nav, ownership badges, duplicate toggle, and blob cleanup", async () => {
  const temp = await mkdtemp(path.join(tmpdir(), "aviary-gallery-"));
  let bundleCode;
  try {
    const entry = path.join(temp, "entry.ts");
    await writeFile(
      entry,
      `export { openProfileMediaGallery, closeProfileMediaGallery } from ${JSON.stringify(abs("src/features/media/profile-gallery.ts"))};
export { DEFAULT_SETTINGS, cloneSettings } from ${JSON.stringify(abs("src/platform/settings.ts"))};`,
      "utf8"
    );
    const built = await build({
      entryPoints: [entry],
      bundle: true,
      write: false,
      format: "iife",
      globalName: "GalleryTest",
      platform: "browser",
      target: "es2022",
      define: { __AVIARY_VERSION__: JSON.stringify("1.54.0") }
    });
    bundleCode = built.outputFiles[0].text;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.setContent("<!doctype html><html><body></body></html>");
    await page.addScriptTag({ content: bundleCode });

    const out = await page.evaluate(async () => {
      const { openProfileMediaGallery, closeProfileMediaGallery, DEFAULT_SETTINGS, cloneSettings } = window.GalleryTest;
      const revoked = [];
      const origRevoke = URL.revokeObjectURL.bind(URL);
      URL.revokeObjectURL = (url) => {
        revoked.push(url);
        origRevoke(url);
      };

      const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
      const records = [
        {
          tweetId: "1900000000000000020",
          handle: "alice",
          displayName: "Alice",
          text: "Captured bytes photo",
          capturedAt: "2026-06-02T00:00:00.000Z",
          createdAt: "2026-06-02T00:00:00.000Z",
          surface: "profile",
          permalink: "https://x.com/alice/status/1900000000000000020",
          media: [
            {
              kind: "photo",
              url: "https://pbs.twimg.com/media/AviaryFixtureOne.png?name=orig",
              type: "image/png",
              bytes: pngBytes,
              sha256: "abc123",
              altText: "Captured diagram"
            }
          ]
        },
        {
          tweetId: "1900000000000000021",
          handle: "alice",
          displayName: "Alice",
          text: "Duplicate + quoted photo",
          capturedAt: "2026-06-03T00:00:00.000Z",
          createdAt: "2026-06-03T00:00:00.000Z",
          surface: "profile",
          permalink: "https://x.com/alice/status/1900000000000000021",
          media: [
            {
              kind: "photo",
              url: "https://pbs.twimg.com/media/AviaryFixtureOne.png?name=small",
              sha256: "abc123"
            },
            {
              kind: "photo",
              url: "https://pbs.twimg.com/media/AviaryFixtureQuote.jpg",
              attribution: { scope: "quote", handle: "bob" },
              altText: "Quoted chart"
            }
          ]
        }
      ];

      const ctx = { settings: cloneSettings(DEFAULT_SETTINGS), diagnostics: { info() {}, warn() {}, error() {} } };
      const res = openProfileMediaGallery(ctx, records, { handle: "alice" });
      const dialog = document.getElementById("av-profile-gallery-dialog");
      const tiles = [...dialog.querySelectorAll(".av-gallery-tile-btn")];
      const ariaLabels = tiles.map((b) => b.getAttribute("aria-label"));
      const gridRole = dialog.querySelector(".av-gallery-grid")?.getAttribute("role");
      const liveRole = dialog.querySelector(".av-gallery-subtitle")?.getAttribute("role");

      // Open detail view on first tile, step to Next, then Back to gallery
      tiles[0].click();
      const detailVisible = !dialog.querySelector(".av-gallery-detail").hidden;
      const detailText1 = dialog.querySelector(".av-gallery-detail").textContent;
      const nextBtn = [...dialog.querySelectorAll(".av-gallery-detail-nav button")].find((b) => b.textContent === "Next");
      nextBtn.click();
      const focusNotBackAfterNext = document.activeElement?.textContent !== "Back to gallery";
      const detailText2 = dialog.querySelector(".av-gallery-detail").textContent;
      const backBtn = [...dialog.querySelectorAll(".av-gallery-detail-nav button")].find((b) => b.textContent === "Back to gallery");
      backBtn.click();
      const detailHiddenAfterBack = dialog.querySelector(".av-gallery-detail").hidden;

      // Toggle Hide duplicates off -> 3 tiles instead of 2
      const dedupeBox = dialog.querySelector('.av-gallery-toggle input[type="checkbox"]');
      dedupeBox.checked = false;
      dedupeBox.dispatchEvent(new Event("change", { bubbles: true }));
      const tileCountUngrouped = dialog.querySelectorAll(".av-gallery-tile-btn").length;

      // Re-opening with an unknown handle adds explicit option & revokes previous blobs
      const revokedBeforeReopen = revoked.length;
      openProfileMediaGallery(ctx, records, { handle: "nobody_here" });
      const revokedIncreasedOnReopen = revoked.length > revokedBeforeReopen;
      const unknownSelectVal = document.querySelector("#av-profile-gallery-dialog .av-gallery-select")?.value;

      // closeProfileMediaGallery revokes blobs and removes dialog + style
      closeProfileMediaGallery();
      const removedAfterClose = document.getElementById("av-profile-gallery-dialog") === null;
      const styleRemovedAfterClose = document.getElementById("av-profile-gallery-style") === null;

      return {
        res,
        tileCount: tiles.length,
        ariaLabels,
        gridRole,
        liveRole,
        detailVisible,
        detailText1,
        detailText2,
        focusNotBackAfterNext,
        detailHiddenAfterBack,
        tileCountUngrouped,
        revokedIncreasedOnReopen,
        unknownSelectVal,
        removedAfterClose,
        styleRemovedAfterClose,
        revokedCount: revoked.length
      };
    });

    assert.deepEqual(out.res, { count: 2, duplicates: 1 });
    assert.equal(out.tileCount, 2);
    assert.equal(out.gridRole, "list");
    assert.equal(out.liveRole, "status");
    assert.ok(out.ariaLabels.some((l) => l.includes("@bob") && l.includes("Quoted by @alice") && l.includes("Quoted chart")));
    assert.ok(out.ariaLabels.some((l) => l.startsWith("Photo, @alice") && l.includes("2 copies")));
    assert.equal(out.detailVisible, true);
    assert.ok([out.detailText1, out.detailText2].some((text) => text.includes("Posted by @bob, quoted by @alice")));
    assert.equal(out.focusNotBackAfterNext, true, "stepping Next must not steal focus onto Back to gallery");
    assert.equal(out.detailHiddenAfterBack, true);
    assert.equal(out.tileCountUngrouped, 3);
    assert.equal(out.revokedIncreasedOnReopen, true, "re-opening gallery must revoke previous instance blobs");
    assert.equal(out.unknownSelectVal, "nobody_here", "unknown handle must have its own select option");
    assert.equal(out.removedAfterClose, true);
    assert.equal(out.styleRemovedAfterClose, true);
    assert.ok(out.revokedCount >= 1, "closing gallery must revoke created blob URLs");
  } finally {
    await browser.close();
  }
});
