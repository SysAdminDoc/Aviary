import assert from "node:assert/strict";
import { test } from "node:test";
import { importSourceModule } from "./helpers/source-import.mjs";

/**
 * X's official archive holds every photo and video the account ever posted. Limits meant for the
 * data files were applied to those too, so one 26 MB video or a few thousand photos refused an
 * ordinary archive, with nothing on screen but "Archive import failed."
 */

const encoder = new TextEncoder();
const tweets = (ids) =>
  encoder.encode(
    `window.YTD.tweets.part0 = ${JSON.stringify(
      ids.map((id) => ({
        tweet: { id_str: id, full_text: `archived ${id}`, created_at: "Tue Aug 18 10:00:00 +0000 2026", entities: {} }
      }))
    )}`
  );

/** A STORE ZIP as Blob parts. `size` alone stands in for media: the bytes are zeros nobody reads. */
function zipBlob(files, { zip64 = false } = {}) {
  const parts = [];
  const directory = [];
  let offset = 0;
  let directorySize = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const body = file.data ?? new Uint8Array(0);
    const size = file.data ? body.length : file.size;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint32(18, size, true);
    local.setUint32(22, size, true);
    local.setUint16(26, name.length, true);
    const extra = zip64 ? 28 : 0;
    const central = new DataView(new ArrayBuffer(46 + name.length + extra));
    central.setUint32(0, 0x02014b50, true);
    central.setUint32(20, zip64 ? 0xffffffff : size, true);
    central.setUint32(24, zip64 ? 0xffffffff : file.claims ?? size, true);
    central.setUint16(28, name.length, true);
    central.setUint16(30, extra, true);
    central.setUint32(42, zip64 ? 0xffffffff : offset, true);
    new Uint8Array(central.buffer).set(name, 46);
    if (zip64) {
      const at = 46 + name.length;
      central.setUint16(at, 0x0001, true);
      central.setUint16(at + 2, 24, true);
      central.setBigUint64(at + 4, BigInt(size), true);
      central.setBigUint64(at + 12, BigInt(size), true);
      central.setBigUint64(at + 20, BigInt(offset), true);
    }
    directory.push(central.buffer);
    directorySize += central.byteLength;
    parts.push(local.buffer, name, file.data ? body : file.media);
    offset += 30 + name.length + size;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(10, zip64 ? 0xffff : files.length, true);
  end.setUint32(12, zip64 ? 0xffffffff : directorySize, true);
  end.setUint32(16, zip64 ? 0xffffffff : offset, true);
  const tail = [];
  if (zip64) {
    const record = new DataView(new ArrayBuffer(56));
    record.setUint32(0, 0x06064b50, true);
    record.setBigUint64(32, BigInt(files.length), true);
    record.setBigUint64(40, BigInt(directorySize), true);
    record.setBigUint64(48, BigInt(offset), true);
    const locator = new DataView(new ArrayBuffer(20));
    locator.setUint32(0, 0x07064b50, true);
    locator.setBigUint64(8, BigInt(offset + directorySize), true);
    tail.push(record.buffer, locator.buffer);
  }
  return new Blob([...parts, ...directory, ...tail, end.buffer]);
}

const VIDEO_BYTES = 26 * 1024 * 1024;
const video = new Blob([new Uint8Array(VIDEO_BYTES)]);
const photo = new Blob([new Uint8Array(64)]);

/** Counts the bytes anything reads out of the archive. */
function watched(blob) {
  let bytesRead = 0;
  const slice = blob.slice.bind(blob);
  blob.slice = (start, end) => {
    const part = slice(start, end);
    const read = part.arrayBuffer.bind(part);
    part.arrayBuffer = () => {
      bytesRead += part.size;
      return read();
    };
    return part;
  };
  return { blob, read: () => bytesRead };
}

function memoryStorage() {
  const values = new Map();
  return {
    values,
    get: async (key, fallback) => structuredClone(values.has(key) ? values.get(key) : fallback),
    set: async (key, value) => void values.set(key, structuredClone(value)),
    remove: async (key) => void values.delete(key)
  };
}

test("an archive with a 26 MB video and 4,200 photos imports every post", async () => {
  const { archiveDataFiles, importOfficialArchiveFromSource } = await importSourceModule(
    "src/features/library/archive-import.ts"
  );
  const { ArchiveImportJobStore } = await importSourceModule("src/features/library/archive-import-jobs.ts");
  const files = [
    { name: "data/account.js", data: encoder.encode('window.YTD.account.part0 = [{"account":{"username":"alice","accountId":"1"}}]') },
    { name: "data/tweets_media/1900000000000000001-clip.mp4", size: VIDEO_BYTES, media: video },
    ...Array.from({ length: 4200 }, (_, index) => ({ name: `data/tweets_media/${index}-photo.jpg`, size: 64, media: photo })),
    { name: "data/tweets.js", data: tweets(["1900000000000000001", "1900000000000000002", "1900000000000000003"]) }
  ];
  const archive = watched(zipBlob(files));
  const { data, skippedFiles } = await archiveDataFiles(archive.blob);
  assert.equal(skippedFiles, 4201);
  assert.ok(data.size < 2_000, `only the data files are kept, not ${data.size} bytes`);

  const jobs = new ArchiveImportJobStore(memoryStorage());
  const job = await jobs.startBlob("twitter.zip", data, skippedFiles);
  assert.equal(job.skippedFiles, 4201);
  const result = await importOfficialArchiveFromSource(await jobs.sourceReader(job.jobId));
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.records.map((record) => record.tweetId), [
    "1900000000000000001",
    "1900000000000000002",
    "1900000000000000003"
  ]);
  assert.ok(archive.read() < 2_000_000, `no photo or video may be read (${archive.read()} bytes were)`);
});

test("reading the whole archive directly skips the media too", async () => {
  const { importOfficialArchiveFromSource } = await importSourceModule("src/features/library/archive-import.ts");
  const { blobByteSource } = await importSourceModule("src/features/export/zip-reader.ts");
  const archive = watched(zipBlob([
    { name: "data/tweets_media/clip.mp4", size: VIDEO_BYTES, media: video },
    { name: "data/tweets.js", data: tweets(["1900000000000000001"]) }
  ]));
  const result = await importOfficialArchiveFromSource(blobByteSource(archive.blob));
  assert.equal(result.records.length, 1);
  assert.deepEqual(result.skippedFiles, ["data/tweets_media/clip.mp4"]);
  assert.ok(archive.read() < 1_000_000);
});

test("an archive in the format used past 4 GB or 65,535 files is read", async () => {
  const { archiveDataFiles, importOfficialArchiveFromSource } = await importSourceModule(
    "src/features/library/archive-import.ts"
  );
  const { blobByteSource } = await importSourceModule("src/features/export/zip-reader.ts");
  const { data, skippedFiles } = await archiveDataFiles(
    zipBlob(
      [
        { name: "data/tweets_media/photo.jpg", size: 64, media: photo },
        { name: "data/tweets.js", data: tweets(["1900000000000000001"]) }
      ],
      { zip64: true }
    )
  );
  assert.equal(skippedFiles, 1);
  assert.equal((await importOfficialArchiveFromSource(blobByteSource(data))).records.length, 1);
});

test("a refusal names the file, its size and the limit, before anything is stored", async () => {
  const { archiveDataFiles, ARCHIVE_DATA_LIMITS } = await importSourceModule("src/features/library/archive-import.ts");
  const refused = async (files) => {
    try {
      await archiveDataFiles(zipBlob(files));
    } catch (error) {
      return error;
    }
    return assert.fail("it should have been refused");
  };
  const big = await refused([{ name: "data/tweets.js", data: tweets(["1"]), claims: 140_000_000 }]);
  assert.equal(big.reason, "file-too-big");
  assert.deepEqual([big.file, big.sizeBytes, big.limitBytes], ["data/tweets.js", 140_000_000, ARCHIVE_DATA_LIMITS.maxFileBytes]);
  assert.match(big.message, /data\/tweets\.js is 140 MB, over the 100 MB limit/);

  const parts = [1, 2, 3].map((part) => ({ name: `data/tweets-part${part}.js`, data: tweets(["1"]), claims: 90_000_000 }));
  const total = await refused(parts);
  assert.equal(total.reason, "data-too-big");
  assert.equal(total.sizeBytes, 270_000_000);

  const other = await refused([{ name: "holiday/photo.jpg", size: 64, media: photo }]);
  assert.equal(other.reason, "not-an-archive");
});
