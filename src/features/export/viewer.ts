import { supportedLocales, translateText } from "../../platform/i18n.ts";
import { serializeExportRecords } from "./assets.ts";
import {
  reconstructThreads,
  threadRecordKey,
  type ReconstructedThread
} from "./thread-reconstruction.ts";
import type { ExportRecord } from "./types.ts";
import { documentCopy, postContext, type DocumentCopy } from "./document-page.ts";
import { filterShareRecords, normalizeAudienceSelection, type ExportAudienceSelection } from "./audience.ts";

/**
 * The viewer's copy, in English, keyed by the id its markup uses.
 *
 * The exported viewer is a standalone file, so its strings have to be inlined into the
 * generated HTML rather than looked up at runtime. They used to be inlined as a second,
 * hand-maintained nine-locale table living outside the catalog and outside the extractor —
 * a table nothing could keep honest, in a repository that has already lost five separate
 * rounds of copy to i18n blind spots.
 *
 * Now only the English source lives here and every translation is resolved from the one
 * catalog at generation time. A viewer string is a catalog string like any other.
 */
const VIEWER_COPY = {
  title: "Aviary archive",
  subtitle: "Works without a connection. Nothing loads from X unless you open a link.",
  language: "Language",
  search: "Search posts",
  status: "Media",
  all: "All posts",
  captured: "With saved media",
  remote: "With media still on X",
  missing: "With missing media",
  sort: "Sort",
  newest: "Newest first",
  oldest: "Oldest first",
  handle: "Handle",
  thread: "Group by thread",
  shownOf: "{shown} of {total} posts",
  noResults: "No posts match. Try another search or filter.",
  empty: "No posts were saved in this archive.",
  gap: "A post is missing here",
  gapDetail: "It wasn't saved, so this thread has a gap.",
  conversation: "Conversation",
  authorRun: "{count} posts by {author}",
} as const;

type ViewerCopyKey = keyof typeof VIEWER_COPY;
export type ViewerLabels = Record<ViewerCopyKey | keyof DocumentCopy | "name", string>;

/** Resolve every viewer string for every shipped locale, from the shared catalog. */
function buildViewerLabels(): Record<string, ViewerLabels> {
  const table: Record<string, ViewerLabels> = {};
  for (const locale of supportedLocales()) {
    const entry = { ...documentCopy(locale.code), name: locale.label } as ViewerLabels;
    for (const [key, english] of Object.entries(VIEWER_COPY)) {
      entry[key as ViewerCopyKey] = translateText(locale.code, english);
    }
    table[locale.code] = entry;
  }
  return table;
}

const LOCALE_ORDER: string[] = supportedLocales().map((locale) => locale.code);
const RTL_CODES: string[] = supportedLocales()
  .filter((locale) => locale.direction === "rtl")
  .map((locale) => locale.code);

export function buildExportViewer(
  records: readonly ExportRecord[],
  options: { audience?: Partial<ExportAudienceSelection> } = {}
): Uint8Array {
  const visibleRecords = filterShareRecords(records, normalizeAudienceSelection(options.audience));
  const serialized = serializeExportRecords(visibleRecords);
  const data = safeJson(serialized.map((record, index) => ({ ...record, context: postContext(visibleRecords[index]!) })));
  const threads = safeJson(serializeThreads(reconstructThreads(visibleRecords)));
  const labels = safeJson(buildViewerLabels());
  const script = viewerScript(labels, LOCALE_ORDER, RTL_CODES);
  const html = `<!doctype html>
<html lang="en" dir="ltr"><head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Aviary archive</title>
<style>${VIEWER_STYLES}</style>
</head><body>
<main id="app">
  <header class="hero">
    <div><h1 id="title">Aviary archive</h1><p id="subtitle"></p></div>
    <label class="locale"><span id="language-label">Language</span><select id="locale"></select></label>
  </header>
  <section id="toolbar" class="toolbar" aria-labelledby="search-label">
    <label><span id="search-label">Search posts</span><input id="search" type="search" autocomplete="off" /></label>
    <label><span id="status-label">Media</span><select id="status"></select></label>
    <label><span id="sort-label">Sort</span><select id="sort"></select></label>
    <label class="check"><input id="thread" type="checkbox" /><span id="thread-label">Group by thread</span></label>
  </section>
  <p id="summary" class="summary" role="status"></p>
  <p id="empty" class="empty" hidden></p>
  <div id="records" class="records" role="region" aria-label="Aviary records">
    <div id="canvas" class="canvas"><div id="top-spacer"></div><div id="list"></div><div id="bottom-spacer"></div></div>
  </div>
</main>
<script type="application/json" id="records-data">${data}</script>
<script type="application/json" id="threads-data">${threads}</script>
<script>${script}</script>
</body></html>`;
  return new TextEncoder().encode(html);
}

function safeJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function serializeThreads(threads: readonly ReconstructedThread[]): Array<Record<string, unknown>> {
  return threads.map((thread) => ({
    id: thread.id,
    rootId: thread.rootId,
    kind: thread.kind,
    participants: thread.participants,
    authorRuns: thread.authorRuns,
    items: thread.items.map((item) => item.kind === "gap"
      ? { kind: "gap", missingId: item.missingId, parentId: item.parentId, depth: item.depth }
      : {
          kind: "post",
          key: threadRecordKey(item.record),
          depth: item.depth,
          parentId: item.parentId,
          differentAuthor: item.differentAuthor
        })
  }));
}

/**
 * The registry's own locale list, not a copy of it.
 *
 * The header of this file condemns exactly the pattern these two literals were: a second
 * hand-maintained table that nothing can keep honest. Adding a locale left the picker short and
 * `localeFromBrowser()` falling back to English; adding a right-to-left one rendered it the wrong
 * way round; removing one made `LABELS[code].name` throw inside `applyLabels()`, which is the
 * generated IIFE's last statement, so the whole viewer came up blank. Every test still passed
 * through all of it, because nothing could see these lines.
 */
function viewerScript(labels: string, locales: readonly string[], rtl: readonly string[]): string {
  return `(function () {
  "use strict";
  const LABELS = ${labels};
  const RECORDS = JSON.parse(document.getElementById("records-data").textContent || "[]");
  const THREADS = JSON.parse(document.getElementById("threads-data").textContent || "[]");
  const LOCALES = ${JSON.stringify(locales)};
  const RTL = new Set(${JSON.stringify(rtl)});
  const state = { locale: localeFromBrowser(), query: "", status: "all", sort: "newest", thread: false };
  const overscan = 4;
  const viewport = document.getElementById("records");
  const list = document.getElementById("list");
  const topSpacer = document.getElementById("top-spacer");
  const bottomSpacer = document.getElementById("bottom-spacer");
  const empty = document.getElementById("empty");
  const summary = document.getElementById("summary");
  const queryInput = document.getElementById("search");
  const statusSelect = document.getElementById("status");
  const sortSelect = document.getElementById("sort");
  const threadInput = document.getElementById("thread");
  const localeSelect = document.getElementById("locale");
  const text = (tag, value, className) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.textContent = value;
    return node;
  };
  const clear = (node) => { while (node.firstChild) node.removeChild(node.firstChild); };
  const currentLabels = () => LABELS[state.locale] || LABELS.en;
  const interpolate = (value, replacements) => Object.entries(replacements).reduce(
    (result, entry) => result.replaceAll("{" + entry[0] + "}", () => String(entry[1])), value
  );
  const captureOf = (media) => media && media.capture ? media.capture : {
    status: media && media.url ? "remote-reference" : "missing",
    sourceUrl: media && media.url ? media.url : "",
    capturedAt: null,
    byteLength: null,
    sha256: null,
    retryable: Boolean(media && media.url)
  };
  const kindLabel = (kind) => {
    const labels = currentLabels();
    return kind === "subtitle" ? labels.captions : labels[kind] || kind;
  };
  const postCount = (count) => interpolate(
    count === 1 ? currentLabels().postCountSingular : currentLabels().postCountPlural, { count }
  );
  // The post's own time, or the time it was saved when X never gave one.
  const timeOf = (record) => Date.parse(record.createdAt || "") || Date.parse(record.capturedAt || "") || 0;
  const timeLabel = (record) => {
    const time = timeOf(record);
    if (!time) return "";
    const at = new Intl.DateTimeFormat(state.locale, { dateStyle: "medium", timeStyle: "short" }).format(time);
    return Date.parse(record.createdAt || "") ? at : interpolate(currentLabels().savedAt, { at });
  };
  const outsideLink = (href, label) => {
    const link = document.createElement("a");
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = label;
    return link;
  };
  const mediaStatuses = (record) => new Set((record.media || []).map((media) => captureOf(media).status));
  const recordText = (record) => [record.handle, record.displayName, record.text, record.permalink]
    .concat((record.context || []).flatMap((part) => [part.detail].concat(part.lines)))
    .filter(Boolean).join(" ").toLocaleLowerCase();
  const recordKey = (record) => record.tweetId
    ? "tweet:" + record.tweetId
    : ["record", record.surface || "", record.permalink || "", record.capturedAt || "", String(record.text || "").slice(0, 160)].join("|");
  function localeFromBrowser() {
    // The same choice as matchLocale() in the app, which this page can't reach.
    const [language, ...parts] = (navigator.language || "en").trim().toLowerCase().split(/[-_]/);
    if (language === "zh") {
      const traditional = parts.some((part) => part === "hant" || part === "tw" || part === "hk" || part === "mo");
      return traditional && !parts.includes("hans") ? "zh-TW" : "zh-CN";
    }
    return LOCALES.includes(language) ? language : "en";
  }
  function populateSelect(select, options, selected) {
    clear(select);
    options.forEach((option) => {
      const item = document.createElement("option");
      item.value = option[0];
      item.textContent = option[1];
      item.selected = option[0] === selected;
      select.append(item);
    });
  }
  function applyLabels() {
    const labels = currentLabels();
    document.documentElement.lang = state.locale;
    document.documentElement.dir = RTL.has(state.locale) ? "rtl" : "ltr";
    document.title = labels.title;
    document.getElementById("title").textContent = labels.title;
    document.getElementById("subtitle").textContent = labels.subtitle;
    document.getElementById("language-label").textContent = labels.language;
    document.getElementById("search-label").textContent = labels.search;
    document.getElementById("status-label").textContent = labels.status;
    document.getElementById("sort-label").textContent = labels.sort;
    document.getElementById("thread-label").textContent = labels.thread;
    queryInput.setAttribute("aria-label", labels.search);
    statusSelect.setAttribute("aria-label", labels.status);
    sortSelect.setAttribute("aria-label", labels.sort);
    threadInput.setAttribute("aria-label", labels.thread);
    viewport.setAttribute("aria-label", labels.title);
    populateSelect(localeSelect, LOCALES.map((code) => [code, LABELS[code].name]), state.locale);
    populateSelect(statusSelect, [["all", labels.all], ["captured-bytes", labels.captured], ["remote-reference", labels.remote], ["missing", labels.missing]], state.status);
    populateSelect(sortSelect, [["newest", labels.newest], ["oldest", labels.oldest], ["handle", labels.handle]], state.sort);
    lastRenderRangeKey = "";
    render();
  }
  let cachedFilterKey = "";
  let cachedGroups = [];
  let cachedTotalRecords = 0;
  let cachedKeys = [];
  let lastRenderRangeKey = "";
  // Heights of the cards drawn so far, by post. The rest use the average of the first batch.
  const measured = new Map();
  let typicalHeight = 150;
  let calibrated = false;
  let printing = false;
  const heightAt = (index) => measured.get(cachedKeys[index]) || typicalHeight;
  const heightBetween = (from, to) => {
    let sum = 0;
    for (let index = from; index < to; index += 1) sum += heightAt(index);
    return sum;
  };
  function getFilteredGroups() {
    const key = state.query + "\\0" + state.status + "\\0" + state.sort + "\\0" + String(state.thread);
    if (key === cachedFilterKey) return { groups: cachedGroups, totalRecords: cachedTotalRecords };
    cachedFilterKey = key;
    cachedGroups = filteredRecords();
    cachedKeys = cachedGroups.map((group) => {
      const first = group.find((entry) => !entry.__aviaryGap);
      return (state.thread ? "thread:" : "post:") + (first ? recordKey(first) : "");
    });
    cachedTotalRecords = cachedGroups.reduce((sum, group) => sum + group.filter((entry) => !entry.__aviaryGap).length, 0);
    lastRenderRangeKey = "";
    return { groups: cachedGroups, totalRecords: cachedTotalRecords };
  }
  function filteredRecords() {
    const query = state.query.trim().toLocaleLowerCase();
    const filtered = RECORDS.filter((record) => {
      if (query && !recordText(record).includes(query)) return false;
      if (state.status !== "all" && !mediaStatuses(record).has(state.status)) return false;
      return true;
    });
    filtered.sort((left, right) => {
      if (state.sort === "handle") return String(left.handle || "").localeCompare(String(right.handle || ""));
      const leftDate = timeOf(left);
      const rightDate = timeOf(right);
      return state.sort === "newest" ? rightDate - leftDate : leftDate - rightDate;
    });
    if (!state.thread) return filtered.map((record) => [record]);
    const groups = threadGroups(filtered);
    groups.sort((left, right) => compareGroups(left, right, state.sort));
    return groups;
  }
  function threadGroups(records) {
    const byKey = new Map(records.map((record) => [recordKey(record), record]));
    const used = new Set();
    const result = [];
    THREADS.forEach((thread) => {
      const items = thread.items || [];
      const hasAnyMatchingPost = items.some((candidate) => candidate.kind === "post" && byKey.has(candidate.key));
      if (!hasAnyMatchingPost) return;
      const group = [];
      items.forEach((item) => {
        if (item.kind === "gap") {
          group.push({ __aviaryGap: true, missingId: item.missingId, parentId: item.parentId, depth: item.depth });
          return;
        }
        const record = byKey.get(item.key);
        if (!record) return;
        used.add(item.key);
        group.push({ ...record, __threadDepth: item.depth, __differentAuthor: item.differentAuthor });
      });
      result.push(group);
    });
    const leftovers = new Map();
    records.forEach((record) => {
      const key = recordKey(record);
      if (used.has(key)) return;
      const groupKey = record.conversationId || record.rootId || record.threadId || recordKey(record);
      const group = leftovers.get(groupKey) || [];
      group.push(record);
      leftovers.set(groupKey, group);
    });
    return result.concat(Array.from(leftovers.values()));
  }
  function appendMedia(card, group) {
    const labels = currentLabels();
    const media = group.filter((entry) => !entry.__aviaryGap).flatMap((record) => record.media || []);
    if (media.length === 0) return;
    const section = document.createElement("div");
    section.className = "media";
    media.slice(0, 24).forEach((entry) => {
      const capture = captureOf(entry);
      const kind = kindLabel(entry.kind);
      const item = document.createElement("div");
      item.className = "media-item status-" + capture.status;
      const safePackagePath =
        typeof capture.packagePath === "string" &&
        /^[a-z0-9._-]+(?:\\/[a-z0-9._-]+)*$/i.test(capture.packagePath) &&
        !capture.packagePath.split("/").some((segment) => segment === "." || segment === "..")
          ? capture.packagePath
          : "";
      if (capture.status === "captured-bytes" && safePackagePath) {
        if (entry.kind === "photo" || entry.kind === "thumbnail" || /^image\\//i.test(entry.type || "")) {
          const link = outsideLink(safePackagePath, "");
          const image = document.createElement("img");
          image.src = safePackagePath;
          image.loading = "lazy";
          image.alt = entry.altText || kind;
          link.append(image);
          item.append(link);
        } else if (entry.kind === "video" || /^video\\//i.test(entry.type || "")) {
          const video = document.createElement("video");
          video.controls = true;
          video.preload = "metadata";
          video.playsInline = true;
          video.src = safePackagePath;
          item.append(video);
        } else if (entry.kind === "audio" || /^audio\\//i.test(entry.type || "")) {
          const audio = document.createElement("audio");
          audio.controls = true;
          audio.preload = "metadata";
          audio.src = safePackagePath;
          item.append(audio);
        } else {
          const track = entry.label || entry.language;
          item.append(outsideLink(safePackagePath, track ? kind + " (" + track + ")" : kind));
        }
      } else {
        item.classList.add("note");
        item.append(text("span", interpolate(labels.fileNotSaved, { kind })));
        if (/^https?:\\/\\//i.test(capture.sourceUrl || "")) item.append(outsideLink(capture.sourceUrl, labels.openOriginal));
        if (entry.altText) item.append(text("span", interpolate(labels.imageDescription, { text: entry.altText }), "description"));
      }
      section.append(item);
    });
    if (media.length > 24) section.append(text("small", "+" + (media.length - 24)));
    card.append(section);
  }
  function appendCard(group) {
    const posts = group.filter((entry) => !entry.__aviaryGap);
    const record = posts[0] || {};
    const card = document.createElement("article");
    card.className = "record-card";
    const heading = document.createElement("div");
    heading.className = "record-heading";
    heading.append(text("h2", record.displayName || (record.handle ? "@" + record.handle : currentLabels().unknownAuthor)));
    if (record.displayName && record.handle) heading.append(text("span", "@" + record.handle, "handle"));
    if (posts.length > 1) heading.append(text("span", postCount(posts.length), "thread-count"));
    if (posts.some((entry) => entry.__differentAuthor)) heading.append(text("span", currentLabels().conversation, "thread-conversation"));
    if (group.some((entry) => entry.__aviaryGap)) heading.append(text("span", currentLabels().gap, "thread-gap-count"));
    const when = timeOf(record);
    if (when) {
      const time = text("time", timeLabel(record), "date");
      time.dateTime = new Date(when).toISOString();
      heading.append(time);
    }
    card.append(heading);
    let run = [];
    const flushRun = () => {
      if (run.length === 0) return;
      if (run.length === 1) {
        appendPost(card, run[0]);
      } else {
        const details = document.createElement("details");
        details.className = "author-run";
        const author = run[0].displayName || (run[0].handle ? "@" + run[0].handle : currentLabels().unknownAuthor);
        details.append(text("summary", interpolate(currentLabels().authorRun, { count: run.length, author })));
        run.forEach((entry) => appendPost(details, entry));
        card.append(details);
      }
      run = [];
    };
    group.forEach((entry) => {
      if (entry.__aviaryGap) {
        flushRun();
        const gap = document.createElement("div");
        gap.className = "thread-gap";
        gap.append(text("strong", currentLabels().gap));
        gap.append(text("small", currentLabels().gapDetail));
        if (/^\\d+$/.test(entry.missingId || "")) {
          gap.append(outsideLink("https://x.com/i/status/" + entry.missingId, currentLabels().viewOnX));
        } else if (entry.missingId) {
          gap.append(text("code", entry.missingId));
        }
        card.append(gap);
        return;
      }
      const previous = run[run.length - 1];
      if (previous && (previous.authorId || previous.handle || previous.displayName || "unknown") !== (entry.authorId || entry.handle || entry.displayName || "unknown")) flushRun();
      run.push(entry);
    });
    flushRun();
    appendMedia(card, group);
    if (record.permalink && /^https?:\\/\\//i.test(record.permalink)) {
      card.append(outsideLink(record.permalink, currentLabels().viewOnX));
    }
    return card;
  }
  function compareGroups(left, right, sort) {
    const leftPosts = left.filter((entry) => !entry.__aviaryGap);
    const rightPosts = right.filter((entry) => !entry.__aviaryGap);
    if (sort === "handle") {
      return String(leftPosts[0]?.handle || "").localeCompare(String(rightPosts[0]?.handle || ""));
    }
    const leftTimes = leftPosts.map(timeOf).filter((t) => t > 0);
    const rightTimes = rightPosts.map(timeOf).filter((t) => t > 0);
    const leftTime = sort === "newest"
      ? (leftTimes.length ? Math.max(...leftTimes) : 0)
      : (leftTimes.length ? Math.min(...leftTimes) : Number.MAX_SAFE_INTEGER);
    const rightTime = sort === "newest"
      ? (rightTimes.length ? Math.max(...rightTimes) : 0)
      : (rightTimes.length ? Math.min(...rightTimes) : Number.MAX_SAFE_INTEGER);
    return sort === "newest" ? rightTime - leftTime : leftTime - rightTime;
  }
  function appendPost(card, entry) {
    const labels = currentLabels();
    if (String(entry.text || "").trim()) {
      const body = text("p", entry.text, "body");
      body.dir = "auto";
      if (typeof entry.language === "string") body.lang = entry.language;
      if (entry.__differentAuthor) body.classList.add("different-author");
      card.append(body);
    }
    if (entry.textState) card.append(text("p", entry.textState === "shortened" ? labels.textShortened : labels.textMissing, "context-title"));
    (entry.context || []).forEach((part) => {
      const block = document.createElement("aside");
      block.className = "context";
      block.append(text("p", [labels[part.label], part.detail].filter(Boolean).join(" · "), "context-title"));
      const lines = part.lines.map((line) => {
        const node = text(part.list ? "li" : "p", part.href ? "" : line);
        if (part.href) node.append(outsideLink(part.href, line));
        return node;
      });
      // A list takes one direction as a whole, or its bullets land outside it.
      const parent = part.list ? document.createElement("ul") : block;
      (part.list ? [parent] : lines).forEach((node) => { node.dir = "auto"; });
      parent.append(...lines);
      if (part.list) block.append(parent);
      card.append(block);
    });
  }
  function render() {
    const { groups, totalRecords } = getFilteredGroups();
    const labels = currentLabels();
    summary.textContent = totalRecords === RECORDS.length
      ? postCount(totalRecords)
      : interpolate(labels.shownOf, { shown: totalRecords, total: RECORDS.length });
    empty.hidden = groups.length !== 0;
    viewport.hidden = groups.length === 0;
    empty.textContent = RECORDS.length === 0 ? labels.empty : labels.noResults;
    if (groups.length === 0) {
      if (lastRenderRangeKey !== "empty") {
        lastRenderRangeKey = "empty";
        clear(list);
        topSpacer.style.height = "0px";
        bottomSpacer.style.height = "0px";
      }
      return;
    }
    // The first card on screen, and how far into it the reader has scrolled.
    let first = 0;
    let before = 0;
    while (first < groups.length - 1 && before + heightAt(first) <= viewport.scrollTop) {
      before += heightAt(first);
      first += 1;
    }
    const into = viewport.scrollTop - before;
    // The list grows to fit its posts, so before the first draw it has no height to go by.
    const bottom = viewport.scrollTop + Math.max(viewport.clientHeight, Math.min(window.innerHeight, 900));
    let last = first;
    for (let reach = before; last < groups.length && reach < bottom; last += 1) reach += heightAt(last);
    const start = printing ? 0 : Math.max(0, first - overscan);
    const end = printing ? groups.length : Math.min(groups.length, last + overscan);
    const rangeKey = cachedFilterKey + "\\0" + state.locale + "\\0" + start + ":" + end;
    if (rangeKey === lastRenderRangeKey) return;
    lastRenderRangeKey = rangeKey;
    clear(list);
    for (let index = start; index < end; index += 1) list.append(appendCard(groups[index]));
    Array.from(list.children).forEach((card, offset) => measured.set(cachedKeys[start + offset], card.offsetHeight));
    if (!calibrated) {
      calibrated = true;
      typicalHeight = Math.max(60, heightBetween(start, end) / (end - start));
    }
    topSpacer.style.height = heightBetween(0, start) + "px";
    bottomSpacer.style.height = heightBetween(end, groups.length) + "px";
    // Cards above were estimates until now. Keep the same line of text under the reader's eye.
    const settled = heightBetween(0, first) + into;
    if (first > 0 && Math.abs(settled - viewport.scrollTop) > 1) viewport.scrollTop = settled;
  }
  function redraw() {
    measured.clear();
    calibrated = false;
    lastRenderRangeKey = "";
    render();
  }
  queryInput.addEventListener("input", () => { state.query = queryInput.value; viewport.scrollTop = 0; render(); });
  statusSelect.addEventListener("change", () => { state.status = statusSelect.value; viewport.scrollTop = 0; render(); });
  sortSelect.addEventListener("change", () => { state.sort = sortSelect.value; viewport.scrollTop = 0; render(); });
  threadInput.addEventListener("change", () => { state.thread = threadInput.checked; viewport.scrollTop = 0; render(); });
  localeSelect.addEventListener("change", () => { state.locale = localeSelect.value; applyLabels(); });
  viewport.addEventListener("scroll", render, { passive: true });
  window.addEventListener("resize", redraw, { passive: true });
  // Paper has no scroll position, so a printed copy holds every post.
  window.addEventListener("beforeprint", () => { printing = true; redraw(); });
  window.addEventListener("afterprint", () => { printing = false; redraw(); });
  viewport.tabIndex = 0;
  document.getElementById("toolbar").hidden = RECORDS.length === 0;
  summary.hidden = RECORDS.length === 0;
  applyLabels();
})();`;
}

const VIEWER_STYLES = `
:root { --bg: #0b0e13; --surface: #141920; --raised: #1a212b; --field: #141920; --border: #2f3842; --control: #64748a; --text: #eff3f4; --muted: #9aa7b4; --accent: #4dd3d0; --gap-bg: #211d15; --gap-border: #8d6c36; --gap-text: #f0b44d; --gap-muted: #c4a878; --conversation: #d6a7ff; color-scheme: dark; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--text); }
@media (prefers-color-scheme: light) {
  :root { --bg: #f4f7f9; --surface: #ffffff; --raised: #eef3f6; --field: #ffffff; --border: #c3d0d8; --control: #7c8f9a; --text: #0f1419; --muted: #4b5a66; --accent: #006c72; --gap-bg: #fcf4e3; --gap-border: #9a6d1f; --gap-text: #7a4b00; --gap-muted: #5e4414; --conversation: #6a2ca0; color-scheme: light; }
}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
body { margin: 0; min-width: 320px; background: var(--bg); font-size: 1rem; line-height: 1.55; }
main { width: min(100%, 60rem); height: 100vh; height: 100dvh; min-height: 640px; margin: 0 auto; padding: 24px; display: flex; flex-direction: column; }
.hero { display: flex; gap: 16px; align-items: start; justify-content: space-between; }
h1 { margin: 0; font-size: 1.5rem; line-height: 1.25; }
.hero p { color: var(--muted); margin: 4px 0 0; max-width: 64ch; font-size: .9375rem; }
label { display: grid; gap: 6px; color: var(--muted); font-size: .875rem; }
select, input { min-height: 44px; border: 1px solid var(--control); border-radius: 8px; background: var(--field); color: var(--text); padding: 8px 10px; font-family: inherit; font-size: 1rem; transition: border-color 150ms ease; }
select:hover, input:hover { border-color: var(--accent); }
.locale { flex: none; min-width: 130px; }
.toolbar { display: grid; grid-template-columns: minmax(180px, 2fr) repeat(2, minmax(150px, 1fr)) auto; align-items: end; gap: 12px; padding: 20px 0 14px; }
/* A long option would push the box past its column and into the next one. */
.toolbar label, .toolbar select, .toolbar input { min-width: 0; }
.toolbar select, .toolbar input[type="search"] { width: 100%; }
.check { display: flex; align-items: center; gap: 8px; min-height: 44px; white-space: nowrap; cursor: pointer; color: var(--text); font-size: .9375rem; }
.check input { min-height: 20px; width: 20px; height: 20px; margin: 0; accent-color: var(--accent); cursor: pointer; }
.summary { color: var(--muted); margin: 0 0 8px; font-size: .875rem; }
.empty { margin: 0; padding: 40px 16px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); color: var(--muted); text-align: center; }
.toolbar[hidden] ~ .empty { margin-top: 20px; }
.records { flex: 0 1 auto; min-height: 0; overflow: auto; overflow-anchor: none; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); contain: content; }
.record-card { margin: 0; padding: 16px 20px; border-bottom: 1px solid var(--border); overflow-wrap: anywhere; }
.record-card:last-child { border-bottom-color: transparent; }
.record-heading { display: flex; align-items: baseline; gap: 2px 8px; flex-wrap: wrap; }
h2 { font-size: 1rem; margin: 0; }
.handle, .date, small { color: var(--muted); font-size: .875rem; }
.date { margin-inline-start: auto; }
.thread-count { color: var(--accent); font-size: .875rem; }
.thread-gap-count { color: var(--gap-text); font-size: .875rem; }
.thread-conversation { color: var(--conversation); font-size: .875rem; }
.record-heading h2, .handle { unicode-bidi: plaintext; }
.date { unicode-bidi: isolate; }
.body { white-space: pre-wrap; margin: 8px 0 0; }
.context { margin-top: 12px; padding-inline-start: 12px; border-inline-start: 3px solid var(--border); }
.context p, .context ul { margin: 4px 0 0; }
.context ul { padding-inline-start: 20px; }
.context-title { margin: 8px 0 0; color: var(--muted); font-size: .875rem; }
.different-author { border-inline-start: 2px solid var(--accent); padding-inline-start: 10px; }
.author-run { margin-top: 12px; border-block: 1px solid var(--border); padding: 8px 0; }
.author-run summary { cursor: pointer; color: var(--accent); font-size: .9375rem; }
.author-run summary:hover { text-decoration: underline; }
.thread-gap { display: grid; gap: 3px; margin: 12px 0; padding: 10px 12px; border: 1px solid var(--gap-border); border-radius: 8px; background: var(--gap-bg); color: var(--gap-text); }
.thread-gap small { color: var(--gap-muted); }
.thread-gap code { color: var(--text); font-size: .8125rem; overflow-wrap: anywhere; }
.thread-gap a { justify-self: start; font-size: .875rem; }
.media { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
.media-item { max-width: 100%; }
.media-item a { color: var(--accent); }
.media-item img { display: block; width: 200px; max-width: 100%; height: 150px; object-fit: cover; border-radius: 8px; background: var(--raised); }
.media-item video, .media-item audio { max-width: 100%; height: auto; display: block; border-radius: 8px; }
.media-item video { width: 480px; aspect-ratio: 16 / 9; background: #000000; }
.media-item audio { width: 400px; }
.media-item.note { display: flex; flex-wrap: wrap; gap: 0 8px; flex: 1 1 100%; padding: 8px 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--raised); color: var(--muted); font-size: .875rem; }
.media-item .description { flex-basis: 100%; }
.record-card > a { display: inline-block; margin-top: 12px; font-size: .875rem; }
a { color: var(--accent); text-underline-offset: 3px; }
a:hover { text-decoration-thickness: 2px; }
a:focus-visible, select:focus-visible, input:focus-visible, summary:focus-visible, video:focus-visible, audio:focus-visible, .records:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.records:focus-visible { outline-offset: -2px; }
@media (prefers-reduced-motion: reduce) {
  select, input { transition: none; }
}
@media (forced-colors: active) {
  :root { --bg: Canvas; --surface: Canvas; --raised: Canvas; --field: Field; --border: CanvasText; --control: ButtonBorder; --text: CanvasText; --muted: CanvasText; --accent: LinkText; --gap-bg: Canvas; --gap-border: CanvasText; --gap-text: CanvasText; --gap-muted: CanvasText; --conversation: CanvasText; }
  select, input { color: FieldText; }
  a:focus-visible, select:focus-visible, input:focus-visible, summary:focus-visible, video:focus-visible, audio:focus-visible, .records:focus-visible { outline: 2px solid Highlight; }
}
@media (max-width: 720px) {
  main { padding: 16px 12px; }
  .toolbar { grid-template-columns: 1fr 1fr; }
  .toolbar label:first-child { grid-column: 1 / -1; }
  .record-card { padding: 14px; }
  .date { flex-basis: 100%; margin-inline-start: 0; }
  .media-item img { width: 100%; }
  .media-item:has(img) { flex: 1 1 40%; }
}
@media (max-width: 340px) {
  .hero { display: grid; }
}
@media print {
  :root { --bg: #ffffff; --surface: #ffffff; --raised: #ffffff; --border: #cccccc; --text: #000000; --muted: #333333; --accent: #004c50; color-scheme: light; }
  main { height: auto; padding: 0; display: block; }
  .toolbar, .locale { display: none; }
  .records { overflow: visible; border: 0; contain: none; }
  .record-card { break-inside: avoid; }
  .record-card > a::after { content: " (" attr(href) ")"; }
}
`;

export const viewerLocales: readonly string[] = LOCALE_ORDER;
