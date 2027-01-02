import type { FeatureContext, FeatureModule } from "../registry.ts";
import { openStore } from "../../platform/storage.ts";
import { errorDetails } from "../../platform/errors.ts";
import { ft } from "../core/feature-i18n.ts";
import { removeFeatureToast, showFeatureToast } from "../core/feature-toast.ts";
import {
  addPostControl,
  POST_CONTROL_CLASS,
  POST_CONTROL_ORDER,
  releasePostControlStyle,
  removePostControl,
  usePostControlStyle
} from "../core/post-control.ts";
import {
  buildBookmarkExportArtifacts,
  buildBookmarkManagerArtifacts,
  BOOKMARKS_LIMIT,
  BookmarkStore,
  type BookmarkInput,
  type BookmarkRecord,
  type CapturedBookmarkInput,
  type TrimmedBookmarks,
  type XBookmarkFolder
} from "./bookmarks.ts";
import { extractTweet } from "../media/extract.ts";
import { collectArticles } from "../../platform/article-dom.ts";
import { isPostShortened } from "../../platform/post-expansion.ts";
import { postActionBar, postPermalink } from "../../platform/x-dom-adapter.ts";
import { subscribeVanishedPostUpdates } from "./vanished-post-feature.ts";

const FEATURE_ID = "library.bookmarks";
const BUTTON_ATTR = "data-av-local-bookmark";
const ARTICLE_ATTR = "data-av-local-bookmark-processed";

let store: BookmarkStore | undefined;
let unsubscribeVanished: (() => void) | undefined;

export const bookmarksFeature: FeatureModule = {
  id: FEATURE_ID,
  title: "Local bookmarks",
  category: "core",

  async init(ctx) {
    const opened = new BookmarkStore(ctx.storage);
    store = opened;
    await openStore(() => opened.load(), (message, detail) => ctx.diagnostics.warn(message, detail));
    unsubscribeVanished?.();
    unsubscribeVanished = subscribeVanishedPostUpdates((tweetId, observedAt) => {
      store?.syncUnavailable(tweetId, observedAt);
    });
    usePostControlStyle(FEATURE_ID);
    scan(ctx, document);
    ctx.diagnostics.info("Local bookmarks initialized", { count: store.size() });
  },

  apply(ctx, root, addedNodes) {
    usePostControlStyle(FEATURE_ID);
    if (!addedNodes || addedNodes.length === 0) {
      scan(ctx, root);
      return;
    }
    // X opens a long post by swapping its text in place, so the post around a new node counts too.
    const articles = new Set<Element>();
    for (const node of addedNodes) {
      for (const article of collectArticles(node, { includeClosest: true })) articles.add(article);
    }
    for (const article of articles) reconcileArticle(ctx, article);
  },

  destroy(ctx) {
    removeFeatureToast(FEATURE_ID);
    releasePostControlStyle(FEATURE_ID);
    for (const article of Array.from(document.querySelectorAll(`[${ARTICLE_ATTR}]`))) {
      article.removeAttribute(ARTICLE_ATTR);
    }
    for (const button of Array.from(document.querySelectorAll(`[${BUTTON_ATTR}]`))) {
      removePostControl(button);
    }
    unsubscribeVanished?.();
    unsubscribeVanished = undefined;
    store = undefined;
    ctx.diagnostics.info("Local bookmarks destroyed");
  },

  getStatus() {
    if (!store) {
      return { ok: true, message: "Bookmarks idle" };
    }
    const due = store.dueReminders().length;
    return {
      ok: true,
      message: `${store.size()} local bookmark${store.size() === 1 ? "" : "s"}${due > 0 ? ` · ${due} due` : ""}`
    };
  }
};

export function getBookmarkStore(): BookmarkStore | undefined {
  return store;
}

export function getBookmarks(): BookmarkRecord[] {
  return store?.list() ?? [];
}

export function searchBookmarks(query: string): BookmarkRecord[] {
  const needle = query.trim().toLocaleLowerCase();
  return getBookmarks()
    .filter((entry) => {
      if (!needle) return true;
      return [
        entry.tweetId,
        entry.handle,
        entry.text,
        entry.url,
        entry.folder,
        entry.notes,
        ...entry.tags
      ]
        .filter(Boolean)
        .some((value) => value!.toLocaleLowerCase().includes(needle));
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function bookmarkStatus(): {
  total: number;
  due: number;
  tags: string[];
  folders: string[];
  mirrored: number;
  limit: number;
  trimmed: TrimmedBookmarks | null;
} {
  const entries = store?.list() ?? [];
  return {
    total: entries.length,
    due: store?.dueReminders().length ?? 0,
    tags: store?.tags() ?? [],
    folders: store?.folders() ?? [],
    mirrored: entries.filter((entry) => entry.source === "captured").length,
    limit: store?.limit() ?? BOOKMARKS_LIMIT,
    trimmed: store?.trimmed() ?? null
  };
}

export async function mirrorBookmarks(inputs: readonly CapturedBookmarkInput[]): Promise<number> {
  return (await store?.mirror(inputs)) ?? 0;
}

/** Keeps the names in an X account's bookmark folder list. Returns how many saved posts it named. */
export async function nameBookmarkFolders(account: string, folders: readonly XBookmarkFolder[]): Promise<number> {
  return (await store?.nameXFolders(account, folders)) ?? 0;
}

/** Finishes saves that hold only a post's opening. Returns how many were completed. */
export async function completeBookmarks(
  posts: ReadonlyArray<{ tweetId: string | null; text: string }>
): Promise<number> {
  return (await store?.completeText(posts)) ?? 0;
}

export function exportBookmarkArtifacts(): ReturnType<typeof buildBookmarkExportArtifacts> {
  return buildBookmarkExportArtifacts(getBookmarks());
}

export function exportBookmarkManagerArtifacts(): ReturnType<typeof buildBookmarkManagerArtifacts> {
  return buildBookmarkManagerArtifacts(getBookmarks());
}

export async function updateBookmark(id: string, input: BookmarkInput): Promise<BookmarkRecord | null> {
  return (await store?.update(id, input)) ?? null;
}

export async function removeBookmark(id: string): Promise<boolean> {
  const existing = store?.get(id);
  if (!existing || !store) {
    return false;
  }
  await store.remove(id);
  return true;
}

export async function removeBookmarks(ids: readonly string[]): Promise<number> {
  if (!store) return 0;
  return store.removeMany(ids);
}

export async function clearBookmarks(): Promise<void> {
  await store?.clear();
}

function scan(ctx: FeatureContext, root: ParentNode | Element): void {
  if (!store) {
    return;
  }
  for (const article of collectArticles(root)) {
    reconcileArticle(ctx, article);
  }
}

function reconcileArticle(ctx: FeatureContext, article: Element): void {
  if (!store) return;
  const tweet = extractTweet(article);
  const buttons = Array.from(article.querySelectorAll<HTMLButtonElement>(`[${BUTTON_ATTR}]`));
  const existing = buttons[0];
  for (const duplicate of buttons.slice(1)) {
    removePostControl(duplicate);
  }

  if (!tweet.tweetId) {
    if (existing) removePostControl(existing);
    article.removeAttribute(ARTICLE_ATTR);
    return;
  }

  const anchor = findActionAnchor(article);
  if (!anchor) {
    if (existing) removePostControl(existing);
    article.removeAttribute(ARTICLE_ATTR);
    return;
  }

  const saved = store.findByTweetId(tweet.tweetId);
  const button = existing ?? buildButton(ctx, article);
  if (!existing) {
    addPostControl(anchor, button, POST_CONTROL_ORDER.save);
  }
  updateButton(button, Boolean(saved), ctx);
  article.setAttribute(ARTICLE_ATTR, "1");
  if (saved?.shortened && !isPostShortened(article)) {
    completeBookmarks([{ tweetId: tweet.tweetId, text: tweet.text }])
      .catch((error: unknown) => ctx.diagnostics.warn("A saved post's full text couldn't be stored", errorDetails(error)));
  }
}

function findActionAnchor(article: Element): Element | null {
  return (
    article.querySelector('[role="group"][aria-label="Post actions"]') ??
    article.querySelector('[role="group"][aria-label*="Post actions" i]') ??
    postActionBar(article) ??
    article.querySelector('[role="group"]:not([data-press-control])')
  );
}

function buildButton(ctx: FeatureContext, article: Element): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `av-bookmark-button ${POST_CONTROL_CLASS}`;
  button.setAttribute(BUTTON_ATTR, "1");
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    void toggleBookmark(ctx, article, button);
  });
  return button;
}

async function toggleBookmark(
  ctx: FeatureContext,
  article: Element,
  button: HTMLButtonElement
): Promise<void> {
  if (!store) return;
  const tweet = extractTweet(article);
  if (!tweet.tweetId) return;
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  try {
    const existing = store.findByTweetId(tweet.tweetId);
    if (existing) {
      await store.remove(existing.id);
      void ctx.auditLog.record("bookmark.remove", { tweetId: tweet.tweetId });
      ctx.diagnostics.info("Local bookmark removed", { tweetId: tweet.tweetId });
    } else {
      const shortened = isPostShortened(article);
      const entry = await store.upsert({
        tweetId: tweet.tweetId,
        handle: tweet.handle,
        text: tweet.text,
        shortened,
        url: permalink(article, tweet.tweetId)
      });
      void ctx.auditLog.record("bookmark.save", { id: entry.id, tweetId: tweet.tweetId });
      ctx.diagnostics.info("Local bookmark saved", { tweetId: tweet.tweetId });
      if (shortened) {
        showFeatureToast(
          ft(ctx, "Saved the part you can see. Press Show more on the post and Aviary adds the rest."),
          { owner: FEATURE_ID, timeoutMs: 6000, ctx }
        );
      }
    }
    reconcileArticle(ctx, article);
    ctx.requestApply();
  } catch (error) {
    ctx.diagnostics.error("Local bookmark action failed", {
      message: error instanceof Error ? error.message : String(error)
    });
    // The button keeps saying what it does, so pressing it again is the obvious next step.
    showFeatureToast(ft(ctx, "That didn't save. Try again."), { owner: FEATURE_ID, tone: "error", ctx });
  } finally {
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
}

function updateButton(button: HTMLButtonElement, saved: boolean, ctx: FeatureContext): void {
  button.dataset.state = saved ? "saved" : "empty";
  button.textContent = ft(ctx, saved ? "Saved locally" : "Save locally");
  button.setAttribute("aria-pressed", String(saved));
}

function permalink(article: Element, tweetId: string): string | null {
  const link = postPermalink(article) ?? article.querySelector<HTMLAnchorElement>('a[href*="/status/"]');
  if (link?.href && /^https?:/i.test(link.href)) {
    return link.href;
  }
  const rawHref = link?.getAttribute("href") ?? "";
  const handle = /^\/([A-Za-z0-9_]{1,15})\/status\//.exec(rawHref)?.[1];
  if (handle) {
    return `https://x.com/${handle}/status/${tweetId}`;
  }
  const profileHref = article.querySelector<HTMLAnchorElement>('a[href^="/"]')?.href;
  if (profileHref) {
    try {
      const url = new URL(profileHref);
      return `${url.origin}/i/status/${tweetId}`;
    } catch {
      // fall through to X's canonical host
    }
  }
  return `https://x.com/i/status/${tweetId}`;
}
