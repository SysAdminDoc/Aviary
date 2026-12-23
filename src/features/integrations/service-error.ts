import { ft } from "../core/feature-i18n.ts";
import type { FeatureContext } from "../registry.ts";

const UNREACHABLE = /^(?:Failed to fetch|Load failed|fetch failed|NetworkError\b)/i;

/** True when nothing answered at all, for a caller that knows better what to suggest. */
export function isUnreachable(raw: string | undefined): boolean {
  return UNREACHABLE.test(raw?.trim() ?? "");
}

/**
 * Says what went wrong with an outside service and what to do about it, in the reader's language.
 *
 * The integrations report the bare fact ("Mastodon HTTP 503", "Failed to fetch"), which suits a log
 * and not a message. Anything unrecognized is shown as it came: a strange answer the reader can
 * search for beats a sentence that guesses.
 */
export function explainServiceError(context: Pick<FeatureContext, "settings">, raw: string | undefined): string {
  const ctx = context as FeatureContext;
  // A thread that stopped halfway has already published posts, and trying again repeats them. That
  // has to survive whatever the rest of the message turns into.
  const partial = /\s*\((\d+) of the thread was already posted\)$/.exec(raw ?? "");
  const cause = explainCause(ctx, (partial ? raw!.slice(0, partial.index) : (raw ?? "")).trim());
  if (!partial) return cause;
  const sent = ft(ctx, "Already posted from this thread: {count}. Trying again would post them twice.");
  return `${cause} ${sent.replace("{count}", partial[1]!)}`;
}

function explainCause(ctx: FeatureContext, text: string): string {
  if (!text) return ft(ctx, "The service didn't say why.");
  if (/local-only mode/i.test(text)) {
    return ft(ctx, "Local-only mode is on, so nothing was sent. You can turn it off in Privacy & diagnostics.");
  }
  if (text.includes("loopback-network")) {
    return ft(ctx, "Your browser is blocking access to this computer. Allow local network access for x.com, then try again.");
  }
  if (/integration disabled$/i.test(text)) return ft(ctx, "This connection is off. Turn it on in Connections.");
  if (/(?:API key|credentials) missing$/i.test(text)) {
    return ft(ctx, "Your key or password is missing. Add it in Connections.");
  }
  if (/model missing$/i.test(text)) return ft(ctx, "No model is set. Add one in Connections.");
  if (/endpoint not configured$/i.test(text)) return ft(ctx, "No server address is set. Add one in Connections.");
  if (/must use HTTPS \(or loopback HTTP\)/i.test(text)) {
    return ft(ctx, "The address has to start with https:// unless it's on this computer.");
  }
  if (/^Empty post body$/i.test(text)) return ft(ctx, "The composer is empty. Write something first.");
  if (/timed out/i.test(text)) return ft(ctx, "The service took too long to answer. Try again.");
  if (UNREACHABLE.test(text)) return ft(ctx, "Couldn't reach the service. Check the address and your connection.");

  const limit = /exceeds the (\d+) MB limit/i.exec(text)?.[1];
  if (limit) return ft(ctx, "A photo or video is over the {size} MB limit.").replace("{size}", limit);
  if (/attachments? (?:must|URL)/i.test(text)) {
    return ft(ctx, "This service can't take one of the photos or videos.");
  }

  const code = /\bHTTP (\d{3})\b/.exec(text)?.[1] ?? "";
  if (code === "401" || code === "403") {
    return ft(ctx, "Your key or password was refused (HTTP {code}). Check it in Connections.").replace("{code}", code);
  }
  if (code === "404") {
    return ft(ctx, "Nothing answered at that address (HTTP {code}). Check it in Connections.").replace("{code}", code);
  }
  if (code === "429") {
    return ft(ctx, "The service wants you to slow down (HTTP {code}). Try again in a few minutes.").replace("{code}", code);
  }
  if (code.startsWith("5")) {
    return ft(ctx, "The service is having trouble (HTTP {code}). Try again later.").replace("{code}", code);
  }
  if (/malformed|(?:response|completed).*(?:missing|without)|did not (?:return|report)/i.test(text)) {
    return ft(ctx, "The service sent back something Aviary couldn't read. Try again.");
  }
  return text;
}
