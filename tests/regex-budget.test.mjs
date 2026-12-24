import { importSourceModule } from "./helpers/source-import.mjs";
import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { Worker } from "node:worker_threads";
import {
  REGEX_FUZZ_SEED,
  REGEX_REDUCER_FIXTURES,
  SAFETY_FUZZ_CASES,
  generateRegexFuzzCorpus
} from "./helpers/safety-fuzz.mjs";

const REGEX_WORKER_BUDGET_MS = 2_000;

async function runRegexSentinelInWorker(patterns, timeoutMs = REGEX_WORKER_BUDGET_MS) {
  const worker = new Worker(
    `
      const { parentPort, workerData } = require("node:worker_threads");
      const subjects = [
        "a".repeat(400) + "!",
        "x".repeat(400) + "z",
        "spam".repeat(100),
        "0123456789.".repeat(40),
        "crypto giveaway airdrop ".repeat(40)
      ];
      try {
        let checks = 0;
        for (const source of workerData.patterns) {
          const expression = new RegExp(source);
          for (const subject of subjects) {
            expression.lastIndex = 0;
            expression.test(subject);
            checks += 1;
          }
        }
        parentPort.postMessage({ ok: true, checks });
      } catch (error) {
        parentPort.postMessage({ ok: false, message: String(error) });
      }
    `,
    { eval: true, workerData: { patterns } }
  );
  let timer;
  try {
    // A loaded machine can take seconds just to start a worker; the budget is for the matching.
    await once(worker, "online");
    const result = await Promise.race([
      once(worker, "message").then(([message]) => message),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`regex sentinel exceeded ${timeoutMs}ms`)), timeoutMs);
      })
    ]);
    return result;
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}

/**
 * Filter patterns run synchronously against every article in every mutation batch, and JavaScript
 * cannot abort a running match -- so a pattern that backtracks catastrophically does not fail
 * slowly, it freezes the tab. A user can reach that by accident while writing their own rules.
 */

test("the classic backtracking shapes are refused before they compile", async () => {
  const { checkRegexBudget } = await importSourceModule("src/features/filtering/regex-budget.ts");

  // A quantified group whose body already repeats is the family behind nearly every real case.
  for (const pattern of ["(a+)+b", "(a*)*b", "(\\d+)*$", "([a-z]+)+@", "(ab+)+c"]) {
    assert.notEqual(checkRegexBudget(pattern).reason, null, `${pattern} must be refused`);
  }

  assert.match(checkRegexBudget("a{5000}").reason ?? "", /\{5000\} repeats too many times/);
  assert.match(checkRegexBudget("a{1,9999}").reason ?? "", /\{1,9999\} repeats too many times/);
  assert.match(checkRegexBudget("x".repeat(500)).reason ?? "", /characters/);
});

test("ordinary filter patterns are left alone", async () => {
  const { checkRegexBudget } = await importSourceModule("src/features/filtering/regex-budget.ts");

  for (const pattern of [
    "crypto",
    "buy\\s+now",
    "^(gm|gn)$",
    "(free|cheap) (nft|token)",
    "https?://\\S+",
    "\\b(airdrop|giveaway)\\b",
    "a{2,10}",
    "[a-z]+"
  ]) {
    assert.equal(checkRegexBudget(pattern).reason, null, `${pattern} must be allowed`);
  }
});

test("a parenthesis inside a class or escaped is not read as a group", async () => {
  const { checkRegexBudget } = await importSourceModule("src/features/filtering/regex-budget.ts");

  // These look like nested quantifiers to a naive text scan and are perfectly safe.
  assert.equal(checkRegexBudget("[(+]+x").reason, null);
  assert.equal(checkRegexBudget("\\(a+\\)+").reason, null);
});

test("a refused pattern does not become an active filter", async () => {
  const { compileFilters } = await importSourceModule("src/features/filtering/predicates.ts");

  const filters = compileFilters({
    keywords: [],
    regex: ["(a+)+b", "crypto"],
    whitelist: [],
    premium: "off",
    media: { photo: false, video: false, gif: false, other: false },
    generation: 1
  });

  // The safe one survives; the hostile one is dropped rather than compiled and run per article.
  assert.equal(filters.patterns.length, 1);
  assert.ok(filters.patterns[0].source.includes("crypto"));
});

test("the rule DSL reports a refused pattern per line instead of applying it", async () => {
  const { compileRules } = await importSourceModule("src/features/filtering/rules.ts");

  const compiled = compileRules(['text matches "(a+)+b"', 'text matches "crypto"']);
  const errors = compiled.errors ?? [];

  assert.equal(errors.length, 1, "exactly the hostile line must fail");
  assert.match(String(errors[0].message ?? errors[0]), /can freeze the page/);
});

/**
 * The other half of the catastrophic family.
 *
 * `hasNestedQuantifier` only fired when the repeated group's body carried its own quantifier, so
 * `(a+)+b` was refused while `(a|a)+$` sailed through -- and costs exactly the same, because two
 * branches that can match the same text make the repetition ambiguous. Measured end to end through
 * `judge`, `/(a|a)+$/` took about 0.1s against 20 repeated characters, 2.3s against 28 and 9.8s
 * against 30, synchronously, once per article per mutation batch, with no way to abort it.
 */
test("a repeated group whose branches overlap is refused, and ordinary patterns are not", async () => {
  const { checkRegexBudget } = await importSourceModule("src/features/filtering/regex-budget.ts");

  const refuse = ["(a|a)+$", "(a|ab)+$", "(?:a|a)+$", "(x|x|x)+y", "^(a|a)*$", "(a|b|c)*d"];
  for (const pattern of refuse) {
    const verdict = checkRegexBudget(pattern);
    assert.notEqual(verdict.reason, null, `${pattern} must be refused`);
  }

  // An alternation that is not repeated is ordinary, and so is a repeated group with one branch.
  const keep = ["(cat|dog)", "^(spam|scam) ", "(abc)+", "[a-z]+@[a-z]+", "https?://\\S+", "(?:re)?post"];
  for (const pattern of keep) {
    const verdict = checkRegexBudget(pattern);
    assert.equal(verdict.reason, null, `${pattern} must be allowed, got ${verdict.reason}`);
  }
});

/**
 * A rule that does not run has to say so.
 *
 * `compileFilters` kept what compiled and dropped the rest with no record, while the panel counted
 * the raw textarea lines and reported "Saved N regex rules". A budget-refused or uncompilable line
 * was indistinguishable from a working one.
 */
test("a refused regex is reported with its reason instead of vanishing", async () => {
  const { compileFilters } = await importSourceModule("src/features/filtering/predicates.ts");

  const filters = compileFilters({
    keywords: [],
    regex: ["(a+)+b", "[unclosed", "/ok/", "  ", "(a|a)+$"],
    whitelist: [],
    premium: "off",
    media: {},
    generation: 1
  });

  assert.equal(filters.patterns.length, 1, "only the valid pattern becomes a filter");
  assert.deepEqual(filters.patternSources, ["/ok/"]);

  const refusedSources = filters.refusedPatterns.map((entry) => entry.source);
  assert.deepEqual(refusedSources, ["(a+)+b", "[unclosed", "(a|a)+$"]);
  for (const refused of filters.refusedPatterns) {
    assert.ok(
      refused.reason.length > 0,
      `${refused.source} must carry a reason the panel can show`
    );
  }
  // A blank line is not a mistake and must not be reported as one.
  assert.ok(!refusedSources.includes(""));
});

/**
 * One extra pair of parentheses must not defeat the alternation check.
 *
 * The first version of this guard looked for a `|` at the quantified group's own level, so
 * `(a|a)+$` was refused while `((a|a))+$` -- the same language, the same catastrophic backtracking,
 * and only the outer group carrying the quantifier -- walked straight through. Measured on the
 * bypass: about 14 ms against 20 repeated characters, 50 ms against 22, and past two minutes
 * against 30, which is the frozen tab the whole budget exists to prevent.
 */
test("wrapping an overlapping alternation in another group does not get it past the budget", async () => {
  const { checkRegexBudget } = await importSourceModule("src/features/filtering/regex-budget.ts");

  for (const pattern of [
    "((a|a))+$",
    "(?:(a|a))+$",
    "((a|a))*$",
    "(((a|a)))+$",
    "(([a-z]|[a-z]))+$"
  ]) {
    assert.notEqual(checkRegexBudget(pattern).reason, null, `${pattern} must be refused`);
  }

  // A lookaround's branches cannot consume the same text twice, so repeating what wraps one is not
  // ambiguous and must stay usable.
  for (const pattern of ["(?=a|b)x+", "(\\w(?=a|b))+", "(spam|scam)", "\\b(crypto|nft)\\b"]) {
    assert.equal(
      checkRegexBudget(pattern).reason,
      null,
      `${pattern} must stay allowed, got ${checkRegexBudget(pattern).reason}`
    );
  }
});

/**
 * A bounded quantifier is not a safe quantifier.
 *
 * The guard used to ask only whether the quantifier on a group was unbounded, so every ambiguity
 * check below it was skipped for `(a|a){1,200}` -- the same catastrophic pattern as `(a|a)+` with
 * two characters changed, and well inside the repetition ceiling the budget already enforces.
 * Measured on the bypass: 52 ms against 22 repeated characters, 200 ms against 24, 807 ms against
 * 26. Each further two characters multiply it by four, so this reaches a frozen tab the same way
 * the unbounded form does.
 */
test("a bounded quantifier on an ambiguous group is refused too", async () => {
  const { checkRegexBudget } = await importSourceModule("src/features/filtering/regex-budget.ts");

  for (const pattern of [
    "(a|a){1,200}$",
    "((a|a)){1,200}$",
    "(?:(a|a)){1,200}$",
    "((?<n>(?:a|a)){1,200}){1,200}$",
    // The nested half of the same gap: a bounded inner repeat backtracks for the same reason
    // `(a+)+` does, and read as harmless for the same reason.
    "(a{1,200})+b",
    "(?:(\\d?a?){1,200})+$",
    "(a{2,5})+b"
  ]) {
    assert.notEqual(checkRegexBudget(pattern).reason, null, `${pattern} must be refused`);
  }

  // `?` repeats nothing, and a group with no quantifier at all is not repeated. Neither may be
  // dragged in by widening what counts as repetition.
  for (const pattern of ["(ab)?", "(a|b)?", "(spam|scam)", "^@?(\\w{1,15})$", "(\\w{1,15})"]) {
    assert.equal(
      checkRegexBudget(pattern).reason,
      null,
      `${pattern} must stay allowed, got ${checkRegexBudget(pattern).reason}`
    );
  }
});

/**
 * The lookaround skip has to cover the group being examined, not only the ones inside it.
 *
 * `hasAlternationAnywhere` is handed the group's body with the opening paren already stripped, so
 * the `?=` that makes the group a lookaround was never visible to it. Nested lookarounds were
 * skipped correctly; the outermost one was not, and `(?=a|b)+` -- valid, zero-width, and incapable
 * of the ambiguity the check is looking for -- was refused.
 */
test("a quantified lookaround is not treated as an ambiguous repeated group", async () => {
  const { checkRegexBudget } = await importSourceModule("src/features/filtering/regex-budget.ts");

  for (const pattern of ["(?=a|b)+", "(?!a|b)+", "(?=a|b)*", "(?!spam|scam)+"]) {
    assert.equal(
      checkRegexBudget(pattern).reason,
      null,
      `${pattern} must stay allowed, got ${checkRegexBudget(pattern).reason}`
    );
  }

  // A lookaround alongside a real alternation in the same repeated group is still refused: the
  // skip is for the lookaround's own branches, not for everything sharing the group with it.
  for (const pattern of ["(a(?=b|c)|d)+", "((?=a)|a)+", "((?=[(])|a)+"]) {
    assert.notEqual(checkRegexBudget(pattern).reason, null, `${pattern} must be refused`);
  }
});

/**
 * A repeated group whose length can vary is the whole `(a+)+b` family, nullable cases included.
 *
 * They are one problem, not three: if the body can match more than one length, repeating it k times
 * means the engine chooses where each repetition ends, and it tries every choice. Measured on the
 * way in: `(a?){200}b` took 3.0 s against four characters and never finished against five,
 * `(.?){20}spam` took 1.2 s against an ordinary 29-character post, `(a+){8}b` took 554 ms against
 * 29 characters, and `(\w{1,20}){8}!` took 4.0 s against 34.
 */
test("a repeated group whose length can vary is refused", async () => {
  const { checkRegexBudget } = await importSourceModule("src/features/filtering/regex-budget.ts");

  for (const pattern of [
    "(a?){200}b",
    "(.?){20}spam",
    "(a*){200}b",
    "(\\d?a?){200}b",
    "((a|b)?){50}c",
    "(a?)*b",
    // Nested quantifiers, which vary in length for exactly the same reason.
    "(a+)+b",
    "(a+){8}b",
    "(\\w{1,20}){8}!",
    "(.*){8}z",
    "(a|aa|aaa|aaaa|aaaaa|aaaaaa){8}x",
    // One more pair of parentheses must not turn the check off. An unquantified group runs once;
    // reporting it as zero made the product collapse and accepted every one of these.
    "((.?){20}spam)",
    "((a?){200}b)",
    "(?=(a+){200}b)",
    // An escape is not always two characters. Advancing past only two left the walk reading the
    // rest as literal text, so these read as fixed-length and were accepted.
    "(\\p{L}?){200}spam",
    "(\\x61?){200}b",
    "(\\u0061?){200}b"
  ]) {
    assert.notEqual(checkRegexBudget(pattern).reason, null, `${pattern} must be refused`);
  }

  // The measurement, so this test fails loudly if the guard is ever relaxed here rather than
  // quietly letting a frozen tab back in.
  assert.equal(checkRegexBudget("(.?){26}spam").reason !== null, true);

  // A body that always matches the same length offers one split and costs nothing, however many
  // times it repeats.
  for (const pattern of ["(ab)+", "(ab){200}", "(\\d\\.){20}", "(..)+"]) {
    assert.equal(
      checkRegexBudget(pattern).reason,
      null,
      `${pattern} must stay allowed, got ${checkRegexBudget(pattern).reason}`
    );
  }

  // A varying body repeated a few times is still countable: three repetitions over the
  // 400-character pattern ceiling is about 80,000 splits, which is a millisecond.
  for (const pattern of ["(\\d?\\.){3}", "(\\w+\\s){3}", "(\\S+){3}"]) {
    assert.equal(
      checkRegexBudget(pattern).reason,
      null,
      `${pattern} must stay allowed, got ${checkRegexBudget(pattern).reason}`
    );
  }
});

/**
 * How many times a group can run is what decides whether an ambiguous body matters.
 *
 * The first version of this guard asked only whether a group repeated more than once, and read the
 * canonical IPv4 pattern as dangerous. An ambiguous branch run n times explores at most 2^n paths
 * per starting position; at 8 that is 256, which against the 400-character pattern ceiling is
 * nothing. Measured over 1,800 generated patterns against the implementation before this: 386
 * newly refused, every one of them unbounded or counted above the budget, and none with a small
 * bounded count.
 */
test("a small bounded repetition of an ambiguous group is allowed, a large one is not", async () => {
  const { checkRegexBudget } = await importSourceModule("src/features/filtering/regex-budget.ts");

  // Filters a reader would actually write.
  for (const pattern of [
    "(cat|dog){2}",
    "(spam|scam){1,3}",
    "(\\d{1,3}\\.){3}\\d{1,3}",
    "(#\\w+\\s*){3}",
    "(\\w+\\s){3}",
    "(\\S+){3}",
    // Fixed length, so however many branches it has, repeating it only ever costs branches^k.
    "(cat|dog){8}"
  ]) {
    assert.equal(
      checkRegexBudget(pattern).reason,
      null,
      `${pattern} must stay allowed, got ${checkRegexBudget(pattern).reason}`
    );
  }

  for (const pattern of ["(cat|cat){9}", "(a|a){20}", "(a|a){1,200}"]) {
    assert.notEqual(checkRegexBudget(pattern).reason, null, `${pattern} must be refused`);
  }

  // Total repetition, not the count written on any single group. Neither number here is above the
  // budget on its own, and together they run the ambiguous branch 64 times.
  assert.notEqual(
    checkRegexBudget("((a|a){8}){8}").reason,
    null,
    "nested counts multiply and the guard has to see the product"
  );
  assert.equal(
    checkRegexBudget("((a|a){2}){2}").reason,
    null,
    "and four is still four"
  );

  // The two budgets are deliberately different sizes, because compositions grow far faster than
  // powers. Holding them at one number is what let the whole `(a+)+b` family back in at count 8.
  assert.equal(checkRegexBudget("(\\S+){3}").reason, null, "three splits are countable");
  assert.notEqual(checkRegexBudget("(\\S+){4}").reason, null, "four are not");
  assert.equal(checkRegexBudget("(cat|dog){8}").reason, null, "eight branch choices are countable");
  assert.notEqual(checkRegexBudget("(cat|dog){9}").reason, null, "nine are not");
});

test("the worker budget catches a pattern that backtracks without end", async () => {
  await assert.rejects(runRegexSentinelInWorker(["(a+)+$"]), /regex sentinel exceeded/);
});

test("a seeded regex mutation corpus stays inside the worker budget", async () => {
  const corpus = generateRegexFuzzCorpus(SAFETY_FUZZ_CASES, REGEX_FUZZ_SEED);
  assert.deepEqual(
    corpus,
    generateRegexFuzzCorpus(SAFETY_FUZZ_CASES, REGEX_FUZZ_SEED),
    `regex fuzz corpus must be reproducible from seed ${REGEX_FUZZ_SEED}`
  );
  const { checkRegexBudget } = await importSourceModule("src/features/filtering/regex-budget.ts");
  const verdicts = corpus.map((entry) => ({ ...entry, verdict: checkRegexBudget(entry.source) }));
  const refused = verdicts.filter((entry) => entry.verdict.reason !== null);
  const accepted = verdicts.filter((entry) => entry.verdict.reason === null);
  assert.ok(refused.length > 0, "the corpus must exercise refusal paths");
  for (const family of ["nested-quantifier", "alternation"]) {
    assert.ok(
      refused.some((entry) => entry.family === family),
      `${family} mutations must include a refused case`
    );
  }

  const compilable = [];
  const invalid = [];
  for (const entry of accepted) {
    try {
      new RegExp(entry.source);
      compilable.push(entry.source);
    } catch {
      invalid.push(entry);
    }
  }
  assert.ok(invalid.length > 0, "the parser corpus should keep malformed reducer cases visible");
  assert.ok(invalid.every((entry) => entry.family === "invalid"));

  const result = await runRegexSentinelInWorker(compilable);
  assert.equal(result.ok, true, result.message ?? "regex sentinel worker failed");
  assert.equal(result.checks, compilable.length * 5);
});

test("reduced regex safety cases stay permanent fixtures", async () => {
  const { checkRegexBudget } = await importSourceModule("src/features/filtering/regex-budget.ts");
  const result = REGEX_REDUCER_FIXTURES.map((fixture) => ({
    family: fixture.family,
    accepted: checkRegexBudget(fixture.source).reason === null
  }));
  assert.deepEqual(
    result,
    REGEX_REDUCER_FIXTURES.map((fixture) => ({ family: fixture.family, accepted: fixture.expected === "accept" }))
  );
});
