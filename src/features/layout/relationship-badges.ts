import type { FeatureContext, FeatureModule } from "../registry.ts";
import { collectArticles } from "../../platform/article-dom.ts";
import { handleFromProfileHref } from "../../platform/handles.ts";
import type { PageBridge } from "../../platform/page-bridge.ts";
import { ft } from "../core/feature-i18n.ts";

const FEATURE_ID = "layout.relationshipBadges";
const BADGE_ATTR = "data-av-follows";
const STYLE_ID = "aviary-relationship-badges";
/** Responses come in bursts while a timeline loads. One pass covers the burst. */
const ARRIVAL_DELAY_MS = 120;

const BADGE_CSS = `[${BADGE_ATTR}]{display:inline-flex;align-items:center;align-self:center;flex:none;margin-inline-start:6px;padding:0 5px;border-radius:4px;background:rgba(127,127,127,.2);color:inherit;font-size:11px;font-weight:500;line-height:16px;white-space:nowrap}`;

let subscribed: { bridge: PageBridge; handler: () => void } | undefined;
let arrivalTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * "Follows you" or "Mutual" beside an author's name.
 *
 * X only says so on a profile. Every author it sends in a timeline already carries the answer, so
 * the badge comes from responses X asked for itself, kept in memory by the page bridge. An account
 * X hasn't said anything about gets no badge, and neither does one that doesn't follow you; the
 * Follow button is never read, since it changes while you press it.
 */
export const relationshipBadgesFeature: FeatureModule = {
  id: FEATURE_ID,
  title: "Follower badges",
  category: "layout",

  init(ctx) {
    update(ctx, document);
  },

  apply(ctx, root, addedNodes) {
    if (addedNodes && addedNodes.length > 0) {
      for (const node of addedNodes) {
        update(ctx, node);
      }
      return;
    }
    update(ctx, root);
  },

  destroy() {
    stop();
  },

  getStatus() {
    return { ok: true, message: `${document.querySelectorAll(`[${BADGE_ATTR}]`).length} follower badges` };
  }
};

function update(ctx: FeatureContext, root: ParentNode | Element): void {
  const bridge = ctx.pageBridge;
  if (!bridge || !ctx.settings.appearance.relationshipBadges) {
    stop();
    return;
  }
  if (subscribed?.bridge !== bridge) {
    unsubscribe();
    const handler = (): void => {
      arrivalTimer ??= setTimeout(() => {
        arrivalTimer = undefined;
        update(ctx, document);
      }, ARRIVAL_DELAY_MS);
    };
    subscribed = { bridge, handler };
    bridge.onRelationships(handler);
  }
  ensureStyle();
  for (const article of collectArticles(root, { includeClosest: true })) {
    decorate(ctx, bridge, article);
  }
}

function decorate(ctx: FeatureContext, bridge: PageBridge, article: Element): void {
  // The first name in the post is its author's; a quoted post's comes later.
  const userName = article.querySelector('[data-testid="User-Name"]');
  const existing = userName?.querySelector<HTMLElement>(`[${BADGE_ATTR}]`) ?? null;
  const handle = userName ? authorHandle(userName) : null;
  const known = handle ? bridge.relationship(handle) : undefined;
  const label = !known?.followsYou ? null : known.youFollow ? ft(ctx, "Mutual") : ft(ctx, "Follows you");
  if (!userName || !label) {
    existing?.remove();
    return;
  }
  if (existing) {
    if (existing.textContent !== label) existing.textContent = label;
    return;
  }
  const badge = document.createElement("span");
  badge.setAttribute(BADGE_ATTR, "");
  badge.textContent = label;
  userName.append(badge);
}

function authorHandle(userName: Element): string | null {
  for (const link of Array.from(userName.querySelectorAll("a[href]"))) {
    const handle = handleFromProfileHref(link.getAttribute("href"));
    if (handle) return handle;
  }
  return null;
}

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = BADGE_CSS;
  (document.head ?? document.documentElement).append(style);
}

function unsubscribe(): void {
  if (arrivalTimer !== undefined) {
    clearTimeout(arrivalTimer);
    arrivalTimer = undefined;
  }
  subscribed?.bridge.offRelationships(subscribed.handler);
  subscribed = undefined;
}

function stop(): void {
  if (!subscribed) return;
  unsubscribe();
  for (const badge of Array.from(document.querySelectorAll(`[${BADGE_ATTR}]`))) {
    badge.remove();
  }
  document.getElementById(STYLE_ID)?.remove();
}
