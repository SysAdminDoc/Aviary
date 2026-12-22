import type { ExportMedia, ExportRecord } from "./types.ts";
import { filterShareRecords, normalizeAudienceSelection, type ExportAudienceSelection } from "./audience.ts";
import {
  compareRecordIds,
  escapeXmlText,
  parseExportDate,
  safeExternalHref,
  safeFileSlug,
  safeMediaExtension,
  safeRelativePath,
  stripInvalidXmlChars
} from "./text-safety.ts";
import { localeDirection } from "../../platform/i18n-runtime.ts";
import { translateText } from "../../platform/i18n.ts";
import type { ZipFileEntry } from "./zip-store.ts";
import {
  DOCUMENT_STYLES,
  documentCopy,
  fillCopy,
  mediaKindLabel,
  postCountLabel,
  type DocumentCopy
} from "./document-page.ts";
import { documentDay, documentTime } from "./document-format.ts";

const STATIC_ARCHIVE_COPY = {
  title: "Aviary archive",
  description: "Saved posts. Every page opens without a connection.",
  rssFeed: "RSS feed",
  archiveNavigation: "Archive navigation",
  backToArchive: "Back to the archive",
  post: "Post",
  noOriginalAddress: "This post's address on X wasn't saved.",
  threadNavigation: "Thread navigation",
  thread: "Thread",
  reply: "Reply",
  inReplyTo: "In reply to",
  inReplyToMissing: "In reply to {id}, which isn't in this archive.",
  inReplyToOutside: "In reply to a post that isn't in this archive.",
  empty: "No posts were saved in this archive.",
  noText: "(no text)"
} as const;

type StaticArchiveCopy = Record<keyof typeof STATIC_ARCHIVE_COPY, string> & { page: DocumentCopy };

function resolveArchiveCopy(locale: string): StaticArchiveCopy {
  const out = {} as Record<keyof typeof STATIC_ARCHIVE_COPY, string>;
  for (const [key, english] of Object.entries(STATIC_ARCHIVE_COPY)) {
    out[key as keyof typeof STATIC_ARCHIVE_COPY] = translateText(locale, english);
  }
  return { ...out, page: documentCopy(locale) };
}

/**
 * A static archive: plain HTML files that open from a folder, with no server and no network.
 *
 * The existing viewer is one page holding every record as embedded JSON. That is the right shape
 * for searching a library and the wrong one for keeping it: a single file cannot be linked into,
 * cannot be read by anything that is not a browser, and has no address for an individual post.
 * This produces the other thing -- an index, one page per post, and an RSS 2.0 feed -- so a
 * reader, a feed client, or a future person with a folder and no Aviary can still use it.
 *
 * Four rules the output holds to:
 *
 *   Nothing is fetched. Every stylesheet is inline, every link between pages is relative, and a
 *   media file is either copied in beside the page or replaced by a placeholder that says why it
 *   is not there. A page that would silently need the network is a page that does not work.
 *
 *   Nothing runs. A page opened from disk is a `file:` origin, where a `javascript:` href from a
 *   captured permalink would execute against the archive. Every outward link goes through
 *   `safeExternalHref` and every local one through `safeRelativePath`.
 *
 *   The canonical link points at X; navigation points at the folder. The archive is a copy, and
 *   `rel="canonical"` is how it says so; the reader still moves around inside the copy.
 *
 *   Two exports of the same records are byte-identical apart from the generated time, which is
 *   declared in one place. Ordering is by post id through a comparator that is a total order,
 *   filenames come from the id, dates are written in UTC, and nothing is derived from iteration
 *   order or the host time zone.
 */

export interface StaticArchiveOptions {
  audience?: Partial<ExportAudienceSelection>;
  /** Declared once and shown; the only value that changes between two exports of one library. */
  generatedAt?: Date;
  /** Feed title and description, for the channel element. */
  title?: string;
  description?: string;
  /** Where the feed says it lives. Feed readers need an absolute base; a local export has none. */
  feedLink?: string;
  /** Document language for generated HTML pages; defaults to "en". */
  locale?: string;
}

const ENCODER = new TextEncoder();

/** Builds every file of the static archive, ready for the ZIP writer. */
export function buildStaticArchive(
  records: readonly ExportRecord[],
  options: StaticArchiveOptions = {}
): ZipFileEntry[] {
  const withId = records.filter((record) => record.tweetId !== null);
  const visible = filterShareRecords(withId, normalizeAudienceSelection(options.audience));
  const generatedAt = options.generatedAt ?? new Date();
  const locale = options.locale ?? "en";
  const copy = resolveArchiveCopy(locale);
  const title = options.title ?? copy.title;
  const description = options.description ?? copy.description;

  // Sorted by id so two exports of one library agree, and so the index reads in a stable order
  // rather than in whatever order the collector happened to fill.
  const ordered = [...visible].sort((left, right) => compareRecordIds(left.tweetId, right.tweetId));

  // Two ids can render one file name, and an imported bundle supplies its own ids: nothing on
  // that path requires them to be numbers, or to be distinct after the unsafe characters come
  // out. One page silently overwriting another is a post lost from the archive.
  const slugs = new Map<string, string>();
  const usedSlugs = new Set<string>();
  for (const record of ordered) {
    const id = record.tweetId!;
    if (slugs.has(id)) continue;
    slugs.set(id, `posts/${uniqueName(`${safeFileSlug(id)}.html`, usedSlugs)}`);
  }

  const entries: ZipFileEntry[] = [];
  const mediaPaths = new Map<ExportMedia, string>();
  const usedMediaNames = new Set<string>();

  for (const record of ordered) {
    for (const media of record.media) {
      // Bytes are what makes a picture a picture. An `assetPath` without them is a path to a file
      // nobody wrote, and rendering it produces exactly the broken image the placeholder exists
      // to avoid, so the bytes are the condition and the path is only where they go.
      if (!media.bytes || media.bytes.byteLength === 0) continue;
      // Inside a full export package the bytes are already written once under `media/` and the
      // package builder recorded where, so the page points at that copy instead of a second one.
      const packaged = media.assetPath ? safeRelativePath(media.assetPath) : "";
      if (packaged) {
        mediaPaths.set(media, packaged);
        continue;
      }
      const name = uniqueName(mediaName(record.tweetId!, media), usedMediaNames);
      mediaPaths.set(media, `media/${name}`);
      entries.push({
        filename: `media/${name}`,
        data: media.bytes,
        date: parseExportDate(record.createdAt) ?? generatedAt
      });
    }
  }

  entries.push({
    filename: "index.html",
    data: ENCODER.encode(
      indexPage(ordered, slugs, title, description, generatedAt, withId.length - ordered.length, locale, copy)
    ),
    date: generatedAt
  });

  const repliesByParent = new Map<string, ExportRecord[]>();
  for (const record of ordered) {
    if (!record.parentId) continue;
    let bucket = repliesByParent.get(record.parentId);
    if (!bucket) {
      bucket = [];
      repliesByParent.set(record.parentId, bucket);
    }
    bucket.push(record);
  }

  const written = new Set<string>();
  const textById = new Map(ordered.map((record) => [record.tweetId!, record.text]));
  for (const record of ordered) {
    const filename = slugs.get(record.tweetId!)!;
    // A duplicate id shares one page; writing it twice would put two entries under one ZIP name.
    if (written.has(filename)) continue;
    written.add(filename);
    const replies = repliesByParent.get(record.tweetId!) ?? [];
    entries.push({
      filename,
      data: ENCODER.encode(
        postPage(record, replies, record.parentId ? textById.get(record.parentId) : undefined, slugs, mediaPaths, title, locale, copy)
      ),
      date: generatedAt
    });
  }

  entries.push({
    filename: "feed.xml",
    data: ENCODER.encode(rssFeed(ordered, slugs, title, description, generatedAt, options.feedLink, copy)),
    date: generatedAt
  });

  // Sorted so the ZIP's own entry order is a function of the records, not of the loops above.
  return entries.sort((left, right) => (left.filename < right.filename ? -1 : left.filename > right.filename ? 1 : 0));
}

function mediaName(tweetId: string, media: ExportMedia): string {
  const source = media.url || media.sourceUrl || "";
  const rawExt = /\.([A-Za-z0-9]{2,5})(?:[?#]|$)/.exec(source)?.[1] ?? "";
  const extension = safeMediaExtension(rawExt, "bin");
  return `${safeFileSlug(tweetId)}-${media.kind}.${extension}`;
}

/** Two files can render one name; the second gets a suffix rather than overwriting the first. */
function uniqueName(base: string, used: Set<string>): string {
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  const dot = base.lastIndexOf(".");
  for (let index = 2; ; index += 1) {
    const candidate = dot > 0 ? `${base.slice(0, dot)}-${index}${base.slice(dot)}` : `${base}-${index}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
  }
}

const STYLES = `${DOCUMENT_STYLES}
ul.posts { list-style: none; margin: 24px 0 0; padding: 0; }
ul.posts li { border-top: 1px solid var(--border); padding: 14px 0; }
ul.posts li:last-child { border-bottom: 1px solid var(--border); }
ul.posts li > a { font-weight: 600; text-decoration: none; }
ul.posts li > a:hover { text-decoration: underline; }
ul.posts li .meta { margin: 4px 0 0; }
article h1 { font-size: 1.25rem; }
article .post-text { margin-top: 12px; }
nav.back { font-size: 0.875rem; }
nav.thread h2 { margin: 28px 0 0; font-size: 1rem; }
nav.thread ul { list-style: none; margin: 8px 0 0; padding: 0; display: grid; gap: 8px; }`;

function head(pageTitle: string, canonical: string | null, depth: number, locale = "en"): string {
  const base = depth === 0 ? "" : "../";
  const dir = localeDirection(locale);
  return [
    "<!doctype html>",
    `<html lang="${escapeAttribute(locale)}" dir="${dir}"><head>`,
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeText(pageTitle)}</title>`,
    // The copy points at the original. A permalink is captured data, so it goes through the
    // scheme check first: a javascript: value here would run against the archive's own file origin.
    canonical ? `<link rel="canonical" href="${escapeAttribute(canonical)}">` : "",
    `<link rel="alternate" type="application/rss+xml" title="${escapeAttribute(pageTitle)}" href="${base}feed.xml">`,
    `<style>${STYLES}</style>`,
    "</head><body><main>"
  ]
    .filter(Boolean)
    .join("\n");
}

function indexPage(
  records: readonly ExportRecord[],
  slugs: ReadonlyMap<string, string>,
  title: string,
  description: string,
  generatedAt: Date,
  heldBack: number,
  locale: string,
  copy: StaticArchiveCopy
): string {
  const items = records
    .map((record) => {
      const href = slugs.get(record.tweetId!)!;
      const when = authoredAt(record);
      return [
        "  <li>",
        `    <a href="${escapeAttribute(href)}"><bdi>${escapeText(summarize(record.text, 100, copy.noText))}</bdi></a>`,
        `    <p class="meta">${authorLine(record, copy)}` +
          `${when ? ` · <time datetime="${escapeAttribute(when.toISOString())}">${escapeText(documentDay(when, locale))}</time>` : ""}</p>`,
        "  </li>"
      ].join("\n");
    })
    .join("\n");

  const heldBackLabel = heldBack > 0
    ? ` · ${fillCopy(copy.page.heldBackByAudience, { count: heldBack })}`
    : "";
  const exported = fillCopy(copy.page.exportedAt, { at: documentTime(generatedAt, locale) });

  return [
    head(title, null, 0, locale),
    `<h1>${escapeText(title)}</h1>`,
    `<p class="meta">${escapeText(description)}</p>`,
    // The held-back count is stated rather than left as a difference between this page and the
    // package manifest. An index that says "0 posts" beside a manifest that counts one is an
    // archive arguing with itself.
    `<p class="meta">${escapeText(postCountLabel(copy.page, records.length))}${escapeText(heldBackLabel)} · ` +
      `<time datetime="${escapeAttribute(generatedAt.toISOString())}">${escapeText(exported)}</time> · ` +
      `<a href="feed.xml">${escapeText(copy.rssFeed)}</a></p>`,
    ...(records.length > 0
      ? ['<ul class="posts">', items, "</ul>"]
      : [`<p class="media-note">${escapeText(copy.empty)}</p>`]),
    "</main></body></html>"
  ].join("\n");
}

function postPage(
  record: ExportRecord,
  replies: readonly ExportRecord[],
  parentText: string | undefined,
  slugs: ReadonlyMap<string, string>,
  mediaPaths: ReadonlyMap<ExportMedia, string>,
  title: string,
  locale: string,
  copy: StaticArchiveCopy
): string {
  const when = authoredAt(record);
  const original = safeExternalHref(record.permalink ?? "");
  const media = record.media.map((entry) => mediaBlock(entry, mediaPaths, copy)).join("\n");
  const parent = record.parentId ? slugs.get(record.parentId) : undefined;
  const byline = [
    record.displayName && record.handle ? `<bdi>${escapeText(`@${record.handle}`)}</bdi>` : "",
    when ? `<time datetime="${escapeAttribute(when.toISOString())}">${escapeText(documentTime(when, locale))}</time>` : ""
  ].filter(Boolean).join(" · ");

  const threadLinks: string[] = [];
  if (record.parentId) {
    threadLinks.push(
      parent
        ? `    <li>${escapeText(copy.inReplyTo)} <a href="${escapeAttribute(`../${parent}`)}"><bdi>${escapeText(summarize(parentText ?? "", 100, copy.noText))}</bdi></a></li>`
        // A parent outside the archive is said so rather than linked to a page that is not there.
        // Its post number means nothing to a reader, so it becomes a link to X where it is one.
        : /^\d+$/.test(record.parentId)
          ? `    <li>${escapeText(copy.inReplyToOutside)} <a href="https://x.com/i/status/${record.parentId}">${escapeText(copy.page.viewOnX)}</a></li>`
          : `    <li>${escapeText(copy.inReplyToMissing.replace("{id}", () => record.parentId!))}</li>`
    );
  }
  for (const reply of replies) {
    threadLinks.push(
      `    <li>${escapeText(copy.reply)}: <a href="${escapeAttribute(`../${slugs.get(reply.tweetId!)!}`)}"><bdi>${escapeText(summarize(reply.text, 100, copy.noText))}</bdi></a></li>`
    );
  }

  return [
    head(`${summarize(record.text, 60, copy.noText)} · ${title}`, original || null, 1, locale),
    `<nav class="back" aria-label="${escapeAttribute(copy.archiveNavigation)}"><a href="../index.html">${escapeText(copy.backToArchive)}</a></nav>`,
    "<article>",
    `  <h1><bdi>${escapeText(record.displayName ?? (record.handle ? `@${record.handle}` : copy.post))}</bdi></h1>`,
    byline ? `  <p class="meta">${byline}</p>` : "",
    record.text.trim()
      ? `  <p class="post-text" lang="${escapeAttribute(record.language ?? "und")}" dir="auto">${escapeText(record.text)}</p>`
      : "",
    media,
    original
      ? `  <footer><a href="${escapeAttribute(original)}" rel="canonical">${escapeText(copy.page.viewOnX)}</a></footer>`
      : `  <footer class="meta">${escapeText(copy.noOriginalAddress)}</footer>`,
    "</article>",
    threadLinks.length > 0
      ? `<nav class="thread" aria-label="${escapeAttribute(copy.threadNavigation)}"><h2>${escapeText(copy.thread)}</h2><ul>\n${threadLinks.join("\n")}\n</ul></nav>`
      : "",
    "</main></body></html>"
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * A media block, or an explicit statement of why there is not one.
 *
 * A missing image rendered as a broken `img` looks like the archive is faulty. Saying that the
 * bytes were never captured, and naming the address they would have come from, is the difference
 * between an archive with a gap and an archive that appears to be broken.
 */
function mediaBlock(
  media: ExportMedia,
  mediaPaths: ReadonlyMap<ExportMedia, string>,
  copy: StaticArchiveCopy
): string {
  const local = mediaPaths.get(media);
  if (local) {
    const src = escapeAttribute(`../${local}`);
    const alt = escapeAttribute(media.altText || mediaKindLabel(copy.page, media.kind));
    // Each kind gets the element that can actually play it. An audio track or a subtitle file in
    // an img is a broken image on a page whose whole point is that a broken image means the bytes
    // are gone -- and here the bytes are right beside it.
    if (media.kind === "video") return `  <figure><video controls preload="none" src="${src}"></video></figure>`;
    if (media.kind === "audio") return `  <figure><audio controls preload="none" src="${src}"></audio></figure>`;
    if (media.kind === "subtitle") {
      const kind = mediaKindLabel(copy.page, media.kind);
      const track = media.label ?? media.language;
      return `  <figure><a href="${src}">${escapeText(track ? `${kind} (${track})` : kind)}</a></figure>`;
    }
    const caption = media.altText ? `<figcaption>${escapeText(media.altText)}</figcaption>` : "";
    return `  <figure><img src="${src}" alt="${alt}" loading="lazy">${caption}</figure>`;
  }
  const kind = mediaKindLabel(copy.page, media.kind);
  const address = media.url || media.sourceUrl || "";
  return [
    '  <div class="media-note">',
    `    <div>${escapeText(fillCopy(copy.page.fileNotSaved, { kind }))}</div>`,
    // The capture's own words, when it left any: "HTTP 404" is worth more than a shrug.
    media.captureError ? `    <div>${escapeText(media.captureError)}</div>` : "",
    address ? `    <div>${escapeText(address)}</div>` : "",
    "  </div>"
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * RSS 2.0.
 *
 * The required shape is a `rss` element with `version="2.0"`, one `channel` carrying `title`,
 * `link` and `description`, and items carrying enough to be identified. `guid` is
 * `isPermaLink="false"` because the post id is an identifier, not an address a reader can fetch.
 */
function rssFeed(
  records: readonly ExportRecord[],
  slugs: ReadonlyMap<string, string>,
  title: string,
  description: string,
  generatedAt: Date,
  feedLink: string | undefined,
  copy: StaticArchiveCopy
): string {
  // A local export has no absolute address, so feedLink is usually absent. Where it is given, the
  // channel and the local pages hang off it; where it is not, the links stay relative to the feed
  // itself, which is where the pages actually are. Naming x.com as the channel's website would be
  // a claim about a site this archive is not.
  const base = feedLink ?? "";
  const items = records
    .map((record) => {
      const when = authoredAt(record);
      // The post's own address where there is one, because that is what a reader can open.
      const link = safeExternalHref(record.permalink ?? "") || `${base}${slugs.get(record.tweetId!)!}`;
      return [
        "    <item>",
        `      <title>${escapeXml(summarize(record.text, 80, copy.noText))}</title>`,
        link ? `      <link>${escapeXml(link)}</link>` : "",
        `      <guid isPermaLink="false">${escapeXml(record.tweetId!)}</guid>`,
        when ? `      <pubDate>${escapeXml(toRfc822(when))}</pubDate>` : "",
        record.handle ? `      <dc:creator>${escapeXml(`@${record.handle}`)}</dc:creator>` : "",
        `      <description>${escapeXml(record.text)}</description>`,
        "    </item>"
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/">',
    "  <channel>",
    `    <title>${escapeXml(title)}</title>`,
    `    <link>${escapeXml(base || "index.html")}</link>`,
    `    <description>${escapeXml(description)}</description>`,
    `    <lastBuildDate>${escapeXml(toRfc822(generatedAt))}</lastBuildDate>`,
    "    <generator>Aviary</generator>",
    items,
    "  </channel>",
    "</rss>",
    ""
  ]
    .filter((line) => line !== "")
    .join("\n");
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** RFC 822 in UTC, which is what `pubDate` takes. Built by hand so a locale cannot change it. */
function toRfc822(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return (
    `${DAYS[date.getUTCDay()]}, ${pad(date.getUTCDate())} ${MONTHS[date.getUTCMonth()]} ` +
    `${date.getUTCFullYear()} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:` +
    `${pad(date.getUTCSeconds())} +0000`
  );
}

/** The authored time where one was recorded. `capturedAt` is when Aviary saw it, not when it was written. */
function authoredAt(record: ExportRecord): Date | null {
  return parseExportDate(record.createdAt);
}

function authorLine(record: ExportRecord, copy: StaticArchiveCopy): string {
  // Each part is isolated so a Latin name and handle keep their order on a page that reads
  // right to left, and don't drag the date's number along with them.
  const parts = [record.displayName ?? "", record.handle ? `@${record.handle}` : ""].filter(Boolean);
  return parts.map((part) => `<bdi>${escapeText(part)}</bdi>`).join(" ") || escapeText(copy.page.unknownAuthor);
}

function summarize(text: string, limit = 100, fallback = "(no text)"): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length === 0) return fallback;
  return flat.length <= limit ? flat : `${flat.slice(0, limit - 1).replace(/[\s.,;:]+$/, "")}…`;
}

function escapeText(value: string): string {
  // Control characters are stripped here too. They are invisible on the page and they are exactly
  // what makes the sibling feed ill-formed, so one record cannot be safe in HTML and poison in XML.
  return stripInvalidXmlChars(String(value))
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function escapeAttribute(value: string): string {
  return escapeText(value).replaceAll('"', "&quot;");
}

function escapeXml(value: string): string {
  return escapeXmlText(value);
}
