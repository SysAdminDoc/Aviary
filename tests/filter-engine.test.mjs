import { importSourceModule } from "./helpers/source-import.mjs";
import assert from "node:assert/strict";
import { captureHtml } from "./helpers/synthetic-capture.mjs";
import { test } from "node:test";

test("compileFilters lowercases keywords, sanitizes regex flags, and seeds whitelist", async () => {
  const { compileFilters } = await importSourceModule("src/features/filtering/predicates.ts");
  const filters = compileFilters({
    keywords: ["  Crypto  ", "", "NFT"],
    regex: ["/foo/uy", "(unclosed", "bar"],
    whitelist: ["@Foo", "BAD HANDLE", "alpha_99"],
    premium: "dim",
    media: { photo: true, video: false, gif: true, other: true },
    generation: 7
  });

  assert.deepEqual(filters.keywords, ["crypto", "nft"]);
  assert.equal(filters.patterns.length, 2);
  assert.ok(filters.patterns[0].flags.includes("u"));
  assert.ok(filters.patterns.every((pattern) => pattern.flags.includes("i")));
  assert.ok(filters.whitelist.has("foo"));
  assert.ok(filters.whitelist.has("alpha_99"));
  assert.equal(filters.whitelist.has("bad handle"), false);
  assert.equal(filters.premium, "dim");
  assert.deepEqual(filters.media, { photo: true, video: false, gif: true });
  assert.equal(filters.generation, 7);
});

test("decide returns hide for keyword and regex hits, and the whitelist outranks both", async () => {
  const { compileFilters, decide } = await importSourceModule(
    "src/features/filtering/predicates.ts"
  );
  const filters = compileFilters({
    keywords: ["spam"],
    regex: ["/buy now/i"],
    whitelist: ["safe_user"],
    premium: "dim",
    media: { photo: false, video: true, gif: false },
    generation: 1
  });

  assert.equal(
    decide(
      { text: "Totally safe content", handle: "anyone", premium: false, media: emptyMedia() },
      filters
    ),
    "show"
  );
  assert.equal(
    decide(
      { text: "this is spam", handle: "anyone", premium: false, media: emptyMedia() },
      filters
    ),
    "hide"
  );
  assert.equal(
    decide(
      { text: "BUY NOW or else", handle: "anyone", premium: false, media: emptyMedia() },
      filters
    ),
    "hide"
  );
  assert.equal(
    decide(
      { text: "this is spam", handle: "safe_user", premium: true, media: { ...emptyMedia(), video: true } },
      filters
    ),
    "show"
  );

  // The media and verified predicates are structural: the stylesheet answers them, so a signal
  // carrying them must not move this decision. `filter-structural-css.test.mjs` proves the posts
  // are still hidden -- against computed style, which is the only place the outcome now exists.
  assert.equal(
    decide(
      { text: "ok", handle: "anyone", premium: false, media: { ...emptyMedia(), video: true } },
      filters
    ),
    "show"
  );
  assert.equal(
    decide({ text: "ok", handle: "anyone", premium: true, media: emptyMedia() }, filters),
    "show"
  );
});

test("the structural plan is what turns media and verified settings into rules", async () => {
  const { compileFilters, structuralFilterPlan } = await importSourceModule(
    "src/features/filtering/predicates.ts"
  );
  const plan = (media, premium) =>
    structuralFilterPlan(
      compileFilters({ keywords: [], regex: [], whitelist: [], premium, media, generation: 1 })
    );

  assert.deepEqual(plan({ photo: false, video: false, gif: false }, "off"), { hide: [], dim: [] });
  assert.deepEqual(plan({ photo: true, video: false, gif: false }, "off"), {
    hide: ["photo"],
    dim: []
  });
  // A GIF is a video player to X, so hiding video has always hidden GIFs too.
  assert.deepEqual(plan({ photo: false, video: true, gif: false }, "off"), {
    hide: ["video", "gif"],
    dim: []
  });
  assert.deepEqual(plan({ photo: false, video: false, gif: true }, "off"), {
    hide: ["gif"],
    dim: []
  });
  assert.deepEqual(plan({ photo: false, video: false, gif: false }, "hide"), {
    hide: ["premium"],
    dim: []
  });
  assert.deepEqual(plan({ photo: false, video: false, gif: false }, "dim"), {
    hide: [],
    dim: ["premium"]
  });
});

test("normalizeSettings keeps surfaces and selfRepost stable", async () => {
  const { DEFAULT_SETTINGS, normalizeSettings } = await importSourceModule(
    "src/platform/settings.ts"
  );

  const normalized = normalizeSettings({
    filter: {
      surfaces: ["home", "home", "lol", "status"],
      selfRepost: "dim"
    }
  });

  assert.deepEqual(normalized.filter.surfaces, ["home", "status"]);
  assert.equal(normalized.filter.selfRepost, "dim");

  const fallback = normalizeSettings({ filter: { surfaces: ["nope"] } });
  assert.deepEqual(fallback.filter.surfaces, DEFAULT_SETTINGS.filter.surfaces);
});

test("profile collection subroutes keep profile-scoped features active", async () => {
  const { readRoute } = await importSourceModule("src/platform/route.ts");
  for (const pathname of [
    "/alice",
    "/alice/",
    "/alice/followers",
    "/alice/following",
    "/alice/verified_followers",
    "/alice/with_replies",
    "/alice/media",
    "/alice/likes",
    "/alice/highlights",
    "/alice/articles"
  ]) {
    assert.equal(readRoute({ href: `https://x.com${pathname}`, pathname }).surface, "profile", pathname);
  }
  assert.equal(readRoute({ href: "https://x.com/alice/communities", pathname: "/alice/communities" }).surface, "unknown");
  // X's own pages have a profile's shape but no account behind them.
  for (const pathname of ["/explore", "/Explore/", "/tos", "/compose", "/i"]) {
    assert.equal(readRoute({ href: `https://x.com${pathname}`, pathname }).surface, "unknown", pathname);
  }
  for (const pathname of ["/messages", "/i/chat", "/i/chat/pin/recovery", "/i/chat/123-456"]) {
    assert.equal(readRoute({ href: `https://x.com${pathname}`, pathname }).surface, "messages", pathname);
  }
});

test("home fixture exposes verified, photo, and video markers required by the filter engine", async () => {
  const html = await captureHtml("home");

  assert.match(html, /data-testid="icon-verified"/);
  assert.match(html, /data-testid="tweetPhoto"/);
  assert.match(html, /data-testid="videoPlayer"|data-testid="videoComponent"/);
});

test("hideGrokReplies hides posts authored by @grok without hiding mentions of Grok", async () => {
  const { compileFilters, judge } = await importSourceModule(
    "src/features/filtering/predicates.ts"
  );
  const { DEFAULT_SETTINGS } = await importSourceModule("src/platform/settings.ts");
  const { applyPreset, getPreset } = await importSourceModule("src/features/core/presets.ts");

  assert.equal(DEFAULT_SETTINGS.filter.hideGrokReplies, false);
  const quiet = applyPreset(DEFAULT_SETTINGS, getPreset("quiet-reader"));
  assert.equal(quiet.filter.hideGrokReplies, true);

  const enabled = compileFilters({
    keywords: [],
    regex: [],
    whitelist: [],
    premium: "off",
    media: emptyMedia(),
    hideGrokReplies: true,
    generation: 1
  });

  assert.deepEqual(
    judge({ text: "Here is an AI answer", handle: "Grok", premium: true, media: emptyMedia() }, enabled),
    { action: "hide", cause: { kind: "grok" } }
  );
  assert.deepEqual(
    judge({ text: "I asked @grok about this", handle: "alice", premium: false, media: emptyMedia() }, enabled),
    { action: "show", cause: null }
  );

  const whitelisted = compileFilters({
    keywords: [],
    regex: [],
    whitelist: ["grok"],
    premium: "off",
    media: emptyMedia(),
    hideGrokReplies: true,
    generation: 2
  });
  assert.deepEqual(
    judge({ text: "Whitelisted", handle: "grok", premium: true, media: emptyMedia() }, whitelisted),
    { action: "show", cause: null }
  );
});

function emptyMedia() {
  return { photo: false, video: false, gif: false };
}
