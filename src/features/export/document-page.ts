/**
 * Wording, dates and styles shared by the pages an export writes for people to read.
 *
 * The HTML export, the single-file snapshot and the static archive are three shapes of one thing:
 * saved posts on a page. Each used to carry its own stylesheet, its own words for a file that
 * wasn't kept, and a raw ISO timestamp. They now read from here, so a change to one reaches all.
 */
import type { ExportMedia, ExportRecord } from "./types.ts";
import { documentTime } from "./document-format.ts";
import { escapeXmlText, parseExportDate, safeExternalHref } from "./text-safety.ts";
import { translateText } from "../../platform/i18n.ts";

const DOCUMENT_COPY = {
  photo: "Photo",
  video: "Video",
  thumbnail: "Thumbnail",
  audio: "Audio",
  captions: "Captions",
  unknownAuthor: "Unknown author",
  viewOnX: "View on X",
  openOriginal: "Open the original",
  savedAt: "Saved {at}",
  exportedAt: "Exported {at}",
  fileNotSaved: "{kind}: this file wasn't saved.",
  imageDescription: "Image description: {text}",
  quotedPost: "Quoted post",
  poll: "Poll",
  communityNote: "Community note",
  linkCard: "Link",
  textShortened: "Only the opening was saved. Open the post on X for the rest.",
  textMissing: "Aviary couldn't read this post's text.",
  postCountSingular: "{count} post",
  postCountPlural: "{count} posts",
  heldBackByAudience: "{count} held back by the audience setting"
} as const;

export type DocumentCopy = Record<keyof typeof DOCUMENT_COPY, string>;

/** For a page that is English by design. The web archive's worker reads this, so it needs no translator. */
export const ENGLISH_COPY: DocumentCopy = DOCUMENT_COPY;

export function documentCopy(locale: string): DocumentCopy {
  const out = {} as DocumentCopy;
  for (const [key, english] of Object.entries(DOCUMENT_COPY)) {
    out[key as keyof DocumentCopy] = translateText(locale, english);
  }
  return out;
}

/** Fills `{name}` slots. A value is inserted as it is, so `$&` in captured text stays `$&`. */
export function fillCopy(text: string, values: Readonly<Record<string, string | number>>): string {
  return text.replace(/\{(\w+)\}/g, (slot, name: string) => (name in values ? String(values[name]) : slot));
}

export function mediaKindLabel(copy: DocumentCopy, kind: ExportMedia["kind"]): string {
  return kind === "subtitle" ? copy.captions : copy[kind] ?? kind;
}

export function postCountLabel(copy: DocumentCopy, count: number): string {
  return fillCopy(count === 1 ? copy.postCountSingular : copy.postCountPlural, { count });
}

/**
 * When a post was written, or when it was saved if X never gave the first.
 *
 * The two are different facts, so the second is labeled rather than standing in for the first.
 */
export function postTime(
  record: Pick<ExportRecord, "createdAt" | "capturedAt">,
  locale: string,
  copy: DocumentCopy
): { iso: string; label: string } | null {
  const written = parseExportDate(record.createdAt);
  if (written) return { iso: written.toISOString(), label: documentTime(written, locale) };
  const saved = parseExportDate(record.capturedAt);
  if (!saved) return null;
  return { iso: saved.toISOString(), label: fillCopy(copy.savedAt, { at: documentTime(saved, locale) }) };
}

export function pollLines(poll: NonNullable<ExportRecord["poll"]>): string[] {
  return poll.choices.map(({ label, voteShare }) => {
    if (!voteShare) return label;
    // Older captures kept the share inside the choice too: "Tea60%".
    const choice = label.length > voteShare.length && label.endsWith(voteShare) ? label.slice(0, -voteShare.length).trim() : label;
    return `${choice}: ${voteShare}`;
  });
}

/** The vote count X showed. Older captures saved the first choice in its place. */
export function pollTotal(poll: NonNullable<ExportRecord["poll"]>): string {
  const total = poll.totalVotes ?? "";
  return poll.choices.some(({ label }) => label.startsWith(total)) ? "" : total;
}

/** Says why a post's words are cut short or absent. Empty when nothing is missing. */
export function textNote(record: ExportRecord, copy: DocumentCopy): string {
  if (!record.textState) return "";
  return record.textState === "shortened" ? copy.textShortened : copy.textMissing;
}

/** Something a post carries besides its own words. `detail` follows the label in its title. */
export interface PostContext {
  label: "quotedPost" | "poll" | "linkCard" | "communityNote";
  detail: string;
  lines: string[];
  list?: true;
  /** Where the part's only line leads. */
  href?: string;
}

export function postContext(record: ExportRecord): PostContext[] {
  const { quote, poll, article, birdwatch } = record;
  const cardHref = safeExternalHref(article?.url ?? "");
  const cardTitle = article?.title?.replace(/\s+/g, " ").trim() || cardHref;
  const lines = (text: string): string[] => text.split(/\r?\n/).filter((line) => line.trim());
  return [
    ...(quote && (quote.handle || quote.text)
      ? [{ label: "quotedPost" as const, detail: quote.handle ? `@${quote.handle}` : "", lines: lines(quote.text) }]
      : []),
    ...(poll ? [{ label: "poll" as const, detail: pollTotal(poll), lines: pollLines(poll), list: true as const }] : []),
    ...(cardTitle ? [{ label: "linkCard" as const, detail: "", lines: [cardTitle], ...(cardHref ? { href: cardHref } : {}) }] : []),
    ...(birdwatch ? [{ label: "communityNote" as const, detail: "", lines: lines(birdwatch) }] : [])
  ];
}

const contextTitle = ({ label, detail }: PostContext, copy: DocumentCopy): string =>
  [copy[label], detail].filter(Boolean).join(" · ");

export function contextHtml(record: ExportRecord, copy: DocumentCopy): string {
  return postContext(record)
    .map((part) => {
      const { lines, list, href } = part;
      const inline = (line: string): string =>
        href ? `<a href="${escapeXmlText(href)}" rel="noopener noreferrer">${escapeXmlText(line)}</a>` : escapeXmlText(line);
      // A list takes one direction as a whole, or its bullets land outside it on a page read the other way.
      const items = lines.map((line) => (list ? `<li>${escapeXmlText(line)}</li>` : `<p dir="auto">${inline(line)}</p>`)).join("");
      return `  <aside class="context"><p class="meta">${escapeXmlText(contextTitle(part, copy))}</p>${list ? `<ul dir="auto">${items}</ul>` : items}</aside>`;
    })
    .join("\n");
}

/**
 * A post's words in a Markdown file. Its Markdown is kept, but a tag in it stays text: a reader that
 * draws HTML would otherwise load whatever image or frame the post named.
 */
export function markdownBody(value: string): string {
  return value.replace(/<(?=[A-Za-z/!?])/g, "&lt;");
}

/** Text for one line Aviary builds itself: a name in a heading, or the words of a link. */
export function markdownLabel(value: string): string {
  return markdownBody(value.replace(/\s+/g, " ").trim().replace(/[\\[\]`]/g, "\\$&"));
}

/**
 * A URL that cannot end its own link early or start a second one.
 *
 * Escaping only the closing paren left an unbalanced opening one able to nest, and square
 * brackets able to begin a link label, so an archive whose id_str carried a bracket-paren pair
 * produced a second destination the author never wrote.
 */
export function markdownUrl(value: string): string {
  return value
    .replace(/\\/g, "%5C")
    .replace(/\(/g, "%28")
    .replace(/\)/g, "%29")
    .replace(/\[/g, "%5B")
    .replace(/\]/g, "%5D")
    .replace(/\s/g, "%20");
}

/** Every line is quoted, so nothing in it can start a heading or a rule in the file around it. */
export function contextMarkdown(record: ExportRecord, copy: DocumentCopy): string {
  return postContext(record)
    .map((part) => [
      `**${markdownBody(contextTitle(part, copy))}**`,
      "",
      ...part.lines.map((line) => {
        if (part.href) return `[${markdownLabel(line)}](${markdownUrl(part.href)})`;
        return part.list ? `- ${markdownBody(line)}` : markdownBody(line);
      })
    ].map((line) => `> ${line}`.trimEnd()).join("\n"))
    .join("\n\n");
}

export const DOCUMENT_STYLES = `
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
    --border: #c3d0d8;
    --text: #0f1419;
    --muted: #4b5a66;
    --accent: #006c72;
    color-scheme: light;
  }
}
* { box-sizing: border-box; }
body {
  margin: 0;
  padding: 32px 24px;
  background: var(--bg);
  color: var(--text);
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  font-size: 1rem;
  line-height: 1.55;
}
main { max-width: 44rem; margin: 0 auto; }
h1 { margin: 0 0 6px; font-size: 1.5rem; line-height: 1.25; overflow-wrap: anywhere; }
a { color: var(--accent); overflow-wrap: anywhere; text-underline-offset: 3px; }
a:hover { text-decoration-thickness: 2px; }
a:focus-visible, video:focus-visible, audio:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.meta { margin: 0; color: var(--muted); font-size: 0.875rem; }
article {
  margin: 20px 0;
  padding: 18px 20px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface);
}
article > header { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; margin-bottom: 10px; }
article > header time { margin-inline-start: auto; }
/* A name, handle or date keeps its own direction inside a page that reads the other way. */
strong, .handle { unicode-bidi: plaintext; }
time { unicode-bidi: isolate; }
.handle, time { color: var(--muted); font-size: 0.875rem; }
.post-text { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
figure { margin: 14px 0 0; }
figure a { display: block; width: fit-content; max-width: 100%; border-radius: 8px; }
figure img, figure video, figure audio { display: block; max-width: 100%; height: auto; border-radius: 8px; }
figure img, figure video { max-height: 40rem; width: auto; }
figure audio { width: 100%; }
figcaption { margin-top: 6px; color: var(--muted); font-size: 0.875rem; }
.media-note {
  margin: 14px 0 0;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-note);
  color: var(--muted);
  font-size: 0.875rem;
  overflow-wrap: anywhere;
}
.context { margin: 14px 0 0; padding-inline-start: 12px; border-inline-start: 3px solid var(--border); overflow-wrap: anywhere; }
.context p, .context ul { margin: 4px 0 0; }
.context ul { padding-inline-start: 20px; }
article > footer { margin-top: 14px; font-size: 0.875rem; }
@media (max-width: 600px) {
  body { padding: 20px 16px; }
  article { padding: 14px 16px; }
  article > header time { flex-basis: 100%; margin-inline-start: 0; }
}
@media (prefers-reduced-motion: reduce) { * { transition: none !important; animation: none !important; } }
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
  article { break-inside: avoid; border-color: #cccccc; background: #ffffff; }
  article > footer a::after { content: " (" attr(href) ")"; }
}
`.trim();
