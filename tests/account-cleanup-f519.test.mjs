import assert from "node:assert/strict";
import { test } from "node:test";
import { importSourceModule } from "./helpers/source-import.mjs";

const NOW = Date.parse("2027-01-01T12:00:00Z");

function metrics(overrides = {}) {
  return { createdAtMs: NOW - 400 * 86_400_000, likes: 0, reposts: 0, pinned: false, id: "1900000000000000050", text: "", ...overrides };
}

test("F519: with only matching set, a post whose text matches is selected and the others are kept", async () => {
  const { shouldKeepAccountCleanupTarget: keep } = await importSourceModule("src/features/account-cleanup/dom.ts");
  const { defaultAccountCleanupKeepRules } = await importSourceModule("src/features/account-cleanup/state.ts");
  const rules = { ...defaultAccountCleanupKeepRules(), textPattern: "Giveaway, free  stuff", textMatch: "only" };

  assert.equal(keep("posts", metrics({ text: "Huge GIVEAWAY today" }), rules, NOW), null, "a word matches in any case");
  assert.equal(keep("posts", metrics({ text: "free\nstuff for everyone" }), rules, NOW), null, "spacing inside a phrase doesn't matter");
  assert.equal(keep("posts", metrics({ text: "Lunch photos" }), rules, NOW), "text");
  assert.equal(keep("posts", metrics({ text: "" }), rules, NOW), "text", "a photo-only post doesn't match a word");
  assert.equal(keep("likes", metrics({ text: "Lunch photos" }), rules, NOW), "text", "the rule covers every category");
  assert.equal(keep("posts", metrics({ text: null }), rules, NOW), "text", "text that can't be read is kept");

  const cjk = { ...rules, textPattern: "猫" };
  assert.equal(keep("posts", metrics({ text: "我的猫很可爱" }), cjk, NOW), null, "matching doesn't depend on spaces between words");

  const regex = { ...rules, textPattern: "/^RT\\b|give\\s*away/i" };
  assert.equal(keep("replies", metrics({ text: "Give away" }), regex, NOW), null);
  assert.equal(keep("replies", metrics({ text: "rt this please" }), regex, NOW), null);
  assert.equal(keep("replies", metrics({ text: "start here" }), regex, NOW), "text");

  const keepMatching = { ...rules, textMatch: "keep" };
  assert.equal(keep("posts", metrics({ text: "Huge giveaway" }), keepMatching, NOW), "text");
  assert.equal(keep("posts", metrics({ text: "Lunch photos" }), keepMatching, NOW), null);
});

test("F519: a post on the keep list survives every rule, in every category", async () => {
  const { shouldKeepAccountCleanupTarget: keep } = await importSourceModule("src/features/account-cleanup/dom.ts");
  const { defaultAccountCleanupKeepRules } = await importSourceModule("src/features/account-cleanup/state.ts");
  const listed = "1900000000000000050";
  const rules = { ...defaultAccountCleanupKeepRules(), textPattern: "giveaway", textMatch: "only", keepIds: [listed] };
  for (const category of ["posts", "replies", "reposts", "likes", "bookmarks"]) {
    assert.equal(keep(category, metrics({ id: listed, text: "giveaway" }), rules, NOW), "keep_list", category);
  }
  assert.equal(keep("posts", metrics({ id: "1900000000000000051", text: "giveaway" }), rules, NOW), null);
});

test("F519: an invalid pattern is reported, keeps everything, and the runner won't start with it", async () => {
  const { compileAccountCleanupTextPattern: compile, defaultAccountCleanupCategories, defaultAccountCleanupKeepRules } =
    await importSourceModule("src/features/account-cleanup/state.ts");
  const { shouldKeepAccountCleanupTarget: keep } = await importSourceModule("src/features/account-cleanup/dom.ts");
  const { AccountCleanupRunner } = await importSourceModule("src/features/account-cleanup/runner.ts");

  assert.equal(compile("   "), null);
  assert.equal(compile(" , ,\n"), null, "a list of nothing is off, not a rule that matches everything");
  assert.equal(compile("/(unclosed/").ok, false);
  assert.equal(compile("/spam/g").ok, false, "g makes test() stateful, so it's refused");
  assert.equal(compile("/spam/ii").ok, false);
  assert.equal(compile("/spam/").ok, true);

  const broken = { ...defaultAccountCleanupKeepRules(), textPattern: "/(unclosed/" };
  assert.equal(keep("posts", metrics({ text: "(unclosed" }), broken, NOW), "text");
  assert.equal(keep("posts", metrics({ text: "anything" }), { ...broken, textMatch: "keep" }, NOW), "text");

  const map = new Map();
  const storage = {
    get: async (key, fallback) => (map.has(key) ? structuredClone(map.get(key)) : structuredClone(fallback)),
    set: async (key, value) => void map.set(key, structuredClone(value)),
    remove: async (key) => void map.delete(key)
  };
  const session = new Map();
  let navigated = false;
  const runner = new AccountCleanupRunner({
    storage,
    sessionStorageObject: { getItem: (k) => session.get(k) ?? null, setItem: (k, v) => session.set(k, String(v)), removeItem: (k) => session.delete(k) },
    documentObject: { querySelector: () => null },
    windowObject: {},
    locationObject: { pathname: "/home", assign: () => { navigated = true; } },
    dependencies: { getActiveHandle: () => "alice", sleep: async () => {}, waitForValue: async (fn) => fn() }
  });
  const categories = defaultAccountCleanupCategories();
  categories.posts = true;
  const result = await runner.start("cleanup", "alice", {
    categories,
    pacing: "brisk",
    maxActions: 0,
    archiveBeforeDelete: false,
    keepRules: broken
  });
  assert.deepEqual(result, { ok: false, reason: "invalid_text_pattern" });
  assert.equal(await runner.load(), null, "nothing is stored for a run that didn't start");
  assert.equal(navigated, false);
});

test("F519: keep rules stored before the change load unchanged and decide the same way", async () => {
  const { normalizeAccountCleanupSettings, normalizeAccountCleanupKeepRules } = await importSourceModule("src/features/account-cleanup/state.ts");
  const { shouldKeepAccountCleanupTarget: keep } = await importSourceModule("src/features/account-cleanup/dom.ts");
  const stored = { minAgeDays: 30, minLikes: 5, minReposts: 0, keepPinned: true };
  const settings = normalizeAccountCleanupSettings({ mode: "cleanup", categories: { posts: true }, keepRules: stored });
  assert.deepEqual(settings.keepRules, { ...stored, textPattern: "", textMatch: "only", keepIds: [] });

  // Metrics as the old reader made them, with no text or id, against the old rules.
  const old = { createdAtMs: NOW - 400 * 86_400_000, likes: 2, reposts: 0, pinned: false };
  assert.equal(keep("posts", old, settings.keepRules, NOW), null);
  assert.equal(keep("posts", { ...old, likes: 5 }, settings.keepRules, NOW), "likes");
  assert.equal(keep("posts", { ...old, pinned: true }, settings.keepRules, NOW), "pinned");
  assert.equal(keep("posts", { ...old, createdAtMs: NOW - 86_400_000 }, settings.keepRules, NOW), "age");

  const junk = normalizeAccountCleanupKeepRules({ textPattern: 7, textMatch: "everything", keepIds: ["12", 12, "x/status/3", "12"] });
  assert.equal(junk.textPattern, "");
  assert.equal(junk.textMatch, "only");
  assert.deepEqual(junk.keepIds, ["12"]);
});

test("F519: the keep list reads status links and bare ids, and names the first line that is neither", async () => {
  const { parseAccountCleanupKeepList: parse } = await importSourceModule("src/features/account-cleanup/state.ts");
  assert.deepEqual(
    parse("https://x.com/alice/status/1900000000000000060?s=20\n  1900000000000000061  \n\nhttps://twitter.com/alice/statuses/1900000000000000060/photo/1\n"),
    { ids: ["1900000000000000060", "1900000000000000061"] }
  );
  assert.deepEqual(parse("1900000000000000061\nhttps://x.com/alice\n"), { badLine: 2 });
  assert.deepEqual(parse(""), { ids: [] });
});
