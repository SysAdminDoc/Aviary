/**
 * Writing a post's details into a saved photo as XMP, the metadata photo apps read (Lightroom,
 * digiKam, Apple Photos, Windows' file properties). A sidecar file gets lost when the image moves;
 * this travels inside it.
 *
 * Only the metadata is added. Every byte of the picture after the new block is the one X served,
 * so nothing is decoded or re-encoded and the photo's quality can't change.
 */

export interface ImageMetadata {
  /** The account's handle, without the @. */
  handle: string | null;
  postUrl: string | null;
  /** When the post went up, as ISO 8601. */
  postDate: string | null;
  /** The post's text, which photo apps show as the caption. */
  text: string;
}

export interface MetadataImage {
  bytes: Uint8Array<ArrayBuffer>;
  type: "image/jpeg" | "image/png";
}

/** A caption this long is plenty, and it keeps the block far under JPEG's 64 KB segment limit. */
const MAX_TEXT = 2_000;
const JPEG_XMP_HEADER = ascii("http://ns.adobe.com/xap/1.0/", true);
/** The data of one JPEG segment, less its two length bytes. */
const JPEG_SEGMENT_DATA_LIMIT = 65_533;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_XMP_KEYWORD = "XML:com.adobe.xmp";

export function normalizeImageMetadata(value: unknown): ImageMetadata | undefined {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Partial<Record<keyof ImageMetadata, unknown>>;
  const handle = typeof record.handle === "string" && /^[A-Za-z0-9_]{1,15}$/.test(record.handle) ? record.handle : null;
  const postUrl =
    typeof record.postUrl === "string" && /^https:\/\/x\.com\/[A-Za-z0-9_]{1,15}\/status\/\d{1,25}$/.test(record.postUrl)
      ? record.postUrl
      : null;
  const parsed = typeof record.postDate === "string" ? Date.parse(record.postDate) : Number.NaN;
  const postDate = Number.isFinite(parsed) ? new Date(parsed).toISOString().replace(/\.000Z$/, "Z") : null;
  const text = typeof record.text === "string" ? xmlSafe(record.text).trim().slice(0, MAX_TEXT) : "";
  if (!handle && !postUrl && !postDate && !text) return undefined;
  return { handle, postUrl, postDate, text };
}

/** What a photo save carries, or nothing when the option is off or the file isn't a photo. */
export function imageMetadataFor(
  enabled: boolean,
  kind: string,
  post: { handle: string | null; tweetId: string | null; postDate?: string | null | undefined; text: string }
): ImageMetadata | undefined {
  if (!enabled || kind !== "photo") return undefined;
  return normalizeImageMetadata({
    handle: post.handle,
    postUrl: post.tweetId ? `https://x.com/${post.handle ?? "i"}/status/${post.tweetId}` : null,
    postDate: post.postDate ?? null,
    text: post.text
  });
}

/** The XMP packet, as UTF-8. */
export function buildXmpPacket(metadata: ImageMetadata, withText = true): Uint8Array<ArrayBuffer> {
  const fields: string[] = [];
  if (metadata.handle) {
    fields.push(`   <dc:creator><rdf:Seq><rdf:li>@${escapeXml(metadata.handle)}</rdf:li></rdf:Seq></dc:creator>`);
  }
  if (metadata.postUrl) {
    const url = escapeXml(metadata.postUrl);
    fields.push(`   <dc:source>${url}</dc:source>`, `   <xmpRights:WebStatement>${url}</xmpRights:WebStatement>`);
  }
  if (metadata.postDate) fields.push(`   <photoshop:DateCreated>${escapeXml(metadata.postDate)}</photoshop:DateCreated>`);
  if (withText && metadata.text) {
    fields.push(
      `   <dc:description><rdf:Alt><rdf:li xml:lang="x-default">${escapeXml(metadata.text)}</rdf:li></rdf:Alt></dc:description>`
    );
  }
  const packet = [
    `<?xpacket begin="${String.fromCharCode(0xfeff)}" id="W5M0MpCehiHzreSzNTczkc9d"?>`,
    `<x:xmpmeta xmlns:x="adobe:ns:meta/">`,
    ` <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">`,
    `  <rdf:Description rdf:about=""`,
    `    xmlns:dc="http://purl.org/dc/elements/1.1/"`,
    `    xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/"`,
    `    xmlns:xmpRights="http://ns.adobe.com/xap/1.0/rights/">`,
    ...fields,
    `  </rdf:Description>`,
    ` </rdf:RDF>`,
    `</x:xmpmeta>`,
    `<?xpacket end="w"?>`
  ].join("\n");
  return new TextEncoder().encode(packet);
}

/**
 * The photo with the post's details inside, or null for a file this can't write into (a WebP, or
 * one whose structure doesn't read right). A null is saved as it came.
 */
export function embedImageMetadata(bytes: Uint8Array, metadata: ImageMetadata): MetadataImage | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    const out = embedInJpeg(bytes, metadata);
    return out && { bytes: out, type: "image/jpeg" };
  }
  if (PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)) {
    const out = embedInPng(bytes, buildXmpPacket(metadata));
    return out && { bytes: out, type: "image/png" };
  }
  return null;
}

/**
 * JPEG keeps XMP in an APP1 segment after the JFIF and Exif ones at the start. One already there
 * is replaced, so saving a file twice never stacks two.
 */
function embedInJpeg(bytes: Uint8Array, metadata: ImageMetadata): Uint8Array<ArrayBuffer> | null {
  let packet = buildXmpPacket(metadata);
  if (JPEG_XMP_HEADER.length + packet.length > JPEG_SEGMENT_DATA_LIMIT) packet = buildXmpPacket(metadata, false);
  if (JPEG_XMP_HEADER.length + packet.length > JPEG_SEGMENT_DATA_LIMIT) return null;
  let at = 2;
  let old: [number, number] | null = null;
  while (at + 4 <= bytes.length && bytes[at] === 0xff && (bytes[at + 1] === 0xe0 || bytes[at + 1] === 0xe1)) {
    const size = ((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0);
    if (size < 2 || at + 2 + size > bytes.length) return null;
    if (bytes[at + 1] === 0xe1 && startsWith(bytes, at + 4, JPEG_XMP_HEADER)) old = [at, at + 2 + size];
    at += 2 + size;
  }
  if (bytes[at] !== 0xff) return null;
  const [from, to] = old ?? [at, at];
  const length = 2 + JPEG_XMP_HEADER.length + packet.length;
  const segment = concat([
    Uint8Array.of(0xff, 0xe1, length >> 8, length & 0xff),
    JPEG_XMP_HEADER,
    packet
  ]);
  return concat([bytes.subarray(0, from), segment, bytes.subarray(to)]);
}

/**
 * PNG keeps XMP in an uncompressed iTXt chunk named "XML:com.adobe.xmp", which has to come before
 * the image data. It goes right after the header chunk, and one already there is replaced.
 */
function embedInPng(bytes: Uint8Array, packet: Uint8Array): Uint8Array<ArrayBuffer> | null {
  const chunks: Array<[number, number]> = [];
  let at = PNG_SIGNATURE.length;
  while (at + 12 <= bytes.length) {
    const length = readUint32(bytes, at);
    const end = at + 12 + length;
    if (end > bytes.length) return null;
    chunks.push([at, end]);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (type === "IEND") break;
    at = end;
  }
  const first = chunks[0];
  if (!first || String.fromCharCode(...bytes.subarray(first[0] + 4, first[0] + 8)) !== "IHDR") return null;
  const keyword = ascii(PNG_XMP_KEYWORD, true);
  const kept = chunks.filter(([start]) => {
    const type = String.fromCharCode(...bytes.subarray(start + 4, start + 8));
    return !(type === "iTXt" && startsWith(bytes, start + 8, keyword));
  });
  // Keyword, then no compression, no method, and empty language and translated keyword.
  const data = concat([keyword, Uint8Array.of(0, 0, 0, 0), packet]);
  const typeAndData = concat([ascii("iTXt"), data]);
  const chunk = concat([uint32(data.length), typeAndData, uint32(crc32(typeAndData))]);
  const pieces: Uint8Array[] = [bytes.subarray(0, first[1]), chunk];
  for (const [start, end] of kept.slice(1)) pieces.push(bytes.subarray(start, end));
  const last = chunks[chunks.length - 1];
  if (last) pieces.push(bytes.subarray(last[1]));
  return concat(pieces);
}

function escapeXml(text: string): string {
  return xmlSafe(text).replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
}

/** Drops what XML 1.0 can't hold: most control characters, lone surrogates and the two non-characters. */
function xmlSafe(text: string): string {
  let out = "";
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    const control = code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d;
    const loneSurrogate = code >= 0xd800 && code <= 0xdfff;
    if (!control && !loneSurrogate && code !== 0xfffe && code !== 0xffff) out += character;
  }
  return out;
}

function ascii(text: string, terminated = false): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(text.length + (terminated ? 1 : 0));
  for (let index = 0; index < text.length; index += 1) out[index] = text.charCodeAt(index);
  return out;
}

function startsWith(bytes: Uint8Array, at: number, prefix: Uint8Array): boolean {
  if (at + prefix.length > bytes.length) return false;
  for (let index = 0; index < prefix.length; index += 1) {
    if (bytes[at + index] !== prefix[index]) return false;
  }
  return true;
}

function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function readUint32(bytes: Uint8Array, at: number): number {
  return (((bytes[at] ?? 0) << 24) | ((bytes[at + 1] ?? 0) << 16) | ((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0)) >>> 0;
}

function uint32(value: number): Uint8Array<ArrayBuffer> {
  return Uint8Array.of((value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff);
}

let crcTable: Uint32Array | undefined;

/** PNG's CRC-32, over a chunk's type and data. */
function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crcTable[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
