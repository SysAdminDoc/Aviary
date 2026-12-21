import type { ExportArtifact, ExportFormat, ExportRecord } from "./types.ts";
import { safeExternalHref as safeHref, safeRelativePath } from "./text-safety.ts";
import { describeMediaCapture, serializeExportRecords } from "./assets.ts";
import { reconstructThreads } from "./thread-reconstruction.ts";
import { formatXlsx } from "./xlsx.ts";
import { normalizeAudience } from "./audience.ts";
import { languageAttribute, normalizePostLanguage } from "./language.ts";

const TEXT_ENCODER = new TextEncoder();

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

/**
 * Post text is attacker-controlled and spreadsheets execute any cell that opens with a
 * formula sigil, so `=HYPERLINK(...)` in a post would run when the export is opened.
 * Prefixing with an apostrophe keeps the text intact and forces a literal cell.
 */
function neutralizeFormula(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

function csvCell(value: string): string {
  if (value === undefined || value === null) {
    return "";
  }
  const safe = neutralizeFormula(value);
  const needsQuotes = /[,"\r\n]/.test(safe);
  const escaped = safe.replace(/"/g, '""');
  return needsQuotes ? `"${escaped}"` : escaped;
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
      return `<article class="record" data-audience="${normalizeAudience(record.audience)}">
  <header>
    <strong>${escapeHtml(record.displayName ?? record.handle ?? "Unknown")}</strong>
    <span class="handle">@${escapeHtml(record.handle ?? "")}</span>
    <time datetime="${escapeHtml(record.capturedAt)}">${escapeHtml(record.capturedAt)}</time>
  </header>
  <p${languageAttribute(record.language)} dir="auto"><bdi dir="auto">${escapeHtml(record.text).replace(/\n/g, "<br>")}</bdi></p>
  <ul>${media}</ul>
  <footer>${permalink}</footer>
</article>`;
    })
    .join("\n");

  const html = `<!doctype html>
<html lang="en" dir="ltr"><head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Aviary export</title>
<style>
:root { --bg: #0a0a0a; --surface: #12161b; --border: #2f3336; --text: #e7e9ea; --muted: #9aa4ad; --accent: #4dc7ff; color-scheme: dark; }
@media (prefers-color-scheme: light) {
  :root { --bg: #f4f7f9; --surface: #ffffff; --border: #9eb0ba; --text: #0f1419; --muted: #4b5a66; --accent: #006c72; color-scheme: light; }
}
body { font: 14px/1.5 system-ui, sans-serif; background: var(--bg); color: var(--text); padding: 24px; margin: 0; }
main { max-width: 48rem; margin: 0 auto; }
article { border: 1px solid var(--border); border-radius: 12px; background: var(--surface); padding: 16px; margin-bottom: 16px; }
header { display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; margin-bottom: 6px; }
.handle { color: var(--muted); }
time { margin-inline-start: auto; color: var(--muted); font-size: 12px; }
ul { padding-inline-start: 18px; }
a { color: var(--accent); }
a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
@media (forced-colors: active) {
  :root { --bg: Canvas; --surface: Canvas; --border: CanvasText; --text: CanvasText; --muted: CanvasText; --accent: LinkText; }
  a:focus-visible { outline: 2px solid Highlight; }
}
</style>
</head><body><main>
<h1>Aviary export</h1>
<p>${records.length} records, generated ${new Date().toISOString()}.</p>
<p>Media status is explicit: captured bytes use package-relative links; remote references are not fetched until a link is activated.</p>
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
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeRelativeHref(value: string): string {
  return safeRelativePath(value);
}

function escapeMarkdownUrl(value: string): string {
  return value.replace(/\\/g, "%5C").replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/\s/g, "%20");
}
