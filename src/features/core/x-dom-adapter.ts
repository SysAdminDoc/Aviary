import type { FeatureModule } from "../registry.ts";
import { adaptEngagementButton, adaptXDom, revertXDom } from "../../platform/x-dom-adapter.ts";
import { forgetPostIds, releaseReusedPosts } from "../../platform/article-dom.ts";

/**
 * Keeps X's rewritten client speaking the DOM contract every other feature reads.
 *
 * Registered first so each observer batch is labelled before any feature looks at it. The labels
 * are plain attributes on X's own elements: nothing is inserted, moved or removed, so React's
 * reconciliation never meets a node it doesn't own. Engagement state changes arrive as
 * `aria-pressed` flips rather than added nodes, so a small attribute observer restamps those.
 *
 * Being first also makes this the place a reused article lets go of the post it showed before
 * (`releaseReusedPosts`): only Aviary's own controls and markers are removed, never X's nodes.
 */

let pressedObserver: MutationObserver | undefined;
let rewritten = false;
let stampedTotal = 0;

export const xDomAdapterFeature: FeatureModule = {
  id: "core.xDomAdapter",
  title: "X page compatibility",
  category: "core",

  init(ctx) {
    const result = adaptXDom(document);
    rewritten = result.rewritten;
    stampedTotal += result.stamped;
    watchPressedState();
    ctx.diagnostics.info("X page compatibility initialized", { rewritten, stamped: result.stamped });
  },

  apply(_ctx, root, addedNodes) {
    const result = adaptXDom(root, addedNodes);
    releaseReusedPosts(addedNodes && addedNodes.length > 0 ? addedNodes : [root]);
    if (result.rewritten) rewritten = true;
    stampedTotal += result.stamped;
  },

  destroy(ctx) {
    pressedObserver?.disconnect();
    pressedObserver = undefined;
    const removed = revertXDom(document);
    forgetPostIds(document);
    stampedTotal = 0;
    rewritten = false;
    ctx.diagnostics.info("X page compatibility destroyed", { removed });
  },

  getStatus() {
    return {
      ok: true,
      message: rewritten ? "Rewritten X client detected; legacy labels applied" : "Classic X client; nothing to translate",
      details: { rewritten, stamped: stampedTotal }
    };
  }
};

function watchPressedState(): void {
  if (pressedObserver || typeof MutationObserver === "undefined") return;
  const target = document.body ?? document.documentElement;
  pressedObserver = new MutationObserver((records) => {
    for (const record of records) {
      if (record.target instanceof Element) stampedTotal += adaptEngagementButton(record.target);
    }
  });
  pressedObserver.observe(target, { subtree: true, attributes: true, attributeFilter: ["aria-pressed"] });
}
