import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { importSourceModule } from "./helpers/source-import.mjs";

/**
 * An Obsidian export writes one note per post, and a plain ZIP counts its files in 16 bits. Past
 * 65,535 the real count goes in the ZIP64 records, and the file has to open in readers that aren't
 * Aviary's.
 */
const { buildStoreZip } = await importSourceModule("src/features/export/zip-store.ts");
const { zipSubset } = await importSourceModule("src/features/export/zip-subset.ts");
const { blobByteSource, bytesByteSource, listZipSource, readZipEntry } = await importSourceModule("src/features/export/zip-reader.ts");

const run = promisify(execFile);
const date = new Date("2026-12-22T12:00:00Z");
const notes = (count) => Array.from({ length: count }, (_, index) => ({
  filename: `posts/${index}.md`, data: new TextEncoder().encode(`Post ${index}`), date
}));
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

const CHECK = `import sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as z:
    names = z.namelist()
    print(len(names), len(set(names)), z.testzip(), z.read(names[-1]).decode())
`;

/** What Python's zipfile makes of the archive, or null on a machine without Python. */
async function askPython(bytes) {
  const dir = await mkdtemp(path.join(tmpdir(), "aviary-zip64-"));
  try {
    await writeFile(path.join(dir, "check.py"), CHECK);
    await writeFile(path.join(dir, "export.zip"), bytes);
    const command = process.platform === "win32" ? "py" : "python3";
    const { stdout } = await run(command, ["-I", path.join(dir, "check.py"), path.join(dir, "export.zip")], { windowsHide: true });
    return stdout.trim();
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("70,000 files open in another program's reader, every one listed", async (t) => {
  const zip = buildStoreZip(notes(70_000));
  // Some readers look for the ZIP64 records only when the plain count says it's full.
  const end = new DataView(zip.buffer, zip.byteOffset + zip.length - 22);
  assert.deepEqual([end.getUint16(8, true), end.getUint16(10, true)], [0xffff, 0xffff]);
  const listed = await listZipSource(bytesByteSource(zip));
  assert.equal(listed.length, 70_000);
  assert.equal(listed.at(-1).filename, "posts/69999.md");
  const last = await readZipEntry(bytesByteSource(zip), listed.at(-1), 100);
  assert.equal(new TextDecoder().decode(last.data), "Post 69999");

  const answer = await askPython(zip);
  if (answer === null) return t.diagnostic("Python isn't here, so only Aviary's own reader was asked.");
  assert.equal(answer, "70000 70000 None Post 69999");
});

test("a copy of part of an archive counts its files past the old limit too", async () => {
  const zip = new Blob([buildStoreZip(notes(66_000))]);
  const source = blobByteSource(zip);
  const listed = await listZipSource(source);
  const copy = await zipSubset(zip, source, listed.slice(1));
  assert.equal((await listZipSource(blobByteSource(copy))).length, 65_999);
});

test("an archive within the old limit keeps the plain format, byte for byte", async () => {
  // Hashes of what the writers produced before they knew ZIP64.
  assert.equal(sha256(buildStoreZip(notes(3))), "f549b5e0ccead334f57f897c42052d479c29fa5834e4efe30ede54d87acb5219");
  const full = buildStoreZip(notes(65_535));
  assert.equal(sha256(full), "af5ffaadd24db86fcf254e4179859f70cd2ccb71bf3525fe12dd5def568db853");
  const zip = new Blob([buildStoreZip(notes(3))]);
  const source = blobByteSource(zip);
  const copy = await zipSubset(zip, source, (await listZipSource(source)).slice(1));
  assert.equal(sha256(new Uint8Array(await copy.arrayBuffer())), "3d9b241b2b4dbb28e9e2f206429ee5db875f01464b4372974e368a46faf170b5");
});
