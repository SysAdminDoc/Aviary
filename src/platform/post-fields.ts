/**
 * One reader for the fields of a post in X's own responses.
 *
 * X is moving people to a rebuilt web client one country at a time, so two shapes are live at
 * once. The older one keeps text, date and reply parent in `legacy`. The newer one moves text and
 * date to `details`, the parent to `reply_to_results` and quotes to `quoted_tweet_results`, and
 * leaves a thin `legacy` behind. Every parser reads through here so the next change is made once.
 */
type Fields = Record<string, unknown>;

/** Keys that hold a post someone quoted, not the post itself. */
export const QUOTED_POST_KEYS: ReadonlySet<string> = new Set([
  "quoted_status",
  "quoted_status_result",
  "quoted_tweet_results",
  "nested_quoted_tweet_results"
]);

/** First millisecond of X's time-based IDs. */
const ID_EPOCH_MS = 1_288_834_974_657;
/** IDs below this were handed out in order before late 2010 and hold no time. */
const FIRST_TIMED_ID = 30_000_000_000n;

export function asFields(value: unknown): Fields | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Fields) : null;
}

/** The whole text. `note_tweet` comes first because the other fields hold only a long post's opening. */
export function readPostText(post: Fields): string {
  const legacy = asFields(post.legacy);
  const note = asFields(asFields(asFields(post.note_tweet)?.note_tweet_results)?.result);
  const full = nonEmpty(note?.text);
  if (full) {
    return full;
  }
  const escaped =
    nonEmpty(asFields(post.details)?.full_text) ??
    nonEmpty(legacy?.full_text) ??
    nonEmpty(legacy?.text) ??
    nonEmpty(post.full_text) ??
    nonEmpty(post.text);
  return escaped ? unescapeText(escaped) : "";
}

/**
 * Whether the text above is all of it, only the opening, or not there at all.
 *
 * An empty string X sent is a complete answer: plenty of posts are only a photo. What matters is a
 * response where no known text field exists, because that's how the next change of shape will look.
 */
export function readPostTextState(post: Fields): "whole" | "shortened" | "missing" {
  const legacy = asFields(post.legacy);
  const longPost = asFields(post.note_tweet);
  if (longPost && !nonEmpty(asFields(asFields(longPost.note_tweet_results)?.result)?.text)) {
    return "shortened";
  }
  const sent = [asFields(post.details)?.full_text, legacy?.full_text, legacy?.text, post.full_text, post.text];
  if (longPost || sent.some((value) => typeof value === "string")) {
    return "whole";
  }
  const media = [
    asFields(legacy?.extended_entities)?.media,
    asFields(legacy?.entities)?.media,
    post.media_entities2,
    post.media_entities
  ];
  return media.some((value) => Array.isArray(value) && value.length > 0) ? "whole" : "missing";
}

/** True when the response says this is a post and not a user, a card or a wrapper. */
export function hasPostDetails(post: Fields): boolean {
  const details = asFields(post.details);
  return typeof details?.full_text === "string" || typeof details?.created_at_ms === "number";
}

/** The date X sent, in whichever form it used. */
export function readPostDate(post: Fields): unknown {
  const legacy = asFields(post.legacy);
  return (
    asFields(post.details)?.created_at_ms ??
    legacy?.created_at ??
    legacy?.createdAt ??
    post.created_at ??
    post.createdAt
  );
}

/** Media grid posts arrive with no date, but the ID was made from the time of posting. */
export function dateFromPostId(id: string | null | undefined): string | null {
  if (!id || !/^[0-9]{1,20}$/.test(id)) {
    return null;
  }
  const value = BigInt(id);
  if (value < FIRST_TIMED_ID) {
    return null;
  }
  const milliseconds = Number(value >> 22n) + ID_EPOCH_MS;
  // A day of slack covers a wrong clock. Anything later isn't an ID X made.
  return milliseconds <= Date.now() + 86_400_000 ? new Date(milliseconds).toISOString() : null;
}

export function readReplyParentId(post: Fields): unknown {
  const legacy = asFields(post.legacy);
  const parent = asFields(post.reply_to_results);
  return (
    parent?.rest_id ??
    asFields(parent?.result)?.rest_id ??
    legacy?.in_reply_to_status_id_str ??
    legacy?.inReplyToId ??
    post.in_reply_to_status_id_str ??
    post.inReplyToId ??
    post.in_reply_to_id
  );
}

/** The original post inside a repost, or null when this isn't one. */
export function readRepostedPost(post: Fields): Fields | null {
  const legacy = asFields(post.legacy);
  for (const holder of [legacy, post]) {
    const wrapper = asFields(holder?.retweeted_status_results) ?? asFields(holder?.retweeted_status_result);
    const result = asFields(wrapper?.result);
    if (result) {
      return asFields(result.tweet) ?? result;
    }
  }
  return null;
}

function nonEmpty(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

/** X escapes these three characters in `full_text` and nothing else. */
function unescapeText(value: string): string {
  return value.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
}
