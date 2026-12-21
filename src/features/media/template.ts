export interface FilenameFields {
  handle: string | null;
  authorId?: string | null;
  tweetId: string | null;
  index: number;
  total: number;
  date: Date;
  postDate?: Date | string | null;
  ext: string;
  text: string;
  mediaId: string | null;
}

const FORBIDDEN = /[<>:"/\\|?*\u0000-\u001f]/g;
const COLLAPSING_WHITESPACE = /\s+/g;
const WINDOWS_RESERVED = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i;

export function renderFilename(template: string, fields: FilenameFields): string {
  const datePart = formatDate(fields.date);
  const postDatePart = formatPostDate(fields.postDate);
  const safeHandle = sanitizeSegment(fields.handle ?? "unknown") || "unknown";
  const safeAuthorId = sanitizePathSegment(fields.authorId ?? "") || "unknown-id";
  const safeText = sanitizeSegment(fields.text).slice(0, 60);
  const tweetId = sanitizeSegment(fields.tweetId ?? "0") || "0";
  const mediaId = sanitizeSegment(fields.mediaId ?? tweetId) || tweetId;
  const indexLabel = String(fields.index + 1).padStart(2, "0");
  const totalLabel = String(Math.max(fields.total, 1)).padStart(2, "0");
  const safeExt = sanitizeSegment(fields.ext).replace(/^\.+|\.+$/g, "").toLowerCase() || "bin";

  const substitutions: Record<string, string> = {
    handle: safeHandle,
    account: safeHandle,
    authorId: safeAuthorId,
    tweetId,
    mediaId,
    index: indexLabel,
    total: totalLabel,
    date: datePart,
    postDate: postDatePart,
    text: safeText,
    ext: safeExt
  };

  const rendered = template
    .replace(/\{(\w+)\}/g, (match, key: string) => {
      const value = substitutions[key];
      return value === undefined ? match : value;
    })
    .replace(/[\\/]+/g, "/")
    .trim();

  const segments = rendered
    .split("/")
    .map((segment) => sanitizePathSegment(segment))
    .filter((segment) => segment.length > 0);

  let name = segments.join("/");

  if (name.length === 0) {
    name = `${safeHandle}_${tweetId}_${indexLabel}`;
  }

  if (!name.toLowerCase().endsWith(`.${safeExt}`)) {
    name = `${name}.${safeExt}`;
  }

  return name;
}

function sanitizeSegment(value: string): string {
  return value.replace(FORBIDDEN, "").replace(COLLAPSING_WHITESPACE, " ").trim();
}

function sanitizePathSegment(value: string): string {
  const cleaned = sanitizeSegment(value).replace(/^[.\s]+|[.\s]+$/g, "");
  if (cleaned.length === 0 || cleaned === "." || cleaned === "..") return "";
  return WINDOWS_RESERVED.test(cleaned) ? `_${cleaned}` : cleaned;
}

function formatPostDate(value: Date | string | null | undefined): string {
  if (!value) return "unknown-date";
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) return "unknown-date";
  return formatDate(parsed);
}

function formatDate(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
