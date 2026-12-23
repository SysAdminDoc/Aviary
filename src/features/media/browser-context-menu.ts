import type { FeatureContext, FeatureModule } from "../registry.ts";
import { postMediaAt } from "./video-extract.ts";

let listener: ((event: Event) => void) | undefined;

/**
 * Gives a right-click on a post's photo or video back to the browser.
 *
 * X's rebuilt client opens a menu of its own there, so Save image and the extension's download item
 * can't be reached. X renders into the document itself, which puts its handlers on `document`. Only a
 * capturing listener on the window runs before those, and stopping the event there is enough: with
 * nobody left to cancel it, the browser shows its own menu.
 */
export const browserContextMenuFeature: FeatureModule = {
  id: "media.browserContextMenu",
  title: "Browser menu on media",
  category: "media",

  init(ctx) {
    sync(ctx);
  },

  apply(ctx) {
    sync(ctx);
  },

  destroy() {
    stop();
  },

  getStatus() {
    return { ok: true, message: listener ? "Browser menu on post media" : "X's own menu" };
  }
};

function sync(ctx: FeatureContext): void {
  if (!ctx.settings.media.browserContextMenu) {
    stop();
    return;
  }
  if (listener) return;
  listener = (event) => {
    // Not stopImmediatePropagation: the download item listens here too, for what was clicked.
    if (postMediaAt(event.target)) event.stopPropagation();
  };
  window.addEventListener("contextmenu", listener, true);
}

function stop(): void {
  if (!listener) return;
  window.removeEventListener("contextmenu", listener, true);
  listener = undefined;
}
