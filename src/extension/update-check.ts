import type { DurableStorageBackend } from "../platform/durable-storage.ts";

export const UPDATE_CHECK_KEY = "aviary.updateCheck.v1";
export const UPDATE_CHECK_MESSAGE = "AVIARY_UPDATE_CHECK";
/**
 * The check needs this host, and not only to be allowed out. Without it Chrome and Firefox both add
 * the extension's own ID to the request, and for a copy loaded from a folder that ID never changes.
 * With it they send nothing of the kind (measured in Chromium and Firefox 162, 2026-12-23).
 */
export const UPDATE_ORIGINS = ["https://raw.githubusercontent.com/*"];
/** The userscript's version header, under a kilobyte. Each release updates it. */
const VERSION_URL = "https://raw.githubusercontent.com/SysAdminDoc/Aviary/main/dist/aviary.meta.js";
const DAY_MS = 86_400_000;
const TIMEOUT_MS = 10_000;

export interface UpdateAnswer {
  ok: true;
  /** False until GitHub access has been allowed on the Options page. Nothing is sent before that. */
  access: boolean;
  /** Set once for each new version, so one tab tells the reader and the rest stay quiet. */
  newVersion: string | null;
}

export interface UpdateCheckHost {
  backend: DurableStorageBackend | null | undefined;
  currentVersion: string | undefined;
  hasAccess(): Promise<boolean>;
  fetch: typeof fetch;
  now(): Date;
}

interface UpdateRecord {
  version: 1;
  checkedAt?: string;
  latest?: string;
  told?: string;
}

export function isUpdateCheckRequest(value: unknown): value is { type: typeof UPDATE_CHECK_MESSAGE } {
  return typeof value === "object" && value !== null && (value as { type?: unknown }).type === UPDATE_CHECK_MESSAGE;
}

let tail: Promise<unknown> = Promise.resolve();

/** One at a time: two tabs asking together must not both check, or both be told. */
export function checkForUpdate(host: UpdateCheckHost): Promise<UpdateAnswer> {
  const answer = tail.then(() => check(host));
  tail = answer.catch(() => undefined);
  return answer;
}

async function check({ backend, currentVersion, hasAccess, fetch, now }: UpdateCheckHost): Promise<UpdateAnswer> {
  if (!(await hasAccess())) return { ok: true, access: false, newVersion: null };
  if (!backend || !currentVersion) return { ok: true, access: true, newVersion: null };

  let record = readRecord(await backend.get(UPDATE_CHECK_KEY));
  if (isDue(record.checkedAt, now())) {
    // Written before asking. A failed request, or a worker stopped halfway, still used today's.
    record = { ...record, checkedAt: now().toISOString() };
    await backend.put(UPDATE_CHECK_KEY, record);
    const latest = await readLatestVersion(fetch);
    if (latest) {
      record = { ...record, latest };
      await backend.put(UPDATE_CHECK_KEY, record);
    }
  }

  const { latest, told } = record;
  if (!latest || latest === told || !isNewer(latest, currentVersion)) return { ok: true, access: true, newVersion: null };
  await backend.put(UPDATE_CHECK_KEY, { ...record, told: latest });
  return { ok: true, access: true, newVersion: latest };
}

async function readLatestVersion(request: typeof fetch): Promise<string | null> {
  try {
    const response = await request(VERSION_URL, {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
    if (!response.ok) return null;
    return /^\/\/ @version\s+(\d{1,5}\.\d{1,5}\.\d{1,5})\s*$/m.exec(await response.text())?.[1] ?? null;
  } catch {
    // Offline, or GitHub is down. Tomorrow will do.
    return null;
  }
}

function isDue(checkedAt: string | undefined, now: Date): boolean {
  const age = now.getTime() - Date.parse(checkedAt ?? "");
  // A date in the future came from a wrong clock and would otherwise hold every check until then.
  return !(age >= 0 && age < DAY_MS);
}

function isNewer(candidate: string, current: string): boolean {
  const left = candidate.split(".").map(Number);
  const right = current.split(".").map(Number);
  for (let index = 0; index < 3; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return false;
}

function readRecord(raw: unknown): UpdateRecord {
  const stored = (typeof raw === "object" && raw !== null ? raw : {}) as Partial<Record<keyof UpdateRecord, unknown>>;
  return {
    version: 1,
    ...(typeof stored.checkedAt === "string" ? { checkedAt: stored.checkedAt } : {}),
    ...(typeof stored.latest === "string" ? { latest: stored.latest } : {}),
    ...(typeof stored.told === "string" ? { told: stored.told } : {})
  };
}
