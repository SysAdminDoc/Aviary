import type { FeatureContext, FeatureModule } from "../registry.ts";

/**
 * X puts its unread count in the tab title ("(3) Home / X"), which survives every declutter
 * setting: you can hide notification badges everywhere on the page and still be pulled back by
 * the number in the tab. Minimal Twitter's most-requested open issues are this exact thing.
 *
 * This is a title-string transform, not a DOM contract. It removes a leading parenthesised number
 * and nothing else, so if X stops emitting one the feature simply does nothing. Turning the setting
 * off or destroying the feature disconnects the title observer and leaves X free to update the tab
 * title again without writing back an older unread count.
 */
const BADGE = /^\(\d+\+?\)\s*/;
/**
 * X's rebuilt client (December 2026) watches its own `<title>` and puts the count back onto
 * whatever was written, at once. Answering that with another strip made the two observers trade
 * writes inside one microtask checkpoint forever, which froze the Notifications page. A badge
 * that returns onto the exact title Aviary just wrote, this fast, this many times in a row, means
 * X is enforcing it, and the title is left to X for the rest of the page.
 */
const REASSERTED_WITHIN_MS = 250;
const REASSERTIONS_BEFORE_YIELDING = 3;

let observer: MutationObserver | undefined;
let lastWritten: string | undefined;
let lastWrittenAt = 0;
let reassertions = 0;
let contested = false;

export const titleBadgeFeature: FeatureModule = {
  id: "appearance.titleBadge",
  title: "Hide tab title badge",
  category: "appearance",

  init(ctx) {
    applyTitleBadge(ctx);
  },

  apply(ctx) {
    applyTitleBadge(ctx);
  },

  destroy() {
    stop();
  }
};

function applyTitleBadge(ctx: FeatureContext): void {
  if (!ctx.settings.appearance.hideTitleBadge) {
    stop();
    return;
  }
  if (contested) {
    return;
  }
  strip(ctx);
  if (observer || contested || typeof MutationObserver === "undefined") {
    return;
  }
  const titleElement = document.querySelector("title");
  if (!titleElement) {
    return;
  }
  // X rewrites the title on navigation and on every new notification, so the strip has to run
  // again each time. Watching the element's children is what sees document.title assignments.
  observer = new MutationObserver(() => strip(ctx));
  observer.observe(titleElement, { childList: true, characterData: true, subtree: true });
}

function strip(ctx: FeatureContext): void {
  const current = document.title;
  // Ignore the mutation our own write produced, or the observer would re-enter forever.
  if (current === lastWritten) {
    return;
  }
  const stripped = current.replace(BADGE, "");
  if (stripped === current) {
    return;
  }
  const now = performance.now();
  const reasserted = stripped === lastWritten && now - lastWrittenAt < REASSERTED_WITHIN_MS;
  reassertions = reasserted ? reassertions + 1 : 0;
  if (reassertions >= REASSERTIONS_BEFORE_YIELDING) {
    contested = true;
    observer?.disconnect();
    observer = undefined;
    ctx.diagnostics.info("X puts its unread count back into the tab title, so Aviary leaves the title alone");
    return;
  }
  lastWritten = stripped;
  lastWrittenAt = now;
  document.title = stripped;
}

function stop(): void {
  observer?.disconnect();
  observer = undefined;
  lastWritten = undefined;
  lastWrittenAt = 0;
  reassertions = 0;
  contested = false;
  // The badge is X's to restore: it rewrites the title on the next notification or navigation.
  // Aviary does not invent a count it never owned.
}

/** Test seam: module-level observer state must not leak between cases. */
export function resetTitleBadgeState(): void {
  stop();
}
