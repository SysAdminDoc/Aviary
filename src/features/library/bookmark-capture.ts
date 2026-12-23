import type { CapturedBookmarkInput } from "./bookmarks.ts";
import {
  QUOTED_POST_KEYS,
  asFields as asRecord,
  dateFromPostId,
  hasPostDetails,
  readPostText,
  readPostTextState,
  readRepostedPost
} from "../../platform/post-fields.ts";

const MAX_NODES = 25_000;
const MAX_TEXT = 20_000;

/** X uses several names for the bookmark timeline and folder queries across web releases. */
export function isBookmarkOperation(operationName: string, url = ""): boolean {
  return /bookmark/i.test(operationName) || /bookmark/i.test(url);
}

/**
 * Reads tweet objects from a bookmark GraphQL response. This intentionally accepts only data X
 * sent to the page. It never calls X, follows media URLs, or asks the API for missing fields.
 */
export function parseCapturedBookmarks(
  body: string,
  operationName: string,
  capturedAt: string,
  url = ""
): CapturedBookmarkInput[] {
  if (!isBookmarkOperation(operationName, url) || body.length === 0) return [];
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return [];
  }
  const fallback = validTimestamp(capturedAt) ?? new Date().toISOString();
  const found = new Map<string, CapturedBookmarkInput>();
  const seenObjects = new WeakSet<object>();
  let visited = 0;

  const visit = (value: unknown, inheritedTimestamp: string | null): void => {
    if (visited >= MAX_NODES || value === null || typeof value !== "object") return;
    if (seenObjects.has(value)) return;
    seenObjects.add(value);
    visited += 1;
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry, inheritedTimestamp);
      return;
    }
    const record = value as Record<string, unknown>;
    const timestamp =
      findBookmarkTimestamp(record) ??
      findBookmarkTimestamp(asRecord(record.legacy)) ??
      readEntryTime(record, fallback) ??
      inheritedTimestamp;
    const retweeted = readRepostedPost(record);
    if (retweeted) {
      visit(retweeted, timestamp);
      return;
    }
    const candidate = readTweet(record, timestamp, fallback, operationName);
    if (candidate) {
      const previous = found.get(candidate.tweetId);
      // One with no date of its own carries the time of this answer, which says nothing.
      const surer = Number(candidate.dated === true) - Number(previous?.dated === true);
      if (
        !previous ||
        surer > 0 ||
        (surer === 0 &&
          (previous.capturedAt < candidate.capturedAt ||
            (previous.capturedAt === candidate.capturedAt && !previous.handle && Boolean(candidate.handle)) ||
            (previous.capturedAt === candidate.capturedAt &&
              (candidate.text ?? "").length > (previous.text ?? "").length)))
      ) {
        found.set(candidate.tweetId, candidate);
      }
    }
    for (const [key, child] of Object.entries(record)) {
      // Someone else's post inside this one was never bookmarked. The older response could also
      // wrap a real timeline item in `quoted_status_result`, which a `tweet_results` key gives away.
      if (QUOTED_POST_KEYS.has(key) && !(key === "quoted_status_result" && "tweet_results" in (asRecord(child) ?? {}))) {
        continue;
      }
      // Tweet text can contain large entity objects. Traversing the object is bounded above, and
      // ignoring primitive values keeps the parser focused on the response tree itself.
      if (child !== null && typeof child === "object") {
        visit(child, timestamp);
      }
    }
  };

  visit(payload, null);
  // Without a date there's still X's order, newest first.
  let undated = 0;
  for (const entry of found.values()) {
    if (entry.dated) continue;
    entry.capturedAt = new Date(Date.parse(fallback) - undated).toISOString();
    undated += 1;
  }
  return [...found.values()].sort((left, right) => left.capturedAt.localeCompare(right.capturedAt));
}

function readTweet(
  value: Record<string, unknown>,
  timestamp: string | null,
  fallback: string,
  operationName: string
): CapturedBookmarkInput | null {
  const legacy = asRecord(value.legacy);
  const tweetId = cleanId(value.rest_id) ?? cleanId(legacy?.id_str) ?? cleanId(value.id_str);
  const text = cleanText(readPostText(value)) ?? "";
  if (!tweetId) return null;
  // User objects also have id_str. A tweet-like object has the legacy text field, or the
  // GraphQL core/tweet result shape that carries a tweet's user relationship.
  // A user result has `core` and `rest_id` but, since X dropped the user legacy object in July
  // 2026, no legacy either; without this it would become a bookmark under the user's id.
  if (value.__typename === "User") return null;
  if (
    !legacy &&
    !hasPostDetails(value) &&
    !asRecord(value.core)?.user_results &&
    !value.tweet_results &&
    !value.conversation_id_str
  ) {
    return null;
  }
  const user = findUser(value, legacy);
  const handle = cleanHandle(user?.screen_name ?? user?.screenName);
  const bookmarkedAt = findBookmarkTimestamp(value) ?? findBookmarkTimestamp(legacy) ?? timestamp;
  return {
    tweetId,
    handle,
    text,
    ...(readPostTextState(value) === "shortened" ? { shortened: true } : {}),
    url: `https://x.com/${handle ?? "i"}/status/${tweetId}`,
    capturedAt: bookmarkedAt ?? fallback,
    dated: bookmarkedAt !== null,
    sourceOperation: operationName
  };
}

function findUser(value: Record<string, unknown>, legacy: Record<string, unknown> | null): Record<string, unknown> | null {
  const core = asRecord(value.core);
  const userResults = asRecord(core?.user_results);
  const result = asRecord(userResults?.result);
  // X moved the handle into the user's `core` in July 2026; earlier captures keep it in legacy.
  const resultCore = asRecord(result?.core);
  if (typeof resultCore?.screen_name === "string") return resultCore;
  const coreLegacy = asRecord(result?.legacy);
  return coreLegacy ?? asRecord(legacy?.user) ?? asRecord(value.user) ?? result;
}

function findBookmarkTimestamp(value: Record<string, unknown> | null): string | null {
  if (!value) return null;
  const keys = [
    "bookmark_created_at",
    "bookmarked_at",
    "saved_at",
    "bookmarkAt",
    "savedAt"
  ];
  for (const key of keys) {
    const candidate = timestampValue(value[key]);
    if (candidate) return candidate;
  }
  return null;
}

/**
 * When a post was bookmarked, from the number X sorts the list by: milliseconds, shifted left by 20
 * bits. No other field says it. gallery-dl reads it the same way (mikf/gallery-dl). Anything that
 * can't be that date is left alone, because X sorts other lists by post ID.
 */
function readEntryTime(entry: Record<string, unknown>, capturedAt: string): string | null {
  const order = entry.sortIndex ?? entry.sort_index;
  const name = entry.entryId ?? entry.entry_id;
  if (typeof order !== "string" || !/^[0-9]{15,20}$/.test(order) || typeof name !== "string") return null;
  const postId = /[0-9]+$/.exec(name)?.[0];
  const time = Number(BigInt(order) >> 20n);
  const posted = Date.parse(dateFromPostId(postId) ?? "");
  if (order === postId || time < posted || time > Date.parse(capturedAt) + 86_400_000) return null;
  return validTimestamp(new Date(time).toISOString());
}

function timestampValue(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    const milliseconds = value > 10_000_000_000 ? value : value * 1000;
    const date = new Date(milliseconds);
    return Number.isFinite(date.getTime()) ? validTimestamp(date.toISOString()) : null;
  }
  return typeof value === "string" ? validTimestamp(value) : null;
}

function validTimestamp(value: string): string | null {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

function cleanId(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const cleaned = String(value).trim();
  return /^[0-9]{1,64}$/.test(cleaned) ? cleaned : null;
}

function cleanHandle(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/^@/, "").trim().toLowerCase();
  return /^[a-z0-9_]{1,15}$/.test(cleaned) ? cleaned : null;
}

function cleanText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.trim().slice(0, MAX_TEXT);
  return cleaned.length > 0 ? cleaned : null;
}
