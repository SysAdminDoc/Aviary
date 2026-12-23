/** Shared by the page's links (isolated world) and X's own copy calls (page world). */

/**
 * Parameters that identify who shared a link and where from, and carry no routing meaning.
 * X appends `t`, `s` and `a` to the links its own share menu produces; the rest are the usual
 * campaign trackers that ride in on posted URLs.
 */
const TRACKING_PARAMS = new Set([
  "t",
  "s",
  "a",
  "ref_src",
  "ref_url",
  "cxt",
  "twclid",
  "fbclid",
  "gclid",
  "dclid",
  "msclkid",
  "igshid",
  "mc_eid",
  "mc_cid",
  "vero_id",
  "_hsenc",
  "_hsmi"
]);

const X_HOSTS = /(^|\.)((x|twitter)\.com|t\.co)$/i;

/**
 * Returns the href with tracking parameters removed, or null when there is nothing to do.
 *
 * Relative hrefs are X's own SPA routes and are rewritten in place; absolute ones are parsed
 * against a base so a malformed URL throws here rather than at `setAttribute`. `t.co` links are
 * left alone -- their whole path is the identifier, so stripping anything breaks the redirect.
 */
export function cleanUrl(href: string): string | null {
  const trimmed = href.trim();
  if (trimmed.length === 0 || /^(javascript|data|mailto|blob):/i.test(trimmed)) {
    return null;
  }

  let url: URL;
  const relative = !/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !trimmed.startsWith("//");
  try {
    url = new URL(trimmed, "https://x.com");
  } catch {
    return null;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return null;
  }
  if (/(^|\.)t\.co$/i.test(url.hostname)) {
    return null;
  }

  // Collected first: deleting while iterating the live params list would skip entries.
  const keys: string[] = [];
  url.searchParams.forEach((_value, key) => {
    keys.push(key);
  });

  let changed = false;
  for (const key of keys) {
    const lower = key.toLowerCase();
    // Campaign parameters are stripped everywhere; `t`, `s` and `a` are ambiguous single letters
    // that only mean "share token" on X's own links, so they are scoped to X hosts.
    const isCampaign = lower.startsWith("utm_") || TRACKING_PARAMS.has(lower);
    const scopedToX = lower.length === 1;
    if (!isCampaign) {
      continue;
    }
    if (scopedToX && !X_HOSTS.test(url.hostname)) {
      continue;
    }
    url.searchParams.delete(key);
    changed = true;
  }

  if (!changed) {
    return null;
  }

  if (relative) {
    return `${url.pathname}${url.search}${url.hash}`;
  }
  return url.toString();
}

/**
 * The plain address when `text` is one X link and nothing else, or null to leave the copy alone.
 *
 * A sentence with a link in it, a list of links or another site's address is something a person
 * wrote or chose, so it's never rewritten.
 */
export function cleanCopiedLink(text: string): string | null {
  const link = text.trim();
  if (link.length > MAX_LINK_CHARS || !/^https?:\/\/\S+$/i.test(link)) {
    return null;
  }
  try {
    if (!X_HOSTS.test(new URL(link).hostname)) {
      return null;
    }
  } catch {
    return null;
  }
  return cleanUrl(link);
}

const MAX_LINK_CHARS = 2_048;
