import { zipEntryDataOffset, type ZipByteSource, type ZipDirectoryEntry } from "./zip-reader.ts";

const UTF8_NAME = 0x0800;

/**
 * A new ZIP holding only `entries`, made without decompressing or copying anything: each file is a
 * slice of the original, so a few megabytes come out of a many-gigabyte archive for almost nothing.
 */
export async function zipSubset(
  archive: Blob,
  source: ZipByteSource,
  entries: readonly ZipDirectoryEntry[]
): Promise<Blob> {
  const files: BlobPart[] = [];
  const directory: BlobPart[] = [];
  const names = new TextEncoder();
  let offset = 0;
  let directorySize = 0;
  let count = 0;
  for (const entry of entries) {
    const start = await zipEntryDataOffset(source, entry);
    if (start === null) continue;
    const name = names.encode(entry.filename);
    const local = header(0x04034b50, 30, name);
    writeSizes(local, 6, entry, name.length);
    files.push(local, archive.slice(start, start + entry.compressedSize));

    const central = header(0x02014b50, 46, name);
    const view = new DataView(central.buffer);
    view.setUint16(4, 20, true);
    writeSizes(central, 8, entry, name.length);
    view.setUint32(42, offset, true);
    directory.push(central);

    offset += local.length + entry.compressedSize;
    directorySize += central.length;
    count += 1;
  }
  const end = new Uint8Array(22);
  const view = new DataView(end.buffer);
  view.setUint32(0, 0x06054b50, true);
  view.setUint16(8, count, true);
  view.setUint16(10, count, true);
  view.setUint32(12, directorySize, true);
  view.setUint32(16, offset, true);
  return new Blob([...files, ...directory, end], { type: "application/zip" });
}

function header(signature: number, size: number, name: Uint8Array): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size + name.length);
  new DataView(bytes.buffer).setUint32(0, signature, true);
  bytes.set(name, size);
  return bytes;
}

/** Flags, method, checksum, sizes and name length. Both headers hold them in the same order. */
function writeSizes(bytes: Uint8Array<ArrayBuffer>, at: number, entry: ZipDirectoryEntry, nameLength: number): void {
  const view = new DataView(bytes.buffer);
  view.setUint16(at - 2, 20, true);
  view.setUint16(at, UTF8_NAME, true);
  view.setUint16(at + 2, entry.method, true);
  view.setUint32(at + 8, entry.declaredCrc, true);
  view.setUint32(at + 12, entry.compressedSize, true);
  view.setUint32(at + 16, entry.uncompressedSize, true);
  view.setUint16(at + 20, nameLength, true);
}
