/** Marks a stretch of a Bluesky post as a link, a mention or a hashtag. Offsets count UTF-8 bytes. */
export interface BlueskyFacet {
  index: { byteStart: number; byteEnd: number };
  features: [{ $type: string; uri?: string; did?: string; tag?: string }];
}

// Mentions use the pattern of Bluesky's own composer (`rich-text/detection.ts` in
// bluesky-social/atproto, read 2026-12-23), so a post reads the same as one written there.
const MENTION = /(^|\s|\()@([a-zA-Z0-9.-]+)\b/g;
// The text was written for X, where a tag is letters, digits and "_", so "#映画。面白かった" is one tag
// and a sentence. Bluesky's composer would take all of it.
const TAG = /(^|\s)[#＃]((?!\ufe0f)[\p{M}\p{N}_]*\p{L}[\p{L}\p{M}\p{N}_]*)/gu;
const CASHTAG = /(^|\s|\()\$([A-Za-z][A-Za-z0-9]{0,4})(?=\s|$|[.,;:!?)"'\u2019])/g;

/**
 * Endings that make a name without "https://" a link. Bluesky checks every registered one; the
 * short list keeps file names such as "notes.md" and "main.py" as text.
 */
const LINKED_ENDINGS = new Set(
  ("com org net edu gov io co ai app dev me tv info xyz news blog social site online shop store tech " +
    "uk us ca au nz ie de fr es it nl be ch at se no dk fi pl pt br mx ar jp kr cn tw hk in il eu").split(" ")
);

// The text was written for X, so a link ends where X ends it (`validGeneralUrlPathChars` in
// twitter/twitter-text, read 2026-12-23): Latin and Cyrillic letters go on, "。" and "です" don't,
// and a "(" is only part of it when it's closed. X also stops at the "é" in "?q=café". This doesn't.
const IN_PATH = String.raw`#-'*+\-/=@-\[\]_a-z|~\d\u00c0-\u024f\u0300-\u036f\u0400-\u04ff\u1e00-\u1eff\u2013`;
const PATH = String.raw`[/?#](?:[${IN_PATH}.,;:!?]|\((?:[${IN_PATH}.,;:!?]|\([${IN_PATH}.,;:!?]*\))*\))*`;
// "example.com.これは" is a link and a new sentence, while "example.中国" is all name.
const HOST =
  String.raw`(?:[\p{L}\p{M}\p{N}_-]+\.)+(?:xn--[a-z0-9-]+|[a-z0-9]+` +
  String.raw`|(?<!\.(?:${[...LINKED_ENDINGS].join("|")})\.)(?:(?![a-z])[\p{L}\p{M}])+)(?![a-z0-9@])`;
// Without "https://", what follows the name has to be a path or the end of the word. An address
// such as "me.dev@example.com" and a missing space ("done.it's", "done.it’s") aren't links.
const LINK = new RegExp(
  String.raw`(?<![a-z0-9@＠$#＃])https?:\/\/${HOST}(?::\d+)?(?:${PATH})?` +
    String.raw`|(?<=^|[\s(]|[^\0-\u04ff])([a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)+)(?![a-z0-9-])(?::\d+)?(?:${PATH}|(?![.,;:!?)]*[(${IN_PATH}]|\u2019\p{L}))`,
  "giu"
);

const HANDLE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

const utf8 = new TextEncoder();

export interface FoundLink {
  index: number;
  /** The link as it stands in the text. */
  shown: string;
  uri: string;
  /** Written without "https://", which Bluesky makes a link and Mastodon doesn't. */
  bare: boolean;
}

/** @param fullLinks Where a link that was shortened to fit really leads, by how it's shown. */
export function findLinks(text: string, fullLinks: ReadonlyMap<string, string> = new Map()): FoundLink[] {
  // The longest first, because "…" is also how "…2" starts.
  const shortened = Array.from(fullLinks).sort(([left], [right]) => right.length - left.length);
  const links: FoundLink[] = [];
  for (const match of text.matchAll(LINK)) {
    const { index } = match;
    const [short, full] = shortened.find(([shown]) => text.startsWith(shown, index)) ?? [];
    if (short && full) {
      links.push({ index, shown: short, uri: full, bare: false });
      continue;
    }
    const domain = match[1];
    // "it.No" and "Thanks.Me" are a missing space, and Bluesky takes its endings in small letters too.
    if (domain && !LINKED_ENDINGS.has(domain.split(".").at(-1)!)) continue;
    const shown = withoutTrailingMarks(match[0]);
    links.push({ index, shown, uri: domain ? `https://${shown}` : shown, bare: domain !== undefined });
  }
  return links;
}

/** Leaves off what belongs to the sentence, such as "!!" or a quote. */
function withoutTrailingMarks(link: string): string {
  let end = link.length;
  while (!/[\p{L}\p{M}\p{N}_/#=&+)-]/u.test(link[end - 1]!)) end -= 1;
  return link.slice(0, end);
}

/** The Bluesky handles a post names. X's own handles have no dot, so they're never among them. */
export function mentionedHandles(text: string): string[] {
  const handles = Array.from(text.matchAll(MENTION), (match) => match[2]!.toLowerCase());
  return Array.from(new Set(handles.filter((handle) => HANDLE.test(handle))));
}

/**
 * @param dids Account ids by handle. A mention that isn't in here stays plain text.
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
  const links = findLinks(text, fullLinks);
  for (const { index, shown, uri } of links) {
    add(index, shown.length, { $type: "app.bsky.richtext.facet#link", uri });
  }
  for (const match of text.matchAll(TAG)) {
    const start = match.index + match[1]!.length;
    // Japanese and Chinese put no space between a tag and the link after it.
    const link = links.find(({ index }) => index > start);
    const tag = match[2]!.slice(0, link && link.index - start - 1).replace(/\p{P}+$/u, "");
    if (tag.length === 0 || Array.from(tag).length > 64) continue;
    add(start, tag.length + 1, { $type: "app.bsky.richtext.facet#tag", tag });
  }
  for (const match of text.matchAll(CASHTAG)) {
    const tag = `$${match[2]!.toUpperCase()}`;
    add(match.index + match[1]!.length, tag.length, { $type: "app.bsky.richtext.facet#tag", tag });
  }
  return facets;
}
