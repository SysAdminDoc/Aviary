import { checkRegexBudget } from "./regex-budget.ts";
import {
  describeRuleProblem,
  invalidPattern,
  ruleProblem,
  RuleProblemError,
  type RuleProblem
} from "./rule-problem.ts";
import { FILTER_RULE_SET_LIMIT, type FilterMediaKey, type FilterRuleSet } from "../../platform/settings.ts";
import type { FilterDecision, FilterInput } from "./predicates.ts";

/**
 * A small rule language for the timeline filter.
 *
 * The engine's existing rules are fixed kinds — keywords, regexes, media types, premium — so
 * anything they do not express cannot be filtered at all. Every comparable tool (RES's
 * filteReddit, Control Panel for Twitter, rxliuli's Feed Filter) offers field/operator/value rules
 * instead, and it is the one structural gap in this feature.
 *
 * One rule per line, so the whole set round-trips through the existing settings export as plain
 * text and can be shared as-is:
 *
 *   text contains crypto
 *   dim: handle is someaccount and media is video
 *   text matches /free .*airdrop/i or text contains giveaway
 *   handle not is myfriend and text contains sale
 *
 * Only fields the DOM signal actually carries are accepted. A rule naming anything else is a parse
 * error reported back to the panel rather than a filter that silently never matches — the failure
 * mode this repository has fixed repeatedly elsewhere.
 */

export const RULE_FIELDS = ["text", "handle", "media", "verified", "link", "ai", "alt"] as const;
export type RuleField = (typeof RULE_FIELDS)[number];

export const RULE_OPERATORS = ["contains", "is", "starts", "ends", "matches"] as const;
export type RuleOperator = (typeof RULE_OPERATORS)[number];

export interface RuleCondition {
  field: RuleField;
  operator: RuleOperator;
  value: string;
  negate: boolean;
  /** Compiled once at parse time; `matches` without a valid pattern is a parse error. */
  pattern?: RegExp;
}

/**
 * How long a rule lasts, kept as the window the user chose plus the instant it started, rather
 * than as a bare deadline. Storing the window is what makes "renew" a one-click operation: the
 * start moves to now and the rule's own duration decides the rest.
 */
export interface RuleWindow {
  amount: number;
  unit: "h" | "d";
  startedAt: number;
}

export interface CompiledRule {
  source: string;
  /** What the user called this rule. Null for the untitled rules that predate the syntax. */
  title: string | null;
  action: Extract<FilterDecision, "hide" | "dim">;
  combinator: "and" | "or";
  conditions: RuleCondition[];
  /** The window this rule lives in, or null when it never expires. */
  window: RuleWindow | null;
  /** When the window closes. Null when there is no window. */
  expiresAt: number | null;
}

export interface RuleParseError {
  source: string;
  line: number;
  /** The problem in English, for diagnostics. The panel translates `problem` instead. */
  message: string;
  problem: RuleProblem;
}

export interface CompiledRuleSet {
  /** The rules that are in force right now. Expired ones are not here. */
  rules: CompiledRule[];
  /**
   * Rules whose window has closed. They keep applying to nothing and are never deleted -- an
   * expired rule the user forgot about is a rule they can renew, and a rule that vanished is one
   * they cannot.
   */
  expired: CompiledRule[];
  errors: RuleParseError[];
  /**
   * The next instant at which this set changes on its own, so the engine knows when to recompile
   * without asking the clock once per post.
   */
  nextExpiry: number | null;
}

const MEDIA_VALUES = new Set<FilterMediaKey>(["photo", "video", "gif"]);
const BOOLEAN_FIELDS = new Set<RuleField>(["verified", "link", "ai"]);
const MAX_RULES = 100;
const MAX_RULE_LENGTH = 400;
const MAX_RULE_SET_BYTES = 64 * 1024;

export const PORTABLE_RULE_SET_HEADER = "# Aviary filter rules v1";

/** `add` and `replace` change My rules; `layer` keeps the set as its own layer. */
export type RuleSetImportMode = "add" | "replace" | "layer";

export interface RuleSetImportPlan {
  mode: RuleSetImportMode;
  /** The exact settings value that will be written if this plan is applied. */
  lines: string[];
  added: number;
  duplicates: number;
  replaced: number;
  total: number;
  errors: RuleParseError[];
  /** `layer` only: every rule set as it will be written, this one included. */
  ruleSets?: FilterRuleSet[];
  /** `layer` only: the set this import makes or updates. `existing` is its rule count before. */
  set?: { id: string; title: string; existing: number | null };
}

export interface RuleSetImportPreview {
  imported: number;
  comments: number;
  add: RuleSetImportPlan;
  replace: RuleSetImportPlan;
  layer: RuleSetImportPlan;
}

/** A set names itself with `# name: ...` and may say where it came from with `# source: ...`. */
const SET_NAME_LINE = /^#\s*name\s*:\s*(.+)$/i;
const SET_SOURCE_LINE = /^#\s*source\s*:\s*(.+)$/i;
const UNNAMED_SET = "Imported rules";

/** A set is known by its name, whatever its case or Unicode form. */
export function ruleSetId(title: string): string {
  let hash = 0x811c9dc5;
  for (const char of title.normalize("NFKC").trim().toLowerCase()) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `set-${hash.toString(16).padStart(8, "0")}`;
}

/**
 * My rules plus every rule set that's switched on, compiled as one. Each layer keeps its own
 * 100-line limit, and an error's line number counts within its own layer.
 */
export function compileRuleLayers(
  rules: readonly string[],
  sets: readonly FilterRuleSet[],
  now = Date.now()
): CompiledRuleSet {
  const layers = [rules, ...sets.filter((set) => set.enabled).map((set) => set.lines)].map((lines) =>
    compileRules(lines, now)
  );
  const expiries = layers.map((layer) => layer.nextExpiry).filter((expiry): expiry is number => expiry !== null);
  return {
    rules: layers.flatMap((layer) => layer.rules),
    expired: layers.flatMap((layer) => layer.expired),
    errors: layers.flatMap((layer) => layer.errors),
    nextExpiry: expiries.length > 0 ? Math.min(...expiries) : null
  };
}

function lineError(source: string, line: number, problem: RuleProblem): RuleParseError {
  return { source, line, message: describeRuleProblem(problem), problem };
}

export function compileRules(lines: readonly string[], now = Date.now()): CompiledRuleSet {
  const rules: CompiledRule[] = [];
  const expired: CompiledRule[] = [];
  const errors: RuleParseError[] = [];
  let nextExpiry: number | null = null;

  lines.slice(0, MAX_RULES).forEach((raw, index) => {
    const source = raw.trim();
    if (source.length === 0 || source.startsWith("#")) {
      return;
    }
    try {
      const rule = parseRule(source);
      if (rule.expiresAt !== null && rule.expiresAt <= now) {
        expired.push(rule);
        return;
      }
      if (rule.expiresAt !== null && (nextExpiry === null || rule.expiresAt < nextExpiry)) {
        nextExpiry = rule.expiresAt;
      }
      rules.push(rule);
    } catch (error) {
      if (!(error instanceof RuleProblemError)) {
        throw error;
      }
      errors.push(lineError(source, index + 1, error.problem));
    }
  });

  return { rules, expired, errors, nextExpiry };
}

/**
 * Writes the documented portable form. It stays deliberately boring: UTF-8 text, one rule per
 * line, and one version comment that older engines already ignore.
 */
export function exportRuleSet(lines: readonly string[]): string {
  return `${[PORTABLE_RULE_SET_HEADER, ...normalizeRuleLines(lines)].join("\n")}\n`;
}

/**
 * Parses a pasted rule set without changing settings. Both possible outcomes are returned so the
 * panel can show the exact add and replace impact before either action is enabled.
 */
export function previewRuleSetImport(
  payload: string,
  current: readonly string[],
  now = Date.now(),
  sets: readonly FilterRuleSet[] = []
): RuleSetImportPreview {
  const parsed = parsePortableRuleSet(payload, now);
  const layer = layerPlan(parsed, sets);
  const existing = normalizeRuleLines(current);
  const existingSet = new Set(existing);
  const addLines = [...existing];
  const addErrors = [...parsed.errors];
  let added = 0;
  let duplicates = 0;

  for (const candidate of parsed.lines) {
    if (existingSet.has(candidate.source)) {
      if (!candidate.comment) duplicates += 1;
      continue;
    }
    if (addLines.length >= MAX_RULES) {
      addErrors.push(
        lineError(
          candidate.source,
          candidate.line,
          ruleProblem("Adding this line would go past the limit of {limit} lines.", { limit: MAX_RULES })
        )
      );
      continue;
    }
    existingSet.add(candidate.source);
    addLines.push(candidate.source);
    if (!candidate.comment) added += 1;
  }

  const replacementLines = parsed.lines.slice(0, MAX_RULES).map((candidate) => candidate.source);
  const imported = parsed.lines.filter((candidate) => !candidate.comment).length;
  const comments = parsed.lines.length - imported;
  const currentRules = existing.filter((line) => !line.startsWith("#")).length;

  return {
    imported,
    comments,
    add: {
      mode: "add",
      lines: addLines,
      added,
      duplicates,
      replaced: 0,
      total: addLines.filter((line) => !line.startsWith("#")).length,
      errors: addErrors
    },
    replace: {
      mode: "replace",
      lines: replacementLines,
      added: imported,
      duplicates: 0,
      replaced: currentRules,
      total: imported,
      errors: [...parsed.errors]
    },
    layer
  };
}

/**
 * Keeping a paste as its own set. A set with the same name is updated in place, keeping its
 * on/off state and its position; anything else becomes a new set, switched on.
 */
function layerPlan(
  parsed: { lines: PortableRuleLine[]; errors: RuleParseError[] },
  sets: readonly FilterRuleSet[]
): RuleSetImportPlan {
  const comments = parsed.lines.filter((line) => line.comment).map((line) => line.source);
  const title = (comments.map((line) => SET_NAME_LINE.exec(line)?.[1]?.trim()).find(Boolean) ?? UNNAMED_SET).slice(0, 80);
  const source = (comments.map((line) => SET_SOURCE_LINE.exec(line)?.[1]?.trim()).find(Boolean) ?? "").slice(0, 200);
  const id = ruleSetId(title);
  const lines = parsed.lines.map((line) => line.source);
  const total = parsed.lines.filter((line) => !line.comment).length;
  const index = sets.findIndex((set) => set.id === id);
  const existing = index >= 0 ? sets[index]! : null;
  const errors = [...parsed.errors];
  if (!existing && sets.length >= FILTER_RULE_SET_LIMIT && errors.length === 0) {
    errors.push(lineError("", 1, ruleProblem("You can keep up to {limit} rule sets. Remove one first.", { limit: FILTER_RULE_SET_LIMIT })));
  }
  const next: FilterRuleSet = { id, title, source, enabled: existing?.enabled ?? true, lines };
  const ruleSets = existing ? sets.map((set, at) => (at === index ? next : { ...set, lines: [...set.lines] })) : [...sets.map((set) => ({ ...set, lines: [...set.lines] })), next];
  const previous = existing ? existing.lines.filter((line) => !line.startsWith("#")).length : null;
  return {
    mode: "layer",
    lines,
    added: total,
    duplicates: 0,
    replaced: previous ?? 0,
    total,
    errors,
    ruleSets,
    set: { id, title, existing: previous }
  };
}

interface PortableRuleLine {
  source: string;
  line: number;
  comment: boolean;
}

function parsePortableRuleSet(
  payload: string,
  now: number
): { lines: PortableRuleLine[]; errors: RuleParseError[] } {
  const lines: PortableRuleLine[] = [];
  const errors: RuleParseError[] = [];
  if (new TextEncoder().encode(payload).byteLength > MAX_RULE_SET_BYTES) {
    return {
      lines,
      errors: [lineError("", 1, ruleProblem("The pasted rules are larger than 64 KB."))]
    };
  }

  const seen = new Set<string>();
  const rawLines = payload.replace(/^\uFEFF/, "").split(/\r\n?|\n/);
  rawLines.forEach((raw, index) => {
    const source = raw.trim();
    const line = index + 1;
    if (source.length === 0 || source.toLowerCase() === PORTABLE_RULE_SET_HEADER.toLowerCase()) return;
    if (source.length > MAX_RULE_LENGTH) {
      errors.push(
        lineError(
          source,
          line,
          ruleProblem("This rule is longer than {limit} characters.", { limit: MAX_RULE_LENGTH })
        )
      );
      return;
    }
    if (seen.has(source)) return;
    seen.add(source);
    const comment = source.startsWith("#");
    if (!comment) {
      const result = compileRules([source], now);
      if (result.errors[0]) {
        errors.push(lineError(source, line, result.errors[0].problem));
        return;
      }
    }
    if (lines.length >= MAX_RULES) {
      errors.push(
        lineError(source, line, ruleProblem("This line goes past the limit of {limit} lines.", { limit: MAX_RULES }))
      );
      return;
    }
    lines.push({ source, line, comment });
  });

  if (lines.every((line) => line.comment) && errors.length === 0) {
    errors.push(lineError("", 1, ruleProblem("Paste at least one rule.")));
  }
  return { lines, errors };
}

function normalizeRuleLines(lines: readonly string[]): string[] {
  const normalized: string[] = [];
  const seen = new Set<string>();
  for (const raw of lines) {
    const line = raw.trim();
    if (line.length === 0 || seen.has(line)) continue;
    seen.add(line);
    normalized.push(line);
    if (normalized.length === MAX_RULES) break;
  }
  return normalized;
}

/**
 * The optional header a rule may carry, ahead of its conditions:
 *
 *   [Crypto noise] dim for 7d from 2026-08-19T10:00:00.000Z: text contains crypto
 *
 * Every part is optional and old rules have none of them. A leading `[...]` is unambiguous — a
 * condition always starts with a bare word — and the rest is only read when the line carries the
 * colon that separates a header from the conditions, which is the same colon `dim:` already used.
 *
 * The window is written as its duration plus the instant it started rather than as a deadline, so
 * that renewing a rule is a matter of moving the start rather than recomputing what the user
 * originally asked for.
 */
// The instant is matched greedily: an ISO timestamp contains colons of its own, so a lazy match
// would stop at "2026-08-19T10" and read the rest of the time as conditions.
const RULE_HEADER = /^(?:(hide|dim)\b\s*)?(?:for\s+(\d+)\s*([hd])\s+from\s+(\S+)\s*)?:\s*/i;

function parseRule(source: string): CompiledRule {
  let body = source;
  let title: string | null = null;

  if (body.startsWith("[")) {
    const close = body.indexOf("]");
    if (close < 0) {
      throw new RuleProblemError(ruleProblem("The title needs a closing bracket, like [My title]."));
    }
    title = body.slice(1, close).trim();
    if (title.length === 0) {
      throw new RuleProblemError(ruleProblem("The title is empty. Write one, or remove the brackets."));
    }
    body = body.slice(close + 1).trim();
    if (body.length === 0) {
      throw new RuleProblemError(missingCondition());
    }
  }

  let action: CompiledRule["action"] = "hide";
  let window: RuleWindow | null = null;
  const header = RULE_HEADER.exec(body);
  if (header) {
    if (header[1]) {
      action = header[1].toLowerCase() === "dim" ? "dim" : "hide";
    }
    if (header[2] && header[3] && header[4]) {
      window = parseWindow(header[2], header[3], header[4]);
    }
    body = body.slice(header[0].length);
  }

  const parts = splitOnConnective(body);
  const conditions = parts.clauses.map((clause) => parseCondition(clause));
  if (conditions.length === 0) {
    throw new RuleProblemError(missingCondition());
  }
  return {
    source,
    title,
    action,
    combinator: parts.combinator,
    conditions,
    window,
    expiresAt: window ? windowEnd(window) : null
  };
}

const HOUR_MS = 60 * 60 * 1000;

export function windowEnd(window: RuleWindow): number {
  return window.startedAt + window.amount * (window.unit === "d" ? 24 : 1) * HOUR_MS;
}

function parseWindow(amount: string, unit: string, from: string): RuleWindow {
  const value = Number(amount);
  if (!Number.isInteger(value) || value < 1 || value > 3650) {
    throw new RuleProblemError(
      ruleProblem("\"{value}\" isn't a length of time a rule can last. Use 1h to 3650d.", {
        value: `${amount}${unit}`
      })
    );
  }
  const startedAt = Date.parse(from);
  if (Number.isNaN(startedAt)) {
    throw new RuleProblemError(
      ruleProblem("\"{value}\" isn't a date Aviary can read. Write it like 2026-08-19T10:00:00Z.", {
        value: from
      })
    );
  }
  return { amount: value, unit: unit.toLowerCase() === "d" ? "d" : "h", startedAt };
}

const RULE_WINDOW_HEADER_RE = /^(\s*(?:\[[^\]]*\]\s*)?(?:(?:hide|dim)\s+)?)(for\s+\d+\s*[hd]\s+from\s+)(\S+)(\s*:)/i;

/**
 * The same rule, its window restarted at `now`. Returns the line unchanged when it has no window,
 * so a caller can renew a whole set without deciding which lines carry one.
 */
export function renewRuleLine(source: string, now = Date.now()): string {
  return source.replace(
    RULE_WINDOW_HEADER_RE,
    (_match, prefix: string, head: string, _instant: string, tail: string) =>
      `${prefix}${head}${new Date(now).toISOString()}${tail}`
  );
}

/** Writes the header a panel control produces, for a rule the user is giving a window to. */
export function withRuleWindow(source: string, amount: number, unit: "h" | "d", now = Date.now()): string {
  if (RULE_WINDOW_HEADER_RE.test(source)) {
    return source.replace(
      RULE_WINDOW_HEADER_RE,
      (_match, prefix: string, _head: string, _instant: string, tail: string) =>
        `${prefix}for ${amount}${unit} from ${new Date(now).toISOString()}${tail}`
    );
  }
  const titled = /^(\[[^\]]*\]\s*)?/.exec(source);
  const head = titled?.[1] ?? "";
  let rest = source.slice(head.length);
  let action = "hide";
  const existing = /^(hide|dim)\s*:\s*/i.exec(rest);
  if (existing?.[1]) {
    action = existing[1].toLowerCase();
    rest = rest.slice(existing[0].length);
  }
  return `${head}${action} for ${amount}${unit} from ${new Date(now).toISOString()}: ${rest}`;
}

/**
 * Splits on a single connective outside quoted strings and `/.../` regex literals. Mixing `and`
 * with `or` is rejected rather than guessed at: without parentheses there is no precedence a
 * reader and the engine would agree on.
 */
function splitOnConnective(body: string): { clauses: string[]; combinator: "and" | "or" } {
  const clauses: string[] = [];
  const connectives: string[] = [];
  let quote: '"' | "'" | null = null;
  let inRegex = false;
  let inRegexClass = false;
  let start = 0;

  for (let index = 0; index < body.length; index += 1) {
    const ch = body[index]!;
    if (quote) {
      if (ch === "\\") {
        index += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (inRegex) {
      if (ch === "\\") {
        index += 1;
      } else if (inRegexClass) {
        if (ch === "]") inRegexClass = false;
      } else if (ch === "[") {
        inRegexClass = true;
      } else if (ch === "/") {
        inRegex = false;
      }
      continue;
    }
    if ((ch === '"' || ch === "'") && (index === 0 || /\s/.test(body[index - 1]!))) {
      quote = ch;
      continue;
    }
    if (ch === "/" && /\bmatches\s+$/i.test(body.slice(0, index))) {
      inRegex = true;
      continue;
    }
    if (/\s/.test(ch)) {
      const rest = body.slice(index);
      const match = /^\s+(and|or)(?=\s+)/i.exec(rest);
      if (match) {
        clauses.push(body.slice(start, index));
        connectives.push(match[1]!.toLowerCase());
        const after = /^\s+(and|or)\s+/i.exec(rest)!;
        start = index + after[0].length;
        index = start - 1;
      }
    }
  }
  clauses.push(body.slice(start));

  const unique = new Set(connectives);
  if (unique.size > 1) {
    throw new RuleProblemError(
      ruleProblem("A rule can join its parts with \"and\" or with \"or\", but not both. Split this into two rules.")
    );
  }
  return { clauses, combinator: connectives[0] === "or" ? "or" : "and" };
}

function missingCondition(): RuleProblem {
  return ruleProblem("This rule has nothing to look for. Write it like: text contains spoiler");
}

function parseCondition(clause: string): RuleCondition {
  const trimmed = clause.trim();
  if (trimmed.length === 0) {
    throw new RuleProblemError(missingCondition());
  }
  const match = /^(\w+)\s+(?:(not)\s+)?(\w+)\s+(.+)$/i.exec(trimmed);
  if (!match) {
    throw new RuleProblemError(
      ruleProblem("\"{value}\" is missing a part. Write it like: text contains spoiler", { value: trimmed })
    );
  }
  const [, rawField, negate, rawOperator, rawValue] = match;

  const field = String(rawField).toLowerCase() as RuleField;
  if (!RULE_FIELDS.includes(field)) {
    throw new RuleProblemError(
      ruleProblem("A rule can't check \"{word}\". Use one of these: {options}", {
        word: String(rawField),
        options: RULE_FIELDS.join(", ")
      })
    );
  }
  const operator = String(rawOperator).toLowerCase() as RuleOperator;
  if (!RULE_OPERATORS.includes(operator)) {
    throw new RuleProblemError(
      ruleProblem("\"{word}\" doesn't work there. Use one of these: {options}", {
        word: String(rawOperator),
        options: RULE_OPERATORS.join(", ")
      })
    );
  }

  const value = unquote(String(rawValue).trim());
  if (value.length === 0) {
    throw new RuleProblemError(ruleProblem("Add something to look for after \"{word}\".", { word: operator }));
  }

  const condition: RuleCondition = { field, operator, value, negate: Boolean(negate) };

  if (field === "media" && !MEDIA_VALUES.has(value.toLowerCase() as FilterMediaKey)) {
    throw new RuleProblemError(ruleProblem("Media can be photo, video or gif, not \"{value}\".", { value }));
  }
  if (field === "alt" && !["missing", "present"].includes(value.toLowerCase())) {
    throw new RuleProblemError(ruleProblem("Alt can be missing or present, not \"{value}\".", { value }));
  }
  if (BOOLEAN_FIELDS.has(field) && !["true", "false"].includes(value.toLowerCase())) {
    throw new RuleProblemError(
      ruleProblem("{word} can be true or false, not \"{value}\".", { word: field, value })
    );
  }
  if (operator === "matches") {
    condition.pattern = compilePattern(value);
  }
  return condition;
}

function unquote(value: string): string {
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    return value.slice(1, -1).replace(/\\(["\\])/g, "$1");
  }
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replace(/\\(['\\])/g, "$1");
  }
  return value;
}

function compilePattern(value: string): RegExp {
  const delimited = /^\/(.+)\/([a-z]*)$/i.exec(value);
  const body = delimited?.[1] ?? value;
  const rawFlags = delimited?.[2] ?? "";
  const flags = new Set(["i"]);
  for (const flag of rawFlags.toLowerCase()) {
    if (["i", "m", "s", "u"].includes(flag)) flags.add(flag);
  }
  const budget = checkRegexBudget(body);
  if (budget.problem !== null) {
    throw new RuleProblemError(budget.problem);
  }
  try {
    return new RegExp(body, [...flags].join(""));
  } catch (error) {
    throw new RuleProblemError(invalidPattern(error));
  }
}

export interface RuleSignal extends FilterInput {
  /** Whether the post's own text carries an outbound link. */
  hasLink: boolean;
  /** Whether X labels the post as made with AI. */
  aiMade: boolean;
  /** Whether any of the post's own photos lacks alt text; null when it has no photo. */
  altMissing: boolean | null;
}

export function evaluateRules(signal: RuleSignal, rules: readonly CompiledRule[]): FilterDecision {
  return judgeRules(signal, rules).action;
}

/**
 * The same evaluation, keeping the rule that decided it. A post that is hidden without saying why
 * is indistinguishable from a post that is missing, so the deciding rule has to survive the
 * evaluation rather than be recomputed afterwards from a signal that may have moved on.
 */
export function judgeRules(
  signal: RuleSignal,
  rules: readonly CompiledRule[],
  ownProfile: string | null = null
): { action: FilterDecision; rule: CompiledRule | null } {
  // "hide" wins over "dim" when both match: the stronger action is the one the user asked for.
  let action: FilterDecision = "show";
  let decidedBy: CompiledRule | null = null;
  // On an account's own profile, a rule that does nothing but name accounts is set aside for that
  // account's posts: you went there to read them. A rule that also asks about words or media stays.
  const author = signal.handle?.toLowerCase().replace(/^@/, "") ?? null;
  const ownPosts = ownProfile !== null && author === ownProfile;
  for (const rule of rules) {
    if (ownPosts && namesOnlyAccounts(rule)) {
      continue;
    }
    const results = rule.conditions.map((condition) => matches(signal, condition));
    const matched = rule.combinator === "and" ? results.every(Boolean) : results.some(Boolean);
    if (!matched) {
      continue;
    }
    if (rule.action === "hide") {
      return { action: "hide", rule };
    }
    if (action === "show") {
      // The first rule to dim is the one that did it; a later dim changes nothing.
      action = "dim";
      decidedBy = rule;
    }
  }
  return { action, rule: decidedBy };
}

function namesOnlyAccounts(rule: CompiledRule): boolean {
  return (
    rule.conditions.length > 0 &&
    rule.conditions.every((condition) => condition.field === "handle" && condition.operator === "is" && !condition.negate)
  );
}

function matches(signal: RuleSignal, condition: RuleCondition): boolean {
  const result = evaluateCondition(signal, condition);
  return condition.negate ? !result : result;
}

function evaluateCondition(signal: RuleSignal, condition: RuleCondition): boolean {
  if (condition.field === "media") {
    const key = condition.value.toLowerCase() as FilterMediaKey;
    return signal.media[key] === true;
  }
  if (condition.field === "verified") {
    return signal.premium === (condition.value.toLowerCase() === "true");
  }
  if (condition.field === "link") {
    return signal.hasLink === (condition.value.toLowerCase() === "true");
  }
  if (condition.field === "ai") {
    return signal.aiMade === (condition.value.toLowerCase() === "true");
  }
  if (condition.field === "alt") {
    // A post with no photo has nothing to describe, so neither value matches it.
    if (signal.altMissing === null) return false;
    return signal.altMissing === (condition.value.toLowerCase() === "missing");
  }

  const haystack = condition.field === "handle" ? (signal.handle ?? "") : signal.text;
  if (condition.field === "handle" && signal.handle === null) {
    // A rule about the author cannot match a post whose author could not be read.
    return false;
  }
  return compare(haystack, condition);
}

function compare(haystack: string, condition: RuleCondition): boolean {
  if (condition.operator === "matches") {
    const pattern = condition.pattern;
    if (!pattern) return false;
    pattern.lastIndex = 0;
    return pattern.test(haystack);
  }
  const isHandleField = condition.field === "handle";
  const value = isHandleField ? condition.value.toLowerCase().replace(/^@/, "") : condition.value.toLowerCase();
  const subject = isHandleField ? haystack.toLowerCase().replace(/^@/, "") : haystack.toLowerCase();
  switch (condition.operator) {
    case "contains":
      return subject.includes(value);
    case "is":
      return subject === value;
    case "starts":
      return subject.startsWith(value);
    case "ends":
      return subject.endsWith(value);
    default:
      return false;
  }
}
