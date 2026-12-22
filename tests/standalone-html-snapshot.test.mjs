import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright";
import { importSourceModule } from "./helpers/source-import.mjs";

const root = process.cwd();

// Valid 1x1 red PNG (68 bytes)
const TINY_PNG = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADUlEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
    "base64"
  )
);

async function bundleEntry(source) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "aviary-f451-"));
  const outfile = path.join(dir, "bundle.js");
  await build({
    stdin: {
      contents: source,
      resolveDir: root,
      loader: "ts"
    },
    bundle: true,
    format: "iife",
    globalName: "AviaryF451",
    outfile,
    platform: "browser",
    target: "es2022"
  });
  return { dir, outfile };
}

test("F451: formatStandaloneHtmlSnapshot enforces share-only audience, fail-closed merge, CSP, XSS escaping, safe MIME, and byte caps", async () => {
  const { formatStandaloneHtmlSnapshot } = await importSourceModule("src/features/export/formatters.ts");

  const records = [
    {
      tweetId: "1900000000000000020",
      handle: "alice",
      displayName: 'Alice <script>alert("x")</script>',
      text: 'Hello <b>world</b>\nLine 2 <img src=x onerror=alert(1)>',
      createdAt: "2025-03-13T01:44:34.949Z",
      capturedAt: "2025-03-13T02:00:00.000Z",
      surface: "home",
      permalink: "javascript:alert(1)",
      audience: "public",
      media: [
        // Short format token from collectExportRecords ("png") must inline properly
        {
          kind: "photo",
          url: "https://pbs.twimg.com/media/AviaryFixture1.png",
          type: "png",
          altText: 'A "red" <pixel>',
          bytes: TINY_PNG
        },
        // Authoritative HTTP Content-Type header ("image/svg+xml") overrides spoofed media.type ("image/png")
        {
          kind: "photo",
          url: "https://pbs.twimg.com/media/AviaryFixtureSpoof.png",
          type: "image/png",
          httpHeaders: { "Content-Type": "image/svg+xml; charset=utf-8" },
          bytes: new TextEncoder().encode("<svg onload=alert(1)></svg>")
        },
        // Disallowed explicit URL extension (.svg) with no type/header must NOT fall back to image/jpeg
        {
          kind: "photo",
          url: "https://pbs.twimg.com/media/AviaryFixtureExt.svg",
          bytes: new TextEncoder().encode("<svg></svg>")
        },
        // Oversized item over maxItemBytes
        {
          kind: "photo",
          url: "https://pbs.twimg.com/media/AviaryFixtureBig.jpg",
          type: "jpg",
          bytes: new Uint8Array(512)
        },
        // Missing bytes
        {
          kind: "photo",
          url: "https://pbs.twimg.com/media/AviaryFixtureRemote.jpg"
        },
        // Non-Uint8Array deserialized bytes must not poison inlinedBytes to NaN
        {
          kind: "photo",
          url: "https://pbs.twimg.com/media/AviaryFixtureBadBytes.png",
          type: "image/png",
          bytes: { 0: 1, 1: 2 }
        },
        // Attributed quote media with omitted audience must fail closed to "unknown"
        {
          kind: "photo",
          url: "https://pbs.twimg.com/media/AviaryFixtureQuote.png",
          type: "image/png",
          attribution: { scope: "quote", handle: "locked_user" },
          bytes: TINY_PNG
        }
      ]
    },
    // Duplicate of same tweetId with older public + newer protected: fail-closed merge MUST exclude it!
    {
      tweetId: "1900000000000000021",
      handle: "secret_user",
      displayName: "Secret",
      text: "Older public copy of a now-protected post",
      createdAt: "2025-03-13T01:45:34.949Z",
      capturedAt: "2025-03-13T02:00:00.000Z",
      surface: "home",
      permalink: "https://x.com/secret_user/status/1900000000000000021",
      audience: "public",
      media: []
    },
    {
      tweetId: "1900000000000000021",
      handle: "secret_user",
      displayName: "Secret",
      text: "Protected post must stay out by default",
      createdAt: "2025-03-13T01:45:34.949Z",
      capturedAt: "2025-03-13T02:01:00.000Z",
      surface: "home",
      permalink: "https://x.com/secret_user/status/1900000000000000021",
      audience: "protected",
      media: [
        {
          kind: "photo",
          url: "https://pbs.twimg.com/media/AviaryFixtureProtected.png",
          type: "image/png",
          bytes: TINY_PNG
        }
      ]
    },
    // Duplicate copy of the public post (dedup must NOT inflate excludedRecords!)
    {
      tweetId: "1900000000000000020",
      handle: "alice",
      displayName: 'Alice <script>alert("x")</script>',
      text: 'Hello <b>world</b>\nLine 2 <img src=x onerror=alert(1)>',
      createdAt: "2025-03-13T01:44:34.949Z",
      capturedAt: "2025-03-13T02:00:00.000Z",
      surface: "home",
      permalink: "javascript:alert(1)",
      audience: "unknown",
      media: []
    },
    {
      tweetId: "1900000000000000022",
      handle: "unknown_user",
      displayName: "Unknown",
      text: "Unknown audience post must stay out by default",
      createdAt: "2025-03-13T01:46:34.949Z",
      capturedAt: "2025-03-13T02:00:00.000Z",
      surface: "home",
      permalink: "https://x.com/unknown_user/status/1900000000000000022",
      audience: "unknown",
      media: []
    }
  ];

  const result = formatStandaloneHtmlSnapshot(records, {
    maxItemBytes: 256,
    maxInlineMediaBytes: 256,
    generatedAt: new Date("2026-12-21T12:00:00.000Z"),
    locale: "en"
  });

  const html = new TextDecoder().decode(result.artifact.data);

  assert.equal(result.includedRecords, 1);
  assert.equal(result.excludedRecords, 2, "deduplicated public post must not inflate excludedRecords");
  assert.equal(result.inlinedMedia, 1);
  assert.equal(result.omittedMedia, 6);
  assert.equal(result.inlinedBytes, TINY_PNG.byteLength);
  assert.doesNotMatch(html, /NaN bytes/);

  // Strict CSP blocks external scripts and fetches while allowing only data: media/images and inline styles
  assert.match(html, /http-equiv="Content-Security-Policy"/);
  assert.match(html, /default-src 'none'; img-src data:; media-src data:; style-src 'unsafe-inline'/);
  assert.doesNotMatch(html, /<script\b/i);
  assert.doesNotMatch(html, /javascript:/i);

  // Protected & unknown posts (including older public copy of protected post!) and quoted unknown media never leak
  assert.doesNotMatch(html, /Protected post must stay out/);
  assert.doesNotMatch(html, /Older public copy of a now-protected post/);
  assert.doesNotMatch(html, /Unknown audience post must stay out/);
  assert.doesNotMatch(html, /AviaryFixtureProtected/);
  assert.doesNotMatch(html, /AviaryFixtureQuote/);

  // Escaping and safe media embedding
  assert.match(html, /&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt;/);
  assert.match(html, /src="data:image\/png;base64,/);
  assert.doesNotMatch(html, /data:image\/svg\+xml/);
  assert.match(html, /Photo: this type of file can&#39;t be shown here\./);
  assert.match(html, /Photo: too big to include here \(512 bytes\)\./);
  assert.match(html, /Photo: this file wasn&#39;t saved\./);
  assert.match(html, /Photo: held back by the audience setting\./);

  // NaN byte caps fall back to safe defaults instead of disabling cap checks
  const nanCapRes = formatStandaloneHtmlSnapshot(
    [
      {
        tweetId: "1900000000000000023",
        handle: "alice",
        displayName: "Alice",
        text: "Oversized under default cap",
        createdAt: "2025-03-13T01:44:34.949Z",
        capturedAt: "2025-03-13T02:00:00.000Z",
        surface: "home",
        permalink: "https://x.com/alice/status/1900000000000000023",
        audience: "public",
        media: [
          {
            kind: "photo",
            url: "https://pbs.twimg.com/media/AviaryFixtureHuge.jpg",
            type: "image/jpeg",
            bytes: new Uint8Array(5 * 1024 * 1024)
          }
        ]
      }
    ],
    { maxInlineMediaBytes: Number.NaN, maxItemBytes: Number.NaN }
  );
  assert.equal(nanCapRes.inlinedMedia, 0, "NaN cap must fall back to default 4 MiB item cap and omit 5 MiB photo");
  assert.equal(nanCapRes.omittedMedia, 1);

  // Opt-in includeProtected includes protected posts
  const withProtected = formatStandaloneHtmlSnapshot(records, {
    audience: { includeProtected: true, includeUnknown: false },
    generatedAt: new Date("2026-12-21T12:00:00.000Z")
  });
  assert.equal(withProtected.includedRecords, 2);
  assert.equal(withProtected.excludedRecords, 1);
});

test("F451: exportStandaloneHtmlSnapshot merges checkpointStore audience before media fetch and renders offline in dark and light schemes", async (t) => {
  const { dir, outfile } = await bundleEntry(`
    export { DEFAULT_SETTINGS, cloneSettings } from "./src/platform/settings.ts";
    export { exportFeature, exportStandaloneHtmlSnapshot, getCheckpointStore } from "./src/features/export/export-feature.ts";
  `);
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const context = await browser.newContext({ colorScheme: "dark" });
  t.after(() => context.close());
  const page = await context.newPage();

  const htmlFixture = `
    <!doctype html>
    <html>
      <body>
        <main>
          <article data-testid="tweet">
            <div data-testid="User-Name"><a href="/alice">@alice</a></div>
            <a href="/alice/status/1900000000000000020"><time datetime="2025-03-13T01:44:34.949Z">Mar 13</time></a>
            <div data-testid="tweetText">Public post with photo</div>
            <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/AviaryFixturePub?format=png&name=orig" alt="Red pixel" /></div>
          </article>
          <article data-testid="tweet">
            <div data-testid="User-Name"><a href="/locked">@locked</a></div>
            <a href="/locked/status/1900000000000000021"><time datetime="2025-03-13T01:45:34.949Z">Mar 13</time></a>
            <div data-testid="tweetText">Protected post must not fetch or export</div>
            <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/AviaryFixtureLocked?format=png&name=orig" alt="Locked" /></div>
          </article>
        </main>
      </body>
    </html>
  `;
  await page.route("https://x.com/home", (route) =>
    route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: htmlFixture })
  );
  await page.route("https://pbs.twimg.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "image/png", body: Buffer.from(TINY_PNG) })
  );
  await page.goto("https://x.com/home", { waitUntil: "domcontentloaded" });
  await page.addScriptTag({ path: outfile });

  const exportRes = await page.evaluate(async (pngBytes) => {
    const { DEFAULT_SETTINGS, cloneSettings, exportFeature, exportStandaloneHtmlSnapshot, getCheckpointStore } =
      window.AviaryF451;
    const settings = cloneSettings(DEFAULT_SETTINGS);
    settings.export.captureMediaBytes = true;
    // Default share-only settings: includeProtected=false, includeUnknown=false
    const backing = new Map();
    const storage = {
      async get(k, fb) {
        return backing.has(k) ? structuredClone(backing.get(k)) : fb;
      },
      async set(k, v) {
        backing.set(k, structuredClone(v));
      }
    };
    const ctx = {
      settings,
      storage,
      route: { surface: "home", href: "https://x.com/home", path: "/home" },
      diagnostics: { info() {}, warn() {}, error() {} },
      auditLog: { async record() {} }
    };

    await exportFeature.init(ctx);
    const store = getCheckpointStore();
    await store.start("job-graphql", "home", ["json"], false);
    await store.append("job-graphql", [
      {
        tweetId: "1900000000000000020",
        handle: "alice",
        displayName: "Alice",
        text: "Public post with photo",
        createdAt: "2025-03-13T01:44:34.949Z",
        capturedAt: "2025-03-13T02:00:00.000Z",
        surface: "home",
        permalink: "https://x.com/alice/status/1900000000000000020",
        audience: "public",
        media: []
      },
      {
        tweetId: "1900000000000000021",
        handle: "locked",
        displayName: "Locked",
        text: "Protected post must not fetch or export",
        createdAt: "2025-03-13T01:45:34.949Z",
        capturedAt: "2025-03-13T02:00:00.000Z",
        surface: "home",
        permalink: "https://x.com/locked/status/1900000000000000021",
        audience: "protected",
        media: []
      }
    ]);

    const fetchedUrls = [];
    const origFetch = window.fetch;
    window.fetch = async (url) => {
      fetchedUrls.push(String(url));
      return new Response(new Uint8Array(pngBytes), {
        status: 200,
        headers: { "content-type": "image/png" }
      });
    };

    try {
      const snap = await exportStandaloneHtmlSnapshot(ctx);
      // Even if includeUnknown is enabled, the protected post stored in checkpointStore MUST stay excluded
      settings.export.includeUnknown = true;
      const snapWithUnknown = await exportStandaloneHtmlSnapshot(ctx);
      await exportFeature.destroy(ctx);
      return {
        fetchedUrls,
        includedRecords: snap.includedRecords,
        excludedRecords: snap.excludedRecords,
        inlinedMedia: snap.inlinedMedia,
        html: snap.artifact ? new TextDecoder().decode(snap.artifact.data) : "",
        withUnknownIncluded: snapWithUnknown.includedRecords,
        withUnknownHtml: snapWithUnknown.artifact ? new TextDecoder().decode(snapWithUnknown.artifact.data) : ""
      };
    } finally {
      window.fetch = origFetch;
    }
  }, Array.from(TINY_PNG));

  assert.equal(exportRes.includedRecords, 1);
  assert.equal(exportRes.excludedRecords, 1);
  assert.equal(exportRes.inlinedMedia, 1);
  assert.ok(
    exportRes.fetchedUrls.every((u) => !u.includes("AviaryFixtureLocked")),
    `protected media must never be fetched, got: ${JSON.stringify(exportRes.fetchedUrls)}`
  );
  assert.equal(exportRes.withUnknownIncluded, 1);
  assert.doesNotMatch(exportRes.withUnknownHtml, /Protected post must not fetch or export/);

  // Verify the produced snapshot HTML renders cleanly offline in BOTH dark and light color schemes
  for (const scheme of ["dark", "light"]) {
    const viewCtx = await browser.newContext({ colorScheme: scheme });
    const viewPage = await viewCtx.newPage();
    const externalRequests = [];
    viewPage.on("request", (req) => {
      if (!req.url().startsWith("data:") && req.url() !== "about:blank") {
        externalRequests.push(req.url());
      }
    });

    await viewPage.setContent(exportRes.html, { waitUntil: "load" });
    const metrics = await viewPage.evaluate(() => {
      const bodyStyle = getComputedStyle(document.body);
      const img = document.querySelector("article img");
      return {
        bg: bodyStyle.backgroundColor,
        color: bodyStyle.color,
        imgComplete: Boolean(img?.complete),
        imgWidth: img?.naturalWidth ?? 0,
        text: document.querySelector("article p")?.textContent ?? ""
      };
    });

    assert.deepEqual(externalRequests, [], `snapshot must make zero external requests in ${scheme} mode`);
    assert.equal(metrics.imgComplete, true);
    assert.equal(metrics.imgWidth, 1);
    assert.equal(metrics.text, "Public post with photo");
    if (scheme === "dark") {
      assert.equal(metrics.bg, "rgb(11, 14, 19)");
      assert.equal(metrics.color, "rgb(239, 243, 244)");
    } else {
      assert.equal(metrics.bg, "rgb(244, 247, 249)");
      assert.equal(metrics.color, "rgb(15, 20, 25)");
    }
    await viewCtx.close();
  }
});
