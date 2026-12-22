import type { ExportArtifact, ExportFormat, ExportMedia, ExportRecord } from "./types.ts";
import { csvCell, safeExternalHref as safeHref, safeRelativePath, stripInvalidXmlChars } from "./text-safety.ts";
import { describeMediaCapture, serializeExportRecords } from "./assets.ts";
import { reconstructExportOrder, reconstructThreads } from "./thread-reconstruction.ts";
import { formatXlsx } from "./xlsx.ts";
import {
  filterShareRecords,
  normalizeAudience,
  normalizeAudienceSelection,
  type ExportAudienceSelection
} from "./audience.ts";
import { languageAttribute, normalizePostLanguage } from "./language.ts";
import { localeDirection } from "../../platform/i18n-runtime.ts";
import { translateText } from "../../platform/i18n.ts";

const TEXT_ENCODER = new TextEncoder();

const STANDALONE_SNAPSHOT_COPY = {
  title: "Aviary standalone snapshot",
  audienceOmitted: "omitted by share-export audience settings.",
  bytesNotCaptured: "media bytes were not captured.",
  typeNotEligible: "media type is not eligible for inline embedding.",
  byteLimitOmitted: "{kind} ({bytes} bytes): omitted to stay within the snapshot byte limit.",
  unknownAuthor: "Unknown",
  postCountSingular: "{count} post",
  postCountPlural: "{count} posts",
  excludedByAudience: "{count} excluded by audience settings",
  mediaInlined: "{count} media inlined ({bytes} bytes)",
  mediaOmitted: "{count} media omitted",
  generatedAt: "Generated {at}"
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

export function formatExport(format: ExportFormat, records: ExportRecord[]): ExportArtifact {
  switch (format) {
    case "json":
      return jsonArtifact(records);
    case "csv":
      return csvArtifact(records);
    case "html":
      return htmlArtifact(records);
    case "markdown":
      return markdownArtifact(records);
    case "xlsx":
      return formatXlsx(records);
    default:
      return jsonArtifact(records);
  }
}

function jsonArtifact(records: ExportRecord[]): ExportArtifact {
  const json = JSON.stringify(
    {
      generator: "Aviary",
      generatedAt: new Date().toISOString(),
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
    "mediaManifest"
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
        JSON.stringify(captures)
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

function htmlArtifact(records: ExportRecord[]): ExportArtifact {
  const rows = records
    .map((record) => {
      const media = record.media
        .map((entry) => {
          const capture = describeMediaCapture(entry, record.capturedAt);
          const href = capture.packagePath
            ? safeRelativeHref(capture.packagePath)
            : safeHref(capture.sourceUrl);
          const label = `${entry.kind} · ${capture.status}`;
          const link = href
            ? `<a href="${escapeHtml(href)}" rel="noopener noreferrer">${escapeHtml(label)}</a>`
            : escapeHtml(label);
          const details = [
            capture.capturedAt ? `captured ${capture.capturedAt}` : "capture time unknown",
            capture.byteLength === null ? "bytes unknown" : `${capture.byteLength} bytes`,
            capture.sha256 ? `sha256 ${capture.sha256}` : "checksum unknown"
          ].join(" · ");
          const source = capture.sourceUrl && capture.status !== "captured-bytes"
            ? ` <small>source: ${escapeHtml(capture.sourceUrl)}</small>`
            : "";
          return `<li data-capture-status="${escapeHtml(capture.status)}">${link} <small>${escapeHtml(details)}</small>${source}</li>`;
        })
        .join("");
      const permalinkHref = record.permalink ? safeHref(record.permalink) : "";
      const permalink = permalinkHref
        ? `<a href="${escapeHtml(permalinkHref)}" rel="noopener noreferrer">${escapeHtml(permalinkHref)}</a>`
        : "";
      const mediaList = media ? `\n  <ul>${media}</ul>` : "";
      const footer = permalink ? `\n  <footer>${permalink}</footer>` : "";
      return `<article class="record" data-audience="${normalizeAudience(record.audience)}">
  <header>
    <strong>${escapeHtml(record.displayName ?? record.handle ?? "Unknown")}</strong>
    ${record.handle ? `<span class="handle">@${escapeHtml(record.handle)}</span>` : ""}
    <time datetime="${escapeHtml(record.capturedAt)}">${escapeHtml(record.capturedAt)}</time>
  </header>
  <p${languageAttribute(record.language)} dir="auto"><bdi dir="auto">${escapeHtml(record.text).replace(/\n/g, "<br>")}</bdi></p>${mediaList}${footer}
</article>`;
    })
    .join("\n");

  const html = `<!doctype html>
<html lang="en" dir="ltr"><head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Aviary export</title>
<style>
:root { --bg: #0b0e13; --surface: #141920; --border: #2f3842; --text: #eff3f4; --muted: #9aa7b4; --accent: #4dd3d0; color-scheme: dark; }
@media (prefers-color-scheme: light) {
  :root { --bg: #f4f7f9; --surface: #ffffff; --border: #9eb0ba; --text: #0f1419; --muted: #4b5a66; --accent: #006c72; color-scheme: light; }
}
* { box-sizing: border-box; }
body { font: 15px/1.55 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--text); padding: 24px; margin: 0; }
main { max-width: 48rem; margin: 0 auto; }
h1 { margin: 0 0 6px; font-size: 1.5rem; line-height: 1.25; }
.summary { color: var(--muted); font-size: 0.9rem; margin: 0 0 12px; }
article { border: 1px solid var(--border); border-radius: 12px; background: var(--surface); padding: 16px 18px; margin-bottom: 16px; }
header { display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; margin-bottom: 8px; }
.handle { color: var(--muted); font-size: 0.9rem; }
time { margin-inline-start: auto; color: var(--muted); font-size: 0.82rem; }
article p { margin: 0 0 10px; overflow-wrap: anywhere; max-width: 72ch; }
ul { padding-inline-start: 18px; margin: 10px 0 0; }
li { margin-bottom: 4px; overflow-wrap: anywhere; }
li small { color: var(--muted); }
footer { margin-top: 10px; font-size: 0.85rem; }
a { color: var(--accent); overflow-wrap: anywhere; text-underline-offset: 3px; }
a:hover { text-decoration-thickness: 2px; }
a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
@media (max-width: 600px) { body { padding: 16px; } article { padding: 14px; } }
@media (prefers-reduced-motion: reduce) { * { transition: none !important; animation: none !important; } }
@media (forced-colors: active) {
  :root { --bg: Canvas; --surface: Canvas; --border: CanvasText; --text: CanvasText; --muted: CanvasText; --accent: LinkText; }
  a:focus-visible { outline: 2px solid Highlight; }
}
@media print {
  body { background: #ffffff; color: #000000; padding: 0; }
  article { break-inside: avoid; border-color: #cccccc; background: #ffffff; }
}
</style>
</head><body><main>
<h1>Aviary export</h1>
<p class="summary">${records.length} records, generated ${new Date().toISOString()}.</p>
<p class="summary">Media status is explicit: captured bytes use package-relative links; remote references are not fetched until a link is activated.</p>
${rows}
</main></body></html>`;

  return {
    filename: "tweets.html",
    contentType: "text/html",
    data: TEXT_ENCODER.encode(html)
  };
}

function markdownArtifact(records: ExportRecord[]): ExportArtifact {
  const sections = records.map((record) => {
    const header = `## ${record.displayName ?? record.handle ?? "Unknown"} (@${record.handle ?? "anon"}) · ${record.capturedAt}`;
    const language = normalizePostLanguage(record.language);
    const frontmatter = `---\nlanguage: ${language ?? "null"}\n---`;
    const body = record.text.split("\n").map((line) => `> ${line}`).join("\n");
    const media =
      record.media.length === 0
        ? ""
        : `\n\n${record.media.map((entry) => {
            const capture = describeMediaCapture(entry, record.capturedAt);
            const safeTarget = capture.packagePath
              ? safeRelativePath(capture.packagePath)
              : safeHref(capture.sourceUrl);
            const label = `${entry.kind} · ${capture.status}`;
            const link = safeTarget ? `[${label}](${escapeMarkdownUrl(safeTarget)})` : label;
            const details = `captured ${capture.capturedAt ?? "unknown"}; bytes ${capture.byteLength ?? "unknown"}; sha256 ${capture.sha256 ?? "unknown"}`;
            return `- ${link} (${details})`;
          }).join("\n")}`;
    const safePermalink = record.permalink ? safeHref(record.permalink) : "";
    const permalink = safePermalink ? `\n\n${safePermalink}` : "";
    return `${frontmatter}\n\n${header}\n\nAudience: ${normalizeAudience(record.audience)}\n\n${body}${media}${permalink}`;
  });

  const md = `# Aviary export\n\nGenerated ${new Date().toISOString()} · ${records.length} records. Media links marked remote-reference are not fetched automatically.\n\n${sections.join("\n\n---\n\n")}\n`;

  return {
    filename: "tweets.md",
    contentType: "text/markdown",
    data: TEXT_ENCODER.encode(md)
  };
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
  const dir = localeDirection(locale);
  const generatedAt = (options.generatedAt ?? new Date()).toISOString();
  const title = options.title?.trim() || t(STANDALONE_SNAPSHOT_COPY.title);

  let inlinedMedia = 0;
  let omittedMedia = 0;
  let inlinedBytes = 0;

  const articles = visible
    .map((record) => {
      const mediaHtml = record.media
        .map((entry) => {
          if (entry.attribution) {
            const mediaAudience = normalizeAudience(entry.attribution.audience);
            if (
              (mediaAudience === "protected" && !selection.includeProtected) ||
              (mediaAudience === "unknown" && !selection.includeUnknown)
            ) {
              omittedMedia += 1;
              return `<figure class="av-snap-media-note"><figcaption>${escapeHtml(entry.kind)}: ${escapeHtml(t(STANDALONE_SNAPSHOT_COPY.audienceOmitted))}</figcaption></figure>`;
            }
          }
          const safeRemote = safeHref(entry.url || entry.sourceUrl || "");
          const remoteLink = safeRemote
            ? ` <a href="${escapeHtml(safeRemote)}" rel="noopener noreferrer">${escapeHtml(safeRemote)}</a>`
            : "";

          if (!(entry.bytes instanceof Uint8Array) || entry.bytes.byteLength === 0) {
            omittedMedia += 1;
            return `<figure class="av-snap-media-note"><figcaption>${escapeHtml(entry.kind)}: ${escapeHtml(t(STANDALONE_SNAPSHOT_COPY.bytesNotCaptured))}${remoteLink}</figcaption></figure>`;
          }

          const mime = resolveSafeInlineMime(entry);
          if (!mime) {
            omittedMedia += 1;
            return `<figure class="av-snap-media-note"><figcaption>${escapeHtml(entry.kind)}: ${escapeHtml(t(STANDALONE_SNAPSHOT_COPY.typeNotEligible))}${remoteLink}</figcaption></figure>`;
          }

          if (
            entry.bytes.byteLength > maxItemBytes ||
            inlinedBytes + entry.bytes.byteLength > maxInlineMediaBytes
          ) {
            omittedMedia += 1;
            return `<figure class="av-snap-media-note"><figcaption>${escapeHtml(
              t(STANDALONE_SNAPSHOT_COPY.byteLimitOmitted)
                .replace("{kind}", () => entry.kind)
                .replace("{bytes}", () => String(entry.bytes!.byteLength))
            )}${remoteLink}</figcaption></figure>`;
          }

          inlinedBytes += entry.bytes.byteLength;
          inlinedMedia += 1;
          const dataUri = `data:${mime};base64,${bytesToBase64(entry.bytes)}`;
          const alt = escapeHtml(entry.altText ?? "");
          if (mime.startsWith("video/")) {
            return `<figure class="av-snap-media"><video controls preload="metadata" src="${dataUri}"></video></figure>`;
          }
          if (mime.startsWith("audio/")) {
            return `<figure class="av-snap-media"><audio controls preload="metadata" src="${dataUri}"></audio></figure>`;
          }
          const caption = entry.altText
            ? `<figcaption>${escapeHtml(entry.altText)}</figcaption>`
            : "";
          return `<figure class="av-snap-media"><img src="${dataUri}" alt="${alt}" />${caption}</figure>`;
        })
        .join("\n");

      const permalinkHref = record.permalink ? safeHref(record.permalink) : "";
      const permalink = permalinkHref
        ? `<a href="${escapeHtml(permalinkHref)}" rel="noopener noreferrer">${escapeHtml(permalinkHref)}</a>`
        : "";
      const displayTime = record.createdAt ?? record.capturedAt;
      const authorName = record.displayName ?? record.handle ?? t(STANDALONE_SNAPSHOT_COPY.unknownAuthor);

      return `<article class="record" data-audience="${normalizeAudience(record.audience)}">
  <header>
    <strong>${escapeHtml(authorName)}</strong>
    ${record.handle ? `<span class="handle">@${escapeHtml(record.handle)}</span>` : ""}
    <time datetime="${escapeHtml(displayTime)}">${escapeHtml(displayTime)}</time>
  </header>
  <p${languageAttribute(record.language)} dir="auto"><bdi dir="auto">${escapeHtml(record.text).replace(/\n/g, "<br>")}</bdi></p>
  ${mediaHtml}
  ${permalink ? `<footer>${permalink}</footer>` : ""}
</article>`;
    })
    .join("\n");

  const postCountText = (
    visible.length === 1
      ? t(STANDALONE_SNAPSHOT_COPY.postCountSingular)
      : t(STANDALONE_SNAPSHOT_COPY.postCountPlural)
  ).replace("{count}", () => String(visible.length));
  const summaryParts = [
    postCountText,
    excludedRecords > 0
      ? t(STANDALONE_SNAPSHOT_COPY.excludedByAudience).replace("{count}", () => String(excludedRecords))
      : "",
    t(STANDALONE_SNAPSHOT_COPY.mediaInlined)
      .replace("{count}", () => String(inlinedMedia))
      .replace("{bytes}", () => String(inlinedBytes)),
    omittedMedia > 0
      ? t(STANDALONE_SNAPSHOT_COPY.mediaOmitted).replace("{count}", () => String(omittedMedia))
      : "",
    t(STANDALONE_SNAPSHOT_COPY.generatedAt).replace("{at}", () => generatedAt)
  ]
    .filter(Boolean)
    .join(" · ");

  const html = `<!doctype html>
<html lang="${escapeHtml(locale)}" dir="${dir}"><head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; media-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none';" />
<title>${escapeHtml(title)}</title>
<style>
:root {
  --bg: #0b0e13;
  --surface: #141920;
  --surface-note: #1a212b;
  --border: #2f3842;
  --text: #eff3f4;
  --muted: #9aa7b4;
  --accent: #4dd3d0;
  color-scheme: dark;
}
@media (prefers-color-scheme: light) {
  :root {
    --bg: #f4f7f9;
    --surface: #ffffff;
    --surface-note: #eef3f6;
    --border: #9eb0ba;
    --text: #0f1419;
    --muted: #4b5a66;
    --accent: #006c72;
    color-scheme: light;
  }
}
* { box-sizing: border-box; }
body {
  margin: 0;
  padding: 24px;
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  font-size: 15px;
  line-height: 1.55;
  background: var(--bg);
  color: var(--text);
}
main { max-width: 48rem; margin: 0 auto; }
h1 { margin: 0 0 6px; font-size: 1.5rem; line-height: 1.25; }
.av-snap-summary { margin: 0 0 20px; color: var(--muted); font-size: 0.9rem; }
article.record {
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface);
  padding: 16px;
  margin-bottom: 16px;
}
header {
  display: flex;
  gap: 8px;
  align-items: baseline;
  flex-wrap: wrap;
  margin-bottom: 8px;
}
.handle, time { color: var(--muted); font-size: 0.9rem; }
time { margin-inline-start: auto; font-size: 0.82rem; }
p { margin: 0 0 12px; white-space: normal; overflow-wrap: anywhere; }
article.record p { max-width: 72ch; }
figure.av-snap-media { margin: 12px 0; }
figure.av-snap-media img,
figure.av-snap-media video,
figure.av-snap-media audio {
  display: block;
  max-width: 100%;
  height: auto;
  border-radius: 8px;
}
figure.av-snap-media audio { width: 100%; }
figure.av-snap-media figcaption {
  margin-top: 6px;
  color: var(--muted);
  font-size: 0.85rem;
}
figure.av-snap-media-note {
  margin: 12px 0;
  padding: 10px 12px;
  border: 1px dashed var(--border);
  border-radius: 8px;
  background: var(--surface-note);
  color: var(--muted);
  font-size: 0.88rem;
}
footer { margin-top: 8px; font-size: 0.85rem; }
a { color: var(--accent); overflow-wrap: anywhere; text-underline-offset: 3px; }
a:hover { text-decoration-thickness: 2px; }
a:focus-visible, video:focus-visible, audio:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
@media (max-width: 600px) {
  body { padding: 16px; }
  article.record { padding: 14px; }
}
@media (prefers-reduced-motion: reduce) {
  * { transition: none !important; animation: none !important; }
}
@media (forced-colors: active) {
  :root {
    --bg: Canvas;
    --surface: Canvas;
    --surface-note: Canvas;
    --border: CanvasText;
    --text: CanvasText;
    --muted: CanvasText;
    --accent: LinkText;
  }
  a:focus-visible, video:focus-visible, audio:focus-visible { outline: 2px solid Highlight; }
}
@media print {
  body { background: #ffffff; color: #000000; padding: 0; }
  article.record { break-inside: avoid; border-color: #cccccc; background: #ffffff; }
}
</style>
</head><body><main>
<h1>${escapeHtml(title)}</h1>
<p class="av-snap-summary">${escapeHtml(summaryParts)}</p>
${articles}
</main></body></html>`;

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

function safeRelativeHref(value: string): string {
  return safeRelativePath(value);
}

function escapeMarkdownUrl(value: string): string {
  return value.replace(/\\/g, "%5C").replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/\s/g, "%20");
}
