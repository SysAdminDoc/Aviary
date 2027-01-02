import {
  applyKnownSettingsPatch,
  cloneSettings,
  diffKnownSettings,
  normalizeSettings,
  readSettingsEnvelope,
  SETTINGS_KEY,
  type AviarySettings
} from "../../platform/settings.ts";
import { readStored, type StorageGateway } from "../../platform/storage.ts";
import { withStorageLock } from "../../platform/storage-lock.ts";
import {
  previewRuleSetImport,
  type RuleSetImportMode,
  type RuleSetImportPlan
} from "./rules.ts";

export interface RuleImportContext {
  settings: AviarySettings;
  storage: StorageGateway;
  mutateSettings?: <T>(
    mutator: (latest: AviarySettings) => {
      next?: AviarySettings;
      result: T;
      sync?: (target: AviarySettings, committed: AviarySettings) => void;
    }
  ) => Promise<T>;
}

export type RuleSetChange = { enabled: boolean } | { remove: true };

export interface RuleSetChangeOutcome {
  sets: AviarySettings["filter"]["ruleSets"];
  found: boolean;
}

/**
 * Switches one kept rule set on or off, or removes it, against the latest stored settings. The
 * sets are saved as one list, so a toggle written from this tab's copy would drop a set another
 * tab imported since. Returns the sets as stored, and whether the set was still there to change.
 */
export async function changeRuleSetAtomic(
  ctx: RuleImportContext,
  id: string,
  change: RuleSetChange
): Promise<RuleSetChangeOutcome> {
  const copySets = (sets: AviarySettings["filter"]["ruleSets"]): AviarySettings["filter"]["ruleSets"] =>
    sets.map((set) => ({ ...set, lines: [...set.lines] }));
  const syncSets = (target: AviarySettings, committed: AviarySettings): void => {
    target.filter.ruleSets = copySets(committed.filter.ruleSets);
  };
  const changed = (latest: AviarySettings): AviarySettings | null => {
    if (!latest.filter.ruleSets.some((set) => set.id === id)) return null;
    const next = cloneSettings(latest);
    next.filter.ruleSets =
      "remove" in change
        ? next.filter.ruleSets.filter((set) => set.id !== id)
        : next.filter.ruleSets.map((set) => (set.id === id ? { ...set, enabled: change.enabled } : set));
    return next;
  };

  if (ctx.mutateSettings) {
    return ctx.mutateSettings<RuleSetChangeOutcome>((latest) => {
      const next = changed(latest);
      // Another tab removed it. Nothing is written, and this tab stops filtering by it too.
      if (!next) return { result: { sets: copySets(latest.filter.ruleSets), found: false }, sync: syncSets };
      const sets = copySets(normalizeSettings(cloneSettings(next)).filter.ruleSets);
      return { next, result: { sets, found: true }, sync: syncSets };
    });
  }

  return withStorageLock(SETTINGS_KEY, async (fence) => {
    const current = await readStored<unknown>(ctx.storage, SETTINGS_KEY, cloneSettings(ctx.settings), "write");
    const envelope = readSettingsEnvelope(current);
    const next = changed(envelope.settings);
    if (!next) {
      syncSets(ctx.settings, envelope.settings);
      return { sets: copySets(envelope.settings.filter.ruleSets), found: false };
    }
    const normalized = normalizeSettings(next);
    const toStore =
      envelope.fromFuture && envelope.future
        ? applyKnownSettingsPatch(envelope.future, diffKnownSettings(envelope.settings, normalized))
        : normalized;
    await ctx.storage.set(SETTINGS_KEY, toStore, fence);
    syncSets(ctx.settings, normalized);
    return { sets: copySets(normalized.filter.ruleSets), found: true };
  });
}

/**
 * Applies a portable rule set against the latest stored settings, not the tab's boot snapshot.
 * The live object changes only after the durable write succeeds.
 */
export async function applyFilterRuleImportAtomic(
  ctx: RuleImportContext,
  payload: string,
  mode: RuleSetImportMode
): Promise<RuleSetImportPlan> {
  const syncRules = (target: AviarySettings, committed: AviarySettings): void => {
    target.filter.rules = [...committed.filter.rules];
    target.filter.ruleSets = committed.filter.ruleSets.map((set) => ({ ...set, lines: [...set.lines] }));
  };
  const planFor = (latest: AviarySettings): RuleSetImportPlan =>
    previewRuleSetImport(payload, latest.filter.rules, Date.now(), latest.filter.ruleSets)[mode];
  // A set kept as its own layer leaves My rules alone, and the other way round.
  const write = (next: AviarySettings, plan: RuleSetImportPlan): void => {
    if (plan.ruleSets) next.filter.ruleSets = plan.ruleSets;
    else next.filter.rules = [...plan.lines];
  };

  if (ctx.mutateSettings) {
    return ctx.mutateSettings((latest) => {
      const plan = planFor(latest);
      if (plan.errors.length > 0) return { result: plan };
      const next = cloneSettings(latest);
      write(next, plan);
      return { next, result: plan, sync: syncRules };
    });
  }

  return withStorageLock(SETTINGS_KEY, async (fence) => {
    const current = await readStored<unknown>(ctx.storage, SETTINGS_KEY, cloneSettings(ctx.settings), "write");
    const envelope = readSettingsEnvelope(current);
    const latest = envelope.settings;
    const plan = planFor(latest);
    if (plan.errors.length > 0) return plan;

    const next = cloneSettings(latest);
    write(next, plan);
    const normalized = normalizeSettings(next);
    const toStore =
      envelope.fromFuture && envelope.future
        ? applyKnownSettingsPatch(envelope.future, diffKnownSettings(latest, normalized))
        : normalized;
    await ctx.storage.set(SETTINGS_KEY, toStore, fence);
    syncRules(ctx.settings, normalized);
    return plan;
  });
}
