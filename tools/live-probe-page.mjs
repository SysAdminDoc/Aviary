// What the live probe records on each page. tools/live-probe.mjs bundles this with the product's
// own selector registry and runs it inside the X tab.
//
// Structure only: counts, booleans, the route surface, and Aviary's own strings. Never post text,
// handles, ids, URLs or anything else X drew.

import { readRoute } from "../src/platform/route.ts";
import { getSelectorHealthForRoute } from "../src/platform/selectors.ts";
import { detectXClient } from "../src/platform/x-client.ts";
import { X_DOM_STAMP_ATTRIBUTE } from "../src/platform/x-dom-adapter.ts";

const TOAST_HOST = "#av-feature-toast";
/** The English start of the selector-health toast, the only toast whose text is reported. */
const SELECTOR_HEALTH_TOAST = /^Selector health: /;

/** Runs in the page. `doc` and `location` default to the page's own. */
export function collectProbeStep(doc = globalThis.document, location = globalThis.location) {
  const count = (selector) => {
    try {
      return doc.querySelectorAll(selector).length;
    } catch {
      return -1;
    }
  };
  const route = readRoute(location);
  const toastText =
    doc.querySelector(TOAST_HOST)?.shadowRoot?.querySelector(".av-ftoast-text")?.textContent?.trim() ?? "";
  return {
    surface: route.surface,
    client: detectXClient(doc),
    shell: {
      appFrame: count("[data-app-frame]") > 0,
      reactRoot: count("#react-root") > 0,
      main: count("main") > 0,
      signInLinks: count('a[href="/login"], a[href="/i/flow/login"], a[href^="/i/flow/signup"]')
    },
    aviary: {
      stamped: count(`[${X_DOM_STAMP_ATTRIBUTE}]`),
      ui: count("[data-av-ui]"),
      adHidden: count("[data-av-ad-hidden]"),
      navLauncher: count(".av-nav-launcher") > 0
    },
    streams: {
      graphqlScripts: count("script[data-graphql-request-stream]"),
      entryClient: count('script[src*="/x-web/x-web/entry-client"]') > 0
    },
    selectors: getSelectorHealthForRoute(doc, route.surface, route.path).map((item) => ({
      surface: item.surface,
      relevance: item.relevance,
      stableCount: item.stableCount,
      fallbackCount: item.fallbackCount,
      healthy: item.healthy
    })),
    toast: {
      shown: toastText.length > 0,
      selectorHealth: SELECTOR_HEALTH_TOAST.test(toastText) ? toastText : null
    }
  };
}
