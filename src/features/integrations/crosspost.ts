import { isSafeCredentialedUrl, type IntegrationSettings } from "../../platform/settings.ts";
import { NETWORK_TIMEOUTS, withNetworkTimeout } from "../../platform/network.ts";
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
}

export interface CrosspostResult {
  ok: boolean;
  target: CrosspostTarget;
  url?: string;
  error?: string;
  posts?: number;
}

/** Post length limits, counted in graphemes because that is what both platforms count. */
export const TARGET_LIMITS: Record<CrosspostTarget, number> = {
  bluesky: 300,
  mastodon: 500
};

export const ATTACHMENT_LIMITS = {
  photo: 10 * 1024 * 1024,
  thumbnail: 10 * 1024 * 1024,
  video: 50 * 1024 * 1024
} as const;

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

/**
 * Splits a block that is over the limit, preferring a word boundary.
 *
 * The old code sliced Bluesky segments to 300 UTF-16 units and posted the rest nowhere -- silent
 * content loss -- while Mastodon got no chunking at all and simply returned HTTP 422. The comment
 * on splitForThread had promised this since the feature shipped.
 */
export function chunkToLimit(text: string, limit: number): string[] {
  const units = graphemes(text);
  if (units.length <= limit) {
    return [text];
  }

  const chunks: string[] = [];
  let index = 0;
  while (index < units.length) {
    let take = Math.min(limit, units.length - index);
    if (index + take < units.length) {
      // Back up to the last space in this window so words are not cut in half. If there is none
      // (a long URL, or a script written without spaces), take the whole window.
      const window = units.slice(index, index + take);
      const lastSpace = window.lastIndexOf(" ");
      if (lastSpace > limit * 0.5) {
        take = lastSpace;
      }
    }
    chunks.push(units.slice(index, index + take).join("").trim());
    index += take;
  }
  return chunks.filter((chunk) => chunk.length > 0);
}

export function segmentsForTarget(
  text: string,
  target: CrosspostTarget,
  asThread: boolean
): string[] {
  const blocks = asThread ? splitForThread(text) : [text];
  return blocks.flatMap((block) => chunkToLimit(block, TARGET_LIMITS[target]));
}

export async function crosspost(
  integrations: IntegrationSettings,
  request: CrosspostRequest
): Promise<CrosspostResult> {
  assertOutboundAllowed("The crosspost");
  if (request.text.trim().length === 0) {
    return { ok: false, target: request.target, error: "Empty post body" };
  }
  const segments = segmentsForTarget(request.text, request.target, request.asThread === true);
  if (segments.length === 0) {
    return { ok: false, target: request.target, error: "Empty post body" };
  }
  if (request.target === "bluesky") {
    return postToBluesky(integrations.bluesky, segments, request.attachment);
  }
  return postToMastodon(integrations.mastodon, segments, request.attachment);
}

async function postToBluesky(
  config: IntegrationSettings["bluesky"],
  segments: readonly string[],
  attachment?: CrosspostAttachment
): Promise<CrosspostResult> {
  if (!config.enabled) return { ok: false, target: "bluesky", error: "Bluesky integration disabled" };
  if (!config.service || !config.handle || !config.appPassword) {
    return { ok: false, target: "bluesky", error: "Bluesky credentials missing" };
  }
  if (!isSafeCredentialedUrl(config.service)) {
    return { ok: false, target: "bluesky", error: "Bluesky service must use HTTPS (or loopback HTTP)." };
  }
  // Declared outside the try: a throw mid-thread has still published everything before it, and
  // the catch has to be able to say so.
  let firstUri: string | null = null;
  let posted = 0;
  try {
    const session = await callBluesky(config.service, "com.atproto.server.createSession", {
      identifier: config.handle,
      password: config.appPassword
    });
    if (!session || typeof session.accessJwt !== "string" || typeof session.did !== "string") {
      return { ok: false, target: "bluesky", error: "Bluesky session response was malformed" };
    }
    const uploadedBlob = attachment
      ? await uploadBlueskyImage(config.service, session.accessJwt, attachment)
      : null;
    let rootRef: { uri: string; cid: string } | null = null;
    let parentRef: { uri: string; cid: string } | null = null;
    for (const segment of segments) {
      const record: Record<string, unknown> = {
        text: segment,
        createdAt: new Date().toISOString(),
        $type: "app.bsky.feed.post"
      };
      if (rootRef && parentRef) {
        record.reply = {
          root: rootRef,
          parent: parentRef
        };
      }
      if (uploadedBlob && !rootRef) {
        record.embed = {
          $type: "app.bsky.embed.images",
          images: [{ alt: "", image: uploadedBlob }]
        };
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

async function postToMastodon(
  config: IntegrationSettings["mastodon"],
  segments: readonly string[],
  attachment?: CrosspostAttachment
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
    const mediaId = attachment ? await uploadMastodonMedia(config.instance, config.token, attachment) : null;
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

async function uploadBlueskyImage(
  service: string,
  accessJwt: string,
  attachment: CrosspostAttachment
): Promise<Record<string, unknown>> {
  const media = await fetchAttachment(attachment);
  if (!media.contentType.startsWith("image/")) {
    throw new Error("Bluesky crosspost attachments must be images");
  }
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

async function uploadMastodonMedia(
  instance: string,
  token: string,
  attachment: CrosspostAttachment
): Promise<string> {
  const media = await fetchAttachment(attachment);
  if (!media.contentType.startsWith("image/") && !media.contentType.startsWith("video/")) {
    throw new Error(`Mastodon attachment must be an image or video (received ${media.contentType})`);
  }
  const form = new FormData();
  form.append("file", media.blob, safeFilename(attachment.filename));
  const uploaded = await withNetworkTimeout(async (signal) => {
    const response = await fetch(`${instance}/api/v1/media`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: form,
      signal
    });
    if (!response.ok) {
      throw new Error(`Mastodon media upload HTTP ${response.status}`);
    }
    return (await response.json()) as { id?: unknown };
  }, NETWORK_TIMEOUTS.mediaTransfer);
  if (typeof uploaded.id !== "string" || uploaded.id.length === 0) {
    throw new Error("Mastodon media response missing id");
  }
  return uploaded.id;
}

function isPrivateOrDisallowedHost(host: string): boolean {
  const bare = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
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

async function fetchAttachment(
  attachment: CrosspostAttachment
): Promise<{ blob: Blob; contentType: string }> {
  const safeUrl = assertSafeAttachmentUrl(attachment.url);
  return withNetworkTimeout(async (signal) => {
    const response = await fetch(safeUrl, {
      signal,
      credentials: "omit",
      redirect: "error"
    });
    if (!response.ok) {
      throw new Error(`Media attachment HTTP ${response.status}`);
    }
    const contentType = normalizeContentType(response.headers.get("content-type"));
    if (!contentType || (!contentType.startsWith("image/") && !contentType.startsWith("video/"))) {
      throw new Error("Media attachment must return an image or video content type");
    }
    const maxBytes = ATTACHMENT_LIMITS[attachment.kind ?? "photo"];
    const declaredLength = Number.parseInt(response.headers.get("content-length") ?? "", 10);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      throw new Error(`Media attachment exceeds the ${Math.round(maxBytes / (1024 * 1024))} MiB limit`);
    }
    const bytes = await readBoundedResponse(response, maxBytes);
    if (bytes.byteLength === 0) {
      throw new Error("Media attachment was empty");
    }
    return { blob: new Blob([bytes.buffer as ArrayBuffer], { type: contentType }), contentType };
  }, NETWORK_TIMEOUTS.mediaTransfer);
}

async function readBoundedResponse(response: Response, maxBytes: number): Promise<Uint8Array> {
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > maxBytes) {
      throw new Error(`Media attachment exceeds the ${Math.round(maxBytes / (1024 * 1024))} MiB limit`);
    }
    return bytes;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      const chunk = next.value as Uint8Array;
      total += chunk.byteLength;
      if (total > maxBytes) {
        throw new Error(`Media attachment exceeds the ${Math.round(maxBytes / (1024 * 1024))} MiB limit`);
      }
      chunks.push(chunk);
    }
  } catch (error) {
    try {
      await reader.cancel();
    } catch {
      // The response may already be closed; preserve the size/error result.
    }
    throw error;
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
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
