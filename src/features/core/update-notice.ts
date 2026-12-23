import { UPDATE_CHECK_MESSAGE, type UpdateAnswer } from "../../extension/update-check.ts";
import { AVIARY_VERSION } from "../../platform/build-version.ts";
import { isLocalOnly } from "../integrations/network-policy.ts";
import { requestDownloadPermissionSurface } from "../media/downloader.ts";
import type { FeatureContext, FeatureModule } from "../registry.ts";
import { ft } from "./feature-i18n.ts";
import { removeFeatureToast, showFeatureToast } from "./feature-toast.ts";

const FEATURE_ID = "core.updateNotice";
const RELEASES_URL = "https://github.com/SysAdminDoc/Aviary/releases/latest";
/** After the page has settled, and never while someone is still waiting for X. */
const FIRST_LOOK_MS = 15_000;
const TOAST_MS = 30_000;

let wanted: boolean | undefined;
let asked = false;
let timer: ReturnType<typeof setTimeout> | undefined;

/**
 * Tells people who installed from a ZIP that there's a newer one, since the browser never will.
 *
 * Off by default, off in Local-only mode, and only registered in the extension: a userscript
 * manager updates by itself. The background does the asking, and answers with a version once.
 */
export const updateNoticeFeature: FeatureModule = {
  id: FEATURE_ID,
  title: "New version notice",
  category: "core",

  init(ctx) {
    follow(ctx);
  },

  apply(ctx) {
    follow(ctx);
  },

  destroy() {
    stop();
    wanted = undefined;
    asked = false;
    removeFeatureToast(FEATURE_ID);
  }
};

function follow(ctx: FeatureContext): void {
  const wants = ctx.settings.privacy.updateCheck && !isLocalOnly();
  const justTurnedOn = wants && wanted === false;
  wanted = wants;
  if (!wants) {
    stop();
    return;
  }
  if (justTurnedOn) {
    stop();
    asked = true;
    void ask(ctx, true);
    return;
  }
  if (asked || timer !== undefined) return;
  timer = setTimeout(() => {
    timer = undefined;
    // An answer is only given once, so it waits for someone to be there. The next pass tries again.
    if (document.visibilityState === "hidden") return;
    asked = true;
    void ask(ctx, false);
  }, FIRST_LOOK_MS);
}

function stop(): void {
  clearTimeout(timer);
  timer = undefined;
}

async function ask(ctx: FeatureContext, justTurnedOn: boolean): Promise<void> {
  let answer: UpdateAnswer | undefined;
  try {
    answer = (await globalThis.chrome?.runtime?.sendMessage?.({ type: UPDATE_CHECK_MESSAGE })) as UpdateAnswer | undefined;
  } catch (error) {
    ctx.diagnostics.warn("Could not look for a new version", {
      error: error instanceof Error ? error.message : String(error)
    });
    return;
  }
  if (!answer?.ok || !wanted) return;
  if (answer.newVersion) {
    showFeatureToast(
      ft(ctx, "Aviary {version} is out. You have {current}.")
        .replace("{version}", answer.newVersion)
        .replace("{current}", AVIARY_VERSION),
      {
        owner: FEATURE_ID,
        ctx,
        timeoutMs: TOAST_MS,
        action: {
          label: ft(ctx, "Get it"),
          onClick: (toast) => {
            toast.dismiss();
            window.open(RELEASES_URL, "_blank", "noopener,noreferrer");
          }
        }
      }
    );
  } else if (!answer.access && justTurnedOn) {
    showFeatureToast(ft(ctx, "To look for new versions, Aviary needs your OK to reach GitHub."), {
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
}
