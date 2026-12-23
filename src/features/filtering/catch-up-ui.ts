import {
  buildCatchUpDigest,
  type CatchUpCategory,
  type CatchUpMedia,
  type CatchUpRecord,
  type CatchUpSort
} from "./catch-up.ts";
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
import { ft } from "../core/feature-i18n.ts";
import type { FeatureContext } from "../registry.ts";

const DIALOG_ID = "av-catch-up-dialog";
const STYLE_ID = "av-catch-up-style";
const SESSION_KEY = "aviary.catchUp.ui.v1";

interface CatchUpUiState {
  windowHours: number;
  category: CatchUpCategory | "all";
  author: string | null;
  sort: CatchUpSort;
  groupByAuthor: boolean;
  scrollTop: number;
}

/**
 * Written as literal `ft` calls rather than a lookup table the caller indexes.
 *
 * tools/i18n-extract.mjs harvests literal ft call sites out of the source, so a label reached
 * through a computed index is invisible to it and ships untranslated however complete the catalog
 * looks. CLAUDE.md records this trap; this is the shape that avoids it.
 */
function categoryLabel(ctx: FeatureContext, category: CatchUpCategory | "all"): string {
  switch (category) {
    case "original":
      return ft(ctx, "Posts");
    case "replies":
      return ft(ctx, "Replies");
    case "quotes":
      return ft(ctx, "Quotes");
    case "reposts":
      return ft(ctx, "Reposts");
    case "filtered":
      return ft(ctx, "Filtered");
    default:
      return ft(ctx, "All");
  }
}

/** Hours back from now. The last one is everything older than the twelve hours before it. */
const WINDOW_HOURS = [1, 2, 4, 6, 8, 12, 13] as const;

/** Literal calls for the same reason as the categories: a table here shipped every one untranslated. */
function windowLabel(ctx: FeatureContext, hours: (typeof WINDOW_HOURS)[number]): string {
  switch (hours) {
    case 1:
      return ft(ctx, "Last hour");
    case 2:
      return ft(ctx, "Last 2 hours");
    case 4:
      return ft(ctx, "Last 4 hours");
    case 6:
      return ft(ctx, "Last 6 hours");
    case 8:
      return ft(ctx, "Last 8 hours");
    case 12:
      return ft(ctx, "Last 12 hours");
    default:
      return ft(ctx, "Over 12 hours ago");
  }
}

let activeInertCleanup: (() => void) | undefined;

export function openCatchUpDigest(
  ctx: FeatureContext,
  entries: readonly CatchUpRecord[]
): { count: number } {
  const restoreFocusTarget = deepActiveElement();
  activeInertCleanup?.();
  activeInertCleanup = undefined;
  document.getElementById(DIALOG_ID)?.remove();
  ensureStyle();
  const dialog = document.createElement("dialog");
  dialog.id = DIALOG_ID;
  dialog.className = "av-dialog av-catch-up-dialog";
  dialog.setAttribute("data-av-ui", "1");
  dialog.dir = dialogDirection(ctx);
  dialog.setAttribute("aria-labelledby", "av-catch-up-title");
  const state = readState();

  // Built once. Only the scroller's contents are replaced on a state change, because rebuilding
  // the whole dialog removed the select or chip the user had just operated -- focus fell back to
  // the dialog root and the next Tab restarted from the top, which made filtering the digest
  // unusable from the keyboard.
  const header = dialogHeader(
    {
      id: "av-catch-up-title",
      title: ft(ctx, "Catch up"),
      close: ft(ctx, "Close"),
      closeLabel: ft(ctx, "Close catch-up")
    },
    () => dialog.close()
  );
  header.summary.classList.add("av-catch-up-summary");
  header.close.classList.add("av-catch-up-close");
  const controls = document.createElement("div");
  controls.className = "av-dialog-toolbar av-catch-up-controls";
  const filters = document.createElement("div");
  filters.className = "av-catch-up-filters";
  filters.setAttribute("role", "group");
  filters.setAttribute("aria-label", ft(ctx, "Catch-up categories"));
  const scroller = document.createElement("div");
  scroller.className = "av-dialog-body av-catch-up-scroll";
  scroller.addEventListener("scroll", () => {
    state.scrollTop = scroller.scrollTop;
    writeState(state);
  }, { passive: true });

  const render = (): void => {
    renderDigest(ctx, { summary: header.summary, filters, scroller }, entries, state, render);
  };

  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener("close", () => {
    writeState(state);
    // Before the focus call: an inert opener can't take focus back.
    activeInertCleanup?.();
    activeInertCleanup = undefined;
    dialog.remove();
    if (restoreFocusTarget?.isConnected) {
      restoreFocusTarget.focus({ preventScroll: true });
    }
  }, { once: true });
  buildControls(ctx, controls, state, render);
  controls.append(filters);
  dialog.append(header.root, controls, scroller);
  document.body.append(dialog);
  render();
  activeInertCleanup = openModal(dialog, header.close);
  const digest = buildCatchUpDigest(entries, state);
  return { count: digest.records.length };
}

/**
 * Takes the digest and its stylesheet back off the page.
 *
 * The dialog removes itself on `close`, but nothing fires that during teardown, and the stylesheet
 * was never removed at all -- so after `registry.destroyAll` the page had not returned to what X
 * rendered, which is the contract every feature is held to.
 */
export function closeCatchUpDigest(): void {
  activeInertCleanup?.();
  activeInertCleanup = undefined;
  document.getElementById(DIALOG_ID)?.remove();
  document.getElementById(STYLE_ID)?.remove();
  releaseDialogStyle(DIALOG_ID);
}

interface DialogParts {
  summary: HTMLElement;
  filters: HTMLElement;
  scroller: HTMLElement;
}

/** Built once. Their values are read from `state`, so a re-render never replaces them. */
function buildControls(
  ctx: FeatureContext,
  controls: HTMLElement,
  state: CatchUpUiState,
  rerender: () => void
): void {
  const time = dialogSelect(
    ft(ctx, "Time"),
    WINDOW_HOURS.map((hours) => [String(hours), windowLabel(ctx, hours)] as const),
    String(state.windowHours),
    (value) => {
      state.windowHours = Number(value);
      state.scrollTop = 0;
      rerender();
    }
  );
  const sort = dialogSelect(
    ft(ctx, "Sort"),
    [
      ["newest", ft(ctx, "Newest first")],
      ["oldest", ft(ctx, "Oldest first")],
      ["density", ft(ctx, "Shortest first")]
    ],
    state.sort,
    (value) => {
      state.sort = value as CatchUpSort;
      state.scrollTop = 0;
      rerender();
    }
  );
  const group = dialogCheck(ft(ctx, "Group by author"), state.groupByAuthor, (checked) => {
    state.groupByAuthor = checked;
    rerender();
  });
  controls.append(time.field, sort.field, group);
}

/**
 * Repaints what the state actually changes: the summary count, the chip counts and pressed state,
 * and the scroller's contents. The header, the selects and the chips themselves stay mounted, so
 * whatever the reader was operating still has focus when this returns.
 */
function renderDigest(
  ctx: FeatureContext,
  parts: DialogParts,
  entries: readonly CatchUpRecord[],
  state: CatchUpUiState,
  rerender: () => void
): void {
  const digest = buildCatchUpDigest(entries, state);

  const shown = digest.records.length;
  parts.summary.textContent =
    shown === 0
      ? ft(ctx, "No posts to show")
      : shown === 1
        ? ft(ctx, "1 post you've already scrolled past")
        : ft(ctx, "{count} posts you've already scrolled past").replace("{count}", String(shown));

  const categories = ["all", "original", "replies", "quotes", "reposts", "filtered"] as const;
  if (parts.filters.childElementCount === 0) {
    for (const category of categories) {
      const chip = dialogButton(categoryLabel(ctx, category), "av-catch-up-filter");
      chip.append(" ", element("span", "", "av-catch-up-count"));
      chip.dataset.avCategory = category;
      chip.addEventListener("click", () => {
        state.category = category;
        state.scrollTop = 0;
        rerender();
      });
      parts.filters.append(chip);
    }
  }
  for (const chip of Array.from(parts.filters.children)) {
    const category = (chip as HTMLElement).dataset.avCategory as CatchUpCategory | "all";
    const count = chip.querySelector(".av-catch-up-count");
    if (count) count.textContent = String(digest.counts[category]);
    chip.setAttribute("aria-pressed", String(state.category === category));
  }

  const content = document.createDocumentFragment();
  const links = buildLinks(ctx, digest.topLinks);
  if (links) content.append(links);

  if (digest.records.length === 0) {
    // Two different nothings: a filter that hides what's there, and a stretch with nothing in it.
    const hidden = state.category !== "all" && digest.counts.all > 0;
    content.append(
      hidden
        ? dialogEmpty(ft(ctx, "None of these here."), ft(ctx, "Choose All, or look further back."))
        : dialogEmpty(
            ft(ctx, "Nothing here yet."),
            ft(ctx, "Posts you scroll past on X show up here. Try a different time, or come back later.")
          )
    );
  } else {
    appendRecords(ctx, content, digest.records, state.groupByAuthor);
    content.append(element("p", ft(ctx, "That's all."), "av-catch-up-end"));
  }
  parts.scroller.replaceChildren(content);
  queueMicrotask(() => {
    parts.scroller.scrollTop = Math.max(0, state.scrollTop);
  });
}

function appendRecords(
  ctx: FeatureContext,
  parent: ParentNode,
  records: readonly CatchUpRecord[],
  grouped: boolean
): void {
  let lastAuthor: string | null = null;
  for (const record of records) {
    const key = (record.handle ?? "").toLowerCase();
    if (grouped && key !== lastAuthor) {
      const heading = element("h3", atHandle(ctx, record.handle, ft(ctx, "Unknown account")), "av-catch-up-author");
      parent.append(heading);
      lastAuthor = key;
    }
    parent.append(recordRow(ctx, record, grouped));
  }
}

/** Under an author heading the name would only repeat, so the row starts with its time. */
function recordRow(ctx: FeatureContext, record: CatchUpRecord, grouped: boolean): HTMLElement {
  const row = element("article", "", "av-catch-up-record");
  row.dataset.avCategory = record.category;
  const meta = element("div", "", "av-catch-up-meta");
  if (!grouped) {
    meta.append(
      element("span", atHandle(ctx, record.handle, ft(ctx, "Unknown account")), "av-catch-up-author-name")
    );
  }
  const time = element("time", formatTime(record.seenAt, ctx.settings?.i18n?.locale), "av-catch-up-time");
  time.dateTime = record.capturedAt;
  meta.append(time);
  row.append(meta);
  if (record.text) row.append(element("p", record.text, "av-catch-up-text"));
  else if (record.media.length === 0) {
    row.append(element("p", ft(ctx, "This post has no text."), "av-catch-up-text is-missing"));
  }
  if (record.filterReason) row.append(element("p", record.filterReason, "av-catch-up-reason"));
  if (record.media.length > 0) {
    const media = element("div", "", "av-catch-up-media");
    for (const item of record.media) media.append(mediaControl(ctx, item));
    row.append(media);
  }
  if (record.permalink) row.append(dialogLink(ft(ctx, "Open post"), record.permalink));
  return row;
}

/**
 * Nothing is fetched from X until the reader asks for it, so media starts out as a button that says
 * what it will show, and the picture or player takes its place.
 */
function mediaControl(ctx: FeatureContext, item: CatchUpMedia): HTMLElement {
  if (item.kind === "subtitle") return dialogLink(ft(ctx, "Open captions"), item.url);
  const label =
    item.kind === "photo"
      ? ft(ctx, "Show photo")
      : item.kind === "video"
        ? ft(ctx, "Show video")
        : item.kind === "audio"
          ? ft(ctx, "Play audio")
          : ft(ctx, "Show thumbnail");
  const preview = dialogButton(label, "av-catch-up-media-preview");
  preview.addEventListener("click", () => {
    const media = createMedia(ctx, item);
    media.addEventListener("error", () => {
      if (media.isConnected) {
        media.replaceWith(
          element("p", ft(ctx, "That didn't load. X may have removed it."), "av-catch-up-media-fallback")
        );
      }
    }, { once: true });
    preview.replaceWith(media);
    media.focus();
  }, { once: true });
  return preview;
}

function createMedia(ctx: FeatureContext, item: CatchUpMedia): HTMLElement {
  if (item.kind === "video") {
    const video = document.createElement("video");
    video.controls = true;
    video.preload = "metadata";
    video.playsInline = true;
    video.src = item.url;
    if (item.poster) video.poster = item.poster;
    return video;
  }
  if (item.kind === "audio") {
    const audio = document.createElement("audio");
    audio.controls = true;
    audio.preload = "metadata";
    audio.src = item.url;
    return audio;
  }
  const image = document.createElement("img");
  image.src = item.url;
  image.alt = item.altText || ft(ctx, "Photo from this post, with no description");
  image.loading = "lazy";
  image.referrerPolicy = "no-referrer";
  image.tabIndex = -1;
  return image;
}

function buildLinks(
  ctx: FeatureContext,
  links: ReturnType<typeof buildCatchUpDigest>["topLinks"]
): HTMLElement | null {
  if (links.length === 0) return null;
  const section = element("section", "", "av-catch-up-links");
  section.append(element("h3", ft(ctx, "Top links")));
  for (const link of links.slice(0, 5)) {
    const row = element("div", "", "av-catch-up-link-row");
    const anchor = dialogLink(link.url.replace(/^https?:\/\/(?:www\.)?/i, ""), link.url);
    row.append(
      anchor,
      element(
        "span",
        link.shared === 1
          ? ft(ctx, "in 1 post")
          : ft(ctx, "in {count} posts").replace("{count}", String(link.shared))
      )
    );
    section.append(row);
  }
  return section;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text: string, className?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = text;
  return node;
}

function formatTime(value: number, locale?: string): string {
  try {
    const resolvedLocale = locale && locale !== "auto" ? locale : undefined;
    return new Intl.DateTimeFormat(resolvedLocale, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(value);
  } catch {
    return new Date(value).toISOString();
  }
}

function readState(): CatchUpUiState {
  const fallback: CatchUpUiState = { windowHours: 1, category: "all", author: null, sort: "newest", groupByAuthor: false, scrollTop: 0 };
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<CatchUpUiState>;
    return {
      windowHours: typeof parsed.windowHours === "number" ? parsed.windowHours : fallback.windowHours,
      category: parsed.category === "original" || parsed.category === "replies" || parsed.category === "quotes" || parsed.category === "reposts" || parsed.category === "filtered" ? parsed.category : "all",
      author: typeof parsed.author === "string" ? parsed.author : null,
      sort: parsed.sort === "oldest" || parsed.sort === "density" ? parsed.sort : "newest",
      // "Author" used to be a sort order as well as this checkbox, and a tab left open still has it.
      groupByAuthor: parsed.groupByAuthor === true || parsed.sort === "author",
      scrollTop: typeof parsed.scrollTop === "number" && parsed.scrollTop > 0 ? parsed.scrollTop : 0
    };
  } catch {
    return fallback;
  }
}

function writeState(state: CatchUpUiState): void {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(state));
  } catch {
    // A private browsing session may reject sessionStorage; the digest remains usable in memory.
  }
}

function ensureStyle(): void {
  useDialogStyle(DIALOG_ID);
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
.av-catch-up-dialog {
  --av-dialog-width: 760px;
}

.av-catch-up-filters {
  display: flex;
  flex: 1 0 100%;
  flex-wrap: wrap;
  gap: 8px;
}

.av-catch-up-filter {
  padding-inline: 12px;
}

.av-catch-up-count {
  margin-inline-start: 4px;
  color: var(--av-muted, rgb(132, 139, 145));
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.av-catch-up-scroll h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 700;
  line-height: 1.4;
}

.av-catch-up-links {
  padding-bottom: 16px;
  border-bottom: 1px solid var(--av-border, rgb(47, 51, 54));
}

.av-catch-up-link-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  padding-top: 8px;
  font-size: 13px;
}

.av-catch-up-link-row a {
  overflow: hidden;
  min-width: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.av-catch-up-link-row span {
  flex: none;
  color: var(--av-muted, rgb(132, 139, 145));
}

.av-catch-up-record {
  display: grid;
  justify-items: start;
  gap: 8px;
  padding: 16px 0;
  border-bottom: 1px solid var(--av-border, rgb(47, 51, 54));
}

.av-catch-up-record:first-child {
  padding-top: 0;
}

.av-catch-up-author {
  padding-top: 20px;
}

.av-catch-up-author:first-child {
  padding-top: 0;
}

.av-catch-up-author + .av-catch-up-record {
  padding-top: 6px;
}

.av-catch-up-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 2px 8px;
}

.av-catch-up-author-name {
  font-weight: 700;
}

.av-catch-up-time {
  color: var(--av-muted, rgb(132, 139, 145));
  font-size: 13px;
}

.av-catch-up-text,
.av-catch-up-reason,
.av-catch-up-media-fallback,
.av-catch-up-end {
  margin: 0;
}

/* Posts keep their own reading order, whichever way the dialog runs. */
.av-catch-up-text,
.av-catch-up-reason {
  unicode-bidi: plaintext;
}

.av-catch-up-text {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.av-catch-up-text.is-missing,
.av-catch-up-media-fallback {
  color: var(--av-muted, rgb(132, 139, 145));
}

.av-catch-up-reason {
  color: var(--av-warn, rgb(245, 195, 106));
  font-size: 13px;
}

.av-catch-up-media {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 8px;
  max-width: 100%;
}

.av-catch-up-media :is(img, video) {
  display: block;
  max-width: 100%;
  max-height: 360px;
  border-radius: 8px;
}

.av-catch-up-media audio {
  max-width: 100%;
}

.av-catch-up-end {
  padding-top: 20px;
  color: var(--av-muted, rgb(132, 139, 145));
  font-size: 13px;
  text-align: center;
}

@media (forced-colors: active) {
  .av-catch-up-record,
  .av-catch-up-links {
    border-color: CanvasText;
  }
}
`;
  (document.head ?? document.documentElement).append(style);
}
