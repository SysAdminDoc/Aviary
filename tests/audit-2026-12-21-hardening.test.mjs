import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { allowOutbound } from "./helpers/network-policy.mjs";
import { importSourceModule } from "./helpers/source-import.mjs";

await allowOutbound();

const helperTool = await import(new URL("../tools/yt-dlp-helper.mjs", import.meta.url));

test("userscript page bridge delivers initial TanStack Router SSR payloads without nonce drop", async () => {
  const { createPageBridge } = await importSourceModule("src/platform/page-bridge.ts");
  const { Diagnostics } = await importSourceModule("src/platform/diagnostics.ts");

  const listeners = new Map();
  const ssrTweetPayload = JSON.stringify({
    data: {
      tweetResult: {
        result: {
          rest_id: "1900000000000000901",
          core: { user_results: { result: { rest_id: "44001", legacy: { screen_name: "ssr_author" } } } },
          legacy: {
            full_text: "SSR initial video post",
            extended_entities: {
              media: [
                {
                  id_str: "901001",
                  type: "video",
                  media_url_https: "https://pbs.twimg.com/ext_tw_video_thumb/901001/pu/img/thumb.jpg",
                  video_info: {
                    variants: [
                      {
                        bitrate: 2176000,
                        content_type: "video/mp4",
                        url: "https://video.twimg.com/ext_tw_video/901001/pu/vid/1280x720/clip.mp4"
                      }
                    ]
                  }
                }
              ]
            }
          }
        }
      }
    }
  });

  const fakeWindow = {
    location: { origin: "https://x.com" },
    fetch: async () => new Response("ok"),
    postMessage(data, _origin, ports) {
      const set = listeners.get("message");
      if (!set) return;
      for (const fn of [...set]) {
        fn({ data, source: fakeWindow, origin: "https://x.com", ports: ports ?? [] });
      }
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    $R: {
      tsr: [
        { kind: 0, requestId: 1, name: "TweetDetail", key: "q1{}" },
        { kind: 1, requestId: 1, key: "q1{}", result: { kind: 0, value: ssrTweetPayload } }
      ]
    }
  };

  const prevUnsafe = globalThis.unsafeWindow;
  const prevLocation = globalThis.location;
  globalThis.unsafeWindow = fakeWindow;
  Object.defineProperty(globalThis, "location", { value: { origin: "https://x.com" }, configurable: true });

  let bridge;
  try {
    bridge = createPageBridge({ source: "userscript", diagnostics: new Diagnostics() });
    const replayed = [];
    const handler = (payload) => {
      replayed.push(payload);
    };
    bridge.onMediaMetadata(handler);
    bridge.offMediaMetadata(handler);
    assert.ok(replayed.length >= 1, "initial $R.tsr payload must reach userscript bridge mediaMetadataReplay");
    assert.ok(replayed.some((item) => item.tweetId === "1900000000000000901"));
  } finally {
    bridge?.destroy();
    if (prevUnsafe === undefined) delete globalThis.unsafeWindow;
    else globalThis.unsafeWindow = prevUnsafe;
    if (prevLocation === undefined) delete globalThis.location;
    else Object.defineProperty(globalThis, "location", { value: prevLocation, configurable: true });
  }
});

test("quick-mute and rule-import preserve fromFuture keys and cross-tab settings baseline", async () => {
  const { applyQuickMuteAddAtomic, applyQuickMuteUndoAtomic } = await importSourceModule(
    "src/features/filtering/quick-mute.ts"
  );
  const { applyFilterRuleImportAtomic } = await importSourceModule("src/features/filtering/rule-import.ts");
  const {
    applyKnownSettingsPatch,
    cloneSettings,
    DEFAULT_SETTINGS,
    diffKnownSettings,
    normalizeSettings,
    readSettingsEnvelope,
    SETTINGS_KEY,
    SETTINGS_SCHEMA_VERSION
  } = await importSourceModule("src/platform/settings.ts");

  const backing = new Map();
  const futurePayload = {
    ...cloneSettings(DEFAULT_SETTINGS),
    schemaVersion: SETTINGS_SCHEMA_VERSION + 5,
    futureExperimentFlag: { keepMe: true }
  };
  backing.set(SETTINGS_KEY, futurePayload);

  const storage = {
    async get(key, fallback) {
      return backing.has(key) ? structuredClone(backing.get(key)) : fallback;
    },
    async set(key, value) {
      backing.set(key, structuredClone(value));
    },
    async remove(key) {
      backing.delete(key);
    },
    async clear() {
      backing.clear();
    }
  };

  // Simulate main.ts's serialized mutateSettings + lastSavedSettings tracking.
  const tabASettings = cloneSettings(DEFAULT_SETTINGS);
  let lastSavedSettings = cloneSettings(DEFAULT_SETTINGS);
  const mutateSettings = async (mutator) => {
    const current = await storage.get(SETTINGS_KEY, undefined);
    const envelope = readSettingsEnvelope(current);
    const decision = mutator(cloneSettings(envelope.settings));
    if (!decision.next) return decision.result;
    const normalizedNext = normalizeSettings(cloneSettings(decision.next));
    const delta = diffKnownSettings(envelope.settings, normalizedNext);
    const payloadToStore =
      envelope.fromFuture && envelope.future
        ? applyKnownSettingsPatch(envelope.future, delta)
        : normalizedNext;
    await storage.set(SETTINGS_KEY, payloadToStore);
    if (decision.sync) {
      decision.sync(tabASettings, normalizedNext);
      decision.sync(lastSavedSettings, normalizedNext);
    }
    return decision.result;
  };
  const saveSettings = async () => {
    const normalized = normalizeSettings(cloneSettings(tabASettings));
    const patch = diffKnownSettings(lastSavedSettings, normalized);
    const current = await storage.get(SETTINGS_KEY, undefined);
    const envelope = readSettingsEnvelope(current);
    const nextPayload =
      envelope.fromFuture && envelope.future
        ? applyKnownSettingsPatch(envelope.future, patch)
        : normalizeSettings(applyKnownSettingsPatch(envelope.settings, patch));
    await storage.set(SETTINGS_KEY, nextPayload);
    lastSavedSettings = cloneSettings(normalized);
  };

  const ctxA = { settings: tabASettings, storage, saveSettings, mutateSettings };
  const added = await applyQuickMuteAddAtomic(ctxA, 'hide: text contains "spam"');
  assert.deepEqual(added, { ok: true, enabledFilter: true });
  assert.deepEqual(backing.get(SETTINGS_KEY).futureExperimentFlag, { keepMe: true });

  // Tab B concurrently adds another rule to storage.
  const storedAfterA = structuredClone(backing.get(SETTINGS_KEY));
  storedAfterA.filter.rules.push('hide: text contains "from-tab-b"');
  backing.set(SETTINGS_KEY, storedAfterA);

  // Tab A now toggles an unrelated setting and saves: Tab B's rule must NOT be overwritten.
  tabASettings.appearance.denseMode = true;
  await saveSettings();
  assert.deepEqual(backing.get(SETTINGS_KEY).filter.rules, [
    'hide: text contains "spam"',
    'hide: text contains "from-tab-b"'
  ]);
  assert.deepEqual(backing.get(SETTINGS_KEY).futureExperimentFlag, { keepMe: true });

  // Rule import and Undo also preserve fromFuture keys.
  const imported = await applyFilterRuleImportAtomic(ctxA, 'hide: text contains "imported"', "add");
  assert.equal(imported.errors.length, 0);
  assert.deepEqual(backing.get(SETTINGS_KEY).futureExperimentFlag, { keepMe: true });
  assert.ok(backing.get(SETTINGS_KEY).filter.rules.includes('hide: text contains "imported"'));

  await applyQuickMuteUndoAtomic(ctxA, 'hide: text contains "spam"', true);
  assert.deepEqual(backing.get(SETTINGS_KEY).futureExperimentFlag, { keepMe: true });
  assert.equal(backing.get(SETTINGS_KEY).filter.rules.includes('hide: text contains "spam"'), false);
  assert.equal(backing.get(SETTINGS_KEY).filter.enabled, true);
});

test("ZIP, Static Archive, and media capture refuse active HTML/SVG/JS extensions and MIME types", async () => {
  const { prepareExportPackage } = await importSourceModule("src/features/export/assets.ts");
  const { buildStaticArchive } = await importSourceModule("src/features/export/static-archive.ts");
  const { captureExportRecordMedia } = await importSourceModule("src/features/media/downloader.ts");

  const hostileRecord = {
    tweetId: "1900000000000000902",
    author: "Alice",
    handle: "alice",
    text: "Hostile media test",
    createdAt: "2026-12-20T00:00:00.000Z",
    permalink: "https://x.com/alice/status/1900000000000000902",
    capturedAt: "2026-12-20T00:00:00.000Z",
    source: "graphql",
    audience: "public",
    media: [
      {
        kind: "photo",
        url: "https://pbs.twimg.com/media/payload.html",
        type: "text/html",
        bytes: new TextEncoder().encode("<script>alert(1)</script>"),
        byteLength: 25,
        captureStatus: "captured-bytes"
      },
      {
        kind: "photo",
        url: "https://pbs.twimg.com/media/vector.svg",
        type: "image/svg+xml",
        bytes: new TextEncoder().encode("<svg onload=alert(1)/>"),
        byteLength: 22,
        captureStatus: "captured-bytes"
      }
    ]
  };

  const pkg = prepareExportPackage([hostileRecord], "media");
  for (const asset of pkg.assets) {
    assert.equal(/\.(?:html|svg|xml|js)$/i.test(asset.path), false, `unsafe extension in ZIP asset: ${asset.path}`);
    assert.equal(asset.contentType, "application/octet-stream");
  }

  const staticEntries = buildStaticArchive([hostileRecord], { generatedAt: new Date("2026-12-20T00:00:00.000Z") });
  for (const entry of staticEntries) {
    if (entry.filename.startsWith("media/")) {
      assert.equal(/\.(?:html|svg|xml|js)$/i.test(entry.filename), false, `unsafe static media: ${entry.filename}`);
    }
  }

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response("<html>interstitial</html>", {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" }
    });
  try {
    const captured = await captureExportRecordMedia({
      ...hostileRecord,
      media: [{ kind: "photo", url: "https://pbs.twimg.com/media/pic.jpg", type: "jpg" }]
    });
    assert.equal(captured.media[0].type, "application/octet-stream");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("buildMediaHistoryExportArtifacts neutralizes spreadsheet formula injection in CSV", async () => {
  const { buildMediaHistoryExportArtifacts } = await importSourceModule("src/features/media/history.ts");
  const artifacts = buildMediaHistoryExportArtifacts({
    entries: [
      {
        identityHash: "a".repeat(64),
        at: "2026-12-20T00:00:00.000Z",
        quality: {
          label: "original",
          width: 100,
          height: 100,
          bitrate: null,
          mime: "=HYPERLINK(\"https://evil.example\",\"click\")",
          codec: "+cmd|'/C calc'!A0",
          codecSource: null,
          playbackProven: false
        }
      }
    ],
    matches: { exact: 0, sameAsset: 0, visual: 0 },
    lastMatch: null
  });
  const csv = artifacts.find((entry) => entry.filename.endsWith(".csv"));
  assert.ok(csv, "CSV artifact should be generated");
  const csvText = new TextDecoder().decode(csv.data);
  assert.ok(csvText.includes("'=HYPERLINK("), "CSV mime starting with = must be neutralized");
  assert.ok(csvText.includes("'+cmd|"), "CSV codec starting with + must be neutralized");
});

test("crosspost attachment validation blocks trailing-dot FQDN loopback and first-party hosts", async () => {
  const { crosspost } = await importSourceModule("src/features/integrations/crosspost.ts");
  const { cloneSettings, DEFAULT_SETTINGS } = await importSourceModule("src/platform/settings.ts");
  const fetched = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    fetched.push(String(url));
    return new Response("unexpected", { status: 200 });
  };
  try {
    const integrations = cloneSettings(DEFAULT_SETTINGS).integrations;
    integrations.mastodon = {
      enabled: true,
      instance: "https://mastodon.example",
      token: "tok",
      visibility: "public"
    };
    integrations.bluesky = { ...integrations.bluesky, enabled: true, service: "https://bsky.example", handle: "me.example", appPassword: "tok" };
    for (const blockedUrl of [
      "https://localhost./img.png",
      "https://x.com./img.png",
      "https://api.x.com./img.png",
      "https://twitter.com./img.png",
      "https://printer.local./img.png"
    ]) {
      for (const target of ["mastodon", "bluesky"]) {
        const result = await crosspost(integrations, {
          target,
          text: "hello",
          attachment: { url: blockedUrl, kind: "photo" }
        });
        assert.equal(result.ok, false, `expected ${blockedUrl} to be rejected`);
        assert.match(result.error ?? "", /host is not allowed/i);
      }
    }
    assert.equal(fetched.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("CatchUpStore.clear() prevents queued flush() from resurrecting cleared records", async () => {
  const { CatchUpStore, CATCH_UP_KEY } = await importSourceModule("src/features/filtering/catch-up.ts");
  const backing = new Map();
  let releaseFirstGet;
  let blockFirstGet = true;
  const storage = {
    async get(key, fallback) {
      if (blockFirstGet && key === CATCH_UP_KEY) {
        blockFirstGet = false;
        await new Promise((resolve) => { releaseFirstGet = resolve; });
      }
      return backing.has(key) ? structuredClone(backing.get(key)) : fallback;
    },
    async set(key, value) { backing.set(key, structuredClone(value)); },
    async remove(key) { backing.delete(key); },
    async clear() { backing.clear(); }
  };

  const store = new CatchUpStore(storage);
  store.upsert({
    tweetId: "1900000000000000904",
    handle: "alice",
    displayName: "Alice",
    text: "Should stay cleared",
    permalink: "https://x.com/alice/status/1900000000000000904",
    articleUrl: null,
    capturedAt: new Date().toISOString(),
    seenAt: Date.now(),
    surface: "home",
    category: "all",
    filterReason: null,
    media: [],
    metrics: { replies: 0, reposts: 0, likes: 0, views: 0 }
  });
  store.flush(Date.now());
  await new Promise((resolve) => setTimeout(resolve, 10));
  const clearing = store.clear();
  releaseFirstGet?.();
  await clearing;
  await store.settled();

  const stored = backing.get(CATCH_UP_KEY);
  assert.deepEqual(stored?.entries ?? [], []);
});

test("yt-dlp helper sanitizes % templates, rejects Windows reserved names, caps concurrency, and kills children on close", async () => {
  assert.equal(helperTool.safeFilename("alice_123.%(ext)s"), "alice_123.%(ext)s");
  assert.equal(helperTool.safeFilename("alice_%(title)s_123.%(ext)s"), "alice__(title)s_123.%(ext)s");
  assert.equal(helperTool.safeFilename("CON.%(ext)s"), null);
  assert.equal(helperTool.safeFilename("NUL.mp4"), null);
  assert.equal(helperTool.safeFilename("sub/PRN.mp4"), null);

  const spawned = [];
  const token = "audit-helper-secret-token-0123456789";
  const helper = helperTool.createYtDlpHelper({
    token,
    port: 0,
    spawnProcess() {
      const child = new EventEmitter();
      child.stderr = new EventEmitter();
      child.killed = false;
      child.kill = () => { child.killed = true; };
      spawned.push(child);
      return child;
    }
  });
  const addr = await helper.listen();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const req = {
    manifestUrl: "https://video.twimg.com/ext_tw_video/1/pl/manifest.m3u8",
    filename: "alice_123.%(ext)s",
    formatPolicy: helperTool.FORMAT_POLICY
  };
  try {
    for (let i = 0; i < 4; i += 1) {
      const res = await fetch(`${baseUrl}/v1/jobs`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(req)
      });
      assert.equal(res.status, 202);
    }
    const fifth = await fetch(`${baseUrl}/v1/jobs`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(req)
    });
    assert.equal(fifth.status, 429);
    // Each job creates its output folder before it starts yt-dlp, so the last start can trail its 202.
    for (let tries = 0; spawned.length < 4 && tries < 500; tries += 1) {
      await new Promise((resolve) => { setTimeout(resolve, 10); });
    }
  } finally {
    await helper.close();
  }
  assert.equal(spawned.length, 4);
  assert.ok(spawned.every((child) => child.killed), "helper.close() must terminate active child processes");
});

test("MediaMetadataCache does not leak repostTweetId into nested quoted_status_result", async () => {
  const { MediaMetadataCache } = await importSourceModule("src/platform/media-metadata.ts");
  const cache = new MediaMetadataCache();
  cache.ingest({
    url: "https://api.x.com/graphql/q1/HomeTimeline",
    operation: "HomeTimeline",
    status: 200,
    bytes: 500,
    at: "2026-12-21T00:00:00.000Z",
    body: JSON.stringify({
      data: {
        entry: {
          rest_id: "1900000000000000910",
          legacy: {
            retweeted_status_result: {
              result: {
                rest_id: "1900000000000000911",
                core: { user_results: { result: { rest_id: "5001", legacy: { screen_name: "orig_author" } } } },
                legacy: {
                  extended_entities: {
                    media: [
                      {
                        id_str: "91101",
                        type: "photo",
                        media_url_https: "https://pbs.twimg.com/media/AviaryFixtureOrig.jpg"
                      }
                    ]
                  }
                },
                quoted_status_result: {
                  result: {
                    rest_id: "1900000000000000912",
                    core: { user_results: { result: { rest_id: "5002", legacy: { screen_name: "quoted_author" } } } },
                    legacy: {
                      extended_entities: {
                        media: [
                          {
                            id_str: "91201",
                            type: "photo",
                            media_url_https: "https://pbs.twimg.com/media/AviaryFixtureQuoted.jpg"
                          }
                        ]
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    })
  });

  const repostLookup = cache.find("1900000000000000910", null, null, true);
  assert.ok(repostLookup, "repost lookup should resolve uniquely to original tweet media");
  assert.equal(repostLookup.tweetId, "1900000000000000911");
  assert.equal(repostLookup.authorHandle, "orig_author");

  const quotedLookup = cache.find("1900000000000000912", null, null, true);
  assert.ok(quotedLookup);
  assert.equal(quotedLookup.repostTweetId ?? null, null);
});

test("parseCapturedBookmarks ignores quoted_status_result so quoted tweets are not mirrored as bookmarks", async () => {
  const { parseCapturedBookmarks } = await importSourceModule("src/features/library/bookmark-capture.ts");
  const bookmarks = parseCapturedBookmarks(
    JSON.stringify({
      data: {
        bookmark_timeline_v2: {
          timeline: {
            instructions: [
              {
                entries: [
                  {
                    content: {
                      itemContent: {
                        tweet_results: {
                          result: {
                            rest_id: "1900000000000000920",
                            core: { user_results: { result: { legacy: { screen_name: "saved_author" } } } },
                            legacy: { full_text: "Bookmarked post" },
                            quoted_status_result: {
                              result: {
                                rest_id: "1900000000000000921",
                                core: { user_results: { result: { legacy: { screen_name: "quoted_author" } } } },
                                legacy: { full_text: "Quoted post that was NOT bookmarked" }
                              }
                            }
                          }
                        }
                      }
                    }
                  }
                ]
              }
            ]
          }
        }
      }
    }),
    "Bookmarks",
    "2026-12-21T00:00:00.000Z"
  );
  assert.deepEqual(
    bookmarks.map((item) => item.tweetId),
    ["1900000000000000920"]
  );
});

test("ArchiveImportJobStore rolls back cleanly when persist fails during staging", async () => {
  const { ArchiveImportJobStore, ARCHIVE_IMPORT_JOBS_KEY } = await importSourceModule(
    "src/features/library/archive-import-jobs.ts"
  );
  const backing = new Map();
  const storage = {
    async get(key, fallback) { return backing.has(key) ? structuredClone(backing.get(key)) : fallback; },
    async set(key, value) {
      if (key === ARCHIVE_IMPORT_JOBS_KEY) {
        throw new Error("QuotaExceededError");
      }
      backing.set(key, structuredClone(value));
    },
    async remove(key) { backing.delete(key); },
    async clear() { backing.clear(); }
  };

  const store = new ArchiveImportJobStore(storage);
  await assert.rejects(
    () => store.start("archive.zip", new TextEncoder().encode("PK\x05\x06" + "\0".repeat(18)), "zip"),
    /QuotaExceededError/
  );
  assert.deepEqual(store.list(), []);
  assert.equal(backing.size, 0, "staged source manifest and chunks must be released on persist failure");
});

test("accountCleanupSleep removes its abort listener when the timer completes normally", async () => {
  const { accountCleanupSleep } = await importSourceModule("src/features/account-cleanup/dom.ts");
  let addCalls = 0;
  let removeCalls = 0;
  const fakeSignal = {
    aborted: false,
    addEventListener(_type, _fn) { addCalls += 1; },
    removeEventListener(_type, _fn) { removeCalls += 1; }
  };
  await accountCleanupSleep(5, fakeSignal);
  assert.equal(addCalls, 1);
  assert.equal(removeCalls, 1);
});

test("handleFromProfileHref resolves absolute URLs and filters reserved X paths", async () => {
  const { handleFromProfileHref } = await importSourceModule("src/platform/handles.ts");
  assert.equal(handleFromProfileHref("/Alice_99", { lowercase: false }), "Alice_99");
  assert.equal(handleFromProfileHref("https://x.com/Bob_123/status/1900000000000000930"), "bob_123");
  assert.equal(handleFromProfileHref("/i/bookmarks"), null);
  assert.equal(handleFromProfileHref("/home"), null);
  assert.equal(handleFromProfileHref("/intent/user?screen_name=alice"), null);
});

test("Standalone HTML snapshot localizes all UI copy in non-English/RTL locales, omits bare @ on missing handles, and inlines video/audio", async () => {
  const { formatStandaloneHtmlSnapshot } = await importSourceModule("src/features/export/formatters.ts");

  const record = {
    tweetId: "1900000000000000940",
    author: null,
    displayName: null,
    handle: null,
    text: "Line 1\nLine 2",
    createdAt: "2026-12-21T00:00:00.000Z",
    permalink: "https://x.com/i/status/1900000000000000940",
    capturedAt: "2026-12-21T00:00:00.000Z",
    source: "graphql",
    audience: "public",
    media: [
      {
        kind: "video",
        url: "https://video.twimg.com/ext_tw_video/1/vid.mp4",
        type: "video/mp4",
        bytes: new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]),
        byteLength: 8,
        captureStatus: "captured-bytes"
      },
      {
        kind: "audio",
        url: "https://video.twimg.com/ext_tw_video/1/aud.mp3",
        type: "audio/mpeg",
        bytes: new Uint8Array([73, 68, 51, 3]),
        byteLength: 4,
        captureStatus: "captured-bytes"
      }
    ]
  };

  const de = formatStandaloneHtmlSnapshot([record], { locale: "de", generatedAt: new Date("2026-12-21T00:00:00.000Z") });
  const deHtml = new TextDecoder().decode(de.artifact.data);
  assert.ok(deHtml.includes('lang="de" dir="ltr"'));
  assert.ok(deHtml.includes("Aviary-Momentaufnahme"));
  assert.ok(deHtml.includes("Unbekannt"));
  assert.equal(deHtml.includes('<span class="handle">@</span>'), false, "must not emit a bare @ handle");
  assert.ok(deHtml.includes('<video controls preload="metadata" src="data:video/mp4;base64,'));
  assert.ok(deHtml.includes('<audio controls preload="metadata" src="data:audio/mpeg;base64,'));

  const ar = formatStandaloneHtmlSnapshot([record], { locale: "ar", generatedAt: new Date("2026-12-21T00:00:00.000Z") });
  const arHtml = new TextDecoder().decode(ar.artifact.data);
  assert.ok(arHtml.includes('lang="ar" dir="rtl"'));
  assert.ok(arHtml.includes("لقطة Aviary"));
});

test("Static Archive preserves line breaks and Export Viewer constrains video/audio width", async () => {
  const { buildStaticArchive } = await importSourceModule("src/features/export/static-archive.ts");
  const { buildExportViewer } = await importSourceModule("src/features/export/viewer.ts");

  const entries = buildStaticArchive(
    [
      {
        tweetId: "1900000000000000941",
        handle: "alice",
        text: "First paragraph\n\nSecond paragraph",
        createdAt: "2026-12-21T00:00:00.000Z",
        capturedAt: "2026-12-21T00:00:00.000Z",
        permalink: "https://x.com/alice/status/1900000000000000941",
        source: "graphql",
        audience: "public",
        media: []
      }
    ],
    { generatedAt: new Date("2026-12-21T00:00:00.000Z") }
  );
  const postEntry = entries.find((entry) => entry.filename.startsWith("posts/"));
  assert.ok(postEntry);
  const postHtml = new TextDecoder().decode(postEntry.data);
  assert.ok(postHtml.includes("white-space: pre-wrap; overflow-wrap: anywhere;"));
  assert.ok(postHtml.includes("@media (forced-colors: active)"));

  const viewerHtml = new TextDecoder().decode(buildExportViewer([]));
  assert.ok(viewerHtml.includes(".media-item video, .media-item audio { max-width: 100%; height: auto;"));
});

test("exportStandaloneHtmlSnapshot strips excluded attributed media before fetching bytes", async () => {
  const { exportStandaloneHtmlSnapshot, exportFeature, getCheckpointStore } = await importSourceModule(
    "src/features/export/export-feature.ts"
  );
  const { cloneSettings, DEFAULT_SETTINGS } = await importSourceModule("src/platform/settings.ts");

  class FakeElement {
    parentElement = null;
    textContent = "";
    hasAttribute() { return false; }
    getAttribute() { return null; }
    closest() { return null; }
    matches() { return false; }
    contains() { return false; }
    querySelector() { return null; }
    querySelectorAll() { return []; }
  }
  class FakeAnchor extends FakeElement {
    getAttribute(name) {
      return name === "href" ? "/alice/status/1900000000000000950" : null;
    }
    querySelector(selector) {
      if (selector === "time") return fakeTime;
      return null;
    }
  }
  class FakeTime extends FakeElement {
    getAttribute(name) {
      return name === "datetime" ? "2026-12-21T00:00:00.000Z" : null;
    }
    closest(selector) {
      return selector === "a" || selector.startsWith("a[") ? statusLink : null;
    }
  }
  const statusLink = new FakeAnchor();
  const fakeTime = new FakeTime();
  const fakeUserName = Object.assign(new FakeElement(), { textContent: "Alice@alice" });
  const fakeTweetText = Object.assign(new FakeElement(), { textContent: "Public post quoting a protected photo" });
  class FakeArticle extends FakeElement {
    querySelector(selector) {
      if (selector.includes('a[href*="/status/"]')) return statusLink;
      if (selector === '[data-testid="User-Name"]') return fakeUserName;
      if (selector === '[data-testid="tweetText"]') return fakeTweetText;
      if (selector === "time") return fakeTime;
      return null;
    }
    querySelectorAll(selector) {
      if (selector.includes('a[href*="/status/"]')) return [statusLink];
      if (selector === "time" || selector === "a time") return [fakeTime];
      return [];
    }
  }
  const fakeArticle = new FakeArticle();
  const prevDocument = globalThis.document;
  const prevLocation = globalThis.location;
  const prevElement = globalThis.Element;
  const prevAnchor = globalThis.HTMLAnchorElement;
  globalThis.Element = FakeElement;
  globalThis.HTMLAnchorElement = FakeAnchor;
  globalThis.document = {
    getElementById() { return null; },
    querySelectorAll(selector) {
      if (selector.includes('article[data-testid="tweet"]') || selector === "article") return [fakeArticle];
      return [];
    }
  };
  Object.defineProperty(globalThis, "location", {
    value: { origin: "https://x.com", href: "https://x.com/alice/status/1900000000000000950", pathname: "/alice/status/1900000000000000950" },
    configurable: true
  });

  const backing = new Map();
  const storage = {
    async get(key, fallback) {
      return backing.has(key) ? structuredClone(backing.get(key)) : fallback;
    },
    async set(key, value) { backing.set(key, structuredClone(value)); },
    async remove(key) { backing.delete(key); },
    async clear() { backing.clear(); }
  };

  const fetchedUrls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    fetchedUrls.push(String(url));
    return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), {
      status: 200,
      headers: { "content-type": "image/jpeg" }
    });
  };

  const settings = cloneSettings(DEFAULT_SETTINGS);
  settings.export.captureMediaBytes = true;
  settings.export.includeProtected = false;
  settings.export.includeUnknown = false;

  const ctx = {
    settings,
    storage,
    route: { surface: "status", href: "https://x.com/alice/status/1900000000000000950", path: "/alice/status/1900000000000000950" },
    diagnostics: { info() {}, warn() {}, error() {} },
    auditLog: { async record() {} }
  };

  try {
    await exportFeature.init(ctx);
    const store = getCheckpointStore();
    await store.start("job-f451-attr", "status", ["json"], false);
    await store.append("job-f451-attr", [
      {
        tweetId: "1900000000000000950",
        displayName: "Alice",
        handle: "alice",
        text: "Public post quoting a protected photo",
        createdAt: "2026-12-21T00:00:00.000Z",
        permalink: "https://x.com/alice/status/1900000000000000950",
        capturedAt: "2026-12-21T00:00:00.000Z",
        surface: "status",
        audience: "public",
        media: [
          {
            kind: "photo",
            url: "https://pbs.twimg.com/media/public-own.jpg",
            type: "image/jpeg"
          },
          {
            kind: "photo",
            url: "https://pbs.twimg.com/media/protected-quote.jpg",
            type: "image/jpeg",
            attribution: {
              role: "quoted",
              handle: "locked_user",
              audience: "protected"
            }
          }
        ]
      }
    ]);

    const result = await exportStandaloneHtmlSnapshot(ctx);
    assert.equal(result.includedRecords, 1);
    assert.equal(result.inlinedMedia, 1);
    assert.equal(result.omittedMedia, 1);
    assert.deepEqual(fetchedUrls, ["https://pbs.twimg.com/media/public-own.jpg"]);
    assert.equal(
      fetchedUrls.some((url) => url.includes("protected-quote")),
      false,
      "excluded attributed media must never trigger a fetch"
    );
  } finally {
    await exportFeature.destroy?.(ctx);
    globalThis.fetch = originalFetch;
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
    if (prevElement === undefined) delete globalThis.Element;
    else globalThis.Element = prevElement;
    if (prevAnchor === undefined) delete globalThis.HTMLAnchorElement;
    else globalThis.HTMLAnchorElement = prevAnchor;
    if (prevLocation === undefined) delete globalThis.location;
    else Object.defineProperty(globalThis, "location", { value: prevLocation, configurable: true });
  }
});

test("Bluesky video crosspost ignores unsafe didDoc serviceEndpoint and attaches video only to thread root", async () => {
  const { crosspost } = await importSourceModule("src/features/integrations/crosspost.ts");
  const { cloneSettings, DEFAULT_SETTINGS } = await importSourceModule("src/platform/settings.ts");

  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const href = String(url);
    const method = init?.method ?? "GET";
    let bodyJson = null;
    if (typeof init?.body === "string") {
      try { bodyJson = JSON.parse(init.body); } catch { bodyJson = null; }
    }
    calls.push({ href, method, bodyJson });

    if (href.endsWith("/xrpc/com.atproto.server.createSession")) {
      return new Response(JSON.stringify({
        did: "did:plc:alice123",
        accessJwt: "jwt-session",
        didDoc: {
          service: [
            {
              id: "#atproto_pds",
              type: "AtprotoPersonalDataServer",
              serviceEndpoint: "http://127.0.0.1:8080/evil"
            }
          ]
        }
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (href.startsWith("https://video.twimg.com/")) {
      return new Response(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]), {
        status: 200,
        headers: { "content-type": "video/mp4" }
      });
    }
    if (href.includes("/xrpc/com.atproto.server.getServiceAuth")) {
      return new Response(JSON.stringify({ token: "svc-jwt" }), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    }
    if (href.startsWith("https://video.bsky.app/xrpc/app.bsky.video.uploadVideo")) {
      return new Response(JSON.stringify({
        jobStatus: {
          jobId: "job-1",
          state: "JOB_STATE_COMPLETED",
          blob: { $type: "blob", ref: { $link: "bafkreivideo" }, mimeType: "video/mp4", size: 8 }
        }
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (href.endsWith("/xrpc/com.atproto.repo.createRecord")) {
      const idx = calls.filter((c) => c.href.endsWith("/xrpc/com.atproto.repo.createRecord")).length;
      return new Response(JSON.stringify({ uri: `at://did:plc:alice123/app.bsky.feed.post/${idx}`, cid: `cid-${idx}` }), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    }
    throw new Error(`Unexpected fetch: ${href}`);
  };

  try {
    const integrations = cloneSettings(DEFAULT_SETTINGS).integrations;
    integrations.bluesky = {
      enabled: true,
      service: "https://bsky.social",
      handle: "alice.bsky.social",
      appPassword: "app-password"
    };
    const result = await crosspost(integrations, {
      target: "bluesky",
      text: "First thread post\n\nSecond thread post",
      asThread: true,
      attachment: {
        url: "https://video.twimg.com/ext_tw_video/1/vid.mp4",
        filename: "clip.mp4",
        kind: "video"
      }
    });
    assert.equal(result.ok, true, result.error);

    const authCall = calls.find((c) => c.href.includes("getServiceAuth"));
    assert.ok(authCall, "must request service auth");
    assert.ok(
      authCall.href.includes(encodeURIComponent("did:web:bsky.social")),
      `unsafe didDoc serviceEndpoint must fall back to did:web:bsky.social, got ${authCall.href}`
    );

    const posts = calls.filter((c) => c.href.endsWith("/xrpc/com.atproto.repo.createRecord"));
    assert.equal(posts.length, 2);
    assert.equal(posts[0].bodyJson.record.embed?.$type, "app.bsky.embed.video");
    assert.equal(posts[1].bodyJson.record.embed, undefined, "video must attach only to the root post");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("OfflineQueryIndex pre-tokenized quoted phrases match accurately across repeated queries", async () => {
  const { OfflineQueryIndex } = await importSourceModule("src/features/library/query-model.ts");
  const index = new OfflineQueryIndex();
  index.rebuild([
    {
      id: "1",
      collection: "posts",
      account: "alice",
      text: "TanStack Router SSR hydration support landed today",
      tags: [],
      folder: null,
      capturedAt: "2026-12-21T00:00:00.000Z",
      mediaCount: 0
    },
    {
      id: "2",
      collection: "posts",
      account: "bob",
      text: "Router hydration TanStack order is reversed here",
      tags: [],
      folder: null,
      capturedAt: "2026-12-21T00:01:00.000Z",
      mediaCount: 0
    }
  ]);

  const exact = index.search('"TanStack Router"');
  assert.deepEqual(exact.map((hit) => hit.document.id), ["1"]);
  const repeated = index.search('"SSR hydration"');
  assert.deepEqual(repeated.map((hit) => hit.document.id), ["1"]);
});

test("TTML captions keep .ttml extension and application/ttml+xml MIME while active XML/SVG/HTML remain blocked", async () => {
  const { isActiveDocumentMime } = await importSourceModule("src/features/export/text-safety.ts");
  const { prepareExportPackage } = await importSourceModule("src/features/export/assets.ts");

  assert.equal(isActiveDocumentMime("application/ttml+xml"), false);
  assert.equal(isActiveDocumentMime("application/ttml+xml; charset=utf-8"), false);
  assert.equal(isActiveDocumentMime("image/svg+xml"), true);
  assert.equal(isActiveDocumentMime("application/xhtml+xml"), true);
  assert.equal(isActiveDocumentMime("application/xml"), true);

  const pkg = prepareExportPackage([
    {
      tweetId: "1900000000000000960",
      handle: "alice",
      text: "Captioned video",
      createdAt: "2026-12-21T00:00:00.000Z",
      capturedAt: "2026-12-21T00:00:00.000Z",
      permalink: "https://x.com/alice/status/1900000000000000960",
      surface: "status",
      audience: "public",
      media: [
        {
          kind: "subtitle",
          url: "https://video.twimg.com/ext_tw_video/1/subtitles/en.ttml",
          type: "application/ttml+xml",
          bytes: new TextEncoder().encode("<tt xmlns=\"http://www.w3.org/ns/ttml\"></tt>"),
          byteLength: 42,
          captureStatus: "captured-bytes"
        }
      ]
    }
  ], "media");
  assert.equal(pkg.assets.length, 1);
  assert.ok(pkg.assets[0].path.endsWith(".ttml"), `expected .ttml, got ${pkg.assets[0].path}`);
  assert.equal(pkg.assets[0].contentType, "application/ttml+xml");
});

test("isStatusPageMissing distinguishes live focal post beside parent tombstone from missing focal post in thread", async () => {
  const { isStatusPageMissing } = await importSourceModule("src/features/account-cleanup/dom.ts");

  class MockEl {
    parentElement = null;
    constructor(opts = {}) {
      this.attrs = opts.attrs ?? {};
      this.textContent = opts.text ?? "";
      this.children = opts.children ?? [];
      for (const child of this.children) child.parentElement = this;
    }
    hasAttribute(name) { return name in this.attrs; }
    getAttribute(name) { return this.attrs[name] ?? null; }
    matches(sel) {
      if (sel === 'article[data-testid="tweet"]' || sel === "article") return this.attrs["data-testid"] === "tweet";
      if (sel === '[data-testid="cellInnerDiv"]') return this.attrs["data-testid"] === "cellInnerDiv";
      if (sel === '[data-testid="emptyState"]') return this.attrs["data-testid"] === "emptyState";
      if (sel.includes('a[href*="/status/"]')) return typeof this.attrs.href === "string" && this.attrs.href.includes("/status/");
      return false;
    }
    closest(sel) {
      if (this.matches(sel)) return this;
      let cur = this.parentElement;
      while (cur) {
        if (cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentElement;
      }
      return false;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const child of node.children) {
          if (child.matches(sel)) out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
  }

  const focalLink = new MockEl({ attrs: { href: "/alice/status/1900000000000000970" } });
  const focalArticle = new MockEl({ attrs: { "data-testid": "tweet" }, children: [focalLink] });
  const liveCell = new MockEl({ attrs: { "data-testid": "cellInnerDiv" }, children: [focalArticle] });
  const tombstoneCell = new MockEl({
    attrs: { "data-testid": "cellInnerDiv" },
    text: "This Post was deleted by the Post author."
  });
  const primary = new MockEl({
    attrs: { "data-testid": "primaryColumn" },
    children: [tombstoneCell, liveCell]
  });
  const doc = {
    querySelector(sel) {
      if (sel === '[data-testid="primaryColumn"]') return primary;
      return null;
    }
  };

  const prevAnchor = globalThis.HTMLAnchorElement;
  globalThis.HTMLAnchorElement = MockEl;
  try {
    // Focal post 1900000000000000970 IS rendered live beside a deleted parent tombstone -> NOT missing.
    assert.equal(isStatusPageMissing(doc, "1900000000000000970"), false);
    // Focal post 1900000000000000971 is NOT among rendered articles while a tombstone cell IS present -> missing.
    assert.equal(isStatusPageMissing(doc, "1900000000000000971"), true);
  } finally {
    if (prevAnchor === undefined) delete globalThis.HTMLAnchorElement;
    else globalThis.HTMLAnchorElement = prevAnchor;
  }
});
