import assert from "node:assert/strict";
import { test } from "node:test";
import { importSourceEntry } from "./helpers/source-import.mjs";

const { parseMetricCount, readMetricControl, shouldKeepAccountCleanupTarget } = await importSourceEntry([
  "src/platform/metric-count.ts",
  "src/features/account-cleanup/dom.ts"
]);

const control = (text, label = "") => ({
  textContent: text,
  getAttribute: (name) => (name === "aria-label" ? label : null)
});

test("abbreviated counts are read in the languages X abbreviates them in", () => {
  const cases = {
    "1.2K": 1_200,
    "1,5M": 1_500_000,
    "12,3 Tsd.": 12_300,
    "1,2 Mio.": 1_200_000,
    "12,3 mil": 12_300,
    "1,2 mi": 1_200_000,
    "1,2 mil.": 1_200_000,
    "1.2万": 12_000,
    "1.2万件のいいね": 12_000,
    "1.2만": 12_000,
    "1.2萬": 12_000,
    "3.4億": 340_000_000,
    "3.5천": 3_500,
    "1,2 тыс.": 1_200,
    "1,2 тис.": 1_200,
    "4,5 млн": 4_500_000,
    "1,2 tys.": 1_200,
    "١٫٢ ألف": 1_200,
    "1.2 אלף": 1_200
  };
  for (const [raw, expected] of Object.entries(cases)) {
    assert.equal(parseMetricCount(raw), expected, raw);
  }
});

test("exact counts keep their grouping and ignore the words around them", () => {
  const cases = {
    "11636 Likes. Like": 11_636,
    "11.636 Gefällt mir": 11_636,
    "1,234,567": 1_234_567,
    "1,23,456 likes": 123_456,
    "1 234 567 J’aime": 1_234_567,
    "1'234": 1_234,
    "12 Me gusta": 12,
    "12 Mi piace. Mi piace": 12,
    "21件のいいね": 21,
    "0 Replies. Reply": 0,
    "1.234,567": 1_235
  };
  for (const [raw, expected] of Object.entries(cases)) {
    assert.equal(parseMetricCount(raw), expected, raw);
  }
  assert.equal(parseMetricCount("Like"), null);
  assert.equal(parseMetricCount(""), null);
});

test("a control reports its larger reading, and an unknown unit is unreadable instead of one", () => {
  assert.equal(readMetricControl(control("12K", "11636 Likes. Like")), 12_000);
  assert.equal(readMetricControl(control("1,2 xyz", "1234 xyzzy. Xyz")), 1_234);
  assert.equal(readMetricControl(control("1,2 xyz")), "unreadable");
  assert.equal(readMetricControl(control("", "Like")), null);
});

test("a count nobody can read keeps the post when a keep rule asks for one", () => {
  const rules = { minAgeDays: 0, minLikes: 100, minReposts: 0, keepPinned: false };
  const judge = (likes) =>
    shouldKeepAccountCleanupTarget("posts", { createdAtMs: 0, likes, reposts: null, pinned: false }, rules, 0);
  assert.equal(judge(12_300), "likes");
  assert.equal(judge("unreadable"), "likes");
  assert.equal(judge(99), null);
  assert.equal(judge(null), null, "no count shown is how X renders zero");
});
