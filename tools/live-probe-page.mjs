// What the live probe records on each page. tools/live-probe.mjs bundles this with the product's
// own selector registry and runs it inside the X tab.
//
// Structure only: counts, booleans, the route surface, and Aviary's own strings. Never post text,
// handles, ids, URLs or anything else X drew, apart from the markup of X's own controls (tag,
// role, attribute names, test ids) and the start of an icon's path, which are the same for
// every account.

import { readRoute } from "../src/platform/route.ts";
import { getSelectorHealthForRoute } from "../src/platform/selectors.ts";
import { detectXClient } from "../src/platform/x-client.ts";
import { X_DOM_STAMP_ATTRIBUTE } from "../src/platform/x-dom-adapter.ts";

const TOAST_HOST = "#av-feature-toast";
/** The English start of the selector-health toast, the only toast whose text is reported. */
const SELECTOR_HEALTH_TOAST = /^Selector health: /;
const PHOTO = '[data-testid="tweetPhoto"] img[src*="pbs.twimg.com/media"]';
/** The described-photo button Label photos without a description looks for (photo-alt.ts). */
const ALT_BUTTON = 'button[aria-haspopup="dialog"][aria-describedby]';
/** Headings X has put over the recommendations under a conversation, matched whole and lowercased. */
const RECOMMENDATION_LABELS = ["discover more", "more posts", "sourced from across x", "you might like", "related posts"];

/** How one of X's controls is built, with every attribute value left out except its test id. */
function controlShape(element) {
  if (!element) return "none";
  const role = element.getAttribute("role");
  const testId = element.getAttribute("data-testid");
  const names = element
    .getAttributeNames()
    .filter((name) => !name.startsWith("data-av"))
    .sort()
    .join(",");
  return `${element.tagName.toLowerCase()}${role ? `[role=${role}]` : ""}${testId ? `[testid=${testId}]` : ""} ${names}`;
}

const distinct = (values, limit = 4) => [...new Set(values)].slice(0, limit);

/** An icon's first few descendants by tag, with a sprite reference's id when there is one. */
function iconParts(svg) {
  if (!svg) return "none";
  const parts = Array.from(svg.querySelectorAll("*"))
    .slice(0, 6)
    .map((part) => {
      const href = part.getAttribute("href") ?? part.getAttribute("xlink:href");
      return `${part.tagName.toLowerCase()}${href ? `[href=${href.slice(0, 32)}]` : ""}`;
    });
  return parts.join(" ") || "empty";
}

/**
 * The markup the options that may work on only one client read (F534): photo descriptions, the
 * verified badge, the heading over a conversation's recommendations, and the Media tab's filter.
 */
function singleClientMarkup(doc, location, count) {
  const posts = Array.from(doc.querySelectorAll("article"));
  const photos = Array.from(doc.querySelectorAll(PHOTO));
  const altBadges = posts.flatMap((post) =>
    Array.from(post.querySelectorAll("span, div")).filter(
      (element) => element.childElementCount === 0 && element.textContent?.trim() === "ALT"
    )
  );
  const verified = Array.from(doc.querySelectorAll('[aria-label*="Verified" i]'));
  const verifiedIcon = (element) => (element.matches("svg") ? element : element.querySelector("svg"));
  const cells = Array.from(doc.querySelectorAll('[data-testid="cellInnerDiv"]'));
  const postlessCells = cells.filter((cell) => !cell.querySelector('article[data-testid="tweet"]'));
  const labelsIn = (selector) =>
    RECOMMENDATION_LABELS.filter((label) =>
      Array.from(doc.querySelectorAll(selector)).some((heading) => heading.textContent?.trim().toLowerCase() === label)
    );
  const onMedia = /\/media\/?$/.test(location.pathname);
  return {
    posts: posts.length,
    photos: {
      count: photos.length,
      withOwnAlt: photos.filter((photo) => {
        const alt = photo.getAttribute("alt")?.trim() ?? "";
        return alt !== "" && alt !== "Image";
      }).length,
      altButtons: count(`article ${ALT_BUTTON}`),
      altBadges: altBadges.length,
      altBadgeHosts: distinct(altBadges.map((badge) => controlShape(badge.closest('button, [role="button"], a'))))
    },
    verified: {
      testIds: count('[data-testid="icon-verified"]'),
      labelled: verified.length,
      shapes: distinct(verified.map((element) => controlShape(verifiedIcon(element)))),
      iconPaths: distinct(
        verified.map((element) => verifiedIcon(element)?.querySelector("path")?.getAttribute("d")?.slice(0, 24) ?? "none")
      ),
      // What a language-free match could key on when the icon draws no path of its own.
      parts: distinct(verified.map((element) => iconParts(verifiedIcon(element)))),
      fills: distinct(verified.map((element) => verifiedIcon(element)?.getAttribute("fill") ?? "none")),
      inUserName: verified.filter((element) => element.closest('[data-testid="User-Name"]')).length
    },
    recommendations: {
      cells: cells.length,
      postlessCellsWithH2Role: postlessCells.filter((cell) => cell.querySelector('h2[role="heading"]')).length,
      postlessCellsWithHeading: postlessCells.filter((cell) => cell.querySelector('[role="heading"], h1, h2, h3')).length,
      labelsAsAviaryReads: labelsIn('[data-testid="cellInnerDiv"] h2[role="heading"]'),
      labelsAnywhere: labelsIn('[role="heading"], h1, h2, h3'),
      headingShapes: distinct(
        Array.from(doc.querySelectorAll('[role="heading"], h1, h2, h3'))
          .filter((heading) => RECOMMENDATION_LABELS.includes(heading.textContent?.trim().toLowerCase() ?? ""))
          .map((heading) => controlShape(heading))
      )
    },
    media: onMedia
      ? {
          filter: new URLSearchParams(location.search).get("filter") ?? "none",
          photos: photos.length,
          videos: count('[data-testid="videoComponent"], [data-testid="videoPlayer"], video')
        }
      : null
  };
}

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
    },
    singleClient: singleClientMarkup(doc, location, count)
  };
}
