import { asFields, readRepostedPost } from "./post-fields.ts";

/** `both` is a post X has sent as an ad in one place and as an ordinary post in another. */
export type AdPlacement = "ad" | "both";

/**
 * Which posts X placed as ads, read from the timeline responses it already sent.
 *
 * X puts `promotedMetadata` beside the post on the timeline item, never on the post itself, so the
 * same post can be an ad in one response and an ordinary one in the next. The field was
 * `promoted_metadata`, then `promotion` from 2026-11-30 and `promotedMetadata` from 2026-12-07, and
 * all three are read for answers cached under an older name. Both are reported: `true`
 * for an ad, `false` for an ordinary placement. An `earned` mark is somebody's own repost of an ad,
 * which X shows with no ad label, so it counts as ordinary.
 */
export function extractAdMarks(payload: unknown): Array<[string, boolean]> {
  const body = (payload as { body?: unknown } | null | undefined)?.body;
  if (typeof body !== "string" || body.length > MAX_BODY_CHARS || !body.includes('"tweet_results"')) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return [];
  }

  const found: Array<[string, boolean]> = [];
  const pending: unknown[] = [parsed];
  for (let visited = 0; pending.length > 0 && visited < MAX_NODES; visited += 1) {
    const node = pending.pop();
    if (typeof node !== "object" || node === null) {
      continue;
    }
    if (!Array.isArray(node)) {
      const item = node as Record<string, unknown>;
      const result = asFields(asFields(item.tweet_results)?.result);
      const post = asFields(result?.tweet) ?? result;
      if (post) {
        const ad = isAdMark(item.promotedMetadata ?? item.promotion ?? item.promoted_metadata);
        // A repost is drawn under the original's own link.
        for (const id of [post.rest_id, readRepostedPost(post)?.rest_id]) {
          if (typeof id === "string" && POST_ID.test(id)) found.push([id, ad]);
        }
      }
    }
    for (const value of Object.values(node)) {
      if (typeof value === "object" && value !== null) {
        pending.push(value);
      }
    }
  }
  return found;
}

function isAdMark(value: unknown): boolean {
  const mark = asFields(value);
  if (!mark) return false;
  const disclosure = mark.disclosure_type ?? mark.disclosureType;
  return !(typeof disclosure === "string" && disclosure.toLowerCase() === "earned");
}

const MAX_BODY_CHARS = 1_500_000;
const MAX_NODES = 200_000;
const POST_ID = /^\d{1,25}$/;
