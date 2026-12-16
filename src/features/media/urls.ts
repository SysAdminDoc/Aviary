export interface NormalizedImage {
  url: string;
  fallbackUrls: string[];
  format: "jpg" | "png" | "webp";
  mediaId: string | null;
}

const IMAGE_HOST = "pbs.twimg.com";
const FORMAT_PRIORITY = ["jpg", "png", "webp"] as const;

export interface NormalizeImageOptions {
  /** When false the served size is kept instead of being upgraded to `name=orig`. */
  preferOriginal?: boolean;
}

export function normalizeImageUrl(
  rawUrl: string,
  options: NormalizeImageOptions = {}
): NormalizedImage | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl, "https://x.com");
  } catch {
    return null;
  }

  if (parsed.hostname !== IMAGE_HOST) {
    return null;
  }
  if (VIDEO_THUMB_PATH.test(parsed.pathname)) {
    return normalizeVideoThumb(parsed, options);
  }
  if (!parsed.pathname.startsWith("/media/")) {
    return null;
  }

  const params = parsed.searchParams;
  const requestedFormat = (params.get("format") ?? "").toLowerCase();
  const pathFormat = /\.([a-z0-9]+)$/i.exec(parsed.pathname)?.[1]?.toLowerCase() ?? "";
  const validatedPathFormat = pathFormat === "jpeg" ? "jpg" : pathFormat;
  const format = (FORMAT_PRIORITY as readonly string[]).includes(requestedFormat)
    ? (requestedFormat as NormalizedImage["format"])
    : (FORMAT_PRIORITY as readonly string[]).includes(validatedPathFormat)
      ? (validatedPathFormat as NormalizedImage["format"])
      : "jpg";

  params.set("format", format);
  const preferOriginal = options.preferOriginal ?? true;
  if (preferOriginal) {
    params.set("name", "orig");
  } else if (!params.has("name")) {
    params.set("name", "large");
  }

  const mediaId = mediaIdFromPath(parsed.pathname);
  const fallbackUrls: string[] = [];
  if (preferOriginal) {
    const fallbackParams = new URLSearchParams(params);
    fallbackParams.set("name", "4096x4096");
    fallbackUrls.push(`${parsed.origin}${parsed.pathname}?${fallbackParams.toString()}`);
  }
  return {
    url: `${parsed.origin}${parsed.pathname}?${params.toString()}`,
    fallbackUrls,
    format,
    mediaId
  };
}

/**
 * A video's or GIF's poster frame: `/amplify_video_thumb/<id>/img/<name>`,
 * `/ext_tw_video_thumb/<id>/pu/img/<name>`, or `/tweet_video_thumb/<name>`, with or without an
 * extension. X's rebuilt client (December 2026) writes posters as `...?format=jpg&name=medium`.
 */
const VIDEO_THUMB_PATH = /^\/(?:amplify_video_thumb|ext_tw_video_thumb|tweet_video_thumb)\//;

/**
 * Poster frames exist only as JPEG (checked 2026-12-16: `format=png` and `format=webp` are 404),
 * and a path that keeps its `.jpg` ignores `name`, so the extension is dropped before asking for
 * `name=orig`. The URL the page displayed is kept as the fallback, because it is known to exist.
 */
function normalizeVideoThumb(parsed: URL, options: NormalizeImageOptions): NormalizedImage | null {
  const stem = parsed.pathname.replace(/\.(?:jpe?g|png|webp)$/i, "");
  const mediaId = videoThumbIdFromPath(stem);
  if (!mediaId) {
    return null;
  }
  const params = new URLSearchParams({ format: "jpg" });
  const preferOriginal = options.preferOriginal ?? true;
  params.set("name", preferOriginal ? "orig" : parsed.searchParams.get("name") ?? "large");
  const url = `${parsed.origin}${stem}?${params.toString()}`;
  const shown = parsed.href;
  return { url, fallbackUrls: shown === url ? [] : [shown], format: "jpg", mediaId };
}

function videoThumbIdFromPath(pathname: string): string | null {
  const numbered = /^\/(?:amplify_video_thumb|ext_tw_video_thumb)\/(\d{6,})\//.exec(pathname);
  if (numbered) {
    return numbered[1] ?? null;
  }
  return /^\/tweet_video_thumb\/([A-Za-z0-9_-]{6,})$/.exec(pathname)?.[1] ?? null;
}

export function mediaIdFromPath(pathname: string): string | null {
  const match = /\/media\/([A-Za-z0-9_-]{6,})(?:\.[A-Za-z0-9]+)?$/.exec(pathname);
  return match?.[1] ?? null;
}

export function tweetIdFromHref(href: string | null | undefined): string | null {
  if (!href) {
    return null;
  }
  const match = /\/status(?:es)?\/(\d{6,})/.exec(href);
  return match?.[1] ?? null;
}
