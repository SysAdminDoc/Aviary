import { readStored, type StorageGateway } from "../../platform/storage.ts";
import { normalizeHandle } from "../../platform/handles.ts";
import { mutateStored, replaceStored } from "../../platform/storage-lock.ts";
import { csvCell, escapeXmlText, safeExternalHref } from "../export/text-safety.ts";

export const BOOKMARKS_KEY = "aviary.library.bookmarks.v1";
export const BOOKMARKS_LIMIT = 5000;
/** Date X changed its bookmark GraphQL user shape, causing mirrored rows to lack a handle. */
export const HANDLELESS_MIRROR_CUTOFF_ISO = "2026-07-28T00:00:00.000Z";
const HANDLELESS_MIRROR_CUTOFF_MS = Date.parse(HANDLELESS_MIRROR_CUTOFF_ISO);

/**
 * Mirrored bookmarks captured on or after 2026-07-28 with no handle could be either phantom rows
 * parsed from an account object or legitimate media-only posts, so they are surfaced for review
 * rather than removed automatically.
 */
export function isHandlelessMirroredBookmark(entry: BookmarkRecord): boolean {
  if (entry.source !== "captured" || entry.handle !== null) return false;
  const capturedMs = Date.parse(entry.capturedAt);
  return Number.isFinite(capturedMs) && capturedMs >= HANDLELESS_MIRROR_CUTOFF_MS;
}

export function isUnavailableBookmark(entry: BookmarkRecord): boolean {
  return typeof entry.lastSeenUnavailableAt === "string" && entry.lastSeenUnavailableAt.length > 0;
}

export type BookmarkSource = "manual" | "captured";

/** Marks the copy Delete X activity keeps of a post it is about to delete. */
export const CLEANUP_COPY_TAG = "deleted-by-cleanup";

/** `full` means saving the copy would have pushed another saved post out of the library. */
export type CleanupCopyResult = "saved" | "full" | "failed";

export interface BookmarkRecord {
  id: string;
  tweetId: string | null;
  handle: string | null;
  text: string;
  /** Present when only the opening was saved, because the page still had a "Show more". */
  shortened?: true;
  url: string | null;
  tags: string[];
  folder: string | null;
  remindAt: string | null;
  notes: string;
  capturedAt: string;
  updatedAt: string;
  source: BookmarkSource;
  sourceOperation: string | null;
  /** ISO timestamp when this post was passively observed as unavailable/deleted on X. */
  lastSeenUnavailableAt?: string | null;
}

/** How many saved posts the limit has pushed out so far, and when it last did. */
export interface TrimmedBookmarks {
  count: number;
  at: string;
}

interface BookmarksState {
  entries: BookmarkRecord[];
  trimmed?: TrimmedBookmarks;
}

/** A fresh object per call -- one shared constant would hand every store the same array. */
function emptyState(): BookmarksState {
  return { entries: [] };
}

export interface BookmarkInput {
  tweetId?: string | null;
  handle?: string | null;
  text?: string;
  /** Whether `text` is only the opening. Read together with `text`, so leaving it out means whole. */
  shortened?: boolean;
  url?: string | null;
  tags?: string[];
  folder?: string | null;
  remindAt?: string | null;
  notes?: string;
}

export interface CapturedBookmarkInput {
  tweetId: string;
  handle?: string | null;
  text?: string;
  shortened?: boolean;
  url?: string | null;
  capturedAt: string;
  /** Whether X said when it was bookmarked. False means `capturedAt` is only when it was seen. */
  dated?: boolean;
  sourceOperation?: string | null;
}

export interface BookmarkExportArtifact {
  filename: string;
  contentType: string;
  data: Uint8Array;
}

export class BookmarkStore {
  readonly #storage: StorageGateway;
  readonly #limit: number;
  #state: BookmarksState = emptyState();
  #loaded = false;
  /**
   * Monotonic within the session. The id used to end in `entries.length`, which is pinned to the
   * limit once the store is trimming -- so two bookmarks saved in the same millisecond got the
   * same id, and `remove()` filters by id, which would have deleted both.
   */
  #sequence = 0;

  constructor(storage: StorageGateway, limit = BOOKMARKS_LIMIT) {
    this.#storage = storage;
    this.#limit = Math.max(64, limit);
  }

  async load(): Promise<void> {
    if (this.#loaded) return;
    const stored = await readStored<BookmarksState>(this.#storage, BOOKMARKS_KEY, emptyState());
    this.#state = readState(stored);
    this.#loaded = true;
  }

  /** Rejects when the post didn't reach storage, and then nothing here says it was saved. */
  async upsert(input: BookmarkInput): Promise<BookmarkRecord> {
    await this.load();
    const now = new Date().toISOString();
    const tweetId = normalizeId(input.tweetId);
    let saved: BookmarkRecord | undefined;
    // Looked up in what is stored, under the lock, so a double press or a second tab can't save the
    // same post twice.
    await this.#mutate((entries) => {
      const existing = tweetId ? entries.find((entry) => entry.tweetId === tweetId) : undefined;
      if (existing) {
        applyInput(existing, input);
        existing.updatedAt = now;
        saved = existing;
        return entries;
      }
      saved = this.#newManualEntry(input, now);
      entries.push(saved);
      return entries;
    }, () => new Set([saved!.id]));
    return cloneBookmark(saved!);
  }

  /**
   * Keeps the copy of a post that is about to be deleted, and says whether it really landed.
   *
   * A failure is a result here rather than an exception, because the caller has to decide whether
   * the original may go. It also never makes room by dropping something else the user saved.
   */
  async saveCleanupCopy(input: BookmarkInput): Promise<CleanupCopyResult> {
    await this.load();
    const tweetId = normalizeId(input.tweetId);
    if (!tweetId) return "failed";
    const now = new Date().toISOString();
    let full = false;
    try {
      const merged = await mutateStored<BookmarksState>(
        this.#storage,
        BOOKMARKS_KEY,
        { entries: [] },
        (stored) => {
          const state = readState(stored);
          const existing = state.entries.find((entry) => entry.tweetId === tweetId);
          if (existing) {
            applyInput(existing, input);
            existing.updatedAt = now;
            return state;
          }
          full = state.entries.length >= this.#limit;
          if (full) return state;
          state.entries.push(this.#newManualEntry(input, now));
          return state;
        },
        // The post on X goes as soon as this resolves.
        { strict: true }
      );
      this.#state = readState(merged);
    } catch {
      return "failed";
    }
    if (full) return "full";
    return this.#state.entries.some((entry) => entry.tweetId === tweetId) ? "saved" : "failed";
  }

  async update(id: string, input: BookmarkInput): Promise<BookmarkRecord | null> {
    await this.load();
    const held = this.#state.entries.find((candidate) => candidate.id === id);
    if (!held) {
      return null;
    }
    const entry = cloneBookmark(held);
    applyInput(entry, input);
    entry.updatedAt = new Date().toISOString();
    await this.#persist({ added: [entry], removed: [] });
    return cloneBookmark(entry);
  }

  /**
   * Mirrors bookmark timeline records in one locked write. User-authored metadata stays attached
   * to the tweet when a later GraphQL response refreshes its text or capture timestamp.
   *
   * Returns how many of these posts are in the library afterwards.
   */
  async mirror(inputs: readonly CapturedBookmarkInput[]): Promise<number> {
    await this.load();
    // Newest first, so those are the ones that take what room is left. One with no date could be
    // any age, so it comes after them.
    const normalized = dedupeCaptured(inputs).sort(
      (left, right) =>
        Number(left.dated === false) - Number(right.dated === false) || right.capturedAt.localeCompare(left.capturedAt)
    );
    if (normalized.length === 0) return 0;
    const now = new Date().toISOString();
    await this.#mutate((entries) => {
      const byTweetId = new Map<string, BookmarkRecord>();
      for (const entry of entries) {
        if (entry.tweetId) byTweetId.set(entry.tweetId, entry);
      }
      for (const input of normalized) {
        const existing = byTweetId.get(input.tweetId);
        if (existing) {
          // A delayed response must not move a record backwards in time, unless it brings the real
          // date. Keep the user's tags, folder, reminder, and notes exactly as they were.
          if (
            input.dated === undefined &&
            existing.source === "captured" &&
            Date.parse(existing.capturedAt) > Date.parse(input.capturedAt)
          ) {
            continue;
          }
          const handle = normalizeHandle(input.handle);
          const text = normalizeText(input.text);
          const url = normalizeUrl(input.url);
          if (handle) existing.handle = handle;
          if (text && !(input.shortened && existing.text && !existing.shortened)) {
            setText(existing, text, input.shortened === true);
          }
          if (url) existing.url = url;
          if (input.dated !== false) existing.capturedAt = input.capturedAt;
          existing.updatedAt = now;
          existing.source = "captured";
          existing.sourceOperation = normalizeOperation(input.sourceOperation);
          existing.lastSeenUnavailableAt = null;
          continue;
        }
        // It could be older than anything here, so it doesn't get to push a saved post out.
        if (input.dated === false && entries.length >= this.#limit) continue;
        const entry: BookmarkRecord = {
          id: newBookmarkId(this.#sequence += 1),
          tweetId: input.tweetId,
          handle: normalizeHandle(input.handle),
          text: normalizeText(input.text),
          ...(input.shortened ? { shortened: true as const } : {}),
          url: normalizeUrl(input.url),
          tags: [],
          folder: null,
          remindAt: null,
          notes: "",
          capturedAt: input.capturedAt,
          updatedAt: now,
          source: "captured",
          sourceOperation: normalizeOperation(input.sourceOperation),
          lastSeenUnavailableAt: null
        };
        entries.push(entry);
        byTweetId.set(entry.tweetId!, entry);
      }
      entries.sort((left, right) => left.capturedAt.localeCompare(right.capturedAt));
      return entries;
    });
    const held = new Set(this.#state.entries.map((entry) => entry.tweetId));
    return normalized.filter((input) => held.has(input.tweetId)).length;
  }

  /**
   * Fills in saves that hold only the opening, from full texts seen since. A save that's already
   * whole is left alone. Returns how many were completed.
   */
  async completeText(posts: ReadonlyArray<{ tweetId: string | null; text: string }>): Promise<number> {
    await this.load();
    const waiting = new Set(this.#state.entries.filter((entry) => entry.shortened).map((entry) => entry.tweetId));
    const full = new Map<string, string>();
    for (const post of posts) {
      const text = normalizeText(post.text);
      if (post.tweetId && text && waiting.has(post.tweetId)) full.set(post.tweetId, text);
    }
    if (full.size === 0) return 0;
    const now = new Date().toISOString();
    let completed = 0;
    await this.#mutate((entries) => {
      completed = 0;
      for (const entry of entries) {
        const text = entry.shortened && entry.tweetId ? full.get(entry.tweetId) : undefined;
        if (text === undefined) continue;
        setText(entry, text, false);
        entry.updatedAt = now;
        completed += 1;
      }
      return entries;
    });
    return completed;
  }

  async markUnavailable(tweetId: string, observedAt = new Date().toISOString()): Promise<boolean> {
    await this.load();
    const id = normalizeId(tweetId);
    const ts = normalizeTimestamp(observedAt);
    if (!id || !ts) return false;
    const nextMs = Date.parse(ts);
    let updated = false;
    try {
      const merged = await mutateStored<BookmarksState>(
        this.#storage,
        BOOKMARKS_KEY,
        { entries: [] },
        (stored) => {
          const state = readState(stored);
          for (const entry of state.entries) {
            if (entry.tweetId !== id) continue;
            if (entry.lastSeenUnavailableAt) {
              const prevMs = Date.parse(entry.lastSeenUnavailableAt);
              if (Number.isFinite(prevMs) && nextMs - prevMs < 60_000) continue;
            }
            entry.lastSeenUnavailableAt = ts;
            updated = true;
          }
          return state;
        }
      );
      this.#state = readState(merged);
    } catch {
      return false;
    }
    return updated;
  }

  async clearUnavailable(tweetId: string): Promise<boolean> {
    await this.load();
    const id = normalizeId(tweetId);
    if (!id) return false;
    let cleared = false;
    try {
      const merged = await mutateStored<BookmarksState>(
        this.#storage,
        BOOKMARKS_KEY,
        { entries: [] },
        (stored) => {
          const state = readState(stored);
          for (const entry of state.entries) {
            if (entry.tweetId !== id || !entry.lastSeenUnavailableAt) continue;
            entry.lastSeenUnavailableAt = null;
            cleared = true;
          }
          return state;
        }
      );
      this.#state = readState(merged);
    } catch {
      return false;
    }
    return cleared;
  }

  /** Updates in-memory cache when the core vanished-post observer patches storage directly. */
  syncUnavailable(tweetId: string, observedAt: string | null): void {
    const id = normalizeId(tweetId);
    if (!id) return;
    const ts = observedAt === null ? null : normalizeTimestamp(observedAt);
    for (const entry of this.#state.entries) {
      if (entry.tweetId === id) {
        entry.lastSeenUnavailableAt = ts;
      }
    }
  }

  async remove(id: string): Promise<void> {
    await this.load();
    // Named explicitly, or the merge would find it still present in another tab's copy and put
    // the bookmark the user just deleted straight back.
    await this.#persist({ added: [], removed: [id] });
  }

  async removeMany(ids: readonly string[]): Promise<number> {
    await this.load();
    const targets = new Set(ids.filter((id) => typeof id === "string" && id.length > 0));
    if (targets.size === 0) return 0;
    const removed = this.#state.entries.filter((entry) => targets.has(entry.id)).map((entry) => entry.id);
    if (removed.length === 0) return 0;
    await this.#persist({ added: [], removed });
    return removed.length;
  }

  handlelessMirrored(): BookmarkRecord[] {
    return this.#state.entries.filter(isHandlelessMirroredBookmark).map(cloneBookmark);
  }

  list(filter?: { tag?: string; folder?: string }): BookmarkRecord[] {
    return this.#state.entries.filter((entry) => {
      if (filter?.tag && !entry.tags.includes(filter.tag.toLowerCase())) return false;
      if (filter?.folder !== undefined && entry.folder !== filter.folder) return false;
      return true;
    }).map(cloneBookmark);
  }

  get(id: string): BookmarkRecord | null {
    const entry = this.#state.entries.find((candidate) => candidate.id === id);
    return entry ? cloneBookmark(entry) : null;
  }

  findByTweetId(tweetId: string): BookmarkRecord | null {
    const entry = this.#state.entries.find((candidate) => candidate.tweetId === tweetId);
    return entry ? cloneBookmark(entry) : null;
  }

  size(): number {
    return this.#state.entries.length;
  }

  /** How many saved posts the library holds before it starts removing old ones. */
  limit(): number {
    return this.#limit;
  }

  /** What the limit has pushed out, or null when it never has. */
  trimmed(): TrimmedBookmarks | null {
    return this.#state.trimmed ? { ...this.#state.trimmed } : null;
  }

  tags(): string[] {
    const set = new Set<string>();
    for (const entry of this.#state.entries) {
      for (const tag of entry.tags) set.add(tag);
    }
    return [...set].sort();
  }

  folders(): string[] {
    const set = new Set<string>();
    for (const entry of this.#state.entries) {
      if (entry.folder) set.add(entry.folder);
    }
    return [...set].sort();
  }

  dueReminders(at: Date = new Date()): BookmarkRecord[] {
    return this.#state.entries.filter((entry) => {
      if (!entry.remindAt) return false;
      return Date.parse(entry.remindAt) <= at.getTime();
    }).map(cloneBookmark);
  }

  async clear(): Promise<void> {
    // A replace: emptying the library means emptying it, not re-merging another tab's copy.
    await replaceStored(this.#storage, BOOKMARKS_KEY, emptyState());
    this.#state = emptyState();
    this.#loaded = true;
  }

  #newManualEntry(input: BookmarkInput, now: string): BookmarkRecord {
    return {
      id: newBookmarkId(this.#sequence += 1),
      tweetId: normalizeId(input.tweetId),
      handle: normalizeHandle(input.handle),
      text: normalizeText(input.text),
      ...(input.shortened ? { shortened: true as const } : {}),
      url: normalizeUrl(input.url),
      tags: dedupeTags(input.tags ?? []),
      folder: normalizeFolder(input.folder),
      remindAt: normalizeReminder(input.remindAt),
      notes: normalizeNotes(input.notes),
      capturedAt: now,
      updatedAt: now,
      source: "manual",
      sourceOperation: null,
      lastSeenUnavailableAt: null
    };
  }

  /**
   * Folds this tab's library into what is stored, under a cross-tab lock.
   *
   * Bookmarks are the most expensive thing here to lose: saving a post in one tab and a post in
   * another used to keep only whichever wrote second. `delta` is what this call changed -- never
   * the whole in-memory list, which would put back a bookmark another tab deleted while this one
   * still held its stale copy.
   */
  async #persist(delta: { added: BookmarkRecord[]; removed: string[] }): Promise<void> {
    await this.#mutate((entries) => {
      const byId = new Map(entries.map((entry) => [entry.id, entry] as [string, BookmarkRecord]));
      // Only what *this call* changed. Folding the whole local list in would resurrect a
      // bookmark another tab deleted while this one still held it in memory.
      for (const entry of delta.added) {
        const existing = byId.get(entry.id);
        if (!existing || existing.updatedAt <= entry.updatedAt) {
          byId.set(entry.id, entry);
        }
      }
      for (const id of delta.removed) {
        byId.delete(id);
      }
      return [...byId.values()].sort((left, right) =>
        left.capturedAt < right.capturedAt ? -1 : left.capturedAt > right.capturedAt ? 1 : 0
      );
    }, () => new Set(delta.added.map((entry) => entry.id)));
  }

  /**
   * Changes what is stored under the lock, then brings it back within the limit and counts what
   * that cost. Memory follows only once the write has landed. A post that never got in isn't a cost:
   * X lists the same old bookmarks on every visit, and each visit would count them again.
   *
   * `justAdded` is read after `change` has run, so it can name an entry that call created.
   */
  async #mutate(
    change: (entries: BookmarkRecord[]) => BookmarkRecord[],
    justAdded: () => ReadonlySet<string> = () => new Set()
  ): Promise<void> {
    const merged = await mutateStored<BookmarksState>(
      this.#storage,
      BOOKMARKS_KEY,
      emptyState(),
      (stored) => {
        const before = readState(stored);
        const held = new Set(before.entries.map((entry) => entry.id));
        const changed = change(before.entries);
        const entries = trimToLimit(changed, this.#limit, justAdded());
        const kept = new Set(entries.map((entry) => entry.id));
        const dropped = changed.filter((entry) => held.has(entry.id) && !kept.has(entry.id)).length;
        if (dropped === 0) return { ...before, entries };
        return {
          entries,
          trimmed: { count: (before.trimmed?.count ?? 0) + dropped, at: new Date().toISOString() }
        };
      }
    );
    this.#state = readState(merged);
  }
}

/**
 * Whether the user put something of their own on this post. The limit never removes one of these: a
 * post can be captured again, but the note, tag, folder or reminder on it exists nowhere else. That
 * covers the copies Delete X activity keeps too, which carry `CLEANUP_COPY_TAG`.
 */
function isAnnotated(entry: BookmarkRecord): boolean {
  return entry.notes.length > 0 || entry.tags.length > 0 || entry.folder !== null || entry.remindAt !== null;
}

/**
 * Drops the oldest entries past the limit: posts mirrored from X first, then plain saves, then what
 * this call just added. When everything left is annotated the library is allowed past the limit.
 */
function trimToLimit(
  entries: BookmarkRecord[],
  limit: number,
  justAdded: ReadonlySet<string> = new Set()
): BookmarkRecord[] {
  let excess = entries.length - limit;
  if (excess <= 0) return entries;
  const dropped = new Set<string>();
  const drop = (eligible: (entry: BookmarkRecord) => boolean): void => {
    for (const entry of entries) {
      if (excess <= 0) return;
      if (dropped.has(entry.id) || isAnnotated(entry) || !eligible(entry)) continue;
      dropped.add(entry.id);
      excess -= 1;
    }
  };
  drop((entry) => !justAdded.has(entry.id) && entry.source === "captured");
  drop((entry) => !justAdded.has(entry.id));
  return entries.filter((entry) => !dropped.has(entry.id));
}

function dedupeTags(input: readonly string[]): string[] {
  const set = new Set<string>();
  for (const tag of input) {
    if (typeof tag !== "string") continue;
    const cleaned = tag.replace(/^#/, "").trim().toLowerCase().slice(0, 32);
    if (/^[a-z0-9_-]{1,32}$/.test(cleaned)) {
      set.add(cleaned);
    }
  }
  return [...set].sort();
}

function isBookmark(value: unknown): value is BookmarkRecord {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<BookmarkRecord>;
  return (
    typeof candidate.id === "string" &&
    candidate.id.trim().length > 0 &&
    typeof candidate.capturedAt === "string" &&
    Number.isFinite(Date.parse(candidate.capturedAt))
  );
}

function normalizeBookmark(entry: BookmarkRecord): BookmarkRecord {
  const capturedAt = normalizeTimestamp(entry.capturedAt)!;
  return {
    id: entry.id.trim().slice(0, 96),
    tweetId: normalizeId(entry.tweetId),
    handle: normalizeHandle(entry.handle),
    text: normalizeText(entry.text),
    ...(entry.shortened === true ? { shortened: true as const } : {}),
    url: normalizeUrl(entry.url),
    tags: dedupeTags(Array.isArray(entry.tags) ? entry.tags : []),
    folder: normalizeFolder(entry.folder),
    remindAt: normalizeReminder(entry.remindAt),
    notes: normalizeNotes(entry.notes),
    capturedAt,
    // Older or partially written records may not have updatedAt. Sorting/search must remain safe
    // and the capture timestamp is the least surprising repair value.
    updatedAt: normalizeTimestamp(entry.updatedAt) ?? capturedAt,
    source: entry.source === "captured" ? "captured" : "manual",
    sourceOperation: normalizeOperation(entry.sourceOperation),
    lastSeenUnavailableAt: normalizeTimestamp(entry.lastSeenUnavailableAt)
  };
}

function applyInput(entry: BookmarkRecord, input: BookmarkInput): void {
  if ("tweetId" in input) entry.tweetId = normalizeId(input.tweetId);
  if ("handle" in input) entry.handle = normalizeHandle(input.handle);
  if ("text" in input) setText(entry, normalizeText(input.text), input.shortened === true);
  if ("url" in input) entry.url = normalizeUrl(input.url);
  if ("tags" in input) entry.tags = dedupeTags(input.tags ?? []);
  if ("folder" in input) entry.folder = normalizeFolder(input.folder);
  if ("remindAt" in input) entry.remindAt = normalizeReminder(input.remindAt);
  if ("notes" in input) entry.notes = normalizeNotes(input.notes);
}

function setText(entry: BookmarkRecord, text: string, shortened: boolean): void {
  entry.text = text;
  if (shortened) entry.shortened = true;
  else delete entry.shortened;
}

function normalizeOperation(value: string | null | undefined): string | null {
  if (typeof value !== "string" || value.trim().length === 0) return null;
  return value.trim().slice(0, 120);
}

function dedupeCaptured(inputs: readonly CapturedBookmarkInput[]): CapturedBookmarkInput[] {
  const byTweetId = new Map<string, CapturedBookmarkInput>();
  for (const input of inputs) {
    const tweetId = normalizeId(input.tweetId);
    const capturedAt = normalizeTimestamp(input.capturedAt);
    if (!tweetId || !capturedAt) continue;
    const candidate: CapturedBookmarkInput = {
      tweetId,
      handle: input.handle ?? null,
      text: input.text ?? "",
      ...(input.shortened ? { shortened: true } : {}),
      url: input.url ?? null,
      capturedAt,
      ...(input.dated === undefined ? {} : { dated: input.dated }),
      sourceOperation: input.sourceOperation ?? null
    };
    const previous = byTweetId.get(tweetId);
    const surer = Number(candidate.dated === true) - Number(previous?.dated === true);
    if (!previous || surer > 0 || (surer === 0 && previous.capturedAt <= candidate.capturedAt)) {
      byTweetId.set(tweetId, candidate);
    }
  }
  return [...byTweetId.values()];
}

function normalizeId(value: string | null | undefined): string | null {
  const cleaned = typeof value === "string" ? value.trim() : "";
  return cleaned.length > 0 ? cleaned.slice(0, 64) : null;
}

function normalizeText(value: string | undefined): string {
  return typeof value === "string" ? value.trim().slice(0, 20_000) : "";
}

function normalizeUrl(value: string | null | undefined): string | null {
  if (typeof value !== "string" || value.trim().length === 0) return null;
  try {
    const url = new URL(value, "https://x.com");
    return /^https?:$/i.test(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function normalizeFolder(value: string | null | undefined): string | null {
  const cleaned = typeof value === "string" ? value.trim().slice(0, 64) : "";
  return cleaned.length > 0 ? cleaned : null;
}

function normalizeReminder(value: string | null | undefined): string | null {
  if (typeof value !== "string" || value.trim().length === 0) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

function normalizeTimestamp(value: string | null | undefined): string | null {
  if (typeof value !== "string" || value.trim().length === 0) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

function normalizeNotes(value: string | undefined): string {
  return typeof value === "string" ? value.trim().slice(0, 1000) : "";
}

function cloneBookmark(entry: BookmarkRecord): BookmarkRecord {
  return { ...entry, tags: [...entry.tags] };
}

export function buildBookmarkExportArtifacts(entries: readonly BookmarkRecord[]): BookmarkExportArtifact[] {
  const exportedAt = new Date().toISOString();
  const json = JSON.stringify(
    {
      generator: "Aviary",
      schemaVersion: 1,
      exportedAt,
      count: entries.length,
      limitation: "Contains only local bookmarks, including captured posts X sent while they were scrolled past.",
      bookmarks: entries
    },
    null,
    2
  );
  const headers = [
    "id",
    "tweetId",
    "handle",
    "text",
    "url",
    "capturedAt",
    "updatedAt",
    "source",
    "sourceOperation",
    "tags",
    "folder",
    "remindAt",
    "notes",
    "lastSeenUnavailableAt",
    "shortened"
  ];
  const lines = [headers.join(",")];
  for (const entry of entries) {
    lines.push([
      entry.id,
      entry.tweetId ?? "",
      entry.handle ?? "",
      entry.text,
      entry.url ?? "",
      entry.capturedAt,
      entry.updatedAt,
      entry.source,
      entry.sourceOperation ?? "",
      entry.tags.join(" "),
      entry.folder ?? "",
      entry.remindAt ?? "",
      entry.notes,
      entry.lastSeenUnavailableAt ?? "",
      entry.shortened ? "true" : ""
    ].map(csvCell).join(","));
  }
  const encoder = new TextEncoder();
  return [
    {
      filename: `aviary-bookmarks-${fileStamp(exportedAt)}.json`,
      contentType: "application/json",
      data: encoder.encode(json)
    },
    {
      filename: `aviary-bookmarks-${fileStamp(exportedAt)}.csv`,
      contentType: "text/csv;charset=utf-8",
      data: encoder.encode(`${lines.join("\n")}\n`)
    }
  ];
}

/**
 * The two formats other bookmark tools actually import: a Netscape bookmark file (browsers,
 * Karakeep, Linkwarden, linkding, Shaarli) and the CSV Raindrop.io documents as
 * `url,folder,title,note,tags,created`. None of those tools reads an X export directly, so leaving
 * X for one of them used to need a conversion script.
 */
export function buildBookmarkManagerArtifacts(
  entries: readonly BookmarkRecord[],
  exportedAt = new Date().toISOString()
): BookmarkExportArtifact[] {
  const usable = entries
    .map((entry) => ({ entry, href: bookmarkHref(entry) }))
    .filter((item) => item.href.length > 0);
  const html = [
    "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
    "<!-- Exported by Aviary: the bookmarks stored locally in this browser profile. -->",
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    "<TITLE>Bookmarks</TITLE>",
    "<H1>Bookmarks</H1>",
    "<DL><p>"
  ];
  const folders = new Map<string, typeof usable>();
  for (const item of usable) {
    const folder = item.entry.folder ?? "";
    let bucket = folders.get(folder);
    if (!bucket) {
      bucket = [];
      folders.set(folder, bucket);
    }
    bucket.push(item);
  }
  for (const [folder, items] of [...folders].sort(([left], [right]) => left.localeCompare(right))) {
    const indent = folder ? "        " : "    ";
    if (folder) html.push(`    <DT><H3>${escapeXmlText(folder)}</H3>`, "    <DL><p>");
    for (const { entry, href } of items) {
      const added = Math.floor((Date.parse(entry.capturedAt) || Date.parse(entry.updatedAt) || 0) / 1_000);
      const tags = entry.tags.map((tag) => tag.replaceAll(",", " ").trim()).filter(Boolean);
      html.push(
        `${indent}<DT><A HREF="${escapeXmlText(href)}" ADD_DATE="${added}"` +
          `${tags.length > 0 ? ` TAGS="${escapeXmlText(tags.join(","))}"` : ""}>${escapeXmlText(bookmarkTitle(entry))}</A>`
      );
      if (entry.notes.trim()) html.push(`${indent}<DD>${escapeXmlText(entry.notes.trim())}`);
    }
    if (folder) html.push("    </DL><p>");
  }
  html.push("</DL><p>");

  const raindrop = ["url,folder,title,note,tags,created"];
  for (const { entry, href } of usable) {
    raindrop.push([
      href,
      entry.folder ?? "",
      bookmarkTitle(entry),
      entry.notes,
      entry.tags.join(","),
      new Date(Date.parse(entry.capturedAt) || Date.parse(entry.updatedAt) || 0).toISOString()
    ].map(csvCell).join(","));
  }

  const encoder = new TextEncoder();
  return [
    {
      filename: `aviary-bookmarks-${fileStamp(exportedAt)}.html`,
      contentType: "text/html;charset=utf-8",
      data: encoder.encode(`${html.join("\n")}\n`)
    },
    {
      filename: `aviary-bookmarks-${fileStamp(exportedAt)}-raindrop.csv`,
      contentType: "text/csv;charset=utf-8",
      data: encoder.encode(`${raindrop.join("\n")}\n`)
    }
  ];
}

/** The stored URL, else the post's permalink; never a scheme a browser would run. */
function bookmarkHref(entry: BookmarkRecord): string {
  const permalink = entry.tweetId ? `https://x.com/${entry.handle ?? "i"}/status/${entry.tweetId}` : "";
  return safeExternalHref(entry.url ?? permalink) || safeExternalHref(permalink);
}

function bookmarkTitle(entry: BookmarkRecord): string {
  const text = entry.text.replace(/\s+/g, " ").trim();
  if (text) return text.length > 200 ? `${text.slice(0, 199)}…` : text;
  return entry.handle ? `@${entry.handle} on X` : "Post on X";
}

function fileStamp(value: string): string {
  return value.replace(/[^0-9A-Za-z]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || "export";
}

/** The stored shape is user-writable through a backup import, so every read validates it. */
function readState(stored: BookmarksState | undefined): BookmarksState {
  const entries = readBookmarks(stored);
  const count = stored?.trimmed?.count;
  const at = normalizeTimestamp(stored?.trimmed?.at);
  return typeof count === "number" && Number.isSafeInteger(count) && count > 0 && at
    ? { entries, trimmed: { count, at } }
    : { entries };
}

function readBookmarks(stored: BookmarksState | undefined): BookmarkRecord[] {
  const entries = Array.isArray(stored?.entries) ? stored.entries : [];
  return entries.filter(isBookmark).map(normalizeBookmark);
}

/**
 * A bookmark id that is unique across tabs, not just within one.
 *
 * It used to be `Date.now()` plus a counter that starts at zero in every instance, so two tabs
 * saving in the same millisecond produced the same id -- and the cross-tab merge, which keys on
 * id, then kept one of the two bookmarks. The random suffix is for uniqueness only; nothing here
 * depends on it being unpredictable.
 */
function newBookmarkId(sequence: number): string {
  const random = Math.floor(Math.random() * 0xffffff).toString(36);
  return `bm-${Date.now()}-${sequence}-${random}`;
}

/** When a bookmark first came in. Its `capturedAt` moves each time X's own list is read again. */
export function bookmarkSavedAt(id: unknown): number {
  return Number(typeof id === "string" ? /^bm-(\d+)-/.exec(id)?.[1] : NaN);
}
