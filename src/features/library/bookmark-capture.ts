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
/** X lets a Premium account make far fewer folders than this; it only bounds a strange answer. */
const MAX_FOLDERS = 200;
const MAX_FOLDER_NAME = 64;
/** The older web client's folder list and one folder's posts. */
const FOLDER_LIST_OPERATION = "BookmarkFoldersSlice";
const FOLDER_TIMELINE_OPERATION = "BookmarkFolderTimeline";

/** One of the signed-in account's bookmark folders on X. */
export interface CapturedBookmarkFolder {
  id: string;
  name: string;
}

/** X uses several names for the bookmark timeline and folder queries across web releases. */
export function isBookmarkOperation(operationName: string, url = ""): boolean {
  return /bookmark/i.test(operationName) || /bookmark/i.test(url);
}

/**
 * Reads the folder names from the older web client's `BookmarkFoldersSlice` answer, which X sends
 * when the bookmarks page opens for a Premium account. The answer holds a
 * `bookmark_collections_slice` with `items` of `{ id, name, media }`, paged by
 * `slice_info.next_cursor`. That shape comes from twikit (https://github.com/d60/twikit,
 * `get_bookmark_folders` and `BookmarkFolder`). twikit looks for the slice anywhere in the answer
 * rather than at a fixed path, so this does too.
 *
 * The rebuilt client asks for `bookmarkCollectionQuery` instead, with empty variables, and nobody
 * has read its answer yet, so it isn't read here. Its posts still mirror like any other bookmark
 * answer's.
 */
export function parseBookmarkFolders(body: string, operationName: string): CapturedBookmarkFolder[] {
  if (operationName !== FOLDER_LIST_OPERATION || body.length === 0) return [];
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return [];
  }
  const items = asRecord(findObjectByKey(payload, "bookmark_collections_slice"))?.items;
  if (!Array.isArray(items)) return [];
  const folders = new Map<string, string>();
  for (const item of items) {
    if (folders.size >= MAX_FOLDERS) break;
    const folder = asRecord(item);
    const id = cleanFolderId(folder?.id);
    const name = cleanFolderName(folder?.name);
    if (id && name) folders.set(id, name);
  }
  return [...folders].map(([id, name]) => ({ id, name }));
}

/**
 * Which folder a `BookmarkFolderTimeline` answer lists. Its posts are an ordinary bookmark timeline
 * and don't say, but the request's `variables` carry `bookmark_collection_id` (twikit's
 * `bookmark_folder_timeline`).
 */
export function bookmarkFolderIdFromUrl(operationName: string, url: string): string | null {
  if (operationName !== FOLDER_TIMELINE_OPERATION) return null;
  let variables: unknown;
  try {
    const raw = new URL(url, "https://x.com").searchParams.get("variables");
    if (!raw) return null;
    variables = JSON.parse(raw);
  } catch {
    return null;
  }
  return cleanFolderId(asRecord(variables)?.bookmark_collection_id);
}

/** The first object stored under `key`, searched breadth first so the walk stays bounded. */
function findObjectByKey(payload: unknown, key: string): unknown {
  const queue: unknown[] = [payload];
  for (let index = 0; index < queue.length && index < MAX_NODES; index += 1) {
    const value = queue[index];
    if (value === null || typeof value !== "object") continue;
    if (!Array.isArray(value)) {
      const found = (value as Record<string, unknown>)[key];
      if (found !== null && typeof found === "object" && !Array.isArray(found)) return found;
    }
    for (const child of Object.values(value)) {
      if (child !== null && typeof child === "object") queue.push(child);
    }
  }
  return null;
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

/** X's folder ids are numeric strings in twikit's captures; this allows a little more in case that changes. */
function cleanFolderId(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const cleaned = String(value).trim();
  return /^[A-Za-z0-9_-]{1,64}$/.test(cleaned) ? cleaned : null;
}

function cleanFolderName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  // The same bound the library puts on a folder the user types.
  const cleaned = value.trim().slice(0, MAX_FOLDER_NAME).trim();
  return cleaned.length > 0 ? cleaned : null;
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
