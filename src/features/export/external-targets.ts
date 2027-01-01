import type { ExportArtifact, ExportRecord } from "./types.ts";
import { describeMediaCapture, serializeExportRecords } from "./assets.ts";
import { filterShareRecords, normalizeAudienceSelection, type ExportAudienceSelection } from "./audience.ts";
import { contextMarkdown, documentCopy, markdownBody, markdownLabel, markdownUrl } from "./document-page.ts";
import { parseExportDate, safeExternalHref, safeFileSlug, safeRelativePath, uniqueName } from "./text-safety.ts";
import { buildStoreZip } from "./zip-store.ts";

const ENCODER = new TextEncoder();

export type ExternalTargetId = "clipboard-markdown" | "obsidian" | "notion" | "raw-json";

export interface ExternalTargetResult {
  id: ExternalTargetId;
  artifact?: ExportArtifact;
  payload?: string;
  /** Obsidian only: each note's post id (null without one) and file name. */
  notes?: Array<[string | null, string]>;
}

export interface ObsidianExportOptions {
  /** Notes earlier exports saved, by post id. Those posts keep their file names. */
  known?: ReadonlyMap<string, string>;
  /** Leave out posts `known` already has, and posts with no id. */
  onlyNew?: boolean;
}

export function renderForExternalTarget(
  target: ExternalTargetId,
  records: readonly ExportRecord[],
  options: { audience?: Partial<ExportAudienceSelection>; obsidian?: ObsidianExportOptions } = {}
): ExternalTargetResult {
  const selected = filterShareRecords(records, normalizeAudienceSelection(options.audience));
  switch (target) {
    case "clipboard-markdown":
      return { id: target, payload: toPlainMarkdown(selected) };
    case "obsidian": {
      const { artifact, notes } = toObsidianArtifact(selected, options.obsidian ?? {});
      return { id: target, artifact, notes };
    }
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
    const body = markdownBody(record.text).split("\n").map((line) => `> ${line}`).join("\n");
    const media = record.media.map((entry) => {
      const capture = describeMediaCapture(entry, record.capturedAt);
      const safeTarget = capture.packagePath
        ? safeRelativePath(capture.packagePath)
        : safeExternalHref(capture.sourceUrl);
      return `- ${entry.kind} · ${capture.status}: ${safeTarget || "no source URL"}; bytes ${capture.byteLength ?? "unknown"}; sha256 ${capture.sha256 ?? "unknown"}`;
    }).join("\n");
    const context = contextMarkdown(record, documentCopy("en"));
    return `### ${markdownLabel(record.displayName ?? handle)} (${markdownLabel(handle)})${permalink}\n\n${body}${context ? `\n\n${context}` : ""}${media ? `\n\n**Media**\n${media}` : ""}`;
  });
  return `# Aviary clipboard export\n\n${lines.join("\n\n---\n\n")}\n`;
}

/** One note per post, since Obsidian reads properties only at the top of a file. */
function toObsidianArtifact(
  records: readonly ExportRecord[],
  { known = new Map(), onlyNew = false }: ObsidianExportOptions
): { artifact: ExportArtifact; notes: Array<[string | null, string]> } {
  // Two captures can hold the same post. Keep one, and prefer a copy with the whole text.
  const posts = new Map<string | number, ExportRecord>();
  for (const [index, record] of records.entries()) {
    if (onlyNew && (!record.tweetId || known.has(record.tweetId))) continue;
    const key = record.tweetId ?? index;
    const kept = posts.get(key);
    if (!kept || (kept.textState && !record.textState)) posts.set(key, record);
  }
  // A new note must not take a name the vault already holds from an earlier export.
  const usedNames = new Set([...known.values()].map((name) => name.toLowerCase()));
  const saved: Array<[string | null, string]> = [];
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
    const filename = (record.tweetId ? known.get(record.tweetId) : undefined) ?? uniqueName(`${name}.md`, usedNames);
    saved.push([record.tweetId ?? null, filename]);
    return {
      filename,
      data: ENCODER.encode(
        `${frontmatter}\n\n# ${markdownLabel(record.displayName ?? handle)}\n\n${markdownBody(record.text)}${context ? `\n\n${context}` : ""}${mediaList}\n`
      )
    };
  });
  return {
    artifact: {
      filename: onlyNew ? "aviary-obsidian-new.zip" : "aviary-obsidian.zip",
      contentType: "application/zip",
      data: buildStoreZip(notes)
    },
    notes: saved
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
    lines.push(`## ${markdownLabel(record.displayName ?? handle)} · @${markdownLabel(handle)}`);
    lines.push("");
    const posted = parseExportDate(record.createdAt)?.toISOString();
    if (posted) lines.push(`*Posted:* ${posted}  `);
    lines.push(`*Captured:* ${record.capturedAt}  `);
    if (safePermalink) lines.push(`*Permalink:* ${safePermalink}  `);
    lines.push("");
    lines.push(markdownBody(record.text));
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
