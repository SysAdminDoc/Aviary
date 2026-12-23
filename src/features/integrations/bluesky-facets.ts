/** Marks a stretch of a Bluesky post as a link, a mention or a hashtag. Offsets count UTF-8 bytes. */
export interface BlueskyFacet {
  index: { byteStart: number; byteEnd: number };
  features: [{ $type: string; uri?: string; did?: string; tag?: string }];
}

// The patterns are the ones Bluesky's own composer uses (`rich-text/detection.ts` in
// bluesky-social/atproto, read 2026-12-23), so a post reads the same as one written there. Names with a hyphen or a leading digit are added.
const MENTION = /(^|\s|\()@([a-zA-Z0-9.-]+)\b/g;
const LINK = /(^|\s|\()(https?:\/\/\S+|([a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)+)\S*)/gi;
const TAG = /(^|\s)[#＃]((?!\ufe0f)[^\s\u00AD\u2060\u200A\u200B\u200C\u200D\u20e2]*[^\d\s\p{P}\u00AD\u2060\u200A\u200B\u200C\u200D\u20e2]+[^\s\u00AD\u2060\u200A\u200B\u200C\u200D\u20e2]*)/gu;
const CASHTAG = /(^|\s|\()\$([A-Za-z][A-Za-z0-9]{0,4})(?=\s|$|[.,;:!?)"'\u2019])/g;

const HANDLE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Endings that make a name without "https://" a link. Bluesky checks every registered one; the
 * short list keeps file names such as "notes.md" and "main.py" as text.
 */
const LINKED_ENDINGS = new Set(
  ("com org net edu gov io co ai app dev me tv info xyz news blog social site online shop store tech " +
    "uk us ca au nz ie de fr es it nl be ch at se no dk fi pl pt br mx ar jp kr cn tw hk in il eu").split(" ")
);

const utf8 = new TextEncoder();

/** The Bluesky handles a post names. X's own handles have no dot, so they're never among them. */
export function mentionedHandles(text: string): string[] {
  const handles = Array.from(text.matchAll(MENTION), (match) => match[2]!.toLowerCase());
  return Array.from(new Set(handles.filter((handle) => HANDLE.test(handle))));
}

/**
 * @param dids Account ids by handle. A mention that isn't in here stays plain text.
 * @param fullLinks Where a link that was shortened to fit really leads.
 */
export function blueskyFacets(
  text: string,
  dids: ReadonlyMap<string, string>,
  fullLinks: ReadonlyMap<string, string>
): BlueskyFacet[] {
  const facets: BlueskyFacet[] = [];
  const add = (start: number, length: number, feature: BlueskyFacet["features"][0]): void => {
    const byteStart = utf8.encode(text.slice(0, start)).length;
    const byteEnd = byteStart + utf8.encode(text.slice(start, start + length)).length;
    facets.push({ index: { byteStart, byteEnd }, features: [feature] });
  };
  for (const match of text.matchAll(MENTION)) {
    const did = dids.get(match[2]!.toLowerCase());
    if (did) {
      add(match.index + match[1]!.length, match[2]!.length + 1, { $type: "app.bsky.richtext.facet#mention", did });
    }
  }
  for (const match of text.matchAll(LINK)) {
    const domain = match[3];
    // An address such as "me.dev@example.com" and a missing space ("done.it's") aren't links.
    if (domain && !/^(?:[/?#:]|[.,;:!?)]*$)/.test(match[2]!.slice(domain.length))) continue;
    if (domain && !LINKED_ENDINGS.has(domain.split(".").at(-1)!.toLowerCase())) continue;
    let shown = match[2]!.replace(/[.,;:!?]$/, "");
    if (shown.endsWith(")") && !shown.includes("(")) shown = shown.slice(0, -1);
    const uri = domain ? `https://${shown}` : (fullLinks.get(shown) ?? shown);
    add(match.index + match[1]!.length, shown.length, { $type: "app.bsky.richtext.facet#link", uri });
  }
  for (const match of text.matchAll(TAG)) {
    const tag = match[2]!.replace(/\p{P}+$/u, "");
    if (tag.length === 0 || Array.from(tag).length > 64) continue;
    add(match.index + match[1]!.length, tag.length + 1, { $type: "app.bsky.richtext.facet#tag", tag });
  }
  for (const match of text.matchAll(CASHTAG)) {
    const tag = `$${match[2]!.toUpperCase()}`;
    add(match.index + match[1]!.length, tag.length, { $type: "app.bsky.richtext.facet#tag", tag });
  }
  return facets;
}
