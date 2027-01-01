import assert from "node:assert/strict";
import { test } from "node:test";
import { crc32 } from "node:zlib";
import { importSourceModule } from "./helpers/source-import.mjs";

const { embedImageMetadata, imageMetadataFor, normalizeImageMetadata } = await importSourceModule("src/features/media/xmp.ts");

const META = {
  handle: "someone",
  postUrl: "https://x.com/someone/status/1900000000000000123",
  postDate: "2026-12-01T10:00:00.000Z",
  text: `Sunset <b>&</b> "rain" ${String.fromCharCode(7)}at the pier`
};
const XMP_HEADER = Buffer.from("http://ns.adobe.com/xap/1.0/\0", "latin1");

function segment(marker, payload) {
  const length = payload.length + 2;
  return Buffer.concat([Buffer.from([0xff, marker, length >> 8, length & 0xff]), payload]);
}

/** A JPEG's structure: SOI, JFIF, a quantization table, the scan and EOI. Nothing has to decode it. */
function jpeg() {
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segment(0xe0, Buffer.from("JFIF\0\x01\x02\0\0\x01\0\x01\0\0", "latin1")),
    segment(0xdb, Buffer.from(Array.from({ length: 65 }, (_, index) => index))),
    segment(0xda, Buffer.from([1, 1, 0, 0, 0x3f, 0])),
    Buffer.from([0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd9])
  ]);
}

function chunk(type, data) {
  const typeAndData = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData));
  return Buffer.concat([length, typeAndData, crc]);
}

function png() {
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0])),
    chunk("IDAT", Buffer.from([0x78, 0x9c, 0x63, 0xf8, 0xcf, 0xc0, 0, 0, 3, 1, 1, 0])),
    chunk("IEND", Buffer.alloc(0))
  ]);
}

test("F523: a JPEG gains one XMP block after its JFIF segment, and the image data after it is unchanged", () => {
  const original = jpeg();
  const metadata = normalizeImageMetadata(META);
  const out = Buffer.from(embedImageMetadata(original, metadata).bytes);
  const jfifEnd = 2 + 2 + 16;
  assert.ok(out.subarray(0, jfifEnd).equals(original.subarray(0, jfifEnd)), "SOI and JFIF stay first");
  assert.deepEqual([out[jfifEnd], out[jfifEnd + 1]], [0xff, 0xe1]);
  const length = out.readUInt16BE(jfifEnd + 2);
  assert.ok(out.subarray(jfifEnd + 4, jfifEnd + 4 + XMP_HEADER.length).equals(XMP_HEADER));
  const packet = out.subarray(jfifEnd + 4 + XMP_HEADER.length, jfifEnd + 2 + length).toString("utf8");
  assert.ok(out.subarray(jfifEnd + 2 + length).equals(original.subarray(jfifEnd)), "every byte after the block is the original's");

  assert.match(packet, /<dc:creator><rdf:Seq><rdf:li>@someone<\/rdf:li><\/rdf:Seq><\/dc:creator>/);
  assert.match(packet, /<dc:source>https:\/\/x\.com\/someone\/status\/1900000000000000123<\/dc:source>/);
  assert.match(packet, /<photoshop:DateCreated>2026-12-01T10:00:00Z<\/photoshop:DateCreated>/);
  assert.match(packet, /Sunset &#60;b&#62;&#38;&#60;\/b&#62; &#34;rain&#34; at the pier/, "markup is escaped and control characters dropped");
  assert.match(packet, /^<\?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"\?>/);
  assert.match(packet, /<\?xpacket end="w"\?>$/);

  const again = Buffer.from(embedImageMetadata(out, { ...metadata, text: "second" }).bytes);
  assert.equal(again.indexOf(XMP_HEADER), again.lastIndexOf(XMP_HEADER), "saving twice replaces the block, never stacks one");
  assert.match(again.toString("utf8"), /second/);
  assert.doesNotMatch(again.toString("utf8"), /Sunset/);
});

test("F523: a PNG gains an iTXt chunk right after IHDR with a valid CRC, and the chunks after it are unchanged", () => {
  const original = png();
  const out = Buffer.from(embedImageMetadata(original, normalizeImageMetadata(META)).bytes);
  const ihdrEnd = 8 + 12 + 13;
  assert.ok(out.subarray(0, ihdrEnd).equals(original.subarray(0, ihdrEnd)));
  const length = out.readUInt32BE(ihdrEnd);
  assert.equal(out.subarray(ihdrEnd + 4, ihdrEnd + 8).toString("latin1"), "iTXt");
  const data = out.subarray(ihdrEnd + 8, ihdrEnd + 8 + length);
  assert.equal(out.readUInt32BE(ihdrEnd + 8 + length), crc32(out.subarray(ihdrEnd + 4, ihdrEnd + 8 + length)));
  assert.ok(data.subarray(0, 22).equals(Buffer.from("XML:com.adobe.xmp\0\0\0\0\0", "latin1")), "keyword, uncompressed, no language");
  assert.match(data.subarray(22).toString("utf8"), /<xmpRights:WebStatement>https:\/\/x\.com\/someone\/status\/1900000000000000123</);
  assert.ok(out.subarray(ihdrEnd + 12 + length).equals(original.subarray(ihdrEnd)), "IDAT and IEND are the original's");
});

test("F523: other formats are left alone, and nothing is carried with the option off or for a video", () => {
  const webp = Buffer.from("RIFF\x10\0\0\0WEBPVP8 ", "latin1");
  assert.equal(embedImageMetadata(webp, normalizeImageMetadata(META)), null);
  const post = { handle: "someone", tweetId: "1900000000000000123", postDate: META.postDate, text: "hi" };
  assert.equal(imageMetadataFor(false, "photo", post), undefined);
  assert.equal(imageMetadataFor(true, "video", post), undefined);
  assert.deepEqual(imageMetadataFor(true, "photo", post), {
    handle: "someone",
    postUrl: "https://x.com/someone/status/1900000000000000123",
    postDate: "2026-12-01T10:00:00Z",
    text: "hi"
  });
  assert.equal(normalizeImageMetadata({ handle: "not a handle", postUrl: "javascript:alert(1)", postDate: "soon", text: "" }), undefined);
});

test("F523: prepareSave writes the details only with the option on, and saves the photo it read", async () => {
  const { prepareSave } = await importSourceModule("src/features/media/gif-save.ts");
  const fetched = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    fetched.push(String(url));
    return new Response(jpeg(), { headers: { "content-type": "image/jpeg" } });
  };
  try {
    const metadata = normalizeImageMetadata(META);
    const request = {
      url: "https://pbs.twimg.com/media/Gabc123?format=jpg&name=orig",
      filename: "someone_1900000000000000123_1.jpg",
      quality: { label: "orig", mime: "image/jpeg" },
      metadata
    };
    const ctx = (embedMetadata) => ({
      settings: { media: { convertGifs: false, embedMetadata } },
      diagnostics: { info() {}, warn() {} }
    });
    const off = await prepareSave(ctx(false), request, new AbortController().signal);
    assert.ok(off.request === request, "with the option off the request goes on as it was");
    assert.equal(fetched.length, 0);

    const on = await prepareSave(ctx(true), request, new AbortController().signal);
    assert.equal(fetched.length, 1);
    assert.equal(on.request.filename, request.filename);
    assert.equal(on.request.file.type, "image/jpeg");
    const saved = Buffer.from(await on.request.file.arrayBuffer());
    assert.ok(saved.indexOf(XMP_HEADER) > 0);
    assert.ok(saved.subarray(saved.length - 7).equals(jpeg().subarray(jpeg().length - 7)));
  } finally {
    globalThis.fetch = realFetch;
  }
});
