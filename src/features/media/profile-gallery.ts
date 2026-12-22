import type { FeatureContext } from "../registry.ts";
import type { ExportMedia, ExportRecord } from "../export/types.ts";
import { safeExternalHref } from "../export/text-safety.ts";
import { localeDirection } from "../../platform/i18n-runtime.ts";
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

function ownershipLabel(ctx: FeatureContext, item: ProfileGalleryItem): string {
  if (item.ownership === "quote") {
    return item.ownerHandle ? `${ft(ctx, "Quoted")} @${item.ownerHandle}` : ft(ctx, "Quoted");
  }
  if (item.ownership === "card") {
    return ft(ctx, "Link preview");
  }
  return item.ownerHandle ? `${ft(ctx, "Original")} @${item.ownerHandle}` : ft(ctx, "Original");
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
}

function deepActiveElement(): HTMLElement | null {
  let active: Element | null = document.activeElement;
  while (active?.shadowRoot?.activeElement) {
    active = active.shadowRoot.activeElement;
  }
  return active instanceof HTMLElement ? active : null;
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
  dialog.className = "av-gallery-dialog";
  dialog.setAttribute("data-av-ui", "1");
  const locale = ctx.settings?.i18n?.locale;
  dialog.dir =
    locale && locale !== "auto"
      ? localeDirection(locale)
      : document.documentElement.dir === "rtl"
        ? "rtl"
        : "ltr";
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
  const inertedSiblings: Element[] = [];
  const cleanupDialog = (restoreOpener: boolean): void => {
    if (tornDown) return;
    tornDown = true;
    revokeAllBlobs();
    activeGalleryTeardown = undefined;
    for (const sibling of inertedSiblings) sibling.removeAttribute("inert");
    inertedSiblings.length = 0;
    try {
      if (dialog.open && typeof dialog.close === "function") dialog.close();
    } catch {
      // Ignore close errors during teardown.
    }
    dialog.removeAttribute("open");
    dialog.remove();
    document.getElementById(STYLE_ID)?.remove();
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

  const header = document.createElement("header");
  header.className = "av-gallery-header";
  const titleWrap = document.createElement("div");
  const title = document.createElement("h2");
  title.id = "av-gallery-title";
  title.textContent = ft(ctx, "Profile media gallery");
  const subtitle = document.createElement("p");
  subtitle.className = "av-gallery-subtitle";
  subtitle.setAttribute("role", "status");
  subtitle.setAttribute("aria-live", "polite");
  titleWrap.append(title, subtitle);
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "av-gallery-btn";
  closeBtn.textContent = ft(ctx, "Close");
  closeBtn.addEventListener("click", () => closeDialog());
  header.append(titleWrap, closeBtn);

  const toolbar = document.createElement("div");
  toolbar.className = "av-gallery-toolbar";
  toolbar.setAttribute("role", "region");
  toolbar.setAttribute("aria-label", ft(ctx, "Gallery filters"));

  const initialBuild = buildProfileMediaGallery(records, {
    handle: state.handle || null,
    kind: state.kind,
    ownership: state.ownership,
    hideDuplicates: state.hideDuplicates
  });

  const handleSelect = document.createElement("select");
  handleSelect.className = "av-gallery-select";
  handleSelect.setAttribute("aria-label", ft(ctx, "Account"));
  const allHandlesOpt = document.createElement("option");
  allHandlesOpt.value = "";
  allHandlesOpt.textContent = ft(ctx, "All accounts");
  handleSelect.append(allHandlesOpt);
  let matchedHandleOption = state.handle === "";
  for (const h of initialBuild.handles) {
    const opt = document.createElement("option");
    opt.value = h;
    opt.textContent = `@${h}`;
    if (h.toLowerCase() === state.handle.toLowerCase()) {
      opt.selected = true;
      matchedHandleOption = true;
    }
    handleSelect.append(opt);
  }
  if (!matchedHandleOption && state.handle) {
    const missingOpt = document.createElement("option");
    missingOpt.value = state.handle;
    missingOpt.textContent = `@${state.handle}`;
    missingOpt.selected = true;
    handleSelect.append(missingOpt);
  }
  handleSelect.addEventListener("change", () => {
    state.handle = handleSelect.value;
    state.selectedIndex = null;
    render();
  });

  const kindSelect = document.createElement("select");
  kindSelect.className = "av-gallery-select";
  kindSelect.setAttribute("aria-label", ft(ctx, "Media kind"));
  for (const [val, lbl] of [
    ["all", ft(ctx, "All")],
    ["photo", ft(ctx, "Photos")],
    ["video", ft(ctx, "Videos")]
  ] as const) {
    const opt = document.createElement("option");
    opt.value = val;
    opt.textContent = lbl;
    if (val === state.kind) opt.selected = true;
    kindSelect.append(opt);
  }
  kindSelect.addEventListener("change", () => {
    state.kind = kindSelect.value as typeof state.kind;
    state.selectedIndex = null;
    render();
  });

  const ownerSelect = document.createElement("select");
  ownerSelect.className = "av-gallery-select";
  ownerSelect.setAttribute("aria-label", ft(ctx, "Media ownership"));
  for (const [val, lbl] of [
    ["all", ft(ctx, "All")],
    ["own", ft(ctx, "Original")],
    ["quote", ft(ctx, "Quoted")],
    ["card", ft(ctx, "Link preview")]
  ] as const) {
    const opt = document.createElement("option");
    opt.value = val;
    opt.textContent = lbl;
    if (val === state.ownership) opt.selected = true;
    ownerSelect.append(opt);
  }
  ownerSelect.addEventListener("change", () => {
    state.ownership = ownerSelect.value as typeof state.ownership;
    state.selectedIndex = null;
    render();
  });

  const dedupeLabel = document.createElement("label");
  dedupeLabel.className = "av-gallery-toggle";
  const dedupeBox = document.createElement("input");
  dedupeBox.type = "checkbox";
  dedupeBox.checked = state.hideDuplicates;
  dedupeBox.addEventListener("change", () => {
    state.hideDuplicates = dedupeBox.checked;
    state.selectedIndex = null;
    render();
  });
  const dedupeText = document.createElement("span");
  dedupeText.textContent = ft(ctx, "Hide duplicates");
  dedupeLabel.append(dedupeBox, dedupeText);

  toolbar.append(handleSelect, kindSelect, ownerSelect, dedupeLabel);

  const detailRegion = document.createElement("section");
  detailRegion.className = "av-gallery-detail";
  detailRegion.setAttribute("aria-label", ft(ctx, "Selected media details"));
  detailRegion.hidden = true;

  const grid = document.createElement("ul");
  grid.className = "av-gallery-grid";
  grid.setAttribute("role", "list");
  grid.setAttribute("aria-label", ft(ctx, "Captured media items"));

  const body = document.createElement("div");
  body.className = "av-gallery-body";
  body.append(detailRegion, grid);

  dialog.append(header, toolbar, body);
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
    if (state.selectedIndex === null || !items[state.selectedIndex]) {
      detailRegion.hidden = true;
      return;
    }
    const index = state.selectedIndex;
    const item = items[index]!;
    detailRegion.hidden = false;

    const nav = document.createElement("div");
    nav.className = "av-gallery-detail-nav";
    const prevBtn = document.createElement("button");
    prevBtn.type = "button";
    prevBtn.className = "av-gallery-btn";
    prevBtn.textContent = ft(ctx, "Previous");
    prevBtn.disabled = index <= 0;
    prevBtn.addEventListener("click", () => {
      state.selectedIndex = Math.max(0, index - 1);
      renderDetail(items, "prev");
    });
    const nextBtn = document.createElement("button");
    nextBtn.type = "button";
    nextBtn.className = "av-gallery-btn";
    nextBtn.textContent = ft(ctx, "Next");
    nextBtn.disabled = index >= items.length - 1;
    nextBtn.addEventListener("click", () => {
      state.selectedIndex = Math.min(items.length - 1, index + 1);
      renderDetail(items, "next");
    });
    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "av-gallery-btn";
    backBtn.textContent = ft(ctx, "Back to gallery");
    backBtn.addEventListener("click", () => {
      state.selectedIndex = null;
      renderDetail(items);
      const tile = grid.querySelectorAll<HTMLButtonElement>(".av-gallery-tile-btn")[index];
      tile?.scrollIntoView?.({ block: "nearest" });
      tile?.focus({ preventScroll: true });
    });
    const pos = document.createElement("span");
    pos.className = "av-gallery-pos";
    pos.textContent = `${index + 1} / ${items.length}`;
    nav.append(prevBtn, pos, nextBtn, backBtn);

    const stage = document.createElement("div");
    stage.className = "av-gallery-stage";
    const resolved = resolveDetailMedia(item.media, detailBlobUrls);
    const kindLabel = ft(ctx, item.kind === "video" ? "Video" : "Photo");
    const makePlaceholder = (): HTMLSpanElement => {
      const fallback = document.createElement("span");
      fallback.className = "av-gallery-placeholder";
      fallback.textContent = kindLabel;
      return fallback;
    };
    if (resolved.asVideo && resolved.src) {
      const video = document.createElement("video");
      video.controls = true;
      video.preload = "metadata";
      video.playsInline = true;
      video.src = resolved.src;
      if (resolved.poster) video.poster = resolved.poster;
      stage.append(video);
    } else if (resolved.src) {
      const img = document.createElement("img");
      img.src = resolved.src;
      img.alt = item.altText || `${ownershipLabel(ctx, item)} ${kindLabel}`;
      img.addEventListener("error", () => {
        if (img.isConnected) img.replaceWith(makePlaceholder());
      }, { once: true });
      stage.append(img);
    } else {
      stage.append(makePlaceholder());
    }

    const meta = document.createElement("div");
    meta.className = "av-gallery-detail-meta";
    const owner = document.createElement("p");
    owner.className = "av-gallery-owner";
    owner.textContent = `${ft(ctx, "Media ownership")}: ${ownershipLabel(ctx, item)}`;
    meta.append(owner);
    if (item.duplicateCount > 1) {
      const dup = document.createElement("p");
      dup.className = "av-gallery-meta-line";
      dup.textContent = `${ft(ctx, "Duplicates")}: ${item.duplicateCount}`;
      meta.append(dup);
    }
    if (item.altText) {
      const alt = document.createElement("p");
      alt.className = "av-gallery-alt";
      alt.textContent = `ALT: ${item.altText}`;
      meta.append(alt);
    }
    if (item.text) {
      const excerpt = document.createElement("p");
      excerpt.className = "av-gallery-excerpt";
      excerpt.textContent = item.text.slice(0, 280);
      meta.append(excerpt);
    }
    const safeLink = item.permalink ? safeExternalHref(item.permalink) : "";
    if (safeLink) {
      const link = document.createElement("a");
      link.href = safeLink;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.className = "av-gallery-link";
      link.textContent = ft(ctx, "Open source URL");
      meta.append(link);
    }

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

  const render = (): void => {
    revokeAllBlobs();
    currentResult = buildProfileMediaGallery(records, {
      handle: state.handle || null,
      kind: state.kind,
      ownership: state.ownership,
      hideDuplicates: state.hideDuplicates
    });
    subtitle.textContent = `${currentResult.items.length} ${ft(ctx, "Media")} · ${currentResult.duplicateCount} ${ft(ctx, "Duplicates")}`;
    grid.replaceChildren();
    if (currentResult.items.length === 0) {
      const empty = document.createElement("li");
      empty.className = "av-gallery-empty";
      empty.textContent = ft(ctx, "No matching records.");
      grid.append(empty);
      renderDetail(currentResult.items);
      return;
    }

    currentResult.items.forEach((item, index) => {
      const li = document.createElement("li");
      li.className = "av-gallery-item";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "av-gallery-tile-btn";
      btn.dataset.avGalleryIndex = String(index);
      const selected = state.selectedIndex === index;
      btn.classList.toggle("is-selected", selected);
      if (selected) btn.setAttribute("aria-current", "true");
      const ownerText = ownershipLabel(ctx, item);
      const kindLabel = ft(ctx, item.kind === "video" ? "Video" : "Photo");
      const dupSuffix = item.duplicateCount > 1 ? `, ${item.duplicateCount} ${ft(ctx, "Duplicates")}` : "";
      const altSuffix = item.altText ? `, ALT: ${item.altText}` : "";
      btn.setAttribute("aria-label", `${ownerText}, ${kindLabel}${dupSuffix}${altSuffix}`);
      btn.addEventListener("click", () => {
        state.selectedIndex = index;
        for (const tile of Array.from(grid.querySelectorAll<HTMLButtonElement>(".av-gallery-tile-btn"))) {
          const isCurrent = tile.dataset.avGalleryIndex === String(index);
          tile.classList.toggle("is-selected", isCurrent);
          if (isCurrent) tile.setAttribute("aria-current", "true");
          else tile.removeAttribute("aria-current");
        }
        renderDetail(currentResult.items);
        body.scrollTop = 0;
      });

      const thumb = document.createElement("div");
      thumb.className = "av-gallery-thumb";
      const src = resolveTileImageSrc(item.media, gridBlobUrls);
      const makeTilePlaceholder = (): HTMLSpanElement => {
        const fallback = document.createElement("span");
        fallback.className = "av-gallery-placeholder";
        fallback.textContent = kindLabel;
        return fallback;
      };
      if (src) {
        const img = document.createElement("img");
        img.src = src;
        img.alt = "";
        img.loading = "lazy";
        img.addEventListener("error", () => {
          if (img.isConnected) img.replaceWith(makeTilePlaceholder());
        }, { once: true });
        thumb.append(img);
      } else {
        thumb.append(makeTilePlaceholder());
      }

      const badges = document.createElement("div");
      badges.className = "av-gallery-badges";
      const ownerBadge = document.createElement("span");
      ownerBadge.className = `av-gallery-badge av-gallery-badge-${item.ownership}`;
      ownerBadge.textContent = ownerText;
      badges.append(ownerBadge);
      if (item.kind === "video") {
        const vidBadge = document.createElement("span");
        vidBadge.className = "av-gallery-badge";
        vidBadge.textContent = ft(ctx, "Video");
        badges.append(vidBadge);
      }
      if (item.duplicateCount > 1) {
        const dupBadge = document.createElement("span");
        dupBadge.className = "av-gallery-badge";
        dupBadge.textContent = `×${item.duplicateCount}`;
        badges.append(dupBadge);
      }
      if (item.altText) {
        const altBadge = document.createElement("span");
        altBadge.className = "av-gallery-badge";
        altBadge.textContent = "ALT";
        badges.append(altBadge);
      }

      btn.append(thumb, badges);
      li.append(btn);
      grid.append(li);
    });
    renderDetail(currentResult.items);
  };

  render();
  (document.body ?? document.documentElement).append(dialog);
  if (typeof dialog.showModal === "function") {
    dialog.showModal();
  } else {
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("open", "");
    for (const sibling of Array.from(document.body?.children ?? [])) {
      if (sibling === dialog || sibling.hasAttribute("inert")) continue;
      sibling.setAttribute("inert", "");
      inertedSiblings.push(sibling);
    }
  }
  closeBtn.focus({ preventScroll: true });

  return { count: currentResult.items.length, duplicates: currentResult.duplicateCount };
}

function ensureGalleryStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
    .av-gallery-dialog {
      width: min(1040px, calc(100vw - 32px));
      max-height: calc(100vh - 32px);
      padding: 0;
      border: 1px solid var(--av-border, #2f3336);
      border-radius: 12px;
      background: var(--av-bg, #0d1117);
      color: var(--av-text, #e7e9ea);
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.5);
      font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }
    html[data-av-page-tone="light"] .av-gallery-dialog {
      box-shadow: 0 20px 52px rgba(15, 20, 25, 0.22);
    }
    .av-gallery-dialog:not([open]) { display: none; }
    .av-gallery-dialog::backdrop { background: rgba(0, 0, 0, 0.72); }
    html[data-av-page-tone="light"] .av-gallery-dialog::backdrop { background: rgba(15, 20, 25, 0.42); }
    .av-gallery-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 14px 18px;
      border-bottom: 1px solid var(--av-border, #2f3336);
      background: var(--av-surface, #16181c);
    }
    .av-gallery-header h2 { margin: 0; font-size: 16px; }
    .av-gallery-subtitle { margin: 2px 0 0; font-size: 12px; color: var(--av-muted, #8b949e); }
    .av-gallery-toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
      padding: 10px 18px;
      border-bottom: 1px solid var(--av-border, #2f3336);
      background: var(--av-surface, #16181c);
    }
    .av-gallery-select, .av-gallery-btn {
      min-height: 36px;
      padding: 6px 12px;
      border: 1px solid var(--av-border, #2f3336);
      border-radius: 8px;
      background: var(--av-bg, #0d1117);
      color: var(--av-text, #e7e9ea);
      font-family: inherit;
      font-size: 13px;
      cursor: pointer;
      transition: border-color 150ms ease, background-color 150ms ease;
    }
    .av-gallery-select:hover:not(:disabled), .av-gallery-btn:hover:not(:disabled) {
      border-color: var(--av-accent, #4dd3d0);
      background: color-mix(in srgb, var(--av-accent, #4dd3d0) 10%, var(--av-bg, #0d1117));
    }
    .av-gallery-btn:active:not(:disabled) {
      background: color-mix(in srgb, var(--av-accent, #4dd3d0) 18%, var(--av-bg, #0d1117));
    }
    .av-gallery-btn:disabled { opacity: 0.45; cursor: not-allowed; }
    .av-gallery-select:focus-visible, .av-gallery-btn:focus-visible, .av-gallery-tile-btn:focus-visible, .av-gallery-link:focus-visible, .av-gallery-toggle input:focus-visible {
      outline: 2px solid var(--av-accent, #4dd3d0);
      outline-offset: 2px;
    }
    .av-gallery-toggle {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      min-height: 36px;
      font-size: 13px;
      cursor: pointer;
    }
    .av-gallery-toggle input {
      accent-color: var(--av-accent, #4dd3d0);
    }
    .av-gallery-body {
      flex: 1 1 auto;
      overflow-y: auto;
      padding: 16px 18px;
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
      width: 100%;
      padding: 0;
      border: 1px solid var(--av-border, #2f3336);
      border-radius: 10px;
      background: var(--av-surface, #16181c);
      color: inherit;
      font-family: inherit;
      text-align: start;
      overflow: hidden;
      cursor: pointer;
      display: block;
      transition: border-color 150ms ease, box-shadow 150ms ease;
    }
    .av-gallery-tile-btn:hover {
      border-color: var(--av-accent, #4dd3d0);
    }
    .av-gallery-tile-btn.is-selected {
      border-color: var(--av-accent, #4dd3d0);
      box-shadow: 0 0 0 1px var(--av-accent, #4dd3d0);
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
      font-size: 12px;
      color: var(--av-muted, #8b949e);
    }
    .av-gallery-badges {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      padding: 8px 10px;
      font-size: 11px;
    }
    .av-gallery-badge {
      padding: 2px 7px;
      border-radius: 6px;
      border: 1px solid var(--av-border, #2f3336);
      background: var(--av-bg, #0d1117);
      color: var(--av-text, #e7e9ea);
    }
    .av-gallery-detail {
      margin-bottom: 16px;
      padding: 14px;
      border: 1px solid var(--av-border, #2f3336);
      border-radius: 12px;
      background: var(--av-surface, #16181c);
    }
    .av-gallery-detail-nav {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      margin-bottom: 12px;
    }
    .av-gallery-pos { font-size: 12px; color: var(--av-muted, #8b949e); }
    .av-gallery-stage img, .av-gallery-stage video {
      max-width: 100%;
      max-height: 460px;
      border-radius: 8px;
      display: block;
    }
    .av-gallery-detail-meta { margin-top: 10px; font-size: 13px; }
    .av-gallery-detail-meta p { margin: 4px 0; }
    .av-gallery-alt { color: var(--av-muted, #8b949e); }
    .av-gallery-link { color: var(--av-accent, #4dd3d0); }
    .av-gallery-empty {
      list-style: none;
      column-span: all;
      padding: 36px 12px;
      text-align: center;
      color: var(--av-muted, #8b949e);
    }
    html.av-reduce-motion .av-gallery-select,
    html.av-reduce-motion .av-gallery-btn,
    html.av-reduce-motion .av-gallery-tile-btn {
      transition: none;
    }
    @media (pointer: coarse) {
      .av-gallery-select, .av-gallery-btn, .av-gallery-toggle {
        min-height: 44px;
      }
    }
    @media (max-width: 640px) {
      .av-gallery-dialog {
        width: 100vw;
        max-height: 100vh;
        height: 100vh;
        border: 0;
        border-radius: 0;
      }
      .av-gallery-header, .av-gallery-toolbar, .av-gallery-body {
        padding-inline: 14px;
      }
    }
    @media (forced-colors: active) {
      .av-gallery-dialog, .av-gallery-header, .av-gallery-toolbar, .av-gallery-detail, .av-gallery-tile-btn, .av-gallery-badge {
        background: Canvas;
        color: CanvasText;
        border: 1px solid CanvasText;
      }
      .av-gallery-tile-btn:hover, .av-gallery-tile-btn.is-selected {
        border: 2px solid Highlight;
      }
      .av-gallery-select, .av-gallery-btn {
        background: ButtonFace;
        color: ButtonText;
        border: 1px solid ButtonBorder;
      }
      .av-gallery-btn:disabled {
        color: GrayText;
        border-color: GrayText;
        opacity: 1;
      }
      .av-gallery-subtitle, .av-gallery-pos, .av-gallery-alt, .av-gallery-empty, .av-gallery-placeholder {
        color: CanvasText;
      }
      .av-gallery-link {
        color: LinkText;
      }
      .av-gallery-select:focus-visible, .av-gallery-btn:focus-visible, .av-gallery-tile-btn:focus-visible, .av-gallery-link:focus-visible, .av-gallery-toggle input:focus-visible {
        outline: 2px solid Highlight;
      }
    }
  `;
  (document.head ?? document.documentElement).append(style);
}
