import type { FeatureContext } from "../registry.ts";
import type { ExportMedia, ExportRecord } from "../export/types.ts";
import { safeExternalHref } from "../export/text-safety.ts";
import {
  atHandle,
  deepActiveElement,
  dialogButton,
  dialogCheck,
  dialogDirection,
  dialogEmpty,
  dialogHeader,
  dialogLink,
  dialogSelect,
  openModal,
  releaseDialogStyle,
  useDialogStyle
} from "../core/dialog-kit.ts";
import { isolateQuote } from "../../platform/i18n-runtime.ts";
import { ft } from "../core/feature-i18n.ts";
import { isSaveableVariantUrl } from "./video-extract.ts";

const DIALOG_ID = "av-profile-gallery-dialog";
const STYLE_ID = "av-profile-gallery-style";

const RESERVED_PROFILE_SEGMENTS = new Set([
  "home",
  "explore",
  "notifications",
  "messages",
  "settings",
  "search",
  "compose",
  "grok",
  "i",
  "intent",
  "hashtag",
  "login",
  "logout",
  "tos",
  "privacy",
  "bookmarks",
  "communities",
  "premium",
  "jobs",
  "lists",
  "spaces",
  "signup",
  "verified-choose"
]);

export type ProfileMediaRouteTab = "media" | "photos" | "videos" | "profile";

export interface ProfileMediaRoute {
  handle: string;
  tab: ProfileMediaRouteTab;
}

export type GalleryOwnership = "own" | "quote" | "card";

export interface ProfileGalleryItem {
  id: string;
  dedupeKey: string;
  tweetId: string | null;
  handle: string | null;
  displayName: string | null;
  text: string;
  capturedAt: string;
  createdAt: string | null;
  permalink: string | null;
  kind: "photo" | "video";
  media: ExportMedia;
  ownership: GalleryOwnership;
  ownerHandle: string | null;
  altText: string;
  duplicateCount: number;
  duplicateTweetIds: string[];
}

export interface ProfileGalleryBuildOptions {
  handle?: string | null;
  kind?: "all" | "photo" | "video";
  ownership?: "all" | GalleryOwnership;
  hideDuplicates?: boolean;
}

export interface ProfileGalleryResult {
  items: ProfileGalleryItem[];
  totalRaw: number;
  duplicateCount: number;
  handle: string | null;
  handles: string[];
}

/**
 * Recognizes X's current profile Media routes (`/handle/media`, `/handle/media/photos`,
 * `/handle/media/videos`, `/handle/photo`, and base profile `/handle`).
 */
export function parseProfileMediaRoute(pathname: string): ProfileMediaRoute | null {
  const segments = String(pathname || "/")
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);
  const first = segments[0];
  if (!first || !/^[A-Za-z0-9_]{1,30}$/.test(first)) return null;
  if (RESERVED_PROFILE_SEGMENTS.has(first.toLowerCase())) return null;
  if (segments.length === 1) {
    return { handle: first, tab: "profile" };
  }
  const second = segments[1]?.toLowerCase();
  const third = segments[2]?.toLowerCase();
  if (second === "media") {
    if (!third) return { handle: first, tab: "media" };
    if (third === "photos" || third === "photo") return { handle: first, tab: "photos" };
    if (third === "videos" || third === "video") return { handle: first, tab: "videos" };
    return null;
  }
  if (second === "photo" || second === "photos") {
    return { handle: first, tab: "photos" };
  }
  if (second === "video" || second === "videos") {
    return { handle: first, tab: "videos" };
  }
  return null;
}

/**
 * Builds a canonical deduplication key so the same photo captured at different `pbs.twimg.com`
 * size variants (`name=small` vs `name=orig`) or repeated across reposts/quotes collapses cleanly.
 */
export function mediaDedupeKey(media: ExportMedia): string {
  if (media.sha256 && media.sha256.trim().length > 0) {
    return `sha256:${media.sha256.trim().toLowerCase()}`;
  }
  const raw = (media.url || media.sourceUrl || media.poster || "").trim();
  if (!raw) return `empty:${media.kind}`;
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    if (host === "pbs.twimg.com" && parsed.pathname.startsWith("/media/")) {
      const base = parsed.pathname.replace(/\.[A-Za-z0-9]+$/, "");
      return `twimg:${base}`;
    }
    if (host.endsWith("twimg.com")) {
      return `twimg:${host}${parsed.pathname}`;
    }
    return `url:${host}${parsed.pathname}${parsed.search}`;
  } catch {
    return `raw:${raw}`;
  }
}

function mediaQualityScore(media: ExportMedia): number {
  let score = 0;
  if (media.bytes && media.bytes.byteLength > 0) score += 1_000_000_000;
  if (media.width && media.height) score += media.width * media.height;
  if (media.bitrate) score += Math.round(media.bitrate / 100);
  if (media.altText && media.altText.trim().length > 0) score += 50;
  return score;
}

function normalizeHandle(value: string | null | undefined): string | null {
  const cleaned = String(value ?? "").trim().replace(/^@/, "");
  return cleaned.length > 0 ? cleaned : null;
}

export function buildProfileMediaGallery(
  records: readonly ExportRecord[],
  options: ProfileGalleryBuildOptions = {}
): ProfileGalleryResult {
  const filterHandle = normalizeHandle(options.handle)?.toLowerCase() ?? null;
  const filterKind = options.kind ?? "all";
  const filterOwnership = options.ownership ?? "all";
  const hideDuplicates = options.hideDuplicates !== false;

  const handleSet = new Set<string>();
  const rawItems: ProfileGalleryItem[] = [];
  let seq = 0;

  for (const record of records) {
    const recHandle = normalizeHandle(record.handle);
    if (recHandle && record.media.some((m) => m.kind === "photo" || m.kind === "video" || m.kind === "thumbnail")) {
      handleSet.add(recHandle);
    }
    if (filterHandle && recHandle?.toLowerCase() !== filterHandle) continue;

    for (const media of record.media) {
      if (media.kind !== "photo" && media.kind !== "video" && media.kind !== "thumbnail") continue;
      const galleryKind: "photo" | "video" = media.kind === "video" ? "video" : "photo";
      if (filterKind !== "all" && galleryKind !== filterKind) continue;

      const ownership: GalleryOwnership = media.attribution?.scope ?? "own";
      if (filterOwnership !== "all" && ownership !== filterOwnership) continue;

      const ownerHandle =
        ownership === "own"
          ? recHandle
          : normalizeHandle(media.attribution?.handle);
      const rawKey = mediaDedupeKey(media);
      const seqId = ++seq;
      // Never collapse distinct media items that simply lack a URL into one deduplicated tile.
      const key = rawKey.startsWith("empty:") ? `${rawKey}:${seqId}` : rawKey;
      rawItems.push({
        id: `${record.tweetId ?? "local"}-${seqId}`,
        dedupeKey: key,
        tweetId: record.tweetId,
        handle: recHandle,
        displayName: record.displayName,
        text: record.text,
        capturedAt: record.capturedAt,
        createdAt: record.createdAt ?? null,
        permalink: record.permalink,
        kind: galleryKind,
        media,
        ownership,
        ownerHandle,
        altText: (media.altText ?? "").trim(),
        duplicateCount: 1,
        duplicateTweetIds: record.tweetId ? [record.tweetId] : []
      });
    }
  }

  rawItems.sort((a, b) => {
    const leftTime = Date.parse(a.createdAt ?? a.capturedAt) || 0;
    const rightTime = Date.parse(b.createdAt ?? b.capturedAt) || 0;
    if (rightTime !== leftTime) return rightTime - leftTime;
    return (b.tweetId ?? "").localeCompare(a.tweetId ?? "");
  });

  const grouped = new Map<string, ProfileGalleryItem>();
  let duplicatesCollapsed = 0;
  for (const item of rawItems) {
    const existing = grouped.get(item.dedupeKey);
    if (!existing) {
      grouped.set(item.dedupeKey, { ...item, duplicateTweetIds: [...item.duplicateTweetIds] });
      continue;
    }
    duplicatesCollapsed += 1;
    const keepIncoming = mediaQualityScore(item.media) > mediaQualityScore(existing.media);
    const mergedTweetIds = [...new Set([...existing.duplicateTweetIds, ...item.duplicateTweetIds])];
    const mergedAlt = existing.altText || item.altText;
    const winner = keepIncoming ? item : existing;
    grouped.set(item.dedupeKey, {
      ...winner,
      altText: winner.altText || mergedAlt,
      duplicateCount: existing.duplicateCount + 1,
      duplicateTweetIds: mergedTweetIds
    });
  }

  const items = hideDuplicates
    ? [...grouped.values()]
    : rawItems.map((item) => {
        const group = grouped.get(item.dedupeKey);
        return group ? { ...item, duplicateCount: group.duplicateCount, duplicateTweetIds: group.duplicateTweetIds } : item;
      });

  return {
    items,
    totalRaw: rawItems.length,
    duplicateCount: duplicatesCollapsed,
    handle: normalizeHandle(options.handle),
    handles: [...handleSet].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
  };
}

/** Whose picture it is: the quoted account for a quote, nobody in particular for a link's preview. */
function ownerLabel(ctx: FeatureContext, item: ProfileGalleryItem): string {
  if (item.ownership === "card") return ft(ctx, "Link preview");
  return atHandle(ctx, item.ownerHandle, ft(ctx, "Unknown account"));
}

function kindLabel(ctx: FeatureContext, item: ProfileGalleryItem): string {
  return item.kind === "video" ? ft(ctx, "Video") : ft(ctx, "Photo");
}

/** The rest of a tile's caption. A plain photo of someone's own, captured once, has nothing to add. */
function tileFacts(ctx: FeatureContext, item: ProfileGalleryItem): string[] {
  const facts: string[] = [];
  if (item.kind === "video") facts.push(ft(ctx, "Video"));
  if (item.ownership === "quote") {
    facts.push(
      item.handle
        ? ft(ctx, "Quoted by {handle}").replace("{handle}", () => atHandle(ctx, item.handle, ""))
        : ft(ctx, "Quoted")
    );
  }
  if (item.ownership === "card" && item.handle) facts.push(atHandle(ctx, item.handle, ""));
  if (item.duplicateCount > 1) {
    facts.push(ft(ctx, "{count} copies").replace("{count}", String(item.duplicateCount)));
  }
  return facts;
}

function missingMedia(ctx: FeatureContext, item: ProfileGalleryItem): HTMLElement {
  const note = document.createElement("span");
  note.className = "av-gallery-placeholder";
  note.textContent =
    item.kind === "video" ? ft(ctx, "This video isn't available.") : ft(ctx, "This photo isn't available.");
  return note;
}

/** Cut by character, not by code unit, so an emoji at the edge is never left as half of itself. */
function excerptOf(text: string): string {
  const characters = Array.from(text);
  return characters.length > 280 ? `${characters.slice(0, 280).join("").trimEnd()}…` : text;
}

/** The same three cases in a sentence, for the full view. */
function sourceSentence(ctx: FeatureContext, item: ProfileGalleryItem): string {
  const unknown = ft(ctx, "Unknown account");
  const poster = atHandle(ctx, item.handle, unknown);
  if (item.ownership === "card") {
    return ft(ctx, "Preview of a link posted by {handle}").replace("{handle}", () => poster);
  }
  if (item.ownership === "quote") {
    return ft(ctx, "Posted by {owner}, quoted by {handle}")
      .replace("{owner}", () => ownerLabel(ctx, item))
      .replace("{handle}", () => poster);
  }
  return ft(ctx, "Posted by {handle}").replace("{handle}", () => ownerLabel(ctx, item));
}

function createTypedBlobUrl(bytes: Uint8Array, type: string, bucket: string[]): string | null {
  if (bytes.byteLength === 0 || typeof URL?.createObjectURL !== "function") return null;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const url = URL.createObjectURL(new Blob([copy.buffer], { type }));
  bucket.push(url);
  return url;
}

function isImageBytes(media: ExportMedia): boolean {
  if (!media.bytes || media.bytes.byteLength === 0) return false;
  if (media.reduction?.posterFrameOnly) return true;
  if (media.type) return media.type.toLowerCase().startsWith("image/");
  return media.kind !== "video";
}

function resolveTileImageSrc(media: ExportMedia, bucket: string[]): string | null {
  if (isImageBytes(media) && media.bytes) {
    return createTypedBlobUrl(media.bytes, media.type || "image/jpeg", bucket);
  }
  if (media.kind === "video") {
    return safeExternalHref(media.poster ?? "") || null;
  }
  return safeExternalHref(media.url) || safeExternalHref(media.sourceUrl ?? "") || safeExternalHref(media.poster ?? "") || null;
}

function resolveDetailMedia(
  media: ExportMedia,
  bucket: string[]
): { asVideo: boolean; src: string | null; poster: string | null } {
  const poster = safeExternalHref(media.poster ?? "") || null;
  if (media.kind === "video" && !media.reduction?.posterFrameOnly) {
    if (media.bytes && media.bytes.byteLength > 0 && !isImageBytes(media)) {
      return {
        asVideo: true,
        src: createTypedBlobUrl(media.bytes, media.type || "video/mp4", bucket),
        poster
      };
    }
    const videoUrl = safeExternalHref(media.url) || safeExternalHref(media.sourceUrl ?? "") || null;
    if (videoUrl && isSaveableVariantUrl(videoUrl, media.type || "")) {
      return { asVideo: true, src: videoUrl, poster };
    }
  }
  return { asVideo: false, src: resolveTileImageSrc(media, bucket), poster };
}

let activeGalleryTeardown: (() => void) | undefined;

export function closeProfileMediaGallery(): void {
  activeGalleryTeardown?.();
  activeGalleryTeardown = undefined;
  document.getElementById(DIALOG_ID)?.remove();
  document.getElementById(STYLE_ID)?.remove();
  releaseDialogStyle(DIALOG_ID);
}

export function openProfileMediaGallery(
  ctx: FeatureContext,
  records: readonly ExportRecord[],
  initialOptions: ProfileGalleryBuildOptions = {}
): { count: number; duplicates: number } {
  closeProfileMediaGallery();
  ensureGalleryStyle();

  const opener = deepActiveElement();
  const dialog = document.createElement("dialog");
  dialog.id = DIALOG_ID;
  dialog.className = "av-dialog av-gallery-dialog";
  dialog.setAttribute("data-av-ui", "1");
  dialog.dir = dialogDirection(ctx);
  dialog.setAttribute("aria-labelledby", "av-gallery-title");

  const state: Required<Pick<ProfileGalleryBuildOptions, "kind" | "ownership" | "hideDuplicates">> & {
    handle: string;
    selectedIndex: number | null;
  } = {
    handle: normalizeHandle(initialOptions.handle) ?? "",
    kind: initialOptions.kind ?? "all",
    ownership: initialOptions.ownership ?? "all",
    hideDuplicates: initialOptions.hideDuplicates !== false,
    selectedIndex: null
  };

  const gridBlobUrls: string[] = [];
  const detailBlobUrls: string[] = [];
  const revokeBucket = (bucket: string[]): void => {
    for (const url of bucket) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore teardown revocation errors.
      }
    }
    bucket.length = 0;
  };
  const revokeAllBlobs = (): void => {
    revokeBucket(detailBlobUrls);
    revokeBucket(gridBlobUrls);
  };
  let tornDown = false;
  let restoreInert: () => void = () => undefined;
  const cleanupDialog = (restoreOpener: boolean): void => {
    if (tornDown) return;
    tornDown = true;
    revokeAllBlobs();
    activeGalleryTeardown = undefined;
    restoreInert();
    try {
      if (dialog.open && typeof dialog.close === "function") dialog.close();
    } catch {
      // Ignore close errors during teardown.
    }
    dialog.removeAttribute("open");
    dialog.remove();
    document.getElementById(STYLE_ID)?.remove();
    releaseDialogStyle(DIALOG_ID);
    if (restoreOpener && opener?.isConnected) {
      opener.focus({ preventScroll: true });
    }
  };
  const closeDialog = (): void => {
    if (dialog.open && typeof dialog.close === "function") {
      try {
        dialog.close();
        return;
      } catch {
        // Fall through to manual cleanup if native close fails.
      }
    }
    cleanupDialog(true);
  };
  activeGalleryTeardown = () => {
    cleanupDialog(false);
  };

  const header = dialogHeader(
    { id: "av-gallery-title", title: ft(ctx, "Profile media gallery"), close: ft(ctx, "Close") },
    () => closeDialog()
  );
  header.summary.classList.add("av-gallery-subtitle");

  const toolbar = document.createElement("div");
  toolbar.className = "av-dialog-toolbar";
  toolbar.setAttribute("role", "group");
  toolbar.setAttribute("aria-label", ft(ctx, "Gallery filters"));

  const initialBuild = buildProfileMediaGallery(records, {
    handle: state.handle || null,
    kind: state.kind,
    ownership: state.ownership,
    hideDuplicates: state.hideDuplicates
  });

  const known = initialBuild.handles.find((handle) => handle.toLowerCase() === state.handle.toLowerCase());
  const handles = known || !state.handle ? initialBuild.handles : [...initialBuild.handles, state.handle];
  const account = dialogSelect(
    ft(ctx, "Account"),
    [["", ft(ctx, "All accounts")], ...handles.map((handle) => [handle, atHandle(ctx, handle, handle)] as const)],
    known ?? state.handle,
    (value) => {
      state.handle = value;
      showGrid();
    }
  );
  const kind = dialogSelect(
    ft(ctx, "Type"),
    [
      ["all", ft(ctx, "Photos and videos")],
      ["photo", ft(ctx, "Photos")],
      ["video", ft(ctx, "Videos")]
    ],
    state.kind,
    (value) => {
      state.kind = value as typeof state.kind;
      showGrid();
    }
  );
  const source = dialogSelect(
    ft(ctx, "Source"),
    [
      ["all", ft(ctx, "Any source")],
      ["own", ft(ctx, "Their own posts")],
      ["quote", ft(ctx, "Posts they quoted")],
      ["card", ft(ctx, "Link previews")]
    ],
    state.ownership,
    (value) => {
      state.ownership = value as typeof state.ownership;
      showGrid();
    }
  );
  for (const { select } of [account, kind, source]) select.classList.add("av-gallery-select");
  const dedupe = dialogCheck(ft(ctx, "Hide duplicates"), state.hideDuplicates, (checked) => {
    state.hideDuplicates = checked;
    showGrid();
  });
  dedupe.classList.add("av-gallery-toggle");
  toolbar.append(account.field, kind.field, source.field, dedupe);

  const detailRegion = document.createElement("section");
  detailRegion.className = "av-gallery-detail";
  detailRegion.setAttribute("aria-label", ft(ctx, "Selected media details"));
  detailRegion.hidden = true;

  const grid = document.createElement("ul");
  grid.className = "av-gallery-grid";
  grid.setAttribute("role", "list");
  grid.setAttribute("aria-label", ft(ctx, "Captured media items"));

  const body = document.createElement("div");
  body.className = "av-dialog-body av-gallery-body";
  body.append(detailRegion, grid);

  dialog.append(header.root, toolbar, body);
  dialog.addEventListener("close", () => {
    cleanupDialog(true);
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) {
      closeDialog();
    }
  });

  let currentResult = initialBuild;

  const renderDetail = (
    items: readonly ProfileGalleryItem[],
    focusTarget: "back" | "prev" | "next" = "back"
  ): void => {
    revokeBucket(detailBlobUrls);
    detailRegion.replaceChildren();
    const selected = state.selectedIndex === null ? undefined : items[state.selectedIndex];
    // One or the other: the full view used to sit on top of the grid, which "Back to gallery" denied.
    detailRegion.hidden = !selected;
    grid.hidden = Boolean(selected);
    if (state.selectedIndex === null || !selected) return;
    const index = state.selectedIndex;
    const item = selected;

    const nav = document.createElement("div");
    nav.className = "av-gallery-detail-nav";
    const step = (to: number, focus: "prev" | "next"): void => {
      state.selectedIndex = Math.max(0, Math.min(items.length - 1, to));
      renderDetail(items, focus);
    };
    const prevBtn = dialogButton(ft(ctx, "Previous"));
    prevBtn.disabled = index <= 0;
    prevBtn.addEventListener("click", () => step(index - 1, "prev"));
    const nextBtn = dialogButton(ft(ctx, "Next"));
    nextBtn.disabled = index >= items.length - 1;
    nextBtn.addEventListener("click", () => step(index + 1, "next"));
    const backBtn = dialogButton(ft(ctx, "Back to gallery"), "av-gallery-back");
    backBtn.addEventListener("click", () => {
      state.selectedIndex = null;
      renderDetail(items);
      const tile = grid.querySelectorAll<HTMLButtonElement>(".av-gallery-tile-btn")[index];
      tile?.scrollIntoView?.({ block: "nearest" });
      tile?.focus({ preventScroll: true });
    });
    const pos = document.createElement("span");
    pos.className = "av-gallery-pos";
    pos.textContent = ft(ctx, "{position} of {total}")
      .replace("{position}", String(index + 1))
      .replace("{total}", String(items.length));
    const steps = document.createElement("div");
    steps.className = "av-gallery-steps";
    steps.append(prevBtn, pos, nextBtn);
    nav.append(backBtn, steps);

    const stage = document.createElement("div");
    stage.className = "av-gallery-stage";
    const resolved = resolveDetailMedia(item.media, detailBlobUrls);
    if (resolved.asVideo && resolved.src) {
      const video = document.createElement("video");
      video.controls = true;
      video.preload = "metadata";
      video.playsInline = true;
      video.src = resolved.src;
      if (resolved.poster) video.poster = resolved.poster;
      video.addEventListener("error", () => {
        if (video.isConnected) video.replaceWith(missingMedia(ctx, item));
      }, { once: true });
      stage.append(video);
    } else if (resolved.src) {
      const img = document.createElement("img");
      img.src = resolved.src;
      img.alt = item.altText || `${kindLabel(ctx, item)}, ${ownerLabel(ctx, item)}`;
      img.addEventListener("error", () => {
        if (img.isConnected) img.replaceWith(missingMedia(ctx, item));
      }, { once: true });
      stage.append(img);
    } else {
      stage.append(missingMedia(ctx, item));
    }

    const meta = document.createElement("div");
    meta.className = "av-gallery-detail-meta";
    const line = (text: string, className: string): void => {
      const paragraph = document.createElement("p");
      paragraph.className = className;
      paragraph.textContent = text;
      meta.append(paragraph);
    };
    line(sourceSentence(ctx, item), "av-gallery-owner");
    if (item.text) line(excerptOf(item.text), "av-gallery-excerpt");
    if (item.altText) {
      const alt = isolateQuote(item.altText, dialogDirection(ctx));
      line(ft(ctx, "Description: {text}").replace("{text}", () => alt), "av-gallery-alt");
    }
    if (item.duplicateCount > 1) {
      line(
        ft(ctx, "Captured {count} times").replace("{count}", String(item.duplicateCount)),
        "av-gallery-meta-line"
      );
    }
    const safeLink = item.permalink ? safeExternalHref(item.permalink) : "";
    if (safeLink) meta.append(dialogLink(ft(ctx, "Open post"), safeLink));

    detailRegion.append(nav, stage, meta);
    const focusCandidate =
      focusTarget === "next" && !nextBtn.disabled
        ? nextBtn
        : focusTarget === "prev" && !prevBtn.disabled
          ? prevBtn
          : focusTarget === "next" && !prevBtn.disabled
            ? prevBtn
            : focusTarget === "prev" && !nextBtn.disabled
              ? nextBtn
              : backBtn;
    focusCandidate.focus({ preventScroll: true });
  };

  /** Any change to the filters starts over from the grid, since the open item may no longer be in it. */
  const showGrid = (): void => {
    state.selectedIndex = null;
    render();
  };

  const summarize = (result: ProfileGalleryResult): string => {
    const count = result.items.length;
    const items = count === 1 ? ft(ctx, "1 item") : ft(ctx, "{count} items").replace("{count}", String(count));
    if (!state.hideDuplicates || result.duplicateCount === 0) return items;
    const hidden =
      result.duplicateCount === 1
        ? ft(ctx, "1 duplicate hidden")
        : ft(ctx, "{count} duplicates hidden").replace("{count}", String(result.duplicateCount));
    return `${items} · ${hidden}`;
  };

  /** Nothing captured and nothing matching need different advice, and only one of them has a way out. */
  const emptyState = (): HTMLElement => {
    if (currentResult.handles.length === 0) {
      return dialogEmpty(
        ft(ctx, "No photos or videos yet."),
        ft(ctx, "Turn on Capture visible posts in Import & export, then scroll through some posts.")
      );
    }
    const reset = dialogButton(ft(ctx, "Clear filters"));
    reset.addEventListener("click", () => {
      state.handle = "";
      state.kind = "all";
      state.ownership = "all";
      account.select.value = "";
      kind.select.value = "all";
      source.select.value = "all";
      showGrid();
      account.select.focus({ preventScroll: true });
    });
    return dialogEmpty(
      ft(ctx, "Nothing matches these filters."),
      ft(ctx, "Try another account, type or source."),
      reset
    );
  };

  const render = (): void => {
    revokeAllBlobs();
    currentResult = buildProfileMediaGallery(records, {
      handle: state.handle || null,
      kind: state.kind,
      ownership: state.ownership,
      hideDuplicates: state.hideDuplicates
    });
    header.summary.textContent = summarize(currentResult);
    grid.replaceChildren();
    body.querySelector(".av-dialog-empty")?.remove();
    if (currentResult.items.length === 0) {
      renderDetail(currentResult.items);
      grid.hidden = true;
      body.append(emptyState());
      return;
    }

    currentResult.items.forEach((item, index) => {
      const li = document.createElement("li");
      li.className = "av-gallery-item";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "av-gallery-tile-btn";
      btn.dataset.avGalleryIndex = String(index);
      const owner = ownerLabel(ctx, item);
      const facts = tileFacts(ctx, item);
      btn.setAttribute(
        "aria-label",
        [item.kind === "video" ? "" : ft(ctx, "Photo"), owner, ...facts, item.altText].filter(Boolean).join(", ")
      );
      btn.addEventListener("click", () => {
        state.selectedIndex = index;
        renderDetail(currentResult.items);
        body.scrollTop = 0;
      });

      const thumb = document.createElement("div");
      thumb.className = "av-gallery-thumb";
      const src = resolveTileImageSrc(item.media, gridBlobUrls);
      if (src) {
        const img = document.createElement("img");
        img.src = src;
        img.alt = "";
        img.loading = "lazy";
        img.addEventListener("error", () => {
          if (img.isConnected) img.replaceWith(missingMedia(ctx, item));
        }, { once: true });
        thumb.append(img);
      } else {
        thumb.append(missingMedia(ctx, item));
      }

      const caption = document.createElement("div");
      caption.className = "av-gallery-caption";
      const name = document.createElement("span");
      name.className = "av-gallery-name";
      name.textContent = owner;
      caption.append(name);
      if (facts.length > 0) {
        const rest = document.createElement("span");
        rest.className = "av-gallery-facts";
        rest.textContent = facts.join(" · ");
        caption.append(rest);
      }

      btn.append(thumb, caption);
      li.append(btn);
      grid.append(li);
    });
    renderDetail(currentResult.items);
  };

  render();
  (document.body ?? document.documentElement).append(dialog);
  restoreInert = openModal(dialog, header.close);

  return { count: currentResult.items.length, duplicates: currentResult.duplicateCount };
}

function ensureGalleryStyle(): void {
  useDialogStyle(DIALOG_ID);
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
.av-gallery-dialog {
  --av-dialog-width: 1040px;
}

.av-gallery-grid {
  list-style: none;
  margin: 0;
  padding: 0;
  columns: 3 220px;
  column-gap: 12px;
}

.av-gallery-item {
  break-inside: avoid;
  margin-bottom: 12px;
}

.av-gallery-tile-btn {
  display: block;
  width: 100%;
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--av-border, rgb(47, 51, 54));
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font-family: inherit;
  text-align: start;
  cursor: pointer;
  transition: border-color 150ms ease, background-color 150ms ease;
}

.av-gallery-tile-btn:hover {
  border-color: var(--av-accent, rgb(77, 211, 208));
  background: color-mix(in srgb, var(--av-accent, rgb(77, 211, 208)) 8%, transparent);
}

.av-gallery-thumb img {
  display: block;
  width: 100%;
  height: auto;
  max-height: 340px;
  object-fit: cover;
}

.av-gallery-placeholder {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 120px;
  margin: 0;
  padding: 16px;
  color: var(--av-muted, rgb(132, 139, 145));
  font-size: 13px;
}

.av-gallery-caption {
  display: grid;
  gap: 2px;
  padding: 8px 10px;
  font-size: 13px;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.av-gallery-name {
  font-weight: 600;
}

.av-gallery-facts,
.av-gallery-pos {
  color: var(--av-muted, rgb(132, 139, 145));
}

.av-gallery-detail {
  display: grid;
  gap: 16px;
}

.av-gallery-detail[hidden],
.av-gallery-grid[hidden] {
  display: none;
}

.av-gallery-detail-nav {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

/* Stays on one line, so a narrow screen moves the whole group down instead of just Next. */
.av-gallery-steps {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-inline-start: auto;
}

.av-gallery-pos {
  padding-inline: 4px;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.av-gallery-stage {
  display: grid;
  place-items: center;
}

.av-gallery-stage :is(img, video) {
  display: block;
  max-width: 100%;
  max-height: min(560px, calc(100vh - 440px));
  min-height: 160px;
  border-radius: 8px;
  object-fit: contain;
}

.av-gallery-detail-meta {
  display: grid;
  justify-items: start;
  gap: 6px;
  max-width: 72ch;
}

.av-gallery-detail-meta p {
  margin: 0;
  overflow-wrap: anywhere;
}

.av-gallery-owner {
  font-weight: 700;
}

/* A post keeps its own reading order, whichever way the dialog runs. */
.av-gallery-excerpt {
  unicode-bidi: plaintext;
}

.av-gallery-alt,
.av-gallery-meta-line {
  color: var(--av-muted, rgb(132, 139, 145));
  font-size: 13px;
}

@media (forced-colors: active) {
  .av-gallery-tile-btn {
    border: 1px solid ButtonBorder;
    background: ButtonFace;
    color: ButtonText;
  }
  .av-gallery-tile-btn:hover {
    border-color: Highlight;
  }
}
`;
  (document.head ?? document.documentElement).append(style);
}
