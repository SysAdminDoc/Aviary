import assert from "node:assert/strict";
import { test } from "node:test";
import { importSourceModule } from "./helpers/source-import.mjs";

test("P3 i18n: Static Archive localizes dynamic counts, RSS fallback, subtitle fallback, and preserves $ in parentId", async () => {
  const { buildStaticArchive } = await importSourceModule("src/features/export/static-archive.ts");

  const records = [
    {
      tweetId: "1900000000000000020",
      handle: "alice",
      displayName: "Alice",
      text: "",
      createdAt: "2025-03-13T01:44:34.949Z",
      capturedAt: "2025-03-13T02:00:00.000Z",
      permalink: "https://x.com/alice/status/1900000000000000020",
      parentId: "foo$&bar",
      audience: "public",
      media: [
        {
          kind: "photo",
          url: "https://pbs.twimg.com/media/AviaryFixture1.jpg",
          captureStatus: "remote-reference"
        },
        {
          kind: "subtitle",
          url: "https://video.twimg.com/sub.vtt",
          bytes: new TextEncoder().encode("WEBVTT\n\n00:00.000 --> 00:01.000\nHi\n")
        }
      ]
    },
    {
      tweetId: "1900000000000000021",
      handle: "bob",
      displayName: "Bob",
      text: "Protected reply",
      createdAt: "2025-03-13T01:45:34.949Z",
      capturedAt: "2025-03-13T02:00:00.000Z",
      permalink: "https://x.com/bob/status/1900000000000000021",
      audience: "protected",
      media: []
    }
  ];

  const dec = new TextDecoder();
  const esFiles = new Map(
    buildStaticArchive(records, { locale: "es", generatedAt: new Date("2026-12-21T00:00:00Z") }).map((f) => [
      f.filename,
      dec.decode(f.data)
    ])
  );
  const esIndex = esFiles.get("index.html");
  const esPost = esFiles.get("posts/1900000000000000020.html");
  const esFeed = esFiles.get("feed.xml");

  assert.match(esIndex, /1 publicación/);
  assert.match(esIndex, /1 omitidas por la configuración de audiencia/);
  assert.match(esIndex, /generado/);
  assert.match(esPost, /En respuesta a foo\$&amp;bar, que no está en este archivo\./);
  assert.doesNotMatch(esPost, /\{id\}/);
  assert.match(esPost, /photo no guardado\./);
  assert.match(esPost, /No se capturaron los bytes/);
  assert.doesNotMatch(esPost, /\(captions\)/);
  assert.doesNotMatch(esFeed, /\(no text\)/);

  // English output remains intact and preserves literal $& in parentId
  const enFiles = new Map(
    buildStaticArchive(records, { locale: "en", generatedAt: new Date("2026-12-21T00:00:00Z") }).map((f) => [
      f.filename,
      dec.decode(f.data)
    ])
  );
  assert.match(enFiles.get("index.html"), /1 post, 1 held back by the audience setting/);
  assert.match(enFiles.get("posts/1900000000000000020.html"), /In reply to foo\$&amp;bar, which is not in this archive\./);
});

test("P3 i18n: Control Center dynamic status templates translate cleanly across all 9 non-English locales", async () => {
  const { translateText } = await importSourceModule("src/platform/i18n.ts");

  const samples = [
    "GIFs",
    "AI provider set to {provider}.",
    "Export formats: {formats}.",
    "Locale set to {locale}.",
    "Saved {count} keyword rules.",
    "Saved {count} regex rules.",
    "Saved {count} whitelist handles.",
    "Engagement floor set to {value}.",
    "Filters active on {count} routes.",
    "Catch-up opened with {count} posts.",
    "Hidden post limit set to {count}.",
    "Restored @{handle}.",
    "{count} account notes saved.",
    "{count} snippets saved.",
    "Batch finished: {downloaded} saved / {started} running / {opened} opened / {duplicate} dup / {failed} failed (of {total}).",
    "Media retry finished: {downloaded} saved / {started} running / {opened} opened / {failed} failed.",
    "{running} running / {queued} queued / {paused} paused / {completed} done / {opened} opened / {duplicate} dup / {failed} failed",
    "{hidden} placements removed · {blocked} logging calls refused",
    "{total} kept · {errors} {errorLabel} · newest {newest}",
    "oldest {dropped} dropped",
    "(+{count} more)",
    "{period} · {posts} eligible posts · {labeled} labeled posts · {days} account label-days"
  ];

  for (const locale of ["es", "pt", "fr", "de", "ja", "ko", "zh-CN", "ar", "he"]) {
    for (const source of samples) {
      const translated = translateText(locale, source);
      assert.notEqual(translated, source, `expected ${locale} translation for: ${source}`);
    }
  }
});
