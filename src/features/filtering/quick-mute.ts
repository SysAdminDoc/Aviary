import {
  applyKnownSettingsPatch,
  cloneSettings,
  diffKnownSettings,
  normalizeSettings,
  readSettingsEnvelope,
  SETTINGS_KEY,
  type AviarySettings
} from "../../platform/settings.ts";
import { EMOJI_PATTERN } from "../../platform/inline-text.ts";
import { readStored, type StorageGateway } from "../../platform/storage.ts";
import { withStorageLock } from "../../platform/storage-lock.ts";
import { compileRules } from "./rules.ts";

export const QUICK_MUTE_MAX_PHRASE_LENGTH = 120;
export const QUICK_MUTE_MAX_RULES = 100;

export type QuickMuteRuleResult =
  | { ok: true; phrase: string; rule: string }
  | { ok: false; reason: "empty" | "too-long" | "invalid" };

export interface QuickMuteStoreContext {
  settings: AviarySettings;
  storage?: StorageGateway;
  saveSettings: () => Promise<void>;
  mutateSettings?: <T>(
    mutator: (latest: AviarySettings) => {
      next?: AviarySettings;
      result: T;
      sync?: (target: AviarySettings, committed: AviarySettings) => void;
    }
  ) => Promise<T>;
}

export type QuickMuteAddOutcome =
  | { ok: true; enabledFilter: boolean }
  | { ok: false; reason: "duplicate" | "limit" };

const STOP_WORDS = new Set([
  "about", "after", "again", "against", "because", "before", "being", "between",
  "could", "does", "doing", "during", "every", "first", "from", "have", "having",
  "here", "hers", "herself", "himself", "into", "just", "like", "make", "more",
  "most", "much", "must", "only", "other", "ours", "over", "same", "should",
  "some", "such", "than", "that", "their", "theirs", "them", "themselves", "then",
  "there", "these", "they", "this", "those", "through", "under", "very", "want",
  "were", "what", "when", "where", "which", "while", "with", "would", "your", "yours"
]);

/**
 * Normalizes a user-supplied phrase (stripping all ASCII control characters to match
 * `normalizeSettings()` -> `stringArray()`) and constructs a validated
 * `hide: text contains "<phrase>"` rule that round-trips cleanly through `compileRules`.
 */
export function buildQuickMuteRule(rawPhrase: string): QuickMuteRuleResult {
  const phrase = rawPhrase
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();

  if (phrase.length === 0) {
    return { ok: false, reason: "empty" };
  }
  if (phrase.length > QUICK_MUTE_MAX_PHRASE_LENGTH) {
    return { ok: false, reason: "too-long" };
  }

  const escaped = phrase.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const rule = `hide: text contains "${escaped}"`;
  const compiled = compileRules([rule]);
  if (
    compiled.errors.length > 0 ||
    compiled.rules.length !== 1 ||
    compiled.rules[0]?.conditions.length !== 1 ||
    compiled.rules[0].conditions[0]?.value !== phrase
  ) {
    return { ok: false, reason: "invalid" };
  }
  return { ok: true, phrase, rule };
}

/**
 * Appends one validated mute rule atomically against the latest stored settings so concurrent
 * tabs never overwrite each other's `filter.rules`. Falls back to `saveSettings()` when no
 * storage gateway is attached (unit test stubs).
 */
export async function applyQuickMuteAddAtomic(
  ctx: QuickMuteStoreContext,
  rule: string
): Promise<QuickMuteAddOutcome> {
  const normalizedCandidate = rule.trim().toLowerCase();

  const syncFilterState = (target: AviarySettings, committed: AviarySettings): void => {
    target.filter.rules = [...committed.filter.rules];
    target.filter.enabled = committed.filter.enabled;
  };

  if (ctx.mutateSettings) {
    return ctx.mutateSettings<QuickMuteAddOutcome>((latest) => {
      if (latest.filter.rules.some((entry) => entry.trim().toLowerCase() === normalizedCandidate)) {
        return { result: { ok: false, reason: "duplicate" } as const };
      }
      if (latest.filter.rules.length >= QUICK_MUTE_MAX_RULES) {
        return { result: { ok: false, reason: "limit" } as const };
      }
      const next = cloneSettings(latest);
      const enabledFilter = !next.filter.enabled;
      next.filter.rules = [...next.filter.rules, rule];
      if (enabledFilter) {
        next.filter.enabled = true;
      }
      return { next, result: { ok: true, enabledFilter } as const, sync: syncFilterState };
    });
  }

  if (ctx.storage) {
    const storage = ctx.storage;
    return withStorageLock(SETTINGS_KEY, async (fence) => {
      const current = await readStored<unknown>(storage, SETTINGS_KEY, cloneSettings(ctx.settings), "write");
      const envelope = readSettingsEnvelope(current);
      const latest = envelope.settings;
      if (latest.filter.rules.some((entry) => entry.trim().toLowerCase() === normalizedCandidate)) {
        return { ok: false, reason: "duplicate" } as const;
      }
      if (latest.filter.rules.length >= QUICK_MUTE_MAX_RULES) {
        return { ok: false, reason: "limit" } as const;
      }

      const next = cloneSettings(latest);
      const enabledFilter = !next.filter.enabled;
      next.filter.rules = [...next.filter.rules, rule];
      if (enabledFilter) {
        next.filter.enabled = true;
      }
      const normalized = normalizeSettings(next);
      const payload =
        envelope.fromFuture && envelope.future
          ? applyKnownSettingsPatch(envelope.future, diffKnownSettings(latest, normalized))
          : normalized;
      await storage.set(SETTINGS_KEY, payload, fence);
      syncFilterState(ctx.settings, normalized);
      return { ok: true, enabledFilter } as const;
    });
  }

  const previousRules = [...ctx.settings.filter.rules];
  const previousEnabled = ctx.settings.filter.enabled;
  if (previousRules.some((entry) => entry.trim().toLowerCase() === normalizedCandidate)) {
    return { ok: false, reason: "duplicate" };
  }
  if (previousRules.length >= QUICK_MUTE_MAX_RULES) {
    return { ok: false, reason: "limit" };
  }
  const enabledFilter = !previousEnabled;
  ctx.settings.filter.rules = [...previousRules, rule];
  if (enabledFilter) {
    ctx.settings.filter.enabled = true;
  }
  try {
    await ctx.saveSettings();
    return { ok: true, enabledFilter };
  } catch (error) {
    ctx.settings.filter.rules = previousRules;
    ctx.settings.filter.enabled = previousEnabled;
    throw error;
  }
}

/**
 * Undoes a single quick-muted rule atomically against the latest stored settings so rules added
 * in other tabs are preserved and filters stay enabled if any other rules remain.
 */
export async function applyQuickMuteUndoAtomic(
  ctx: QuickMuteStoreContext,
  rule: string,
  enabledFilter: boolean
): Promise<void> {
  const syncFilterState = (target: AviarySettings, committed: AviarySettings): void => {
    target.filter.rules = [...committed.filter.rules];
    target.filter.enabled = committed.filter.enabled;
  };

  if (ctx.mutateSettings) {
    await ctx.mutateSettings((latest) => {
      const next = cloneSettings(latest);
      const removeIdx = next.filter.rules.lastIndexOf(rule);
      if (removeIdx !== -1) {
        next.filter.rules.splice(removeIdx, 1);
      }
      if (enabledFilter && next.filter.rules.length === 0) {
        next.filter.enabled = false;
      }
      return { next, result: undefined, sync: syncFilterState };
    });
    return;
  }

  if (ctx.storage) {
    const storage = ctx.storage;
    await withStorageLock(SETTINGS_KEY, async (fence) => {
      const current = await readStored<unknown>(storage, SETTINGS_KEY, cloneSettings(ctx.settings), "write");
      const envelope = readSettingsEnvelope(current);
      const latest = envelope.settings;
      const next = cloneSettings(latest);
      const removeIdx = next.filter.rules.lastIndexOf(rule);
      if (removeIdx !== -1) {
        next.filter.rules.splice(removeIdx, 1);
      }
      if (enabledFilter && next.filter.rules.length === 0) {
        next.filter.enabled = false;
      }
      const normalized = normalizeSettings(next);
      const payload =
        envelope.fromFuture && envelope.future
          ? applyKnownSettingsPatch(envelope.future, diffKnownSettings(latest, normalized))
          : normalized;
      await storage.set(SETTINGS_KEY, payload, fence);
      syncFilterState(ctx.settings, normalized);
    });
    return;
  }

  const previousRules = [...ctx.settings.filter.rules];
  const previousEnabled = ctx.settings.filter.enabled;
  const nextRules = [...previousRules];
  const removeIdx = nextRules.lastIndexOf(rule);
  if (removeIdx !== -1) {
    nextRules.splice(removeIdx, 1);
  }
  ctx.settings.filter.rules = nextRules;
  if (enabledFilter && nextRules.length === 0) {
    ctx.settings.filter.enabled = false;
  }
  try {
    await ctx.saveSettings();
  } catch (error) {
    ctx.settings.filter.rules = previousRules;
    ctx.settings.filter.enabled = previousEnabled;
    throw error;
  }
}

const BETWEEN_WORDS = new RegExp(String.raw`(?:\s|…|\.{2,}|[\u2013\u2014]|${EMOJI_PATTERN})+`, "u");

/**
 * Extracts bounded, deduplicated word/hashtag quick-pick suggestions from a post's own text.
 * Skips URLs, handles, punctuation-only tokens, and common short stop words.
 */
export function extractQuickMuteSuggestions(postText: string, maxSuggestions = 6): string[] {
  if (!postText || maxSuggestions <= 0) return [];
  const withoutUrls = postText.replace(/https?:\/\/\S+/gi, " ");
  const seen = new Set<string>();
  const results: string[] = [];

  for (const rawToken of withoutUrls.split(BETWEEN_WORDS)) {
    if (results.length >= maxSuggestions) break;
    if (!rawToken || rawToken.startsWith("@")) continue;
    const cleaned = rawToken.replace(/^[^\p{L}\p{N}#]+|[^\p{L}\p{N}]+$/gu, "");
    if (cleaned.length < 3 || cleaned.length > 40) continue;
    if (!cleaned.startsWith("#") && cleaned.length < 4) continue;
    if (/^\d+$/.test(cleaned)) continue;
    const key = cleaned.replace(/^#/, "").toLowerCase();
    if (STOP_WORDS.has(key) || seen.has(key)) continue;
    seen.add(key);
    results.push(cleaned);
  }

  return results;
}
