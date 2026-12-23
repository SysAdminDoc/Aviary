import type { ExportArtifact, ExportFormat, ExportMedia, ExportRecord } from "./types.ts";
import { csvCell, safeExternalHref as safeHref, safeRelativePath, stripInvalidXmlChars } from "./text-safety.ts";
import { describeMediaCapture, serializeExportRecords } from "./assets.ts";
import { reconstructExportOrder, reconstructThreads } from "./thread-reconstruction.ts";
import { CONTEXT_COLUMNS, contextCells, formatXlsx } from "./xlsx.ts";
import {
  filterShareRecords,
  normalizeAudience,
  normalizeAudienceSelection,
  type ExportAudienceSelection
} from "./audience.ts";
import { languageAttribute, normalizePostLanguage } from "./language.ts";
import {
  DOCUMENT_STYLES,
  contextHtml,
  contextMarkdown,
  documentCopy,
  fillCopy,
  mediaKindLabel,
  postCountLabel,
  postTime,
  type DocumentCopy
} from "./document-page.ts";
import { formatSize } from "../../platform/size.ts";
import { documentTime } from "./document-format.ts";
import { localeDirection } from "../../platform/i18n-runtime.ts";
import { translateText } from "../../platform/i18n.ts";

const TEXT_ENCODER = new TextEncoder();

const STANDALONE_SNAPSHOT_COPY = {
  title: "Aviary snapshot",
  exportTitle: "Aviary export",
  audienceOmitted: "{kind}: held back by the audience setting.",
  typeNotEligible: "{kind}: this type of file can't be shown here.",
  byteLimitOmitted: "{kind}: too big to include here ({size}).",
  mediaOmitted: "Media not included: {count}"
} as const;

export const STANDALONE_SNAPSHOT_MAX_INLINE_BYTES = 16 * 1024 * 1024;
export const STANDALONE_SNAPSHOT_MAX_ITEM_BYTES = 4 * 1024 * 1024;

const SAFE_INLINE_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
  "video/mp4",
  "video/webm",
  "audio/mpeg",
  "audio/mp4",
  "audio/ogg",
  "audio/webm",
  "audio/wav"
]);

const EXTENSION_MIME_MAP: Readonly<Record<string, string>> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  ogg: "audio/ogg",
  wav: "audio/wav"
};

export interface StandaloneHtmlSnapshotOptions {
  audience?: Partial<ExportAudienceSelection>;
  /** Maximum total raw media bytes inlined as base64 data URIs (default 16 MiB). */
  maxInlineMediaBytes?: number;
  /** Maximum raw bytes for a single media asset to be inlined (default 4 MiB). */
  maxItemBytes?: number;
  /** Document language code (defaults to "en"). */
  locale?: string;
  /** Declared timestamp for deterministic output. */
  generatedAt?: Date;
  /** Optional document title. */
  title?: string;
  /** Count of additional records excluded by caller before media capture. */
  preExcludedRecords?: number;
}

export interface StandaloneHtmlSnapshotResult {
  artifact: ExportArtifact;
  includedRecords: number;
  excludedRecords: number;
  inlinedMedia: number;
  omittedMedia: number;
  inlinedBytes: number;
}

export interface FormatExportOptions {
  /** Language of the words Aviary adds around the posts. Defaults to English. */
  locale?: string;
  /** Declared once per package so its files agree on when they were made. */
  generatedAt?: Date;
}

export function formatExport(
  format: ExportFormat,
  records: ExportRecord[],
  options: FormatExportOptions = {}
): ExportArtifact {
  const generatedAt = options.generatedAt ?? new Date();
  const locale = options.locale ?? "en";
  switch (format) {
    case "json":
      return jsonArtifact(records, generatedAt);
    case "csv":
      return csvArtifact(records);
    case "html":
      return htmlArtifact(records, locale, generatedAt);
    case "markdown":
      return markdownArtifact(records, locale, generatedAt);
    case "xlsx":
      return formatXlsx(records);
    default:
      return jsonArtifact(records, generatedAt);
  }
}

function jsonArtifact(records: ExportRecord[], generatedAt: Date): ExportArtifact {
  const json = JSON.stringify(
    {
      generator: "Aviary",
      generatedAt: generatedAt.toISOString(),
      count: records.length,
      records: serializeExportRecords(records),
      threads: reconstructThreads(records).map((thread) => ({
        id: thread.id,
        rootId: thread.rootId,
        kind: thread.kind,
        postIds: thread.records.map((record) => record.tweetId ?? null),
        gaps: thread.gaps.map((gap) => ({ missingId: gap.missingId, parentId: gap.parentId })),
        authorRuns: thread.authorRuns
      }))
    },
    null,
    2
  );
  return {
    filename: "tweets.json",
    contentType: "application/json",
    data: TEXT_ENCODER.encode(json)
  };
}

function csvArtifact(records: ExportRecord[]): ExportArtifact {
  const headers = [
    "tweetId",
    "handle",
    "displayName",
    "capturedAt",
    "surface",
    "permalink",
    "language",
    "audience",
    "text",
    "mediaUrls",
    "mediaStatus",
    "mediaManifest",
    "textState",
    ...CONTEXT_COLUMNS
  ];
  const lines = [headers.join(",")];
  for (const record of records) {
    const captures = record.media.map((media) => describeMediaCapture(media, record.capturedAt));
    const mediaUrls = captures.map((media) => media.sourceUrl).filter(Boolean).join("|");
    const mediaStatus = captures.map((media) => media.status).join("|");
    lines.push(
      [
        record.tweetId ?? "",
        record.handle ?? "",
        record.displayName ?? "",
        record.capturedAt,
        record.surface,
        record.permalink ?? "",
        normalizePostLanguage(record.language) ?? "",
        normalizeAudience(record.audience),
        record.text,
        mediaUrls,
        mediaStatus,
        JSON.stringify(captures),
        record.textState ?? "",
        ...contextCells(record)
      ]
        .map(csvCell)
        .join(",")
    );
  }
  return {
    filename: "tweets.csv",
    contentType: "text/csv",
    data: TEXT_ENCODER.encode(`${lines.join("\n")}\n`)
  };
}

function htmlArtifact(records: ExportRecord[], locale: string, generatedAt: Date): ExportArtifact {
  const copy = documentCopy(locale);
  const title = translateText(locale, STANDALONE_SNAPSHOT_COPY.exportTitle);
  const articles = records
    .map((record) => postArticle(
      record,
      record.media.map((entry) => packagedMedia(entry, record, copy)).filter(Boolean).join("\n  "),
      locale,
      copy
    ))
    .join("\n");
  const summary = [
    postCountLabel(copy, records.length),
    fillCopy(copy.exportedAt, { at: documentTime(generatedAt, locale) })
  ].join(" · ");

  return {
    filename: "tweets.html",
    contentType: "text/html",
    data: TEXT_ENCODER.encode(documentPage({ title, summary, articles, locale }))
  };
}

/**
 * One media entry in the package's HTML page.
 *
 * A saved picture is shown from the package's own `media/` folder. Anything else is one plain
 * sentence and a link that does nothing until it's followed. The capture status, size and checksum
 * stay on the element for tools; `manifest.json` lists them for people who need them.
 */
function packagedMedia(entry: ExportMedia, record: ExportRecord, copy: DocumentCopy): string {
  const capture = describeMediaCapture(entry, record.capturedAt);
  const facts = [
    `data-capture-status="${escapeHtml(capture.status)}"`,
    capture.byteLength === null ? "" : `data-bytes="${capture.byteLength}"`,
    capture.sha256 ? `data-sha256="${escapeHtml(capture.sha256)}"` : ""
  ].filter(Boolean).join(" ");
  const kind = mediaKindLabel(copy, entry.kind);
  const local = capture.packagePath ? safeRelativePath(capture.packagePath) : "";
  const caption = entry.altText ? `<figcaption>${escapeHtml(entry.altText)}</figcaption>` : "";
  if (local) {
    const src = escapeHtml(local);
    if (entry.kind === "video") {
      return `<figure ${facts}><video controls preload="metadata" src="${src}"></video>${caption}</figure>`;
    }
    if (entry.kind === "audio") {
      return `<figure ${facts}><audio controls preload="metadata" src="${src}"></audio></figure>`;
    }
    if (entry.kind === "subtitle") {
      const track = entry.label ?? entry.language;
      return `<p class="meta" ${facts}><a href="${src}">${escapeHtml(track ? `${kind} (${track})` : kind)}</a></p>`;
    }
    return `<figure ${facts}><a href="${src}"><img src="${src}" alt="${escapeHtml(entry.altText || kind)}" loading="lazy"></a>${caption}</figure>`;
  }
  return mediaNote(fillCopy(copy.fileNotSaved, { kind }), capture.sourceUrl, copy, facts, entry.altText);
}

/** A file that isn't on the page, why, and where it came from when that's known. */
function mediaNote(message: string, source: string, copy: DocumentCopy, attributes = "", altText = ""): string {
  const href = safeHref(source);
  const link = href
    ? ` <a href="${escapeHtml(href)}" rel="noopener noreferrer">${escapeHtml(copy.openOriginal)}</a>`
    : "";
  const description = altText ? `<br>${escapeHtml(fillCopy(copy.imageDescription, { text: altText }))}` : "";
  return `<p class="media-note"${attributes ? ` ${attributes}` : ""}>${escapeHtml(message)}${link}${description}</p>`;
}

function postArticle(record: ExportRecord, media: string, locale: string, copy: DocumentCopy): string {
  const when = postTime(record, locale, copy);
  const permalink = record.permalink ? safeHref(record.permalink) : "";
  const name = record.displayName ?? (record.handle ? `@${record.handle}` : copy.unknownAuthor);
  return [
    `<article class="record" data-audience="${normalizeAudience(record.audience)}">`,
    "  <header>",
    `    <strong>${escapeHtml(name)}</strong>`,
    record.displayName && record.handle ? `    <span class="handle">@${escapeHtml(record.handle)}</span>` : "",
    when ? `    <time datetime="${escapeHtml(when.iso)}">${escapeHtml(when.label)}</time>` : "",
    "  </header>",
    record.text.trim()
      ? `  <p class="post-text"${languageAttribute(record.language)} dir="auto"><bdi dir="auto">${escapeHtml(record.text)}</bdi></p>`
      : "",
    record.textState === "shortened" ? `  <p class="media-note">${escapeHtml(copy.textShortened)}</p>` : "",
    media ? `  ${media}` : "",
    contextHtml(record, copy),
    permalink
      ? `  <footer><a href="${escapeHtml(permalink)}" rel="noopener noreferrer">${escapeHtml(copy.viewOnX)}</a></footer>`
      : "",
    "</article>"
  ].filter(Boolean).join("\n");
}

function documentPage(page: {
  title: string;
  summary: string;
  articles: string;
  locale: string;
  policy?: string;
}): string {
  const policy = page.policy
    ? `<meta http-equiv="Content-Security-Policy" content="${page.policy}" />\n`
    : "";
  return `<!doctype html>
<html lang="${escapeHtml(page.locale)}" dir="${localeDirection(page.locale)}"><head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
${policy}<title>${escapeHtml(page.title)}</title>
<style>
${DOCUMENT_STYLES}
</style>
</head><body><main>
<h1>${escapeHtml(page.title)}</h1>
<p class="meta">${escapeHtml(page.summary)}</p>
${page.articles}
</main></body></html>`;
}

function markdownArtifact(records: ExportRecord[], locale: string, generatedAt: Date): ExportArtifact {
  const copy = documentCopy(locale);
  const sections = records.map((record) => {
    const when = postTime(record, locale, copy);
    const permalink = record.permalink ? safeHref(record.permalink) : "";
    const byline = [
      when?.label ?? "",
      permalink ? `[${copy.viewOnX}](${escapeMarkdownUrl(permalink)})` : ""
    ].filter(Boolean).join(" · ");
    // Facts for tools, in a comment a Markdown reader doesn't show. They used to sit between two
    // `---` lines, which Markdown reads as a heading: every post opened with a large "language: en".
    const facts = `<!-- language: ${normalizePostLanguage(record.language) ?? "null"}; audience: ${normalizeAudience(record.audience)} -->`;
    const body = record.text.trim() ? record.text.split("\n").map((line) => `> ${line}`).join("\n") : "";
    return [
      `## ${markdownAuthor(record, copy)}`,
      byline,
      facts,
      body,
      record.textState === "shortened" ? `_${copy.textShortened}_` : "",
      ...record.media.map((entry) => markdownMedia(entry, record, copy)),
      contextMarkdown(record, copy)
    ].filter(Boolean).join("\n\n");
  });

  const title = translateText(locale, STANDALONE_SNAPSHOT_COPY.exportTitle);
  const summary = [
    postCountLabel(copy, records.length),
    fillCopy(copy.exportedAt, { at: documentTime(generatedAt, locale) })
  ].join(" · ");
  const md = `${[`# ${title}`, summary, sections.join("\n\n---\n\n")].filter(Boolean).join("\n\n")}\n`;

  return {
    filename: "tweets.md",
    contentType: "text/markdown",
    data: TEXT_ENCODER.encode(md)
  };
}

function markdownAuthor(record: ExportRecord, copy: DocumentCopy): string {
  const name = record.displayName?.replace(/\s+/g, " ").trim();
  if (!record.handle) return name || copy.unknownAuthor;
  return name ? `${name} (@${record.handle})` : `@${record.handle}`;
}

function markdownMedia(entry: ExportMedia, record: ExportRecord, copy: DocumentCopy): string {
  const capture = describeMediaCapture(entry, record.capturedAt);
  const kind = mediaKindLabel(copy, entry.kind);
  const facts = `<!-- ${[
    capture.status,
    capture.byteLength === null ? "" : `${capture.byteLength} bytes`,
    capture.sha256 ? `sha256 ${capture.sha256}` : ""
  ].filter(Boolean).join("; ")} -->`;
  const local = capture.packagePath ? safeRelativePath(capture.packagePath) : "";
  if (local) {
    const target = escapeMarkdownUrl(local);
    const isPicture = entry.kind === "photo" || entry.kind === "thumbnail";
    const label = escapeMarkdownLabel(entry.altText || entry.label || entry.language || kind);
    return `${isPicture ? "!" : ""}[${label}](${target}) ${facts}`;
  }
  const source = safeHref(capture.sourceUrl);
  const link = source ? ` [${copy.openOriginal}](${escapeMarkdownUrl(source)})` : "";
  const description = entry.altText ? `\n\n${fillCopy(copy.imageDescription, { text: entry.altText.replace(/\s+/g, " ") })}` : "";
  return `${fillCopy(copy.fileNotSaved, { kind })}${link} ${facts}${description}`;
}

function escapeMarkdownLabel(value: string): string {
  return value.replace(/\s+/g, " ").trim().replace(/[\\[\]]/g, "\\$&");
}

function escapeHtml(value: string): string {
  return stripInvalidXmlChars(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function readHttpContentType(headers?: Record<string, string>): string {
  if (!headers) return "";
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === "content-type" && typeof value === "string") {
      const normalized = value.split(";")[0]?.trim().toLowerCase() ?? "";
      if (normalized) return normalized;
    }
  }
  return "";
}

function resolveSafeInlineMime(media: ExportMedia): string | null {
  // 1. Authoritative HTTP Content-Type header wins; a disallowed header always refuses inlining.
  const headerMime = readHttpContentType(media.httpHeaders);
  if (headerMime) {
    return SAFE_INLINE_MIMES.has(headerMime) ? headerMime : null;
  }

  // 2. Explicit media.type: accept safe MIME types and short format tokens (e.g. "jpg", "png", "webp").
  const declared = (media.type ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (declared) {
    if (SAFE_INLINE_MIMES.has(declared)) return declared;
    if (EXTENSION_MIME_MAP[declared]) return EXTENSION_MIME_MAP[declared]!;
    return null;
  }

  // 3. URL extension: accept only known safe extensions; refuse explicit disallowed extensions (.svg, .html, etc.).
  const source = media.url || media.sourceUrl || "";
  const ext = /\.([A-Za-z0-9]{2,5})(?:[?#]|$)/.exec(source)?.[1]?.toLowerCase() ?? "";
  if (ext) {
    return EXTENSION_MIME_MAP[ext] ?? null;
  }

  // 4. Only when no header, type, or extension exists, fall back by media kind.
  if (media.kind === "photo" || media.kind === "thumbnail") return "image/jpeg";
  if (media.kind === "video") return "video/mp4";
  if (media.kind === "audio") return "audio/mpeg";
  return null;
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const step = 8192;
  for (let offset = 0; offset < bytes.length; offset += step) {
    const slice = bytes.subarray(offset, offset + step);
    let binary = "";
    for (let i = 0; i < slice.length; i += 1) {
      binary += String.fromCharCode(slice[i]!);
    }
    chunks.push(binary);
  }
  return btoa(chunks.join(""));
}

/**
 * Builds a single CSP-safe, self-contained HTML snapshot with bounded base64-inlined media.
 * Honors share-only audience stripping (protected and unknown-audience posts stay out unless
 * explicitly allowed), never embeds scripts or external asset fetches, and renders cleanly
 * in both dark and light color schemes.
 */
export function formatStandaloneHtmlSnapshot(
  records: readonly ExportRecord[],
  options: StandaloneHtmlSnapshotOptions = {}
): StandaloneHtmlSnapshotResult {
  const selection = normalizeAudienceSelection(options.audience);
  // Reconstruct/deduplicate BEFORE audience filtering so fail-closed "protected" precedence wins
  // over stale "public" copies and GraphQL+DOM merges keep media cleanly.
  const reconstructed = reconstructExportOrder([...records]);
  const visible = filterShareRecords(reconstructed, selection);
  const preExcluded =
    typeof options.preExcludedRecords === "number" && Number.isFinite(options.preExcludedRecords)
      ? Math.max(0, Math.trunc(options.preExcludedRecords))
      : 0;
  const excludedRecords = Math.max(0, reconstructed.length - visible.length) + preExcluded;

  const rawMaxInline = options.maxInlineMediaBytes;
  const maxInlineMediaBytes =
    typeof rawMaxInline === "number" && Number.isFinite(rawMaxInline)
      ? Math.max(0, Math.min(64 * 1024 * 1024, Math.trunc(rawMaxInline)))
      : STANDALONE_SNAPSHOT_MAX_INLINE_BYTES;
  const rawMaxItem = options.maxItemBytes;
  const maxItemBytes =
    typeof rawMaxItem === "number" && Number.isFinite(rawMaxItem)
      ? Math.max(0, Math.min(maxInlineMediaBytes, Math.trunc(rawMaxItem)))
      : Math.min(maxInlineMediaBytes, STANDALONE_SNAPSHOT_MAX_ITEM_BYTES);
  const locale = options.locale && options.locale !== "auto" ? options.locale : "en";
  const t = (text: string): string => translateText(locale, text);
  const copy = documentCopy(locale);
  const title = options.title?.trim() || t(STANDALONE_SNAPSHOT_COPY.title);

  let inlinedMedia = 0;
  let omittedMedia = 0;
  let inlinedBytes = 0;

  const embedMedia = (entry: ExportMedia): string => {
    const kind = mediaKindLabel(copy, entry.kind);
    const omit = (message: string, source: string, altText = entry.altText): string => {
      omittedMedia += 1;
      return mediaNote(fillCopy(message, { kind }), source, copy, "", altText);
    };
    if (entry.attribution) {
      const mediaAudience = normalizeAudience(entry.attribution.audience);
      if (
        (mediaAudience === "protected" && !selection.includeProtected) ||
        (mediaAudience === "unknown" && !selection.includeUnknown)
      ) {
        return omit(t(STANDALONE_SNAPSHOT_COPY.audienceOmitted), "", "");
      }
    }
    const source = entry.url || entry.sourceUrl || "";
    if (!(entry.bytes instanceof Uint8Array) || entry.bytes.byteLength === 0) {
      return omit(copy.fileNotSaved, source);
    }
    const mime = resolveSafeInlineMime(entry);
    if (!mime) return omit(t(STANDALONE_SNAPSHOT_COPY.typeNotEligible), source);
    const byteLength = entry.bytes.byteLength;
    if (byteLength > maxItemBytes || inlinedBytes + byteLength > maxInlineMediaBytes) {
      const size = formatSize(byteLength, locale);
      return omit(fillCopy(t(STANDALONE_SNAPSHOT_COPY.byteLimitOmitted), { kind, size }), source);
    }

    inlinedBytes += byteLength;
    inlinedMedia += 1;
    const dataUri = `data:${mime};base64,${bytesToBase64(entry.bytes)}`;
    const caption = entry.altText ? `<figcaption>${escapeHtml(entry.altText)}</figcaption>` : "";
    if (mime.startsWith("video/")) {
      return `<figure><video controls preload="metadata" src="${dataUri}"></video>${caption}</figure>`;
    }
    if (mime.startsWith("audio/")) {
      return `<figure><audio controls preload="metadata" src="${dataUri}"></audio></figure>`;
    }
    return `<figure><img src="${dataUri}" alt="${escapeHtml(entry.altText || kind)}" />${caption}</figure>`;
  };

  const articles = visible
    .map((record) => postArticle(record, record.media.map(embedMedia).join("\n  "), locale, copy))
    .join("\n");

  const summary = [
    postCountLabel(copy, visible.length),
    excludedRecords > 0 ? fillCopy(copy.heldBackByAudience, { count: excludedRecords }) : "",
    omittedMedia > 0 ? fillCopy(t(STANDALONE_SNAPSHOT_COPY.mediaOmitted), { count: omittedMedia }) : "",
    fillCopy(copy.exportedAt, { at: documentTime(options.generatedAt ?? new Date(), locale) })
  ]
    .filter(Boolean)
    .join(" · ");

  const html = documentPage({
    title,
    summary,
    articles,
    locale,
    policy: "default-src 'none'; img-src data:; media-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none';"
  });

  return {
    artifact: {
      filename: "aviary-snapshot.html",
      contentType: "text/html;charset=utf-8",
      data: TEXT_ENCODER.encode(html)
    },
    includedRecords: visible.length,
    excludedRecords,
    inlinedMedia,
    omittedMedia,
    inlinedBytes
  };
}

function escapeMarkdownUrl(value: string): string {
  return value.replace(/\\/g, "%5C").replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/\s/g, "%20");
}
