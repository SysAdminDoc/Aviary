/**
 * How complete the latest captured posts are.
 *
 * X changed where it keeps a post's text and Aviary went on storing blank posts for weeks, with
 * every counter looking normal. These counts are what would have shown it. They're read from what's
 * already stored on this device and go nowhere else.
 */
import type { ExportRecord } from "./types.ts";

const LATEST_POSTS = 100;
/** Below this, a few photo posts in a row would look like a fault. */
const FEWEST_FOR_NOTICE = 20;

export interface CaptureHealth {
  checked: number;
  noText: number;
  noDate: number;
  shortened: number;
}

type TextState = ExportRecord["textState"];

export function captureHealth(records: Iterable<ExportRecord>, limit = LATEST_POSTS): CaptureHealth {
  const posts = new Map<string, { at: number; textState: TextState; dated: boolean }>();
  for (const record of records) {
    // An import holds whatever its file held, which says nothing about reading X today.
    if (!record.tweetId || record.archiveVintage || record.importSource) continue;
    const at = Date.parse(record.capturedAt) || 0;
    const known = posts.get(record.tweetId);
    posts.set(record.tweetId, {
      at: Math.max(at, known?.at ?? 0),
      textState: known ? fullerState(known.textState, record.textState) : record.textState,
      dated: Boolean(record.createdAt) || known?.dated === true
    });
  }
  const latest = [...posts.values()].sort((left, right) => right.at - left.at).slice(0, limit);
  return {
    checked: latest.length,
    noText: latest.filter((post) => post.textState === "missing").length,
    noDate: latest.filter((post) => !post.dated).length,
    shortened: latest.filter((post) => post.textState === "shortened").length
  };
}

/** Watches one visit's captures and says when most of them have arrived without text. */
export class MissingTextWatch {
  readonly #latest = new Map<string, boolean>();

  /** Returns true when more than half of the latest posts, and at least 20 of them, had no text. */
  add(records: readonly ExportRecord[]): boolean {
    for (const record of records) {
      if (!record.tweetId) continue;
      this.#latest.delete(record.tweetId);
      this.#latest.set(record.tweetId, record.textState === "missing");
    }
    while (this.#latest.size > LATEST_POSTS) {
      this.#latest.delete(this.#latest.keys().next().value!);
    }
    const missing = [...this.#latest.values()].filter(Boolean).length;
    return this.#latest.size >= FEWEST_FOR_NOTICE && missing * 2 > this.#latest.size;
  }

  reset(): void {
    this.#latest.clear();
  }
}

/** Whichever copy of a post says more. No state means the text is all there. */
export function fullerState(left: TextState, right: TextState): TextState {
  const rank = (state: TextState): number => (state === undefined ? 2 : state === "shortened" ? 1 : 0);
  return rank(right) > rank(left) ? right : left;
}
