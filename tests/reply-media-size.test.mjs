import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

/**
 * The themed full-width media rule reached posts it was never meant to reach.
 *
 * `inline-size: 100% !important; max-inline-size: none !important` is right for the post the
 * reader is looking at. Applied to every photo, video and GIF on the page it also caught the
 * replies under a conversation and the quoted post inside a tweet, whose media X deliberately
 * keeps small -- and since it removed X's own cap as well, each one grew to the full column and
 * pushed the thread off the screen.
 *
 * The fixture stands in for that cap with a plain 320px ceiling of its own, because the defect is
 * exactly that Aviary overrode the host's ceiling. A fixture without one could not tell the fixed
 * stylesheet from the broken one.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The ceiling the fixture stands X's own cap up as, plus the 1px border noir draws on each side. */
const CEILING_PX = 320;
const CEILING_WITH_BORDER_PX = CEILING_PX + 2;

const HOST_CSS = `
  body { margin: 0; background: #000; color: #fff; font: 15px system-ui, sans-serif; }
  [data-testid="primaryColumn"] { width: 600px; }
  [data-testid="cellInnerDiv"] { border-bottom: 1px solid #222; padding: 12px; }
  /* X's own ceiling on media, which Aviary must not lift for a post the reader is not on. */
  [data-testid="tweetPhoto"],
  [data-testid="videoComponent"] { display: block; max-width: 320px; height: 180px; background: #16181c; }
  [role="link"] { display: block; border: 1px solid #333; border-radius: 12px; padding: 8px; }
`;

const post = (id, extra = "") => `
  <div data-testid="cellInnerDiv">
    <article data-testid="tweet">
      <img data-testid="Tweet-User-Avatar" alt="" src="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==">
      <div data-testid="User-Name"><a href="/author">Author</a></div>
      <a href="/author/status/${id}">2h</a>
      <div data-testid="tweetText">post ${id}</div>
      <div data-testid="tweetPhoto" id="photo-${id}"></div>
      <div data-testid="videoComponent" id="video-${id}" aria-label="Embedded video"></div>
      ${extra}
    </article>
  </div>`;

const CONVERSATION = `<!doctype html><meta charset=utf-8><style>${HOST_CSS}</style>
<body><div data-testid="primaryColumn">${post("1")}${post("2")}${post("3")}</div></body>`;

const TIMELINE = `<!doctype html><meta charset=utf-8><style>${HOST_CSS}</style>
<body><div data-testid="primaryColumn">${post(
  "9",
  `<div role="link" tabindex="0">
     <div data-testid="User-Name"><a href="/quoted">Quoted</a></div>
     <div data-testid="tweetText">the quoted post</div>
     <div data-testid="tweetPhoto" id="photo-quote"></div>
   </div>`
)}</div></body>`;

const WIDE_MEDIA = `<!doctype html><meta charset=utf-8><style>
  * { box-sizing: border-box; }
  body { margin: 0; background: #000; color: #fff; font: 15px system-ui, sans-serif; }
  [data-testid="primaryColumn"] { width: 600px; }
  [data-testid="cellInnerDiv"] { width: 100%; }
  article[data-testid="tweet"] { width: 100%; padding: 24px 64px; }
  .media-frame { position: relative; width: 100%; aspect-ratio: 16 / 9; overflow: hidden; border: 1px solid #333; border-radius: 16px; }
  .media-frame > [data-testid="tweetPhoto"] { position: absolute; inset: 0; width: 100%; height: 100%; }
  [role="group"] { display: flex; width: 100%; max-width: 600px; }
  #quote { display: block; width: 100%; margin-top: 20px; border: 1px solid #333; padding: 12px; }
  #quote-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; }
  #quote-grid [data-testid="tweetPhoto"] { aspect-ratio: 4 / 3; min-width: 0; background: #16181c; }
</style><body><div data-testid="primaryColumn"><div data-testid="cellInnerDiv"><article data-testid="tweet">
  <div data-testid="User-Name"><a href="/author">Author</a></div>
  <a href="/author/status/55">2h</a>
  <div data-testid="tweetText">A wide post with bounded media.</div>
  <div class="media-frame" id="wide-media-frame"><div data-testid="tweetPhoto"></div></div>
  <div role="group" id="wide-actions"><button>Reply</button><button>Like</button></div>
  <div role="link" tabindex="0" id="quote">
    <div data-testid="User-Name"><a href="/quoted">Quoted author</a></div>
    <div id="quote-grid">
      <div data-testid="tweetPhoto"></div><div data-testid="tweetPhoto"></div>
      <div data-testid="tweetPhoto"></div><div data-testid="tweetPhoto"></div>
    </div>
  </div>
</article></div></div></body>`;

const STALE_HEIGHT_MEDIA = `<!doctype html><meta charset=utf-8><style>
  * { box-sizing: border-box; }
  body { margin: 0; background: #000; color: #fff; }
  [data-testid="primaryColumn"] { width: 600px; }
  article[data-testid="tweet"] { width: 100%; padding: 24px 64px; }
  #stale-height-frame {
    position: relative;
    width: 100%;
    height: 820px;
    overflow: hidden;
    border: 1px solid #333;
    border-radius: 16px;
  }
  #stale-height-frame > [data-testid="tweetPhoto"] {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
</style><body><div data-testid="primaryColumn"><div data-testid="cellInnerDiv"><article data-testid="tweet">
  <div data-testid="User-Name"><a href="/author">Author</a></div>
  <a href="/author/status/88">2h</a>
  <div data-testid="tweetText">A host frame whose stale height must not take over the viewport.</div>
  <div id="stale-height-frame"><div data-testid="tweetPhoto"></div></div>
</article></div></div></body>`;

/** The rebuilt client's video: no clipped rounded box, an aspect-ratio wrapper sizes the player. */
const REBUILT_VIDEO = `<!doctype html><meta charset=utf-8><style>
  * { box-sizing: border-box; }
  body { margin: 0; background: #000; color: #fff; }
  [data-testid="primaryColumn"] { width: 100%; }
  article[data-testid="tweet"] { width: 100%; padding: 24px 16px; }
  [data-testid="videoComponent"] { position: relative; aspect-ratio: 16 / 9; }
  video { display: block; width: 100%; height: 100%; }
</style><body><div data-testid="primaryColumn"><div data-testid="cellInnerDiv"><article data-testid="tweet">
  <div data-testid="User-Name"><a href="/author">Author</a></div>
  <a href="/author/status/77">2h</a>
  <div data-testid="tweetText">A rebuilt-client video post.</div>
  <div id="sizing-wrapper" style="position: relative; aspect-ratio: 1.76752 / 1">
    <div data-testid="videoPlayer" role="group" data-press-control style="aspect-ratio: 1.76752 / 1">
      <div data-testid="videoComponent"><video></video></div>
    </div>
  </div>
</article></div></div></body>`;

/**
 * The signed-in client's media: React Native Web lays every div out as a flex column, the frame is
 * a clipped, bordered box, and the media inside is absolutely positioned over a percentage-padding
 * spacer, so none of it gives the frame a width of its own.
 */
const FLEX_COLUMN_MEDIA = `<!doctype html><meta charset=utf-8><style>
  * { box-sizing: border-box; }
  body { margin: 0; background: #000; color: #fff; }
  div, article { display: flex; flex-direction: column; position: relative; }
  article[data-testid="tweet"] { padding: 24px 16px; }
  #flex-frame { overflow: hidden; border: 1px solid #333; border-radius: 16px; }
  #flex-spacer { width: 100%; padding-bottom: 56.25%; }
  #flex-fill, [data-testid="videoPlayer"] { position: absolute; inset: 0; }
  video { position: absolute; inset: 0; width: 100%; height: 100%; }
</style><body><div data-testid="primaryColumn"><div data-testid="cellInnerDiv"><article data-testid="tweet">
  <div data-testid="User-Name"><a href="/author">Author</a></div>
  <a href="/author/status/66">2h</a>
  <div data-testid="tweetText">A signed-in video post.</div>
  <div><div id="flex-frame"><div data-testid="tweetPhoto"><div style="overflow: hidden">
    <div id="flex-spacer"></div>
    <div id="flex-fill"><div data-testid="videoPlayer"><video></video></div></div>
  </div></div></div></div>
</article></div></div></body>`;

let browser;
let temp;
let bundle;

before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "aviary-reply-media-"));
  bundle = path.join(temp, "theme.js");
  await build({
    entryPoints: [path.join(root, "src/features/appearance/theme.ts")],
    outfile: bundle,
    bundle: true,
    format: "iife",
    globalName: "AviaryTheme",
    platform: "browser",
    target: "es2022",
    logLevel: "silent"
  });
  browser = await chromium.launch({ headless: true });
});

after(async () => {
  await browser?.close();
  await rm(temp, { recursive: true, force: true });
});

/** Serves one of the fixtures above at a real x.com URL, themed, and measures what it drew. */
async function measure(url, body, selectors, viewportWidth = 1280) {
  const page = await browser.newPage({ viewport: { width: viewportWidth, height: 900 } });
  try {
    await page.route("https://x.com/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body })
    );
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.addScriptTag({ path: bundle });
    await page.evaluate(() => {
      const style = document.createElement("style");
      style.textContent = AviaryTheme.THEME_CSS;
      document.head.append(style);
      AviaryTheme.applyTheme({
        appearance: {
          theme: "noir",
          denseMode: false,
          timelineWidth: "wide",
          hideBorders: false,
          hideCounts: false,
          restoreChirp: false
        },
        accessibility: { highContrast: false, reduceMotion: "never" }
      });
    });
    return await page.evaluate((wanted) => {
      const out = { roles: {}, heights: {}, tops: {}, maxInlineSizes: {} };
      for (const [name, selector] of Object.entries(wanted)) {
        const node = document.querySelector(selector);
        out[name] = node ? Math.round(node.getBoundingClientRect().width) : null;
        out.heights[name] = node ? Math.round(node.getBoundingClientRect().height) : null;
        out.tops[name] = node ? Math.round(node.getBoundingClientRect().top) : null;
        out.maxInlineSizes[name] = node ? getComputedStyle(node).maxInlineSize : null;
      }
      out.roles.focal = document.querySelectorAll('article[data-av-conversation-role="focal"]').length;
      out.roles.reply = document.querySelectorAll('article[data-av-conversation-role="reply"]').length;
      out.mediaHeightPercent = AviaryTheme.MEDIA_MAX_VIEWPORT_HEIGHT_PERCENT;
      out.contextCeiling = AviaryTheme.CONTEXT_MEDIA_MAX_WIDTH_PX;
      out.primaryMediaCeiling = AviaryTheme.PRIMARY_MEDIA_MAX_WIDTH_PX;
      out.columnCeiling = AviaryTheme.WIDE_COLUMN_MAX_WIDTH_PX;
      out.actionCeiling = AviaryTheme.POST_ACTION_MAX_WIDTH_PX;
      out.mediaFrames = document.querySelectorAll('[data-av-media-frame]').length;
      out.contexts = document.querySelectorAll('[data-av-media-context="embedded"]').length;
      out.scrollWidth = document.documentElement.scrollWidth;
      out.viewportWidth = document.documentElement.clientWidth;
      return out;
    }, selectors);
  } finally {
    await page.close();
  }
}

test("a reply's photo, video and GIF keep the size X gave them", async () => {
  const seen = await measure("https://x.com/author/status/1", CONVERSATION, {
    focalPhoto: "#photo-1",
    focalVideo: "#video-1",
    replyPhoto: "#photo-2",
    replyVideo: "#video-2",
    lastReplyPhoto: "#photo-3"
  });

  assert.equal(seen.roles.focal, 1, "the fixture must produce one focal post");
  assert.equal(seen.roles.reply, 2, "and two replies, or this proves nothing about replies");

  assert.ok(
    seen.focalPhoto > 500,
    `the post being read still fills the column, saw ${seen.focalPhoto}px`
  );
  assert.ok(seen.focalVideo > 500, `and so does its video, saw ${seen.focalVideo}px`);

  assert.ok(
    seen.replyPhoto <= CEILING_WITH_BORDER_PX,
    `a reply's photo keeps the host's ceiling, saw ${seen.replyPhoto}px`
  );
  assert.ok(
    seen.replyVideo <= CEILING_WITH_BORDER_PX,
    `and so does a reply's video or GIF, saw ${seen.replyVideo}px`
  );
  assert.ok(
    seen.lastReplyPhoto <= CEILING_WITH_BORDER_PX,
    `every reply, not just the first, saw ${seen.lastReplyPhoto}px`
  );
});

test("a quoted post's media is not stretched either", async () => {
  const seen = await measure("https://x.com/home", TIMELINE, {
    hostPhoto: "#photo-9",
    quotedPhoto: "#photo-quote"
  });

  assert.ok(
    seen.hostPhoto > 500,
    `the post's own photo still fills the column, saw ${seen.hostPhoto}px`
  );
  assert.ok(
    seen.quotedPhoto <= CEILING_WITH_BORDER_PX,
    `the quoted post's photo keeps the host's ceiling, saw ${seen.quotedPhoto}px`
  );
});

/**
 * Opening a reply's permalink renders the parent chain above it, so the post being read is not the
 * first cell on the page.
 *
 * The focal post was picked by DOM order, which made the parent focal and the post the reader
 * actually opened a "reply". That only shifted typography until media sizing started reading the
 * same marker; then the post being read had its media capped and the parent got the full-width
 * treatment, which is the acceptance criterion inverted.
 */
test("the post the route names is the focal one, not whichever renders first", async () => {
  const seen = await measure("https://x.com/author/status/2", CONVERSATION, {
    parentPhoto: "#photo-1",
    readPhoto: "#photo-2",
    replyPhoto: "#photo-3"
  });

  assert.equal(seen.roles.focal, 1, "exactly one post is the focal one");
  assert.ok(
    seen.readPhoto > 500,
    `the post the URL names must fill the column, saw ${seen.readPhoto}px`
  );
  assert.ok(
    seen.parentPhoto <= CEILING_WITH_BORDER_PX,
    `the parent above it is context, not the subject, saw ${seen.parentPhoto}px`
  );
  assert.ok(
    seen.replyPhoto <= CEILING_WITH_BORDER_PX,
    `and the reply below it keeps X's ceiling, saw ${seen.replyPhoto}px`
  );
});

/**
 * Filling the column is not the same as making media taller than the browser window.
 *
 * A fixed pixel cap makes an ultrawide post look needlessly small, while an unlimited frame can put
 * its caption a screen away. The intrinsic aspect ratio and viewport height give both shapes a
 * useful width without letting a portrait or video take over the page.
 */
test("media on the post being read fills useful width without growing taller than the viewport", async () => {
  for (const viewportWidth of [1280, 1920, 2560]) {
    const seen = await measure(
      "https://x.com/home",
      TIMELINE,
      { photo: "#photo-9", video: "#video-9", column: '[data-testid="primaryColumn"]' },
      viewportWidth
    );
    const aspectRatio = 16 / 9;
    const ceilingWithBorder = Math.round((900 * seen.mediaHeightPercent * aspectRatio) / 100) + 2;

    assert.equal(
      seen.column,
      Math.min(viewportWidth, seen.columnCeiling),
      `wide must fill ordinary screens and stop at its reading ceiling, saw ${seen.column}px`
    );
    assert.ok(
      seen.photo <= Math.min(ceilingWithBorder, seen.primaryMediaCeiling) + 2,
      `a photo must respect the media and viewport ceilings, saw ${seen.photo}px at ${viewportWidth}px`
    );
    assert.ok(
      seen.video <= Math.min(ceilingWithBorder, seen.primaryMediaCeiling) + 2,
      `and so must a video, saw ${seen.video}px at ${viewportWidth}px`
    );
    // It must still be larger than the ceiling X itself would have given it, or the rule has been
    // undone rather than bounded.
    assert.ok(
      seen.photo > CEILING_WITH_BORDER_PX,
      `media on the post being read should still beat X's own cap, saw ${seen.photo}px`
    );
  }
});

test("wide posts balance the reading lane, media, controls and quote galleries", async () => {
  const seen = await measure(
    "https://x.com/home",
    WIDE_MEDIA,
    {
      column: '[data-testid="primaryColumn"]',
      article: 'article[data-testid="tweet"]',
      text: '[data-testid="tweetText"]',
      frame: "#wide-media-frame",
      actions: "#wide-actions",
      quote: "#quote",
      quoteTile: "#quote-grid [data-testid=\"tweetPhoto\"]"
    },
    1920
  );

  assert.equal(seen.column, seen.columnCeiling, `wide column missed its ${seen.columnCeiling}px ceiling`);
  assert.equal(seen.article, seen.column, "the post must use the bounded wide column");
  const mediaCeiling = Math.round((900 * seen.mediaHeightPercent * (16 / 9)) / 100) + 2;
  assert.ok(
    seen.frame <= Math.min(mediaCeiling, seen.primaryMediaCeiling) + 2,
    `the media frame exceeded its balanced ceiling: ${seen.frame}px`
  );
  assert.ok(seen.frame > 900, `wide media was needlessly shrunk to ${seen.frame}px`);
  assert.ok(seen.actions <= seen.actionCeiling + 2, `the action row sprawled to ${seen.actions}px`);
  assert.ok(seen.actions >= 700, `the action row was cramped to ${seen.actions}px`);
  assert.ok(seen.text > seen.actions, "post text should use more of the reading lane than its controls");
  assert.equal(seen.maxInlineSizes.text, "none", "wide text kept a character-count ceiling");
  assert.ok(
    seen.quote <= seen.contextCeiling + 2,
    `the quoted post exceeded ${seen.contextCeiling}px: ${seen.quote}px`
  );
  assert.ok(seen.quoteTile < seen.quote / 2, "quote gallery tiles were expanded independently");
  assert.equal(seen.mediaFrames, 1, "only the post's own media frame should be stamped");
  assert.equal(seen.contexts, 1, "the quote must be bounded as one component");
  assert.ok(seen.scrollWidth <= seen.viewportWidth + 1, "media created horizontal page overflow");
});

test("capped video on the rebuilt client leaves no empty band under it", async () => {
  const seen = await measure(
    "https://x.com/home",
    REBUILT_VIDEO,
    { wrapper: "#sizing-wrapper", player: '[data-testid="videoPlayer"]' },
    1920
  );

  assert.ok(
    seen.wrapper <= seen.primaryMediaCeiling + 2,
    `the media is capped at ${seen.primaryMediaCeiling}px, saw ${seen.wrapper}px`
  );
  assert.ok(
    Math.abs(seen.heights.wrapper - seen.heights.player) <= 2,
    `the wrapper must end with the video, saw ${seen.heights.wrapper}px around a ${seen.heights.player}px player`
  );
});

test("media in the signed-in client's flex columns keeps its size instead of collapsing", async () => {
  const seen = await measure(
    "https://x.com/author/status/66",
    FLEX_COLUMN_MEDIA,
    { frame: "#flex-frame", video: "video" },
    1920
  );

  assert.equal(seen.mediaFrames, 1, "the clipped, bordered box must be the stamped frame");
  assert.ok(seen.frame > 900, `the frame collapsed to ${seen.frame}px wide`);
  assert.ok(seen.frame <= seen.primaryMediaCeiling + 2, `the frame passed its cap at ${seen.frame}px`);
  assert.ok(seen.heights.video > 400, `the video collapsed to ${seen.heights.video}px tall`);
  assert.ok(
    // Noir draws a 1px border on the frame and on each nested media box; a stacked 16px gap is the bug.
    seen.tops.video - seen.tops.frame <= 4,
    `the video starts ${seen.tops.video - seen.tops.frame}px below the top of its frame`
  );
});

test("a stale host height cannot make wide media taller than the viewport ceiling", async () => {
  const seen = await measure(
    "https://x.com/home",
    STALE_HEIGHT_MEDIA,
    { frame: "#stale-height-frame" },
    1920
  );
  const viewportCeiling = Math.round((900 * 72) / 100);

  assert.ok(
    seen.heights.frame <= viewportCeiling,
    `the media frame exceeded the ${viewportCeiling}px viewport ceiling: ${seen.heights.frame}px`
  );
});
