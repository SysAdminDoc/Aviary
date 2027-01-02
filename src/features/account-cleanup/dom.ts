import { readInlineDisplayRaw } from "../../platform/inline-text.ts";
import { parseMetricCount, readMetricControl, type MetricReading } from "../../platform/metric-count.ts";
import {
  ACCOUNT_CLEANUP_TIMING,
  type AccountCleanupCategory,
  type AccountCleanupKeepRules,
  type AccountCleanupTextPattern,
  accountCleanupHandleFromHref,
  compileAccountCleanupTextPattern,
  sameAccountCleanupHandle
} from "./state.ts";
import {
  POST_TIME_SELECTOR,
  TIMELINE_ROW_SELECTOR,
  postOf,
  postPermalink,
  postStatusId,
  postStatusPath,
  snowflakeTime
} from "../../platform/x-dom-adapter.ts";

export interface AccountCleanupTargetMetrics {
  createdAtMs: number | null;
  /** `null` when the post shows no count, `"unreadable"` when it shows one Aviary can't read. */
  likes: MetricReading;
  reposts: MetricReading;
  pinned: boolean;
  /** The item's status id, for the keep list. */
  id?: string;
  /** The post's own text (quotes left out), or null when there's no post to read it from. */
  text?: string | null;
}

export interface AccountCleanupCapturedRecord {
  tweetId: string;
  handle: string;
  text: string;
  createdAt: string | null;
  permalink: string;
  mediaUrls: string[];
}

export type AccountCleanupTargetKind = "delete" | "undoRepost" | "unlike" | "removeBookmark";

export interface AccountCleanupTarget {
  category: AccountCleanupCategory;
  kind: AccountCleanupTargetKind;
  article: HTMLElement;
  control: HTMLButtonElement;
  author: string;
  id: string;
}

export interface AccountCleanupActionOutcome {
  status: "success" | "failed" | "skipped" | "stale";
  reason?: string;
}

interface StatusIdentity {
  author: string;
  id: string;
}

const UNDO_REPOST_CONFIRM = '[data-testid="unretweetConfirm"]';

const DELETE_WORDS = new Set([
  "delete",
  "delete post",
  "delete reply",
  "eliminar",
  "eliminar publicación",
  "supprimer",
  "supprimer le post",
  "löschen",
  "beitrag löschen",
  "elimina",
  "elimina post",
  "excluir",
  "excluir post",
  "verwijderen",
  "usuń",
  "удалить",
  "sil",
  "削除",
  "삭제",
  "删除",
  "刪除",
  "حذف",
  "מחיקה"
]);

const DANGER_RGB = [244, 33, 46] as const;

export function parseAccountCleanupStatusHref(href: string | null): StatusIdentity | null {
  if (!href) return null;
  let pathname: string;
  try {
    pathname = new URL(href, "https://x.com").pathname;
  } catch {
    return null;
  }
  const match = pathname.match(/^\/([^/]+)\/status\/(\d+)(?:\/|$)/);
  if (!match?.[1] || !match[2]) return null;
  const author = accountCleanupHandleFromHref(`/${match[1]}`);
  return author ? { author, id: match[2] } : null;
}

const QUOTED_POST = '[data-testid="quoteTweet"], div[role="link"], [data-slot="embedded-tweet-frame"]';

export function getPrimaryAccountCleanupStatus(article: Element): StatusIdentity | null {
  const own = parseAccountCleanupStatusHref(postStatusPath(article));
  if (own) return own;
  // A quoted post's links carry its id, never this post's.
  const links = Array.from(article.querySelectorAll<HTMLAnchorElement>('a[href*="/status/"]'))
    .filter((link) => {
      const quote = link.closest(QUOTED_POST);
      return !(quote && article.contains(quote));
    });
  for (const link of links) {
    if (!link.querySelector("time")) continue;
    const parsed = parseAccountCleanupStatusHref(link.getAttribute("href"));
    if (parsed) return parsed;
  }
  for (const link of links) {
    const parsed = parseAccountCleanupStatusHref(link.getAttribute("href"));
    if (parsed) return parsed;
  }
  return null;
}

/**
 * Whether the target's article still shows the post it was picked for. X reuses timeline rows, so
 * after the pacing wait the same article and button can belong to another post, and acting then
 * would delete, unlike or unbookmark that one instead. Only the post's own permalink counts: a row
 * that lost it for a moment can still hold a quote of the old post, id and author included.
 */
export function isAccountCleanupTargetCurrent(target: AccountCleanupTarget): boolean {
  const { article, control } = target;
  if (!article.isConnected || !control.isConnected || !article.contains(control)) return false;
  const status = parseAccountCleanupStatusHref(postStatusPath(article));
  return status !== null && status.id === target.id && sameAccountCleanupHandle(status.author, target.author);
}

export function findAccountCleanupTargets(
  category: AccountCleanupCategory,
  handle: string,
  documentObject: Document = document
): AccountCleanupTarget[] {
  const targets: AccountCleanupTarget[] = [];
  const seen = new Set<string>();
  const articles = Array.from(
    documentObject.querySelectorAll<HTMLElement>('article[data-testid="tweet"]')
  );
  const windowObject = documentObject.defaultView ?? window;

  const pathname = (documentObject.location?.pathname ?? "").toLocaleLowerCase();
  const onRepliesTab = /\/with_replies\/?$/.test(pathname);

  for (const [index, article] of articles.entries()) {
    if (!article.isConnected) continue;
    const status = getPrimaryAccountCleanupStatus(article);
    if (!status || seen.has(status.id)) continue;
    if (
      category === "replies" &&
      !isAccountCleanupReplyArticle(article, articles[index - 1] ?? null, handle, windowObject)
    ) {
      continue;
    }
    // If X redirected a `posts`-only pass onto `/<handle>/with_replies`, never delete replies.
    if (
      category === "posts" &&
      onRepliesTab &&
      isAccountCleanupReplyArticle(article, articles[index - 1] ?? null, handle, windowObject)
    ) {
      continue;
    }
    const target = targetForCategory(category, handle, article, status);
    if (!target) continue;
    seen.add(status.id);
    targets.push(target);
  }
  return targets;
}

export function isAccountCleanupReplyArticle(
  article: HTMLElement,
  previousArticle: HTMLElement | null,
  handle: string,
  windowObject: Window = window
): boolean {
  if (hasReplyContextLink(article)) return true;
  if (!previousArticle || !hasAccountCleanupReplyConnector(previousArticle, windowObject)) return false;

  const parentStatus = getPrimaryAccountCleanupStatus(previousArticle);
  const replyStatus = getPrimaryAccountCleanupStatus(article);
  if (!parentStatus || !replyStatus || !sameAccountCleanupHandle(replyStatus.author, handle)) return false;
  return compareDecimalIds(replyStatus.id, parentStatus.id) > 0;
}

export function hasAccountCleanupReplyConnector(
  article: HTMLElement,
  windowObject: Window = window
): boolean {
  const articleRect = article.getBoundingClientRect();
  if (articleRect.width <= 0 || articleRect.height <= 0) return false;

  return Array.from(article.querySelectorAll<HTMLElement>("div")).some((element) => {
    const rect = element.getBoundingClientRect();
    if (rect.width < 1 || rect.width > 4 || rect.height < 20) return false;
    const relativeX = rect.left - articleRect.left;
    const reachesBottom = Math.abs(articleRect.bottom - rect.bottom) <= 2;
    if (relativeX < 18 || relativeX > 58 || !reachesBottom) return false;
    const style = windowObject.getComputedStyle(element);
    return style.display === "flex" && style.flexGrow === "1" &&
      style.backgroundColor !== "rgba(0, 0, 0, 0)";
  });
}

export async function performAccountCleanupTarget(
  target: AccountCleanupTarget,
  options: {
    documentObject?: Document;
    windowObject?: Window;
    signal?: AbortSignal;
  } = {}
): Promise<AccountCleanupActionOutcome> {
  const documentObject = options.documentObject ?? document;
  const windowObject = options.windowObject ?? window;
  if (options.signal?.aborted) throw abortError();
  if (!target.control.isConnected) return { status: "stale", reason: "control_missing" };
  if (!isAccountCleanupTargetCurrent(target)) return { status: "stale", reason: "target_changed" };
  // A confirmation still open from an earlier action belongs to another post, and its button
  // would be the first one this action found.
  if (
    findAccountCleanupConfirmationButton(documentObject, windowObject) ||
    documentObject.querySelector(UNDO_REPOST_CONFIRM)
  ) {
    return { status: "failed", reason: "confirmation_open" };
  }

  if (target.kind === "delete") {
    return deleteAccountCleanupPost(target, documentObject, windowObject, options.signal);
  }
  if (target.kind === "undoRepost") {
    return clickAndConfirmAccountCleanupTarget(
      target,
      documentObject,
      options.signal,
      windowObject,
      UNDO_REPOST_CONFIRM,
      '[data-testid="unretweet"]'
    );
  }
  if (target.kind === "unlike") {
    target.control.click();
    return waitForAccountCleanupTargetChange(
      target,
      documentObject,
      options.signal,
      '[data-testid="unlike"]'
    );
  }
  target.control.click();
  return waitForAccountCleanupTargetChange(
    target,
    documentObject,
    options.signal,
    '[data-testid="removeBookmark"]'
  );
}

export function selectAccountCleanupDeleteMenuItem(
  menu: Element,
  windowObject: Window = window
): HTMLElement | null {
  const items = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]'));
  const explicit = items.find((item) => DELETE_WORDS.has(normalizeText(item.textContent)));
  if (explicit) return explicit;
  const byTestId = items.find((item) => /delete/i.test(item.getAttribute("data-testid") ?? ""));
  if (byTestId) return byTestId;
  return items.find((item) => hasAccountCleanupDangerColor(item, windowObject)) ?? null;
}

export function hasAccountCleanupDangerColor(
  element: Element,
  windowObject: Window = window
): boolean {
  const candidates = [element, ...Array.from(element.querySelectorAll("*"))].slice(0, 40);
  return candidates.some((candidate) => {
    const color = windowObject.getComputedStyle(candidate).color;
    const channels = color.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (!channels) return false;
    return DANGER_RGB.every((channel, index) => Number(channels[index + 1]) === channel);
  });
}

export function findAccountCleanupConfirmationButton(
  documentObject: Document = document,
  windowObject: Window = window
): HTMLButtonElement | null {
  const direct = documentObject.querySelector<HTMLButtonElement>(
    'button[data-testid="confirmationSheetConfirm"]'
  );
  if (visibleElement(direct, windowObject)) return direct;

  const dialog = Array.from(documentObject.querySelectorAll<HTMLElement>('[role="dialog"]'))
    .find((candidate) => visibleElement(candidate, windowObject));
  if (!dialog) return null;
  const buttons = Array.from(dialog.querySelectorAll<HTMLButtonElement>("button"));
  const explicit = buttons.find((button) => DELETE_WORDS.has(normalizeText(
    button.getAttribute("aria-label") ?? button.textContent
  )));
  return explicit ?? buttons.find((button) => hasAccountCleanupDangerColor(button, windowObject)) ?? null;
}

export function findAccountCleanupArticleByStatusId(
  statusId: string,
  documentObject: Document = document
): HTMLElement | null {
  // Match the article's own status, not any link inside it: a substring match also finds a post
  // that quotes the target, or one whose id merely starts with the same digits.
  for (const article of documentObject.querySelectorAll<HTMLElement>('article[data-testid="tweet"]')) {
    if (getPrimaryAccountCleanupStatus(article)?.id === statusId) return article;
  }
  return null;
}

export function visibleAccountCleanupStatusIds(documentObject: Document = document): Set<string> {
  const ids = new Set<string>();
  for (const article of documentObject.querySelectorAll('article[data-testid="tweet"]')) {
    const status = getPrimaryAccountCleanupStatus(article);
    if (status) ids.add(status.id);
  }
  return ids;
}

export type AccountCleanupBlockReason =
  | "challenge_detected"
  | "rate_limited"
  | "account_locked"
  | "identity_check"
  | "edge_rate_limited"
  | "connection_lost";

/** Every `/i/flow/` page is one of X's sign-in, signup or challenge flows, never a list to clean. */
const CHALLENGE_PATH_RE = /^\/i\/flow\//i;
const LOCKED_PATH_RE = /^\/account\/(?:access|suspended|locked)(?:\/|$)/i;
/** Cloudflare's error page, which X's edge serves in place of the app. Same markup in every language. */
const EDGE_ERROR_PAGE_SELECTOR = "#cf-error-details, #cf-wrapper, .cf-error-code";
/** Cloudflare's "You are being rate limited" code, for an address that sent too many requests. */
const EDGE_RATE_LIMIT_CODE_RE = /\b1015\b/;
// The wording checks below are English and run last: paths, frames and Cloudflare's code come
// first because X localizes its notices. The identity check is listed before the lock wording
// because "confirm it's you" appears in both.
const IDENTITY_CHECK_RE =
  /identity check|verify your identity|confirm your identity|only works in the X app/i;
const ACCOUNT_LOCKED_RE =
  /your account (?:is|has been) (?:locked|suspended)|account suspended|temporarily restricted|unusual (?:login )?activity|confirm (?:it's|that you are) you|authenticate your account/i;
const RATE_LIMIT_WALL_RE =
  /rate limit exceeded|too many requests|try again (?:later|in a few minutes)|something went wrong\.?\s*try reloading/i;
const CONNECTION_LOST_RE =
  /lost your connection|you(?:'|’)re offline|you are offline|no internet connection|check your (?:internet |network )?connection/i;

function classifyNoticeText(text: string): AccountCleanupBlockReason | null {
  if (IDENTITY_CHECK_RE.test(text)) return "identity_check";
  if (ACCOUNT_LOCKED_RE.test(text)) return "account_locked";
  if (CONNECTION_LOST_RE.test(text)) return "connection_lost";
  if (RATE_LIMIT_WALL_RE.test(text)) return "rate_limited";
  return null;
}

/**
 * Classifies X's login/captcha challenges, identity checks, account locks, rate-limit walls, its
 * edge's Cloudflare error page and its lost-connection notice so cleanup stops with a distinct
 * blocked reason instead of misreporting an empty timeline. Never inspects text inside tweet
 * articles so user posts cannot spoof a blocking wall.
 */
export function classifyAccountCleanupBlock(
  documentObject: Document = document,
  locationObject: Pick<Location, "pathname"> = location
): AccountCleanupBlockReason | null {
  const pathname = String(locationObject?.pathname ?? "");
  if (CHALLENGE_PATH_RE.test(pathname)) return "challenge_detected";
  if (LOCKED_PATH_RE.test(pathname)) return "account_locked";
  if (!documentObject || typeof documentObject.querySelector !== "function") return null;

  const edgePage = documentObject.querySelector(EDGE_ERROR_PAGE_SELECTOR);
  if (edgePage) {
    const code = documentObject.querySelector(".cf-error-code")?.textContent ?? edgePage.textContent ?? "";
    return EDGE_RATE_LIMIT_CODE_RE.test(code) ? "edge_rate_limited" : "rate_limited";
  }

  if (
    documentObject.querySelector('[data-testid="captcha"]') ||
    documentObject.querySelector('iframe[src*="captcha" i]') ||
    documentObject.querySelector('iframe[src*="challenge" i]') ||
    documentObject.querySelector('iframe[src*="arkose" i]') ||
    documentObject.querySelector('iframe[src*="turnstile" i]')
  ) {
    return "challenge_detected";
  }

  // A dialog can hold a post being quoted or replied to, so only the identity check, which has no
  // other way to show up, is read from one.
  for (const dialog of Array.from(documentObject.querySelectorAll?.('[role="dialog"], [aria-modal="true"]') ?? [])) {
    if (dialog.closest('article[data-testid="tweet"]')) continue;
    if (IDENTITY_CHECK_RE.test(textOutsidePosts(dialog))) return "identity_check";
  }

  // Explicit error/toast surfaces outside any post article can report rate limits or locks even
  // while previously rendered tweets remain in the DOM.
  for (const selector of ['[data-testid="error-detail"]', '[data-testid="toast"]']) {
    const surface = documentObject.querySelector(selector);
    if (!surface || surface.closest('article[data-testid="tweet"]')) continue;
    const reason = classifyNoticeText(surface.textContent ?? "");
    if (reason) return reason;
  }

  const primary = documentObject.querySelector('[data-testid="primaryColumn"]');
  if (primary && !primary.querySelector('article[data-testid="tweet"]')) {
    const reason = classifyNoticeText(primaryTextExcludingProfileIdentity(primary));
    if (reason) return reason;
  }

  return null;
}

function textOutsidePosts(element: Element): string {
  if (!element.querySelector?.('article[data-testid="tweet"]')) return element.textContent ?? "";
  const copy = element.cloneNode(true) as Element;
  for (const post of Array.from(copy.querySelectorAll('article[data-testid="tweet"]'))) post.remove();
  return copy.textContent ?? "";
}

/**
 * The browser's own word that the device has no network. It stays true behind a router that has
 * lost its uplink, which is why X's notice is read by the classifier as well.
 */
export function isAccountCleanupOffline(windowObject: Pick<Window, "navigator"> | null | undefined = globalThis.window): boolean {
  return windowObject?.navigator?.onLine === false;
}

/**
 * Resolves on the window's `online` event or after `timeoutMs`, whichever comes first, so a
 * caller can recheck the connection without missing an event that fired between checks.
 */
export function waitForAccountCleanupOnline(
  windowObject: Pick<Window, "addEventListener" | "removeEventListener"> | null | undefined,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const finish = (error?: DOMException): void => {
      globalThis.clearTimeout(timer);
      windowObject?.removeEventListener?.("online", onOnline);
      signal?.removeEventListener("abort", onAbort);
      if (error) reject(error);
      else resolve();
    };
    const onOnline = (): void => finish();
    const onAbort = (): void => finish(abortError());
    const timer = globalThis.setTimeout(onOnline, timeoutMs);
    windowObject?.addEventListener?.("online", onOnline);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function isAccountCleanupChallengePresent(
  documentObject: Document = document,
  locationObject: Pick<Location, "pathname"> = location
): boolean {
  return classifyAccountCleanupBlock(documentObject, locationObject) === "challenge_detected";
}

export async function scrollAccountCleanupForMore(options: {
  documentObject?: Document;
  windowObject?: Window;
  signal?: AbortSignal;
} = {}): Promise<{ changed: boolean; visible: number }> {
  const documentObject = options.documentObject ?? document;
  const windowObject = options.windowObject ?? window;
  const scroller = documentObject.scrollingElement ?? documentObject.documentElement;
  const beforeTop = scroller.scrollTop || windowObject.scrollY || 0;
  const beforeHeight = scroller.scrollHeight || documentObject.body?.scrollHeight || 0;
  const beforeIds = visibleAccountCleanupStatusIds(documentObject);
  windowObject.scrollTo({ top: beforeHeight, left: 0, behavior: "auto" });
  await accountCleanupSleep(ACCOUNT_CLEANUP_TIMING.scrollPauseMs, options.signal);

  const afterTop = scroller.scrollTop || windowObject.scrollY || 0;
  const afterHeight = scroller.scrollHeight || documentObject.body?.scrollHeight || 0;
  const afterIds = visibleAccountCleanupStatusIds(documentObject);
  const hasNewId = [...afterIds].some((id) => !beforeIds.has(id));
  return {
    changed: hasNewId || afterTop !== beforeTop || afterHeight !== beforeHeight,
    visible: afterIds.size
  };
}

export function accountCleanupSleep(milliseconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    let timer: ReturnType<typeof globalThis.setTimeout> | undefined;
    const onAbort = (): void => {
      if (timer !== undefined) {
        globalThis.clearTimeout(timer);
        timer = undefined;
      }
      reject(abortError());
    };
    timer = globalThis.setTimeout(() => {
      timer = undefined;
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, milliseconds);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function waitForAccountCleanupValue<T>(
  read: () => T | null | undefined | false,
  options: { timeoutMs: number; intervalMs?: number; signal?: AbortSignal | undefined }
): Promise<T | null> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < options.timeoutMs) {
    if (options.signal?.aborted) throw abortError();
    const value = read();
    if (value) return value;
    await accountCleanupSleep(options.intervalMs ?? 100, options.signal);
  }
  return null;
}

function targetForCategory(
  category: AccountCleanupCategory,
  handle: string,
  article: HTMLElement,
  status: StatusIdentity
): AccountCleanupTarget | null {
  if (category === "posts" || category === "replies") {
    if (!sameAccountCleanupHandle(status.author, handle)) return null;
    const control = findMoreButton(article);
    return control ? { category, kind: "delete", article, control, ...status } : null;
  }
  if (category === "reposts") {
    const control = findButton(article, '[data-testid="unretweet"]');
    return control ? { category, kind: "undoRepost", article, control, ...status } : null;
  }
  if (category === "likes") {
    const control = findButton(article, '[data-testid="unlike"]') ??
      findButton(article, '[aria-label="Liked"]');
    return control ? { category, kind: "unlike", article, control, ...status } : null;
  }
  const control = findButton(article, '[data-testid="removeBookmark"]');
  return control ? { category, kind: "removeBookmark", article, control, ...status } : null;
}

function hasReplyContextLink(article: Element): boolean {
  const tweetText = article.querySelector('[data-testid="tweetText"]');
  if (!tweetText) return false;
  const excludedSelector =
    '[data-testid="User-Name"], [data-testid="Tweet-User-Avatar"], [data-testid="socialContext"], [data-testid^="UserAvatar"]';
  return Array.from(article.querySelectorAll<HTMLAnchorElement>('a[href^="/"]')).some((link) => {
    if (link.closest(excludedSelector) || link.querySelector(excludedSelector)) {
      return false;
    }
    const href = link.getAttribute("href") ?? "";
    if (!/^\/[A-Za-z0-9_]{1,30}\/?$/.test(href)) return false;
    if (!(link.compareDocumentPosition(tweetText) & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
    return (link.textContent ?? "").trim().length > 0;
  });
}

function findMoreButton(article: Element): HTMLButtonElement | null {
  return findButton(article, '[data-testid="caret"]') ??
    findButton(article, '[data-testid="more"]') ??
    findButton(article, '[aria-label="More"]');
}

function findButton(root: Element, selector: string): HTMLButtonElement | null {
  const match = root.querySelector<HTMLElement>(selector);
  return match instanceof HTMLButtonElement ? match : match?.closest("button") ?? null;
}

async function deleteAccountCleanupPost(
  target: AccountCleanupTarget,
  documentObject: Document,
  windowObject: Window,
  signal?: AbortSignal
): Promise<AccountCleanupActionOutcome> {
  target.control.click();
  const menu = await waitForAccountCleanupValue(
    () => visibleElement(documentObject.querySelector<HTMLElement>('[role="menu"]'), windowObject),
    { timeoutMs: ACCOUNT_CLEANUP_TIMING.menuTimeoutMs, signal }
  );
  if (!menu) return { status: "failed", reason: "menu_missing" };

  const deleteItem = selectAccountCleanupDeleteMenuItem(menu, windowObject);
  if (!deleteItem) {
    toggleMenuClosed(target.control, documentObject);
    return { status: "skipped", reason: "delete_item_missing" };
  }
  if (signal?.aborted) {
    toggleMenuClosed(target.control, documentObject);
    throw abortError();
  }
  if (!isAccountCleanupTargetCurrent(target)) {
    toggleMenuClosed(target.control, documentObject);
    return { status: "stale", reason: "target_changed" };
  }
  deleteItem.click();
  const confirmButton = await waitForAccountCleanupValue(
    () => findAccountCleanupConfirmationButton(documentObject, windowObject),
    { timeoutMs: ACCOUNT_CLEANUP_TIMING.actionTimeoutMs, signal }
  );
  if (!confirmButton) {
    toggleMenuClosed(target.control, documentObject);
    return { status: "failed", reason: "confirmation_missing" };
  }
  if (signal?.aborted) {
    toggleMenuClosed(target.control, documentObject);
    throw abortError();
  }
  // The last look before a delete that can't be undone.
  if (!isAccountCleanupTargetCurrent(target)) {
    await cancelConfirmation(confirmButton, target, documentObject, windowObject);
    return { status: "stale", reason: "target_changed" };
  }
  confirmButton.click();
  return waitForAccountCleanupTargetChange(
    target,
    documentObject,
    signal,
    '[data-testid="caret"]',
    true
  );
}

async function clickAndConfirmAccountCleanupTarget(
  target: AccountCleanupTarget,
  documentObject: Document,
  signal: AbortSignal | undefined,
  windowObject: Window,
  confirmSelector: string,
  activeSelector: string
): Promise<AccountCleanupActionOutcome> {
  target.control.click();
  const confirmButton = await waitForAccountCleanupValue(
    () => documentObject.querySelector<HTMLButtonElement>(confirmSelector),
    { timeoutMs: ACCOUNT_CLEANUP_TIMING.menuTimeoutMs, signal }
  );
  if (!confirmButton) return { status: "failed", reason: "confirmation_missing" };
  if (signal?.aborted) throw abortError();
  if (!isAccountCleanupTargetCurrent(target)) {
    await cancelConfirmation(confirmButton, target, documentObject, windowObject);
    return { status: "stale", reason: "target_changed" };
  }
  confirmButton.click();
  return waitForAccountCleanupTargetChange(target, documentObject, signal, activeSelector);
}

async function waitForAccountCleanupTargetChange(
  target: AccountCleanupTarget,
  documentObject: Document,
  signal: AbortSignal | undefined,
  activeSelector: string,
  requireGone = false
): Promise<AccountCleanupActionOutcome> {
  const changed = await waitForAccountCleanupValue(() => {
    const fresh = findAccountCleanupArticleByStatusId(target.id, documentObject);
    if (!fresh) return true;
    return requireGone ? false : !fresh.querySelector(activeSelector);
  }, {
    timeoutMs: ACCOUNT_CLEANUP_TIMING.actionTimeoutMs,
    intervalMs: 120,
    signal
  });
  return changed ? { status: "success" } : { status: "failed", reason: "action_not_applied" };
}

function visibleElement<T extends Element>(element: T | null, windowObject: Window): T | null {
  if (!element) return null;
  const style = windowObject.getComputedStyle(element);
  return style.display === "none" || style.visibility === "hidden" ? null : element;
}

/**
 * Backs out of a confirmation without confirming it, then waits for it to close. X's sheet has a
 * Cancel test id, a plain dialog only its other button, and the repost confirmation is a menu the
 * repost button closes again. One still open is caught before the next action.
 */
async function cancelConfirmation(
  confirmButton: HTMLElement,
  target: AccountCleanupTarget,
  documentObject: Document,
  windowObject: Window
): Promise<void> {
  const sheet = confirmButton.closest<HTMLElement>('[role="dialog"], [role="alertdialog"]');
  const cancel =
    (sheet ?? documentObject).querySelector<HTMLElement>('[data-testid="confirmationSheetCancel"]') ??
    (sheet
      ? Array.from(sheet.querySelectorAll<HTMLButtonElement>("button")).find((button) =>
        !button.contains(confirmButton) &&
        !DELETE_WORDS.has(normalizeText(button.getAttribute("aria-label") ?? button.textContent)) &&
        !hasAccountCleanupDangerColor(button, windowObject)
      ) ?? null
      : null);
  if (cancel) cancel.click();
  else toggleMenuClosed(target.control, documentObject);
  await waitForAccountCleanupValue(
    () => !confirmButton.isConnected || visibleElement(confirmButton, windowObject) === null,
    { timeoutMs: ACCOUNT_CLEANUP_TIMING.menuTimeoutMs, intervalMs: 50 }
  );
}

function toggleMenuClosed(control: HTMLButtonElement, documentObject: Document): void {
  const menu = documentObject.querySelector<HTMLElement>('[role="menu"]');
  if (!menu) return;
  if (control.isConnected) {
    control.click();
    return;
  }
  // X reused the row, so the button that opened the menu is gone. X's menus also close on Escape.
  const KeyboardEventType = documentObject.defaultView?.KeyboardEvent ?? KeyboardEvent;
  menu.dispatchEvent(new KeyboardEventType("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
}

function normalizeText(value: string | null): string {
  return String(value ?? "").replace(/\s+/g, " ").trim().toLocaleLowerCase();
}

function compareDecimalIds(left: string, right: string): number {
  const normalizedLeft = left.replace(/^0+/, "") || "0";
  const normalizedRight = right.replace(/^0+/, "") || "0";
  if (!/^\d+$/.test(normalizedLeft) || !/^\d+$/.test(normalizedRight)) return 0;
  if (normalizedLeft.length !== normalizedRight.length) {
    return normalizedLeft.length > normalizedRight.length ? 1 : -1;
  }
  if (normalizedLeft === normalizedRight) return 0;
  return normalizedLeft > normalizedRight ? 1 : -1;
}

const PINNED_PATTERN =
  /(?<!\p{L})(?:pinned|fijad[oa]|fixad[oa]|[ée]pingl[ée]e?|angeheftet)(?!\p{L})|固定|고정|مثبت|נעוץ/iu;

export function readAccountCleanupTargetMetrics(
  target: Pick<AccountCleanupTarget, "article" | "id">
): AccountCleanupTargetMetrics {
  const article = target.article;
  const hasDom = Boolean(article && typeof article.querySelector === "function");
  const createdAtMs = hasDom
    ? readTargetCreatedAtMs(article, target.id)
    : parseSnowflakeMs(target.id);
  if (!hasDom) {
    return { createdAtMs, likes: null, reposts: null, pinned: false, id: target.id, text: null };
  }
  const likes = readMetricCount(article, '[data-testid="like"], [data-testid="unlike"]');
  const reposts = readMetricCount(article, '[data-testid="retweet"], [data-testid="unretweet"]');
  const socialContext = queryOwnCleanupElement(article, '[data-testid="socialContext"]')?.textContent ?? "";
  const words = queryOwnCleanupElement(article, '[data-testid="tweetText"]');
  return {
    createdAtMs,
    likes,
    reposts,
    pinned: PINNED_PATTERN.test(socialContext.normalize("NFC")),
    id: target.id,
    // A photo-only post has no text element, and its text really is empty.
    text: words ? readInlineDisplayRaw(words).trim() : ""
  };
}

/**
 * The account's pinned posts as its profile shows them, or null until the profile has drawn a
 * post. A post's own page carries no "Pinned" label, so an archive pass reads this first.
 */
export function readProfilePinnedPostIds(handle: string, documentObject: Document = document): string[] | null {
  if (!documentObject || typeof documentObject.querySelectorAll !== "function") return null;
  const articles = Array.from(documentObject.querySelectorAll<HTMLElement>('article[data-testid="tweet"]'));
  if (articles.length === 0) return null;
  const ids: string[] = [];
  for (const article of articles) {
    const status = getPrimaryAccountCleanupStatus(article);
    if (!status || !sameAccountCleanupHandle(status.author, handle)) continue;
    if (readAccountCleanupTargetMetrics({ article, id: status.id }).pinned) ids.push(status.id);
  }
  return ids;
}

export function shouldKeepAccountCleanupTarget(
  category: AccountCleanupCategory,
  metrics: AccountCleanupTargetMetrics,
  rules: AccountCleanupKeepRules,
  nowMs: number
): "keep_list" | "pinned" | "age" | "likes" | "reposts" | "text" | null {
  const authoredOrRepost = category === "posts" || category === "replies" || category === "reposts";
  if (metrics.id && rules.keepIds?.includes(metrics.id)) {
    return "keep_list";
  }
  if (authoredOrRepost && rules.keepPinned && metrics.pinned) {
    return "pinned";
  }
  if (rules.minAgeDays > 0 && metrics.createdAtMs !== null) {
    const cutoffMs = nowMs - rules.minAgeDays * 86_400_000;
    if (metrics.createdAtMs > cutoffMs) {
      return "age";
    }
  }
  if (authoredOrRepost && protectsByCount(metrics.likes, rules.minLikes)) {
    return "likes";
  }
  if (authoredOrRepost && protectsByCount(metrics.reposts, rules.minReposts)) {
    return "reposts";
  }
  if (keepsByText(metrics.text, rules)) {
    return "text";
  }
  return null;
}

let compiledPattern: { source: string; compiled: AccountCleanupTextPattern | null } | null = null;

/**
 * The text rule keeps an item that matches in "keep" mode, or one that doesn't in "only" mode.
 * Text it can't read, and a pattern that doesn't compile, keep the item: a wrong guess here is a
 * delete that can't be undone.
 */
function keepsByText(text: string | null | undefined, rules: AccountCleanupKeepRules): boolean {
  const source = rules.textPattern ?? "";
  if (compiledPattern?.source !== source) {
    compiledPattern = { source, compiled: compileAccountCleanupTextPattern(source) };
  }
  const pattern = compiledPattern.compiled;
  if (!pattern) return false;
  if (!pattern.ok || typeof text !== "string") return true;
  const matches = pattern.test(text);
  return rules.textMatch === "keep" ? matches : !matches;
}

/** A count nobody can read keeps the post: the delete it would otherwise allow can't be undone. */
function protectsByCount(reading: MetricReading, minimum: number): boolean {
  if (minimum <= 0 || reading === null) return false;
  return reading === "unreadable" || reading >= minimum;
}

function queryOwnCleanupElement<T extends Element>(article: Element, selector: string): T | null {
  for (const candidate of Array.from(article.querySelectorAll<T>(selector))) {
    const quote = candidate.closest(
      '[data-testid="quoteTweet"], [data-slot="embedded-tweet-frame"], div[role="link"][tabindex="0"]'
    );
    if (quote && quote !== article && article.contains(quote)) continue;
    return candidate;
  }
  return null;
}

export function extractAccountCleanupRecord(
  target: Pick<AccountCleanupTarget, "article" | "author" | "id">
): AccountCleanupCapturedRecord {
  const article = target.article;
  const hasDom = Boolean(article && typeof article.querySelector === "function");
  const words = hasDom ? queryOwnCleanupElement(article, '[data-testid="tweetText"]') : null;
  const text = words ? readInlineDisplayRaw(words).trim() : "";
  const createdAtMs = hasDom
    ? readTargetCreatedAtMs(article, target.id)
    : parseSnowflakeMs(target.id);
  const link = hasDom
    ? (postPermalink(article) ?? article.querySelector<HTMLAnchorElement>(`a[href*="/status/${target.id}"]`))
    : null;
  const rawHref = link?.getAttribute("href") ?? "";
  const permalink = /^https?:/i.test(rawHref)
    ? rawHref
    : rawHref.startsWith("/")
      ? `https://x.com${rawHref}`
      : `https://x.com/${target.author}/status/${target.id}`;
  const mediaUrls = new Set<string>();
  if (hasDom && typeof article.querySelectorAll === "function") {
    for (const img of Array.from(article.querySelectorAll<HTMLImageElement>('[data-testid="tweetPhoto"] img'))) {
      const quote = img.closest('[data-testid="quoteTweet"], [data-slot="embedded-tweet-frame"]');
      if (quote && article.contains(quote)) continue;
      const src = img.src || img.getAttribute("src") || "";
      if (/^https?:\/\//i.test(src)) mediaUrls.add(src);
    }
    for (const video of Array.from(article.querySelectorAll<HTMLVideoElement>("video"))) {
      const quote = video.closest('[data-testid="quoteTweet"], [data-slot="embedded-tweet-frame"]');
      if (quote && article.contains(quote)) continue;
      // X plays video from a blob: URL that dies with the tab, so the poster is often the only
      // address worth keeping.
      const src = [video.currentSrc, video.src, video.poster]
        .find((candidate) => /^https?:\/\//i.test(candidate ?? ""));
      if (src) mediaUrls.add(src);
    }
  }
  return {
    tweetId: target.id,
    handle: target.author,
    text,
    createdAt: createdAtMs !== null ? new Date(createdAtMs).toISOString() : null,
    permalink,
    mediaUrls: [...mediaUrls]
  };
}

function parseSnowflakeMs(tweetId: string): number | null {
  const iso = snowflakeTime(tweetId);
  if (!iso) return null;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : null;
}

function readTargetCreatedAtMs(article: Element, tweetId: string): number | null {
  const timeEl = queryOwnCleanupElement(article, POST_TIME_SELECTOR)
    ?? queryOwnCleanupElement(article, "time[datetime]");
  const dt = timeEl?.getAttribute("datetime")?.trim();
  if (dt) {
    const parsed = Date.parse(dt);
    if (Number.isFinite(parsed)) return parsed;
  }
  return parseSnowflakeMs(tweetId);
}

function readMetricCount(article: Element, selector: string): MetricReading {
  const control = queryOwnCleanupElement(article, selector);
  // Every post carries both controls, so a missing one means X moved it, not that the count is 0.
  return control ? readMetricControl(control) : "unreadable";
}

const PROFILE_POST_COUNT_RE =
  /^\s*(?:([\d.,\s\u00A0]+(?:\s*(?:[KMBkmb万萬千]|mil|Tsd\.?|Mio\.?))?)\s*(?:posts?|tweets?|publicaciones?|publicações?|publications?|beitr(?:ag|äge)|件のポスト|件のツイート|条?帖子|則?貼文|게시물|منشورات?|منشور|פוסטים?)|(?:게시물)\s*([\d.,\s\u00A0]+(?:\s*[만천KMBkmb])?)\s*개?)\s*$/i;

const STATUS_MISSING_RE =
  /this (?:post|page) (?:doesn['’]t|does not) exist|this post was deleted|post is unavailable/i;

/** X's rebuilt client marks its "this page doesn't exist" state, in every language. */
const NOT_FOUND_STATE = "[data-not-found]";

/**
 * Reads the profile header's declared post count (e.g. "3,412 posts" or "4.2K posts") from the
 * primary column header outside any tweet article or profile bio so timeline/bio copy can never
 * spoof the count, checking leaf nodes so numeric display names never concatenate with the count.
 */
export function readProfilePostCount(documentObject: Document = document): number | null {
  if (!documentObject || typeof documentObject.querySelector !== "function") return null;
  const column = documentObject.querySelector('[data-testid="primaryColumn"]') ?? documentObject.body;
  if (!column) return null;
  const headerRoots: Element[] = [];
  for (const heading of Array.from(column.querySelectorAll("h1, h2"))) {
    if (heading.closest('article[data-testid="tweet"]')) continue;
    const parent = heading.parentElement;
    if (parent) {
      headerRoots.push(parent);
      if (parent.parentElement && parent.parentElement !== column) {
        headerRoots.push(parent.parentElement);
      }
    }
  }
  // X's rebuilt client prints the count in the page's top bar beside the Back button, with no
  // heading near it. The display name shares that bar, and X renders typed names `dir="auto"`.
  const barRoots = new Set<Element>();
  for (const button of Array.from(column.querySelectorAll('button[data-slot="xds-button"]'))) {
    const bar = button.parentElement;
    if (!bar || bar === column || bar.closest(`article, [role="article"], ${TIMELINE_ROW_SELECTOR}`)) continue;
    barRoots.add(bar);
    headerRoots.push(bar);
  }
  const visited = new Set<Element>();
  for (const root of headerRoots) {
    if (!root || visited.has(root) || root.closest('article[data-testid="tweet"]')) continue;
    visited.add(root);
    const candidates = Array.from(root.querySelectorAll<HTMLElement>("div, span, p"));
    for (const node of candidates) {
      if (node.closest('article[data-testid="tweet"]') || node.closest('[data-testid="UserDescription"]')) continue;
      if (barRoots.has(root) && node.closest('[dir="auto"]')) continue;
      if (node.children.length > 0) continue;
      const text = node.textContent?.trim() ?? "";
      if (!text || text.length > 48) continue;
      const match = PROFILE_POST_COUNT_RE.exec(text);
      const token = match?.[1] ?? match?.[2];
      if (!token) continue;
      const parsed = parseProfileCountToken(token);
      if (parsed !== null) return parsed;
    }
  }
  return null;
}

function parseProfileCountToken(raw: string): number | null {
  const reading = parseMetricCount(raw);
  return typeof reading === "number" ? reading : null;
}

/**
 * Finds the exact authored post on `/<handle>/status/<statusId>` and reuses the same fail-closed
 * delete target wiring as timeline cleanup.
 */
export function findStatusPageDeleteTarget(
  statusId: string,
  handle: string,
  documentObject: Document = document
): AccountCleanupTarget | null {
  if (!documentObject || typeof documentObject.querySelectorAll !== "function") return null;
  const articles = Array.from(
    documentObject.querySelectorAll<HTMLElement>('article[data-testid="tweet"]')
  );
  for (const article of articles) {
    if (!article.isConnected) continue;
    const status = getPrimaryAccountCleanupStatus(article);
    if (!status || status.id !== statusId) continue;
    if (!sameAccountCleanupHandle(status.author, handle)) continue;
    const target = targetForCategory("posts", handle, article, status);
    if (target) return target;
  }
  return null;
}

function primaryTextExcludingProfileIdentity(primary: Element): string {
  if (typeof primary.cloneNode !== "function") {
    return primary.textContent ?? "";
  }
  const clone = primary.cloneNode(true) as Element;
  if (typeof clone.querySelectorAll === "function") {
    for (const excluded of Array.from(
      clone.querySelectorAll('[data-testid="UserDescription"], [data-testid="UserName"], [data-testid="UserProfileHeader_Items"]')
    )) {
      excluded.remove();
    }
  }
  return clone.textContent ?? "";
}

/** Detects X's "post deleted / doesn't exist" placeholder on a status page (never transient 429 errors). */
export function isStatusPageMissing(documentObject: Document = document, statusId?: string): boolean {
  if (!documentObject || typeof documentObject.querySelector !== "function") return false;
  const errorDetail = documentObject.querySelector('[data-testid="error-detail"]');
  if (errorDetail) {
    return STATUS_MISSING_RE.test(errorDetail.textContent ?? "");
  }
  const primary = documentObject.querySelector('[data-testid="primaryColumn"]');
  if (!primary) return false;
  const articles = Array.from(primary.querySelectorAll('article[data-testid="tweet"]'));
  if (articles.length === 0) {
    return Boolean(primary.querySelector(NOT_FOUND_STATE))
      || STATUS_MISSING_RE.test(primaryTextExcludingProfileIdentity(primary));
  }
  if (!statusId) {
    return false;
  }
  const hasFocalArticle = articles.some((article) => {
    if (postStatusId(article) === statusId) return true;
    for (const anchor of Array.from(article.querySelectorAll('a[href*="/status/"]'))) {
      if (postOf(anchor) !== article) continue;
      const quote = anchor.closest('div[role="link"][tabindex="0"], [data-testid="quoteTweet"], [data-slot="embedded-tweet-frame"]');
      if (quote && quote !== article && article.contains(quote)) continue;
      const href = anchor.getAttribute("href") ?? "";
      const match = /\/status\/(\d+)(?:[/?#]|$)/.exec(href);
      if (match?.[1] === statusId) return true;
    }
    return false;
  });
  if (hasFocalArticle) {
    return false;
  }
  const notFound = primary.querySelector(NOT_FOUND_STATE);
  if (notFound && !notFound.closest('article[data-testid="tweet"]')) return true;
  // In a conversation thread where a parent or reply tweet is still live, the focal deleted post
  // renders as a non-article tombstone inside primaryColumn (e.g. emptyState or tombstone cell).
  const emptyState = primary.querySelector('[data-testid="emptyState"]');
  if (emptyState && !emptyState.closest('article[data-testid="tweet"]')) {
    return STATUS_MISSING_RE.test(emptyState.textContent ?? "");
  }
  const cells = Array.from(primary.querySelectorAll('[data-testid="cellInnerDiv"]'));
  for (const cell of cells) {
    if (cell.querySelector('article[data-testid="tweet"]')) continue;
    if (STATUS_MISSING_RE.test(cell.textContent ?? "")) return true;
  }
  return false;
}

function abortError(): DOMException {
  return new DOMException("Account cleanup was interrupted", "AbortError");
}
