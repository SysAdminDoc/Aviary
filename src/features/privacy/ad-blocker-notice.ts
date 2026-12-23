import type { AviarySettings } from "../../platform/settings.ts";
import { errorDetails } from "../../platform/errors.ts";
import { ft } from "../core/feature-i18n.ts";
import { removeFeatureToast, showFeatureToast } from "../core/feature-toast.ts";
import type { FeatureContext, FeatureModule } from "../registry.ts";

const FEATURE_ID = "privacy.adBlockerNotice";
/** X draws its notice with this icon in every language, and no post, menu or button uses it. */
const NOTICE_ICON = 'main [data-icon="icon-person-sparkle"]';
const TOAST_MS = 30_000;

let told = false;

/**
 * Explains X's "Your ad blocker is preventing Personalized Timelines" notice when Aviary may be why.
 *
 * X shows it in place of For You once its usage reports stop arriving. Aviary answers the ones it
 * refuses, so this shouldn't come up, but X changes how it decides and the notice never says which
 * extension it means. If one of the two settings that refuse a request is on, name it and offer the
 * way out. If neither is, another extension is the cause and Aviary has nothing to add.
 */
export const adBlockerNoticeFeature: FeatureModule = {
  id: FEATURE_ID,
  title: "Ad blocker notice",
  category: "core",

  init(ctx) {
    look(ctx, document);
  },

  apply(ctx, root, addedNodes) {
    if (!addedNodes || addedNodes.length === 0) {
      look(ctx, root);
      return;
    }
    for (const node of addedNodes) look(ctx, node);
  },

  destroy() {
    told = false;
    removeFeatureToast(FEATURE_ID);
  },

  getStatus() {
    return { ok: true, message: told ? "X's ad blocker notice was seen" : "No notice from X" };
  }
};

function look(ctx: FeatureContext, root: ParentNode | Element): void {
  if (told || ctx.route.surface !== "home") return;
  const cause = likelyCause(ctx.settings);
  if (!cause) return;
  const icon = root instanceof Element && root.matches(NOTICE_ICON) ? root : root.querySelector(NOTICE_ICON);
  if (!icon || icon.closest("article, nav, [role='dialog']")) return;
  told = true;
  showFeatureToast(
    ft(ctx, "X thinks you're using an ad blocker and has paused For You. The likely cause in Aviary is this setting: {setting}.")
      .replace("{setting}", ft(ctx, cause.label)),
    {
      owner: FEATURE_ID,
      timeoutMs: TOAST_MS,
      ctx,
      action: { label: ft(ctx, "Turn it off"), onClick: () => void turnOff(ctx, cause.key) }
    }
  );
}

interface Cause {
  key: "blockAnalyticsBeacons" | "networkShield";
  label: string;
}

/** Usage reports first: they're what X counts. The ad logging call is the only other one refused. */
function likelyCause({ privacy }: AviarySettings): Cause | null {
  if (privacy.blockAnalyticsBeacons) return { key: "blockAnalyticsBeacons", label: "Refuse X's analytics beacons" };
  if (privacy.blockAds && privacy.networkShield) return { key: "networkShield", label: "Refuse X's ad logging call" };
  return null;
}

async function turnOff(ctx: FeatureContext, key: Cause["key"]): Promise<void> {
  ctx.settings.privacy[key] = false;
  try {
    await ctx.saveSettings();
    await ctx.requestApply();
    showFeatureToast(ft(ctx, "It's off. Reload the page to get For You back."), {
      owner: FEATURE_ID,
      timeoutMs: TOAST_MS,
      ctx,
      action: { label: ft(ctx, "Reload"), onClick: () => globalThis.location.reload() }
    });
  } catch (error) {
    ctx.settings.privacy[key] = true;
    ctx.diagnostics.error("Turning off a request setting failed", errorDetails(error));
    showFeatureToast(ft(ctx, "That didn't save, so the setting is still on. Try it in Aviary's settings."), {
      owner: FEATURE_ID,
      tone: "error",
      ctx
    });
  }
}
