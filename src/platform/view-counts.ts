/**
 * View counts, read from the responses X already sent.
 *
 * X stopped showing them in December 2026 but every post it sends still carries
 * `views: { count: "12431" }` beside its `rest_id`, in both the legacy and the rewritten shape. Only
 * the id and the number leave this function; the body is parsed and dropped.
 */
export function extractViewCounts(payload: unknown): Array<[string, number]> {
  const body = (payload as { body?: unknown } | null | undefined)?.body;
  if (typeof body !== "string" || body.length > MAX_BODY_CHARS || !body.includes('"views"')) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return [];
  }

  const found: Array<[string, number]> = [];
  const pending: unknown[] = [parsed];
  for (let visited = 0; pending.length > 0 && visited < MAX_NODES; visited += 1) {
    const node = pending.pop();
    if (typeof node !== "object" || node === null) {
      continue;
    }
    if (!Array.isArray(node)) {
      const { rest_id: id, views } = node as { rest_id?: unknown; views?: { count?: unknown } | null };
      const count = views?.count;
      // A post X has no figure for arrives as `{ state: "Enabled" }`. That's "unknown", never zero.
      if (typeof id === "string" && POST_ID.test(id) && typeof count === "string" && COUNT.test(count)) {
        found.push([id, Number(count)]);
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

const MAX_BODY_CHARS = 1_500_000;
const MAX_NODES = 200_000;
const POST_ID = /^\d{1,25}$/;
const COUNT = /^\d{1,15}$/;
