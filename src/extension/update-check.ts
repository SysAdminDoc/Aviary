import type { DurableStorageBackend } from "../platform/durable-storage.ts";
import {
  isNewerVersion,
  normalizeBrokenFeatureRow,
  parseBrokenFeatures,
  type BrokenFeatureRow
} from "./broken-features.ts";

export const UPDATE_CHECK_KEY = "aviary.updateCheck.v1";
export const UPDATE_CHECK_MESSAGE = "AVIARY_UPDATE_CHECK";
export const FEATURE_SWITCH_KEY = "aviary.featureSwitch.v1";
export const FEATURE_SWITCH_MESSAGE = "AVIARY_FEATURE_SWITCH";
/**
 * The check needs this host, and not only to be allowed out. Without it Chrome and Firefox both add
 * the extension's own ID to the request, and for a copy loaded from a folder that ID never changes.
 * With it they send nothing of the kind (measured in Chromium and Firefox 162, 2026-12-23).
 */
export const UPDATE_ORIGINS = ["https://raw.githubusercontent.com/*"];
/** The userscript's version header, under a kilobyte. Each release updates it. */
const VERSION_URL = "https://raw.githubusercontent.com/SysAdminDoc/Aviary/main/dist/aviary.meta.js";
/** Feature ids and versions only, a few hundred bytes. See `broken-features.ts`. */
const BROKEN_FEATURES_URL = "https://raw.githubusercontent.com/SysAdminDoc/Aviary/main/broken-features.csv";
const MAX_LIST_CHARS = 16_384;
const DAY_MS = 86_400_000;
const TIMEOUT_MS = 10_000;

export interface UpdateAnswer {
  ok: true;
  /** False until GitHub access has been allowed on the Options page. Nothing is sent before that. */
  access: boolean;
  /** Set once for each new version, so one tab tells the reader and the rest stay quiet. */
  newVersion: string | null;
}

export interface FeatureSwitchAnswer {
  ok: true;
  /** False until GitHub access has been allowed on the Options page. Nothing is sent before that. */
  access: boolean;
  rows: BrokenFeatureRow[];
}

export interface UpdateCheckHost {
  backend: DurableStorageBackend | null | undefined;
  currentVersion: string | undefined;
  hasAccess(): Promise<boolean>;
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

export function isFeatureSwitchRequest(value: unknown): value is { type: typeof FEATURE_SWITCH_MESSAGE } {
  return typeof value === "object" && value !== null && (value as { type?: unknown }).type === FEATURE_SWITCH_MESSAGE;
}

let tail: Promise<unknown> = Promise.resolve();

/** One at a time: two tabs asking together must not both check, or both be told. */
export function checkForUpdate(host: UpdateCheckHost): Promise<UpdateAnswer> {
  const answer = tail.then(() => check(host));
  tail = answer.catch(() => undefined);
  return answer;
}

async function check({ backend, currentVersion, hasAccess, now }: UpdateCheckHost): Promise<UpdateAnswer> {
  if (!(await hasAccess())) return { ok: true, access: false, newVersion: null };
  if (!backend || !currentVersion) return { ok: true, access: true, newVersion: null };

  let record = readRecord(await backend.get(UPDATE_CHECK_KEY));
  if (isDue(record.checkedAt, now())) {
    // Written before asking. A failed request, or a worker stopped halfway, still used today's.
    record = { ...record, checkedAt: now().toISOString() };
    await backend.put(UPDATE_CHECK_KEY, record);
    const latest = await readLatestVersion();
    if (latest) {
      record = { ...record, latest };
      await backend.put(UPDATE_CHECK_KEY, record);
    }
  }

  const { latest, told } = record;
  if (!latest || latest === told || !isNewerVersion(latest, currentVersion)) return { ok: true, access: true, newVersion: null };
  await backend.put(UPDATE_CHECK_KEY, { ...record, told: latest });
  return { ok: true, access: true, newVersion: latest };
}

async function readLatestVersion(): Promise<string | null> {
  try {
    const response = await fetch(VERSION_URL, {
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

function readRecord(raw: unknown): UpdateRecord {
  const stored = (typeof raw === "object" && raw !== null ? raw : {}) as Partial<Record<keyof UpdateRecord, unknown>>;
  return {
    version: 1,
    ...(typeof stored.checkedAt === "string" ? { checkedAt: stored.checkedAt } : {}),
    ...(typeof stored.latest === "string" ? { latest: stored.latest } : {}),
    ...(typeof stored.told === "string" ? { told: stored.told } : {})
  };
}

/**
 * The broken-feature list, read from GitHub at most once a day and kept between. Only a page whose
 * reader turned the switch on asks, and never in Local-only mode. The page decides what it turns
 * off, since only it knows which features it has.
 */
export function readFeatureSwitch(host: Omit<UpdateCheckHost, "currentVersion">): Promise<FeatureSwitchAnswer> {
  const answer = tail.then(() => switchList(host));
  tail = answer.catch(() => undefined);
  return answer;
}

interface SwitchRecord {
  version: 1;
  checkedAt?: string;
  rows: BrokenFeatureRow[];
}

async function switchList({ backend, hasAccess, now }: Omit<UpdateCheckHost, "currentVersion">): Promise<FeatureSwitchAnswer> {
  if (!(await hasAccess())) return { ok: true, access: false, rows: [] };
  if (!backend) return { ok: true, access: true, rows: [] };
  let record = readSwitchRecord(await backend.get(FEATURE_SWITCH_KEY));
  if (isDue(record.checkedAt, now())) {
    record = { ...record, checkedAt: now().toISOString() };
    await backend.put(FEATURE_SWITCH_KEY, record);
    const rows = await readBrokenFeatures();
    if (rows) {
      record = { ...record, rows };
      await backend.put(FEATURE_SWITCH_KEY, record);
    }
  }
  return { ok: true, access: true, rows: record.rows };
}

/** Null keeps yesterday's list. A missing file is an empty list: nothing is broken. */
async function readBrokenFeatures(): Promise<BrokenFeatureRow[] | null> {
  try {
    const response = await fetch(BROKEN_FEATURES_URL, {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
    if (response.status === 404) return [];
    if (!response.ok) return null;
    const text = await response.text();
    return text.length > MAX_LIST_CHARS ? null : parseBrokenFeatures(text);
  } catch {
    return null;
  }
}

function readSwitchRecord(raw: unknown): SwitchRecord {
  const stored = (typeof raw === "object" && raw !== null ? raw : {}) as Partial<Record<keyof SwitchRecord, unknown>>;
  const rows = Array.isArray(stored.rows)
    ? stored.rows.map(normalizeBrokenFeatureRow).filter((row): row is BrokenFeatureRow => row !== null)
    : [];
  return {
    version: 1,
    ...(typeof stored.checkedAt === "string" ? { checkedAt: stored.checkedAt } : {}),
    rows
  };
}
