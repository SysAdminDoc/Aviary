import { FEATURE_SWITCH_MESSAGE, type FeatureSwitchAnswer } from "../../extension/update-check.ts";
import {
  FEATURE_SWITCH_ROW,
  overrideKey,
  rowsToSwitchOff,
  type BrokenFeatureRow,
  type SwitchedOffFeature
} from "../../extension/broken-features.ts";
import { AVIARY_VERSION } from "../../platform/build-version.ts";
import { isLocalOnly } from "../integrations/network-policy.ts";
import { requestDownloadPermissionSurface } from "../media/downloader.ts";
import type { FeatureContext, FeatureModule } from "../registry.ts";
import { ft } from "./feature-i18n.ts";
import { removeFeatureToast, showFeatureToast } from "./feature-toast.ts";

const FEATURE_ID = "core.featureSwitch";
/** Which rows this profile has been told about, so each is said once. */
const TOLD_KEY = "aviary.featureSwitch.told.v1";
/** A page load waits this long for the kept list, then starts without it. */
const BOOT_WAIT_MS = 800;
/** Turning the switch on may have to fetch the list first. */
const TURNED_ON_WAIT_MS = 12_000;
const TOAST_MS = 30_000;

let rows: BrokenFeatureRow[] = [];
let off: SwitchedOffFeature[] = [];
let lastKey: string | undefined;
let wanted: boolean | undefined;
let chain: Promise<void> = Promise.resolve();
/** Which ask an answer belongs to, so a late one from an earlier ask can't replace a newer list. */
let asked = 0;

/**
 * Keeps a feature X has broken off until the version that fixes it, when the reader opts in.
 *
 * Extension only, off by default and off in Local-only mode. It's registered right after ad
 * protection and waits briefly during start-up for the list the background keeps, so a broken
 * feature doesn't start and then stop. Each row can be turned on anyway from the panel.
 */
export const featureSwitchFeature: FeatureModule = {
  id: FEATURE_ID,
  title: "Switch off broken features",
  category: "core",

  init(ctx) {
    return queue(ctx, BOOT_WAIT_MS);
  },

  apply(ctx) {
    // Never held up: the pass over the page goes on while the list is read.
    void queue(ctx, TURNED_ON_WAIT_MS);
  },

  destroy() {
    rows = [];
    off = [];
    lastKey = undefined;
    wanted = undefined;
    asked += 1;
    removeFeatureToast(FEATURE_ID);
  }
};

/** What this page has switched off, for the panel. */
export function switchedOffFeatures(): readonly SwitchedOffFeature[] {
  return off;
}

function queue(ctx: FeatureContext, waitMs: number): Promise<void> {
  return enqueue(ctx, () => follow(ctx, waitMs));
}

function enqueue(ctx: FeatureContext, step: () => Promise<void>): Promise<void> {
  const run = chain.then(step);
  chain = run.catch((error: unknown) => {
    ctx.diagnostics.warn("The broken-feature list couldn't be applied", {
      error: error instanceof Error ? error.message : String(error)
    });
  });
  return chain;
}

async function follow(ctx: FeatureContext, waitMs: number): Promise<void> {
  const wants = ctx.settings.privacy.featureSwitch && !isLocalOnly();
  const overrides = ctx.settings.privacy.featureSwitchOverrides;
  // Features the panel registers later can be on the list too.
  const known = ctx.registry?.ids().length ?? 0;
  const key = `${wants}|${overrides.join(",")}|${known}`;
  if (key === lastKey) return;
  const fromOff = wanted === false;
  const turnedOn = wants && wanted !== true;
  lastKey = key;
  wanted = wants;
  if (!wants) {
    rows = [];
  } else if (turnedOn) {
    const answer = await ask(ctx, waitMs);
    if (answer?.ok) rows = answer.rows;
    if (answer?.ok && !answer.access && fromOff) needAccess(ctx);
  }
  await reconcile(ctx);
}

async function ask(ctx: FeatureContext, waitMs: number): Promise<FeatureSwitchAnswer | undefined> {
  const ticket = asked += 1;
  try {
    const sent = globalThis.chrome?.runtime?.sendMessage?.({ type: FEATURE_SWITCH_MESSAGE }) as
      | Promise<FeatureSwitchAnswer | undefined>
      | undefined;
    if (!sent) return undefined;
    let waited = false;
    const answer = await Promise.race([
      sent,
      new Promise<undefined>((resolve) => {
        setTimeout(() => {
          waited = true;
          resolve(undefined);
        }, waitMs);
      })
    ]);
    // The day's first read fetches the list before answering, which can outlast the wait. The page
    // has started by then, so the list still applies when it lands instead of waiting for a reload.
    if (waited) {
      sent.then(
        (late) => {
          if (!late?.ok || ticket !== asked || !wanted) return;
          void enqueue(ctx, async () => {
            if (ticket !== asked || !wanted) return;
            rows = late.rows;
            await reconcile(ctx);
          });
        },
        () => undefined
      );
    }
    return answer;
  } catch (error) {
    ctx.diagnostics.warn("Could not read the broken-feature list", {
      error: error instanceof Error ? error.message : String(error)
    });
    return undefined;
  }
}

async function reconcile(ctx: FeatureContext): Promise<void> {
  const registry = ctx.registry;
  if (!registry) return;
  const next = wanted
    ? rowsToSwitchOff(rows, {
        knownIds: registry.ids(),
        currentVersion: AVIARY_VERSION,
        overrides: ctx.settings.privacy.featureSwitchOverrides
      })
    : [];
  const held = registry.switchedOffIds();
  const nextIds = new Set(next.map((row) => row.id));
  const newlyOff = next.filter((row) => !held.includes(row.id));
  const back = held.filter((id) => !nextIds.has(id));
  if (newlyOff.length > 0) await registry.switchOff(ctx, newlyOff.map((row) => row.id));
  if (back.length > 0) await registry.switchOn(ctx, back);
  off = next.map((row) => ({
    id: row.id,
    title: registry.title(row.id) ?? row.id,
    fixedIn: row.fixedIn,
    issue: row.issue
  }));
  if (newlyOff.length > 0) {
    ctx.diagnostics.warn("Features switched off because X broke them", {
      features: newlyOff.map(overrideKey).join(", ")
    });
    await tell(ctx, newlyOff);
  }
  if (back.length > 0) await ctx.requestApply();
  if (newlyOff.length > 0 || back.length > 0) ctx.refreshControlCenter?.();
}

/** Once for each row, in this profile. The panel keeps showing it after that. */
async function tell(ctx: FeatureContext, newlyOff: readonly BrokenFeatureRow[]): Promise<void> {
  const stored = await ctx.storage.get<unknown>(TOLD_KEY, []);
  const told = new Set(Array.isArray(stored) ? stored.filter((entry): entry is string => typeof entry === "string") : []);
  const untold = newlyOff.filter((row) => !told.has(overrideKey(row)));
  const first = untold[0];
  if (!first) return;
  const title = off.find((entry) => entry.id === first.id)?.title ?? first.id;
  const message = untold.length === 1
    ? ft(ctx, "X broke {feature}, so Aviary has switched it off until version {version}.")
        .replace("{feature}", () => title)
        .replace("{version}", () => first.fixedIn)
    : ft(ctx, "X broke {count} Aviary features, so they're switched off until versions that fix them.")
        .replace("{count}", () => String(untold.length));
  showFeatureToast(message, {
    owner: FEATURE_ID,
    ctx,
    timeoutMs: TOAST_MS,
    ...(ctx.loadControlCenter
      ? {
          action: {
            label: ft(ctx, "Show"),
            onClick: (toast: { dismiss(): void }) => {
              toast.dismiss();
              void ctx.loadControlCenter?.({ section: "trust", row: FEATURE_SWITCH_ROW });
            }
          }
        }
      : {})
  });
  for (const row of untold) told.add(overrideKey(row));
  await ctx.storage.set(TOLD_KEY, [...told].slice(-200));
}

function needAccess(ctx: FeatureContext): void {
  showFeatureToast(ft(ctx, "To read the broken-feature list, Aviary needs your OK to reach GitHub."), {
    owner: FEATURE_ID,
    ctx,
    timeoutMs: TOAST_MS,
    action: {
      label: ft(ctx, "Open Options"),
      onClick: (toast) => {
        toast.dismiss();
        void requestDownloadPermissionSurface();
      }
    }
  });
}
