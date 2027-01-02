import { importSourceModule } from "./helpers/source-import.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const { saveObsidianExport, forgetObsidianExports, readObsidianRecord } = await importSourceModule(
  "src/features/export/obsidian-record.ts"
);
const { readStoreZip } = await importSourceModule("src/features/export/zip-reader.ts");

const post = (tweetId, handle, overrides = {}) => ({
  tweetId,
  handle,
  displayName: handle,
  text: `a post by ${handle}`,
  createdAt: "2026-12-20T10:00:00.000Z",
  capturedAt: "2026-12-21T00:00:00.000Z",
  surface: "bookmarks",
  media: [],
  permalink: tweetId ? `https://x.com/${handle}/status/${tweetId}` : "",
  audience: "public",
  ...overrides
});

function memoryStorage() {
  const values = new Map();
  return {
    values,
    async get(key, fallback) {
      return values.has(key) ? structuredClone(values.get(key)) : fallback;
    },
    async set(key, value) {
      values.set(key, structuredClone(value));
    },
    async remove(key) {
      values.delete(key);
    }
  };
}

/** Stands in for the browser: hands back how the save went, and keeps what was saved. */
function browser(result = { ok: true, via: "extension", pending: true, downloadId: 7 }, terminal = "complete") {
  const saved = [];
  return {
    saved,
    hooks: {
      async save(file, filename) {
        saved.push({ filename, notes: readStoreZip(new Uint8Array(await file.arrayBuffer())) });
        return result;
      },
      async settle(id) {
        assert.equal(id, result.downloadId);
        return terminal;
      },
      now: () => new Date("2027-01-01T12:00:00.000Z")
    }
  };
}

const idsIn = (save) =>
  save.notes.map((note) => /^tweet_id: "([^"]*)"$/m.exec(new TextDecoder().decode(note.data))?.[1]).sort();

test("a second Obsidian export holds only the new posts, and every note keeps its file name (F530)", async () => {
  const storage = memoryStorage();
  const first = browser();
  const library = [post("1001", "alice"), post("1002", "bob"), post("1003", "carol")];
  const one = await saveObsidianExport(storage, library, { onlyNew: false }, first.hooks);
  assert.equal(one.records, 3);
  assert.equal(await one.recorded, true, "a save the browser reports finished is recorded");
  const firstNames = new Map(first.saved[0].notes.map((note) => [idsIn({ notes: [note] })[0], note.filename]));
  assert.equal(firstNames.size, 3);

  // Two new posts, and alice changed her handle since.
  const grown = [post("1001", "alice_renamed"), ...library.slice(1), post("1004", "dana"), post("1005", "eve")];
  const second = browser();
  const two = await saveObsidianExport(storage, grown, { onlyNew: true }, second.hooks);
  assert.equal(two.records, 2);
  assert.deepEqual(idsIn(second.saved[0]), ["1004", "1005"], "only the two new posts are in the file");
  assert.equal(second.saved[0].filename, "aviary-obsidian-new.zip");
  assert.equal(await two.recorded, true);

  const third = browser();
  await (await saveObsidianExport(storage, grown, { onlyNew: false }, third.hooks)).recorded;
  const thirdNames = new Map(third.saved[0].notes.map((note) => [idsIn({ notes: [note] })[0], note.filename]));
  for (const [id, filename] of firstNames) {
    assert.equal(thirdNames.get(id), filename, `post ${id} keeps its note's file name`);
  }
  for (const note of second.saved[0].notes) {
    assert.equal(thirdNames.get(idsIn({ notes: [note] })[0]), note.filename, "new notes keep theirs too");
  }
  assert.equal((await readObsidianRecord(storage)).notes.length, 5);
});

test("a cancelled, failed or unreported save leaves the record alone, and clearing it starts over (F530)", async () => {
  const storage = memoryStorage();
  const library = [post("2001", "alice"), post("2002", "bob")];
  await (await saveObsidianExport(storage, library, { onlyNew: false }, browser().hooks)).recorded;
  const before = await readObsidianRecord(storage);
  assert.equal(before.notes.length, 2);

  const grown = [...library, post("2003", "carol"), post(undefined, "no_id")];
  for (const [label, attempt] of [
    ["cancelled or failed", browser(undefined, "interrupted")],
    ["never answered", browser(undefined, "pending")],
    ["saved by a plain link", browser({ ok: true, via: "anchor" })]
  ]) {
    const outcome = await saveObsidianExport(storage, grown, { onlyNew: true }, attempt.hooks);
    assert.deepEqual(idsIn(attempt.saved[0]), ["2003"], `${label}: only the new post with an id is offered`);
    assert.equal(await outcome.recorded, false, `${label}: nothing is recorded`);
    assert.deepEqual(await readObsidianRecord(storage), before, `${label}: the record is as it was`);
  }
  const unreported = await saveObsidianExport(storage, grown, { onlyNew: true }, browser({ ok: true, via: "anchor" }).hooks);
  assert.equal(unreported.tracked, false, "the panel can say this browser doesn't report finished saves");

  const nothing = browser();
  await (await saveObsidianExport(storage, grown, { onlyNew: true }, nothing.hooks)).recorded;
  const none = await saveObsidianExport(storage, grown, { onlyNew: true }, browser().hooks);
  assert.equal(none.records, 0, "with nothing new there's no file");

  await forgetObsidianExports(storage);
  const fresh = browser();
  await saveObsidianExport(storage, grown, { onlyNew: true }, fresh.hooks);
  assert.deepEqual(idsIn(fresh.saved[0]), ["2001", "2002", "2003"], "after clearing, every post with an id is new again");
  const full = browser();
  await saveObsidianExport(storage, grown, { onlyNew: false }, full.hooks);
  assert.equal(full.saved[0].notes.length, 4, "a full export still includes the post with no id");
});

test("two exports that finish together both land in the record (F530)", async () => {
  const storage = memoryStorage();
  let finish;
  const together = new Promise((resolve) => {
    finish = resolve;
  });
  const saving = (downloadId) => ({
    async save() {
      return { ok: true, via: "extension", pending: true, downloadId };
    },
    settle: () => together,
    now: () => new Date("2027-01-01T12:00:00.000Z")
  });
  const one = await saveObsidianExport(storage, [post("3001", "alice"), post("3002", "bob")], { onlyNew: false }, saving(1));
  const two = await saveObsidianExport(storage, [post("3003", "carol"), post("3004", "dana")], { onlyNew: false }, saving(2));
  finish("complete");
  assert.deepEqual(await Promise.all([one.recorded, two.recorded]), [true, true]);
  const ids = (await readObsidianRecord(storage)).notes.map(([id]) => id).sort();
  assert.deepEqual(ids, ["3001", "3002", "3003", "3004"], "neither save's notes were written over");
});
