import { CARD_BOUNDARY_SELECTOR, extractTweet, quotedPost, type ExtractTweetOptions } from "../media/extract.ts";
import { isSaveableVariantUrl } from "../media/video-extract.ts";
import { tweetIdFromHref } from "../media/urls.ts";
import type {
  ExportArticleSummary,
  ExportMedia,
  ExportPoll,
  ExportQuoteSummary,
  ExportRecord
} from "./types.ts";
import { normalizePostLanguage } from "./language.ts";
import { readInlineDisplayRaw } from "../../platform/inline-text.ts";
import { isPostShortened } from "../../platform/post-expansion.ts";
import { POLL_CHOICE_SELECTOR } from "../../platform/x-dom-adapter.ts";

export interface CollectExportOptions {
  mediaMetadata?: ExtractTweetOptions["mediaMetadata"];
}

export function collectExportRecords(
  root: ParentNode,
  surface: string,
  options: CollectExportOptions = {}
): ExportRecord[] {
  const articles = root instanceof Element && root.matches('article[data-testid="tweet"]')
    ? [root]
    : Array.from(root.querySelectorAll<Element>('article[data-testid="tweet"]'));

  const seen = new Set<string>();
  const records: ExportRecord[] = [];
  const now = new Date().toISOString();

  for (const article of articles) {
    const tweet = extractTweet(
      article,
      options.mediaMetadata ? { mediaMetadata: options.mediaMetadata } : {}
    );
    const key = `${tweet.tweetId ?? "noid"}:${tweet.handle ?? "noh"}:${(tweet.text || "").slice(0, 60)}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);

    const media: ExportMedia[] = [];
    for (const item of tweet.media) {
      if (item.kind === "video" && item.video?.preferred) {
        // A MediaSource blob URL is meaningless outside the tab that created it, so shipping it
        // in an export is worse than shipping nothing: the metadata and permalink still carry
        // what the record is, and the URL no longer pretends to be fetchable.
        const url = item.video.preferred.url;
        const entry: ExportMedia = {
          kind: "video",
          url: isSaveableVariantUrl(url) ? url : "",
          type: item.video.preferred.type
        };
        if (item.video.poster) entry.poster = item.video.poster;
        if (item.video.preferred.width !== null) entry.width = item.video.preferred.width;
        if (item.video.preferred.height !== null) entry.height = item.video.preferred.height;
        if (item.video.preferred.bitrate !== null) entry.bitrate = item.video.preferred.bitrate;
        media.push(entry);
      } else if (item.kind === "audio" && item.audio?.preferred) {
        const variant = item.audio.preferred;
        if (!isSaveableVariantUrl(variant.url, variant.type)) continue;
        media.push({
          kind: "audio",
          url: variant.url,
          type: variant.type,
          ...(variant.bitrate !== null ? { bitrate: variant.bitrate } : {})
        });
      } else if (item.kind === "subtitle" && item.subtitle?.track) {
        const track = item.subtitle.track;
        if (!isSaveableVariantUrl(track.url, track.type)) continue;
        media.push({
          kind: "subtitle",
          url: track.url,
          type: track.type,
          ...(track.language ? { language: track.language } : {}),
          ...(track.label ? { label: track.label } : {})
        });
      } else if (item.image) {
        const entry: ExportMedia = {
          kind: item.kind === "thumbnail" ? "thumbnail" : "photo",
          url: item.image.url,
          type: item.image.format
        };
        if (item.altText) entry.altText = item.altText;
        media.push(entry);
      } else {
        continue;
      }
      // A record that lists a quoted post's photo among its own media claims the account authored
      // it. Say whose it is instead of dropping it: the asset was on the page, and a reader of the
      // export can tell the two apart.
      const attributed = media.at(-1);
      if (attributed && item.owner.scope !== "post") {
        attributed.attribution = { scope: item.owner.scope, handle: item.owner.handle };
      }
    }

    const displayName = readDisplayName(article);
    const permalink = readPermalink(article, tweet.handle, tweet.tweetId);
    const poll = readPoll(article);
    const quote = readQuote(article);
    const articleSummary = readArticle(article);
    const birdwatch = readBirdwatch(article);

    const record: ExportRecord = {
      tweetId: tweet.tweetId,
      handle: tweet.handle,
      displayName,
      text: tweet.text,
      capturedAt: now,
      surface,
      media,
      permalink,
      language: readPostLanguage(article),
      audience: "unknown"
    };
    for (const entry of record.media) {
      if (entry.attribution) entry.attribution = { ...entry.attribution, audience: record.audience ?? "unknown" };
    }
    if (poll) record.poll = poll;
    if (quote) record.quote = quote;
    if (articleSummary) record.article = articleSummary;
    if (birdwatch) record.birdwatch = birdwatch;
    if (tweet.postDate) record.createdAt = tweet.postDate;
    if (isPostShortened(article)) {
      record.textState = "shortened";
    } else if (!tweet.text && media.length === 0 && !poll && !quote && !articleSummary && !article.querySelector(CARD_BOUNDARY_SELECTOR)) {
      record.textState = "missing";
    }
    records.push(record);
  }

  return records;
}

function readPostLanguage(article: Element): string | null {
  const textNode = article.querySelector('[data-testid="tweetText"]');
  return normalizePostLanguage(
    textNode?.getAttribute("lang") ??
      textNode?.closest("[lang]")?.getAttribute("lang") ??
      article.getAttribute("lang")
  );
}

function readPoll(article: Element): ExportPoll | null {
  const card = article.querySelector('[data-testid="cardPoll"]');
  if (card?.querySelector(POLL_CHOICE_SELECTOR)) return readRewrittenPoll(card);
  const bars = Array.from(article.querySelectorAll('[data-testid$="-progress-bar"], [data-testid="cardPoll"] li'));
  if (bars.length === 0) {
    return null;
  }
  const choices: ExportPoll["choices"] = [];
  for (const bar of bars) {
    const whole = readFirstText(bar);
    if (!whole) continue;
    // The share is its own element after the choice. A choice can say "50%" itself.
    const parts = Array.from(bar.querySelectorAll("*")).filter((part) => part.childElementCount === 0 && readFirstText(part));
    const last = readFirstText(parts.at(-1));
    const percentMatch = last && last !== whole && !followsEmoji(parts.at(-1)!)
      ? /^([0-9]+(?:\.[0-9]+)?)\s*%$/.exec(last)
      : null;
    const label = percentMatch ? whole.slice(0, whole.lastIndexOf(percentMatch[0])).trim() : whole;
    const choice: ExportPoll["choices"][number] = { label };
    if (percentMatch) {
      choice.percent = Number(percentMatch[1]);
      choice.voteShare = `${percentMatch[1]}%`;
    }
    choices.push(choice);
  }
  if (choices.length === 0) {
    return null;
  }
  const totals = Array.from(article.querySelectorAll('[data-testid="cardPoll"] span')).find(
    (span) => !span.closest('li, [data-testid$="-progress-bar"]')
  );
  const totalText = totals?.textContent?.trim() ?? "";
  const poll: ExportPoll = { choices };
  if (totalText.length > 0) {
    poll.totalVotes = totalText;
  }
  return poll;
}

/** "🚀 50%" is a choice somebody wrote. X breaks it up around the emoji, which it draws as a picture. */
function followsEmoji(part: Element): boolean {
  let whole = part;
  while (whole.parentElement?.childNodes.length === 1) whole = whole.parentElement;
  const before = whole.previousElementSibling;
  return before !== null && before.matches("img, span:has(> img:last-child)");
}

/** A poll on X's rewritten client, which draws the percent in a custom element with no text to read. */
function readRewrittenPoll(card: Element): ExportPoll | null {
  const choices: ExportPoll["choices"] = [];
  for (const row of Array.from(card.querySelectorAll<HTMLElement>(POLL_CHOICE_SELECTOR))) {
    // A poll with pictures keeps both its faces in the page, voting and results, and turns one off.
    const off = row.closest('[inert], [aria-hidden="true"]');
    if (off && card.contains(off)) continue;
    const label = row.querySelector("[data-label]")?.getAttribute("data-label")?.trim();
    if (!label) continue;
    const share = Number.parseFloat(row.style.getPropertyValue("--poll-choice-share"));
    if (row.querySelector('[role="radio"]') || !Number.isFinite(share)) {
      choices.push({ label });
      continue;
    }
    const percent = Math.round(share * 1000) / 10;
    choices.push({ label, percent, voteShare: `${percent}%` });
  }
  if (choices.length === 0) return null;
  const totalVotes = card.querySelector(".x-middot-group span")?.textContent?.trim();
  return totalVotes ? { choices, totalVotes } : { choices };
}

function readQuote(article: Element): ExportQuoteSummary | null {
  // One definition of "this is a quoted post", shared with the media extractor. They used to
  // disagree: this looked only for the two named test ids, while X's current Home renders the
  // quote as a focusable div with no test id at all -- so a record could carry the quoted post's
  // photo with no note that a quote existed.
  const quote = quotedPost(article);
  if (!quote) {
    return null;
  }
  const handleLink = quote.querySelector<HTMLAnchorElement>('a[href^="/"]');
  const handle = handleLink ? /\/([A-Za-z0-9_]{1,15})/.exec(handleLink.getAttribute("href") ?? "")?.[1] ?? null : null;
  const words = quote.querySelector('[data-testid="tweetText"]');
  return { handle, text: words ? readInlineDisplayRaw(words).trim() : "" };
}

function readArticle(article: Element): ExportArticleSummary | null {
  const card = article.querySelector('[data-testid="card.wrapper"], [data-testid="article"]');
  if (!card) {
    return null;
  }
  const titleNode = card.querySelector('[data-testid="card.layoutLarge.detail"] span, [data-testid="article-title"], h2');
  // On the rewritten client the card is itself the link.
  const link = card.matches("a[href]") ? (card as HTMLAnchorElement) : card.querySelector<HTMLAnchorElement>('a[href]');
  return {
    title: titleNode?.textContent?.trim() ?? null,
    url: link?.href ?? link?.getAttribute("href") ?? null
  };
}

function readBirdwatch(article: Element): string | undefined {
  const pivot = article.querySelector('[data-testid="birdwatch-pivot"]');
  if (!pivot) return undefined;
  // The heading, the note and X's question under it are separate blocks. Read as one string they
  // run together ("might want to knowTea is a drink").
  const blocks: Array<{ holder: Element | null; text: string }> = [];
  const walker = pivot.ownerDocument.createTreeWalker(pivot, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const parent = walker.currentNode.parentElement;
    // The rewritten client writes the heading again, shorter, for narrow screens.
    if (parent?.closest('[class~="sm:hidden"]')) continue;
    const holder = parent?.closest("div, p, li") ?? null;
    const last = blocks.at(-1);
    if (last && last.holder === holder) last.text += walker.currentNode.textContent;
    else blocks.push({ holder, text: walker.currentNode.textContent ?? "" });
  }
  return blocks.map((block) => block.text.trim()).filter(Boolean).join("\n") || undefined;
}

function readFirstText(node: Element | null | undefined): string | null {
  return (node && readInlineDisplayRaw(node).trim()) || null;
}

function readDisplayName(article: Element): string | null {
  const userName = article.querySelector('[data-testid="User-Name"]');
  if (!userName) {
    return null;
  }
  const spans = Array.from(userName.querySelectorAll("span"));
  for (const span of spans) {
    const text = readInlineDisplayRaw(span).trim();
    if (text.length > 0 && !text.startsWith("@") && !text.startsWith("·")) {
      return text;
    }
  }
  return null;
}

function readPermalink(article: Element, handle: string | null, tweetId: string | null): string | null {
  if (handle && tweetId) {
    return `https://x.com/${handle}/status/${tweetId}`;
  }
  const link = article.querySelector<HTMLAnchorElement>('a[href*="/status/"]');
  const href = link?.getAttribute("href") ?? null;
  if (href && tweetIdFromHref(href)) {
    return new URL(href, "https://x.com").toString();
  }
  return null;
}
