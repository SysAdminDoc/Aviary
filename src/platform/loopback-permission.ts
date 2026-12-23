/**
 * Queries Chrome's split Local Network Access `loopback-network` permission (Chrome 142+)
 * without assuming the browser supports that permission name.
 *
 * Kept free of DOM, media, and settings imports so extension-options, aria2, and yt-dlp
 * transport can share one tiny helper without inflating any bundle.
 */

export type LoopbackPermissionState = "granted" | "prompt" | "denied" | "unsupported";

export async function queryLoopbackNetworkPermission(): Promise<LoopbackPermissionState> {
  const permissions = globalThis.navigator?.permissions;
  if (!permissions || typeof permissions.query !== "function") {
    return "unsupported";
  }
  try {
    const status = await permissions.query({ name: "loopback-network" as PermissionName });
    if (status?.state === "granted" || status?.state === "prompt" || status?.state === "denied") {
      return status.state;
    }
    return "unsupported";
  } catch {
    return "unsupported";
  }
}

export function isLoopbackUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    return (
      host === "localhost" ||
      host === "::1" ||
      host.endsWith(".localhost") ||
      /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
    );
  } catch {
    return false;
  }
}

function loopbackPermissionAdvice(state: LoopbackPermissionState): string | null {
  if (state === "denied") {
    return "Local network access (loopback-network) is denied. Allow Local Network Access in browser site settings or grant helper host access on Aviary's Options page.";
  }
  if (state === "prompt") {
    return "Local network access (loopback-network) requires approval. Allow the browser's Local Network Access prompt or grant helper host access on Aviary's Options page.";
  }
  return null;
}

export async function describeLoopbackFailure(url: string, fallbackError: string): Promise<string> {
  if (!isLoopbackUrl(url)) {
    return fallbackError;
  }
  const state = await queryLoopbackNetworkPermission();
  const advice = loopbackPermissionAdvice(state);
  if (!advice) {
    return fallbackError;
  }
  const trimmed = fallbackError.trim();
  return trimmed.length > 0 ? `${trimmed} (${advice})` : advice;
}
