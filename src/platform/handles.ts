/**
 * Normalizes an X account handle by stripping any leading `@` and surrounding whitespace.
 * Returns `null` when the value does not match valid handle characters.
 */
export function normalizeHandle(
  value: unknown,
  options: {
    lowercase?: boolean;
    maxLength?: number;
    stripLeadingAt?: boolean;
    truncate?: boolean;
  } = {}
): string | null {
  if (typeof value !== "string") return null;
  const maxLength = options.maxLength ?? 15;
  const trimmed = value.trim();
  const unprefixed = options.stripLeadingAt === false ? trimmed : trimmed.replace(/^@/, "");
  const bounded = options.truncate ? unprefixed.slice(0, maxLength) : unprefixed;
  if (bounded.length === 0 || bounded.length > maxLength) return null;
  const candidate = options.lowercase === false ? bounded : bounded.toLowerCase();
  return /^[A-Za-z0-9_]+$/.test(candidate) ? candidate : null;
}

const RESERVED_X_PATHS = new Set([
  "i",
  "home",
  "explore",
  "search",
  "notifications",
  "messages",
  "settings",
  "compose",
  "intent",
  "hashtag",
  "tos",
  "privacy",
  "login",
  "logout",
  "signup",
  "share"
]);

/** X's own first path segments (`/explore`, `/compose`, `/tos` and the like), never an account. */
export function isReservedXPath(segment: string): boolean {
  return RESERVED_X_PATHS.has(segment.toLowerCase());
}

/**
 * Extracts a valid X account handle from a relative or absolute profile link while filtering out
 * reserved first-party route segments (`/i/`, `/home`, `/search`, `/intent`, etc.).
 */
export function handleFromProfileHref(
  href: string | null | undefined,
  options: { lowercase?: boolean } = {}
): string | null {
  if (typeof href !== "string") return null;
  const withoutOrigin = href.replace(
    /^https?:\/\/(?:www\.|mobile\.|pro\.)?(?:x|twitter)\.com/i,
    ""
  );
  const match = /^\/([A-Za-z0-9_]{1,15})(?:[/?#]|$)/.exec(withoutOrigin);
  const candidate = match?.[1];
  if (!candidate || RESERVED_X_PATHS.has(candidate.toLowerCase())) {
    return null;
  }
  return normalizeHandle(candidate, { lowercase: options.lowercase ?? true });
}
