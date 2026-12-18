import assert from "node:assert/strict";
import test from "node:test";

import { applyPreset, getPreset } from "../src/features/core/presets.ts";
import { runAiPrompt } from "../src/features/integrations/ai-provider.ts";
import { addUriToAria2, pingAria2Version } from "../src/features/integrations/aria2.ts";
import { crosspost } from "../src/features/integrations/crosspost.ts";
import {
  LocalOnlyError,
  resetLocalOnlyPolicy,
  setLocalOnlyPolicy
} from "../src/features/integrations/network-policy.ts";
import { SemanticIndex } from "../src/features/integrations/semantic-search.ts";
import { IntegrationUsageLedger } from "../src/features/integrations/usage.ts";
import {
  cloneSettings,
  DEFAULT_SETTINGS,
  isSafeCredentialedUrl,
  normalizeSettings,
  SETTINGS_SCHEMA_VERSION
} from "../src/platform/settings.ts";

function memoryStorage() {
  const map = new Map();
  return {
    map,
    async get(key, fallback) {
      return map.has(key) ? structuredClone(map.get(key)) : fallback;
    },
    async set(key, value) {
      map.set(key, structuredClone(value));
    },
    async remove(key) {
      map.delete(key);
    }
  };
}

test("explicit localOnly=true persists with enabled integrations on current schema while legacy unversioned upgrade still clears it (F384)", () => {
  const legacyUpgrade = normalizeSettings({
    privacy: { localOnly: true },
    integrations: { aria2: { enabled: true, endpoint: "http://127.0.0.1:6800" } }
  });
  assert.equal(legacyUpgrade.privacy.localOnly, false);

  const currentExplicit = normalizeSettings({
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    privacy: { localOnly: true },
    integrations: { aria2: { enabled: true, endpoint: "http://127.0.0.1:6800" } }
  });
  assert.equal(currentExplicit.privacy.localOnly, true);

  const currentOff = normalizeSettings({
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    privacy: { localOnly: false },
    integrations: { aria2: { enabled: true, endpoint: "http://127.0.0.1:6800" } }
  });
  assert.equal(currentOff.privacy.localOnly, false);
});

test("Quiet Reader preset enables suppressHoverPreviews to match its highlight claim (F389)", () => {
  const preset = getPreset("quiet-reader");
  assert.ok(preset);
  const applied = applyPreset(cloneSettings(DEFAULT_SETTINGS), preset);
  assert.equal(applied.layout.suppressHoverPreviews, true);
  assert.equal(applied.layout.hideRightSidebar, true);
  assert.equal(applied.appearance.theme, "dim");
  assert.equal(applied.appearance.hideCounts, true);
});

test("non-loopback plaintext http:// credential URLs are rejected by normalizer and all four integration clients (F411)", async () => {
  assert.equal(isSafeCredentialedUrl("https://api.example.com/v1"), true);
  assert.equal(isSafeCredentialedUrl("http://127.0.0.1:6800"), true);
  assert.equal(isSafeCredentialedUrl("http://localhost:6800"), true);
  assert.equal(isSafeCredentialedUrl("http://[::1]:6800"), true);
  assert.equal(isSafeCredentialedUrl("http://example.com/rpc"), false);

  const normalized = normalizeSettings({
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    integrations: {
      aria2: { enabled: true, endpoint: "http://evil.example.com:6800" },
      bluesky: { enabled: true, service: "http://evil.example.com" },
      mastodon: { enabled: true, instance: "http://evil.example.com" },
      ai: { enabled: true, endpoint: "http://evil.example.com/v1" },
      semanticSearch: { enabled: true, endpoint: "http://evil.example.com/v1/embeddings" }
    }
  });
  assert.equal(normalized.integrations.aria2.endpoint, DEFAULT_SETTINGS.integrations.aria2.endpoint);
  assert.equal(normalized.integrations.bluesky.service, DEFAULT_SETTINGS.integrations.bluesky.service);
  assert.equal(normalized.integrations.mastodon.instance, DEFAULT_SETTINGS.integrations.mastodon.instance);
  assert.equal(normalized.integrations.ai.endpoint, DEFAULT_SETTINGS.integrations.ai.endpoint);
  assert.equal(
    normalized.integrations.semanticSearch.endpoint,
    DEFAULT_SETTINGS.integrations.semanticSearch.endpoint
  );

  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => {
    throw new Error("fetch must not be called for non-loopback http:// endpoints");
  };
  setLocalOnlyPolicy(() => false);
  try {
    const aria = await addUriToAria2(
      { enabled: true, endpoint: "http://evil.example.com:6800", secret: "s", minBytes: 1_000_000 },
      { url: "https://x.com/img.jpg", filename: "img.jpg" }
    );
    assert.equal(aria.ok, false);
    assert.match(aria.error ?? "", /HTTPS/i);

    const ping = await pingAria2Version({
      enabled: true,
      endpoint: "http://evil.example.com:6800",
      secret: "s",
      minBytes: 1_000_000
    });
    assert.equal(ping.ok, false);

    const bsky = await crosspost(
      {
        ...cloneSettings(DEFAULT_SETTINGS).integrations,
        bluesky: { enabled: true, service: "http://evil.example.com", handle: "a", appPassword: "p" }
      },
      { target: "bluesky", text: "hi" }
    );
    assert.equal(bsky.ok, false);
    assert.match(bsky.error ?? "", /HTTPS/i);

    const masto = await crosspost(
      {
        ...cloneSettings(DEFAULT_SETTINGS).integrations,
        mastodon: { enabled: true, instance: "http://evil.example.com", token: "t", visibility: "public" }
      },
      { target: "mastodon", text: "hi" }
    );
    assert.equal(masto.ok, false);
    assert.match(masto.error ?? "", /HTTPS/i);

    const aiUsageStorage = memoryStorage();
    const aiUsage = new IntegrationUsageLedger(aiUsageStorage);
    const ai = await runAiPrompt(
      {
        ...cloneSettings(DEFAULT_SETTINGS).integrations.ai,
        enabled: true,
        provider: "openai-compatible",
        endpoint: "http://evil.example.com/v1/chat/completions",
        apiKey: "k",
        model: "m"
      },
      { prompt: "hello" },
      { usage: aiUsage }
    );
    assert.equal(ai.ok, false);
    assert.match(ai.error ?? "", /HTTPS/i);
    assert.equal(aiUsage.snapshot().ai.requests, 0, "rejected http:// AI endpoint must not consume usage quota");

    const anthropic = await runAiPrompt(
      {
        ...cloneSettings(DEFAULT_SETTINGS).integrations.ai,
        enabled: true,
        provider: "anthropic",
        endpoint: "http://evil.example.com/v1/messages",
        apiKey: "k",
        model: "m"
      },
      { prompt: "hello" },
      { usage: aiUsage }
    );
    assert.equal(anthropic.ok, false);
    assert.match(anthropic.error ?? "", /HTTPS/i);
    assert.equal(aiUsage.snapshot().ai.requests, 0);

    const semStorage = memoryStorage();
    const semIndex = new SemanticIndex(semStorage, aiUsage);
    const embedResult = await semIndex.embedAndIndex(
      {
        ...cloneSettings(DEFAULT_SETTINGS).integrations.semanticSearch,
        enabled: true,
        endpoint: "http://evil.example.com/v1/embeddings",
        apiKey: "k",
        model: "m"
      },
      [{ tweetId: "9", handle: "alice", text: "test" }]
    );
    assert.equal(embedResult.added, 0);
    assert.deepEqual(
      await semIndex.search(
        {
          ...cloneSettings(DEFAULT_SETTINGS).integrations.semanticSearch,
          enabled: true,
          endpoint: "http://evil.example.com/v1/embeddings",
          apiKey: "k",
          model: "m"
        },
        "test"
      ),
      []
    );
    assert.equal(aiUsage.snapshot().embedding.requests, 0);
  } finally {
    resetLocalOnlyPolicy();
    globalThis.fetch = originalFetch;
  }
});

test("SemanticIndex checks outbound policy before wiping entries or deducting daily usage quota (F402)", async () => {
  const storage = memoryStorage();
  const usage = new IntegrationUsageLedger(storage);
  const index = new SemanticIndex(storage, usage);
  await storage.set("aviary.semanticIndex.v1", {
    model: "old-model",
    entries: [
      {
        id: "1:existing",
        tweetId: "1",
        handle: "alice",
        text: "existing post",
        vector: [1, 0],
        embeddedAt: "2026-12-01T00:00:00.000Z"
      }
    ]
  });

  setLocalOnlyPolicy(() => true);
  try {
    await assert.rejects(
      () =>
        index.embedAndIndex(
          {
            ...cloneSettings(DEFAULT_SETTINGS).integrations.semanticSearch,
            enabled: true,
            endpoint: "https://api.example.com/v1/embeddings",
            apiKey: "k",
            model: "new-model"
          },
          [{ tweetId: "2", handle: "bob", text: "new post" }]
        ),
      LocalOnlyError
    );
    await assert.rejects(
      () =>
        index.search(
          {
            ...cloneSettings(DEFAULT_SETTINGS).integrations.semanticSearch,
            enabled: true,
            endpoint: "https://api.example.com/v1/embeddings",
            apiKey: "k",
            model: "old-model"
          },
          "query"
        ),
      LocalOnlyError
    );
  } finally {
    resetLocalOnlyPolicy();
  }

  assert.equal(index.size(), 1, "existing in-memory entries must remain intact on blocked model switch");
  assert.equal(usage.snapshot().embedding.requests, 0, "daily embedding quota must not be deducted when blocked");
  assert.equal(usage.snapshot().embedding.bytes, 0);
});
