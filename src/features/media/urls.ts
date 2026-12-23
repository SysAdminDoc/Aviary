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
  /** The photo's address in X's own response, which still ends in the format it was uploaded in. */
  uploadedAs?: string | null;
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

  const mediaId = mediaIdFromPath(parsed.pathname);
  const address = (format: NormalizedImage["format"], name: string): string => {
    const query = new URLSearchParams(params);
    query.set("format", format);
    query.set("name", name);
    return `${parsed.origin}${parsed.pathname}?${query.toString()}`;
  };
  if (!(options.preferOriginal ?? true)) {
    return { url: address(format, params.get("name") ?? "large"), fallbackUrls: [], format, mediaId };
  }
  // `name=orig` answers only in the format the photo was uploaded in (checked 2026-12-23 on five
  // JPEG and five PNG uploads). The page asks for WebP whatever that was, and every other size is
  // converted on request, so the wrong format quietly ends in a smaller copy.
  const uploaded = uploadedFormat(options.uploadedAs, mediaId);
  const formats = uploaded ? [uploaded] : format === "webp" ? (["jpg", "png"] as const) : [format];
  const [first, ...others] = formats.map((candidate) => address(candidate, "orig"));
  return {
    url: first!,
    fallbackUrls: [...others, address(formats[0]!, "4096x4096")],
    format: formats[0]!,
    mediaId
  };
}

function uploadedFormat(address: string | null | undefined, mediaId: string | null): NormalizedImage["format"] | null {
  const [, id, extension] = /\/media\/([A-Za-z0-9_-]{6,})\.(jpe?g|png|webp)(?:[?#]|$)/i.exec(address ?? "") ?? [];
  if (!extension || id !== mediaId) return null;
  return extension.toLowerCase().replace("jpeg", "jpg") as NormalizedImage["format"];
}

/** True for the address that returns the uploaded file, or nothing. */
export function isOriginalImageUrl(url: string): boolean {
  return /[?&]name=orig(?:&|$)/.test(url);
}

/** X's own smaller JPEG copies of a photo, largest first, for a service that won't take the original. */
export function smallerImageUrls(url: string): string[] {
  const parsed = new URL(url);
  if (parsed.hostname !== IMAGE_HOST || !parsed.searchParams.has("name")) return [];
  return ["4096x4096", "large", "medium"].map((name) => {
    parsed.searchParams.set("format", "jpg");
    parsed.searchParams.set("name", name);
    return parsed.href;
  });
}

/** Names a file after the image it holds: a PNG that turned up on the second try, a GIF made from an MP4. */
export function imageFilename(filename: string, fetched: string | null | undefined): string {
  const format = /(?:[?&]format=|^image\/)(jpe?g|png|webp)(?:&|$)/i.exec(fetched ?? "")?.[1]?.toLowerCase();
  if (/^image\/gif$/i.test(fetched ?? "")) return filename.replace(/\.mp4$/i, ".gif");
  if (!format) return filename;
  return filename.replace(/\.(?:jpe?g|png|webp)$/i, `.${format.replace("jpeg", "jpg")}`);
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
