import { normalizeHandle } from "./handles.ts";

/** Whether an account follows the viewer, and whether the viewer follows it back. */
export interface Relationship {
  followsYou: boolean;
  youFollow: boolean;
}

/**
 * Follow relationships, read from the responses X already sent.
 *
 * Every author X sends carries `relationship_perspectives { followed_by, following, ... }` beside
 * its screen name, in timelines and in the server-rendered stream alike. Only the handle and two
 * booleans leave this function; blocking and muting are never read. A key X leaves out counts as
 * false, which is how it sends an account with no relationship to the viewer.
 */
export function extractRelationships(payload: unknown): Array<[string, Relationship]> {
  const body = (payload as { body?: unknown } | null | undefined)?.body;
  if (typeof body !== "string" || body.length > MAX_BODY_CHARS || !body.includes('"relationship_perspectives"')) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return [];
  }

  const found: Array<[string, Relationship]> = [];
  const pending: unknown[] = [parsed];
  for (let visited = 0; pending.length > 0 && visited < MAX_NODES; visited += 1) {
    const node = pending.pop();
    if (typeof node !== "object" || node === null) {
      continue;
    }
    if (!Array.isArray(node)) {
      const user = node as {
        relationship_perspectives?: { followed_by?: unknown; following?: unknown } | null;
        core?: { screen_name?: unknown } | null;
        legacy?: { screen_name?: unknown } | null;
      };
      const perspectives = user.relationship_perspectives;
      if (typeof perspectives === "object" && perspectives !== null) {
        const handle = normalizeHandle(user.core?.screen_name ?? user.legacy?.screen_name);
        if (handle) {
          found.push([handle, { followsYou: perspectives.followed_by === true, youFollow: perspectives.following === true }]);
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

const SNOWFLAKE_ID_PATTERN = /^\d{1,25}$/;

/**
 * Passively extracts `handle -> rest_id` pairs from X GraphQL responses.
 *
 * User IDs are kept strictly as digit-only strings so 19-digit 64-bit Snowflakes never lose
 * precision through JavaScript `Number`.
 */
export function extractUserIds(payload: unknown): Array<[string, string]> {
  const body = (payload as { body?: unknown } | null | undefined)?.body;
  if (
    typeof body !== "string" ||
    body.length > MAX_BODY_CHARS ||
    (!body.includes('"rest_id"') && !body.includes('"id_str"'))
  ) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return [];
  }

  const found: Array<[string, string]> = [];
  const pending: unknown[] = [parsed];
  for (let visited = 0; pending.length > 0 && visited < MAX_NODES; visited += 1) {
    const node = pending.pop();
    if (typeof node !== "object" || node === null) {
      continue;
    }
    if (!Array.isArray(node)) {
      const user = node as {
        rest_id?: unknown;
        id_str?: unknown;
        core?: { screen_name?: unknown } | null;
        legacy?: { screen_name?: unknown; id_str?: unknown } | null;
      };
      const handle = normalizeHandle(user.core?.screen_name ?? user.legacy?.screen_name);
      const rawId =
        typeof user.rest_id === "string"
          ? user.rest_id.trim()
          : typeof user.id_str === "string"
            ? user.id_str.trim()
            : typeof user.legacy?.id_str === "string"
              ? user.legacy.id_str.trim()
              : "";
      if (handle && SNOWFLAKE_ID_PATTERN.test(rawId)) {
        found.push([handle, rawId]);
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
