import type { FeatureContext, FeatureModule } from "../registry.ts";
import { collectArticles } from "../../platform/article-dom.ts";
import type { PageBridge } from "../../platform/page-bridge.ts";
import { formatCompactCount, formatCount } from "../../platform/size.ts";
import { postActionBar, postStatusId } from "../../platform/x-dom-adapter.ts";
import { ft } from "../core/feature-i18n.ts";
import {
  addPostControl,
  POST_CONTROL_ORDER,
  releasePostControlStyle,
  removePostControl,
  usePostControlStyle
} from "../core/post-control.ts";

const FEATURE_ID = "layout.viewCounts";
const VIEWS_CLASS = "av-post-views";
/** Responses come in bursts while a timeline loads. One pass covers the burst. */
const ARRIVAL_DELAY_MS = 120;

let subscribed: { bridge: PageBridge; handler: () => void } | undefined;
let arrivalTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Puts back the view count X took off its posts in December 2026.
 *
 * The number comes from responses X asked for itself, kept in memory by the page bridge. A post X
 * hasn't said anything about shows nothing, because asking for it would be a request of ours.
 */
export const viewCountsFeature: FeatureModule = {
  id: FEATURE_ID,
  title: "View counts",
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
    return { ok: true, message: `${document.querySelectorAll(`.${VIEWS_CLASS}`).length} view counts` };
  }
};

function wanted(ctx: FeatureContext): boolean {
  const { showViewCounts, hideCounts, countMetrics } = ctx.settings.appearance;
  return showViewCounts && !(hideCounts && countMetrics.views);
}

function update(ctx: FeatureContext, root: ParentNode | Element): void {
  const bridge = ctx.pageBridge;
  if (!bridge || !wanted(ctx)) {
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
    bridge.onViewCounts(handler);
  }
  usePostControlStyle(FEATURE_ID);
  for (const article of collectArticles(root, { includeClosest: true })) {
    decorate(ctx, bridge, article);
  }
}

function decorate(ctx: FeatureContext, bridge: PageBridge, article: Element): void {
  const bar = postActionBar(article);
  const id = postStatusId(article);
  const count = id === null ? undefined : bridge.viewCount(id);
  const existing = bar?.querySelector<HTMLElement>(`.${VIEWS_CLASS}`);
  if (!bar || count === undefined || showsOwnCount(bar)) {
    if (existing) removePostControl(existing);
    return;
  }
  const locale = ctx.settings.i18n.locale;
  const seen = count === 1 ? ft(ctx, "1 view") : ft(ctx, "{count} views").replace("{count}", formatCompactCount(count, locale));
  const spoken = count === 1 ? seen : ft(ctx, "{count} views").replace("{count}", formatCount(count, locale));
  const label = existing ?? build();
  const [compact, exact] = Array.from(label.children);
  if (compact && compact.textContent !== seen) compact.textContent = seen;
  if (exact && exact.textContent !== spoken) exact.textContent = spoken;
  if (!existing) addPostControl(bar, label, POST_CONTROL_ORDER.views);
}

/** "12.4K views" to look at, "12,431 views" to listen to. */
function build(): HTMLElement {
  const label = document.createElement("span");
  label.className = VIEWS_CLASS;
  const compact = document.createElement("span");
  compact.setAttribute("aria-hidden", "true");
  label.append(compact, document.createElement("span"));
  return label;
}

/** Where X still prints the number itself, a second one would only be noise. */
function showsOwnCount(bar: Element): boolean {
  return Array.from(bar.querySelectorAll('a[href$="/analytics"]')).some((link) => /\p{Nd}/u.test(link.textContent ?? ""));
}

function unsubscribe(): void {
  if (arrivalTimer !== undefined) {
    clearTimeout(arrivalTimer);
    arrivalTimer = undefined;
  }
  subscribed?.bridge.offViewCounts(subscribed.handler);
  subscribed = undefined;
}

function stop(): void {
  if (!subscribed) return;
  unsubscribe();
  for (const label of Array.from(document.querySelectorAll(`.${VIEWS_CLASS}`))) {
    removePostControl(label);
  }
  releasePostControlStyle(FEATURE_ID);
}
