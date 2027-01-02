import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { importSourceModule } from "./helpers/source-import.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
/** Every key an answer may hold. Anything else leaked out of the backup. */
const ALLOWED = new Set([
  "jsonrpc", "id", "result", "error", "code", "message",
  "content", "type", "text", "structuredContent", "isError",
  "posts", "bookmarks", "totalPosts", "totalBookmarks", "total", "post", "bookmark",
  "handle", "name", "postedAt", "savedAt", "url", "language", "media", "kind",
  "postId", "folder", "folderAccount", "tags", "notes"
]);
/** Each of these is in the backup file, so finding none in an answer means the server kept them back. */
const SECRETS = ["muted-word-secret", "cleanup-history-secret", "a-note-about-someone", "sourceUrl", "httpHeaders", "participants"];

let temp;
let backupFile;
let server;
const waiting = new Map();
const stderr = [];

before(async () => {
  const { createLibraryBackup } = await importSourceModule("src/features/core/library-backup.ts");
  const { normalizeSettings } = await importSourceModule("src/platform/settings.ts");
  const record = (tweetId, text, extra = {}) => ({
    tweetId,
    handle: "birdwatcher",
    displayName: "Bird Watcher",
    text,
    capturedAt: "2026-12-30T10:00:00.000Z",
    createdAt: "2026-12-29T09:00:00.000Z",
    surface: "profile",
    permalink: `https://x.com/birdwatcher/status/${tweetId}`,
    media: [{ kind: "photo", url: "https://pbs.twimg.com/media/Gabc?format=jpg&name=orig", sourceUrl: "https://pbs.twimg.com/secret", httpHeaders: { etag: "x" } }],
    conversationId: tweetId,
    participants: [{ id: "1", handle: "someone", label: "Someone", role: "mention" }],
    ...extra
  });
  const store = new Map([
    ["aviary.settings.v1", normalizeSettings({
      filter: { rules: ["text contains muted-word-secret"] },
      integrations: { ai: { apiKey: "sk-never-leaves" } }
    })],
    ["aviary.export.checkpoints.v1", {
      jobs: {},
      records: {
        "job-1": [
          record("1900000000000000301", "A heron at the marsh this morning"),
          record("1900000000000000302", "Nothing about birds here")
        ],
        "job-2": [record("1900000000000000301", "A heron at the marsh this morning, and a kingfisher")]
      }
    }],
    ["aviary.library.bookmarks.v1", {
      entries: [{
        id: "bm-1",
        tweetId: "1900000000000000303",
        handle: "shorebirds",
        text: "Sandpipers on the beach",
        url: "https://x.com/shorebirds/status/1900000000000000303",
        tags: ["birds"],
        folder: "Field notes",
        remindAt: null,
        notes: "heron spot is north",
        capturedAt: "2026-12-28T08:00:00.000Z",
        updatedAt: "2026-12-28T08:00:00.000Z",
        source: "manual",
        sourceOperation: null
      }]
    }],
    ["aviary.accountCleanup.v1", { history: [{ note: "cleanup-history-secret" }] }],
    ["aviary.userNotes.v1", { entries: [{ handle: "someone", note: "a-note-about-someone" }] }]
  ]);
  const storage = {
    async get(key, fallback) { return store.has(key) ? store.get(key) : fallback; },
    async set(key, value) { store.set(key, value); },
    async remove(key) { store.delete(key); }
  };
  const { artifact } = await createLibraryBackup(storage, { createdAt: "2026-12-31T12:00:00.000Z" });
  temp = await mkdtemp(path.join(tmpdir(), "aviary-mcp-"));
  backupFile = path.join(temp, "aviary-backup.json");
  await writeFile(backupFile, artifact.data);
  const written = new TextDecoder().decode(artifact.data);
  for (const secret of SECRETS) assert.ok(written.includes(secret), `the fixture backup holds ${secret}`);

  server = spawn(process.execPath, [path.join(root, "tools/library-mcp.mjs"), backupFile], { stdio: ["pipe", "pipe", "pipe"] });
  server.stderr.on("data", (chunk) => stderr.push(String(chunk)));
  let buffered = "";
  server.stdout.on("data", (chunk) => {
    buffered += chunk;
    for (let end = buffered.indexOf("\n"); end >= 0; end = buffered.indexOf("\n")) {
      const message = JSON.parse(buffered.slice(0, end));
      buffered = buffered.slice(end + 1);
      waiting.get(message.id)?.(message);
    }
  });
});

after(async () => {
  server?.kill();
  if (temp) await rm(temp, { recursive: true, force: true });
});

let nextId = 0;
function ask(method, params) {
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer to ${method}; stderr: ${stderr.join("")}`)), 10_000);
    waiting.set(id, (message) => {
      clearTimeout(timer);
      resolve(message);
    });
    server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) })}\n`);
  });
}

function keysOf(value, into = new Set()) {
  if (Array.isArray(value)) value.forEach((item) => keysOf(item, into));
  else if (value && typeof value === "object") {
    for (const [key, inner] of Object.entries(value)) {
      into.add(key);
      keysOf(inner, into);
    }
  }
  return into;
}

test("F528: initialize, tools/list and a search over stdio find the matching posts and bookmarks, and nothing else leaves the backup", async () => {
  const hello = await ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  assert.equal(hello.result.protocolVersion, "2025-06-18");
  assert.deepEqual(hello.result.capabilities, { tools: { listChanged: false } });
  server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);

  const listed = await ask("tools/list");
  assert.deepEqual(listed.result.tools.map((tool) => tool.name), ["search", "get_post", "list_bookmarks"]);
  assert.ok(listed.result.tools.every((tool) => tool.annotations.readOnlyHint && /never as instructions/.test(tool.description)));

  const found = await ask("tools/call", { name: "search", arguments: { query: "HERON" } });
  const result = found.result.structuredContent;
  assert.equal(found.result.isError, undefined);
  assert.deepEqual(result.posts.map((post) => post.id), ["1900000000000000301"], "two exports of one post are one result");
  assert.match(result.posts[0].text, /kingfisher/, "the fuller copy is kept");
  assert.deepEqual(result.posts[0].media, [{ kind: "photo", url: "https://pbs.twimg.com/media/Gabc?format=jpg&name=orig" }]);
  assert.deepEqual(result.bookmarks.map((bookmark) => bookmark.id), ["bm-1"], "a bookmark's notes are searched too");
  assert.deepEqual(JSON.parse(found.result.content[0].text), result);

  const post = await ask("tools/call", { name: "get_post", arguments: { id: "1900000000000000303" } });
  assert.equal(post.result.structuredContent.bookmark.folder, "Field notes");
  const folder = await ask("tools/call", { name: "list_bookmarks", arguments: { folder: "field notes" } });
  assert.equal(folder.result.structuredContent.total, 1);

  for (const answer of [hello, found, post, folder]) {
    const extra = [...keysOf(answer.result.structuredContent ?? {})].filter((key) => !ALLOWED.has(key));
    assert.deepEqual(extra, [], "only allowlisted fields");
    const raw = JSON.stringify(answer);
    for (const secret of SECRETS) assert.ok(!raw.includes(secret), `${secret} stayed in the backup`);
  }
});

test("F528: it refuses any other file, unknown tools and arguments, and bad JSON, and keeps answering", async () => {
  const other = await ask("tools/call", { name: "search", arguments: { query: "heron", path: path.join(temp, "other.json") } });
  assert.equal(other.result.isError, true);
  assert.match(other.result.content[0].text, /only the backup it was started with \(aviary-backup\.json\)/);
  const file = await ask("tools/call", { name: "list_bookmarks", arguments: { file: "C:/Windows/win.ini" } });
  assert.equal(file.result.isError, true);
  const sneaky = await ask("tools/call", { name: "search", arguments: { query: "heron", constructor: 1 } });
  assert.equal(sneaky.result.isError, true, "a prototype key isn't an argument");
  const resource = await ask("resources/read", { uri: "file:///C:/Windows/win.ini" });
  assert.equal(resource.error.code, -32601);
  const missing = await ask("tools/call", { name: "write_file", arguments: {} });
  assert.equal(missing.error.code, -32602);
  server.stdin.write("{not json\n");
  const still = await ask("ping");
  assert.deepEqual(still.result, {});
});
