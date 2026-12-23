import type { ExportArtifact, ExportRecord } from "./types.ts";
import { describeMediaCapture, serializeExportRecords } from "./assets.ts";
import { filterShareRecords, normalizeAudienceSelection, type ExportAudienceSelection } from "./audience.ts";
import { contextMarkdown, documentCopy } from "./document-page.ts";
import { parseExportDate, safeExternalHref, safeFileSlug, safeRelativePath, uniqueName } from "./text-safety.ts";
import { buildStoreZip } from "./zip-store.ts";

const ENCODER = new TextEncoder();

export type ExternalTargetId = "clipboard-markdown" | "obsidian" | "notion" | "raw-json";

export interface ExternalTargetResult {
  id: ExternalTargetId;
  artifact?: ExportArtifact;
  payload?: string;
}

export function renderForExternalTarget(
  target: ExternalTargetId,
  records: readonly ExportRecord[],
  options: { audience?: Partial<ExportAudienceSelection> } = {}
): ExternalTargetResult {
  const selected = filterShareRecords(records, normalizeAudienceSelection(options.audience));
  switch (target) {
    case "clipboard-markdown":
      return { id: target, payload: toPlainMarkdown(selected) };
    case "obsidian":
      return { id: target, artifact: toObsidianArtifact(selected) };
    case "notion":
      return { id: target, artifact: toNotionArtifact(selected) };
    case "raw-json":
      return { id: target, artifact: toJsonArtifact(records) };
    default:
      return { id: "clipboard-markdown", payload: toPlainMarkdown(records) };
  }
}

function toPlainMarkdown(records: readonly ExportRecord[]): string {
  const lines = records.map((record) => {
    const handle = record.handle ? `@${record.handle}` : "(unknown)";
    const safePermalink = record.permalink ? safeExternalHref(record.permalink) : "";
    const permalink = safePermalink ? ` · [link](${markdownUrl(safePermalink)})` : "";
    const body = record.text.split("\n").map((line) => `> ${line}`).join("\n");
    const media = record.media.map((entry) => {
      const capture = describeMediaCapture(entry, record.capturedAt);
      const safeTarget = capture.packagePath
        ? safeRelativePath(capture.packagePath)
        : safeExternalHref(capture.sourceUrl);
      return `- ${entry.kind} · ${capture.status}: ${safeTarget || "no source URL"}; bytes ${capture.byteLength ?? "unknown"}; sha256 ${capture.sha256 ?? "unknown"}`;
    }).join("\n");
    const context = contextMarkdown(record, documentCopy("en"));
    return `### ${markdownText(record.displayName ?? handle)} (${markdownText(handle)})${permalink}\n\n${body}${context ? `\n\n${context}` : ""}${media ? `\n\n**Media**\n${media}` : ""}`;
  });
  return `# Aviary clipboard export\n\n${lines.join("\n\n---\n\n")}\n`;
}

/** One note per post, since Obsidian reads properties only at the top of a file. */
function toObsidianArtifact(records: readonly ExportRecord[]): ExportArtifact {
  // Two captures can hold the same post. Keep one, and prefer a copy with the whole text.
  const posts = new Map<string | number, ExportRecord>();
  for (const [index, record] of records.entries()) {
    const key = record.tweetId ?? index;
    const kept = posts.get(key);
    if (!kept || (kept.textState && !record.textState)) posts.set(key, record);
  }
  const usedNames = new Set<string>();
  const notes = [...posts.values()].map((record) => {
    const safeId = record.tweetId ?? "no-id";
    const handle = record.handle ?? "anon";
    const posted = parseExportDate(record.createdAt)?.toISOString();
    const frontmatter = [
      "---",
      `tweet_id: ${yamlScalar(safeId)}`,
      `handle: ${yamlScalar(handle)}`,
      `display_name: ${yamlScalar(record.displayName ?? "")}`,
      `posted_at: ${posted ? yamlScalar(posted) : "null"}`,
      `captured_at: ${yamlScalar(record.capturedAt)}`,
      `surface: ${yamlScalar(record.surface)}`,
      `permalink: ${yamlScalar(record.permalink ? safeExternalHref(record.permalink) : "")}`,
      `tags: [${yamlScalar("aviary")}, ${yamlScalar(`x/${tagToken(handle)}`)}]`,
      "---"
    ].join("\n");
    const mediaList =
      record.media.length === 0
        ? ""
        : `\n\n${record.media.map((media) => {
            const capture = describeMediaCapture(media, record.capturedAt);
            const target = capture.packagePath
              ? safeRelativePath(capture.packagePath)
              : safeExternalHref(capture.sourceUrl);
            const label = `${media.kind} · ${capture.status}`;
            return `- ${target ? `[${label}](${markdownUrl(target)})` : label} · captured ${capture.capturedAt ?? "unknown"}; bytes ${capture.byteLength ?? "unknown"}; sha256 ${capture.sha256 ?? "unknown"}`;
          }).join("\n")}`;
    const context = contextMarkdown(record, documentCopy("en"));
    const name = [posted?.slice(0, 10), nameSlug(handle), nameSlug(safeId)].filter(Boolean).join(" ");
    return {
      filename: uniqueName(`${name}.md`, usedNames),
      data: ENCODER.encode(
        `${frontmatter}\n\n# ${markdownText(record.displayName ?? handle)}\n\n${record.text}${context ? `\n\n${context}` : ""}${mediaList}\n`
      )
    };
  });
  return {
    filename: "aviary-obsidian.zip",
    contentType: "application/zip",
    data: buildStoreZip(notes)
  };
}

/** Imported archives supply their own handles and ids, and nothing on that path limits their length. */
function nameSlug(value: string): string {
  return safeFileSlug(value.slice(0, 40));
}

/** Obsidian allows letters, digits, `_`, `-` and `/` in a tag, so a handle keeps only those. */
function tagToken(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80) || "anon";
}

/**
 * Identity text on a Markdown line the reader will open.
 *
 * Post text is left alone -- it is the content, and Markdown is what the export is for -- but a
 * display name or handle sits inside a heading Aviary builds, where a newline ends the heading and
 * a bracket starts a link the author did not write.
 */
function markdownText(value: string): string {
  return value.replace(/[\r\n]+/g, " ").replace(/([[\]<>`])/g, "\\$1").trim();
}

/**
 * Quotes a scraped value so it cannot break, or extend, the properties block.
 *
 * A JSON string is a YAML string, apart from a few invisible characters that YAML wants escaped.
 */
function yamlScalar(value: string): string {
  return JSON.stringify(value.replace(/[\r\n]+/g, " ")).replace(
    /[\u007f-\u009f\u2028\u2029\ufeff]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`
  );
}

function toNotionArtifact(records: readonly ExportRecord[]): ExportArtifact {
  // Notion's import is happiest with a single Markdown document that has predictable headings.
  const lines = ["# Aviary export"];
  for (const record of records) {
    const handle = record.handle ?? "anon";
    const safePermalink = record.permalink ? safeExternalHref(record.permalink) : "";
    lines.push("");
    lines.push(`## ${markdownText(record.displayName ?? handle)} · @${markdownText(handle)}`);
    lines.push("");
    const posted = parseExportDate(record.createdAt)?.toISOString();
    if (posted) lines.push(`*Posted:* ${posted}  `);
    lines.push(`*Captured:* ${record.capturedAt}  `);
    if (safePermalink) lines.push(`*Permalink:* ${safePermalink}  `);
    lines.push("");
    lines.push(record.text);
    const context = contextMarkdown(record, documentCopy("en"));
    if (context) lines.push("", context);
    if (record.media.length > 0) {
      lines.push("");
      lines.push("**Media**");
      for (const media of record.media) {
        const capture = describeMediaCapture(media, record.capturedAt);
        const safeTarget = capture.packagePath
          ? safeRelativePath(capture.packagePath)
          : safeExternalHref(capture.sourceUrl);
        lines.push(`- ${media.kind} · ${capture.status}: ${safeTarget || "no source URL"}; bytes ${capture.byteLength ?? "unknown"}; sha256 ${capture.sha256 ?? "unknown"}`);
      }
    }
  }
  return {
    filename: "aviary-notion.md",
    contentType: "text/markdown",
    data: ENCODER.encode(`${lines.join("\n")}\n`)
  };
}

function toJsonArtifact(records: readonly ExportRecord[]): ExportArtifact {
  const json = JSON.stringify(
    { generator: "Aviary", generatedAt: new Date().toISOString(), records: serializeExportRecords(records) },
    null,
    2
  );
  return {
    filename: "aviary-records.json",
    contentType: "application/json",
    data: ENCODER.encode(json)
  };
}

/**
 * A URL that cannot end its own link early or start a second one.
 *
 * Escaping only the closing paren left an unbalanced opening one able to nest, and square
 * brackets able to begin a link label, so an archive whose id_str carried a bracket-paren pair
 * produced a second destination the author never wrote.
 */
function markdownUrl(value: string): string {
  return value
    .replace(/\\/g, "%5C")
    .replace(/\(/g, "%28")
    .replace(/\)/g, "%29")
    .replace(/\[/g, "%5B")
    .replace(/\]/g, "%5D")
    .replace(/\s/g, "%20");
}
