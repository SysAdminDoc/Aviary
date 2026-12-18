/**
 * The oldest browsers Aviary's extension build supports, and why.
 *
 * One place, because the floor had been three: a number in each manifest and a sentence in
 * `docs/INSTALL.md`, none of which knew about the others. That matters more than it sounds --
 * the floor is what decides whether a platform feature can be used directly or needs a detection
 * branch, and a floor nobody can point at is one that gets rediscovered per feature.
 *
 * ## Chrome 111
 *
 * The manifest's `"world": "MAIN"` content-script key arrived in Chrome 111 (MDN
 * browser-compat-data, `webextensions/manifest/content_scripts.json`, checked 2026-09-22). The
 * floor used to say 102, which is when `scripting.registerContentScripts` gained a MAIN world;
 * a static manifest entry on 102 to 110 loads `page.js` in the isolated world instead, so the page
 * agent silently stops seeing X's requests. Archive import's `DecompressionStream("deflate-raw")`
 * needs 103. `optional_host_permissions`, the file-targeted `scripting.executeScript` path,
 * Declarative Net Request session rules and tab IDs are all older.
 *
 * ## Firefox 153
 *
 * Firefox 140 ESR reached end of life on 2026-10-13, leaving Firefox 153 ESR as the oldest
 * maintained ESR line. Raising the floor to 153.0 brings both `URLPattern` (Firefox 142) and the
 * Navigation API (Firefox 147) under both extension floors alongside Chromium 111.
 *
 * ## The rule that follows from the floor
 *
 * A platform feature is used directly only if it is available at *both* floors. Anything newer
 * carries a runtime detection branch and a fallback, and `PLATFORM_FEATURE_FLOORS` records which
 * of the two is true for each one, so the answer is looked up rather than re-derived. Versions
 * verified against webstatus.dev / MDN on 2026-08-17.
 */

export const CHROME_FLOOR = "111";
export const FIREFOX_FLOOR = "153.0";

export interface PlatformFeatureFloor {
  feature: string;
  chrome: number;
  firefox: number;
  /** True when the feature is available at both floors and needs no detection branch. */
  underFloor: boolean;
}

export const PLATFORM_FEATURE_FLOORS: readonly PlatformFeatureFloor[] = [
  { feature: ":has()", chrome: 105, firefox: 121, underFloor: true },
  { feature: "Popover API", chrome: 116, firefox: 125, underFloor: false },
  { feature: "Web Locks", chrome: 69, firefox: 96, underFloor: true },
  { feature: "content-visibility", chrome: 85, firefox: 130, underFloor: true },
  { feature: "RegExp.escape", chrome: 136, firefox: 134, underFloor: false },
  { feature: "URLPattern", chrome: 95, firefox: 142, underFloor: true },
  { feature: "@scope", chrome: 118, firefox: 146, underFloor: false },
  { feature: "Navigation API", chrome: 102, firefox: 147, underFloor: true }
];

/** Whether a listed feature can be used without a detection branch at the declared floors. */
export function isUnderFloor(feature: string): boolean {
  const entry = PLATFORM_FEATURE_FLOORS.find((candidate) => candidate.feature === feature);
  return entry?.underFloor ?? false;
}
