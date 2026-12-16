/**
 * Tells the background's lock records apart by browser session.
 *
 * A storage lock contender or fence is persisted in `chrome.storage.local`, so a page that dies in
 * the middle of a write (the browser crashes, is force-quit, or closes while a tab is saving)
 * leaves its record behind. Until its lease runs out, up to `SHARED_LOCK_LEASE_MS`, that dead
 * record blocks every new tab's storage prelude, which is what made Aviary sit on "booting" for
 * half a minute after reopening the browser.
 *
 * `chrome.storage.session` is held in memory: it survives a service-worker restart, and is wiped
 * when the browser or the extension restarts. A record stamped with a different session id was
 * therefore written by a page that no longer exists, and can be set aside at once. A record with
 * no stamp (written before this existed, or while the session area was unreadable) proves
 * nothing, so its lease decides as before. Without a session area there is no id, and nothing
 * changes.
 */

export const BROWSER_SESSION_KEY = "aviary.browserSession.v1";
/** The field the background adds to the records it persists. Pages never see or send it. */
export const BROWSER_SESSION_FIELD = "browserSession";

export interface BrowserSessionArea {
  get(keys: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

/** Resolves this browser session's id, or `undefined` where no session area is usable. */
export type BrowserSessionSource = () => Promise<string | undefined>;

export function browserSessionSource(
  area: BrowserSessionArea | undefined = defaultSessionArea()
): BrowserSessionSource {
  let pending: Promise<string | undefined> | undefined;
  return () => {
    pending ??= readOrCreateSession(area);
    return pending;
  };
}

/** True only when `value` carries a session stamp and it names a session other than `current`. */
export function fromEndedBrowserSession(value: unknown, current: string | undefined): boolean {
  if (!current || !value || typeof value !== "object") return false;
  const stamp = (value as Record<string, unknown>)[BROWSER_SESSION_FIELD];
  return typeof stamp === "string" && stamp !== current;
}

/** A copy of a plain record with this session's stamp, or the value untouched without an id. */
export function stampBrowserSession<T>(value: T, current: string | undefined): T {
  if (!current || !value || typeof value !== "object" || Array.isArray(value)) return value;
  return { ...value, [BROWSER_SESSION_FIELD]: current };
}

/** The record as a page knows it, with the background's stamp removed. */
export function withoutBrowserSession<T>(value: T): T {
  if (!value || typeof value !== "object" || !(BROWSER_SESSION_FIELD in value)) return value;
  const copy = { ...value } as Record<string, unknown>;
  delete copy[BROWSER_SESSION_FIELD];
  return copy as T;
}

async function readOrCreateSession(area: BrowserSessionArea | undefined): Promise<string | undefined> {
  if (!area) return undefined;
  try {
    const existing = (await area.get(BROWSER_SESSION_KEY))[BROWSER_SESSION_KEY];
    if (typeof existing === "string" && existing.length > 0) return existing;
    const created = globalThis.crypto?.randomUUID?.() ??
      `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    await area.set({ [BROWSER_SESSION_KEY]: created });
    return created;
  } catch {
    // An unreadable session area leaves every record to its lease, which is the old behavior.
    return undefined;
  }
}

function defaultSessionArea(): BrowserSessionArea | undefined {
  const storage = globalThis.chrome?.storage as { session?: Partial<BrowserSessionArea> } | undefined;
  const area = storage?.session;
  return typeof area?.get === "function" && typeof area.set === "function"
    ? (area as BrowserSessionArea)
    : undefined;
}
