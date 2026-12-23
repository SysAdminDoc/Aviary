import { isSafeCredentialedUrl, type IntegrationSettings } from "../../platform/settings.ts";
import { NETWORK_TIMEOUTS, withNetworkTimeout } from "../../platform/network.ts";
import { imageFilename, smallerImageUrls } from "../media/urls.ts";
import { blueskyFacets, findLinks, mentionedHandles } from "./bluesky-facets.ts";
import { assertOutboundAllowed } from "./network-policy.ts";

export type CrosspostTarget = "bluesky" | "mastodon";

export interface CrosspostRequest {
  text: string;
  target: CrosspostTarget;
  asThread?: boolean;
  attachment?: CrosspostAttachment;
}

export interface CrosspostAttachment {
  url: string;
  filename: string;
  kind?: "photo" | "video" | "thumbnail";
  /** The description its author gave the photo. */
  altText?: string;
}

export interface CrosspostResult {
  ok: boolean;
  target: CrosspostTarget;
  url?: string;
  error?: string;
  posts?: number;
}

/**
 * Post length limits, counted in graphemes because that is what both platforms count. Mastodon's is
 * its default: a server can set its own, and `readMastodonLimits` asks.
 */
export const TARGET_LIMITS: Record<CrosspostTarget, number> = {
  bluesky: 300,
  mastodon: 500
};

/**
 * The largest file each service takes, in bytes. Bluesky's are in its published post format
 * (`app.bsky.embed.images` and `app.bsky.embed.video`, read 2026-12-23). Mastodon's stand in for a
 * server that doesn't state its own.
 */
export const ATTACHMENT_LIMITS: Record<CrosspostTarget, AttachmentLimits> = {
  bluesky: { image: 2_000_000, video: 300_000_000 },
  mastodon: { image: 10 * 1024 * 1024, video: 50 * 1024 * 1024 }
};

interface AttachmentLimits {
  image: number;
  video: number;
}

/** Bluesky counts a post's bytes as well as its characters. Only emoji-heavy text gets there. */
const BLUESKY_MAX_BYTES = 3_000;

interface LengthRules {
  /** What the service charges for a link, when that isn't the link's own length. */
  linkCost?: number;
  maxBytes?: number;
  /** Links that were shortened to fit, so they're kept in one piece too. */
  fullLinks?: ReadonlyMap<string, string>;
}

export function splitForThread(text: string): string[] {
  const blocks = text
    .split(/\r?\n\s*\r?\n/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0);
  return blocks.length === 0 ? [text.trim()].filter((block) => block.length > 0) : blocks;
}

/** Grapheme count, so an emoji or a family sequence costs what the platform charges for it. */
function graphemes(text: string): string[] {
  const Segmenter = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  if (typeof Segmenter === "function") {
    return Array.from(
      new Segmenter(undefined, { granularity: "grapheme" }).segment(text),
      (part) => part.segment
    );
  }
  return Array.from(text);
}

/** The smallest pieces a post can be split into, with what each one costs. A link is one piece. */
function postUnits(text: string, limit: number, rules: LengthRules): { text: string; cost: number }[] {
  const plain = (part: string): { text: string; cost: number }[] =>
    graphemes(part).map((unit) => ({ text: unit, cost: 1 }));
  const units: { text: string; cost: number }[] = [];
  let from = 0;
  for (const { index, shown, bare } of findLinks(text, rules.fullLinks)) {
    const cost = bare ? shown.length : (rules.linkCost ?? shown.length);
    if (cost > limit) continue;
    units.push(...plain(text.slice(from, index)), { text: shown, cost });
    from = index + shown.length;
  }
  return units.concat(plain(text.slice(from)));
}

/**
 * Splits a block that is over the limit, preferring a word boundary and never cutting a link.
 *
 * The old code sliced Bluesky segments to 300 UTF-16 units and posted the rest nowhere -- silent
 * content loss -- while Mastodon got no chunking at all and simply returned HTTP 422. The comment
 * on splitForThread had promised this since the feature shipped.
 */
export function chunkToLimit(text: string, limit: number, rules: LengthRules = {}): string[] {
  const units = postUnits(text, limit, rules);
  const maxBytes = rules.maxBytes ?? Number.POSITIVE_INFINITY;
  const encoder = new TextEncoder();

  const chunks: string[] = [];
  let start = 0;
  while (start < units.length) {
    let end = start;
    let cost = 0;
    let bytes = 0;
    let space = { at: start, cost: 0 };
    while (end < units.length) {
      const unit = units[end]!;
      const size = encoder.encode(unit.text).length;
      if (end > start && (cost + unit.cost > limit || bytes + size > maxBytes)) break;
      if (/^\s+$/.test(unit.text)) space = { at: end, cost };
      cost += unit.cost;
      bytes += size;
      end += 1;
    }
    if (start === 0 && end === units.length) return [text];
    // Back up to the last space in this window so words are not cut in half. If there is none
    // (a script written without spaces), take the whole window.
    if (end < units.length && !/^\s+$/.test(units[end]!.text) && space.cost > cost * 0.5) {
      end = space.at;
    }
    chunks.push(units.slice(start, end).map((unit) => unit.text).join("").trim());
    start = end;
  }
  return chunks.filter((chunk) => chunk.length > 0);
}

/**
 * Bluesky's composer shows a long link short and keeps the whole address behind it. Here only a link
 * that can't fit one post gets that, since cutting it would leave a link that leads somewhere else.
 */
function shortenLongLinks(text: string, limit: number): { text: string; fullLinks: Map<string, string> } {
  const fullLinks = new Map<string, string>();
  let shortened = "";
  let from = 0;
  for (const { index, shown: link, uri } of findLinks(text)) {
    if (link.length <= limit) continue;
    let shown = `${link.slice(0, 60)}…`;
    for (let copy = 2; (fullLinks.get(shown) ?? uri) !== uri; copy += 1) {
      shown = `${link.slice(0, 60)}…${copy}`;
    }
    fullLinks.set(shown, uri);
    shortened += text.slice(from, index) + shown;
    from = index + link.length;
  }
  return { text: shortened + text.slice(from), fullLinks };
}

export function segmentsForTarget(
  text: string,
  target: CrosspostTarget,
  asThread: boolean,
  limit = TARGET_LIMITS[target],
  rules: LengthRules = target === "bluesky" ? { maxBytes: BLUESKY_MAX_BYTES } : {}
): string[] {
  const blocks = asThread ? splitForThread(text) : [text];
  return blocks.flatMap((block) => chunkToLimit(block, limit, rules));
}

export interface CrosspostOptions {
  /** Override poll interval (ms) while a service processes an upload. */
  videoPollIntervalMs?: number;
  /** Override maximum poll attempts while a service processes an upload. */
  videoMaxPolls?: number;
  /** Override maximum total wait budget (ms) while a service processes an upload. */
  videoMaxWaitMs?: number;
}

const BLUESKY_VIDEO_SERVICE = "https://video.bsky.app";
const PROCESSING_POLL_INTERVAL_MS = 1_500;
/** Five minutes. The wait ends as soon as the file is ready, and a 300 MB video needs a while. */
const PROCESSING_MAX_WAIT_MS = 300_000;
const PROCESSING_MAX_POLLS = PROCESSING_MAX_WAIT_MS / PROCESSING_POLL_INTERVAL_MS;
/** Slower than this (about 4 Mbit/s) and an upload is taken for stuck. */
const UPLOAD_MIN_BYTES_PER_SECOND = 500_000;

export async function crosspost(
  integrations: IntegrationSettings,
  request: CrosspostRequest,
  options: CrosspostOptions = {}
): Promise<CrosspostResult> {
  assertOutboundAllowed("The crosspost");
  if (request.text.trim().length === 0) {
    return { ok: false, target: request.target, error: "Empty post body" };
  }
  if (request.target === "bluesky") {
    return postToBluesky(integrations.bluesky, request, options);
  }
  return postToMastodon(integrations.mastodon, request, options);
}

async function postToBluesky(
  config: IntegrationSettings["bluesky"],
  request: CrosspostRequest,
  options: CrosspostOptions
): Promise<CrosspostResult> {
  if (!config.enabled) return { ok: false, target: "bluesky", error: "Bluesky integration disabled" };
  if (!config.service || !config.handle || !config.appPassword) {
    return { ok: false, target: "bluesky", error: "Bluesky credentials missing" };
  }
  if (!isSafeCredentialedUrl(config.service)) {
    return { ok: false, target: "bluesky", error: "Bluesky service must use HTTPS (or loopback HTTP)." };
  }
  const { text, fullLinks } = shortenLongLinks(request.text, TARGET_LIMITS.bluesky);
  const segments = segmentsForTarget(text, "bluesky", request.asThread === true, TARGET_LIMITS.bluesky, {
    maxBytes: BLUESKY_MAX_BYTES,
    fullLinks
  });
  const { attachment } = request;
  // Declared outside the try: a throw mid-thread has still published everything before it, and
  // the catch has to be able to say so.
  let firstUri: string | null = null;
  let posted = 0;
  try {
    // Before signing in: a post that can't go out has no reason to contact the service.
    if (attachment) assertSafeAttachmentUrl(attachment.url);
    const session = await callBluesky(config.service, "com.atproto.server.createSession", {
      identifier: config.handle,
      password: config.appPassword
    });
    if (!session || typeof session.accessJwt !== "string" || typeof session.did !== "string") {
      return { ok: false, target: "bluesky", error: "Bluesky session response was malformed" };
    }
    const uploadedEmbed = attachment
      ? await uploadBlueskyAttachment(config.service, session, attachment, options)
      : null;
    const dids = await resolveHandles(config.service, mentionedHandles(text));
    let rootRef: { uri: string; cid: string } | null = null;
    let parentRef: { uri: string; cid: string } | null = null;
    for (const segment of segments) {
      const record: Record<string, unknown> = {
        text: segment,
        createdAt: new Date().toISOString(),
        $type: "app.bsky.feed.post"
      };
      const facets = blueskyFacets(segment, dids, fullLinks);
      if (facets.length > 0) record.facets = facets;
      if (rootRef && parentRef) {
        record.reply = {
          root: rootRef,
          parent: parentRef
        };
      }
      if (uploadedEmbed && !rootRef) {
        record.embed = uploadedEmbed;
      }
      const response = await callBluesky(
        config.service,
        "com.atproto.repo.createRecord",
        {
          repo: session.did,
          collection: "app.bsky.feed.post",
          record
        },
        session.accessJwt
      );
      const uri = typeof response?.uri === "string" ? response.uri : null;
      const cid = typeof response?.cid === "string" ? response.cid : null;
      if (!uri || !cid) {
        return partialFailure("bluesky", "Bluesky post response was malformed", posted, firstUri ? deriveBlueskyUrl(firstUri, config.handle) : null);
      }
      if (!rootRef) {
        rootRef = { uri, cid };
        firstUri = uri;
      }
      parentRef = { uri, cid };
      posted += 1;
    }
    const result: CrosspostResult = {
      ok: true,
      target: "bluesky",
      posts: segments.length
    };
    if (firstUri) result.url = deriveBlueskyUrl(firstUri, config.handle);
    return result;
  } catch (error) {
    return partialFailure(
      "bluesky",
      String((error as Error)?.message ?? error),
      posted,
      firstUri ? deriveBlueskyUrl(firstUri, config.handle) : null
    );
  }
}

/**
 * A thread that stopped halfway has already published posts. Saying only "failed" invites a
 * retry that double-posts, so the count and the first URL come back with the error.
 */
function partialFailure(
  target: CrosspostTarget,
  error: string,
  posted: number,
  url: string | null
): CrosspostResult {
  const result: CrosspostResult = {
    ok: false,
    target,
    error: posted > 0 ? `${error} (${posted} of the thread was already posted)` : error
  };
  if (posted > 0) result.posts = posted;
  if (url) result.url = url;
  return result;
}

/** Looks up who a post mentions. A handle nobody has stays plain text, as it does on Bluesky. */
async function resolveHandles(service: string, handles: readonly string[]): Promise<Map<string, string>> {
  const dids = new Map<string, string>();
  await Promise.all(
    handles.map(async (handle) => {
      try {
        const payload = await withNetworkTimeout(async (signal) => {
          const response = await fetch(
            `${service}/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(handle)}`,
            { credentials: "omit", redirect: "error", signal }
          );
          return response.ok ? ((await response.json()) as unknown) : null;
        }, NETWORK_TIMEOUTS.crosspost);
        const did = isRecord(payload) ? payload.did : null;
        if (typeof did === "string" && /^did:[a-z]+:[\w.:%-]+$/.test(did)) dids.set(handle, did);
      } catch {
        // The post is worth sending without this mention being a link.
      }
    })
  );
  return dids;
}

interface MastodonLimits extends AttachmentLimits {
  characters: number;
  linkCost: number;
  description: number;
}

/** Every Mastodon server sets its own limits and publishes them (`GET /api/v2/instance`). */
async function readMastodonLimits(config: IntegrationSettings["mastodon"]): Promise<MastodonLimits> {
  let configuration: Record<string, unknown> = {};
  try {
    const payload = await withNetworkTimeout(async (signal) => {
      const response = await fetch(`${config.instance}/api/v2/instance`, {
        headers: { authorization: `Bearer ${config.token}` },
        signal
      });
      return response.ok ? ((await response.json()) as unknown) : null;
    }, NETWORK_TIMEOUTS.crosspost);
    if (isRecord(payload) && isRecord(payload.configuration)) configuration = payload.configuration;
  } catch {
    // A server that won't say gets Mastodon's defaults. If it's really down, the post itself says so.
  }
  const read = (group: string, name: string, otherwise: number): number => {
    const values = configuration[group];
    const value = isRecord(values) ? values[name] : null;
    return Number.isSafeInteger(value) && (value as number) > 0 ? (value as number) : otherwise;
  };
  return {
    characters: read("statuses", "max_characters", TARGET_LIMITS.mastodon),
    linkCost: read("statuses", "characters_reserved_per_url", 23),
    image: read("media_attachments", "image_size_limit", ATTACHMENT_LIMITS.mastodon.image),
    video: read("media_attachments", "video_size_limit", ATTACHMENT_LIMITS.mastodon.video),
    description: read("media_attachments", "description_limit", 1_500)
  };
}

async function postToMastodon(
  config: IntegrationSettings["mastodon"],
  request: CrosspostRequest,
  options: CrosspostOptions
): Promise<CrosspostResult> {
  if (!config.enabled) return { ok: false, target: "mastodon", error: "Mastodon integration disabled" };
  if (!config.instance || !config.token) {
    return { ok: false, target: "mastodon", error: "Mastodon credentials missing" };
  }
  if (!isSafeCredentialedUrl(config.instance)) {
    return { ok: false, target: "mastodon", error: "Mastodon instance must use HTTPS (or loopback HTTP)." };
  }
  let firstUrl: string | null = null;
  let posted = 0;
  try {
    if (request.attachment) assertSafeAttachmentUrl(request.attachment.url);
    const limits = await readMastodonLimits(config);
    const segments = segmentsForTarget(request.text, "mastodon", request.asThread === true, limits.characters, {
      linkCost: limits.linkCost
    });
    const mediaId = request.attachment
      ? await uploadMastodonMedia(config, request.attachment, limits, options)
      : null;
    let inReplyTo: string | null = null;
    for (const segment of segments) {
      const body: Record<string, unknown> = {
        status: segment,
        visibility: config.visibility
      };
      if (inReplyTo) body.in_reply_to_id = inReplyTo;
      if (mediaId && !inReplyTo) body.media_ids = [mediaId];
      const result = await withNetworkTimeout(async (signal) => {
        const response = await fetch(`${config.instance}/api/v1/statuses`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${config.token}`
          },
          body: JSON.stringify(body),
          signal
        });
        return {
          response,
          payload: response.ok ? ((await response.json()) as { id?: string; url?: string }) : null
        };
      }, NETWORK_TIMEOUTS.crosspost);
      const response = result.response;
      if (!response.ok) {
        return partialFailure("mastodon", `Mastodon HTTP ${response.status}`, posted, firstUrl);
      }
      const payload = result.payload;
      if (typeof payload?.id !== "string") {
        return partialFailure("mastodon", "Mastodon response missing status id", posted, firstUrl);
      }
      inReplyTo = payload.id;
      posted += 1;
      if (typeof payload?.url === "string" && firstUrl === null) {
        firstUrl = payload.url;
      }
    }
    const result: CrosspostResult = { ok: true, target: "mastodon", posts: segments.length };
    if (firstUrl) result.url = firstUrl;
    return result;
  } catch (error) {
    return partialFailure("mastodon", String((error as Error)?.message ?? error), posted, firstUrl);
  }
}

async function uploadBlueskyAttachment(
  service: string,
  session: Record<string, unknown>,
  attachment: CrosspostAttachment,
  options: CrosspostOptions
): Promise<Record<string, unknown>> {
  const accessJwt = session.accessJwt as string;
  const did = session.did as string;
  const media = await fetchAttachment(attachment, ATTACHMENT_LIMITS.bluesky);
  const alt = attachment.altText ?? "";
  if (media.contentType.startsWith("image/")) {
    const blob = await uploadBlueskyImageBlob(service, accessJwt, media);
    return {
      $type: "app.bsky.embed.images",
      images: [{ alt, image: blob }]
    };
  }
  if (media.contentType === "video/mp4") {
    const videoBlob = await uploadBlueskyVideoBlob(service, did, accessJwt, session.didDoc, attachment, media.blob, options);
    return {
      $type: "app.bsky.embed.video",
      video: videoBlob,
      alt
    };
  }
  if (media.contentType.startsWith("video/")) {
    throw new Error(`Bluesky video crosspost attachments must be MP4 videos (received ${media.contentType})`);
  }
  throw new Error("Bluesky crosspost attachments must be images or MP4 videos");
}

async function uploadBlueskyImageBlob(
  service: string,
  accessJwt: string,
  media: { blob: Blob; contentType: string }
): Promise<Record<string, unknown>> {
  const uploaded = await withNetworkTimeout(async (signal) => {
    const response = await fetch(`${service}/xrpc/com.atproto.repo.uploadBlob`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${accessJwt}`,
        "content-type": media.contentType
      },
      body: media.blob,
      signal
    });
    if (!response.ok) {
      throw new Error(`Bluesky media upload HTTP ${response.status}`);
    }
    return (await response.json()) as { blob?: unknown };
  }, NETWORK_TIMEOUTS.mediaTransfer);
  if (!isRecord(uploaded.blob)) {
    throw new Error("Bluesky media response was malformed");
  }
  return uploaded.blob;
}

async function uploadBlueskyVideoBlob(
  service: string,
  did: string,
  accessJwt: string,
  didDoc: unknown,
  attachment: CrosspostAttachment,
  blob: Blob,
  options: CrosspostOptions
): Promise<Record<string, unknown>> {
  const pdsAud = deriveBlueskyPdsAudience(service, didDoc);
  const serviceToken = await requestBlueskyServiceAuth(service, accessJwt, pdsAud);
  const uploadName = safeMp4Filename(attachment.filename);
  const uploadUrl =
    `${BLUESKY_VIDEO_SERVICE}/xrpc/app.bsky.video.uploadVideo` +
    `?did=${encodeURIComponent(did)}&name=${encodeURIComponent(uploadName)}`;

  const initial = await withNetworkTimeout(async (signal) => {
    const response = await fetch(uploadUrl, {
      method: "POST",
      credentials: "omit",
      redirect: "error",
      headers: {
        authorization: `Bearer ${serviceToken}`,
        "content-type": "video/mp4"
      },
      body: blob,
      signal
    });
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    // Bluesky returns HTTP 409 with the existing jobStatus/blob when the same video was already uploaded.
    if (!response.ok && response.status !== 409) {
      throw new Error(`Bluesky video upload HTTP ${response.status}`);
    }
    return { status: response.status, payload };
  }, uploadTimeout(blob));

  const initialStatus = unwrapBlueskyJobStatus(initial.payload);
  if (initialStatus.state === "JOB_STATE_COMPLETED" && isRecord(initialStatus.blob)) {
    return initialStatus.blob;
  }
  if (initialStatus.state === "JOB_STATE_FAILED") {
    throw new Error(initialStatus.error ?? initialStatus.message ?? "Bluesky video processing failed");
  }
  const jobId = initialStatus.jobId;
  if (!jobId) {
    if (initial.status === 409) {
      throw new Error(initialStatus.error ?? initialStatus.message ?? "Bluesky video upload HTTP 409");
    }
    throw new Error("Bluesky video upload response missing jobId");
  }

  const ready = await waitUntilProcessed(options, async (remainingMs) => {
    const statusPayload = await withNetworkTimeout(async (signal) => {
      const response = await fetch(
        `${BLUESKY_VIDEO_SERVICE}/xrpc/app.bsky.video.getJobStatus?jobId=${encodeURIComponent(jobId)}`,
        {
          method: "GET",
          credentials: "omit",
          redirect: "error",
          headers: { authorization: `Bearer ${serviceToken}` },
          signal
        }
      );
      if (!response.ok) {
        throw new Error(`Bluesky video job status HTTP ${response.status}`);
      }
      return (await response.json()) as unknown;
    }, Math.min(NETWORK_TIMEOUTS.crosspost, remainingMs));

    const status = unwrapBlueskyJobStatus(statusPayload);
    if (status.state === "JOB_STATE_COMPLETED") {
      if (!isRecord(status.blob)) {
        throw new Error("Bluesky video completed without a media blob");
      }
      return status.blob;
    }
    if (status.state === "JOB_STATE_FAILED") {
      throw new Error(status.error ?? status.message ?? "Bluesky video processing failed");
    }
    return null;
  });
  if (!ready) throw new Error("Bluesky video processing timed out");
  return ready;
}

function uploadTimeout(blob: Blob): number {
  return Math.max(NETWORK_TIMEOUTS.mediaTransfer, (blob.size / UPLOAD_MIN_BYTES_PER_SECOND) * 1_000);
}

/** Asks until `check` has an answer, and gives null when the wait runs out first. */
async function waitUntilProcessed<T>(
  options: CrosspostOptions,
  check: (remainingMs: number) => Promise<T | null>
): Promise<T | null> {
  const maxPolls = Math.max(1, Math.min(PROCESSING_MAX_POLLS, Math.trunc(options.videoMaxPolls ?? PROCESSING_MAX_POLLS)));
  const pollIntervalMs = Math.max(5, Math.min(10_000, Math.trunc(options.videoPollIntervalMs ?? PROCESSING_POLL_INTERVAL_MS)));
  const maxWaitMs = Math.max(50, Math.min(PROCESSING_MAX_WAIT_MS, Math.trunc(options.videoMaxWaitMs ?? PROCESSING_MAX_WAIT_MS)));
  const deadline = Date.now() + maxWaitMs;

  for (let attempt = 0; attempt < maxPolls; attempt += 1) {
    if (attempt > 0) {
      const remainingBeforeSleep = deadline - Date.now();
      if (remainingBeforeSleep <= pollIntervalMs) break;
      await new Promise<void>((resolve) => {
        setTimeout(resolve, pollIntervalMs);
      });
    }
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) break;
    const answer = await check(remainingMs);
    if (answer !== null) return answer;
  }
  return null;
}

function deriveBlueskyPdsAudience(service: string, didDoc: unknown): string {
  let endpoint = service;
  if (isRecord(didDoc) && Array.isArray(didDoc.service)) {
    for (const item of didDoc.service) {
      if (!isRecord(item)) continue;
      if (item.id === "#atproto_pds" || item.type === "AtprotoPersonalDataServer") {
        if (typeof item.serviceEndpoint === "string") {
          try {
            const parsed = new URL(item.serviceEndpoint);
            if (parsed.protocol === "https:" && !isPrivateOrDisallowedHost(parsed.hostname)) {
              endpoint = parsed.href;
              break;
            }
          } catch {
            // Ignore malformed didDoc serviceEndpoint and fall back to the configured service.
          }
        }
      }
    }
  }
  const host = new URL(endpoint).hostname.toLowerCase();
  return `did:web:${host}`;
}

async function requestBlueskyServiceAuth(
  service: string,
  accessJwt: string,
  aud: string
): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + 1_800;
  const url =
    `${service}/xrpc/com.atproto.server.getServiceAuth` +
    `?aud=${encodeURIComponent(aud)}&lxm=com.atproto.repo.uploadBlob&exp=${exp}`;
  const payload = await withNetworkTimeout(async (signal) => {
    const response = await fetch(url, {
      method: "GET",
      credentials: "omit",
      redirect: "error",
      headers: { authorization: `Bearer ${accessJwt}` },
      signal
    });
    if (!response.ok) {
      throw new Error(`Bluesky service auth HTTP ${response.status}`);
    }
    return (await response.json()) as { token?: unknown };
  }, NETWORK_TIMEOUTS.crosspost);
  if (typeof payload?.token !== "string" || payload.token.length === 0) {
    throw new Error("Bluesky service auth response missing token");
  }
  return payload.token;
}

function unwrapBlueskyJobStatus(payload: unknown): {
  jobId: string | null;
  state: string | null;
  blob: unknown;
  error: string | null;
  message: string | null;
} {
  const outer = isRecord(payload) ? payload : {};
  const inner = isRecord(outer.jobStatus) ? outer.jobStatus : outer;
  return {
    jobId: typeof inner.jobId === "string" && inner.jobId.length > 0 ? inner.jobId : null,
    state: typeof inner.state === "string" ? inner.state : null,
    blob: inner.blob,
    error: typeof inner.error === "string" && inner.error.length > 0 ? inner.error : null,
    message: typeof inner.message === "string" && inner.message.length > 0 ? inner.message : null
  };
}

function safeMp4Filename(value: string): string {
  const base = safeFilename(value);
  return base.toLowerCase().endsWith(".mp4") ? base : `${base}.mp4`;
}

async function uploadMastodonMedia(
  { instance, token }: IntegrationSettings["mastodon"],
  attachment: CrosspostAttachment,
  limits: MastodonLimits,
  options: CrosspostOptions
): Promise<string> {
  const media = await fetchAttachment(attachment, limits);
  if (!media.contentType.startsWith("image/") && !media.contentType.startsWith("video/")) {
    throw new Error(`Mastodon attachment must be an image or video (received ${media.contentType})`);
  }
  const form = new FormData();
  form.append("file", media.blob, safeFilename(imageFilename(attachment.filename, media.contentType)));
  if (attachment.altText) {
    form.append("description", Array.from(attachment.altText).slice(0, limits.description).join(""));
  }
  const { uploaded, processing } = await withNetworkTimeout(async (signal) => {
    const response = await fetch(`${instance}/api/v2/media`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: form,
      signal
    });
    if (!response.ok) {
      throw new Error(`Mastodon media upload HTTP ${response.status}`);
    }
    return { uploaded: (await response.json()) as { id?: unknown }, processing: response.status === 202 };
  }, uploadTimeout(media.blob));
  const { id } = uploaded;
  if (typeof id !== "string" || id.length === 0) {
    throw new Error("Mastodon media response missing id");
  }
  // A video is accepted before it's been processed, and a post that names it too early is refused.
  if (processing) {
    const ready = await waitUntilProcessed(options, (remainingMs) =>
      withNetworkTimeout(async (signal) => {
        const response = await fetch(`${instance}/api/v1/media/${encodeURIComponent(id)}`, {
          headers: { authorization: `Bearer ${token}` },
          signal
        });
        if (!response.ok) {
          throw new Error(`Mastodon media processing failed (${response.status})`);
        }
        return response.status === 206 ? null : true;
      }, Math.min(NETWORK_TIMEOUTS.crosspost, remainingMs))
    );
    if (!ready) throw new Error("Mastodon media processing timed out");
  }
  return id;
}

function isPrivateOrDisallowedHost(host: string): boolean {
  const bare = (host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host)
    .toLowerCase()
    .replace(/\.+$/, "");
  if (
    bare === "localhost" ||
    bare.endsWith(".localhost") ||
    bare.endsWith(".local") ||
    bare === "x.com" ||
    bare.endsWith(".x.com") ||
    bare === "twitter.com" ||
    bare.endsWith(".twitter.com") ||
    /^0\./.test(bare) ||
    /^127\./.test(bare) ||
    /^10\./.test(bare) ||
    /^169\.254\./.test(bare) ||
    /^192\.168\./.test(bare) ||
    /^172\.(?:1[6-9]|2\d|3[01])\./.test(bare) ||
    /^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(bare)
  ) {
    return true;
  }
  if (bare.includes(":")) {
    // Reject loopback, unspecified, IPv4-mapped, unique-local (fc00::/7), and link-local (fe80::/10) IPv6 literals.
    if (
      bare === "::" ||
      bare === "::1" ||
      /^(?:0+:){7}0*[01]$/.test(bare) ||
      /^::ffff:/i.test(bare) ||
      /^(?:0+:){5}ffff:/i.test(bare) ||
      /^f[cd][0-9a-f]{2}:/i.test(bare) ||
      /^fe[89ab][0-9a-f]:/i.test(bare)
    ) {
      return true;
    }
  }
  return false;
}

function assertSafeAttachmentUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Media attachment URL is invalid");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("Media attachment URL must use HTTPS");
  }
  const host = parsed.hostname.toLowerCase();
  if (isPrivateOrDisallowedHost(host)) {
    throw new Error("Media attachment URL host is not allowed");
  }
  return parsed.href;
}

interface AttachmentFile {
  blob: Blob;
  contentType: string;
}

/**
 * Reads the attachment, or X's largest smaller copy of it. The original can be more than the service
 * takes, and it's missing when the photo wasn't uploaded in the format this address asks for.
 */
async function fetchAttachment(attachment: CrosspostAttachment, limits: AttachmentLimits): Promise<AttachmentFile> {
  const url = assertSafeAttachmentUrl(attachment.url);
  try {
    return await readAttachment(url, limits);
  } catch (error) {
    for (const smaller of smallerImageUrls(url)) {
      const copy = await readAttachment(smaller, limits).catch(() => null);
      if (copy) return copy;
    }
    throw error;
  }
}

async function readAttachment(url: string, limits: AttachmentLimits): Promise<AttachmentFile> {
  const response = await withNetworkTimeout(
    (signal) => fetch(url, { signal, credentials: "omit", redirect: "error" }),
    NETWORK_TIMEOUTS.mediaTransfer
  );
  if (!response.ok) {
    throw new Error(`Media attachment HTTP ${response.status}`);
  }
  const contentType = normalizeContentType(response.headers.get("content-type"));
  if (!contentType || (!contentType.startsWith("image/") && !contentType.startsWith("video/"))) {
    throw new Error("Media attachment must return an image or video content type");
  }
  const maxBytes = contentType.startsWith("video/") ? limits.video : limits.image;
  const declaredLength = Number.parseInt(response.headers.get("content-length") ?? "", 10);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    void response.body?.cancel().catch(() => undefined);
    throw overLimit(maxBytes);
  }
  const blob = new Blob(await readBoundedResponse(response, maxBytes), { type: contentType });
  if (blob.size === 0) {
    throw new Error("Media attachment was empty");
  }
  return { blob, contentType };
}

function overLimit(maxBytes: number): Error {
  const binary = maxBytes / (1024 * 1024);
  const size = Number.isInteger(binary) ? binary : Math.round(maxBytes / 100_000) / 10;
  return new Error(`Media attachment exceeds the ${size} MB limit`);
}

/** The deadline is for each piece, so a long download runs on and one that stops arriving doesn't. */
async function readBoundedResponse(response: Response, maxBytes: number): Promise<BlobPart[]> {
  if (!response.body) {
    const bytes = await withNetworkTimeout(() => response.arrayBuffer(), NETWORK_TIMEOUTS.mediaTransfer);
    if (bytes.byteLength > maxBytes) throw overLimit(maxBytes);
    return [bytes];
  }

  const reader = response.body.getReader();
  const chunks: BlobPart[] = [];
  let total = 0;
  try {
    while (true) {
      const next = await withNetworkTimeout(() => reader.read(), NETWORK_TIMEOUTS.mediaTransfer);
      if (next.done) return chunks;
      total += next.value.byteLength;
      if (total > maxBytes) throw overLimit(maxBytes);
      chunks.push(next.value as BlobPart);
    }
  } catch (error) {
    void reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
}

function normalizeContentType(value: string | null): string | null {
  const type = value?.split(";", 1)[0]?.trim().toLowerCase();
  return type && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(type) ? type : null;
}

function safeFilename(value: string): string {
  const cleaned = value.replace(/[\\/\u0000-\u001f]/g, "_").trim();
  return cleaned.slice(0, 160) || "aviary-media";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function callBluesky(
  service: string,
  nsid: string,
  input: Record<string, unknown>,
  bearer?: string
): Promise<Record<string, unknown> | null> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (bearer) headers.authorization = `Bearer ${bearer}`;
  return withNetworkTimeout(async (signal) => {
    const response = await fetch(`${service}/xrpc/${nsid}`, {
      method: "POST",
      headers,
      body: JSON.stringify(input),
      signal
    });
    if (!response.ok) {
      throw new Error(`Bluesky ${nsid} HTTP ${response.status}`);
    }
    return (await response.json()) as Record<string, unknown>;
  }, NETWORK_TIMEOUTS.crosspost);
}

function deriveBlueskyUrl(uri: string, handle: string): string {
  const match = /^at:\/\/[^/]+\/app\.bsky\.feed\.post\/(.+)$/.exec(uri);
  const rkey = match?.[1];
  return rkey ? `https://bsky.app/profile/${handle}/post/${rkey}` : `https://bsky.app/profile/${handle}`;
}

export function readComposerText(): string {
  const composer = document.querySelector<HTMLElement>('[data-testid="tweetTextarea_0"]');
  if (!composer) {
    return "";
  }
  // X's rewritten client (December 2026) composes in a plain textarea, whose text is its value;
  // innerText and textContent hold only the initial markup.
  if (composer instanceof HTMLTextAreaElement) {
    return composer.value.trim();
  }
  // Draft.js renders one element per paragraph, and textContent concatenates them with no
  // separator -- so a two-paragraph draft arrived here as a single run and the blank-line split
  // that drives thread mode could never fire from the real composer.
  const blocks = Array.from(composer.querySelectorAll<HTMLElement>('[data-block="true"]'));
  if (blocks.length > 0) {
    return blocks
      .map((block) => block.textContent ?? "")
      .join("\n\n")
      .trim();
  }
  return (composer.innerText ?? composer.textContent ?? "").trim();
}
