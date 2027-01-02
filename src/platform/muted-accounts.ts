import { MUTED_ACCOUNTS_OPERATION } from "../page/page-agent.ts";
import { normalizeHandle } from "./handles.ts";

export { MUTED_ACCOUNTS_OPERATION };

/** One muted account as X listed it. `handle` and `name` are empty for a suspended account. */
export interface MutedAccountRow {
  id: string;
  handle: string;
  name: string;
}

/** X caps display names at 50 characters; the extra room is for whatever it sends tomorrow. */
export const MUTED_ACCOUNT_NAME_LIMIT = 100;

/**
 * The accounts in one page of X's own muted-accounts list.
 *
 * Only a `MutedAccounts` response is read, and only its `muting_timeline`: every other response
 * carries users too, and none of them means "muted". The id is `rest_id`, or the `user-<id>` entry
 * id X still sends for a suspended account it gives no details about. The bottom cursor is how X
 * pages the list and isn't an account.
 */
export function extractMutedAccounts(payload: unknown): MutedAccountRow[] {
  const response = payload as { operation?: unknown; status?: unknown; body?: unknown } | null | undefined;
  if (response?.operation !== MUTED_ACCOUNTS_OPERATION) {
    return [];
  }
  if (typeof response.status === "number" && (response.status < 200 || response.status > 299)) {
    return [];
  }
  const body = response.body;
  if (typeof body !== "string" || body.length === 0 || body.length > MAX_BODY_CHARS) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return [];
  }

  const timeline = record(record(record(record(record(parsed).data).viewer).muting_timeline).timeline);
  const instructions = Array.isArray(timeline.instructions) ? timeline.instructions : [];
  const found = new Map<string, MutedAccountRow>();
  for (const instruction of instructions.slice(0, MAX_INSTRUCTIONS)) {
    const step = record(instruction);
    const entries = Array.isArray(step.entries) ? step.entries : step.entry ? [step.entry] : [];
    for (const value of entries.slice(0, MAX_ENTRIES)) {
      const entry = record(value);
      const content = record(entry.content);
      if (content.cursorType !== undefined || content.entryType === "TimelineTimelineCursor") {
        continue;
      }
      // A module keeps each user under its own item, with its own entry id.
      const items: Array<[unknown, unknown]> = Array.isArray(content.items)
        ? content.items.map((item): [unknown, unknown] => [record(record(item).item).itemContent, record(item).entryId])
        : [[content.itemContent, entry.entryId]];
      for (const [itemContent, entryId] of items) {
        const row = mutedAccountRow(record(itemContent), typeof entryId === "string" ? entryId : "");
        if (row && !found.has(row.id)) {
          found.set(row.id, row);
        }
      }
    }
  }
  return [...found.values()];
}

function mutedAccountRow(itemContent: Record<string, unknown>, entryId: string): MutedAccountRow | null {
  let user = record(record(itemContent.user_results).result);
  // X wraps a user it shows with a notice around the user itself.
  if (user.__typename === "UserWithVisibilityResults") {
    user = record(user.user);
  }
  const restId = typeof user.rest_id === "string" ? user.rest_id : "";
  const fromEntry = /(?:^|-)user-(\d{1,20})$/.exec(entryId)?.[1] ?? "";
  const id = ID_PATTERN.test(restId) ? restId : fromEntry;
  if (!id) {
    return null;
  }
  const core = record(user.core);
  const legacy = record(user.legacy);
  const handle = normalizeHandle(core.screen_name ?? legacy.screen_name, { lowercase: false }) ?? "";
  const rawName = typeof core.name === "string" ? core.name : typeof legacy.name === "string" ? legacy.name : "";
  // Line breaks and other controls in a display name would only break the CSV's rows.
  const name = rawName.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, MUTED_ACCOUNT_NAME_LIMIT);
  return { id, handle, name };
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

const ID_PATTERN = /^\d{1,20}$/;
const MAX_BODY_CHARS = 1_500_000;
const MAX_INSTRUCTIONS = 64;
/** X sends 20 to a page; the bound only stops a response that isn't X's from costing anything. */
const MAX_ENTRIES = 2_000;
