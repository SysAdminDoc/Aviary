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
  };

  if (ctx.mutateSettings) {
    return ctx.mutateSettings((latest) => {
      const plan = previewRuleSetImport(payload, latest.filter.rules)[mode];
      if (plan.errors.length > 0) return { result: plan };
      const next = cloneSettings(latest);
      next.filter.rules = [...plan.lines];
      return { next, result: plan, sync: syncRules };
    });
  }

  return withStorageLock(SETTINGS_KEY, async (fence) => {
    const current = await readStored<unknown>(ctx.storage, SETTINGS_KEY, cloneSettings(ctx.settings), "write");
    const envelope = readSettingsEnvelope(current);
    const latest = envelope.settings;
    const plan = previewRuleSetImport(payload, latest.filter.rules)[mode];
    if (plan.errors.length > 0) return plan;

    const next = cloneSettings(latest);
    next.filter.rules = [...plan.lines];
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
