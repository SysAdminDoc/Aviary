/**
 * The page-world half of Aviary.
 *
 * Everything else in this codebase runs in the isolated world: the extension content script has no
 * `"world": "MAIN"` entry, and the userscript is granted `GM_*`, which sandboxes it the same way.
 * Both therefore hold their *own* copies of `fetch`, `XMLHttpRequest` and `navigator.sendBeacon`,
 * and X's own requests never pass through them. Three features were designed against a world the
 * content script cannot reach; this module is that world.
 *
 * It imports nothing but the small link cleaner and builds no DOM. It receives a target window and patches that
 * object, which is what lets one implementation serve both artifacts:
 *
 *   - extension: a second content script declared with `"world": "MAIN"`, patching its own `window`
 *   - userscript: the sandbox patching `unsafeWindow`, a live reference to the page's window
 *
 * Default-on protections and media metadata capture start immediately; persisted settings replace
 * that boot configuration as soon as the isolated world connects. Every hook falls through to the
 * original on any internal error, and `uninstallPageAgent` restores the exact references it
 * replaced.
 */

import { installCleanCopy, type CopyTarget } from "./clean-copy.ts";

export const PAGE_CHANNEL = "aviary.page.v1";

export type PageAgentKind =
  | "hello"
  | "refused"
  | "ready"
  | "config"
  | "graphql"
  | "rate-limit"
  | "blocked"
  | "playlist"
  | "teardown";

export interface PageAgentConfig {
  blockAds: boolean;
  blockBeacons: boolean;
  captureGraphql: boolean;
  captureMediaMetadata: boolean;
  /** Absent means off, so a config from an older half of the bridge still reads. */
  captureViewCounts?: boolean;
  /** Which posts X marked as ads. Absent means off, for the same reason. */
  captureAdMarks?: boolean;
  /** Who follows the viewer, for the author badges. Absent means off. */
  captureRelationships?: boolean;
  /** X's own muted-accounts list, and no other response. Absent means off. */
  captureMutedAccounts?: boolean;
  cleanCopiedLinks?: boolean;
  forceVideoQuality: boolean;
}

export interface PageAgentEnvelope {
  channel: typeof PAGE_CHANNEL;
  kind: PageAgentKind;
  /** Per-install capability negotiated by the isolated world. */
  nonce?: string;
  /** Which build a `hello` comes from. */
  build?: string;
  payload?: unknown;
}

export interface CapturedGraphqlPayload {
  url: string;
  operation: string;
  status: number;
  bytes: number;
  at: string;
  body?: string;
}

export interface SanitizedCapturedGraphqlPayload extends CapturedGraphqlPayload {
  body: string;
  /** True when the page agent dropped the body because it exceeded the cap. */
  truncated?: boolean;
  /** The size the response actually was, present only when `truncated`. */
  originalBytes?: number;
}

export type DeleteRateLimitOperation =
  | "DeleteTweet"
  | "DeleteRetweet"
  | "UnfavoriteTweet"
  | "DeleteBookmark";

export const DELETE_RATE_LIMIT_OPERATIONS: ReadonlySet<string> = new Set<DeleteRateLimitOperation>([
  "DeleteTweet",
  "DeleteRetweet",
  "UnfavoriteTweet",
  "DeleteBookmark"
]);

export interface DeleteRateLimitPayload {
  operation: DeleteRateLimitOperation;
  status: number;
  /** Numeric `x-rate-limit-remaining` header, or null if absent or hidden by CORS. */
  remaining: number | null;
  /** Numeric Unix-seconds `x-rate-limit-reset` header, or null if absent or hidden by CORS. */
  reset: number | null;
  at: string;
}

export interface BlockedBeaconPayload {
  url: string;
  via: "fetch" | "xhr" | "sendBeacon";
  at: string;
  category: "ad" | "analytics";
}

export interface PlaylistRewritePayload {
  url: string;
  variantsBefore: number;
  at: string;
}

/** Mirrors the isolated-world cap so a hostile response cannot grow the message channel. */
export const MAX_GRAPHQL_PAYLOAD_BYTES = 1_500_000;

/** X's name for the request behind Settings, Privacy and safety, Mute and block, Muted accounts. */
export const MUTED_ACCOUNTS_OPERATION = "MutedAccounts";

const PAGE_AGENT_KINDS = new Set<PageAgentKind>([
  "hello",
  "refused",
  "ready",
  "config",
  "graphql",
  "rate-limit",
  "blocked",
  "playlist",
  "teardown"
]);
const MAX_NONCE_LENGTH = 256;
const X_GRAPHQL_HOSTNAMES = new Set([
  "x.com",
  "www.x.com",
  "twitter.com",
  "www.twitter.com",
  "pro.x.com",
]);
const GRAPHQL_PATH_PATTERN = /^\/i\/api\/graphql\/([A-Za-z0-9_-]{1,200})\/([A-Za-z0-9_-]{1,100})$/;
/**
 * X's rewritten web client (December 2026) calls GraphQL on the API host instead of under the
 * page origin: `https://api.x.com/graphql/<id>/<operation>`. Only the API host of the page's own
 * site counts (api.x.com for x.com, api.twitter.com for twitter.com).
 */
const X_API_HOSTNAMES = new Set(["api.x.com", "api.twitter.com"]);
const API_GRAPHQL_PATH_PATTERN = /^\/graphql\/([A-Za-z0-9_-]{1,200})\/([A-Za-z0-9_-]{1,100})$/;

/** Rejects arbitrary page objects before they can be interpreted as bridge messages. */
export function isPageAgentEnvelope(value: unknown): value is PageAgentEnvelope {
  if (!isRecord(value) || value.channel !== PAGE_CHANNEL || typeof value.kind !== "string") {
    return false;
  }
  if (!PAGE_AGENT_KINDS.has(value.kind as PageAgentKind)) {
    return false;
  }
  return (
    value.nonce === undefined ||
    (typeof value.nonce === "string" && value.nonce.length >= 16 && value.nonce.length <= MAX_NONCE_LENGTH)
  );
}

/**
 * Converts a page-visible GraphQL event into a bounded, same-origin value.
 *
 * The nonce is a session correlation value, not a cryptographic signature: page scripts can observe
 * postMessage traffic. This validator is therefore the actual trust boundary for the isolated
 * world, and it intentionally returns a fresh object rather than passing the page-owned object on.
 */
export function sanitizeCapturedGraphqlPayload(
  value: unknown,
  expectedOrigin?: string
): SanitizedCapturedGraphqlPayload | null {
  if (!isRecord(value)) {
    return null;
  }
  const url = typeof value.url === "string" ? value.url : "";
  const route = parseGraphqlRoute(url, expectedOrigin);
  if (!route || value.operation !== route.operation) {
    return null;
  }
  const status = value.status;
  if (typeof status !== "number" || !Number.isSafeInteger(status) || status < 100 || status > 599) {
    return null;
  }
  // A truncated payload carries no body, so it reports zero bytes; everything else must report a
  // real size inside the cap. Both are well-formed -- neither is a reason to distrust the sender.
  const truncated = value.truncated === true;
  const bytes = value.bytes;
  if (typeof bytes !== "number" || !Number.isSafeInteger(bytes)) {
    return null;
  }
  if (truncated ? bytes !== 0 : bytes <= 0 || bytes > MAX_GRAPHQL_PAYLOAD_BYTES) {
    return null;
  }
  const at = typeof value.at === "string" ? value.at : "";
  if (at.length === 0 || at.length > 80 || !Number.isFinite(Date.parse(at))) {
    return null;
  }
  const body = value.body;
  if (typeof body !== "string") {
    return null;
  }
  const encoded = new TextEncoder().encode(body);
  if (encoded.byteLength !== bytes) {
    return null;
  }
  try {
    if (new TextDecoder("utf-8", { fatal: true }).decode(encoded) !== body) {
      return null;
    }
  } catch {
    return null;
  }
  if (truncated) {
    const originalBytes = value.originalBytes;
    return {
      url: route.href,
      operation: route.operation,
      status,
      bytes,
      at,
      body: "",
      truncated: true,
      ...(typeof originalBytes === "number" && Number.isSafeInteger(originalBytes) && originalBytes > 0
        ? { originalBytes }
        : {})
    };
  }
  return { url: route.href, operation: route.operation, status, bytes, at, body };
}

/** Validates passive delete-mutation rate-limit headers across the MAIN -> isolated boundary. */
export function sanitizeDeleteRateLimitPayload(value: unknown): DeleteRateLimitPayload | null {
  if (!isRecord(value)) return null;
  const operation = typeof value.operation === "string" ? value.operation : "";
  if (!DELETE_RATE_LIMIT_OPERATIONS.has(operation)) return null;
  const status = value.status;
  if (typeof status !== "number" || !Number.isSafeInteger(status) || status < 100 || status > 599) {
    return null;
  }
  const remaining = value.remaining;
  if (
    remaining !== null &&
    (typeof remaining !== "number" || !Number.isSafeInteger(remaining) || remaining < 0 || remaining > 1_000_000)
  ) {
    return null;
  }
  const reset = value.reset;
  if (reset !== null && (typeof reset !== "number" || !Number.isSafeInteger(reset) || reset <= 0)) {
    return null;
  }
  const at = typeof value.at === "string" ? value.at : "";
  if (at.length === 0 || at.length > 80 || !Number.isFinite(Date.parse(at))) {
    return null;
  }
  return {
    operation: operation as DeleteRateLimitOperation,
    status,
    remaining,
    reset,
    at
  };
}

/**
 * Telemetry endpoints only.
 *
 * X's analytics traffic is the `jot` family under `/i/api/<version>/jot/` plus the standalone
 * analytics host. GraphQL lives at `/i/api/graphql/`, which none of these can match -- that
 * separation is asserted directly in tests/page-agent.test.mjs, because a matcher that is one
 * character too greedy here would silently break the timeline rather than fail a check.
 *
 * The rebuilt client has no `jot` call. It posts usage events to `flow/timeline.json` and speed
 * reports to `graphql/viewer_context.json`, on x.com or api.x.com. Only the POST is a report: a
 * filter list that refused the first address outright took the timeline down with it in September
 * 2026, so a GET always passes.
 */
const TELEMETRY_PATTERNS: RegExp[] = [
  /\/i\/api\/[^/]+\/jot(?:\/|$)/i,
  /\/i\/api\/[^/]+\/jot\.json(?:$|\?)/i,
  /^https?:\/\/analytics\.twitter\.com\//i
];

const REPORT_PATHS = new Set(["/1.1/flow/timeline.json", "/1.1/graphql/viewer_context.json"]);
const AD_LOG_PATH = "/1.1/promoted_content/log.json";

export function isTelemetryUrl(url: string, method = "GET"): boolean {
  if (!url) {
    return false;
  }
  if (TELEMETRY_PATTERNS.some((pattern) => pattern.test(url))) {
    return true;
  }
  return method.toUpperCase() === "POST" && REPORT_PATHS.has(xApiPath(url) ?? "");
}

/** The API path X's client asked for, whichever of its two addresses it used, or null off X. */
function xApiPath(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl, "https://x.com");
    const host = url.hostname.toLowerCase();
    if (host === "api.x.com" || host === "api.twitter.com") {
      return url.pathname;
    }
    return X_GRAPHQL_HOSTNAMES.has(host) && url.pathname.startsWith("/i/api/") ? url.pathname.slice("/i/api".length) : null;
  } catch {
    return null;
  }
}

/**
 * The only ad request live recon proved separable from timeline delivery.
 *
 * Sponsored records themselves arrive inside HomeTimeline GraphQL responses, so blocking that
 * transport would blank organic content too. X sends impression/click bookkeeping separately to
 * this exact first-party endpoint; refusing it cannot intercept login, timeline, media, or action
 * traffic. Keep this matcher deliberately narrower than the DOM detector.
 */
export function isAdRequestUrl(rawUrl: string): boolean {
  return Boolean(rawUrl) && xApiPath(rawUrl) === AD_LOG_PATH;
}

/**
 * Finishes a refused XMLHttpRequest the way an accepted report finishes: readyState DONE, an empty
 * 204, then `readystatechange`, `load`, and `loadend`. Every field is written defensively --
 * a real XHR's readyState and status are read-only accessors, so this defines them on the instance
 * and gives up quietly if the object refuses, which is no worse than the previous behaviour.
 */
function completeAsDelivered(xhr: Record<string, unknown>): void {
  const define = (name: string, value: unknown): void => {
    try {
      Object.defineProperty(xhr, name, { configurable: true, value });
    } catch {
      // A frozen or exotic XHR keeps whatever it had; the events below still fire.
    }
  };
  define("readyState", 4);
  define("status", 204);
  define("statusText", "No Content");
  define("responseText", "");
  define("response", xhr.responseType === "" || xhr.responseType === "text" || xhr.responseType === undefined ? "" : null);

  const dispatch = (type: string): void => {
    try {
      const dispatchEvent = xhr.dispatchEvent;
      if (typeof dispatchEvent === "function" && typeof ProgressEvent === "function") {
        // Native EventTarget.dispatchEvent already invokes any registered `xhr.on<type>` handler.
        (dispatchEvent as (event: unknown) => boolean).call(xhr, new ProgressEvent(type));
        return;
      }
      const handler = xhr[`on${type}`];
      if (typeof handler === "function") {
        (handler as (event: unknown) => void).call(xhr, { type, target: xhr });
      }
    } catch {
      // One listener throwing must not stop the remaining events.
    }
  };
  dispatch("readystatechange");
  dispatch("load");
  dispatch("loadend");
}

export function isGraphqlUrl(url: string): boolean {
  return parseGraphqlRoute(url) !== null;
}

export function graphqlOperationName(url: string): string {
  return parseGraphqlRoute(url)?.operation ?? "unknown";
}

/**
 * Rewrites an HLS master playlist down to its highest-bandwidth rendition.
 *
 * X plays timeline video through Media Source Extensions, so there is no `src` to rewrite and no
 * `<source>` list to re-rank -- the choice is made by the player's own adaptive-bitrate logic over
 * a manifest it fetches itself. Removing every rendition but the best one from that manifest is
 * the only lever that exists, and it works precisely because the player still believes it is
 * choosing freely.
 *
 * Returns `undefined` when the text is not a master playlist (a media playlist has no
 * `EXT-X-STREAM-INF` lines) or when there is nothing to remove, so callers pass the original
 * response through untouched rather than serving a rebuilt one.
 */
export function rewritePlaylistToBestVariant(text: string):
  | { playlist: string; variantsBefore: number }
  | undefined {
  if (!text.includes("#EXT-X-STREAM-INF")) {
    return undefined;
  }

  const lines = text.split(/\r?\n/);
  const header: string[] = [];
  const variants: Array<{ bandwidth: number; lines: string[] }> = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (!line.startsWith("#EXT-X-STREAM-INF")) {
      if (variants.length === 0) {
        header.push(line);
      }
      continue;
    }

    // A stream-inf tag is followed by its URI on the next non-empty line.
    const uriIndex = nextUriIndex(lines, index + 1);
    if (uriIndex === -1) {
      continue;
    }
    variants.push({
      bandwidth: parseBandwidth(line),
      lines: [line, lines[uriIndex] ?? ""]
    });
    index = uriIndex;
  }

  const best = variants.reduce<{ bandwidth: number; lines: string[] } | undefined>(
    (winner, variant) => (winner && winner.bandwidth >= variant.bandwidth ? winner : variant),
    undefined
  );

  if (variants.length < 2 || !best) {
    return undefined;
  }

  const trimmedHeader = [...header];
  while (trimmedHeader.length > 0 && (trimmedHeader[trimmedHeader.length - 1] ?? "").trim() === "") {
    trimmedHeader.pop();
  }

  return {
    playlist: [...trimmedHeader, ...best.lines, ""].join("\n"),
    variantsBefore: variants.length
  };
}

function nextUriIndex(lines: string[], from: number): number {
  for (let index = from; index < lines.length; index += 1) {
    const candidate = (lines[index] ?? "").trim();
    if (candidate === "") {
      continue;
    }
    if (candidate.startsWith("#")) {
      return -1;
    }
    return index;
  }
  return -1;
}

function parseBandwidth(line: string): number {
  const average = /AVERAGE-BANDWIDTH=(\d+)/i.exec(line);
  const peak = /[^-]BANDWIDTH=(\d+)/i.exec(` ${line}`);
  const value = average?.[1] ?? peak?.[1];
  return value ? Number.parseInt(value, 10) : 0;
}

function isPlaylistUrl(url: string): boolean {
  return /\.m3u8(?:$|\?)/i.test(url);
}

/** The subset of `window` the agent needs, so tests can pass a plain object. */
export interface PageAgentTarget {
  fetch: typeof fetch;
  navigator: { sendBeacon?: (url: string, data?: unknown) => boolean };
  XMLHttpRequest?: {
    prototype: {
      open: (...args: unknown[]) => void;
      send: (...args: unknown[]) => void;
    };
  };
  postMessage(message: unknown, targetOrigin: string): void;
  addEventListener(type: string, listener: (event: unknown) => void): void;
  removeEventListener(type: string, listener: (event: unknown) => void): void;
  location?: { origin?: string };
  $R?: unknown;
  /** Only read for X's JSON request stream while the page is still being parsed. */
  document?: {
    readyState?: string;
    querySelectorAll?(selectors: string): ArrayLike<unknown>;
    addEventListener?(type: string, listener: () => void): void;
    removeEventListener?(type: string, listener: () => void): void;
  };
  MutationObserver?: new (
    callback: (records: ArrayLike<{ addedNodes: ArrayLike<unknown>; removedNodes: ArrayLike<unknown> }>) => void
  ) => {
    observe(target: unknown, options: { childList: boolean; subtree: boolean }): void;
    takeRecords?(): ArrayLike<{ addedNodes: ArrayLike<unknown>; removedNodes: ArrayLike<unknown> }>;
    disconnect(): void;
  };
}

const INITIAL_CONFIG: PageAgentConfig = {
  // Page scripts run at document_start. Default-on work must be active before the isolated world
  // finishes opening storage; persisted opt-outs replace these values during config. In
  // particular, X's first timeline response contains the direct MP4 variants and then leaves only
  // a MediaSource `blob:` URL in the DOM, so starting media capture later cannot recover it.
  blockAds: true,
  blockBeacons: false,
  captureGraphql: false,
  captureMediaMetadata: true,
  captureAdMarks: true,
  // The muted-accounts page can be the first page loaded, and its first answer comes with it.
  captureMutedAccounts: true,
  forceVideoQuality: false
};

interface AgentState {
  config: PageAgentConfig;
  peerNonce: string | undefined;
  target: PageAgentTarget;
  originalFetch: typeof fetch;
  originalSendBeacon: ((url: string, data?: unknown) => boolean) | undefined;
  originalXhrOpen: ((...args: unknown[]) => void) | undefined;
  originalXhrSend: ((...args: unknown[]) => void) | undefined;
  messageListener: (event: unknown) => void;
  sink: PageAgentSink | undefined;
  /**
   * The private control channel, once the isolated world has handed one over.
   *
   * The nonce was only ever a session correlation value, and it rides every envelope on a bus the
   * page can read -- so any page script that caught one could replay `config` to switch the
   * default-on ad guard off, or `teardown` to remove the agent outright. A transferred
   * `MessagePort` is not readable or postable from the page at all, so once one is adopted the
   * window is no longer accepted as a source of control messages.
   */
  controlPort: MessagePort | undefined;
  /**
   * The wrappers this agent installed. Teardown compares against these so it restores only what is
   * still ours -- assigning the original back over someone else's later wrapper would delete their
   * layer along with ours.
   */
  patchedFetch?: typeof fetch;
  patchedSendBeacon?: (url: string, data?: unknown) => boolean;
  patchedXhrOpen?: (...args: unknown[]) => void;
  patchedXhrSend?: (...args: unknown[]) => void;
  ssrCleanup?: () => string;
  copyCleanup?: () => string;
  earlySsrPayloads: Array<{ url: string; status: number; body: string; oversizeBytes?: number }>;
  earlySsrBytes: number;
}

/**
 * Optional direct delivery, used by the userscript build.
 *
 * The extension's agent is a separate script in a separate world and can only reach the isolated
 * world through `postMessage`. The userscript's sandbox, by contrast, already holds a live
 * reference to the page window, so it hands the agent a callback instead of assuming the sandbox
 * and the page share a `message` event target -- which is manager-specific and not worth betting
 * the feature on.
 */
export type PageAgentSink = (envelope: PageAgentEnvelope) => void;

/**
 * Tells a `hello` that arrived too late that an agent is here and already spoken for.
 *
 * Without this the refusal is silent, and the isolated world cannot tell "no page script loaded"
 * from "a page script loaded and something else is holding its channel". Both end as a three-second
 * timeout, and the first is an ordinary compatibility message while the second means Aviary's
 * default-on ad guard is under someone else's control.
 *
 * Deliberately posted on the window rather than the private port: the whole point is to reach a
 * caller that has no port. That also means a page script can forge one, which is why the isolated
 * world treats it as a *warning about* the boundary and never as a security decision -- see the
 * note on `installPageAgent`.
 */
function refuseHello(nonce: string): void {
  const target = state?.target;
  if (!target || typeof target.postMessage !== "function") {
    return;
  }
  // An opaque origin serializes as the string "null", which postMessage rejects as a target.
  const origin = target.location?.origin;
  try {
    target.postMessage(
      { channel: PAGE_CHANNEL, kind: "refused", nonce, payload: undefined },
      origin && origin !== "null" ? origin : "*"
    );
  } catch {
    // A host that will not accept the post leaves the caller on its timeout, as before.
  }
}

let state: AgentState | undefined;

/**
 * Installs the agent on `target` and returns a teardown function.
 *
 * Installation patches the request functions, but each path checks the current configuration
 * before doing work. The isolated world replaces the boot defaults by posting a `config` envelope,
 * so persisted opt-outs take effect as soon as settings finish loading.
 *
 * ## What the handshake does and does not defend
 *
 * This boundary is **not cryptographic**, and nothing here should be read as if it were. The agent
 * runs in the page's own world, so any script in that world can read its code, its state, and every
 * envelope on the window. What the design buys is narrower and worth stating exactly:
 *
 * - Once a `hello` is adopted its `MessagePort` becomes the only control surface. A page script
 *   cannot obtain a reference to a transferred port it did not receive, so replaying a captured
 *   `config` (to switch the default-on ad guard off) or a `teardown` no longer works. Before the
 *   port, the nonce rode every envelope on a bus the page could read, which made it useless as a
 *   secret.
 * - A later `hello` cannot displace a standing channel, so a script that arrives after the isolated
 *   world cannot take the agent over.
 * - A script that wins the *first* `hello` does own the agent. Nothing here prevents that: the
 *   agent has no way to authenticate its peer, and inventing one would be theatre. What it can do
 *   is refuse the real bridge audibly rather than silently, which is what `refused` is for. The
 *   practical reach is narrow -- `document_start` content scripts run before any page script, so
 *   only another extension's MAIN-world script can win that race.
 * - `refused` is itself forgeable by the page. It downgrades a diagnostic message, never a
 *   decision: the isolated world stops waiting and reports what it saw, and every control path
 *   still requires the port.
 */
export interface InstallPageAgentOptions {
  /** Pre-shared bridge session nonce for synchronous userscript sinks. */
  initialNonce?: string;
  /**
   * The build this agent belongs to. With the userscript and the extension both installed there are
   * two agents on the page, and the other one's `hello` isn't for this one: taking it would leave
   * this agent running for a build that has stopped.
   */
  build?: string;
}

export function installPageAgent(
  target: PageAgentTarget,
  sink?: PageAgentSink,
  options?: InstallPageAgentOptions
): () => void {
  if (state) {
    return () => uninstallPageAgent();
  }

  const originalFetch = target.fetch;
  const originalSendBeacon = target.navigator?.sendBeacon;
  const xhrProto = target.XMLHttpRequest?.prototype;

  const messageListener = (event: unknown): void => {
    const message = event as { data?: unknown; source?: unknown; origin?: unknown; ports?: unknown };
    if (message.source !== undefined && message.source !== target) {
      return;
    }
    const expectedOrigin = target.location?.origin;
    if (
      typeof message.origin === "string" &&
      message.origin.length > 0 &&
      message.origin !== "null" &&
      expectedOrigin &&
      message.origin !== expectedOrigin
    ) {
      return;
    }
    if (!isPageAgentEnvelope(message.data)) {
      return;
    }
    const data = message.data;
    if (data.kind === "hello") {
      const nonce = typeof data.nonce === "string" ? data.nonce : "";
      if (nonce.length < 16 || (options?.build && data.build !== options.build)) {
        return;
      }
      // A control port already stands, so this hello is either a duplicate or a squatter. Either
      // way the standing channel is the one the isolated world holds; do not let a later hello
      // replace it.
      if (state?.controlPort) {
        if (state.peerNonce !== nonce) {
          refuseHello(nonce);
        }
        return;
      }
      if (state?.peerNonce && state.peerNonce !== nonce) {
        refuseHello(nonce);
        return;
      }
      if (state) {
        state.peerNonce = nonce;
        const port = readTransferredPort(message);
        if (port) {
          adoptControlPort(port);
        }
      }
      emit("ready");
      if (state) {
        flushEarlySsrPayloads(state);
      }
      return;
    }
    // Once a private channel exists, the window is not a control surface any more.
    if (state?.controlPort) {
      return;
    }
    if (!state?.peerNonce || data.nonce !== state.peerNonce) {
      return;
    }
    handleControlEnvelope(data);
  };

  const initialNonce =
    typeof options?.initialNonce === "string" && options.initialNonce.length >= 16
      ? options.initialNonce
      : undefined;

  state = {
    config: { ...INITIAL_CONFIG },
    peerNonce: initialNonce,
    controlPort: undefined,
    target,
    originalFetch,
    originalSendBeacon,
    originalXhrOpen: xhrProto?.open,
    originalXhrSend: xhrProto?.send,
    messageListener,
    sink,
    earlySsrPayloads: [],
    earlySsrBytes: 0
  };

  const ownState = state;
  target.addEventListener("message", messageListener);
  target.fetch = makePatchedFetch(originalFetch, ownState, target.location?.origin);
  ownState.patchedFetch = target.fetch;

  if (originalSendBeacon && target.navigator) {
    target.navigator.sendBeacon = function patchedSendBeacon(url: string, data?: unknown): boolean {
      if (state !== ownState) {
        return originalSendBeacon.call(target.navigator, url, data);
      }
      try {
        const category = blockedRequestCategory(ownState.config, String(url), "POST");
        if (category) {
          emit("blocked", { url: String(url), via: "sendBeacon", at: now(), category });
          // Report success: a refused beacon must look delivered, or X's client retries it.
          return true;
        }
      } catch {
        // fall through to the original
      }
      return originalSendBeacon.call(target.navigator, url, data);
    };
    ownState.patchedSendBeacon = target.navigator.sendBeacon;
  }

  if (xhrProto && ownState.originalXhrOpen && ownState.originalXhrSend) {
    const originalOpen = ownState.originalXhrOpen;
    const originalSend = ownState.originalXhrSend;
    xhrProto.open = function patchedOpen(this: Record<string, unknown>, ...args: unknown[]): void {
      if (state === ownState) {
        try {
          this.__aviaryUrl = requestUrl(String(args[1] ?? ""), target.location?.origin);
          this.__aviaryMethod = String(args[0] ?? "GET");
        } catch {
          // a frozen XHR instance is not worth failing the request over
        }
      }
      return originalOpen.apply(this, args);
    };
    xhrProto.send = function patchedSend(this: Record<string, unknown>, ...args: unknown[]): void {
      if (state !== ownState) {
        return originalSend.apply(this, args);
      }
      try {
        const url = String(this.__aviaryUrl ?? "");
        const config = ownState.config;
        const category = blockedRequestCategory(config, url, String(this.__aviaryMethod ?? "GET"));
        if (category) {
          emit("blocked", { url, via: "xhr", at: now(), category });
          // The same answer the fetch path gives. An offline-looking failure is worse than none:
          // X's client puts a failed report back in its queue and sends it again, and counts the
          // failures as an ad blocker.
          completeAsDelivered(this);
          return;
        }
        armXhrGraphqlCapture(this, url, config);
        armXhrDeleteRateLimitCapture(this, url);
      } catch {
        // fall through to the original
      }
      return originalSend.apply(this, args);
    };
    state.patchedXhrOpen = xhrProto.open;
    state.patchedXhrSend = xhrProto.send;
  }

  ownState.copyCleanup = installCleanCopy(
    target as unknown as CopyTarget,
    () => state === ownState && ownState.config.cleanCopiedLinks === true
  );

  // Install the SSR observer last and scan pre-existing entries only after ssrCleanup is stored,
  // so a synchronous userscript sink calling uninstallPageAgent() tears down every patch cleanly.
  const ssrObserver = installSsrObserver(target, ownState);
  ownState.ssrCleanup = ssrObserver.cleanup;
  ssrObserver.scanInitial();

  return () => uninstallPageAgent();
}

/** Test seam: the configuration currently in force, or undefined when no agent is installed. */
export function readAgentConfig(): PageAgentConfig | undefined {
  return state ? { ...state.config } : undefined;
}

export function uninstallPageAgent(): void {
  if (!state) {
    return;
  }
  const current = state;
  state = undefined;

  // Close the private channel first: nothing should be able to reach a torn-down agent.
  if (current.controlPort) {
    current.controlPort.onmessage = null;
    try {
      current.controlPort.close();
    } catch {
      // a closed or neutered port is already what we wanted
    }
  }

  current.target.removeEventListener("message", current.messageListener);

  // Restore by assignment only while the current value is still the wrapper this agent installed.
  // If X's own instrumentation -- or another extension -- wrapped fetch *after* Aviary did, then
  // assigning the original back would delete that layer along with ours. In that case the honest
  // move is to leave the chain intact and make our own wrapper inert, which the config reset above
  // has already done: with no state, every hook falls through to the original it captured.
  const restore = (
    owner: Record<string, unknown> | undefined,
    key: string,
    patched: unknown,
    original: unknown
  ): string => {
    if (!owner || !original) {
      return "absent";
    }
    if (owner[key] !== patched) {
      return "wrapped-by-another";
    }
    owner[key] = original;
    return "restored";
  };

  current.earlySsrPayloads = [];
  current.earlySsrBytes = 0;

  const outcomes = {
    fetch: restore(
      current.target as unknown as Record<string, unknown>,
      "fetch",
      current.patchedFetch,
      current.originalFetch
    ),
    sendBeacon: restore(
      current.target.navigator as unknown as Record<string, unknown> | undefined,
      "sendBeacon",
      current.patchedSendBeacon,
      current.originalSendBeacon
    ),
    xhrOpen: restore(
      current.target.XMLHttpRequest?.prototype as Record<string, unknown> | undefined,
      "open",
      current.patchedXhrOpen,
      current.originalXhrOpen
    ),
    xhrSend: restore(
      current.target.XMLHttpRequest?.prototype as Record<string, unknown> | undefined,
      "send",
      current.patchedXhrSend,
      current.originalXhrSend
    ),
    copy: current.copyCleanup?.() ?? "absent",
    ssr: (() => {
      if (!current.ssrCleanup) return "absent";
      try {
        return current.ssrCleanup();
      } catch {
        return "wrapped-by-another";
      }
    })()
  };
  lastUninstallOutcomes = outcomes;
}

/**
 * What the last teardown was able to restore, so a caller can say which path was taken rather than
 * assume the page was left exactly as found.
 */
let lastUninstallOutcomes: Record<string, string> | undefined;

export function getLastUninstallOutcomes(): Record<string, string> | undefined {
  return lastUninstallOutcomes ? { ...lastUninstallOutcomes } : undefined;
}

function makePatchedFetch(
  originalFetch: typeof fetch,
  ownState: AgentState,
  baseOrigin?: string
): typeof fetch {
  return async function patchedFetch(
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> {
    if (state !== ownState) {
      return originalFetch(input, init);
    }
    let url = "";
    try {
      url = requestUrl(input, baseOrigin);
    } catch {
      return originalFetch(input, init);
    }

    const config = ownState.config;

    const blockedCategory = blockedRequestCategory(config, url, requestMethod(input, init));
    if (blockedCategory) {
      emit("blocked", { url, via: "fetch", at: now(), category: blockedCategory });
      // 204 rather than a rejection: a thrown fetch surfaces in X's own error reporting, which is
      // both noisy and itself a telemetry call.
      return new Response(null, { status: 204, statusText: "No Content" });
    }

    const response = await originalFetch(input, init);

    const deleteOp = deleteRateLimitOperation(url);
    if (deleteOp) {
      try {
        emit("rate-limit", {
          operation: deleteOp,
          status: response.status,
          remaining: parseNumericHeader(response.headers.get("x-rate-limit-remaining")),
          reset: parseNumericHeader(response.headers.get("x-rate-limit-reset")),
          at: now()
        });
      } catch {
        // Passive header observation must never interfere with X's mutation response.
      }
    }

    if (config.forceVideoQuality && isPlaylistUrl(url) && response.ok) {
      try {
        const cloned = response.clone();
        const text = await cloned.text();
        const rewritten = rewritePlaylistToBestVariant(text);
        if (rewritten) {
          emit("playlist", { url, variantsBefore: rewritten.variantsBefore, at: now() });
          const rewrittenHeaders = new Headers(response.headers);
          rewrittenHeaders.delete("content-length");
          rewrittenHeaders.delete("content-encoding");
          const synthetic = new Response(rewritten.playlist, {
            status: response.status,
            statusText: response.statusText,
            headers: rewrittenHeaders
          });
          try {
            Object.defineProperty(synthetic, "url", { value: response.url || url });
          } catch {
            // Best-effort URL preservation for HLS loaders resolving relative variant URIs.
          }
          return synthetic;
        }
      } catch {
        // a playlist we cannot rewrite is served exactly as it arrived
      }
    }

    // The export feature and the media feature share this bounded response event. Media metadata
    // is page-local too, but it needs the page world's response because the isolated world only
    // sees X's MediaSource blob after the player has consumed the direct variants.
    if (wantsGraphqlResponse(config, url)) {
      try {
        const cloned = response.clone();
        void cloned
          .text()
          .then((body) => {
            emitCapturedGraphql(url, response.status, body);
          })
          .catch(() => {
            // Aborted or unreadable response streams must never leak unhandled rejections into MAIN.
          });
      } catch {
        // capture is best-effort and must never affect the response the page receives
      }
    }

    return response;
  } as typeof fetch;
}

/**
 * Arms a one-shot observer before an XHR is sent, then reads its already-buffered response after
 * the page has finished receiving it. X currently delivers HomeTimeline through XMLHttpRequest,
 * while older builds used fetch; supporting both transports keeps direct MP4 variants available
 * after the player replaces them with a MediaSource blob.
 */
function armXhrGraphqlCapture(
  xhr: Record<string, unknown>,
  url: string,
  config: PageAgentConfig
): void {
  if (!wantsGraphqlResponse(config, url)) {
    return;
  }
  const addEventListener = xhr.addEventListener;
  if (typeof addEventListener !== "function") {
    return;
  }

  const capture = (): void => {
    try {
      const responseType = String(xhr.responseType ?? "").toLowerCase();
      let body: string | undefined;
      if (responseType === "" || responseType === "text") {
        body = typeof xhr.responseText === "string"
          ? xhr.responseText
          : typeof xhr.response === "string"
            ? xhr.response
            : undefined;
      } else if (responseType === "json") {
        body = typeof xhr.response === "string"
          ? xhr.response
          : xhr.response === undefined
            ? undefined
            : JSON.stringify(xhr.response);
      }
      if (typeof body !== "string" || body.length === 0) {
        return;
      }
      const numericStatus = Number(xhr.status);
      const status = Number.isFinite(numericStatus) ? numericStatus : 0;
      emitCapturedGraphql(url, status, body);
    } catch {
      // Reading responseText can throw for an unsupported responseType; the page still proceeds.
    }
  };

  (addEventListener as (
    type: string,
    listener: () => void,
    options?: { once: boolean }
  ) => void).call(xhr, "loadend", capture, { once: true });
}

function parseNumericHeader(raw: string | null | undefined): number | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!/^\d{1,15}$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) ? value : null;
}

function deleteRateLimitOperation(url: string): DeleteRateLimitOperation | null {
  if (
    !url.includes("DeleteTweet") &&
    !url.includes("DeleteRetweet") &&
    !url.includes("UnfavoriteTweet") &&
    !url.includes("DeleteBookmark")
  ) {
    return null;
  }
  const route = parseGraphqlRoute(url);
  if (!route || !DELETE_RATE_LIMIT_OPERATIONS.has(route.operation)) return null;
  return route.operation as DeleteRateLimitOperation;
}

function armXhrDeleteRateLimitCapture(xhr: Record<string, unknown>, url: string): void {
  const operation = deleteRateLimitOperation(url);
  if (!operation) return;
  const addEventListener = xhr.addEventListener;
  if (typeof addEventListener !== "function") return;
  const capture = (): void => {
    try {
      const numericStatus = Number(xhr.status);
      const status = Number.isSafeInteger(numericStatus) && numericStatus >= 100 && numericStatus <= 599
        ? numericStatus
        : 0;
      if (status === 0) return;
      const getHeader = xhr.getResponseHeader;
      const read = (name: string): string | null =>
        typeof getHeader === "function" ? (getHeader.call(xhr, name) as string | null) : null;
      emit("rate-limit", {
        operation,
        status,
        remaining: parseNumericHeader(read("x-rate-limit-remaining")),
        reset: parseNumericHeader(read("x-rate-limit-reset")),
        at: now()
      });
    } catch {
      // Passive header observation must never interfere with X's mutation response.
    }
  };
  (addEventListener as (
    type: string,
    listener: () => void,
    options?: { once: boolean }
  ) => void).call(xhr, "loadend", capture, { once: true });
}

function emitCapturedGraphql(
  url: string,
  status: number,
  body: string,
  precomputedOversizeBytes?: number
): void {
  const bytes = precomputedOversizeBytes ?? new TextEncoder().encode(body).byteLength;
  // A response over the cap is Aviary's own limit, not a message to distrust. It used to be sent
  // with the real (over-cap) byte count and no body, which the isolated world's validator refused
  // on the bounds check and reported as an untrusted message -- a security-shaped warning for an
  // ordinary large timeline. Say what it is instead: the payload is dropped, the size is reported
  // honestly, and `truncated` is what tells the reader this was a cap rather than a refusal.
  const oversize = precomputedOversizeBytes !== undefined || bytes > MAX_GRAPHQL_PAYLOAD_BYTES;
  emit("graphql", {
    url,
    operation: graphqlOperationName(url),
    status,
    bytes: oversize ? 0 : bytes,
    at: now(),
    body: oversize ? "" : body,
    ...(oversize ? { truncated: true, originalBytes: bytes } : {})
  });
}

const SSR_PENDING_NAME_LIMIT = 512;
const SSR_EARLY_BUFFER_LIMIT = 16;
/** Past the limits above only the fact that a response arrived is kept, for as many as can be named. */
const SSR_EARLY_RECORD_LIMIT = SSR_PENDING_NAME_LIMIT;
const SSR_INDEX_PATTERN = /^(?:0|[1-9]\d*)$/;
const SSR_OPERATION_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;
const SSR_QUERY_ID_PATTERN = /^[A-Za-z0-9_-]{1,200}$/;
const SSR_STREAM_SELECTOR = 'script[type="application/json"][data-graphql-request-stream]';
/** A whole stream script past this is not parsed at all; one answer past the payload cap still is, and is reported as truncated. */
const SSR_STREAM_TEXT_LIMIT = 8 * MAX_GRAPHQL_PAYLOAD_BYTES;

interface StreamScript {
  nodeName: string;
  textContent: string | null;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
}

function isStreamScript(node: unknown): node is StreamScript {
  if (!isRecord(node) || node.nodeName !== "SCRIPT") {
    return false;
  }
  const script = node as unknown as StreamScript;
  return (
    typeof script.getAttribute === "function" &&
    typeof script.hasAttribute === "function" &&
    script.getAttribute("type") === "application/json" &&
    script.hasAttribute("data-graphql-request-stream")
  );
}

function buildSsrGraphqlUrl(
  baseOrigin: string | undefined,
  rawKey: unknown,
  operation: string
): string {
  let apiHost = "api.x.com";
  if (baseOrigin) {
    try {
      const host = new URL(baseOrigin).hostname.toLowerCase();
      if (host === "twitter.com" || host.endsWith(".twitter.com")) {
        apiHost = "api.twitter.com";
      }
    } catch {
      // Keep api.x.com default when origin is unavailable or opaque.
    }
  }
  const keyPrefix = typeof rawKey === "string" ? (rawKey.split("{")[0] ?? "") : "";
  const queryId = SSR_QUERY_ID_PATTERN.test(keyPrefix) ? keyPrefix : "ssr";
  return `https://${apiHost}/graphql/${queryId}/${operation}`;
}

function flushEarlySsrPayloads(ownState: AgentState): void {
  if (state !== ownState || ownState.earlySsrPayloads.length === 0) {
    return;
  }
  const pending = ownState.earlySsrPayloads.splice(0);
  ownState.earlySsrBytes = 0;
  for (const item of pending) {
    if (!wantsGraphqlResponse(ownState.config, item.url)) {
      continue;
    }
    emitCapturedGraphql(item.url, item.status, item.body, item.oversizeBytes);
  }
}

/**
 * Passively observes X's December 2026 TanStack Router streaming SSR payloads on `window.$R.tsr`.
 *
 * The rewritten web app embeds the initial page's GraphQL responses directly in HTML script chunks
 * assigned by index onto `$R.tsr` (`kind: 0` Started with `name`, `kind: 1` Completed with
 * `result.kind === 0` and JSON string `result.value`) instead of issuing a client-side `fetch` or
 * `XHR`. Observing those messages read-only recovers initial-load video variants, bookmarks, and
 * passive captures without mutating X's router state, and uninstalling puts the page's own array
 * and descriptors back.
 */
function installSsrObserver(
  target: PageAgentTarget,
  ownState: AgentState
): { scanInitial: () => void; cleanup: () => string } {
  const pendingNames = new Map<number, string>();
  const observedMessages = new WeakSet<object>();
  const viewByRaw = new WeakMap<object, object>();
  const rawByView = new WeakMap<object, object>();
  const wrappedRoots = new WeakSet<object>();
  const tsrRestorers: Array<() => boolean> = [];

  // The router stream and X's JSON request stream number their requests separately.
  const observeMessage = (msg: unknown, names: Map<number, string> = pendingNames): void => {
    if (state !== ownState || !isRecord(msg) || observedMessages.has(msg)) {
      return;
    }
    // Every value the serializer writes comes through here, so look before remembering it.
    const requestId = msg.requestId;
    if (typeof requestId !== "number" || !Number.isSafeInteger(requestId)) {
      return;
    }
    observedMessages.add(msg);
    if (msg.kind === 0) {
      const name = typeof msg.name === "string" ? msg.name.trim() : "";
      if (!SSR_OPERATION_PATTERN.test(name)) {
        return;
      }
      if (names.size >= SSR_PENDING_NAME_LIMIT) {
        const oldest = names.keys().next().value;
        if (oldest !== undefined) {
          names.delete(oldest);
        }
      }
      names.set(requestId, name);
      return;
    }
    if (msg.kind !== 1) {
      return;
    }
    const operation = names.get(requestId);
    names.delete(requestId);
    if (!operation || !isRecord(msg.result) || msg.result.kind !== 0) {
      return;
    }
    // The router stream carries the answer as JSON text; the request stream as the parsed object.
    const value = msg.result.value;
    let body = "";
    if (typeof value === "string") {
      body = value;
    } else if (isRecord(value)) {
      try {
        body = JSON.stringify(value);
      } catch {
        return;
      }
    }
    if (body.length === 0) {
      return;
    }
    if (!wantsResponses(ownState.config, operation)) {
      return;
    }
    const url = buildSsrGraphqlUrl(target.location?.origin, msg.key, operation);
    // In extension builds, SSR chunks can stream at document_start before the isolated world
    // completes `hello` and transfers its MessagePort. Buffer a small bounded set until `hello`
    // arrives so initial-load metadata is delivered over the private port rather than dropped.
    if (ownState.peerNonce === undefined && !ownState.sink) {
      const byteLength = new TextEncoder().encode(body).byteLength;
      if (ownState.earlySsrPayloads.length >= SSR_EARLY_RECORD_LIMIT) {
        return;
      }
      if (
        ownState.earlySsrPayloads.length < SSR_EARLY_BUFFER_LIMIT &&
        ownState.earlySsrBytes + byteLength <= MAX_GRAPHQL_PAYLOAD_BYTES
      ) {
        ownState.earlySsrPayloads.push({ url, status: 200, body });
        ownState.earlySsrBytes += byteLength;
      } else {
        // No room for the body. Say so rather than drop it in silence, so capture can count it.
        ownState.earlySsrPayloads.push({ url, status: 200, body: "", oversizeBytes: byteLength });
      }
      return;
    }
    emitCapturedGraphql(url, 200, body);
  };

  /**
   * The object the page gets back from `$R.tsr`: its own array, with writes observed on the way in.
   *
   * The serializer assigns each value to the next index (`$R[9]={kind:0,...}`) and never calls
   * `push`, so wrapping a method sees nothing. Every write lands on the page's array first and
   * unchanged. One wrapper per array keeps `$R.tsr === $R.tsr` true for the page.
   */
  const observedView = (value: unknown): unknown => {
    if (!value || typeof value !== "object" || rawByView.has(value)) {
      return value;
    }
    const existing = viewByRaw.get(value);
    if (existing) {
      return existing;
    }
    const view: object = new Proxy(value, {
      set(raw, key, next, receiver) {
        const written = Reflect.set(raw, key, next, receiver === view ? raw : receiver);
        if (written && state === ownState && typeof key === "string" && SSR_INDEX_PATTERN.test(key)) {
          try {
            observeMessage(next);
          } catch {
            // Never interrupt X's SSR stream.
          }
        }
        return written;
      }
    });
    viewByRaw.set(value, view);
    rawByView.set(view, value);
    return view;
  };

  const rawOf = (value: unknown): unknown =>
    value && typeof value === "object" ? rawByView.get(value) ?? value : value;

  /** Reads what is already on the page's array. Each message is reported once, however often it's seen. */
  const scanTsr = (value: unknown): void => {
    if (!Array.isArray(value)) {
      return;
    }
    for (const item of value) {
      if (state !== ownState) {
        return;
      }
      try {
        observeMessage(item);
      } catch {
        // Never interrupt X's SSR stream on an unexpected item shape.
      }
    }
  };

  const attachRoot = (rootValue: unknown, deferScan = false): void => {
    if (!isRecord(rootValue) || wrappedRoots.has(rootValue)) {
      return;
    }
    wrappedRoots.add(rootValue);

    const origDesc = Object.getOwnPropertyDescriptor(rootValue, "tsr");
    let currentTsr: unknown = rootValue.tsr;
    if (!deferScan) {
      scanTsr(currentTsr);
    }
    if (origDesc && (origDesc.configurable === false || (!origDesc.get && !origDesc.set && origDesc.writable === false))) {
      return;
    }
    const getter = (): unknown => observedView(origDesc?.get ? origDesc.get.call(rootValue) : currentTsr);
    const setter = (value: unknown): void => {
      // `$R.tsr = $R.tsr || []` hands the wrapper straight back.
      const next = rawOf(value);
      if (origDesc?.set) {
        origDesc.set.call(rootValue, next);
        currentTsr = origDesc.get ? origDesc.get.call(rootValue) : next;
      } else {
        currentTsr = next;
      }
      if (state === ownState) {
        scanTsr(currentTsr);
      }
    };
    try {
      Object.defineProperty(rootValue, "tsr", {
        configurable: true,
        enumerable: origDesc ? origDesc.enumerable !== false : true,
        get: getter,
        set: setter
      });
      tsrRestorers.push(() => {
        const live = Object.getOwnPropertyDescriptor(rootValue, "tsr");
        if (!live) {
          // The router deletes its stream once the page has started. Nothing left to put back.
          return true;
        }
        if (live.get !== getter || live.set !== setter) {
          return false;
        }
        if (!origDesc && currentTsr === undefined) {
          delete rootValue.tsr;
        } else if (origDesc && (origDesc.get || origDesc.set)) {
          Object.defineProperty(rootValue, "tsr", origDesc);
        } else {
          Object.defineProperty(rootValue, "tsr", {
            configurable: true,
            enumerable: origDesc ? origDesc.enumerable !== false : true,
            writable: origDesc ? origDesc.writable !== false : true,
            value: currentTsr
          });
        }
        return true;
      });
    } catch {
      // Non-extensible root object: already observed any existing tsr entries above.
    }
  };

  /**
   * X's JSON request stream: `<script type="application/json" data-graphql-request-stream>` arrays
   * of the same `kind: 0` / `kind: 1` messages, with each answer as an object. A start and its
   * answer can sit in different scripts, and an inline script removes each one right after it is
   * parsed. A script is read once its text parses: when it is added if it already does, otherwise
   * when X removes it, by which time all of its text has arrived. Only watched while the document
   * is still loading; client-side navigations fetch their data.
   */
  const streamNames = new Map<number, string>();
  const readStreamScripts = new WeakSet<object>();
  const doc = target.document;
  let streamObserver: InstanceType<NonNullable<PageAgentTarget["MutationObserver"]>> | undefined;
  let streamDone: (() => void) | undefined;

  const readStreamScript = (node: unknown): void => {
    if (state !== ownState || !isStreamScript(node) || readStreamScripts.has(node)) {
      return;
    }
    const text = node.textContent;
    if (typeof text !== "string" || text.length === 0 || text.length > SSR_STREAM_TEXT_LIMIT) {
      return;
    }
    let entries: unknown;
    try {
      entries = JSON.parse(text);
    } catch {
      // Still arriving. It is read again when X removes it.
      return;
    }
    readStreamScripts.add(node);
    if (!Array.isArray(entries)) {
      return;
    }
    for (const entry of entries) {
      if (state !== ownState) {
        return;
      }
      try {
        observeMessage(entry, streamNames);
      } catch {
        // Never interrupt the page on an unexpected entry shape.
      }
    }
  };

  const readStreamRecords = (
    records: ArrayLike<{ addedNodes: ArrayLike<unknown>; removedNodes: ArrayLike<unknown> }>
  ): void => {
    for (const record of Array.from(records)) {
      for (const node of Array.from(record.addedNodes)) readStreamScript(node);
      for (const node of Array.from(record.removedNodes)) readStreamScript(node);
    }
  };

  const scanStreamScripts = (): void => {
    try {
      const found = doc?.querySelectorAll?.(SSR_STREAM_SELECTOR);
      if (found) {
        for (const node of Array.from(found)) readStreamScript(node);
      }
    } catch {
      // A page stand-in without selectors: nothing to read.
    }
  };

  const stopStream = (deliverPending: boolean): void => {
    const observer = streamObserver;
    streamObserver = undefined;
    if (observer) {
      try {
        const pending = deliverPending ? observer.takeRecords?.() : undefined;
        if (pending) readStreamRecords(pending);
      } catch {
        // Nothing left to deliver.
      }
      observer.disconnect();
    }
    if (streamDone) {
      doc?.removeEventListener?.("DOMContentLoaded", streamDone);
      streamDone = undefined;
    }
  };

  const StreamObserver = target.MutationObserver;
  if (doc && typeof StreamObserver === "function" && doc.readyState === "loading") {
    try {
      const observer = new StreamObserver((records) => {
        try {
          readStreamRecords(records);
        } catch {
          // Never interrupt the page's own parsing.
        }
      });
      observer.observe(doc, { childList: true, subtree: true });
      streamObserver = observer;
      streamDone = () => {
        stopStream(true);
        scanStreamScripts();
      };
      doc.addEventListener?.("DOMContentLoaded", streamDone);
    } catch {
      stopStream(false);
    }
  }

  const targetObj = target as unknown as Record<string, unknown>;
  const rootDesc = Object.getOwnPropertyDescriptor(targetObj, "$R");
  let currentRoot: unknown = targetObj.$R;
  if (currentRoot !== undefined) {
    attachRoot(currentRoot, true);
  }
  let rootAccessorInstalled = false;
  const rootGetter = (): unknown => (rootDesc?.get ? rootDesc.get.call(targetObj) : currentRoot);
  const rootSetter = (next: unknown): void => {
    if (rootDesc?.set) {
      rootDesc.set.call(targetObj, next);
      currentRoot = rootDesc.get ? rootDesc.get.call(targetObj) : next;
    } else {
      currentRoot = next;
    }
    if (state === ownState) {
      attachRoot(currentRoot);
    }
  };
  if (
    !rootDesc ||
    (rootDesc.configurable !== false && (Boolean(rootDesc.get || rootDesc.set) || rootDesc.writable !== false))
  ) {
    try {
      Object.defineProperty(targetObj, "$R", {
        configurable: true,
        enumerable: rootDesc ? rootDesc.enumerable !== false : true,
        get: rootGetter,
        set: rootSetter
      });
      rootAccessorInstalled = true;
    } catch {
      // Non-extensible window stand-in: best-effort only.
    }
  }

  return {
    scanInitial() {
      scanStreamScripts();
      if (state !== ownState || !isRecord(currentRoot)) {
        return;
      }
      scanTsr(rawOf(currentRoot.tsr));
    },
    cleanup() {
      stopStream(false);
      streamNames.clear();
      pendingNames.clear();
      let wrappedByAnother = false;
      for (const restoreTsr of tsrRestorers) {
        try {
          if (!restoreTsr()) {
            wrappedByAnother = true;
          }
        } catch {
          wrappedByAnother = true;
        }
      }
      if (rootAccessorInstalled) {
        try {
          const live = Object.getOwnPropertyDescriptor(targetObj, "$R");
          if (live && live.get === rootGetter && live.set === rootSetter) {
            if (!rootDesc && currentRoot === undefined) {
              delete targetObj.$R;
            } else if (rootDesc && (rootDesc.get || rootDesc.set)) {
              Object.defineProperty(targetObj, "$R", rootDesc);
            } else {
              Object.defineProperty(targetObj, "$R", {
                configurable: true,
                enumerable: rootDesc ? rootDesc.enumerable !== false : true,
                writable: rootDesc ? rootDesc.writable !== false : true,
                value: currentRoot
              });
            }
          } else {
            wrappedByAnother = true;
          }
        } catch {
          wrappedByAnother = true;
        }
      }
      return wrappedByAnother ? "wrapped-by-another" : "restored";
    }
  };
}

function requestUrl(input: RequestInfo | URL, baseOrigin?: string): string {
  let raw = "";
  if (typeof input === "string") {
    raw = input;
  } else if (input instanceof URL) {
    raw = input.href;
  } else {
    raw = (input as Request).url ?? "";
  }
  try {
    return new URL(raw, baseOrigin ?? "https://x.com").href;
  } catch {
    return raw;
  }
}

function parseGraphqlRoute(
  rawUrl: string,
  expectedOrigin?: string
): { href: string; operation: string } | null {
  if (typeof rawUrl !== "string" || rawUrl.length === 0 || rawUrl.length > 4096) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(rawUrl, expectedOrigin ?? "https://x.com");
  } catch {
    return null;
  }
  const hostname = url.hostname.toLowerCase();
  const onApiHost = X_API_HOSTNAMES.has(hostname);
  if (url.protocol !== "https:" || (!X_GRAPHQL_HOSTNAMES.has(hostname) && !onApiHost) || (onApiHost && url.port !== "")) {
    return null;
  }
  if (expectedOrigin) {
    try {
      const origin = new URL(expectedOrigin);
      if (origin.protocol !== "https:") {
        return null;
      }
      const site = hostname.slice("api.".length);
      const pageHost = origin.hostname.toLowerCase();
      const sameSite = onApiHost
        ? origin.port === "" && (pageHost === site || pageHost.endsWith(`.${site}`))
        : url.origin === origin.origin;
      if (!sameSite) {
        return null;
      }
    } catch {
      return null;
    }
  }
  const match = (onApiHost ? API_GRAPHQL_PATH_PATTERN : GRAPHQL_PATH_PATTERN).exec(url.pathname);
  if (!match || url.hash) {
    return null;
  }
  return { href: url.href, operation: match[2] ?? "" };
}

/** Five features read every response X sends. Any one of them is reason enough to pass them on. */
function wantsEveryResponse(config: PageAgentConfig): boolean {
  return (
    config.captureGraphql ||
    config.captureMediaMetadata ||
    config.captureViewCounts === true ||
    config.captureAdMarks === true ||
    config.captureRelationships === true
  );
}

/** The muted-accounts export wants one operation, so alone it costs nothing on any other response. */
function wantsResponses(config: PageAgentConfig, operation: string): boolean {
  return wantsEveryResponse(config) || (config.captureMutedAccounts === true && operation === MUTED_ACCOUNTS_OPERATION);
}

function wantsGraphqlResponse(config: PageAgentConfig, url: string): boolean {
  // Before the URL is parsed, so a page that only keeps muted accounts pays a substring check per request.
  if (!wantsEveryResponse(config) && (config.captureMutedAccounts !== true || !url.includes(MUTED_ACCOUNTS_OPERATION))) {
    return false;
  }
  const route = parseGraphqlRoute(url);
  return route !== null && wantsResponses(config, route.operation);
}

function normalizeConfig(payload: unknown): PageAgentConfig {
  const value = (payload ?? {}) as Partial<PageAgentConfig>;
  return {
    blockAds: value.blockAds === true,
    blockBeacons: value.blockBeacons === true,
    captureGraphql: value.captureGraphql === true,
    captureMediaMetadata: value.captureMediaMetadata === true,
    captureViewCounts: value.captureViewCounts === true,
    captureAdMarks: value.captureAdMarks === true,
    captureRelationships: value.captureRelationships === true,
    captureMutedAccounts: value.captureMutedAccounts === true,
    cleanCopiedLinks: value.cleanCopiedLinks === true,
    forceVideoQuality: value.forceVideoQuality === true
  };
}

function requestMethod(input: RequestInfo | URL, init: RequestInit | undefined): string {
  const own = typeof input === "object" && "method" in input ? input.method : undefined;
  return String(init?.method ?? own ?? "GET");
}

function blockedRequestCategory(
  config: PageAgentConfig,
  url: string,
  method: string
): "ad" | "analytics" | null {
  if (config.blockAds && isAdRequestUrl(url)) {
    return "ad";
  }
  if (config.blockBeacons && isTelemetryUrl(url, method)) {
    return "analytics";
  }
  return null;
}

/** Applies a control envelope that arrived over a channel we trust. */
function handleControlEnvelope(data: PageAgentEnvelope): void {
  if (data.kind === "config") {
    if (state) {
      state.config = normalizeConfig(data.payload);
    }
    return;
  }
  if (data.kind === "teardown") {
    uninstallPageAgent();
  }
}

/** The port the isolated world transferred with its hello, if the host supports transferables. */
function readTransferredPort(message: { ports?: unknown }): MessagePort | undefined {
  const ports = message.ports;
  if (!Array.isArray(ports) && !(ports && typeof (ports as ArrayLike<unknown>).length === "number")) {
    return undefined;
  }
  const first = (ports as ArrayLike<unknown>)[0];
  return first && typeof (first as MessagePort).postMessage === "function"
    ? (first as MessagePort)
    : undefined;
}

function adoptControlPort(port: MessagePort): void {
  if (!state) {
    return;
  }
  state.controlPort = port;
  port.onmessage = (event: MessageEvent): void => {
    if (isPageAgentEnvelope(event.data)) {
      handleControlEnvelope(event.data);
    }
  };
  port.start?.();
}

function emit(kind: PageAgentKind, payload?: unknown): void {
  if (!state) {
    return;
  }
  try {
    const envelope: PageAgentEnvelope = {
      channel: PAGE_CHANNEL,
      kind,
      ...(state.peerNonce === undefined ? {} : { nonce: state.peerNonce }),
      payload
    };
    // Prefer the private channel: an observer on the page window learns nothing from traffic that
    // never goes there.
    if (state.controlPort) {
      state.controlPort.postMessage(envelope);
      return;
    }
    if (state.sink) {
      state.sink(envelope);
      return;
    }
    state.target.postMessage(envelope, state.target.location?.origin ?? "*");
  } catch {
    // a page that has torn down its own window is not an Aviary failure
  }
}

function now(): string {
  return new Date().toISOString();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
