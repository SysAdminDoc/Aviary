import { importSourceModule } from "./helpers/source-import.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

test("media manifests distinguish captured bytes, remote references, and missing assets", async () => {
  const { describeMediaCapture, sha256Hex } = await importSourceModule("src/features/export/assets.ts");
  const bytes = new TextEncoder().encode("hello");
  assert.equal(
    sha256Hex(bytes),
    "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
  );
  assert.deepEqual(describeMediaCapture({
    kind: "photo",
    url: "https://pbs.twimg.com/media/a.jpg",
    bytes,
    capturedAt: "2026-08-12T12:00:00Z"
  }), {
    status: "captured-bytes",
    sourceUrl: "https://pbs.twimg.com/media/a.jpg",
    capturedAt: "2026-08-12T12:00:00Z",
    byteLength: 5,
    sha256: "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
    retryable: false
  });
  assert.equal(
    describeMediaCapture({ kind: "photo", url: "https://pbs.twimg.com/media/b.jpg" }).status,
    "remote-reference"
  );
  assert.equal(describeMediaCapture({ kind: "video", url: "", captureStatus: "missing" }).status, "missing");
});

test("all export formats carry an explicit media status and source", async () => {
  const { formatExport } = await importSourceModule("src/features/export/formatters.ts");
  const record = sampleRecord({
    media: [{
      kind: "photo",
      url: "https://pbs.twimg.com/media/remote.jpg",
      capturedAt: "2026-08-12T12:00:00Z"
    }]
  });

  const json = JSON.parse(new TextDecoder().decode(formatExport("json", [record]).data));
  assert.equal(json.records[0].media[0].capture.status, "remote-reference");
  assert.equal(json.records[0].media[0].capture.sourceUrl, record.media[0].url);
  for (const format of ["csv", "html", "markdown", "xlsx"]) {
    const text = new TextDecoder().decode(formatExport(format, [record]).data);
    assert.match(text, /remote-reference/, `${format} omitted the capture status`);
    assert.match(text, /https:\/\/pbs\.twimg\.com\/media\/remote\.jpg/, `${format} omitted the source URL`);
  }
});

test("WARC stores captured bytes as responses and remote media as metadata-only", async () => {
  const { buildWarcArchive } = await importSourceModule("src/features/export/warc.ts");
  const bytes = new TextEncoder().encode("captured media");
  const artifact = buildWarcArchive([sampleRecord({
    media: [
      {
        kind: "photo",
        url: "https://pbs.twimg.com/media/c.jpg",
        bytes,
        type: "image/jpeg",
        httpStatus: 200,
        httpHeaders: { "content-type": "image/jpeg" }
      },
      { kind: "photo", url: "https://pbs.twimg.com/media/d.jpg" }
    ]
  })]);
  const text = new TextDecoder().decode(artifact.data);
  assert.match(text, /WARC-Type: response/);
  assert.match(text, /captured media/);
  assert.match(text, /metadataOnly":true/);
  assert.match(text, /remote-reference/);
  assert.match(text, /The media body is not in this WARC/);
  assert.doesNotMatch(
    text,
    /WARC-Identified-Payload-Type:/,
    "a declared HTTP type was falsely presented as independently identified"
  );
});

test("WARC record ids remain unique when two captured records are byte-identical", async () => {
  const { buildWarcArchive } = await importSourceModule("src/features/export/warc.ts");
  const media = {
    kind: "photo",
    url: "https://pbs.twimg.com/media/same.jpg",
    bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    type: "image/jpeg",
    httpStatus: 200
  };
  const record = sampleRecord({
    tweetId: null,
    capturedAt: "2026-08-12T12:00:00Z",
    media: [media]
  });
  const text = new TextDecoder().decode(buildWarcArchive([record, structuredClone(record)]).data);
  const ids = [...text.matchAll(/^WARC-Record-ID: (.+)$/gm)].map((match) => match[1].trim());

  assert.ok(ids.length > 2, "the fixture did not create a useful archive");
  assert.equal(new Set(ids).size, ids.length, "two WARC records reused the same mandatory id");
  assert.match(text, /Content-Type: image\/jpeg/, "the declared HTTP media type disappeared");
  assert.doesNotMatch(text, /WARC-Identified-Payload-Type:/);
});

test("export ZIPs include a checksum manifest and package media without silent network fetches", async () => {
  const { buildExportZip } = await importSourceModule("src/features/export/export-feature.ts");
  // readZip, not readStoreZip: export archives are DEFLATE now, and the STORE-only reader
  // correctly refuses method 8.
  const { readZip } = await importSourceModule("src/features/export/zip-reader.ts");
  const bytes = new TextEncoder().encode("offline image");
  const archive = await buildExportZip([sampleRecord({
    media: [
      { kind: "photo", url: "https://pbs.twimg.com/media/e.jpg", bytes, type: "image/jpeg" },
      { kind: "photo", url: "https://pbs.twimg.com/media/f.jpg" },
      { kind: "video", url: "", captureStatus: "missing" }
    ]
  })], ["json", "html"], "archive");
  const entries = await readZip(archive);
  assert.ok(entries.some((entry) => entry.filename === "archive/viewer.html"));
  const manifestEntry = entries.find((entry) => entry.filename === "archive/manifest.json");
  assert.ok(manifestEntry);
  const manifest = JSON.parse(new TextDecoder().decode(manifestEntry.data));
  assert.equal(manifest.offlineReady, false);
  assert.deepEqual(manifest.summary, {
    capturedBytes: bytes.length,
    remoteReferences: 1,
    missing: 1,
    retryable: 1
  });
  assert.ok(manifest.files.some((file) => file.kind === "media" && file.byteLength === bytes.length));
  assert.ok(entries.some((entry) => entry.filename === "archive/media/000001-photo.jpg"));
  const jsonEntry = entries.find((entry) => entry.filename === "archive/tweets.json");
  const json = JSON.parse(new TextDecoder().decode(jsonEntry.data));
  assert.equal(json.records[0].media[0].capture.packagePath, "media/000001-photo.jpg");
  assert.equal(json.records[0].media[1].capture.status, "remote-reference");
});

test("media capture records failures as retryable metadata", async () => {
  const { captureExportRecordMedia } = await importSourceModule("src/features/media/downloader.ts");
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("no", { status: 503 });
  try {
    const result = await captureExportRecordMedia(sampleRecord({
      media: [{ kind: "photo", url: "https://pbs.twimg.com/media/retry.jpg" }]
    }));
    assert.equal(result.media[0].captureStatus, "remote-reference");
    assert.equal(result.media[0].bytes, undefined);
    assert.match(result.media[0].captureError, /HTTP 503/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("media capture retains the response status and safe headers", async () => {
  const { captureExportRecordMedia } = await importSourceModule("src/features/media/downloader.ts");
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(new Uint8Array([1, 2, 3]), {
    status: 206,
    headers: {
      "Content-Type": "image/png",
      "Content-Range": "bytes 0-2/3",
      "Cache-Control": "public, max-age=60",
      "Set-Cookie": "must-not-be-retained"
    }
  });
  try {
    const result = await captureExportRecordMedia(sampleRecord({
      media: [{ kind: "photo", url: "https://pbs.twimg.com/media/range.png" }]
    }));
    assert.equal(result.media[0].httpStatus, 206);
    assert.deepEqual(result.media[0].httpHeaders, {
      "cache-control": "public, max-age=60",
      "content-range": "bytes 0-2/3",
      "content-type": "image/png"
    });
    assert.equal(result.media[0].bytes?.byteLength, 3);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

function sampleRecord(overrides = {}) {
  return {
    tweetId: "1",
    handle: "alpha",
    displayName: "Alpha",
    text: "hello",
    capturedAt: "2026-08-12T12:00:00Z",
    surface: "home",
    media: [],
    permalink: "https://x.com/alpha/status/1",
    audience: "public",
    ...overrides
  };
}

test("a reading copy shows saved pictures, dates posts by when they were written, and speaks the reader's language", async () => {
  const { formatExport } = await importSourceModule("src/features/export/formatters.ts");
  const record = sampleRecord({
    createdAt: "2026-08-01T09:30:00Z",
    capturedAt: "2026-08-12T12:00:00Z",
    language: "en",
    media: [
      {
        kind: "photo",
        url: "https://pbs.twimg.com/media/kept.jpg",
        bytes: new Uint8Array([1, 2, 3]),
        assetPath: "media/kept.jpg",
        altText: "A [round] loaf"
      },
      { kind: "video", url: "https://video.twimg.com/ext/left.mp4" }
    ]
  });
  const read = (format, options) => new TextDecoder().decode(formatExport(format, [record], options).data);
  const generatedAt = new Date("2026-08-13T08:00:00Z");

  const html = read("html", { generatedAt });
  assert.match(html, /<img src="media\/kept\.jpg" alt="A \[round\] loaf"/, "a saved picture must be on the page");
  assert.match(html, /<time datetime="2026-08-01T09:30:00\.000Z">Aug 1, 2026, 9:30\sAM UTC<\/time>/);
  assert.match(html, /1 post · Exported Aug 13, 2026, 8:00\sAM UTC/);
  // Storage words and checksums belong in attributes, never in what a person reads.
  const visible = html.replace(/<style>[\s\S]*?<\/style>/, "").replace(/<[^>]+>/g, " ");
  assert.doesNotMatch(visible, /captured-bytes|remote-reference|sha256|[0-9a-f]{64}|\d{4}-\d\d-\d\dT/);
  assert.match(html, /data-sha256="[0-9a-f]{64}"/);

  const markdown = read("markdown", { generatedAt });
  assert.ok(markdown.includes("![A \\[round\\] loaf](media/kept.jpg)"), markdown);
  // Text straight above a `---` line is a heading in Markdown. Every post used to open with one.
  assert.doesNotMatch(markdown, /[^\n]\n---/);

  const spanish = read("html", { generatedAt, locale: "es" });
  assert.match(spanish, /<html lang="es" dir="ltr">/);
  assert.match(spanish, /Vídeo: este archivo no se guardó\./);
  assert.match(read("html", { generatedAt, locale: "ar" }), /<html lang="ar" dir="rtl">/);

  const unknownAge = new TextDecoder().decode(formatExport("html", [{ ...record, createdAt: undefined }]).data);
  assert.match(unknownAge, />Saved Aug 12, 2026, 12:00\sPM UTC</, "a capture time must be labeled as one");
});
