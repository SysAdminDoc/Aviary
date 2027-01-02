import assert from "node:assert/strict";
import { test } from "node:test";

import { importSourceModule } from "./helpers/source-import.mjs";

const decoder = new TextDecoder();

test("ExtensionStorageFenceAuthority preserves monotonic generation after release so IndexedDB writes never lock out", async () => {
  const { ExtensionStorageFenceAuthority } = await importSourceModule("src/extension/storage-fence.ts");
  const area = new Map();
  const storage = {
    async get(keys) {
      if (typeof keys === "string") return area.has(keys) ? { [keys]: area.get(keys) } : {};
      if (Array.isArray(keys)) {
        const out = {};
        for (const k of keys) if (area.has(k)) out[k] = area.get(k);
        return out;
      }
      return Object.fromEntries(area.entries());
    },
    async set(items) {
      for (const [k, v] of Object.entries(items)) area.set(k, v);
    },
    async remove(keys) {
      for (const k of Array.isArray(keys) ? keys : [keys]) area.delete(k);
    }
  };
  const authority = new ExtensionStorageFenceAuthority(storage, async () => "session-a");
  const first = await authority.acquire({
    version: 1,
    name: "aviary.settings.v1",
    owner: "tab-b",
    generation: 2,
    expiresAt: Date.now() + 30_000
  });
  assert.equal(first.generation, 3);
  await authority.release(first);

  // Next uncontended acquire starts with ticket/generation=1; it must still climb above 3.
  const second = await authority.acquire({
    version: 1,
    name: "aviary.settings.v1",
    owner: "tab-a",
    generation: 1,
    expiresAt: Date.now() + 30_000
  });
  assert.ok(second.generation > first.generation, `expected generation > ${first.generation}, got ${second.generation}`);

  // Late mutation from the released owner must remain refused.
  await assert.rejects(
    () => authority.mutate(first, async () => "stale"),
    /expired|changed/i
  );
});

test("checkRegexBudget blocks JS empty/negated class bypass, zero-width NaN poisoning, and chained quantifiers", async () => {
  const { checkRegexBudget } = await importSourceModule("src/features/filtering/regex-budget.ts");
  assert.notEqual(checkRegexBudget("([^]+)+b").reason, null, "([^]+)+b must be refused");
  assert.notEqual(checkRegexBudget("((?=a)*a+)+b").reason, null, "((?=a)*a+)+b must be refused");
  assert.notEqual(checkRegexBudget("\\w+\\w+\\w+\\w+\\w+\\w+!").reason, null, "chained quantifiers must be refused");
  // Ordinary user filters must remain allowed.
  assert.equal(checkRegexBudget("https?://\\S+\\s+\\S+").reason, null);
  assert.equal(checkRegexBudget("foo.*bar.*baz").reason, null);
});

test("share-only ZIP excludes protected media bytes and manifest entries, and mergeNode preserves protected audience", async () => {
  const { buildExportZip } = await importSourceModule("src/features/export/export-feature.ts");
  const { reconstructExportOrder } = await importSourceModule("src/features/export/thread-reconstruction.ts");
  const { readZip } = await importSourceModule("src/features/export/zip-reader.ts");

  const records = [
    {
      tweetId: "100",
      handle: "pub",
      displayName: "Public",
      text: "public post",
      capturedAt: "2026-12-20T10:00:00Z",
      surface: "home",
      audience: "public",
      media: [{ kind: "photo", url: "https://pbs.twimg.com/media/pub.jpg", type: "image/jpeg", bytes: new Uint8Array([1, 2, 3]) }],
      permalink: "https://x.com/pub/status/100"
    },
    {
      tweetId: "200",
      handle: "priv",
      displayName: "Private",
      text: "protected post",
      capturedAt: "2026-12-20T10:01:00Z",
      surface: "home",
      audience: "protected",
      media: [{ kind: "photo", url: "https://pbs.twimg.com/media/priv.jpg", type: "image/jpeg", bytes: new Uint8Array([9, 8, 7]) }],
      permalink: "https://x.com/priv/status/200"
    }
  ];

  const shareZip = await buildExportZip(records, ["html"], "share", {
    audience: { includeProtected: false, includeUnknown: false }
  });
  const entries = await readZip(shareZip);
  const mediaFiles = entries.filter((e) => e.filename.startsWith("share/media/"));
  assert.equal(mediaFiles.length, 1, "only the public post media file should enter a share-only ZIP");
  const manifest = JSON.parse(decoder.decode(entries.find((e) => e.filename === "share/manifest.json").data));
  assert.equal(manifest.recordCount, 1);
  assert.ok(!JSON.stringify(manifest).includes("priv.jpg"));
  assert.ok(!JSON.stringify(manifest).includes('"200"'));

  // Merging an unknown/public copy with a protected copy must keep "protected".
  const merged = reconstructExportOrder([
    { ...records[1], audience: "unknown", text: "short" },
    { ...records[1], audience: "protected", text: "short" },
    { ...records[1], audience: "public", text: "longer protected post copy" }
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].audience, "protected");
});

test("readZipSource enforces maxTotalUncompressedBytes on STORE entries even when central directory lies", async () => {
  const { readZipSource, ZIP_LIMITS } = await importSourceModule("src/features/export/zip-reader.ts");
  const { buildStoreZip } = await importSourceModule("src/features/export/zip-store.ts");
  // Build a valid STORE ZIP with 5 entries of 22 MiB? Too heavy in memory; build 6 entries and lie about uncompressedSize=0,
  // or build 5 x 21 MiB? Instead verify with a synthetic ZipByteSource that reuses one 21 MiB buffer across 5 entries (105 MiB total).
  const chunkSize = 21 * 1024 * 1024;
  const payload = new Uint8Array(chunkSize);
  const entryCount = 5; // 105 MiB > 100 MiB cap
  const baseZip = buildStoreZip([{ filename: "a.bin", data: new Uint8Array([1, 2, 3, 4]) }]);
  assert.ok(baseZip.byteLength > 0);
  // Construct 5 central-directory records pointing to the same local header at offset 0 with compressedSize=chunkSize and forged uncompressedSize=0.
  const nameBytes = new TextEncoder().encode("x.bin");
  const localHeader = new Uint8Array(30 + nameBytes.length);
  const ldv = new DataView(localHeader.buffer);
  ldv.setUint32(0, 0x04034b50, true);
  ldv.setUint16(8, 0, true); // STORE
  ldv.setUint32(18, chunkSize, true);
  ldv.setUint32(22, 0, true); // forged uncompressedSize = 0
  ldv.setUint16(26, nameBytes.length, true);
  localHeader.set(nameBytes, 30);

  const cdEntryLen = 46 + nameBytes.length;
  const cd = new Uint8Array(cdEntryLen * entryCount);
  for (let i = 0; i < entryCount; i += 1) {
    const off = i * cdEntryLen;
    const dv = new DataView(cd.buffer, off, cdEntryLen);
    dv.setUint32(0, 0x02014b50, true);
    dv.setUint16(10, 0, true); // STORE
    dv.setUint32(20, chunkSize, true);
    dv.setUint32(24, 0, true); // forged uncompressedSize = 0
    dv.setUint16(28, nameBytes.length, true);
    dv.setUint32(42, 0, true); // localOffset = 0
    cd.set(nameBytes, off + 46);
  }

  const cdOffset = localHeader.length + chunkSize;
  const eocd = new Uint8Array(22);
  const edv = new DataView(eocd.buffer);
  edv.setUint32(0, 0x06054b50, true);
  edv.setUint16(8, entryCount, true);
  edv.setUint16(10, entryCount, true);
  edv.setUint32(12, cd.length, true);
  edv.setUint32(16, cdOffset, true);

  const totalSize = cdOffset + cd.length + eocd.length;
  const source = {
    size: totalSize,
    async read(offset, length) {
      const out = new Uint8Array(length);
      for (let i = 0; i < length; ) {
        const pos = offset + i;
        if (pos < localHeader.length) {
          const take = Math.min(length - i, localHeader.length - pos);
          out.set(localHeader.subarray(pos, pos + take), i);
          i += take;
        } else if (pos < cdOffset) {
          const take = Math.min(length - i, cdOffset - pos);
          out.set(payload.subarray(pos - localHeader.length, pos - localHeader.length + take), i);
          i += take;
        } else if (pos < cdOffset + cd.length) {
          const take = Math.min(length - i, cdOffset + cd.length - pos);
          out.set(cd.subarray(pos - cdOffset, pos - cdOffset + take), i);
          i += take;
        } else {
          const take = Math.min(length - i, totalSize - pos);
          out.set(eocd.subarray(pos - cdOffset - cd.length, pos - cdOffset - cd.length + take), i);
          i += take;
        }
      }
      return out;
    }
  };
  assert.ok(entryCount * chunkSize > ZIP_LIMITS.maxTotalUncompressedBytes);
  await assert.rejects(() => readZipSource(source), /100 MB/i);
});

test("external targets reject unsafe URL schemes and escape Notion heading injection", async () => {
  const { renderForExternalTarget } = await importSourceModule("src/features/export/external-targets.ts");
  const hostile = [
    {
      tweetId: "1",
      handle: "alice]\n# injected",
      displayName: "Evil [link](javascript:alert(1))\n## H2",
      text: "body",
      capturedAt: "2026-12-20T00:00:00Z",
      surface: "home",
      audience: "public",
      permalink: "javascript:alert(1)",
      media: [{ kind: "photo", url: "javascript:alert(2)" }]
    }
  ];
  const md = renderForExternalTarget("clipboard-markdown", hostile).payload;
  assert.doesNotMatch(md, /\[link\]\(javascript:/i);
  assert.doesNotMatch(md, /javascript:alert\(2\)/i, "clipboard markdown must block unsafe media URLs");

  const obsidian = decoder.decode(renderForExternalTarget("obsidian", hostile).artifact.data);
  assert.doesNotMatch(obsidian, /^- \[.*\]\(javascript:/m);
  assert.doesNotMatch(obsidian, /permalink: "javascript:/i);

  const notion = decoder.decode(renderForExternalTarget("notion", hostile).artifact.data);
  assert.doesNotMatch(notion, /\*Permalink:\* javascript:/i);
  assert.doesNotMatch(notion, /javascript:alert\(2\)/i, "notion export must block unsafe media URLs");
  assert.doesNotMatch(notion, /^## H2$/m);
  assert.doesNotMatch(notion, /^# injected$/m);
});

test("renderFilename strips traversal segments, leading slashes, trailing dots, and Windows reserved names", async () => {
  const { renderFilename } = await importSourceModule("src/features/media/template.ts");
  const baseFields = {
    handle: "alice",
    tweetId: "42",
    index: 0,
    total: 1,
    date: new Date("2026-12-20T00:00:00Z"),
    ext: "jpg",
    text: "hello",
    mediaId: "m1"
  };
  assert.equal(renderFilename("{text}/{tweetId}", { ...baseFields, text: ".." }), "42.jpg");
  assert.equal(renderFilename("{text}/{tweetId}", { ...baseFields, text: "Wait..." }), "Wait/42.jpg");
  assert.equal(renderFilename("{text}/{tweetId}", { ...baseFields, text: "CON" }), "_CON/42.jpg");
  assert.equal(renderFilename("/aviary/{handle}_{tweetId}", baseFields), "aviary/alice_42.jpg");
  assert.equal(renderFilename("../../{handle}", baseFields), "alice.jpg");
});

test("crosspost fetchAttachment blocks HTTP, loopback, and x.com URLs and uses omit/error fetch policy", async () => {
  const { setLocalOnlyPolicy } = await importSourceModule("src/features/integrations/network-policy.ts");
  const { crosspost } = await importSourceModule("src/features/integrations/crosspost.ts");
  setLocalOnlyPolicy(() => false);
  const originalFetch = globalThis.fetch;
  let seenInit;
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("cdn.test")) {
      seenInit = init;
      return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "text/html" } });
    }
    return new Response(JSON.stringify({ id: "1", url: "https://mastodon.social/@u/1" }), { status: 200 });
  };
  const settings = {
    aria2: { enabled: false, endpoint: "", secret: "", minBytes: 1_000_000 },
    bluesky: { enabled: false, service: "", handle: "", appPassword: "" },
    mastodon: { enabled: true, instance: "https://mastodon.social", token: "tok", visibility: "public" },
    ai: { enabled: false, provider: "anthropic", endpoint: "", apiKey: "", model: "" },
    semanticSearch: { enabled: false, endpoint: "", apiKey: "", model: "", autoIndex: false },
    crosspost: { attachLastDownload: true }
  };
  try {
    for (const badUrl of [
      "http://127.0.0.1:6800/secret",
      "https://x.com/i/api/graphql/sensitive",
      "https://mobile.x.com/i/api/sensitive",
      "https://ton.twitter.com/private/img.jpg",
      "https://localhost/internal.jpg",
      "https://sub.localhost/internal.jpg",
      "https://[::ffff:127.0.0.1]/internal.jpg",
      "https://[fe80::1]/internal.jpg",
      "https://[fd00::1]/internal.jpg",
      "https://100.64.0.1/internal.jpg",
      "https://0.0.0.1/internal.jpg"
    ]) {
      const res = await crosspost(settings, {
        text: "test",
        target: "mastodon",
        attachment: { url: badUrl, filename: "a.jpg", kind: "photo" }
      });
      assert.equal(res.ok, false, `must reject ${badUrl}`);
    }
    const htmlRes = await crosspost(settings, {
      text: "test",
      target: "mastodon",
      attachment: { url: "https://cdn.test/evil.html", filename: "evil.jpg", kind: "photo" }
    });
    assert.equal(htmlRes.ok, false, "Mastodon upload must reject non-media content-type");
    assert.equal(seenInit.credentials, "omit");
    assert.equal(seenInit.redirect, "error");

    // Missing Content-Type must be rejected without falling back to filename extension
    globalThis.fetch = async (url) => {
      if (String(url).includes("cdn.test")) {
        return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
      }
      return new Response(JSON.stringify({ id: "1", url: "https://mastodon.social/@u/1" }), { status: 200 });
    };
    const missingCtRes = await crosspost(settings, {
      text: "test",
      target: "mastodon",
      attachment: { url: "https://cdn.test/no-ct.jpg", filename: "no-ct.jpg", kind: "photo" }
    });
    assert.equal(missingCtRes.ok, false, "attachment without Content-Type header must be rejected");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("withNetworkTimeout does not leak unhandledRejection when aborted request rejects after timeout", async () => {
  const { withNetworkTimeout, NetworkTimeoutError } = await importSourceModule("src/platform/network.ts");
  let unhandled = null;
  const onUnhandled = (reason) => {
    unhandled = reason;
  };
  process.on("unhandledRejection", onUnhandled);
  try {
    await assert.rejects(
      () =>
        withNetworkTimeout(
          (signal) =>
            new Promise((_, reject) => {
              signal.addEventListener("abort", () => {
                setTimeout(() => reject(new Error("late abort rejection")), 5);
              });
            }),
          15
        ),
      NetworkTimeoutError
    );
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(unhandled, null);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

test("checkRegexBudget rejects chained variable quantifiers inside lookarounds", async () => {
  const { checkRegexBudget } = await importSourceModule("src/features/filtering/regex-budget.ts");
  assert.ok(checkRegexBudget("(?=\\w+\\w+\\w+\\w+\\w+\\w+!)").reason);
  assert.ok(checkRegexBudget("(?<=\\w+\\w+\\w+\\w+\\w+\\w+!)").reason);
});

test("a fenced write that outlasts its lease still reports the value it committed", async () => {
  const { ExtensionStorageFenceAuthority } = await importSourceModule("src/extension/storage-fence.ts");
  const area = new Map();
  const storage = {
    async get(keys) {
      const list = typeof keys === "string" ? [keys] : Array.isArray(keys) ? keys : [...area.keys()];
      return Object.fromEntries(list.filter((key) => area.has(key)).map((key) => [key, area.get(key)]));
    },
    async set(items) {
      for (const [key, value] of Object.entries(items)) area.set(key, value);
    },
    async remove(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) area.delete(key);
    }
  };
  const authority = new ExtensionStorageFenceAuthority(storage, async () => "session-a");
  // A closing page's short lease, and a write slower than it.
  const fence = await authority.acquire({
    version: 1,
    name: "aviary.settings.v1",
    owner: "tab-a",
    generation: 1,
    expiresAt: Date.now() + 40
  });
  let committed = false;
  const result = await authority.mutate(fence, async () => {
    await new Promise((resolve) => setTimeout(resolve, 80));
    committed = true;
    return "saved";
  });
  assert.equal(committed, true);
  assert.equal(result, "saved");
  await assert.rejects(
    authority.mutate(fence, async () => "late"),
    /expired before the write could commit/,
    "a write that starts after the lease ran out is still refused"
  );
});
