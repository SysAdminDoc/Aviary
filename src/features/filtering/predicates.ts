import { postAltMissing } from "../media/photo-alt.ts";
import { quotedPost } from "../media/extract.ts";
import { normalizeHandle } from "../../platform/handles.ts";
import { readInlineDisplayRaw } from "../../platform/inline-text.ts";
import { readMetricControl } from "../../platform/metric-count.ts";
import { checkRegexBudget } from "./regex-budget.ts";
import { describeRuleProblem, invalidPattern, type RuleProblem } from "./rule-problem.ts";
import {
  ENGAGEMENT_METRICS,
  type EngagementMetric,
  type FilterAction,
  type FilterMediaKey
} from "../../platform/settings.ts";
import { handleFromHref } from "./hidden-posts.ts";
import { judgeRules, type CompiledRule, type RuleSignal } from "./rules.ts";

export interface RefusedPattern {
  source: string;
  reason: string;
}

export interface CompiledFilters {
  /** Parsed field/operator/value rules; see ./rules.ts. */
  rules: CompiledRule[];
  keywords: string[];
  patterns: RegExp[];
  /** The text each pattern was written as, so a reason can quote the rule the user typed. */
  patternSources: string[];
  /**
   * The regex lines that did not become filters, with why.
   *
   * A refused pattern used to be dropped on the floor while the panel counted the raw input and
   * reported "Saved N regex rules", so a rule the budget rejected looked identical to one that
   * works. This is what lets the panel say which line is not running.
   */
  refusedPatterns: RefusedPattern[];
  whitelist: Set<string>;
  premium: FilterAction;
  media: Record<FilterMediaKey, boolean>;
  quotePosts: FilterAction;
  aiMadePosts: FilterAction;
  reposts: FilterAction;
  selfReposts: FilterAction;
  selfQuotes: FilterAction;
  hideGrokReplies: boolean;
  engagement: { action: FilterAction; metric: EngagementMetric; min: number };
  /** The account whose own profile is open, when its posts are exempt from handle-only rules. */
  ownProfile: string | null;
  generation: number;
}

export type FilterDecision = "show" | "hide" | "dim";

/**
 * Which side of the engine a predicate belongs on.
 *
 * A predicate is **structural** when it is one question about the shape of the article's own
 * subtree — "does it contain a photo?", "does it carry the verified badge?" — answerable by a
 * selector, with nothing read, compared, lowercased, or combined. Those are exactly the questions
 * `:has()` answers, so they are emitted as CSS by the engine and never run per article per batch.
 * They also self-correct: media that renders after the article was stamped is caught by the
 * stylesheet, where the JS pass had already marked the article done and would never look again.
 *
 * A predicate stays **in JS** when it needs a value the selector engine cannot produce: the post's
 * text, the author's handle after normalization, or a user-written rule combining several fields.
 * The whitelist stays in JS for a second reason — it is the only predicate that *overrides* a
 * structural hide, which a `:has()` rule cannot express against a handle it would have to read out
 * of an href. It is published to CSS as the `allow` decision instead, and every structural rule is
 * guarded on the article carrying no decision at all.
 *
 * The test for a future predicate: if you can write it as one selector against the article's
 * subtree, add it to `STRUCTURAL_SELECTORS` and it is both read and emitted from that one table.
 * Otherwise it belongs in `decide`.
 */
export type StructuralKey = FilterMediaKey | "premium" | "quote" | "ai" | "repost";

/** The row above a repost: X's repost icon, then a link to whoever reposted it. Pinned has no link. */
const REPOST_ROW_ICON = '[data-testid="socialContext"] [data-icon="icon-repost-fill"]';

/**
 * The older client's repost glyph, which has no name of its own. The same glyph is the post's
 * Repost button, so only one outside the action row counts: that's the "reposted" line above the
 * post. Its pinned and community lines draw other glyphs. The path prefix is the one Control Panel
 * for Twitter reads the older client's repost notifications by (insin/control-panel-for-twitter,
 * script.js, 2026-12-31).
 */
const LEGACY_REPOST_ICON =
  'svg path[d^="M4.75 3.79l4.603 4.3-1.706 1.8"]:not(:is(button, [role="button"], [role="group"], [data-engagement-action]) *)';

/**
 * Places X draws the label's sparkle for something else: the line above a post ("Bob reposted",
 * which has a kind with this icon) and buttons.
 */
const NOT_A_LABEL = ':not(:is([data-testid="socialContext"], button) *)';

export const STRUCTURAL_SELECTORS: Record<StructuralKey, readonly string[]> = {
  photo: ['[data-testid="tweetPhoto"] img[src*="pbs.twimg.com/media"]'],
  video: ['[data-testid="videoPlayer"]', '[data-testid="videoComponent"]'],
  gif: [
    '[data-testid="videoComponent"][aria-label*="GIF" i]',
    '[aria-label="Embedded video"][data-testid*="gif" i]'
  ],
  // The older client's badge carries a testid. The rebuilt one draws it from a sprite
  // (`#icon-verified-premium-color`, `-business-` and `-government-`, signed-in probe 2027-01-02),
  // with only a localized aria-label beside it, so the sprite is what matches in every language.
  premium: ['[data-testid="icon-verified"]', 'use[href^="#icon-verified"]', '[aria-label*="Verified" i]'],
  // The three shapes X has shipped for a quoted post. The third is the current one and is not
  // self-describing -- a bare role=link is also how X marks other cards -- so it is qualified by
  // the quoted author's name. That test is written as a descendant rather than a nested `:has()`,
  // which CSS does not allow inside another `:has()`; `quotedPost()` in media/extract.ts makes the
  // same distinction in JS, and a test holds the two to the same answer on the real capture.
  quote: [
    '[data-testid="quoteTweet"]',
    '[aria-labelledby="quoted"]',
    'div[role="link"][tabindex="0"] [data-testid="User-Name"]'
  ],
  // The labels X itself puts under a post, told apart by icon because the words come in every
  // language: "Made with AI" (the icon, then a span), "Made with Grok Imagine" (both in one span),
  // and the older client's "Made with AI", whose icon has no name of its own.
  ai: [
    `[data-icon="icon-sparkles-fill"]${NOT_A_LABEL} + span`,
    `span > [data-icon="icon-sparkles-fill"]${NOT_A_LABEL}`,
    `svg path[d^="M14 2c0 3.35.74 5.53 2.1 6.9"]${NOT_A_LABEL}`
  ],
  repost: [REPOST_ROW_ICON, LEGACY_REPOST_ICON]
};

/**
 * The structural predicates the current settings turn on, split by the action they take. The
 * engine renders this to CSS; nothing else decides what a structural filter does.
 */
export function structuralFilterPlan(filters: CompiledFilters): {
  hide: StructuralKey[];
  dim: StructuralKey[];
} {
  const hide: StructuralKey[] = [];
  if (filters.media.photo) {
    hide.push("photo");
  }
  if (filters.media.video) {
    // A GIF is a video player to X and to the media signal, so hiding video hides GIFs.
    hide.push("video", "gif");
  } else if (filters.media.gif) {
    hide.push("gif");
  }
  const dim: StructuralKey[] = [];
  if (filters.premium === "hide") {
    hide.push("premium");
  } else if (filters.premium === "dim") {
    dim.push("premium");
  }
  if (filters.quotePosts === "hide") {
    hide.push("quote");
  } else if (filters.quotePosts === "dim") {
    dim.push("quote");
  }
  if (filters.aiMadePosts === "hide") {
    hide.push("ai");
  } else if (filters.aiMadePosts === "dim") {
    dim.push("ai");
  }
  if (filters.reposts === "hide") {
    hide.push("repost");
  } else if (filters.reposts === "dim") {
    dim.push("repost");
  }
  return { hide, dim };
}

/**
 * Media, badges and labels inside a quoted post belong to the quoted author, so every structural key but
 * `quote` itself is scoped out of the three quote shapes. CSS cannot ask the JS question "does
 * this role=link carry an author", so the bare focusable card counts as a boundary here; media
 * inside a link card never matches these selectors anyway.
 */
const OUTSIDE_QUOTE =
  ':not([data-testid="quoteTweet"] *):not([aria-labelledby="quoted"] *):not(div[role="link"][tabindex="0"] *)';

/** Every selector for a set of structural keys, deduplicated, in table order. */
export function structuralSelectorsFor(keys: readonly StructuralKey[]): string[] {
  const seen = new Set<string>();
  for (const key of keys) {
    for (const selector of STRUCTURAL_SELECTORS[key]) {
      seen.add(key === "quote" ? selector : `${selector}${OUTSIDE_QUOTE}`);
    }
  }
  return [...seen];
}

function hasStructural(article: Element, key: StructuralKey): boolean {
  const matches = article.querySelectorAll(STRUCTURAL_SELECTORS[key].join(", "));
  if (key === "quote") return matches.length > 0;
  const quote = quotedPost(article);
  return [...matches].some((node) => !quote?.contains(node));
}

/** A count X rendered, or null when the post does not carry that metric in a readable form. */
export type EngagementCounts = Record<EngagementMetric, number | null>;

export interface FilterInput {
  text: string;
  handle: string | null;
  premium: boolean;
  media: Record<FilterMediaKey, boolean>;
  /** Whether the post text carries an outbound link. Absent on older callers. */
  hasLink?: boolean;
  /** Whether X labels the post as made with AI. Absent on older callers. */
  aiMade?: boolean;
  /** Whether the author reposted their own post. Absent on older callers. */
  selfRepost?: boolean;
  /** Whether the post quotes one of the author's own posts. Absent on older callers. */
  selfQuote?: boolean;
  /** Whether a photo of the post's own lacks alt text, null with no photo. Absent on older callers. */
  altMissing?: boolean | null;
  /** Reply, repost and like counts. Absent on older callers. */
  engagement?: EngagementCounts;
}

export interface TweetSignal {
  text: string;
  handle: string | null;
  premium: boolean;
  media: Record<FilterMediaKey, boolean>;
  hasLink: boolean;
  aiMade: boolean;
  selfRepost: boolean;
  selfQuote: boolean;
  altMissing: boolean | null;
  engagement: EngagementCounts;
}

export function compileFilters(input: {
  rules?: CompiledRule[];
  keywords: string[];
  regex: string[];
  whitelist: string[];
  premium: FilterAction;
  media: Record<string, boolean>;
  quotePosts?: FilterAction;
  aiMadePosts?: FilterAction;
  reposts?: FilterAction;
  selfReposts?: FilterAction;
  selfQuotes?: FilterAction;
  hideGrokReplies?: boolean;
  engagement?: { action: FilterAction; metric: EngagementMetric; min: number };
  ownProfile?: string | null;
  generation: number;
}): CompiledFilters {
  const keywords = input.keywords
    .map((value) => value.trim().toLowerCase())
    .filter((value) => value.length > 0);

  const patterns: RegExp[] = [];
  const patternSources: string[] = [];
  const refusedPatterns: RefusedPattern[] = [];
  for (const source of input.regex) {
    const compiled = compileRegexSource(source);
    if (compiled.pattern) {
      patterns.push(compiled.pattern);
      patternSources.push(source.trim());
    } else if (compiled.problem) {
      refusedPatterns.push({ source: source.trim(), reason: describeRuleProblem(compiled.problem) });
    }
  }

  const whitelist = new Set<string>();
  for (const handle of input.whitelist) {
    const normalized = normalizeHandle(handle);
    if (normalized) {
      whitelist.add(normalized);
    }
  }

  return {
    rules: input.rules ?? [],
    keywords,
    patterns,
    patternSources,
    refusedPatterns,
    whitelist,
    premium: input.premium,
    media: {
      photo: Boolean(input.media.photo),
      video: Boolean(input.media.video),
      gif: Boolean(input.media.gif)
    },
    quotePosts: input.quotePosts ?? "off",
    aiMadePosts: input.aiMadePosts ?? "off",
    reposts: input.reposts ?? "off",
    selfReposts: input.selfReposts ?? "off",
    selfQuotes: input.selfQuotes ?? "off",
    hideGrokReplies: Boolean(input.hideGrokReplies),
    engagement: input.engagement ?? { action: "off", metric: "likes", min: 0 },
    ownProfile: input.ownProfile ?? null,
    generation: input.generation
  };
}

/** Whether the author is allowlisted, which outranks every other predicate on either side. */
export function isExempt(signal: FilterInput, filters: CompiledFilters): boolean {
  return signal.handle !== null && signal.handle !== "" && filters.whitelist.has(signal.handle);
}

/**
 * Why a post was suppressed. Carried out of the decision rather than worked out again afterwards:
 * a reason recomputed from the signal is a second implementation of the filter, and the two would
 * eventually disagree about a post the reader is looking at.
 */
export type FilterCause =
  | { kind: "grok" }
  | { kind: "selfRepost" }
  | { kind: "selfQuote" }
  | { kind: "rule"; label: string }
  | { kind: "keyword"; label: string }
  | { kind: "regex"; label: string }
  | { kind: "engagement"; metric: EngagementMetric; min: number };

export interface FilterVerdict {
  action: FilterDecision;
  /** Null when nothing suppressed the post, including when the allowlist exempted it. */
  cause: FilterCause | null;
}

/**
 * The JS half of the decision: allowlist, user rules, keywords, regexes, engagement floor. The
 * media, verified, quote and AI label predicates are structural and live in the stylesheet the engine emits
 * — see `structuralFilterPlan`. A "show" here means "nothing the JS half owns matched", which is
 * what lets the structural rules take it from there.
 */
export function judge(signal: FilterInput, filters: CompiledFilters): FilterVerdict {
  if (isExempt(signal, filters)) {
    return { action: "show", cause: null };
  }

  if (filters.hideGrokReplies && signal.handle?.toLowerCase() === "grok") {
    return { action: "hide", cause: { kind: "grok" } };
  }

  if (filters.selfReposts !== "off" && signal.selfRepost) {
    return { action: filters.selfReposts, cause: { kind: "selfRepost" } };
  }

  if (filters.selfQuotes !== "off" && signal.selfQuote) {
    return { action: filters.selfQuotes, cause: { kind: "selfQuote" } };
  }

  if (filters.rules.length > 0) {
    const ruled = judgeRules(asRuleSignal(signal), filters.rules, filters.ownProfile);
    if (ruled.action !== "show" && ruled.rule) {
      return {
        action: ruled.action,
        // The sentence around the label already says hidden or dimmed, so the rule's own verb goes.
        cause: {
          kind: "rule",
          label: ruled.rule.title ?? ruled.rule.source.replace(/^(?:dim|hide)\s*:\s*/i, "")
        }
      };
    }
  }

  if (filters.keywords.length > 0) {
    const text = signal.text.toLowerCase();
    for (const keyword of filters.keywords) {
      if (text.includes(keyword)) {
        return { action: "hide", cause: { kind: "keyword", label: keyword } };
      }
    }
  }

  for (const [index, pattern] of filters.patterns.entries()) {
    pattern.lastIndex = 0;
    if (pattern.test(signal.text)) {
      return {
        action: "hide",
        cause: { kind: "regex", label: filters.patternSources[index] ?? String(pattern) }
      };
    }
  }

  // Structural in spirit but not in form: it reads a number out of the page and compares it, which
  // no selector can do. A post whose count could not be read is never filtered on it -- an
  // unreadable signal is not evidence of a low one.
  const floor = filters.engagement;
  if (floor.action !== "off" && floor.min > 0) {
    const count = signal.engagement?.[floor.metric] ?? null;
    if (count !== null && count < floor.min) {
      return {
        action: floor.action,
        cause: { kind: "engagement", metric: floor.metric, min: floor.min }
      };
    }
  }

  return { action: "show", cause: null };
}

export function decide(signal: FilterInput, filters: CompiledFilters): FilterDecision {
  return judge(signal, filters).action;
}

/**
 * The exact count behind one of X's action buttons.
 *
 * The button's own `aria-label` carries the unrounded number ("11636 Likes. Like") where the
 * visible text is abbreviated to "11K", and it is present at zero ("0 Replies. Reply") where the
 * visible text is empty. The label is localized, so the words around the number are ignored.
 * A count written in a unit the shared reader doesn't know comes back as null, and a post without
 * a readable count is never filtered on it.
 */
export function readEngagementCount(article: Element, metric: EngagementMetric): number | null {
  const button = article.querySelector(ENGAGEMENT_BUTTONS[metric]);
  if (!button) {
    return null;
  }
  const reading = readMetricControl(button);
  return typeof reading === "number" ? reading : null;
}

const ENGAGEMENT_BUTTONS: Record<EngagementMetric, string> = {
  replies: '[data-testid="reply"]',
  reposts: '[data-testid="retweet"], [data-testid="unretweet"]',
  likes: '[data-testid="like"], [data-testid="unlike"]'
};

/**
 * Widens a signal to the rule shape without spreading it: the extracted signal computes its
 * structural fields lazily, and a spread would read every one of them to build the copy.
 */
function asRuleSignal(signal: FilterInput): RuleSignal {
  return {
    get text() {
      return signal.text;
    },
    get handle() {
      return signal.handle;
    },
    get premium() {
      return signal.premium;
    },
    get media() {
      return signal.media;
    },
    get hasLink() {
      return signal.hasLink === true;
    },
    get aiMade() {
      return signal.aiMade === true;
    },
    get altMissing() {
      return signal.altMissing ?? null;
    },
    get engagement() {
      return signal.engagement ?? EMPTY_ENGAGEMENT;
    }
  };
}

const EMPTY_ENGAGEMENT: EngagementCounts = { replies: null, reposts: null, likes: null };

/**
 * Every field is read on first access and remembered, because most of them are never asked for.
 * A post the allowlist exempts costs one handle read; a configuration with no rule naming `media`
 * or `verified` never runs those queries at all. The engine's own media and verified predicates
 * are answered by the stylesheet now, so this is the only thing that would still have paid for
 * them per article per batch.
 */
export function extractTweetSignal(article: Element): TweetSignal {
  let text: string | undefined;
  let handle: string | null | undefined;
  let premium: boolean | undefined;
  let media: Record<FilterMediaKey, boolean> | undefined;
  let hasLink: boolean | undefined;
  let aiMade: boolean | undefined;
  let selfRepost: boolean | undefined;
  let selfQuote: boolean | undefined;
  let altMissing: boolean | null | undefined;
  let engagement: EngagementCounts | undefined;

  return {
    get text() {
      return (text ??= readText(article));
    },
    get handle() {
      if (handle === undefined) {
        handle = readHandle(article);
      }
      return handle;
    },
    get premium() {
      return (premium ??= hasStructural(article, "premium"));
    },
    get media() {
      return (media ??= readMedia(article));
    },
    get hasLink() {
      return (hasLink ??= readHasLink(article));
    },
    get aiMade() {
      return (aiMade ??= hasStructural(article, "ai"));
    },
    get selfRepost() {
      return (selfRepost ??= readSelfRepost(article, this.handle));
    },
    get selfQuote() {
      return (selfQuote ??= readSelfQuote(article, this.handle));
    },
    get altMissing() {
      if (altMissing === undefined) altMissing = postAltMissing(article);
      return altMissing;
    },
    get engagement() {
      return (engagement ??= readEngagement(article));
    }
  };
}

function readEngagement(article: Element): EngagementCounts {
  const counts = {} as EngagementCounts;
  for (const metric of ENGAGEMENT_METRICS) {
    counts[metric] = readEngagementCount(article, metric);
  }
  return counts;
}

/**
 * The post's own words, and only those.
 *
 * A media-only post carries no `tweetText` node at all, and falling back to the article's whole
 * text made the haystack the display name, the handle, the relative timestamp and the engagement
 * counts. A keyword rule then hid a photo because its author is called "Crypto Guy", and told the
 * reader their keyword did it; a numeric pattern matched the like count and stopped matching as
 * the count ticked over. An empty string is the honest answer: the structural and media predicates
 * already describe a post that has no words.
 */
function readText(article: Element): string {
  const textNodes = article.querySelectorAll('[data-testid="tweetText"]');
  return Array.from(textNodes, readInlineDisplayRaw).join("\n");
}

function readMedia(article: Element): Record<FilterMediaKey, boolean> {
  const media: Record<FilterMediaKey, boolean> = {
    photo: hasStructural(article, "photo"),
    video: hasStructural(article, "video"),
    gif: hasStructural(article, "gif")
  };
  if (media.gif) {
    media.video = true;
  }
  return media;
}

/**
 * A link the author put in the post, and only that.
 *
 * The article also contains the author's own profile link, the timestamp permalink, and whatever
 * a quoted post or a card brought with it. Falling back to the whole article when there is no
 * `tweetText` node -- which is every media-only post -- meant `link is true` matched all of them,
 * so a rule written to hide link spam hid a photo instead. This is the same fallback that was
 * taken out of `readText` above, for the same reason.
 *
 * A post with no words has no link of the author's, and false is the honest answer. If a rule
 * should reach card or quote chrome, that is a different question and deserves its own predicate.
 */
function readHasLink(article: Element): boolean {
  const textNodes = article.querySelectorAll('[data-testid="tweetText"]');
  for (const node of Array.from(textNodes)) {
    if (node.querySelector('a[href^="http"], a[href^="/t.co/"], a[href*="t.co/"]') !== null) {
      return true;
    }
  }
  return false;
}

/** A repost whose row links to the post's own author: someone bumping their own post. */
function readSelfRepost(article: Element, handle: string | null): boolean {
  if (!handle) return false;
  const reposter = handleFromHref(reposterLink(article)?.getAttribute("href") ?? null);
  return reposter !== null && reposter === handle;
}

/** The link to whoever reposted the post, on either client, or null when it isn't a repost. */
function reposterLink(article: Element): Element | null {
  const row = article.querySelector(REPOST_ROW_ICON)?.closest('[data-testid="socialContext"]');
  if (row) return row.querySelector("a[href]");
  if (!article.querySelector(LEGACY_REPOST_ICON)) return null;
  // The older client puts the "reposted" line inside the link to the reposter.
  const line = article.querySelector('[data-testid="socialContext"]');
  return line?.closest("a[href]") ?? line?.querySelector("a[href]") ?? null;
}

/** A post quoting one of its author's own posts. The rebuilt frame names its post in `data-href`. */
function readSelfQuote(article: Element, handle: string | null): boolean {
  if (!handle) return false;
  const quote = quotedPost(article);
  if (!quote) return false;
  const quoted =
    handleFromHref(quote.getAttribute("data-href")) ??
    handleFromHref(quote.querySelector('[data-testid="User-Name"] a[href]')?.getAttribute("href") ?? null);
  return quoted !== null && quoted === handle;
}

function readHandle(article: Element): string | null {
  const userName = article.querySelector('[data-testid="User-Name"]');
  // Every profile link, not just relative ones: the saved captures rewrite hrefs to absolute
  // URLs, so a relative-only selector reads every author as unknown when tested against them.
  // handleFromHref strips the origin first and is the same reader the hide feature uses.
  const links = userName?.querySelectorAll("a[href]") ?? [];
  for (const link of Array.from(links)) {
    const candidate = handleFromHref(link.getAttribute("href"));
    if (candidate) {
      return candidate;
    }
  }
  return null;
}

/** Every line of a regex list that won't run, for the editor to point at. Blank lines are fine. */
export function regexLineProblems(lines: readonly string[]): Array<{ line: number; problem: RuleProblem }> {
  return lines.flatMap((source, index) => {
    const { problem } = compileRegexSource(source);
    return problem ? [{ line: index + 1, problem }] : [];
  });
}

/**
 * Compiles one regex line, or says why it will not run.
 *
 * A blank line is neither: it is skipped without being reported, because an empty line in a
 * textarea is not something the user got wrong.
 */
function compileRegexSource(source: string): { pattern: RegExp | null; problem: RuleProblem | null } {
  const trimmed = source.trim();
  if (trimmed.length === 0) {
    return { pattern: null, problem: null };
  }

  try {
    const match = /^\/(.+)\/([a-z]*)$/i.exec(trimmed);
    const body = match?.[1];
    const flags = match?.[2] ?? "";
    // Bounded before compiling: these run against every article in every batch, and JavaScript
    // offers no way to abort a match once it is away.
    const budget = checkRegexBudget(body ?? trimmed);
    if (budget.problem !== null) {
      return { pattern: null, problem: budget.problem };
    }
    if (match && body) {
      return { pattern: new RegExp(body, sanitizeFlags(flags)), problem: null };
    }
    return { pattern: new RegExp(trimmed, "i"), problem: null };
  } catch (error) {
    return { pattern: null, problem: invalidPattern(error) };
  }
}

function sanitizeFlags(input: string): string {
  const allowed = new Set(["i", "m", "s", "u"]);
  const flags: string[] = [];
  for (const flag of input.toLowerCase()) {
    if (allowed.has(flag) && !flags.includes(flag)) {
      flags.push(flag);
    }
  }
  if (!flags.includes("i")) {
    flags.push("i");
  }
  return flags.join("");
}
