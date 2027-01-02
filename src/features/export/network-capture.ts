import type { FeatureContext, FeatureModule } from "../registry.ts";
import type { CheckpointStore } from "./jobs.ts";
import { getCheckpointStore, noteCaptureSave } from "./export-feature.ts";
import {
  MAX_GRAPHQL_PAYLOAD_BYTES,
  sanitizeCapturedGraphqlPayload,
  type SanitizedCapturedGraphqlPayload
} from "../../page/page-agent.ts";
import type { PageBridge } from "../../platform/page-bridge.ts";
import { mutateStored } from "../../platform/storage-lock.ts";
import { completeBookmarks, mirrorBookmarks, nameBookmarkFolders } from "../library/bookmarks-feature.ts";
import { bookmarkFolderIdFromUrl, parseBookmarkFolders, parseCapturedBookmarks } from "../library/bookmark-capture.ts";
import { readActiveAccountHandle } from "../account-cleanup/state.ts";
import { parseCapturedThreadRecords } from "./thread-capture.ts";
import { MissingTextWatch } from "./capture-health.ts";
import { ft } from "../core/feature-i18n.ts";
import { removeFeatureToast, showFeatureToast } from "../core/feature-toast.ts";
import type { ExportRecord } from "./types.ts";

const TOAST_OWNER = "export.networkCapture";
const MAX_PAYLOADS = 50;
const MAX_SESSION_PAYLOADS = 500;
const MAX_SESSION_BYTES = 50_000_000;
const MAX_PENDING_PAYLOADS = 32;
/** When the notice about missing text was last shown. Every page load on X starts over. */
const TEXT_NOTICE_KEY = "aviary.capture.textNoticeAt";
const TEXT_NOTICE_QUIET_MS = 7 * 86_400_000;
/** How long a bookmark folder answer waits for X's side navigation to name the account: 2 seconds. */
const ACCOUNT_WAIT_TRIES = 8;
const ACCOUNT_WAIT_MS = 250;

let subscribedBridge: PageBridge | undefined;
/** Held so `destroy` can unsubscribe the exact closure `init` registered. */
let graphqlHandler: ((payload: unknown) => void) | undefined;
let activeContext: FeatureContext | undefined;
let captureEpoch = 0;
let captureTail: Promise<void> = Promise.resolve();
let saving: Promise<unknown> = Promise.resolve();
/** Set while the page may be closing. Responses wait behind it until it's clear that it stays. */
let hold: { over: Promise<void>; end(): void } | undefined;
let sessionPayloads = 0;
let sessionBytes = 0;
let pendingPayloads = 0;
let rejectedPayloads = 0;
let lastRejectionWarningAt = 0;
let lastCaptureEnabled = false;
const missingText = new MissingTextWatch();
let missingTextNoted = false;
const recentPayloads: Array<{ url: string; status: number; at: string; bytes: number }> = [];

/**
 * Records X's GraphQL responses into the CheckpointStore.
 *
 * This used to wrap `globalThis.fetch`, which is Aviary's own fetch and not the page's -- the
 * content script runs in the isolated world, so X's requests never passed through it and the
 * feature's own status line had to admit it saw nothing but Aviary's traffic.
 *
 * The requests now arrive from `src/page/page-agent.ts`, which runs in the page's world where
 * they are actually visible. The hook is switched on by `privacy.pageHooks` from
 * `export.preserveRawPayloads`, so this module never patches anything itself; it subscribes,
 * scrubs and persists.
 */
export const networkCaptureFeature: FeatureModule = {
  id: "export.networkCapture",
  title: "Passive GraphQL capture",
  category: "export",

  init(ctx) {
    const previousContext = activeContext;
    activeContext = ctx;
    const bridge = ctx.pageBridge;
    if (bridge && (subscribedBridge !== bridge || previousContext !== ctx)) {
      resetCaptureSession();
      // Subscribing hands over the responses that arrived during start-up. Settle this first, or the
      // first `apply` sees capture "just turned on" and starts a new session without them.
      lastCaptureEnabled = ctx.settings.export.preserveRawPayloads;
      if (graphqlHandler && subscribedBridge) {
        subscribedBridge.off("graphql", graphqlHandler);
      }
      subscribedBridge = bridge;
      graphqlHandler = (payload) => {
        const current = activeContext;
        if (current) {
          enqueueCaptured(payload, captureEpoch, current);
        }
      };
      bridge.on("graphql", graphqlHandler);
    }
    ctx.diagnostics.info("Network capture feature ready", {
      enabled: ctx.settings.export.preserveRawPayloads,
      bridge: bridge?.status() ?? "absent"
    });
  },

  apply(ctx) {
    activeContext = ctx;
    if (!ctx.leaving) endHold();
    const enabled = ctx.settings.export.preserveRawPayloads;
    if (enabled !== lastCaptureEnabled) {
      resetCaptureSession();
      lastCaptureEnabled = enabled;
    }
  },

  async leave() {
    if (!hold) {
      let end = (): void => undefined;
      const over = new Promise<void>((resolve) => {
        end = resolve;
      });
      hold = { over, end };
    }
    await saving;
  },

  async destroy(ctx) {
    // The page-side hook is turned off by `privacy.pageHooks`, which owns the config. Dropping
    // the context here is what stops anything reaching the store.
    const pending = captureTail;
    activeContext = undefined;
    resetCaptureSession();
    endHold();
    if (subscribedBridge === ctx.pageBridge) {
      if (graphqlHandler) subscribedBridge?.off("graphql", graphqlHandler);
      graphqlHandler = undefined;
      subscribedBridge = undefined;
    }
    await pending;
    lastCaptureEnabled = false;
    recentPayloads.length = 0;
    removeFeatureToast(TOAST_OWNER);
    ctx.diagnostics.info("Network capture destroyed");
  },

  getStatus() {
    const ctx = activeContext;
    if (!ctx?.settings.export.preserveRawPayloads) {
      return { ok: true, message: "Capture inactive" };
    }
    const bridge = ctx.pageBridge;
    if (!bridge || bridge.status() === "unavailable") {
      return {
        ok: false,
        message: bridge?.reason() || "Aviary can't see X's requests in this browser."
      };
    }
    if (recentPayloads.length === 0) {
      return {
        ok: true,
        message:
          rejectedPayloads > 0
            ? `Watching X's timeline requests · ${rejectedPayloads} rejected`
            : "Watching X's timeline requests"
      };
    }
    return {
      ok: true,
      message: `${recentPayloads.length} payload${recentPayloads.length === 1 ? "" : "s"} captured${
        rejectedPayloads > 0 ? ` · ${rejectedPayloads} rejected` : ""
      }`
    };
  }
};

export function getRecentCapturedPayloads(): typeof recentPayloads {
  return [...recentPayloads];
}

function endHold(): void {
  hold?.end();
  hold = undefined;
}

async function onCaptured(payload: SanitizedCapturedGraphqlPayload, epoch: number): Promise<void> {
  await hold?.over;
  const ctx = activeContext;
  if (epoch !== captureEpoch || !ctx || !payload || typeof payload.url !== "string") {
    return;
  }
  if (!ctx.settings.export.preserveRawPayloads) {
    return;
  }
  try {
    const saved = persistPayload(ctx, payload.url, payload.operation, payload.body, epoch);
    saving = saved.catch(() => undefined);
    if (await saved) {
      recordPayload(payload.url, payload.status, payload.bytes);
      noteCaptureSave(ctx);
    }
  } catch (error) {
    rejectCapture(ctx, `response couldn't be saved: ${String((error as Error)?.message ?? error)}`);
    noteCaptureSave(ctx, error);
  }
}

function enqueueCaptured(payload: unknown, epoch: number, ctx: FeatureContext): void {
  if (epoch !== captureEpoch || activeContext !== ctx) {
    return;
  }
  const sanitized = sanitizeCapturedGraphqlPayload(payload, pageOrigin(ctx));
  if (!sanitized) {
    rejectCapture(ctx, "invalid GraphQL payload");
    return;
  }
  if (sanitized.truncated) {
    // Aviary's own cap, not a bad message. Counted so the status line stops reporting a clean
    // capture while a response's posts are missing from the export.
    rejectCapture(
      ctx,
      `response exceeded the ${MAX_GRAPHQL_PAYLOAD_BYTES}-byte capture cap and was not stored`
    );
    return;
  }
  if (sessionPayloads >= MAX_SESSION_PAYLOADS) {
    rejectCapture(ctx, "session payload limit reached");
    return;
  }
  if (sessionBytes + sanitized.bytes > MAX_SESSION_BYTES) {
    rejectCapture(ctx, "session byte limit reached");
    return;
  }
  // One that waits for the page to stay isn't a sign that saving is falling behind.
  const counted = !hold;
  if (counted && pendingPayloads >= MAX_PENDING_PAYLOADS) {
    rejectCapture(ctx, "capture backpressure limit reached");
    return;
  }
  sessionPayloads += 1;
  sessionBytes += sanitized.bytes;
  if (counted) pendingPayloads += 1;
  captureTail = captureTail
    .then(() => onCaptured(sanitized, epoch))
    .catch((error: unknown) => {
      ctx.diagnostics.warn("Network capture event failed", {
        error: error instanceof Error ? error.message : String(error)
      });
    })
    .finally(() => {
      if (counted && captureEpoch === epoch) {
        pendingPayloads = Math.max(0, pendingPayloads - 1);
      }
    });
}

function rejectCapture(ctx: FeatureContext, reason: string): void {
  rejectedPayloads += 1;
  const now = Date.now();
  if (now - lastRejectionWarningAt < 1000) {
    return;
  }
  lastRejectionWarningAt = now;
  ctx.diagnostics.warn("Network capture rejected a page message", { reason });
}

function resetCaptureSession(): void {
  captureEpoch += 1;
  captureTail = Promise.resolve();
  sessionPayloads = 0;
  sessionBytes = 0;
  pendingPayloads = 0;
  rejectedPayloads = 0;
  lastRejectionWarningAt = 0;
  missingText.reset();
  missingTextNoted = false;
}

function pageOrigin(ctx: FeatureContext): string | undefined {
  try {
    const origin = new URL(ctx.route.href).origin;
    return origin.startsWith("https://") ? origin : undefined;
  } catch {
    return undefined;
  }
}

function recordPayload(url: string, status: number, bytes: number): void {
  recentPayloads.push({ url, status, bytes, at: new Date().toISOString() });
  while (recentPayloads.length > MAX_PAYLOADS) {
    recentPayloads.shift();
  }
}

async function persistPayload(
  ctx: FeatureContext,
  url: string,
  operationName: string,
  body: string,
  epoch: number
): Promise<boolean> {
  // Asked again after every wait below: capture switched off meanwhile keeps nothing.
  const live = (): boolean =>
    epoch === captureEpoch && activeContext === ctx && ctx.settings.export.preserveRawPayloads;
  if (!live()) {
    return false;
  }
  const store = getCheckpointStore() as CheckpointStore | undefined;
  const capturedAt = new Date().toISOString();
  const parsed = parseCapturedBookmarks(body, operationName, capturedAt, url);
  const folders = parseBookmarkFolders(body, operationName);
  const folderId = parsed.length > 0 ? bookmarkFolderIdFromUrl(operationName, url) : null;
  // A folder belongs to the X account signed in now, and every account on this profile shares one
  // library. With no account to file it under, the name isn't kept, so two accounts never mix.
  const folderAccount = folders.length > 0 || folderId ? await signedInAccount() : null;
  if (!live()) return false;
  if ((folders.length > 0 || folderId) && !folderAccount) {
    ctx.diagnostics.warn("Bookmark folder names weren't kept because the signed-in account couldn't be read", {
      code: "bookmark-folders-no-account",
      operation: operationName
    });
  }
  if (folderAccount && folders.length > 0) {
    const named = await nameBookmarkFolders(folderAccount, folders);
    ctx.diagnostics.info("Bookmark folder names read", { folders: folders.length, named });
  }
  const mirrored = folderId && folderAccount ? parsed.map((entry) => ({ ...entry, folderId, folderAccount })) : parsed;
  if (mirrored.length > 0) {
    const count = await mirrorBookmarks(mirrored);
    if (count > 0) {
      void ctx.auditLog.record("bookmark.mirror", {
        operation: operationName,
        records: count
      });
      ctx.diagnostics.info("Captured bookmarks mirrored locally", {
        operation: operationName,
        records: count
      });
    }
  }
  if (!live()) return false;
  if (!store) throw new Error("the capture store isn't open");
  const jobId = `capture-${operationName}`;
  const scrubbed = truncateUtf8(scrubAuth(body), MAX_GRAPHQL_PAYLOAD_BYTES);
  const threadRecords = parseCapturedThreadRecords(body, operationName, capturedAt, url);
  const records: ExportRecord[] = [
    ...threadRecords,
    {
      tweetId: null,
      handle: null,
      displayName: null,
      text: scrubbed,
      capturedAt,
      surface: `graphql:${operationName}`,
      media: [],
      permalink: url
    }
  ];
  // Opening the job is a storage round trip, and capture can be switched off while it's in flight.
  await store.open(jobId, "capture", ["json"], true);
  if (!live()) return false;
  if (await store.append(jobId, records) === 0) {
    // Another tab cancelled or cleared it, and this one has only now seen that.
    await store.open(jobId, "capture", ["json"], true);
    if (!live()) return false;
    await store.append(jobId, records);
  }
  void ctx.auditLog.record("capture.payload", { jobId, operation: operationName });
  await completeBookmarks(threadRecords.filter((record) => !record.textState));
  await noteMissingText(ctx, threadRecords);
  return true;
}

/**
 * The X account this page is signed in to, lowercase, read from X's own side navigation. That can
 * render after X's first answers on a page opened from the address bar, so this waits a moment for
 * it. Only a bookmark folder answer waits, and answers behind it keep their order.
 */
async function signedInAccount(): Promise<string | null> {
  if (typeof document === "undefined") return null;
  for (let attempt = 0; ; attempt += 1) {
    const handle = readActiveAccountHandle(document);
    if (handle) return handle.toLowerCase();
    if (attempt >= ACCOUNT_WAIT_TRIES) return null;
    await new Promise((resolve) => {
      setTimeout(resolve, ACCOUNT_WAIT_MS);
    });
  }
}

/** Says once that posts are arriving without text, which is how a change in X's data shows up. */
async function noteMissingText(ctx: FeatureContext, records: readonly ExportRecord[]): Promise<void> {
  if (!missingText.add(records) || missingTextNoted) return;
  missingTextNoted = true;
  if (!(await claimTextNotice(ctx)) || activeContext !== ctx) return;
  void ctx.auditLog.record("capture.textMissing", {});
  ctx.diagnostics.warn("Most captured posts have no readable text");
  showFeatureToast(
    ft(ctx, "Most posts X just sent have no text Aviary can read. X may have changed its data. Export visible posts still reads them from the page."),
    { owner: TOAST_OWNER, tone: "error", timeoutMs: 12_000, ctx }
  );
}

/** Written down before the notice shows, so a second tab or the next page doesn't show it again. */
async function claimTextNotice(ctx: FeatureContext): Promise<boolean> {
  const now = Date.now();
  let due = false;
  try {
    await mutateStored<unknown>(ctx.storage, TEXT_NOTICE_KEY, null, (stored) => {
      const last = typeof stored === "string" ? Date.parse(stored) : NaN;
      // A date in the future comes from a clock that was wrong, and would silence this for good.
      due = !(now - last >= 0 && now - last < TEXT_NOTICE_QUIET_MS);
      return due ? new Date(now).toISOString() : stored;
    });
  } catch (error) {
    due = false;
    ctx.diagnostics.warn("Could not note that captured posts have no text", {
      error: error instanceof Error ? error.message : String(error)
    });
  }
  return due;
}

function truncateUtf8(value: string, maxBytes: number): string {
  const bytes = new TextEncoder().encode(value);
  if (bytes.byteLength <= maxBytes) {
    return value;
  }
  return new TextDecoder().decode(bytes.slice(0, maxBytes));
}

function scrubAuth(body: string): string {
  // Aviary stores response bodies, but we still strip anything that looks like a session token or
  // bearer header echoed back into the response (rare but cheap to guard against).
  return body
    .replace(/"(ct0|auth_token|guest_id|csrf_token)"\s*:\s*"[^"]*"/g, '"$1":"<scrubbed>"')
    .replace(/Bearer\s+[A-Za-z0-9._-]{12,}/g, "Bearer <scrubbed>");
}
