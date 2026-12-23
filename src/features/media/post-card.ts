import { readInlineDisplayRaw } from "../../platform/inline-text.ts";
import {
  POST_TIME_SELECTOR,
  postPermalink,
  postStatusPath,
  snowflakeTime
} from "../../platform/x-dom-adapter.ts";
import { safeExternalHref, safeFileSlug } from "../export/text-safety.ts";
import { describedAlt } from "./alt-text.ts";

export type PostCardMediaOwnership = "own" | "quote" | "card";

export interface PostCardMediaItem {
  kind: "photo" | "video";
  ownership: PostCardMediaOwnership;
  ownerHandle: string | null;
  altText: string;
}

/** The words drawn on a card besides the post's own. */
export interface PostCardLabels {
  photo: string;
  video: string;
  quoted: string;
  linkPreview: string;
  noText: string;
  unknownAuthor: string;
}

const ENGLISH_LABELS: PostCardLabels = {
  photo: "Photo",
  video: "Video",
  quoted: "Quoted post",
  linkPreview: "Link preview",
  noText: "This post has no text.",
  unknownAuthor: "Unknown author"
};

export interface PostCardInput {
  tweetId: string | null;
  /** Empty when the page doesn't say who wrote it. */
  displayName: string;
  handle: string;
  text: string;
  timestamp: string | null;
  permalink: string | null;
  media: PostCardMediaItem[];
  theme?: "dark" | "light";
  width?: number;
  labels?: PostCardLabels;
}

export interface PostCardCopyResult {
  copied: boolean;
  withPermalink: boolean;
  reason?: "unsupported" | "clipboard_error";
}

function parseHandleFromStatusPath(pathValue: string | null): { handle: string | null; tweetId: string | null } {
  if (!pathValue) return { handle: null, tweetId: null };
  const m = /^\/([A-Za-z0-9_]{1,30})\/status\/(\d{1,25})/.exec(pathValue);
  return { handle: m?.[1] ?? null, tweetId: m?.[2] ?? null };
}

/** False for a repost X nests in a row of its own, where the inner article is the post itself. */
function hasOwnAuthor(article: Element): boolean {
  return Array.from(article.querySelectorAll('[data-testid="User-Name"]')).some(
    (name) => name.closest("article") === article
  );
}

function findQuoteContainer(node: Element, article: Element): Element | null {
  let cursor = node.parentElement;
  while (cursor && cursor !== article) {
    if (
      cursor.matches(
        '[data-testid="quoteTweet"], [data-slot="embedded-tweet-frame"], [aria-labelledby="quoted"]'
      ) ||
      (cursor.matches("article") && hasOwnAuthor(article))
    ) {
      return cursor;
    }
    if (
      cursor.tagName.toLowerCase() !== "a" &&
      cursor.getAttribute("role") === "link" &&
      (cursor.querySelector('[data-testid="User-Name"], [data-testid="tweetText"]') !== null ||
        Array.from(cursor.querySelectorAll('a[href*="/status/"]')).some(
          (link) => !/\/(?:photo|video)\/\d+/.test(link.getAttribute("href") ?? "")
        ))
    ) {
      return cursor;
    }
    cursor = cursor.parentElement;
  }
  return null;
}

function readInlineDisplayText(node: Element): string {
  return readInlineDisplayRaw(node).replace(/\s+/g, " ").trim();
}

function extractQuoteHandle(quote: Element): string | null {
  const link = quote.querySelector<HTMLAnchorElement>('a[href*="/status/"]');
  const parsed = parseHandleFromStatusPath(link?.getAttribute("href") ?? null);
  if (parsed.handle) return parsed.handle;
  const mention = quote.textContent?.match(/@([A-Za-z0-9_]{1,30})/);
  return mention?.[1] ?? null;
}

function queryOwn(article: Element, selector: string): Element | null {
  for (const el of Array.from(article.querySelectorAll(selector))) {
    if (!findQuoteContainer(el, article)) return el;
  }
  return null;
}

function mediaOwnershipForNode(
  node: Element,
  article: Element,
  postHandle: string | null
): { ownership: PostCardMediaOwnership; ownerHandle: string | null } {
  const quote = findQuoteContainer(node, article);
  if (quote) {
    return { ownership: "quote", ownerHandle: extractQuoteHandle(quote) };
  }
  const card = node.closest('[data-testid="card.wrapper"], [data-testid="card.layoutLarge.media"], [data-testid="card.layoutSmall.media"]');
  if (card && article.contains(card)) {
    return { ownership: "card", ownerHandle: null };
  }
  return { ownership: "own", ownerHandle: postHandle };
}

/**
 * Extracts explicit author, timestamp, permalink, media ownership, and alt text from an X post
 * article (supporting both classic and rebuilt client DOM without bleeding from quoted posts).
 */
export function extractPostCardFromArticle(
  article: Element,
  theme: "dark" | "light" = "dark"
): PostCardInput {
  const statusPath = postStatusPath(article);
  const parsed = parseHandleFromStatusPath(statusPath);
  const permalinkEl = postPermalink(article);
  const rawHref = permalinkEl?.getAttribute("href") ?? statusPath ?? "";
  const permalink = rawHref
    ? safeExternalHref(rawHref.startsWith("/") ? `https://x.com${rawHref}` : rawHref) || null
    : null;

  const userNameNode = queryOwn(article, '[data-testid="User-Name"]');
  let displayName = "";
  let handle = parsed.handle ?? "";
  if (userNameNode) {
    const isMetaTimestamp = (el: Element): boolean =>
      el.closest('time, a[href*="/status/"]') !== null;
    const pieces = Array.from(userNameNode.querySelectorAll('span, div[dir="auto"]'))
      .filter((el) => el.children.length === 0 && !isMetaTimestamp(el))
      .map((s) => s.textContent?.trim() ?? "")
      .filter(Boolean);
    const foundHandle = pieces.find((s) => /^@[A-Za-z0-9_]{1,30}$/.test(s));
    if (foundHandle && !handle) handle = foundHandle.slice(1);

    // Prefer the first non-status author link so display names containing inline emoji <img>
    // elements are preserved instead of skipped as non-leaf spans.
    const authorLinks = Array.from(userNameNode.querySelectorAll<HTMLAnchorElement>('a[href^="/"]'))
      .filter((a) => !isMetaTimestamp(a) && !/\/status\/\d+/.test(a.getAttribute("href") ?? ""));
    for (const link of authorLinks) {
      const candidate = readInlineDisplayText(link);
      if (candidate && !candidate.startsWith("@") && candidate !== "·") {
        displayName = candidate;
        break;
      }
    }
    if (!displayName) {
      const foundName = pieces.find((s) => !s.startsWith("@") && s !== "·" && !/^\d+[smhd]$/.test(s));
      if (foundName) {
        displayName = foundName;
      } else {
        // Fallback for emoji-only or mixed inline-img display names outside an <a> wrapper.
        const richNodes = Array.from(userNameNode.querySelectorAll('span, div[dir="auto"]'))
          .filter((el) => !isMetaTimestamp(el) && el.querySelector("img") !== null);
        for (const el of richNodes) {
          const candidate = readInlineDisplayText(el);
          if (
            candidate &&
            !candidate.startsWith("@") &&
            candidate !== "·" &&
            !(foundHandle && candidate.includes(foundHandle))
          ) {
            displayName = candidate;
            break;
          }
        }
      }
    }
  }
  if (!displayName && handle) displayName = `@${handle}`;

  const timeEl = queryOwn(article, POST_TIME_SELECTOR) ?? queryOwn(article, "time[datetime]");
  const rawDt = timeEl?.getAttribute("datetime")?.trim() ?? (parsed.tweetId ? snowflakeTime(parsed.tweetId) : null);
  const timestamp = rawDt && Number.isFinite(Date.parse(rawDt))
    ? new Date(rawDt).toISOString().replace("T", " ").slice(0, 16) + " UTC"
    : null;

  const textNode = queryOwn(article, '[data-testid="tweetText"]');
  const text = textNode ? readInlineDisplayRaw(textNode).trim() : "";

  const media: PostCardMediaItem[] = [];
  const seenKeys = new Set<string>();

  for (const photo of Array.from(article.querySelectorAll<HTMLImageElement>('[data-testid="tweetPhoto"] img, [data-testid="card.wrapper"] img'))) {
    const src = photo.currentSrc || photo.src || photo.getAttribute("src") || "";
    const key = `img:${src || media.length}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    const { ownership, ownerHandle } = mediaOwnershipForNode(photo, article, handle || null);
    media.push({
      kind: "photo",
      ownership,
      ownerHandle,
      altText: describedAlt(photo.getAttribute("alt"))
    });
  }

  for (const video of Array.from(article.querySelectorAll<HTMLVideoElement>('video, [data-testid="videoPlayer"]'))) {
    const isVideoEl = video.tagName.toLowerCase() === "video";
    if (!isVideoEl && video.querySelector("video")) continue;
    const key = `vid:${isVideoEl ? (video.currentSrc || video.src || video.poster || media.length) : media.length}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    const { ownership, ownerHandle } = mediaOwnershipForNode(video, article, handle || null);
    const aria = describedAlt(video.getAttribute("aria-label"));
    media.push({
      kind: "video",
      ownership,
      ownerHandle,
      altText: aria
    });
  }

  return {
    tweetId: parsed.tweetId,
    displayName,
    handle,
    text,
    timestamp,
    permalink,
    media,
    theme
  };
}

interface CardPalette {
  bg: string;
  surface: string;
  border: string;
  text: string;
  muted: string;
  accent: string;
  badgeBg: string;
}

const CARD_PALETTES: Record<"dark" | "light", CardPalette> = {
  dark: {
    bg: "#0b1015",
    surface: "#151d26",
    border: "#2d3945",
    text: "#eff3f4",
    muted: "#9aa7b4",
    accent: "#4dc7ff",
    badgeBg: "#1c2834"
  },
  light: {
    bg: "#f4f7f9",
    surface: "#ffffff",
    border: "#cfd9de",
    text: "#0f1419",
    muted: "#4b5a66",
    accent: "#006c72",
    badgeBg: "#e6eef2"
  }
};

/** Characters as the reader sees them, so a long line never breaks inside a flag or a family. */
function graphemes(text: string): string[] {
  const { Segmenter } = Intl as { Segmenter?: typeof Intl.Segmenter };
  if (!Segmenter) return Array.from(text);
  return Array.from(new Segmenter(undefined, { granularity: "grapheme" }).segment(text), ({ segment }) => segment);
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const paragraphs = text.split(/\r?\n/);
  const lines: string[] = [];
  for (const paragraph of paragraphs) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push("");
      continue;
    }
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        // Break overly long unspaced tokens (such as URLs) so they never overflow the card edge.
        if (ctx.measureText(word).width > maxWidth) {
          let chunk = "";
          for (const ch of graphemes(word)) {
            if (ctx.measureText(chunk + ch).width > maxWidth && chunk) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          current = chunk;
        } else {
          current = word;
        }
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

/** "Photo · @alice", "Quoted post · Video · @bob" or "Link preview · Photo". */
function mediaHeading(item: PostCardMediaItem, labels: PostCardLabels): string {
  const parts = [item.kind === "video" ? labels.video : labels.photo];
  if (item.ownership === "quote") parts.unshift(labels.quoted);
  if (item.ownership === "card") parts.unshift(labels.linkPreview);
  // Isolated, or right-to-left text around the handle moves its @ to the far side.
  if (item.ownership !== "card" && item.ownerHandle) parts.push(`\u2066@${item.ownerHandle}\u2069`);
  return parts.join(" · ");
}

function fitTextWithEllipsis(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = "";
  for (const ch of graphemes(text)) {
    if (ctx.measureText(`${out}${ch}…`).width > maxWidth) break;
    out += ch;
  }
  return out ? `${out}…` : "…";
}

function appendTruncationEllipsis(
  ctx: CanvasRenderingContext2D,
  line: string,
  maxWidth: number
): string {
  const trimmed = line.replace(/…+$/, "").trimEnd();
  if (!trimmed) return "…";
  if (ctx.measureText(`${trimmed}…`).width <= maxWidth) return `${trimmed}…`;
  return fitTextWithEllipsis(ctx, trimmed, maxWidth);
}

/** Space between two media boxes. */
const MEDIA_GAP = 10;

const RTL_CHAR_RE = /[\u0590-\u08FF\uFB1D-\uFDFD\uFE70-\uFEFC]/;
/** X gives links, tags and handles a direction of their own, so they don't decide the post's. */
const OWN_DIRECTION_RE = /\u2066[^\u2069]*\u2069|https?:\/\/\S+|[@#\uff03\uff20][\p{L}\p{M}\p{N}_]+|\$[A-Za-z]{1,6}(?:[._][A-Za-z]{1,2})?(?![\p{L}\p{N}])/gu;

/** The side the text starts on: its first letter decides, as on X. */
function readsRightToLeft(text: string): boolean {
  const letter = /\p{L}/u.exec(text.replace(OWN_DIRECTION_RE, " ")) ?? /\p{L}/u.exec(text);
  return letter !== null && RTL_CHAR_RE.test(letter[0]);
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Draws lines from the side `text` starts on, and returns the baseline after the last one. The lines
 * can't say that themselves, because a long link may be spread over several.
 */
function drawLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  lines: string[],
  x: number,
  baseline: number,
  width: number,
  lineHeight: number
): number {
  const rtl = readsRightToLeft(text);
  ctx.save();
  ctx.direction = rtl ? "rtl" : "ltr";
  ctx.textAlign = rtl ? "right" : "left";
  let y = baseline;
  for (const line of lines) {
    ctx.fillText(line, rtl ? x + width : x, y, width);
    y += lineHeight;
  }
  ctx.restore();
  return y;
}

/**
 * Renders a deterministic, local, high-DPI post card onto a `<canvas>` carrying explicit author,
 * timestamp, permalink, media ownership, and ALT text with zero remote fetches.
 */
export function renderPostCardCanvas(
  input: PostCardInput,
  documentObject: Document = document
): HTMLCanvasElement {
  const palette = CARD_PALETTES[input.theme === "light" ? "light" : "dark"];
  const labels = input.labels ?? ENGLISH_LABELS;
  const width = Math.max(480, Math.min(1200, Math.trunc(input.width ?? 680)));
  const scale = 2;
  const outerPad = 24;
  const cardPad = 24;
  const innerWidth = width - outerPad * 2 - cardPad * 2;
  const fontStack = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

  const measureCanvas = documentObject.createElement("canvas");
  const mctx = measureCanvas.getContext("2d");
  if (!mctx) throw new Error("2D canvas context unavailable");

  mctx.font = `400 18px ${fontStack}`;
  const postText = input.text.trim();
  const bodyText = postText || labels.noText;
  const allBodyLines = wrapLines(mctx, bodyText, innerWidth);
  const bodyLines = allBodyLines.slice(0, 28);
  if (allBodyLines.length > 28 && bodyLines.length > 0) {
    bodyLines[bodyLines.length - 1] = appendTruncationEllipsis(mctx, bodyLines[bodyLines.length - 1]!, innerWidth);
  }

  mctx.font = `400 13px ${fontStack}`;
  const mediaBlocks = input.media.slice(0, 6).map((item) => {
    const header = mediaHeading(item, labels);
    const allAltLines = item.altText ? wrapLines(mctx, item.altText, innerWidth - 28) : [];
    const altLines = allAltLines.slice(0, 6);
    if (allAltLines.length > 6 && altLines.length > 0) {
      altLines[altLines.length - 1] = appendTruncationEllipsis(mctx, altLines[altLines.length - 1]!, innerWidth - 28);
    }
    const blockHeight = altLines.length > 0 ? 44 + altLines.length * 18 : 40;
    return { header, alt: item.altText ?? "", altLines, blockHeight };
  });

  mctx.font = `400 12px ${fontStack}`;
  const permalinkLines = input.permalink
    ? wrapLines(mctx, input.permalink, innerWidth).slice(0, 2)
    : [];

  // Calculate exact card height
  let y = outerPad + cardPad;
  const headerHeight = 46;
  y += headerHeight + 14;
  const bodyHeight = bodyLines.length * 26;
  y += bodyHeight;
  if (mediaBlocks.length > 0) {
    y += 16;
    for (const block of mediaBlocks) {
      y += block.blockHeight;
    }
    y += (mediaBlocks.length - 1) * MEDIA_GAP;
  }
  const footerHeight = 18 + (permalinkLines.length > 0 ? permalinkLines.length * 17 + 6 : 0) + 12;
  y += 16 + footerHeight + cardPad + outerPad;
  const height = Math.max(240, y);

  const canvas = documentObject.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;

  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas context unavailable");
  ctx.scale(scale, scale);

  // Outer backdrop
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, width, height);

  // Card surface
  const cardX = outerPad;
  const cardY = outerPad;
  const cardW = width - outerPad * 2;
  const cardH = height - outerPad * 2;
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 12);
  ctx.fillStyle = palette.surface;
  ctx.fill();
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  let cursorY = cardY + cardPad;
  const contentX = cardX + cardPad;

  // Author header
  ctx.fillStyle = palette.text;
  ctx.font = `700 18px ${fontStack}`;
  ctx.fillText(
    fitTextWithEllipsis(ctx, input.displayName || labels.unknownAuthor, innerWidth),
    contentX,
    cursorY + 18,
    innerWidth
  );

  ctx.fillStyle = palette.muted;
  ctx.font = `400 14px ${fontStack}`;
  const metaLine = [input.handle && `@${input.handle}`, input.timestamp].filter(Boolean).join(" · ");
  ctx.fillText(fitTextWithEllipsis(ctx, metaLine, innerWidth), contentX, cursorY + 40, innerWidth);
  cursorY += headerHeight + 14;

  ctx.fillStyle = postText ? palette.text : palette.muted;
  ctx.font = `400 18px ${fontStack}`;
  cursorY = drawLines(ctx, bodyText, bodyLines, contentX, cursorY + 18, innerWidth, 26) - 18;

  // Whose media it is, and its description when the author wrote one
  if (mediaBlocks.length > 0) {
    cursorY += 16;
    for (const [index, block] of mediaBlocks.entries()) {
      if (index > 0) cursorY += MEDIA_GAP;
      drawRoundedRect(ctx, contentX, cursorY, innerWidth, block.blockHeight, 10);
      ctx.fillStyle = palette.badgeBg;
      ctx.fill();
      ctx.strokeStyle = palette.border;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = palette.accent;
      ctx.font = `700 13px ${fontStack}`;
      const heading = fitTextWithEllipsis(ctx, block.header, innerWidth - 28);
      drawLines(ctx, heading, [heading], contentX + 14, cursorY + 25, innerWidth - 28, 18);

      ctx.fillStyle = palette.text;
      ctx.font = `400 13px ${fontStack}`;
      drawLines(ctx, block.alt, block.altLines, contentX + 14, cursorY + 46, innerWidth - 28, 18);
      cursorY += block.blockHeight;
    }
  }

  // Footer divider + permalink + signature
  cursorY += 16;
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(contentX, cursorY);
  ctx.lineTo(contentX + innerWidth, cursorY);
  ctx.stroke();
  cursorY += 18;

  if (permalinkLines.length > 0) {
    ctx.fillStyle = palette.accent;
    ctx.font = `400 12px ${fontStack}`;
    for (const line of permalinkLines) {
      ctx.fillText(line, contentX, cursorY + 12);
      cursorY += 17;
    }
    cursorY += 6;
  }

  ctx.fillStyle = palette.muted;
  ctx.font = `600 11px ${fontStack}`;
  ctx.fillText("Aviary", contentX, cursorY + 12);

  return canvas;
}

export function renderPostCardPng(
  input: PostCardInput,
  documentObject: Document = document
): Promise<Blob> {
  const canvas = renderPostCardCanvas(input, documentObject);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Could not encode post card PNG"));
    }, "image/png");
  });
}

/**
 * Feature-detects PNG clipboard writing using `ClipboardItem.supports("image/png")` when exposed.
 */
export function canCopyPngToClipboard(): boolean {
  const nav = globalThis.navigator;
  if (!nav?.clipboard || typeof nav.clipboard.write !== "function") return false;
  const Ctor = (globalThis as { ClipboardItem?: typeof ClipboardItem & { supports?: (type: string) => boolean } }).ClipboardItem;
  if (typeof Ctor !== "function") return false;
  if (typeof Ctor.supports === "function") {
    return Ctor.supports("image/png");
  }
  return true;
}

/**
 * Copies the PNG card (and permalink as `text/plain` when supported) synchronously inside a click
 * gesture so Chrome 107+ retains user activation while the canvas encodes the PNG blob.
 */
export function copyPostCardInGesture(
  input: PostCardInput,
  documentObject: Document = document
): Promise<PostCardCopyResult> {
  if (!canCopyPngToClipboard()) {
    return Promise.resolve({ copied: false, withPermalink: false, reason: "unsupported" });
  }
  const Ctor = (globalThis as { ClipboardItem: typeof ClipboardItem & { supports?: (type: string) => boolean } }).ClipboardItem;
  try {
    const pngPromise = renderPostCardPng(input, documentObject);
    // Attach a quiet observer so a rejected canvas encode never triggers unhandledrejection if
    // ClipboardItem construction or clipboard.write fails before consuming pngPromise.
    void pngPromise.catch(() => undefined);
    const items: Record<string, Promise<Blob>> = {
      "image/png": pngPromise
    };
    const safeLink = input.permalink ? safeExternalHref(input.permalink) : "";
    const includeText = Boolean(safeLink) && (typeof Ctor.supports !== "function" || Ctor.supports("text/plain"));
    if (includeText) {
      items["text/plain"] = Promise.resolve(new Blob([safeLink], { type: "text/plain" }));
    }
    const clipItem = new Ctor(items);
    return navigator.clipboard
      .write([clipItem])
      .then(() => ({ copied: true, withPermalink: includeText }))
      .catch(() => ({ copied: false, withPermalink: false, reason: "clipboard_error" as const }));
  } catch {
    return Promise.resolve({ copied: false, withPermalink: false, reason: "clipboard_error" });
  }
}

export async function downloadPostCardPng(
  input: PostCardInput,
  documentObject: Document = document
): Promise<string> {
  const blob = await renderPostCardPng(input, documentObject);
  const slug = safeFileSlug(`${input.handle || "unknown"}_${input.tweetId ?? "post"}`);
  const filename = `aviary-card-${slug}.png`;
  const url = URL.createObjectURL(blob);
  try {
    const a = documentObject.createElement("a");
    a.href = url;
    a.download = filename;
    a.style.display = "none";
    (documentObject.body ?? documentObject.documentElement).append(a);
    a.click();
    a.remove();
  } finally {
    setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore cleanup errors.
      }
    }, 1000);
  }
  return filename;
}
