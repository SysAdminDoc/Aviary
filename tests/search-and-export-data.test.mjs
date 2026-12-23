import { importSourceModule } from "./helpers/source-import.mjs";
import { allowOutbound } from "./helpers/network-policy.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

// Nothing outbound is permitted until a policy is installed, so a spec that drives an integration
// says which posture it is driving under. This file's cases assume Local-only mode is off; the
// ones that assert the refusal install the opposite policy themselves.
await allowOutbound();

const record = (overrides = {}) => ({
  tweetId: "1",
  handle: "someone",
  displayName: "Someone",
  text: "",
  capturedAt: "2026-08-07T00:00:00.000Z",
  surface: "home",
  media: [],
  permalink: "https://x.com/someone/status/1",
  audience: "public",
  ...overrides
});

/** The notes inside an Obsidian export, with each one's properties read as strictly as YAML allows. */
async function obsidianNotes(records) {
  const { renderForExternalTarget } = await importSourceModule("src/features/export/external-targets.ts");
  const { readStoreZip } = await importSourceModule("src/features/export/zip-reader.ts");
  const { artifact } = renderForExternalTarget("obsidian", records);
  assert.equal(artifact.filename, "aviary-obsidian.zip");
  assert.equal(artifact.contentType, "application/zip");
  return readStoreZip(artifact.data).map(({ filename, data }) => {
    const text = new TextDecoder().decode(data);
    const [, block, body] = /^---\n([^]*?)\n---\n([^]*)$/.exec(text) ?? [];
    assert.ok(block, `the properties have to open the note:\n${text}`);
    // `key: <JSON value>` on one line is valid in every YAML version, and nothing else gets through.
    const properties = Object.fromEntries(block.split("\n").map((line) => {
      const [, key, value] = /^([a-z_]+): (.+)$/.exec(line) ?? [];
      assert.ok(key, `not a property: ${line}`);
      return [key, JSON.parse(value)];
    }));
    return { filename, block, properties, body };
  });
}

test("an Obsidian export is a ZIP with one readable note per post", async () => {
  const notes = await obsidianNotes([
    record({
      tweetId: "1900000000000000001",
      handle: "alice",
      displayName: "Alice",
      text: "First post",
      createdAt: "2019-03-04T12:00:00.000Z",
      permalink: "https://x.com/alice/status/1900000000000000001"
    }),
    record({ tweetId: "1900000000000000002", handle: "bob", displayName: "Bob", text: "Second post" })
  ]);
  assert.deepEqual(notes.map((note) => note.filename), [
    "2019-03-04 alice 1900000000000000001.md",
    "bob 1900000000000000002.md"
  ]);
  assert.deepEqual(notes[0].properties, {
    tweet_id: "1900000000000000001",
    handle: "alice",
    display_name: "Alice",
    posted_at: "2019-03-04T12:00:00.000Z",
    captured_at: "2026-08-07T00:00:00.000Z",
    surface: "home",
    permalink: "https://x.com/alice/status/1900000000000000001",
    tags: ["aviary", "x/alice"]
  });
  assert.equal(notes[1].properties.posted_at, null, "an unknown post date stays empty and never borrows the capture date");
  assert.match(notes[0].body, /# Alice\n\nFirst post/);
  assert.doesNotMatch(notes[0].body, /Second post/);
});

test("Obsidian note names are unique and safe on Windows, whatever an import put in the ids", async () => {
  const ids = ["CON", "con", "a/b", "a:b", "a?b", "..", "x".repeat(400), null, null];
  const notes = await obsidianNotes(ids.map((tweetId) => record({ tweetId, handle: "NUL" })));
  assert.equal(notes.length, ids.length);
  assert.equal(new Set(notes.map((note) => note.filename.toLowerCase())).size, ids.length);
  for (const { filename } of notes) {
    assert.match(filename, /^[A-Za-z0-9_ -]+\.md$/);
    assert.doesNotMatch(filename, /^(?:CON|NUL)\.|^ | \.md$/i);
    assert.ok(filename.length < 120, `${filename.length} characters`);
  }
});

test("a post saved by two captures gets one Obsidian note, with the text that wasn't cut off", async () => {
  const notes = await obsidianNotes([
    record({ tweetId: "7", text: "The opening", textState: "shortened" }),
    record({ tweetId: "7", text: "The opening and the rest" }),
    record({ tweetId: "7", text: "", textState: "missing" })
  ]);
  assert.equal(notes.length, 1);
  assert.match(notes[0].body, /The opening and the rest/);
});

test("characters YAML doesn't allow in a name are escaped", async () => {
  const code = String.fromCharCode;
  const displayName = `A${code(7)}B${code(0x85)}C${code(0x2028)}D${code(0x9f)}E \\ "F"`;
  const [note] = await obsidianNotes([record({ displayName })]);
  assert.equal(note.properties.display_name, displayName);
  // The one invisible character left is the line break between two properties.
  const raw = [...note.block].map((char) => char.charCodeAt(0)).filter((at) => at < 0x20 || (at >= 0x7f && at <= 0x9f) || at === 0x2028);
  assert.deepEqual([...new Set(raw)], [10]);
});

test("saved-post search finds records in the languages the panel is translated into", async () => {
  const { LocalSearchIndex } = await importSourceModule("src/features/library/local-search.ts");

  const index = new LocalSearchIndex();
  index.rebuild([
    record({ tweetId: "1", text: "今日は東京で写真を撮りました" }),
    record({ tweetId: "2", text: "오늘 서울에서 사진을 찍었습니다" }),
    record({ tweetId: "3", text: "التقطت صورة في القاهرة اليوم" }),
    record({ tweetId: "4", text: "Сегодня я сделал фотографию" }),
    record({ tweetId: "5", text: "Took a photo in London today" })
  ]);

  const ids = (query) => index.search(query).map((hit) => hit.record.tweetId);

  assert.deepEqual(ids("東京"), ["1"], "Japanese must be searchable");
  assert.deepEqual(ids("서울"), ["2"], "Korean must be searchable");
  assert.deepEqual(ids("القاهرة"), ["3"], "Arabic must be searchable");
  assert.deepEqual(ids("фотографию"), ["4"], "Cyrillic must be searchable");
  assert.deepEqual(ids("London"), ["5"], "Latin must still work");
});

test("Korean matching survives a decomposed query (NFC, never NFD)", async () => {
  const { LocalSearchIndex } = await importSourceModule("src/features/library/local-search.ts");

  const index = new LocalSearchIndex();
  index.rebuild([record({ tweetId: "k", text: "서울".normalize("NFC") })]);

  // Hangul decomposes into Jamo, which are letters rather than marks -- an NFD pipeline would
  // index the syllables and fail to match a composed query, or the reverse.
  assert.equal(index.search("서울".normalize("NFD")).length, 1);
  assert.equal(index.search("서울".normalize("NFC")).length, 1);
});

test("the semantic index is bounded and reports what it dropped", async () => {
  const { SemanticIndex, SEMANTIC_INDEX_LIMIT } = await importSourceModule(
    "src/features/integrations/semantic-search.ts"
  );

  const stored = new Map();
  const storage = {
    async get(key, fallback) {
      return stored.has(key) ? stored.get(key) : fallback;
    },
    async set(key, value) {
      stored.set(key, JSON.parse(JSON.stringify(value)));
    }
  };

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({ data: [{ embedding: [0.123456789, -0.987654321, 0.5] }] })
  });

  try {
    const index = new SemanticIndex(storage);
    const overshoot = 5;
    const records = Array.from({ length: SEMANTIC_INDEX_LIMIT + overshoot }, (_, i) =>
      record({ tweetId: String(i), text: `post number ${i}` })
    );
    const result = await index.embedAndIndex(
      { enabled: true, endpoint: "https://embed.test", apiKey: "k", model: "m", autoIndex: false },
      records
    );

    assert.equal(result.dropped, overshoot, "the overflow count must be reported, not hidden");
    assert.equal(index.size(), SEMANTIC_INDEX_LIMIT, "the index must stay bounded");

    // Rounded vectors: full float precision is ~3x the bytes for no retrieval benefit.
    const persisted = stored.get("aviary.semanticIndex.v1");
    assert.deepEqual(persisted.entries[0].vector, [0.12346, -0.98765, 0.5]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("semantic embeddings require finite, non-empty, dimension-consistent vectors", async () => {
  const { SemanticIndex, cosineSimilarity } = await importSourceModule(
    "src/features/integrations/semantic-search.ts"
  );
  const storage = {
    async get(_key, fallback) {
      return fallback;
    },
    async set() {}
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({ data: [{ embedding: [0.1, "not-a-number", 0.3] }] })
  });
  try {
    const index = new SemanticIndex(storage);
    const result = await index.embedAndIndex(
      { enabled: true, endpoint: "https://embed.test", apiKey: "k", model: "m", autoIndex: false },
      [record({ tweetId: "bad-vector", text: "should be rejected" })]
    );
    assert.equal(result.errors, 1);
    assert.equal(index.size(), 0);
    assert.equal(cosineSimilarity([1, Number.NaN], [1, 0]), 0);
    assert.equal(cosineSimilarity([1, 0], [1]), 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("semantic query refusal happens before any provider request", async () => {
  const { SemanticIndex } = await importSourceModule(
    "src/features/integrations/semantic-search.ts"
  );
  const storage = {
    async get(_key, _fallback) {
      return {
        model: "m",
        entries: [{
          id: "1:stored",
          tweetId: "1",
          handle: "alice",
          text: "stored locally",
          vector: [1, 0],
          embeddedAt: "2026-08-21T00:00:00.000Z"
        }]
      };
    },
    async set() {}
  };
  const originalFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async () => {
    requests += 1;
    throw new Error("provider request must not run");
  };
  try {
    const index = new SemanticIndex(storage);
    const hits = await index.search(
      { enabled: true, endpoint: "https://embed.test", apiKey: "k", model: "m", autoIndex: false },
      "stored",
      10,
      { allowProviderRequest: false }
    );
    assert.deepEqual(hits, []);
    assert.equal(requests, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("exports never carry a blob: URL that only meant something in the capturing tab", async () => {
  const { renderForExternalTarget } = await importSourceModule(
    "src/features/export/external-targets.ts"
  );
  const { formatExport } = await importSourceModule("src/features/export/formatters.ts");

  const withBlob = [
    record({ media: [{ kind: "video", url: "", type: "video/mp4", width: 1280, height: 720 }] })
  ];
  const decode = (artifact) => new TextDecoder().decode(artifact.data);

  for (const format of ["json", "csv", "markdown", "html"]) {
    assert.ok(!decode(formatExport(format, withBlob)).includes("blob:"), `${format} leaked a blob URL`);
  }
  for (const target of ["obsidian", "notion", "raw-json"]) {
    const rendered = renderForExternalTarget(target, withBlob);
    assert.ok(!decode(rendered.artifact).includes("blob:"), `${target} leaked a blob URL`);
  }
});

test("a display name with YAML metacharacters cannot break or extend the frontmatter", async () => {
  const [{ properties }] = await obsidianNotes([
    record({ displayName: 'Someone: "quoted"\ninjected_key: gotcha', handle: "someone" })
  ]);
  assert.ok(!("injected_key" in properties), "a newline in a scraped name must not add a frontmatter key");
  assert.equal(properties.display_name, 'Someone: "quoted" injected_key: gotcha');
});

/**
 * The tag line was the one frontmatter value that skipped `yamlScalar`.
 *
 * Every other field was escaped, so the pinned guarantee about display names held while a handle
 * carrying newlines terminated the YAML block from inside the tag and turned the rest of the note
 * into real Markdown headings. `archive-import.ts` takes `user.screen_name` as an arbitrary string,
 * so this is reachable from a crafted archive rather than only from a hand-edited file.
 */
test("a hostile handle cannot break out of the Obsidian frontmatter or the clipboard heading", async () => {
  const { renderForExternalTarget } = await importSourceModule(
    "src/features/export/external-targets.ts"
  );

  const hostile = {
    tweetId: "1",
    handle: "bob\n\n## FAKE SECTION\n\nreal",
    displayName: "Bob\n# Injected",
    text: "ordinary post text",
    capturedAt: "2026-01-16T12:00:00.000Z",
    surface: "home",
    media: [],
    permalink: "https://x.com/i/web/status/1) [PHISH](https://evil.example",
    audience: "public"
  };

  const [note] = await obsidianNotes([hostile]);
  assert.ok(!note.body.split("\n").includes("---"), `the note must have exactly one frontmatter block:\n${note.body}`);
  assert.doesNotMatch(note.body, /^## FAKE SECTION/m);
  // This expected `[#aviary, #x/bob`, which YAML reads as a comment that never closes the list.
  assert.deepEqual(note.properties.tags, ["aviary", "x/bobFAKESECTIONreal"], "the tag keeps the readable part of the handle");

  const clipboard = renderForExternalTarget("clipboard-markdown", [hostile]).payload;
  const headings = clipboard.split("\n").filter((line) => line.startsWith("### "));
  assert.equal(headings.length, 1, `one record is one heading:\n${clipboard}`);
  // The permalink used to close its own link early and leave a second attacker-written one behind.
  const links = [...clipboard.matchAll(/\[([^\]]*)\]\(([^)]*)\)/g)];
  assert.equal(links.length, 1, `one record is one link:\n${clipboard}`);
  assert.ok(
    links[0][2].startsWith("https://x.com/"),
    `the only link must point at X, saw ${links[0][2]}`
  );
  assert.doesNotMatch(
    clipboard,
    /\]\(https:\/\/evil\.example/,
    `no second destination may survive:\n${clipboard}`
  );

  // The control: an ordinary record still renders normally.
  const [clean] = await obsidianNotes([
    { ...hostile, handle: "bob", displayName: "Bob", permalink: "https://x.com/bob/status/1" }
  ]);
  assert.deepEqual(clean.properties.tags, ["aviary", "x/bob"]);
  assert.match(clean.body, /# Bob/);
});
