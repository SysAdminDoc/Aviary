import {
  MAX_GRAPHQL_PAYLOAD_BYTES,
  PAGE_CHANNEL,
  installPageAgent,
  isPageAgentEnvelope,
  sanitizeCapturedGraphqlPayload,
  sanitizeDeleteRateLimitPayload,
  type DeleteRateLimitPayload,
  type PageAgentConfig,
  type PageAgentEnvelope,
  type PageAgentKind,
  type PageAgentTarget,
  type SanitizedCapturedGraphqlPayload
} from "../page/page-agent.ts";
import {
  extractMediaMetadata,
  mediaMetadataIdentity,
  mergeMediaMetadata,
  type CapturedMediaMetadata
} from "./media-metadata.ts";
import type { Diagnostics } from "./diagnostics.ts";
import { extractAdMarks, type AdPlacement } from "./ad-marks.ts";
import { extractViewCounts } from "./view-counts.ts";
import { extractRelationships, extractUserIds, type Relationship } from "./relationships.ts";
import { extractMutedAccounts, type MutedAccountRow } from "./muted-accounts.ts";

/**
 * The isolated-world half of the page bridge.
 *
 * Reaching the page's own `fetch` takes a different route per artifact, and the two are not
 * interchangeable:
 *
 *   - extension: `page.js` is declared in the manifest with `"world": "MAIN"`, so the browser has
 *     already run it by the time we get here. We handshake over `postMessage` and wait for `ready`.
 *   - userscript: `unsafeWindow` is a live reference to the page's window, so we install the agent
 *     ourselves and take delivery through a direct callback.
 *
 * When neither route is available -- an old userscript manager, a `@grant`-less install, a browser
 * that ignores `world` -- `status` stays `"unavailable"` and every dependent feature says so out
 * loud. That matters more here than usual: the three features this bridge exists to serve were
 * each, at some point, shipped in a state where they reported success while doing nothing.
 */

export type PageScopeStatus = "unavailable" | "connecting" | "connected";

/**
 * Why page scope is unavailable, as a code rather than a sentence.
 *
 * The platform layer has no locale and no access to `t()`, so a sentence built here would render
 * in English in every translated build. The Control Center owns the wording.
 */
export type PageScopeReason =
  | ""
  | "no-page-scope"
  | "agent-absent"
  /** An agent is present and already bound to a channel this bridge does not hold. */
  | "agent-taken"
  | "torn-down";

export type PageEventHandler = (payload: unknown) => void;
export type PageMediaMetadataHandler = (payload: CapturedMediaMetadata) => void;
export type PageMutedAccountsHandler = (rows: readonly MutedAccountRow[]) => void;
export type PageDeleteRateLimitHandler = (payload: DeleteRateLimitPayload) => void;

/**
 * The early page agent can observe a response before feature initialization finishes. Keep only
 * extracted media fields, never a response body, and make the limits visible for diagnostics and
 * tests. A normal first paint uses a handful of records; the larger cap absorbs a burst without
 * becoming a session-sized cache.
 */
export const MEDIA_METADATA_REPLAY_RECORD_LIMIT = 64;
export const MEDIA_METADATA_REPLAY_BYTE_LIMIT = 256_000;
export const MEDIA_METADATA_REPLAY_OVERFLOW_CODE = "media-metadata-replay-overflow";

/**
 * X writes the first posts into the page itself, so they arrive before any feature has started. The
 * bridge holds the first few responses for whoever listens first, then never again. They stay in
 * memory only, and go as soon as the saved settings say capture is off.
 */
export const EARLY_RESPONSE_LIMIT = 16;
export const EARLY_RESPONSE_BYTE_LIMIT = 4 * MAX_GRAPHQL_PAYLOAD_BYTES;
export const EARLY_RESPONSE_OVERFLOW_CODE = "early-response-overflow";

/** Enough for a long scroll. Past it the posts seen longest ago lose their number first. */
export const VIEW_COUNT_LIMIT = 4_000;

/** The same for which posts were ads. */
export const AD_MARK_LIMIT = 4_000;

/** The same for who follows whom, by author handle. */
export const RELATIONSHIP_LIMIT = 4_000;

/**
 * Pages of X's muted-accounts list read before anyone is there to keep them. Opening that page
 * straight from the address bar answers before the features start; past this it's a scroll's
 * worth nobody took, and the next scroll brings them again.
 */
export const MUTED_ACCOUNT_PAGE_HOLD_LIMIT = 8;

export interface PageBridge {
  status(): PageScopeStatus;
  reason(): PageScopeReason;
  /** `provisional` marks the defaults used until the saved settings have been read. */
  configure(config: PageAgentConfig, options?: { provisional?: boolean }): void;
  on(kind: PageAgentKind, handler: PageEventHandler): void;
  /**
   * Drops a handler registered with {@link on}.
   *
   * Features subscribe in `init` and are re-initialized by `registry.resume`, which the bisect
   * search does on every round. Without this, each round left another live closure behind and one
   * page event was processed once per accumulated handler.
   */
  off(kind: PageAgentKind, handler: PageEventHandler): void;
  /** Subscribe to media-only observations and replay the bounded startup queue once. */
  onMediaMetadata(handler: PageMediaMetadataHandler): void;
  offMediaMetadata(handler: PageMediaMetadataHandler): void;
  /** The view count X last sent for a post, or undefined when it hasn't sent one. */
  viewCount(postId: string): number | undefined;
  /** Called after new view counts arrive. Says nothing about which posts they belong to. */
  onViewCounts(handler: () => void): void;
  offViewCounts(handler: () => void): void;
  /** Whether an author follows the viewer, by lowercase handle, or undefined when X hasn't said. */
  relationship(handle: string): Relationship | undefined;
  /** Passively observed digit-only X user rest_id string for a lowercase handle, if seen. */
  userId(handle: string): string | undefined;
  /** Called after a response changes who follows whom. Says nothing about which accounts. */
  onRelationships(handler: () => void): void;
  offRelationships(handler: () => void): void;
  /**
   * Called with each page of X's own muted-accounts list: the accounts' ids, handles and names,
   * nothing else. Pages that came before the first handler are handed to it once.
   */
  onMutedAccounts(handler: PageMutedAccountsHandler): void;
  offMutedAccounts(handler: PageMutedAccountsHandler): void;
  /** How X placed a post, or undefined when it has never sent it as an ad. */
  adPlacement(postId: string): AdPlacement | undefined;
  /** Called as soon as a response changes how any post was placed. Says nothing about which. */
  onAdMarks(handler: () => void): void;
  offAdMarks(handler: () => void): void;
  /** Passively observed rate-limit headers from X delete mutations. */
  onDeleteRateLimit(handler: PageDeleteRateLimitHandler): void;
  offDeleteRateLimit(handler: PageDeleteRateLimitHandler): void;
  destroy(): void;
}

/** How long the extension build waits for `page.js` to answer before declaring it absent. */
const HANDSHAKE_TIMEOUT_MS = 3000;

declare const unsafeWindow: (Window & typeof globalThis) | undefined;

/**
 * Returns the page's window when the sandbox can genuinely reach it.
 *
 * The identity check is the whole point: managers that do not grant page scope define
 * `unsafeWindow` as an alias of the sandbox's own `window`, and patching that would produce a
 * feature that installs cleanly, reports itself healthy, and never sees a single request.
 */
function pageWindowFromSandbox(): PageAgentTarget | undefined {
  try {
    if (typeof unsafeWindow === "undefined" || !unsafeWindow) {
      return undefined;
    }
    if ((unsafeWindow as unknown) === (globalThis as unknown)) {
      return undefined;
    }
    if (typeof unsafeWindow.fetch !== "function") {
      return undefined;
    }
    return unsafeWindow as unknown as PageAgentTarget;
  } catch {
    return undefined;
  }
}


/**
 * A control channel the page cannot observe or write to.
 *
 * The handshake still starts on the window, because that is the only place the page-world agent can
 * be reached from -- but the `hello` carries a transferred `MessagePort`, and everything after it
 * travels over that port. A `MessagePort` is not readable from the page and cannot be posted to
 * without the reference, so the nonce stops being load-bearing: catching an envelope no longer lets
 * a page script replay `config` to switch the default-on ad guard off, or `teardown` to remove the
 * agent. Hosts without transferables fall back to the window, which is what shipped before.
 */
interface ControlChannel {
  port: MessagePort;
  transfer: MessagePort;
  post(envelope: PageAgentEnvelope): void;
  close(): void;
}

function openControlChannel(onMessage: (value: unknown) => void): ControlChannel | undefined {
  const Channel = (globalThis as { MessageChannel?: typeof MessageChannel }).MessageChannel;
  if (typeof Channel !== "function") {
    return undefined;
  }
  let channel: MessageChannel;
  try {
    channel = new Channel();
  } catch {
    return undefined;
  }
  channel.port1.onmessage = (event: MessageEvent) => {
    onMessage(event.data);
  };
  channel.port1.start?.();
  return {
    port: channel.port1,
    transfer: channel.port2,
    post(envelope) {
      try {
        channel.port1.postMessage(envelope);
      } catch {
        // handled by the ready-timeout path
      }
    },
    close() {
      channel.port1.onmessage = null;
      try {
        channel.port1.close();
      } catch {
        // already neutered
      }
    }
  };
}

export function createPageBridge(options: {
  source: "userscript" | "extension";
  diagnostics: Diagnostics;
}): PageBridge {
  const handlers = new Map<PageAgentKind, Set<PageEventHandler>>();
  const mediaMetadataHandlers = new Set<PageMediaMetadataHandler>();
  const mediaMetadataReplay = new Map<string, { metadata: CapturedMediaMetadata; bytes: number }>();
  let mediaMetadataReplayBytes = 0;
  let mediaMetadataReplayOverflowReported = false;
  const sessionNonce = createSessionNonce();
  let status: PageScopeStatus = "connecting";
  let reason: PageScopeReason = "";
  let lastConfig: PageAgentConfig | undefined;
  let uninstallAgent: (() => void) | undefined;
  let controlChannel: ControlChannel | undefined;
  let windowListener: ((event: MessageEvent) => void) | undefined;
  let handshakeTimer: ReturnType<typeof setTimeout> | undefined;
  let lastRejectedAt = 0;
  let mediaMetadataCaptureEnabled = true;
  /** Undefined once a listener has taken them, or the saved settings turned capture off. */
  let earlyResponses: SanitizedCapturedGraphqlPayload[] | undefined = [];
  let earlyResponseBytes = 0;
  let earlyResponsesDropped = 0;

  /** Undefined until the saved settings say whether anyone wants them. */
  let viewCountsWanted: boolean | undefined;
  const viewCounts = new Map<string, number>();
  const viewCountHandlers = new Set<() => void>();

  let relationshipsWanted: boolean | undefined;
  const relationships = new Map<string, Relationship>();
  const relationshipHandlers = new Set<() => void>();
  const userIds = new Map<string, string>();

  /** Undefined until the saved settings say whether anyone wants them. */
  let mutedAccountsWanted: boolean | undefined;
  const heldMutedAccountPages: MutedAccountRow[][] = [];
  const mutedAccountHandlers = new Set<PageMutedAccountsHandler>();

  let adMarksWanted = false;
  const adMarks = new Map<string, { ad: boolean; ordinary: boolean }>();
  const adMarkHandlers = new Set<() => void>();
  const deleteRateLimitHandlers = new Set<PageDeleteRateLimitHandler>();

  function noteAdMarks(payloads: readonly unknown[]): void {
    let changed = false;
    for (const payload of payloads) {
      for (const [id, ad] of extractAdMarks(payload)) {
        const known = adMarks.get(id);
        const next = { ad: ad || known?.ad === true, ordinary: !ad || known?.ordinary === true };
        // An ordinary post nobody has seen as an ad changes nothing on the page.
        changed ||= next.ad && (known?.ad !== next.ad || known.ordinary !== next.ordinary);
        adMarks.delete(id);
        adMarks.set(id, next);
      }
    }
    for (const id of adMarks.keys()) {
      if (adMarks.size <= AD_MARK_LIMIT) break;
      adMarks.delete(id);
    }
    if (!changed) return;
    for (const handler of adMarkHandlers) {
      try {
        handler();
      } catch (error) {
        options.diagnostics.error("Page bridge ad mark handler failed", {
          message: error instanceof Error ? error.message : String(error)
        });
      }
    }
  }

  function setAdMarksWanted(next: boolean): void {
    if (!next) {
      adMarks.clear();
    }
    adMarksWanted = next;
  }

  function noteViewCounts(payloads: readonly unknown[]): void {
    let noted = 0;
    for (const payload of payloads) {
      for (const [id, count] of extractViewCounts(payload)) {
        // Re-inserting keeps the newest at the end, so trimming takes the oldest.
        viewCounts.delete(id);
        viewCounts.set(id, count);
        noted += 1;
      }
    }
    for (const id of viewCounts.keys()) {
      if (viewCounts.size <= VIEW_COUNT_LIMIT) break;
      viewCounts.delete(id);
    }
    if (noted === 0) return;
    for (const handler of viewCountHandlers) {
      try {
        handler();
      } catch (error) {
        options.diagnostics.error("Page bridge view count handler failed", {
          message: error instanceof Error ? error.message : String(error)
        });
      }
    }
  }

  function setViewCountsWanted(next: boolean): void {
    if (next && viewCountsWanted === undefined && earlyResponses) {
      noteViewCounts(earlyResponses);
    }
    if (!next) {
      viewCounts.clear();
    }
    viewCountsWanted = next;
  }

  function noteUserIds(payloads: readonly unknown[]): void {
    for (const payload of payloads) {
      for (const [handle, id] of extractUserIds(payload)) {
        userIds.delete(handle);
        userIds.set(handle, id);
      }
    }
    for (const handle of userIds.keys()) {
      if (userIds.size <= RELATIONSHIP_LIMIT) break;
      userIds.delete(handle);
    }
  }

  function noteRelationships(payloads: readonly unknown[]): void {
    let changed = false;
    for (const payload of payloads) {
      for (const [handle, next] of extractRelationships(payload)) {
        const known = relationships.get(handle);
        changed ||= known?.followsYou !== next.followsYou || known.youFollow !== next.youFollow;
        relationships.delete(handle);
        relationships.set(handle, next);
      }
    }
    for (const handle of relationships.keys()) {
      if (relationships.size <= RELATIONSHIP_LIMIT) break;
      relationships.delete(handle);
    }
    if (!changed) return;
    for (const handler of relationshipHandlers) {
      try {
        handler();
      } catch (error) {
        options.diagnostics.error("Page bridge relationship handler failed", {
          message: error instanceof Error ? error.message : String(error)
        });
      }
    }
  }

  function setRelationshipsWanted(next: boolean): void {
    if (next && relationshipsWanted === undefined && earlyResponses) {
      noteRelationships(earlyResponses);
    }
    if (!next) {
      relationships.clear();
    }
    relationshipsWanted = next;
  }

  function noteMutedAccounts(payload: SanitizedCapturedGraphqlPayload): void {
    if (mutedAccountsWanted === false) return;
    // Reads nothing from any other operation's response.
    const rows = extractMutedAccounts(payload);
    if (rows.length === 0) return;
    if (heldMutedAccountPages.length < MUTED_ACCOUNT_PAGE_HOLD_LIMIT) {
      heldMutedAccountPages.push(rows);
    }
    deliverMutedAccounts();
  }

  function deliverMutedAccounts(): void {
    if (mutedAccountsWanted !== true || mutedAccountHandlers.size === 0) return;
    const pages = heldMutedAccountPages.splice(0);
    for (const rows of pages) {
      for (const handler of mutedAccountHandlers) {
        try {
          handler(rows);
        } catch (error) {
          options.diagnostics.error("Page bridge muted accounts handler failed", {
            message: error instanceof Error ? error.message : String(error)
          });
        }
      }
    }
  }

  function setMutedAccountsWanted(next: boolean): void {
    mutedAccountsWanted = next;
    if (!next) {
      heldMutedAccountPages.length = 0;
      return;
    }
    deliverMutedAccounts();
  }

  function holdEarlyResponse(payload: SanitizedCapturedGraphqlPayload): void {
    if (!earlyResponses) {
      return;
    }
    if (
      earlyResponses.length >= EARLY_RESPONSE_LIMIT ||
      earlyResponseBytes + payload.bytes > EARLY_RESPONSE_BYTE_LIMIT
    ) {
      earlyResponsesDropped += 1;
      return;
    }
    earlyResponses.push(payload);
    earlyResponseBytes += payload.bytes;
  }

  function takeEarlyResponses(): SanitizedCapturedGraphqlPayload[] {
    const held = earlyResponses ?? [];
    const dropped = earlyResponsesDropped;
    earlyResponses = undefined;
    earlyResponseBytes = 0;
    earlyResponsesDropped = 0;
    if (dropped > 0) {
      options.diagnostics.warn("Some early page responses were not kept", {
        code: EARLY_RESPONSE_OVERFLOW_CODE,
        dropped
      });
    }
    return held;
  }

  function clearMediaMetadataReplay(): void {
    mediaMetadataReplay.clear();
    mediaMetadataReplayBytes = 0;
    mediaMetadataReplayOverflowReported = false;
  }

  function reportMediaMetadataReplayOverflow(): void {
    if (mediaMetadataReplayOverflowReported) {
      return;
    }
    mediaMetadataReplayOverflowReported = true;
    // Deliberately value-free. The warning must not echo URLs, tweet text, or response content.
    options.diagnostics.warn("Media metadata replay buffer reached its limit", {
      code: MEDIA_METADATA_REPLAY_OVERFLOW_CODE
    });
  }

  function metadataBytes(metadata: CapturedMediaMetadata): number {
    try {
      return new TextEncoder().encode(JSON.stringify(metadata)).byteLength;
    } catch {
      return Number.MAX_SAFE_INTEGER;
    }
  }

  function deliverMediaMetadata(metadata: CapturedMediaMetadata): void {
    for (const handler of mediaMetadataHandlers) {
      try {
        handler(metadata);
      } catch (error) {
        options.diagnostics.error("Page bridge media metadata handler failed", {
          message: error instanceof Error ? error.message : String(error)
        });
      }
    }
  }

  function retainMediaMetadata(metadata: CapturedMediaMetadata): void {
    const key = mediaMetadataIdentity(metadata);
    const current = mediaMetadataReplay.get(key);
    if (current) {
      const merged = mergeMediaMetadata(current.metadata, metadata);
      const bytes = metadataBytes(merged);
      if (bytes > MEDIA_METADATA_REPLAY_BYTE_LIMIT) {
        reportMediaMetadataReplayOverflow();
        return;
      }
      mediaMetadataReplayBytes += bytes - current.bytes;
      mediaMetadataReplay.set(key, { metadata: merged, bytes });
      return;
    }

    const bytes = metadataBytes(metadata);
    if (
      bytes > MEDIA_METADATA_REPLAY_BYTE_LIMIT ||
      mediaMetadataReplay.size >= MEDIA_METADATA_REPLAY_RECORD_LIMIT ||
      mediaMetadataReplayBytes + bytes > MEDIA_METADATA_REPLAY_BYTE_LIMIT
    ) {
      reportMediaMetadataReplayOverflow();
      return;
    }
    mediaMetadataReplay.set(key, { metadata, bytes });
    mediaMetadataReplayBytes += bytes;
  }

  function dispatchMediaMetadata(payload: unknown): void {
    if (!mediaMetadataCaptureEnabled) {
      return;
    }
    const found = extractMediaMetadata(payload);
    if (found.length === 0) {
      return;
    }
    if (mediaMetadataHandlers.size > 0) {
      for (const metadata of found) {
        deliverMediaMetadata(metadata);
      }
      return;
    }
    for (const metadata of found) {
      retainMediaMetadata(metadata);
    }
  }

  function rejectMessage(reason: string): void {
    const now = Date.now();
    if (now - lastRejectedAt < 1000) {
      return;
    }
    lastRejectedAt = now;
    // "untrusted" is a claim about the sender. Keep it for envelopes that are actually
    // malformed; a payload the page agent marked as over the size cap arrives well-formed and
    // is reported by the capture feature instead.
    options.diagnostics.warn("Page bridge rejected a malformed message", { reason });
  }

  function dispatch(value: unknown): void {
    if (!isPageAgentEnvelope(value)) {
      rejectMessage("invalid envelope");
      return;
    }
    const envelope = value;
    if (envelope.nonce !== sessionNonce) {
      return;
    }
    if (envelope.kind === "refused") {
      // An agent is here and already answering somebody else. Reported rather than left to the
      // handshake timeout, which says "this browser did not load Aviary's page script" -- the one
      // thing that is definitely not true. See the note in page-agent.ts: this is a diagnostic,
      // not a security control, and the page can forge it.
      if (status !== "connected") {
        clearTimeout(handshakeTimer);
        handshakeTimer = undefined;
        status = "unavailable";
        reason = "agent-taken";
        options.diagnostics.warn("Page agent is already bound to another channel", {
          source: options.source
        });
      }
      return;
    }
    if (envelope.kind === "ready") {
      if (status !== "connected") {
        status = "connected";
        reason = "";
        options.diagnostics.info("Page bridge connected", { source: options.source });
        if (lastConfig) {
          send(makeEnvelope("config", lastConfig));
        }
      }
      return;
    }
    let payload = envelope.payload;
    if (envelope.kind === "graphql") {
      const sanitized = sanitizeCapturedGraphqlPayload(payload, globalThis.location?.origin);
      if (!sanitized) {
        rejectMessage("invalid GraphQL payload");
        return;
      }
      payload = sanitized;
      dispatchMediaMetadata(payload);
      const listening = handlers.has("graphql");
      if (!listening) {
        holdEarlyResponse(sanitized);
      }
      // Undecided and not held means this is the only chance to read it.
      if (viewCountsWanted ?? (listening || !earlyResponses)) {
        noteViewCounts([sanitized]);
      }
      if (relationshipsWanted ?? (listening || !earlyResponses)) {
        noteRelationships([sanitized]);
      }
      noteUserIds([sanitized]);
      if (adMarksWanted) {
        noteAdMarks([sanitized]);
      }
      noteMutedAccounts(sanitized);
    } else if (envelope.kind === "rate-limit") {
      const sanitized = sanitizeDeleteRateLimitPayload(payload);
      if (!sanitized) {
        rejectMessage("invalid rate-limit payload");
        return;
      }
      payload = sanitized;
      for (const handler of deleteRateLimitHandlers) {
        try {
          handler(sanitized);
        } catch (error) {
          options.diagnostics.error("Page bridge rate-limit handler failed", {
            message: error instanceof Error ? error.message : String(error)
          });
        }
      }
    }
    for (const handler of handlers.get(envelope.kind) ?? []) {
      deliver(envelope.kind, handler, payload);
    }
  }

  function deliver(kind: PageAgentKind, handler: PageEventHandler, payload: unknown): void {
    try {
      handler(payload);
    } catch (error) {
      options.diagnostics.error("Page bridge handler failed", {
        kind,
        message: error instanceof Error ? error.message : String(error)
      });
    }
  }

  let send: (envelope: PageAgentEnvelope) => void = () => {
    // No page-scope transport is available until a supported source is installed below.
  };

  if (options.source === "userscript") {
    const target = pageWindowFromSandbox();
    if (!target) {
      status = "unavailable";
      reason = "no-page-scope";
    } else {
      uninstallAgent = installPageAgent(target, dispatch, { initialNonce: sessionNonce, build: options.source });
      let activeChannel = openControlChannel(dispatch);
      send = (envelope) => {
        if (activeChannel) {
          activeChannel.post(envelope);
          return;
        }
        // Fallback for a host without transferables: the agent still listens on the page window.
        try {
          target.postMessage(envelope, "*");
        } catch {
          // handled by the ready-timeout path
        }
      };
      if (!sendHello(target, "*", activeChannel)) {
        activeChannel?.close();
        activeChannel = undefined;
      }
      controlChannel = activeChannel;
      handshakeTimer = setTimeout(() => {
        if (status !== "connected") {
          status = "unavailable";
          reason = "agent-absent";
          options.diagnostics.warn("Page bridge handshake timed out");
        }
      }, HANDSHAKE_TIMEOUT_MS);
    }
  } else {
    windowListener = (event: MessageEvent): void => {
      if (event.source && event.source !== globalThis.window) {
        return;
      }
      const expectedOrigin = globalThis.location?.origin;
      if (event.origin && event.origin !== "null" && expectedOrigin && event.origin !== expectedOrigin) {
        return;
      }
      dispatch(event.data);
    };
    globalThis.addEventListener("message", windowListener as EventListener);
    let activeChannel = openControlChannel(dispatch);
    send = (envelope) => {
      if (activeChannel) {
        activeChannel.post(envelope);
        return;
      }
      try {
        globalThis.postMessage(envelope, globalThis.location?.origin ?? "*");
      } catch {
        // handled by the ready-timeout path
      }
    };
    if (
      !sendHello(
        globalThis as unknown as { postMessage(data: unknown, origin: string, transfer?: unknown[]): void },
        globalThis.location?.origin ?? "*",
        activeChannel
      )
    ) {
      activeChannel?.close();
      activeChannel = undefined;
    }
    controlChannel = activeChannel;
    handshakeTimer = setTimeout(() => {
      if (status !== "connected") {
        status = "unavailable";
        reason = "agent-absent";
        options.diagnostics.warn("Page bridge handshake timed out");
      }
    }, HANDSHAKE_TIMEOUT_MS);
  }

  return {
    status: () => status,
    reason: () => reason,
    configure(config, { provisional = false } = {}) {
      lastConfig = config;
      if (!provisional) {
        // Before the held responses go: they carry the counts of the first posts on the page.
        setViewCountsWanted(config.captureViewCounts === true);
        setRelationshipsWanted(config.captureRelationships === true);
        setMutedAccountsWanted(config.captureMutedAccounts === true);
      }
      // Ad blocking is on before the settings are read, so this one doesn't wait for them.
      setAdMarksWanted(config.captureAdMarks === true);
      if (!provisional && !config.captureGraphql) {
        earlyResponses = undefined;
        earlyResponseBytes = 0;
        earlyResponsesDropped = 0;
      }
      mediaMetadataCaptureEnabled = config.captureMediaMetadata;
      if (!mediaMetadataCaptureEnabled) {
        clearMediaMetadataReplay();
      }
      if (status === "unavailable") {
        return;
      }
      send(makeEnvelope("config", config));
    },
    on(kind, handler) {
      const set = handlers.get(kind) ?? new Set<PageEventHandler>();
      set.add(handler);
      handlers.set(kind, set);
      if (kind === "graphql" && earlyResponses) {
        const held = takeEarlyResponses();
        if (viewCountsWanted === undefined) {
          noteViewCounts(held);
        }
        if (relationshipsWanted === undefined) {
          noteRelationships(held);
        }
        for (const payload of held) {
          deliver(kind, handler, payload);
        }
      }
    },
    off(kind, handler) {
      const set = handlers.get(kind);
      if (!set) return;
      set.delete(handler);
      if (set.size === 0) handlers.delete(kind);
    },
    onMediaMetadata(handler) {
      mediaMetadataHandlers.add(handler);
      if (mediaMetadataReplay.size === 0) {
        return;
      }
      const replay = [...mediaMetadataReplay.values()].map(({ metadata }) => metadata);
      // Clear before invoking user code. A handler may synchronously trigger another response, and
      // that response must be delivered live rather than duplicated into the same replay batch.
      clearMediaMetadataReplay();
      for (const metadata of replay) {
        deliverMediaMetadata(metadata);
      }
    },
    offMediaMetadata(handler) {
      mediaMetadataHandlers.delete(handler);
      if (mediaMetadataHandlers.size === 0) {
        clearMediaMetadataReplay();
      }
    },
    viewCount: (postId) => viewCounts.get(postId),
    onViewCounts(handler) {
      viewCountHandlers.add(handler);
    },
    offViewCounts(handler) {
      viewCountHandlers.delete(handler);
    },
    relationship: (handle) => relationships.get(handle),
    userId: (handle) => userIds.get(handle.trim().replace(/^@+/, "").toLowerCase()),
    onRelationships(handler) {
      relationshipHandlers.add(handler);
    },
    offRelationships(handler) {
      relationshipHandlers.delete(handler);
    },
    onMutedAccounts(handler) {
      mutedAccountHandlers.add(handler);
      deliverMutedAccounts();
    },
    offMutedAccounts(handler) {
      mutedAccountHandlers.delete(handler);
    },
    adPlacement(postId) {
      const known = adMarks.get(postId);
      return known?.ad ? (known.ordinary ? "both" : "ad") : undefined;
    },
    onAdMarks(handler) {
      adMarkHandlers.add(handler);
    },
    offAdMarks(handler) {
      adMarkHandlers.delete(handler);
    },
    onDeleteRateLimit(handler) {
      deleteRateLimitHandlers.add(handler);
    },
    offDeleteRateLimit(handler) {
      deleteRateLimitHandlers.delete(handler);
    },
    destroy() {
      if (handshakeTimer) {
        clearTimeout(handshakeTimer);
        handshakeTimer = undefined;
      }
      // While connecting too: the agent reads this right after the `hello` it hasn't seen yet.
      // Otherwise a page script that was already there would stay in place with nobody to ask.
      if (status !== "unavailable") {
        send(makeEnvelope("teardown"));
      }
      uninstallAgent?.();
      uninstallAgent = undefined;
      if (windowListener) {
        globalThis.removeEventListener("message", windowListener as EventListener);
        windowListener = undefined;
      }
      controlChannel?.close();
      controlChannel = undefined;
      handlers.clear();
      mediaMetadataHandlers.clear();
      viewCountHandlers.clear();
      viewCounts.clear();
      relationshipHandlers.clear();
      relationships.clear();
      userIds.clear();
      mutedAccountHandlers.clear();
      heldMutedAccountPages.length = 0;
      adMarkHandlers.clear();
      adMarks.clear();
      deleteRateLimitHandlers.clear();
      clearMediaMetadataReplay();
      earlyResponses = undefined;
      status = "unavailable";
      reason = "torn-down";
    }
  };

  /**
   * Starts the handshake on the window and hands the private port over with it. The `hello` is the
   * only control envelope the page can see; everything after it rides the transferred port.
   */
  function sendHello(
    target: { postMessage(data: unknown, origin: string, transfer?: unknown[]): void },
    targetOrigin: string,
    channel: ControlChannel | undefined
  ): boolean {
    const envelope = { ...makeEnvelope("hello"), build: options.source };
    if (channel) {
      try {
        target.postMessage(envelope, targetOrigin, [channel.transfer]);
        return true;
      } catch {
        // Fall back to plain window postMessage when transferring a MessagePort is rejected.
      }
    }
    try {
      target.postMessage(envelope, targetOrigin);
    } catch {
      // handled by the ready-timeout path
    }
    return false;
  }

  function makeEnvelope(kind: PageAgentKind, payload?: unknown): PageAgentEnvelope {
    return {
      channel: PAGE_CHANNEL,
      kind,
      nonce: sessionNonce,
      ...(payload === undefined ? {} : { payload })
    };
  }
}

function createSessionNonce(): string {
  try {
    const values = new Uint32Array(4);
    globalThis.crypto?.getRandomValues(values);
    if (values.some((value) => value !== 0)) {
      return Array.from(values, (value) => value.toString(16).padStart(8, "0")).join("");
    }
  } catch {
    // Fall through to a best-effort value for hardened manager environments without Web Crypto.
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random()
    .toString(36)
    .slice(2)}`;
}
