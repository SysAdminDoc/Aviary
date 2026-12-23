export interface ZipFileEntry {
  filename: string;
  data: Uint8Array;
  date?: Date;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    c = (CRC32_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8)) >>> 0;
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * General-purpose bit 11: "the filename and comment are UTF-8". `TextEncoder` only emits UTF-8,
 * so without this flag a conforming extractor must read the bytes as IBM CP437 (APPNOTE 4.4.4)
 * and a name like `Recherché-アーカイブ/` arrives as `Recherch├⌐-πéóπâ╝πé½πéñπâû/`. Reachable
 * from any non-ASCII save-folder hint, which `sanitizeFolder` deliberately preserves.
 *
 * Set unconditionally: UTF-8 and CP437 agree on the ASCII range, so there is no case where
 * flagging it is wrong, and a single code path beats one that is only sometimes correct.
 */
const FLAG_UTF8_NAMES = 0x0800;

/** The format's 32-bit ceilings. Past them a STORE archive needs ZIP64 to stay readable. */
const MAX_UINT16 = 0xffff;
const MAX_UINT32 = 0xffffffff;

const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;

/**
 * The reader has inflated `deflate-raw` since archive import shipped; the writer never deflated,
 * so every export left the browser several times larger than it needed to be. `CompressionStream`
 * is Baseline (Chrome 103 / Firefox 113 / Safari 16.4) and needs no dependency, which is the whole
 * reason this project could not justify a DEFLATE implementation before.
 */
async function deflateRaw(data: Uint8Array): Promise<Uint8Array | null> {
  const Compression = (globalThis as { CompressionStream?: typeof CompressionStream }).CompressionStream;
  if (typeof Compression !== "function") {
    return null;
  }
  try {
    const stream = new Blob([data as BlobPart]).stream().pipeThrough(new Compression("deflate-raw"));
    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = stream.getReader();
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      const chunk = next.value as Uint8Array;
      chunks.push(chunk);
      total += chunk.length;
    }
    const output = new Uint8Array(total);
    let at = 0;
    for (const chunk of chunks) {
      output.set(chunk, at);
      at += chunk.length;
    }
    return output;
  } catch {
    // A compression failure must never cost the user their export; STORE still produces a valid zip.
    return null;
  }
}

/**
 * Builds a zip, deflating each entry that gets smaller for it. Already-compressed payloads — the
 * captured JPEGs and MP4s that dominate a media export — usually grow under DEFLATE, so each entry
 * keeps whichever form is smaller and records the matching method. Async because
 * `CompressionStream` is; `buildStoreZip` stays for the synchronous callers.
 */
export async function buildZip(entries: ZipFileEntry[]): Promise<Uint8Array> {
  const compressed: ZipFileEntry[] = [];
  const methods: number[] = [];
  for (const entry of entries) {
    const deflated = entry.data.length > 0 ? await deflateRaw(entry.data) : null;
    if (deflated && deflated.length < entry.data.length) {
      compressed.push({ ...entry, data: deflated });
      methods.push(METHOD_DEFLATE);
    } else {
      compressed.push(entry);
      methods.push(METHOD_STORE);
    }
  }
  // The CRC and the uncompressed size must describe the original bytes, not the deflated ones.
  return writeZip(compressed, methods, entries.map((entry) => entry.data));
}

export function buildStoreZip(entries: ZipFileEntry[]): Uint8Array {
  return writeZip(entries, entries.map(() => METHOD_STORE), entries.map((entry) => entry.data));
}

function writeZip(entries: ZipFileEntry[], methods: number[], originals: Uint8Array[]): Uint8Array {
  const encoder = new TextEncoder();
  const localBlocks: Uint8Array[] = [];
  const centralBlocks: Uint8Array[] = [];
  let offset = 0;

  // Sizes and offsets are written with setUint32, which truncates silently. Producing an archive
  // that unzips to the wrong thing is worse than refusing to produce one, and the caller (an
  // export run) can surface the message.
  for (const [index, entry] of entries.entries()) {
    const method = methods[index] ?? METHOD_STORE;
    const original = originals[index] ?? entry.data;
    if (original.length > MAX_UINT32) {
      throw new RangeError(
        `"${entry.filename}" is ${entry.data.length} bytes; a zip entry cannot exceed ${MAX_UINT32} without ZIP64.`
      );
    }
    const nameBytes = encoder.encode(entry.filename);
    if (nameBytes.length > MAX_UINT16) {
      throw new RangeError(`"${entry.filename}" has a name longer than ${MAX_UINT16} bytes.`);
    }
    const crc = crc32(original);
    const size = original.length;
    const stored = entry.data.length;
    const date = entry.date ?? new Date();
    const dosDate = toDosDate(date);
    const dosTime = toDosTime(date);

    const localHeader = new ArrayBuffer(30 + nameBytes.length);
    const lhView = new DataView(localHeader);
    lhView.setUint32(0, 0x04034b50, true);
    lhView.setUint16(4, 20, true); // version
    lhView.setUint16(6, FLAG_UTF8_NAMES, true); // flags
    lhView.setUint16(8, method, true);
    lhView.setUint16(10, dosTime, true);
    lhView.setUint16(12, dosDate, true);
    lhView.setUint32(14, crc, true);
    lhView.setUint32(18, stored, true); // compressed size
    lhView.setUint32(22, size, true); // uncompressed size
    lhView.setUint16(26, nameBytes.length, true);
    lhView.setUint16(28, 0, true);
    const localHeaderBytes = new Uint8Array(localHeader);
    localHeaderBytes.set(nameBytes, 30);
    localBlocks.push(localHeaderBytes);
    localBlocks.push(entry.data);

    const centralHeader = new ArrayBuffer(46 + nameBytes.length);
    const chView = new DataView(centralHeader);
    chView.setUint32(0, 0x02014b50, true);
    chView.setUint16(4, 20, true); // version made by
    chView.setUint16(6, 20, true); // version needed
    chView.setUint16(8, FLAG_UTF8_NAMES, true); // flags
    chView.setUint16(10, method, true);
    chView.setUint16(12, dosTime, true);
    chView.setUint16(14, dosDate, true);
    chView.setUint32(16, crc, true);
    chView.setUint32(20, stored, true); // compressed size
    chView.setUint32(24, size, true); // uncompressed size
    chView.setUint16(28, nameBytes.length, true);
    chView.setUint16(30, 0, true);
    chView.setUint16(32, 0, true);
    chView.setUint16(34, 0, true);
    chView.setUint16(36, 0, true);
    chView.setUint32(38, 0, true); // external attrs
    chView.setUint32(42, offset, true);
    const centralBytes = new Uint8Array(centralHeader);
    centralBytes.set(nameBytes, 46);
    centralBlocks.push(centralBytes);

    offset += localHeaderBytes.length + entry.data.length;
  }

  const centralStart = offset;
  let centralSize = 0;
  for (const block of centralBlocks) {
    centralSize += block.length;
  }

  // The end-of-central-directory record stores both as uint32.
  if (centralStart > MAX_UINT32 || centralSize > MAX_UINT32) {
    throw new RangeError(
      `The archive is too large for a non-ZIP64 zip (central directory at ${centralStart}, size ${centralSize}).`
    );
  }

  const endRecord = zipEnd(entries.length, centralSize, centralStart);

  const total = offset + centralSize + endRecord.length;
  const output = new Uint8Array(total);
  let cursor = 0;
  for (const block of localBlocks) {
    output.set(block, cursor);
    cursor += block.length;
  }
  for (const block of centralBlocks) {
    output.set(block, cursor);
    cursor += block.length;
  }
  output.set(endRecord, cursor);
  return output;
}

/**
 * What closes an archive: how many files it lists, and where the list is. The count has 16 bits, so
 * past 65,535 files it says 0xffff and the real number goes in the two ZIP64 records before it
 * (APPNOTE 4.3.14 to 4.3.16). An archive that fits is written without them, as it always was.
 */
export function zipEnd(count: number, directorySize: number, directoryOffset: number): Uint8Array<ArrayBuffer> {
  const zip64 = count > MAX_UINT16 ? 56 + 20 : 0;
  const bytes = new Uint8Array(zip64 + 22);
  const view = new DataView(bytes.buffer);
  if (zip64) {
    view.setUint32(0, 0x06064b50, true);
    view.setBigUint64(4, 44n, true); // what follows this field
    view.setUint16(12, 45, true); // version made by
    view.setUint16(14, 45, true); // version needed
    view.setBigUint64(24, BigInt(count), true); // files on this disk
    view.setBigUint64(32, BigInt(count), true); // files in all
    view.setBigUint64(40, BigInt(directorySize), true);
    view.setBigUint64(48, BigInt(directoryOffset), true);
    view.setUint32(56, 0x07064b50, true);
    view.setBigUint64(64, BigInt(directoryOffset + directorySize), true); // where the record above starts
    view.setUint32(72, 1, true); // disks in all
  }
  view.setUint32(zip64, 0x06054b50, true);
  view.setUint16(zip64 + 8, Math.min(count, MAX_UINT16), true);
  view.setUint16(zip64 + 10, Math.min(count, MAX_UINT16), true);
  view.setUint32(zip64 + 12, directorySize, true);
  view.setUint32(zip64 + 16, directoryOffset, true);
  return bytes;
}

function toDosDate(date: Date): number {
  const year = Math.max(date.getUTCFullYear() - 1980, 0);
  return ((year & 0x7f) << 9) | (((date.getUTCMonth() + 1) & 0x0f) << 5) | (date.getUTCDate() & 0x1f);
}

function toDosTime(date: Date): number {
  return (
    ((date.getUTCHours() & 0x1f) << 11) |
    ((date.getUTCMinutes() & 0x3f) << 5) |
    (Math.floor(date.getUTCSeconds() / 2) & 0x1f)
  );
}
