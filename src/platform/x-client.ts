/**
 * Which of X's two web clients a page runs. X moves accounts between them in both directions,
 * so a bug report that doesn't say which one the page had is hard to act on.
 *
 * - `xweb`: the rebuilt client (2026-12-16). Its app mounts in `[data-app-frame]`, its posts carry
 *   engagement-action markers and `xds-` slots, and its entry script comes from
 *   `abs.twimg.com/x-web/x-web/entry-client*.js`.
 * - `rweb`: the older React client, mounted in `#react-root`.
 * - `unknown`: neither, such as a sign-in screen, an error page or a document still loading.
 *
 * No imports, so the panel and the diagnostics store can use it without pulling in the DOM adapter.
 */
export type XClient = "xweb" | "rweb" | "unknown";

const X_CLIENTS: readonly string[] = ["xweb", "rweb", "unknown"];

const REBUILT_CLIENT_SELECTOR = [
  "[data-app-frame]",
  "[data-engagement-action]",
  "[data-composer]",
  '[data-slot^="xds-"]',
  'script[src*="/x-web/x-web/entry-client"]'
].join(", ");

export function isXClient(value: unknown): value is XClient {
  return typeof value === "string" && X_CLIENTS.includes(value);
}

export function detectXClient(root: ParentNode | null | undefined = globalThis.document): XClient {
  if (!root || typeof root.querySelector !== "function") return "unknown";
  if (root.querySelector(REBUILT_CLIENT_SELECTOR)) return "xweb";
  if (root.querySelector("#react-root")) return "rweb";
  return "unknown";
}
