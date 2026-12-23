import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replace(/\\/g, "/");

test("Post-to-image card extracts author/timestamp/permalink/ownership/alt text, renders PNG locally, copies inside click gesture with permalink, and downloads cleanly", async () => {
  const temp = await mkdtemp(path.join(tmpdir(), "aviary-postcard-"));
  let bundleCode;
  try {
    const entry = path.join(temp, "entry.ts");
    await writeFile(
      entry,
      `export {
  extractPostCardFromArticle,
  renderPostCardCanvas,
  renderPostCardPng,
  canCopyPngToClipboard,
  copyPostCardInGesture,
  downloadPostCardPng
} from ${JSON.stringify(abs("src/features/media/post-card.ts"))};
export { postCardFeature } from ${JSON.stringify(abs("src/features/media/post-card-feature.ts"))};
export { DEFAULT_SETTINGS, cloneSettings } from ${JSON.stringify(abs("src/platform/settings.ts"))};`,
      "utf8"
    );
    const built = await build({
      entryPoints: [entry],
      bundle: true,
      write: false,
      format: "iife",
      globalName: "PostCardTest",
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
    await page.setContent(`<!doctype html><html><body>
      <article data-testid="tweet">
        <div data-testid="User-Name"><span>Alice Example</span><span>@alice</span></div>
        <a href="/alice/status/1900000000000000020"><time datetime="2025-03-13T01:44:34.949Z">Mar 13</time></a>
        <div data-testid="tweetText">Local-first post card carrying explicit alt text and ownership labels.</div>
        <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/AviaryFixtureOne.jpg" alt="Sunset ridge above coastal fog"></div>
        <div role="link">
          <a href="/bob/status/1900000000000000021">Bob</a>
          <div data-testid="tweetText">Quoted caption</div>
          <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/AviaryFixtureTwo.jpg" alt="Quoted bar chart"></div>
        </div>
        <div role="group"><button type="button" data-testid="like">Like</button></div>
      </article>
    </body></html>`);
    await page.addScriptTag({ content: bundleCode });

    const out = await page.evaluate(async () => {
      const {
        extractPostCardFromArticle,
        renderPostCardPng,
        canCopyPngToClipboard,
        copyPostCardInGesture,
        downloadPostCardPng,
        postCardFeature,
        DEFAULT_SETTINGS,
        cloneSettings
      } = window.PostCardTest;

      const article = document.querySelector('article[data-testid="tweet"]');
      const extracted = extractPostCardFromArticle(article, "dark");

      // Render valid PNG bytes (PNG magic signature 89 50 4E 47)
      const blob = await renderPostCardPng(extracted);
      const headerBytes = [...new Uint8Array(await blob.arrayBuffer()).slice(0, 8)];

      // Verify ClipboardItem.supports feature-detection and synchronous write with image/png + text/plain
      const writtenItems = [];
      let syncWriteCalled = false;
      class FakeClipboardItem {
        constructor(map) {
          this.map = map;
          this.types = Object.keys(map);
        }
        static supports(type) {
          return type === "image/png" || type === "text/plain";
        }
      }
      window.ClipboardItem = FakeClipboardItem;
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          write(items) {
            syncWriteCalled = true;
            writtenItems.push(...items);
            return Promise.resolve();
          }
        }
      });

      const canCopy = canCopyPngToClipboard();
      const copyPromise = copyPostCardInGesture(extracted);
      const calledSynchronouslyInGesture = syncWriteCalled;
      const copyRes = await copyPromise;
      const clipTypes = writtenItems[0]?.types ?? [];
      const plainBlob = await writtenItems[0]?.map?.["text/plain"];
      const copiedPermalink = plainBlob ? await plainBlob.text() : "";

      // Verify downloadPostCardPng produces sanitized filename
      const dlFilename = await downloadPostCardPng(extracted);

      // Verify postCardFeature lifecycle (off by default -> no button & does not clobber existing toast; on -> button + aria-expanded + menu; destroy -> clean)
      const foreignToast = document.createElement("div");
      foreignToast.id = "av-feature-toast";
      document.body.append(foreignToast);
      const offSettings = cloneSettings(DEFAULT_SETTINGS);
      const ctxOff = { settings: offSettings, diagnostics: { info() {}, warn() {}, error() {} } };
      postCardFeature.init(ctxOff);
      postCardFeature.apply(ctxOff, document, []);
      const triggerWhenOff = document.querySelector("[data-av-card-trigger]") !== null;
      const foreignToastPreservedWhenOff = document.getElementById("av-feature-toast") !== null;
      foreignToast.remove();

      // Verify textless outer post quoting another post never bleeds quoted tweetText into outer post
      const textless = document.createElement("article");
      textless.setAttribute("data-testid", "tweet");
      textless.innerHTML = `
        <a href="/carol/status/1900000000000000022"><time datetime="2025-03-13T01:44:34.949Z">Mar 13</time></a>
        <div data-testid="quoteTweet">
          <div data-testid="User-Name"><span>Quoted User</span><span>@quoted</span></div>
          <div data-testid="tweetText">Quoted body must not bleed</div>
          <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/AviaryFixtureQuote.jpg" alt="Quote photo"></div>
        </div>
      `;
      const extractedTextless = extractPostCardFromArticle(textless, "dark");

      const onSettings = cloneSettings(DEFAULT_SETTINGS);
      onSettings.media.postCardButton = true;
      const ctxOn = { settings: onSettings, diagnostics: { info() {}, warn() {}, error() {} } };
      postCardFeature.init(ctxOn);
      const trigger = document.querySelector("[data-av-card-trigger]");
      const triggerWhenOn = trigger !== null;
      const expandedBefore = trigger?.getAttribute("aria-expanded");
      trigger?.click();
      const expandedOpen = trigger?.getAttribute("aria-expanded");
      const menuOpen = document.querySelector(".av-card-menu") !== null;
      postCardFeature.destroy(ctxOn);
      const triggerAfterDestroy = document.querySelector("[data-av-card-trigger]") !== null;
      const menuAfterDestroy = document.querySelector(".av-card-menu") !== null;

      return {
        extracted,
        extractedTextless,
        pngSize: blob.size,
        headerBytes,
        canCopy,
        calledSynchronouslyInGesture,
        copyRes,
        clipTypes,
        copiedPermalink,
        dlFilename,
        triggerWhenOff,
        foreignToastPreservedWhenOff,
        triggerWhenOn,
        expandedBefore,
        expandedOpen,
        menuOpen,
        triggerAfterDestroy,
        menuAfterDestroy
      };
    });

    assert.equal(out.extracted.displayName, "Alice Example");
    assert.equal(out.extracted.handle, "alice");
    assert.equal(out.extracted.tweetId, "1900000000000000020");
    assert.equal(out.extracted.timestamp, "2025-03-13 01:44 UTC");
    assert.equal(out.extracted.permalink, "https://x.com/alice/status/1900000000000000020");
    assert.equal(out.extracted.media.length, 2);
    assert.deepEqual(out.extracted.media[0], {
      kind: "photo",
      ownership: "own",
      ownerHandle: "alice",
      altText: "Sunset ridge above coastal fog"
    });
    assert.deepEqual(out.extracted.media[1], {
      kind: "photo",
      ownership: "quote",
      ownerHandle: "bob",
      altText: "Quoted bar chart"
    });
    assert.ok(out.pngSize > 5000, "rendered PNG card should have non-trivial image bytes");
    assert.deepEqual(out.headerBytes, [137, 80, 78, 71, 13, 10, 26, 10], "output must be valid PNG");
    assert.equal(out.canCopy, true);
    assert.equal(out.calledSynchronouslyInGesture, true, "navigator.clipboard.write must run synchronously inside the click gesture");
    assert.deepEqual(out.copyRes, { copied: true, withPermalink: true });
    assert.deepEqual(out.clipTypes.sort(), ["image/png", "text/plain"]);
    assert.equal(out.copiedPermalink, "https://x.com/alice/status/1900000000000000020");
    assert.equal(out.dlFilename, "aviary-card-alice_1900000000000000020.png");
    assert.equal(out.triggerWhenOff, false);
    assert.equal(out.foreignToastPreservedWhenOff, true, "disabled postCardFeature must not clobber other features' toasts");
    assert.equal(out.extractedTextless.handle, "carol");
    assert.equal(out.extractedTextless.text, "", "quoted tweet text must never bleed into textless outer post");
    assert.equal(out.extractedTextless.media[0]?.ownership, "quote");
    assert.equal(out.triggerWhenOn, true);
    assert.equal(out.expandedBefore, "false");
    assert.equal(out.expandedOpen, "true");
    assert.equal(out.menuOpen, true);
    assert.equal(out.triggerAfterDestroy, false);
    assert.equal(out.menuAfterDestroy, false);

    const words = await page.evaluate(() => {
      const { extractPostCardFromArticle, renderPostCardCanvas, postCardFeature, DEFAULT_SETTINGS, cloneSettings } =
        window.PostCardTest;
      const drawn = [];
      const fillText = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (text, x, ...rest) {
        drawn.push({ text: text.replace(/[^\S ]|\p{Cf}/gu, ""), side: this.textAlign, x });
        return fillText.call(this, text, x, ...rest);
      };
      const draw = (card) => {
        drawn.length = 0;
        const canvas = renderPostCardCanvas(card);
        return { lines: drawn.splice(0), height: canvas.height / 2 };
      };
      const card = extractPostCardFromArticle(document.querySelector('article[data-testid="tweet"]'));
      const bare = { ...card, text: "", media: [{ ...card.media[0], altText: "" }, { kind: "video", ownership: "card", ownerHandle: null, altText: "" }] };
      const labels = { photo: "صورة", video: "فيديو", quoted: "منشور مقتبس", linkPreview: "معاينة رابط", noText: "هذا المنشور بلا نص." };
      const settings = cloneSettings(DEFAULT_SETTINGS);
      settings.media.postCardButton = true;
      settings.i18n.locale = "de";
      const ctx = { settings, diagnostics: { info() {}, warn() {}, error() {} } };
      postCardFeature.init(ctx);
      document.querySelector("[data-av-card-trigger]").click();
      drawn.length = 0;
      document.querySelector(".av-card-menu button").click();
      const german = { lines: drawn.splice(0) };
      postCardFeature.destroy(ctx);
      const result = {
        german,
        described: draw(card),
        bare: draw(bare),
        plain: draw({ ...bare, media: [] }),
        arabic: draw({ ...bare, labels })
      };
      CanvasRenderingContext2D.prototype.fillText = fillText;
      return result;
    });
    const texts = (card) => card.lines.map((line) => line.text);
    assert.deepEqual(texts(words.described).slice(-6), [
      "Photo · @alice",
      "Sunset ridge above coastal fog",
      "Quoted post · Photo · @bob",
      "Quoted bar chart",
      "https://x.com/alice/status/1900000000000000020",
      "Aviary"
    ]);
    assert.deepEqual(
      texts(words.german).filter((text) => text.includes(" · @") && !text.startsWith("@")),
      ["Foto · @alice", "Zitierter Beitrag · Foto · @bob"],
      "a copied card speaks the language Aviary is set to"
    );
    assert.deepEqual(
      texts(words.bare).slice(2),
      ["This post has no text.", "Photo · @alice", "Link preview · Video", "https://x.com/alice/status/1900000000000000020", "Aviary"],
      "a picture nobody described says nothing about it"
    );
    assert.equal(words.bare.height - words.plain.height, 16 + 40 + 10 + 40, "the card is as tall as what it draws");
    assert.deepEqual(texts(words.arabic).slice(2, 5), ["هذا المنشور بلا نص.", "صورة · @alice", "معاينة رابط · فيديو"]);
    assert.deepEqual(words.arabic.lines.slice(2, 5).map((line) => line.side), ["right", "right", "right"]);
    assert.ok(words.arabic.lines[3].x > words.bare.lines[3].x + 400, "Arabic starts from the right edge");
  } finally {
    await browser.close();
  }
});
