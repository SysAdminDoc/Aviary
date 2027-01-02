import { importSourceEntry } from "./helpers/source-import.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

// One bundle, so settings, the rule language and the import path share one copy of each module.
const mod = await importSourceEntry([
  "src/features/filtering/rules.ts",
  "src/features/filtering/rule-import.ts",
  "src/platform/settings.ts"
]);

const signal = (text) => ({
  text,
  handle: "someaccount",
  premium: false,
  media: { photo: false, video: false, gif: false },
  hasLink: false,
  aiMade: false
});

/** What My rules plus the switched-on sets do to a post. */
function judge(settings, text) {
  const { rules, errors } = mod.compileRuleLayers(settings.filter.rules, settings.filter.ruleSets);
  assert.deepEqual(errors, [], `unexpected parse errors: ${JSON.stringify(errors)}`);
  return mod.evaluateRules(signal(text), rules);
}

/** A stored settings value two imports go through, the way the panel writes them. */
function stored(settings) {
  let value = structuredClone(settings);
  return {
    get value() {
      return value;
    },
    storage: {
      async get() {
        return structuredClone(value);
      },
      async set(_key, next) {
        value = structuredClone(next);
      },
      async remove() {}
    }
  };
}

test("two imported sets filter beside My rules, and switching one off stops only its rules (F527)", async () => {
  const settings = mod.cloneSettings(mod.DEFAULT_SETTINGS);
  settings.filter.rules = ["text contains knitting"];
  const store = stored(settings);
  const ctx = { settings, storage: store.storage };

  const crypto = await mod.applyFilterRuleImportAtomic(ctx, "# name: Crypto noise\ntext contains crypto", "layer");
  assert.deepEqual(crypto.errors, []);
  const giveaways = await mod.applyFilterRuleImportAtomic(
    ctx,
    "# Aviary filter rules v1\n# name: Giveaways\n# source: https://example.com/giveaway-list\ntext contains giveaway",
    "layer"
  );
  assert.deepEqual(giveaways.errors, []);

  const sets = store.value.filter.ruleSets;
  assert.deepEqual(sets.map((set) => [set.title, set.source, set.enabled]), [
    ["Crypto noise", "", true],
    ["Giveaways", "https://example.com/giveaway-list", true]
  ]);
  assert.deepEqual(store.value.filter.rules, ["text contains knitting"], "My rules are left alone");
  assert.deepEqual(ctx.settings.filter.ruleSets, sets, "the live settings follow the stored ones");

  for (const text of ["crypto news", "giveaway time", "knitting tips"]) {
    assert.equal(judge(store.value, text), "hide", `${text} is caught`);
  }
  assert.equal(judge(store.value, "a quiet post"), "show");

  const switched = mod.cloneSettings(store.value);
  switched.filter.ruleSets[0].enabled = false;
  assert.equal(judge(switched, "crypto news"), "show", "the switched-off set stops");
  assert.equal(judge(switched, "giveaway time"), "hide", "the other set keeps going");
  assert.equal(judge(switched, "knitting tips"), "hide", "My rules keep going");

  // The same set again, under its name in another case, with new lines.
  await store.storage.set("", switched);
  ctx.settings = mod.cloneSettings(switched);
  const again = await mod.applyFilterRuleImportAtomic(ctx, "# name: CRYPTO NOISE\ntext contains bitcoin", "layer");
  assert.equal(again.set.existing, 1, "the preview names the set it updates");
  const updated = store.value.filter.ruleSets;
  assert.equal(updated.length, 2, "no second copy of the set");
  assert.deepEqual(updated[0].lines, ["# name: CRYPTO NOISE", "text contains bitcoin"], "only its own lines change");
  assert.equal(updated[0].enabled, false, "and it stays off");
  assert.deepEqual(updated[1], sets[1], "the other set is untouched");
  assert.deepEqual(store.value.filter.rules, ["text contains knitting"]);
});

test("switching a set off in a tab opened before another tab's import keeps that import", async () => {
  const settings = mod.cloneSettings(mod.DEFAULT_SETTINGS);
  const store = stored(settings);
  const tabA = { settings: mod.cloneSettings(settings), storage: store.storage };
  await mod.applyFilterRuleImportAtomic(tabA, "# name: Crypto noise\ntext contains crypto", "layer");
  // Tab B opened here, then tab A kept a second set.
  const tabB = { settings: mod.cloneSettings(store.value), storage: store.storage };
  await mod.applyFilterRuleImportAtomic(tabA, "# name: Giveaways\ntext contains giveaway", "layer");
  const [crypto, giveaways] = store.value.filter.ruleSets;

  const off = await mod.changeRuleSetAtomic(tabB, crypto.id, { enabled: false });
  assert.equal(off.found, true);
  assert.deepEqual(store.value.filter.ruleSets.map((set) => [set.title, set.enabled]), [
    ["Crypto noise", false],
    ["Giveaways", true]
  ], "the other tab's set survives the toggle");
  assert.deepEqual(tabB.settings.filter.ruleSets, store.value.filter.ruleSets, "and this tab now sees it");

  await mod.changeRuleSetAtomic(tabA, giveaways.id, { remove: true });
  const gone = await mod.changeRuleSetAtomic(tabB, giveaways.id, { enabled: false });
  assert.equal(gone.found, false, "a set removed elsewhere isn't written back");
  assert.deepEqual(store.value.filter.ruleSets.map((set) => set.title), ["Crypto noise"]);
  assert.deepEqual(gone.sets.map((set) => set.title), ["Crypto noise"]);
  assert.deepEqual(tabB.settings.filter.ruleSets.map((set) => set.title), ["Crypto noise"], "and this tab stops filtering by it");
});

test("a tab whose set another tab removed stops filtering by it through the page's own settings queue", async () => {
  const settings = mod.cloneSettings(mod.DEFAULT_SETTINGS);
  const store = stored(settings);
  const seed = { settings: mod.cloneSettings(settings), storage: store.storage };
  await mod.applyFilterRuleImportAtomic(seed, "# name: Giveaways\ntext contains giveaway", "layer");
  const [giveaways] = store.value.filter.ruleSets;

  // What the page's settings queue does with a change that writes nothing: no write, then the
  // mutator's sync against what's stored.
  const live = mod.cloneSettings(store.value);
  let writes = 0;
  const tab = {
    settings: live,
    storage: store.storage,
    async mutateSettings(mutator) {
      const latest = mod.readSettingsEnvelope(await store.storage.get(mod.SETTINGS_KEY, undefined)).settings;
      const decision = mutator(mod.cloneSettings(latest));
      if (decision.next) {
        writes += 1;
        await store.storage.set(mod.SETTINGS_KEY, mod.normalizeSettings(decision.next));
        decision.sync?.(live, mod.normalizeSettings(decision.next));
      } else {
        decision.sync?.(live, latest);
      }
      return decision.result;
    }
  };
  await mod.changeRuleSetAtomic(seed, giveaways.id, { remove: true });
  const outcome = await mod.changeRuleSetAtomic(tab, giveaways.id, { enabled: false });
  assert.equal(outcome.found, false);
  assert.equal(writes, 0, "a set that's gone is never written back");
  assert.deepEqual(live.filter.ruleSets, [], "the tab's own settings dropped the removed set");
});

test("settings from before rule sets keep every rule in My rules and filter exactly as before (F527)", () => {
  const old = structuredClone(mod.DEFAULT_SETTINGS);
  delete old.filter.ruleSets;
  old.filter.rules = ["text contains crypto", "dim: handle is someaccount and text contains sale"];
  const loaded = mod.normalizeSettings(old);
  assert.deepEqual(loaded.filter.ruleSets, []);
  assert.deepEqual(loaded.filter.rules, old.filter.rules);
  const before = mod.compileRules(old.filter.rules);
  for (const text of ["crypto news", "big sale today", "a quiet post"]) {
    assert.equal(judge(loaded, text), mod.evaluateRules(signal(text), before.rules), `${text} filters the same`);
  }
});

test("stored sets are checked on load, and an eleventh new set is refused before it's written (F527)", () => {
  const raw = structuredClone(mod.DEFAULT_SETTINGS);
  raw.filter.ruleSets = [
    { id: "not-an-id", title: "Bad id", source: "", enabled: true, lines: ["text contains a"] },
    { id: mod.ruleSetId("No title"), title: "", source: "", enabled: true, lines: [] },
    ...Array.from({ length: 12 }, (_, index) => ({
      id: mod.ruleSetId(`Set ${index}`),
      title: `Set ${index}`,
      source: "",
      enabled: index % 2 === 0,
      lines: [`text contains word${index}`]
    }))
  ];
  const loaded = mod.normalizeSettings(raw).filter.ruleSets;
  assert.equal(loaded.length, mod.FILTER_RULE_SET_LIMIT, "bad entries are dropped and the rest capped");
  assert.equal(loaded[0].title, "Set 0");

  const full = mod.previewRuleSetImport("# name: One more\ntext contains more", [], Date.now(), loaded).layer;
  assert.equal(full.errors.length, 1, "a new set past the limit is refused");
  const existing = mod.previewRuleSetImport("# name: set 3\ntext contains other", [], Date.now(), loaded).layer;
  assert.deepEqual(existing.errors, [], "updating a set that's already there still works");
  const unnamed = mod.previewRuleSetImport("text contains other", [], Date.now(), []).layer;
  assert.equal(unnamed.set.title, "Imported rules", "a set without a name line gets a plain one");
});
