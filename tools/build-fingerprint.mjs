import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";

const SOURCE_DIRECTORIES = ["src"];
const SOURCE_FILES = [
  "LICENSE",
  "README.md",
  "package.json",
  "package-lock.json",
  "tools/build.mjs",
  "tools/build-fingerprint.mjs",
  "tools/packed-catalog.mjs",
  "tools/release-readme.mjs",
  "tools/source-archive.mjs",
  "tools/userscript-meta.mjs"
];

function compareCodePoints(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Returns the source files that determine a browser artifact, in stable order. */
export async function listBuildInputs(root) {
  const files = [...SOURCE_FILES.map((relative) => path.join(root, relative))];
  for (const directory of SOURCE_DIRECTORIES) {
    await collectFiles(path.join(root, directory), files);
  }
  return files.sort((left, right) =>
    compareCodePoints(
      path.relative(root, left).replace(/\\/g, "/"),
      path.relative(root, right).replace(/\\/g, "/")
    )
  );
}

/** Hashes relative names and bytes so a same-version stale bundle cannot pass as current. */
export async function sourceFingerprint(root) {
  const hash = createHash("sha256");
  for (const file of await listBuildInputs(root)) {
    hash.update(path.relative(root, file).replace(/\\/g, "/"));
    hash.update("\0");
    hash.update(await readFile(file));
    hash.update("\0");
  }
  return `sha256:${hash.digest("hex")}`;
}

export async function fileDigest(file) {
  return `sha256:${createHash("sha256").update(await readFile(file)).digest("hex")}`;
}

export async function artifactDigests(root, relativeFiles) {
  const entries = {};
  for (const relative of [...relativeFiles].sort()) {
    entries[relative] = await fileDigest(path.join(root, relative));
  }
  return entries;
}

async function collectFiles(directory, files) {
  const entries = await readdir(directory, { withFileTypes: true });
  entries.sort((left, right) => compareCodePoints(left.name, right.name));
  for (const entry of entries) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      await collectFiles(file, files);
    } else if ((await stat(file)).isFile()) {
      files.push(file);
    }
  }
}
