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
