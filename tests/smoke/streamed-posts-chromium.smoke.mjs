// The posts X streams into its own page must reach the packaged extension's storage.
//
// The page here is served with the text the real serializer writes, run as inline scripts while the
// document loads. That is the one arrangement a unit test can't prove: Aviary's page script, its
// isolated half and X's inline scripts all racing at document_start.

import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { assertCurrentExtensionBuild } from "../../tools/settings-visual-harness.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const build = path.join(root, "dist", "extension-chrome");
const DURABLE = "AVIARY_DURABLE_STORAGE";
const HOME_POST = "1900000000000000438";
const SAVED_POST = "1900000000000000439";
/** Every install starts in this profile, and the stores live under its prefix. */
const scoped = (key) => `aviary.profile.offline-default.${key}`;

const { chunks } = JSON.parse(
  await readFile(path.join(root, "tests", "fixtures", "ssr-stream-chunks.json"), "utf8")
);
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Home / X</title>
<script>self.$_TSR={}</script>${chunks.map((chunk) => `<script>${chunk}</script>`).join("\n")}
</head><body><main role="main"></main></body></html>`;

await assertCurrentExtensionBuild(build);
const temp = await mkdtemp(path.join(os.tmpdir(), "aviary-streamed-"));
let context;
try {
  const extension = path.join(temp, "extension");
  await cp(build, extension, { recursive: true });
  context = await chromium.launchPersistentContext(path.join(temp, "profile"), {
    headless: true,
    channel: "chromium",
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`]
  });
  await context.route("https://x.com/**", (route) =>
    route.request().resourceType() === "document"
      ? route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html })
      : route.fulfill({ status: 204, body: "" })
  );
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker", { timeout: 15_000 });
  const options = await context.newPage();
  await options.goto(`chrome-extension://${new URL(worker.url()).host}/options.html`);
  const send = (message) => options.evaluate((payload) => chrome.runtime.sendMessage(payload), message);
  const read = async (key) => (await send({ type: DURABLE, operation: "get", key }))?.result?.value;
  // The captured posts are stored in parts, with an index that names them.
  const readCaptured = async () => {
    const index = await read(scoped("export.checkpoints.index.v1"));
    const parts = (index?.lists ?? []).flatMap((list) => list.parts);
    const values = await Promise.all(parts.map(({ id }) => read(scoped(`export.checkpoints.part${id}.v1`))));
    return values.flatMap((value, place) => (value?.items ?? []).slice(0, parts[place].count));
  };

  const write = {
    id: "streamed-posts-settings",
    key: scoped("settings.v1"),
    kind: "put",
    value: { schemaVersion: 3, export: { preserveRawPayloads: true } }
  };
  for (const operation of ["stage-pending", "commit-pending"]) {
    const saved = await send({ type: DURABLE, operation, write });
    assert.equal(saved?.ok, true, `the settings could not be stored: ${JSON.stringify(saved)}`);
  }

  const page = await context.newPage();
  await page.goto("https://x.com/home");
  let captured = [];
  let bookmarks = [];
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    captured = await readCaptured();
    bookmarks = (await read(scoped("library.bookmarks.v1")))?.entries ?? [];
    if (captured.some((record) => record.tweetId === HOME_POST) && bookmarks.length > 0) break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  const home = captured.filter((record) => record.tweetId === HOME_POST);
  assert.equal(home.length, 1, `the first post on Home must be captured once; stored ${captured.length} records`);
  assert.equal(home[0].text, 'First & <second> "quoted"');
  assert.deepEqual(bookmarks.map((entry) => entry.tweetId), [SAVED_POST]);
  const received = await page.evaluate(async () => {
    const reader = self.$_TSR.router.dehydratedData.queryStream.getReader();
    const kinds = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return kinds;
      kinds.push(value.kind);
    }
  });
  assert.deepEqual(received, [0, 0, 1, 1], "X's own reader must still get every message");
  console.log("[streamed-posts] The first posts on a streamed page are captured once each in packaged Chromium.");
} finally {
  await context?.close();
  await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
