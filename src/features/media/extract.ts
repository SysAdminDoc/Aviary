import { describedAlt } from "./alt-text.ts";
import { normalizeImageUrl, tweetIdFromHref, type NormalizedImage } from "./urls.ts";
import type { CapturedMediaMetadata } from "./media-metadata.ts";
import { handleFromProfileHref } from "../../platform/handles.ts";
import { readInlineDisplayRaw } from "../../platform/inline-text.ts";
import { POST_TIME_SELECTOR, postStatusId, snowflakeTime } from "../../platform/x-dom-adapter.ts";
import {
  VIDEO_CONTAINER_SELECTOR,
  extractVideo,
  videoContainers,
  type ExtractedVideo,
  type SubtitleTrack,
  type VideoVariant
} from "./video-extract.ts";

export interface ExtractedAudio {
  container: HTMLElement;
  variants: VideoVariant[];
  preferred: VideoVariant | null;
}

export interface ExtractedSubtitle {
  container: HTMLElement;
  track: SubtitleTrack;
}

export interface ExtractedMedia {
  kind: "photo" | "thumbnail" | "video" | "audio" | "subtitle";
  source: HTMLElement;
  image?: NormalizedImage;
  /** What the photo's author wrote about it. Kept with the address, because X reuses `source`. */
  altText?: string;
  video?: ExtractedVideo;
  audio?: ExtractedAudio;
  subtitle?: ExtractedSubtitle;
  /** Whose media this actually is. Not always the post it was found in. */
  owner: MediaOwner;
  /** Creation timestamp of the owning post or quote, when available. */
  ownerPostDate?: string | null;
}

/**
 * Where a piece of media inside an `article` really came from.
 *
 * A timeline post can carry three kinds of media in one subtree: its own, a quoted post's, and a
 * link card's. Everything here walked the whole article and assigned all of it to the outer post,
 * so saving a photo out of a quote wrote it under the quoting account's handle -- the exact
 * complaint filed against every feed downloader in this lineage.
 */
export type MediaScope = "post" | "quote" | "card";

export interface MediaOwner {
  scope: MediaScope;
  tweetId: string | null;
  handle: string | null;
  authorId?: string | null;
  text: string;
}

export interface ExtractedTweet {
  article: Element;
  tweetId: string | null;
  handle: string | null;
  authorId?: string | null;
  text: string;
  postDate?: string | null;
  media: ExtractedMedia[];
}

export interface ExtractTweetOptions {
  /** Mirrors `settings.media.preferOriginalImages`; defaults to the original-quality rewrite. */
  preferOriginalImages?: boolean;
  /** Resolves page-world media metadata for a DOM player backed by a `blob:` URL or photo attribution. */
  mediaMetadata?: (args: {
    tweetId: string | null;
    mediaId: string | null;
    poster: string | null;
    includePhoto?: boolean;
  }) => CapturedMediaMetadata | null;
}

/**
 * A quoted post inside another post.
 *
 * X has shipped three shapes for this and still renders more than one: the named test id, the
 * labelled region, and -- most commonly on current Home -- a focusable `div[role="link"]` with no
 * test id at all, identified by the fact that it carries a second author header. The bare
 * `role="link"` form needs that second test, because X uses the role widely for things that are
 * not quotes.
 */
export const QUOTE_BOUNDARY_SELECTOR =
  '[data-testid="quoteTweet"], [aria-labelledby="quoted"], div[role="link"][tabindex="0"]';

/** A link preview. Its media belongs to the page linked, not to the post or its author. */
export const CARD_BOUNDARY_SELECTOR = '[data-testid="card.wrapper"]';

/** The quoted post an article carries, if it carries one. */
export function quotedPost(article: Element): Element | null {
  for (const candidate of Array.from(article.querySelectorAll(QUOTE_BOUNDARY_SELECTOR))) {
    if (isQuoteBoundary(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * A tile of the profile media tab's Photos view on X's rebuilt client (seen 2026-12-24): a grid of
 * `div[role=link][data-href=/<handle>/status/<id>]` holding `a[href=.../photo/<n>]` and its image,
 * with no post, author line or text around it. The Videos view is still a timeline of posts.
 */
export const PHOTO_GRID_TILE_SELECTOR = '[role="listitem"] > [role="link"][data-href*="/status/"]';

/** Reads a Photos grid tile as a post with only its photos; the owner comes from the tile's link. */
export function extractPhotoGridTile(tile: Element, options: ExtractTweetOptions = {}): ExtractedTweet | null {
  const href = tile.getAttribute("data-href");
  const tweetId = tweetIdFromHref(href);
  if (!tweetId) return null;
  const handle = handleFromProfileHref(href, { lowercase: false });
  const postDate = snowflakeTime(tweetId);
  const owner: MediaOwner = { scope: "post", tweetId, handle, text: "" };
  const imageOptions = { preferOriginal: options.preferOriginalImages ?? true };
  const media: ExtractedMedia[] = [];
  for (const img of Array.from(tile.querySelectorAll<HTMLImageElement>('a[href*="/photo/"] img'))) {
    const normalized = normalizeImageUrl(img.src, imageOptions);
    if (!normalized) continue;
    const captured = options.mediaMetadata?.({
      tweetId,
      mediaId: normalized.mediaId,
      poster: normalized.url,
      includePhoto: true
    });
    const altText = describedAlt(img.alt);
    media.push({
      kind: "photo",
      source: img,
      image: normalizeImageUrl(img.src, { ...imageOptions, uploadedAs: captured?.poster ?? null }) ?? normalized,
      ...(altText ? { altText } : {}),
      owner,
      ownerPostDate: postDate
    });
  }
  return media.length > 0 ? { article: tile, tweetId, handle, text: "", postDate, media } : null;
}

const MEDIA_VIEWER_PATH = /^\/([A-Za-z0-9_]{1,15})\/status\/(\d{1,25})\/(photo|video)\/([1-9]\d*)\/?$/;
export const VIEWER_DIALOG_SELECTOR = '[role="dialog"], [aria-modal="true"], dialog[open]';
const VIEWER_PHOTO_SELECTOR = 'img[src*="pbs.twimg.com/media/"]';

export interface ExtractedMediaViewer {
  dialog: Element;
  tweet: ExtractedTweet;
  /** The item on show, 0-based, as the post's own buttons number it. */
  index: number;
}

/**
 * The viewer draws media outside the post. Use the address for ownership and the largest
 * visible item for swipes. Without layout, the address's item number picks it.
 */
export function extractMediaViewer(
  root: ParentNode,
  pathname: string,
  options: ExtractTweetOptions = {}
): ExtractedMediaViewer | null {
  const address = MEDIA_VIEWER_PATH.exec(pathname);
  if (!address) return null;
  const handle = address[1] ?? null;
  const tweetId = address[2] ?? null;
  const index = Number(address[4]) - 1;
  const postDate = tweetId ? snowflakeTime(tweetId) : null;
  for (const dialog of Array.from(root.querySelectorAll(VIEWER_DIALOG_SELECTOR))) {
    if (dialog.closest('[hidden], [aria-hidden="true"], dialog:not([open])')) continue;
    if (address[3] === "video") {
      const player = viewerItem<HTMLVideoElement>(dialog, "video", index);
      if (!player) continue;
      // Some viewers omit the timeline's player wrapper; fall back to the video element itself so
      // a sibling or side-panel <video> under the same parent can never shadow it.
      const container = player.closest<HTMLElement>(VIDEO_CONTAINER_SELECTOR) ?? player;
      if (!dialog.contains(container)) continue;
      const { video, captured } = readPlayer(container, tweetId, options);
      if (!video) continue;
      const owner: MediaOwner = {
        scope: "post", tweetId, handle: captured?.authorHandle ?? handle, text: "",
        ...(captured?.authorId ? { authorId: captured.authorId } : {})
      };
      const media: ExtractedMedia = { kind: "video", source: container, video, owner, ownerPostDate: postDate };
      return { dialog, index, tweet: { article: dialog, tweetId, handle: owner.handle, text: "", postDate, media: [media] } };
    }
    const shown = viewerItem<HTMLImageElement>(dialog, VIEWER_PHOTO_SELECTOR, index);
    if (!shown) continue;
    const imageOptions = { preferOriginal: options.preferOriginalImages ?? true };
    const normalized = normalizeImageUrl(shown.src, imageOptions);
    if (!normalized) continue;
    const captured = options.mediaMetadata?.({
      tweetId,
      mediaId: normalized.mediaId,
      poster: normalized.url,
      includePhoto: true
    });
    const owner: MediaOwner = { scope: "post", tweetId, handle: captured?.authorHandle ?? handle, text: "" };
    const altText = describedAlt(shown.alt);
    const media: ExtractedMedia = {
      kind: "photo",
      source: shown,
      image: normalizeImageUrl(shown.src, { ...imageOptions, uploadedAs: captured?.poster ?? null }) ?? normalized,
      ...(altText ? { altText } : {}),
      owner,
      ownerPostDate: postDate
    };
    return {
      dialog,
      index,
      tweet: { article: dialog, tweetId, handle: owner.handle, text: "", postDate, media: [media] }
    };
  }
  return null;
}

function viewerItem<T extends HTMLElement>(dialog: Element, selector: string, index: number): T | undefined {
  const items = Array.from(dialog.querySelectorAll<T>(selector))
    .filter((item) => !item.closest("article") && item.closest(VIEWER_DIALOG_SELECTOR) === dialog);
  const view = items[0]?.ownerDocument.defaultView;
  const fallback = items[index] ?? items[0];
  if (!view) return fallback;
  let best: T | undefined;
  let bestArea = 0;
  for (const item of items) {
    const box = item.getBoundingClientRect();
    const width = Math.min(box.right, view.innerWidth) - Math.max(box.left, 0);
    const height = Math.min(box.bottom, view.innerHeight) - Math.max(box.top, 0);
    const area = width > 0 && height > 0 ? width * height : 0;
    if (area > bestArea) {
      best = item;
      bestArea = area;
    }
  }
  return best ?? fallback;
}

function readPlayer(container: HTMLElement, tweetId: string | null, options: ExtractTweetOptions) {
  const videoEl =
    container.tagName === "VIDEO"
      ? (container as HTMLVideoElement)
      : container.querySelector<HTMLVideoElement>("video");
  const poster = videoEl?.poster || null;
  const captured = options.mediaMetadata?.({ tweetId, mediaId: mediaIdFromUrl(poster), poster });
  return { video: extractVideo(container, captured ?? undefined), captured };
}

export function extractTweet(article: Element, options: ExtractTweetOptions = {}): ExtractedTweet {
  const tweetId = readTweetId(article);
  const handle = readHandle(article);
  const text = readText(article);
  const postDate = readPostDate(article, tweetId);
  const own: MediaOwner = { scope: "post", tweetId, handle, text };
  const media: ExtractedMedia[] = [];
  const imageOptions = { preferOriginal: options.preferOriginalImages ?? true };

  const isRepostArticle = article.querySelector('[data-testid="socialContext"]') !== null;

  for (const img of Array.from(
    article.querySelectorAll<HTMLImageElement>('[data-testid="tweetPhoto"] img')
  )) {
    // X's signed-in page wraps a video in tweetPhoto too. An image in that tile belongs to the
    // player (its poster or an overlay), which the video's own Thumbnail control already saves.
    if (img.closest('[data-testid="tweetPhoto"]')?.querySelector(VIDEO_CONTAINER_SELECTOR)) continue;
    const normalized = normalizeImageUrl(img.src, imageOptions);
    if (normalized) {
      const resolved = ownerOf(article, img, own, postDate);
      const capturedPhoto = options.mediaMetadata?.({
        tweetId: resolved.owner.scope === "post" ? tweetId : resolved.owner.tweetId,
        mediaId: normalized.mediaId,
        poster: normalized.url,
        includePhoto: true
      });
      const preferCapturedAuthor =
        resolved.owner.scope === "post" &&
        Boolean(capturedPhoto?.authorHandle) &&
        (isRepostArticle || Boolean(capturedPhoto?.repostTweetId) || !resolved.owner.handle);
      const resolvedPhotoAuthorId = resolved.owner.authorId ?? capturedPhoto?.authorId ?? null;
      const unwrappedRepostPhoto =
        resolved.owner.scope === "post" && Boolean(capturedPhoto?.repostTweetId) && Boolean(capturedPhoto?.tweetId);
      const photoOwner: MediaOwner = {
        ...resolved.owner,
        tweetId:
          resolved.owner.scope === "quote" && !resolved.owner.tweetId && capturedPhoto?.tweetId
            ? capturedPhoto.tweetId
            : unwrappedRepostPhoto
              ? capturedPhoto!.tweetId!
              : resolved.owner.tweetId,
        handle: preferCapturedAuthor
          ? capturedPhoto!.authorHandle!
          : resolved.owner.handle ?? capturedPhoto?.authorHandle ?? null,
        ...(resolvedPhotoAuthorId ? { authorId: resolvedPhotoAuthorId } : {})
      };
      if (resolved.owner.scope === "post") {
        if (capturedPhoto?.authorId && !own.authorId) own.authorId = capturedPhoto.authorId;
        if (preferCapturedAuthor && capturedPhoto?.authorHandle) own.handle = capturedPhoto.authorHandle;
      }
      const photoPostDate = unwrappedRepostPhoto
        ? (snowflakeTime(photoOwner.tweetId!) ?? resolved.postDate)
        : (resolved.postDate ?? (photoOwner.tweetId ? snowflakeTime(photoOwner.tweetId) : null));
      const altText = describedAlt(img.alt);
      media.push({
        kind: "photo",
        source: img,
        image: normalizeImageUrl(img.src, { ...imageOptions, uploadedAs: capturedPhoto?.poster ?? null }) ?? normalized,
        ...(altText ? { altText } : {}),
        owner: photoOwner,
        ownerPostDate: photoPostDate
      });
    }
  }

  for (const container of videoContainers(article)) {
    const ownership = ownerOf(article, container, own, postDate);
    const owner = ownership.owner;
    // A quoted player's poster belongs to the quoted post, not the outer post.
    const { video, captured } = readPlayer(container, owner.scope === "post" ? tweetId : owner.tweetId, options);
    if (!video) {
      continue;
    }
    // A captured record knows the id of the post it came from, which is how a quoted video gets
    // an identity the DOM never renders: X makes the whole quote card the link rather than
    // giving the quoted post a permalink of its own.
    const preferCapturedAuthor =
      owner.scope === "post" &&
      Boolean(captured?.authorHandle) &&
      (isRepostArticle || Boolean(captured?.repostTweetId) || !owner.handle);
    const resolvedVideoAuthorId = owner.authorId ?? captured?.authorId ?? null;
    const resolved: MediaOwner = {
      ...owner,
      tweetId:
        owner.scope === "quote" && !owner.tweetId && captured?.tweetId
          ? captured.tweetId
          : owner.scope === "post" && captured?.repostTweetId && captured.tweetId
            ? captured.tweetId
            : owner.tweetId,
      handle: preferCapturedAuthor ? captured!.authorHandle! : owner.handle ?? captured?.authorHandle ?? null,
      ...(resolvedVideoAuthorId ? { authorId: resolvedVideoAuthorId } : {})
    };
    if (owner.scope === "post" && captured?.authorId && !own.authorId) {
      own.authorId = captured.authorId;
    }
    if (owner.scope === "post" && preferCapturedAuthor && captured?.authorHandle) {
      own.handle = captured.authorHandle;
    }
    const ownerPostDate =
      ownership.postDate ?? (resolved.tweetId ? snowflakeTime(resolved.tweetId) : null);
    if (video.preferred) {
      media.push({ kind: "video", source: video.container, video, owner: resolved, ownerPostDate });
    }
    const audio = preferredAudio(video.audioVariants);
    if (audio) {
      media.push({
        kind: "audio",
        source: video.container,
        audio: { container: video.container, variants: video.audioVariants, preferred: audio },
        owner: resolved,
        ownerPostDate
      });
    }
    for (const track of video.subtitleTracks) {
      media.push({
        kind: "subtitle",
        source: video.container,
        subtitle: { container: video.container, track },
        owner: resolved,
        ownerPostDate
      });
    }
    if (video.poster) {
      const normalized = normalizeImageUrl(video.poster, imageOptions);
      if (normalized) {
        // Keep the player in the document as the placement anchor. A detached fake image has no
        // tweetPhoto ancestor, so media-buttons cannot attach the promised Thumb control to it.
        media.push({
          kind: "thumbnail",
          source: video.container,
          image: normalized,
          owner: resolved,
          ownerPostDate
        });
      }
    }
  }

  for (const audio of Array.from(article.querySelectorAll<HTMLAudioElement>("audio"))) {
    const resolved = ownerOf(article, audio, own, postDate);
    const owner = resolved.owner;
    const variants = readAudioVariants(audio);
    const preferred = preferredAudio(variants);
    if (preferred) {
      media.push({
        kind: "audio",
        source: audio,
        audio: { container: audio, variants, preferred },
        owner,
        ownerPostDate: resolved.postDate
      });
    }
    for (const track of Array.from(audio.querySelectorAll<HTMLTrackElement>("track"))) {
      const subtitle = readSubtitleTrack(track);
      if (subtitle) {
        media.push({
          kind: "subtitle",
          source: audio,
          subtitle: { container: audio, track: subtitle },
          owner,
          ownerPostDate: resolved.postDate
        });
      }
    }
  }

  return { article, tweetId, handle: own.handle, authorId: own.authorId ?? null, text, postDate, media };
}

function readAudioVariants(audio: HTMLAudioElement): VideoVariant[] {
  const variants: VideoVariant[] = [];
  const seen = new Set<string>();
  const push = (url: string, type: string, bitrate?: string): void => {
    if (!/^https?:\/\//i.test(url) || seen.has(url)) return;
    seen.add(url);
    variants.push({
      url,
      type: type || "audio/mp4",
      width: null,
      height: null,
      bitrate: bitrate && Number.isFinite(Number(bitrate)) ? Number(bitrate) : null
    });
  };
  if (audio.currentSrc) push(audio.currentSrc, audio.dataset.contentType ?? "audio/mp4");
  if (audio.src) push(audio.src, audio.dataset.contentType ?? "audio/mp4");
  for (const source of Array.from(audio.querySelectorAll<HTMLSourceElement>("source"))) {
    push(source.src, source.type || "audio/mp4", source.dataset.bitrate);
  }
  return variants;
}

function preferredAudio(variants: VideoVariant[]): VideoVariant | null {
  return [...variants].sort((left, right) => (right.bitrate ?? 0) - (left.bitrate ?? 0))[0] ?? null;
}

function readSubtitleTrack(track: HTMLTrackElement): SubtitleTrack | null {
  const url = track.src || track.getAttribute("src") || "";
  if (!/^https?:\/\//i.test(url)) return null;
  const kind = (track.kind || "").toLowerCase();
  if (kind && kind !== "subtitles" && kind !== "captions") return null;
  return {
    url,
    type: track.getAttribute("type") || "text/vtt",
    language: track.srclang?.trim() || null,
    label: track.label?.trim() || null
  };
}

/**
 * The identity a save should be filed under.
 *
 * The handle is the ownership claim and always comes from the owner. The id often cannot: X
 * renders no permalink inside a quote card, so where nothing -- neither the DOM nor a captured
 * record -- supplies the quoted post's own id, the containing post's id stands in as the record
 * of where the asset was found. That keeps names unique without ever attributing the media to the
 * wrong account.
 */
export function mediaIdentity(
  tweet: ExtractedTweet,
  media: ExtractedMedia
): {
  handle: string | null;
  authorId: string | null;
  tweetId: string | null;
  text: string;
  postDate: string | null;
} {
  const owner = media.owner;
  if (owner.scope === "post") {
    return {
      handle: owner.handle ?? tweet.handle,
      authorId: owner.authorId ?? tweet.authorId ?? null,
      tweetId: owner.tweetId ?? tweet.tweetId,
      text: tweet.text,
      postDate: tweet.postDate ?? null
    };
  }
  return {
    handle: owner.handle ?? tweet.handle,
    authorId: owner.authorId ?? (owner.scope === "card" ? tweet.authorId ?? null : null),
    tweetId: owner.tweetId ?? tweet.tweetId,
    text: owner.text,
    postDate: media.ownerPostDate ?? null
  };
}

function isQuoteBoundary(element: Element): boolean {
  if (element.matches('[data-testid="quoteTweet"], [aria-labelledby="quoted"]')) {
    return true;
  }
  return (
    element.matches('div[role="link"][tabindex="0"]') &&
    element.querySelector('[data-testid="User-Name"]') !== null
  );
}

/**
 * The outermost quote or card between `node` and its article.
 *
 * Outermost, not nearest: a link card inside a quoted post belongs to the quoted post's author,
 * and stopping at the card would file it under whoever quoted them.
 */
function boundaryFor(
  article: Element,
  node: Element
): { element: Element; scope: MediaScope } | null {
  let found: { element: Element; scope: MediaScope } | null = null;
  let current: Element | null = node;
  while (current && current !== article) {
    if (isQuoteBoundary(current)) {
      found = { element: current, scope: "quote" };
    } else if (!found && current.matches(CARD_BOUNDARY_SELECTOR)) {
      found = { element: current, scope: "card" };
    }
    current = current.parentElement;
  }
  return found;
}

function ownerOf(
  article: Element,
  node: Element,
  own: MediaOwner,
  ownPostDate: string | null
): { owner: MediaOwner; postDate: string | null } {
  const boundary = boundaryFor(article, node);
  if (!boundary) {
    return { owner: own, postDate: ownPostDate };
  }
  if (boundary.scope === "card") {
    // The post's author did attach the link, so the post's identity is the right one to file it
    // under. What is wrong is treating it as the post's own media, which is what the scope says.
    return { owner: { ...own, scope: "card" }, postDate: ownPostDate };
  }
  const quoteTweetId = readTweetId(boundary.element, false);
  return {
    owner: {
      scope: "quote",
      tweetId: quoteTweetId,
      handle: readHandle(boundary.element, false),
      text: readText(boundary.element, false)
    },
    postDate: readPostDate(boundary.element, quoteTweetId, false)
  };
}

function mediaIdFromUrl(url: string | null): string | null {
  return /\/media\/([A-Za-z0-9_-]+)/i.exec(url ?? "")?.[1] ?? null;
}

/**
 * `skipNested` keeps an article's own identity out of the quote it carries.
 *
 * Reading the first `/status/` link in the whole subtree meant a post with no permalink of its
 * own -- a reply shell still building, or a card-only post -- adopted the quoted post's id.
 */
function readTweetId(article: Element, skipNested = true): string | null {
  if (skipNested) {
    const own = postStatusId(article);
    if (own) return own;
  }
  const links = article.querySelectorAll<HTMLAnchorElement>('a[href*="/status/"]');
  for (const link of Array.from(links)) {
    if (skipNested && boundaryFor(article, link)) {
      continue;
    }
    const candidate = tweetIdFromHref(link.getAttribute("href"));
    if (candidate) {
      return candidate;
    }
  }
  return null;
}

function readHandle(article: Element, skipNested = true): string | null {
  const userNames = Array.from(article.querySelectorAll('[data-testid="User-Name"]'));
  for (const userName of userNames) {
    if (skipNested && boundaryFor(article, userName)) {
      continue;
    }
    for (const link of Array.from(userName.querySelectorAll("a[href]"))) {
      const candidate = handleFromProfileHref(link.getAttribute("href"), { lowercase: false });
      if (candidate) {
        return candidate;
      }
    }
  }
  return null;
}

function readText(article: Element, skipNested = true): string {
  for (const node of Array.from(article.querySelectorAll('[data-testid="tweetText"]'))) {
    if (skipNested && boundaryFor(article, node)) {
      continue;
    }
    return readInlineDisplayRaw(node).trim();
  }
  return "";
}

function readPostDate(article: Element, tweetId: string | null, skipNested = true): string | null {
  for (const node of Array.from(article.querySelectorAll(POST_TIME_SELECTOR))) {
    if (skipNested && boundaryFor(article, node)) {
      continue;
    }
    const dt = node.getAttribute("datetime")?.trim();
    if (dt && !Number.isNaN(Date.parse(dt))) return dt;
  }
  if (tweetId) {
    const derived = snowflakeTime(tweetId);
    if (derived) return derived;
  }
  return null;
}
