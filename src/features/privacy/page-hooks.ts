import type { FeatureContext, FeatureModule, FeatureStatus } from "../registry.ts";
import type { PageBridge } from "../../platform/page-bridge.ts";
import type {
  BlockedBeaconPayload,
  PlaylistRewritePayload
} from "../../page/page-agent.ts";

/**
 * Owns everything that needs the page's own world: refusing X's analytics beacons and forcing the
 * top video rendition.
 *
 * Both were previously filed as unbuildable, and both were: neither manifest declared
 * `"world": "MAIN"`, so patching `fetch` here rewrote Aviary's copy and left the page's alone.
 * `src/platform/page-bridge.ts` is the route in; this feature only decides what to ask for and
 * reports what actually happened.
 *
 * Counters are deliberately observable. A hook that is installed but never fires is
 * indistinguishable from a hook that does not work, and this repo has shipped that confusion
 * before -- so the status line reports the count, not the intent.
 */

let blockedBeacons = 0;
let blockedAdRequests = 0;
let rewrittenPlaylists = 0;
let bridgeStatus: "unavailable" | "connecting" | "connected" = "connecting";
let bridgeReason = "";
let subscribedBridge: PageBridge | undefined;
/** Held so `destroy` can unsubscribe the exact closures `init` registered. */
let blockedHandler: ((payload: unknown) => void) | undefined;
let playlistHandler: ((payload: unknown) => void) | undefined;

export const pageHooksFeature: FeatureModule = {
  id: "privacy.pageHooks",
  title: "Page-world hooks",
  category: "privacy",

  init(ctx) {
    const bridge = ctx.pageBridge;
    if (!bridge) {
      bridgeStatus = "unavailable";
      bridgeReason = "No page bridge was created for this build.";
      return;
    }

    if (subscribedBridge !== bridge) {
      detachBridgeHandlers();
      subscribedBridge = bridge;
      blockedHandler = (payload) => {
        const blocked = payload as BlockedBeaconPayload;
        if (blocked?.category === "ad") {
          blockedAdRequests += 1;
          ctx.diagnostics.info("Promoted-content logging call refused", {
            via: blocked?.via,
            url: blocked?.url
          });
          return;
        }
        blockedBeacons += 1;
        ctx.diagnostics.info("Analytics beacon refused", {
          via: blocked?.via,
          url: blocked?.url
        });
      };
      bridge.on("blocked", blockedHandler);
      playlistHandler = (payload) => {
        rewrittenPlaylists += 1;
        const rewrite = payload as PlaylistRewritePayload;
        ctx.diagnostics.info("Video playlist pinned to its best rendition", {
          variantsBefore: rewrite?.variantsBefore
        });
      };
      bridge.on("playlist", playlistHandler);
    }

    pushConfig(ctx);
  },

  apply(ctx) {
    pushConfig(ctx);
  },

  destroy(ctx) {
    // Leave the bridge itself alone -- main.ts owns its lifetime. Turning every hook off is what
    // reversing this feature means, and it is what restores X's own behaviour.
    ctx.pageBridge?.configure({
      blockAds: false,
      blockBeacons: false,
      captureGraphql: false,
      captureMediaMetadata: false,
      captureViewCounts: false,
      captureAdMarks: false,
      captureRelationships: false,
      captureMutedAccounts: false,
      cleanCopiedLinks: false,
      forceVideoQuality: false
    });
    blockedBeacons = 0;
    blockedAdRequests = 0;
    rewrittenPlaylists = 0;
    if (subscribedBridge === ctx.pageBridge) {
      detachBridgeHandlers();
      subscribedBridge = undefined;
    }
  },

  getStatus(): FeatureStatus {
    if (bridgeStatus === "unavailable") {
      return {
        ok: false,
        message: bridgeReason || "Aviary can't reach X's requests on this page."
      };
    }
    if (bridgeStatus === "connecting") {
      return { ok: true, message: "Connecting to the page…" };
    }

    const parts: string[] = [];
    if (blockedAdRequests > 0) {
      parts.push(`${blockedAdRequests} ad call${blockedAdRequests === 1 ? "" : "s"} refused`);
    }
    if (blockedBeacons > 0) {
      parts.push(`${blockedBeacons} beacon${blockedBeacons === 1 ? "" : "s"} refused`);
    }
    if (rewrittenPlaylists > 0) {
      parts.push(
        `${rewrittenPlaylists} video${rewrittenPlaylists === 1 ? "" : "s"} pinned to best quality`
      );
    }
    return {
      ok: true,
      message: parts.length > 0 ? parts.join(" · ") : "Connected to the page"
    };
  }
};

function pushConfig(ctx: FeatureContext): void {
  const bridge = ctx.pageBridge;
  if (!bridge) {
    return;
  }
  bridgeStatus = bridge.status();
  bridgeReason = bridge.reason();
  bridge.configure({
    // The page-world logger stub is the network half; structural suppression is separate.
    blockAds: ctx.settings.privacy.blockAds && ctx.settings.privacy.networkShield,
    blockBeacons: ctx.settings.privacy.blockAnalyticsBeacons,
    captureGraphql: ctx.settings.export.preserveRawPayloads,
    captureMediaMetadata: ctx.settings.media.buttons,
    captureViewCounts: ctx.settings.appearance.showViewCounts,
    captureAdMarks: ctx.settings.privacy.blockAds,
    captureRelationships: ctx.settings.appearance.relationshipBadges,
    // No setting of its own: only X's muted-accounts list is read, and only when you open it.
    captureMutedAccounts: true,
    cleanCopiedLinks: ctx.settings.links.cleanShareButtons,
    forceVideoQuality: ctx.settings.performance.forceVideoQuality
  });
}

/** Exposed for the Control Center readout and for tests. */
export function pageHookCounters(): {
  blockedBeacons: number;
  blockedAdRequests: number;
  rewrittenPlaylists: number;
} {
  return { blockedBeacons, blockedAdRequests, rewrittenPlaylists };
}

function detachBridgeHandlers(): void {
  if (blockedHandler) subscribedBridge?.off("blocked", blockedHandler);
  if (playlistHandler) subscribedBridge?.off("playlist", playlistHandler);
  blockedHandler = undefined;
  playlistHandler = undefined;
}
