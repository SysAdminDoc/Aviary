import { postStatusId } from "./x-dom-adapter.ts";

const DEFAULT_ARTICLE_SELECTOR = 'article[data-testid="tweet"]';

/** Collects tweet articles matching `selector` at or inside `root`. */
export function collectArticles(
  root: ParentNode | Element,
  options: { selector?: string; includeClosest?: boolean } = {}
): Element[] {
  const selector = options.selector ?? DEFAULT_ARTICLE_SELECTOR;
  const found = new Set<Element>();
  if (root instanceof Element) {
    const matched = root.matches(selector)
      ? root
      : options.includeClosest
        ? root.closest(selector)
        : null;
    if (matched) {
      found.add(matched);
    }
  }
  if ("querySelectorAll" in root) {
    for (const article of Array.from(root.querySelectorAll(selector))) {
      found.add(article);
    }
  }
  return [...found];
}

const POST_ID_ATTR = "data-av-post-id";
/** The adapter's labels describe the element, not the post in it, so they stay. */
const KEPT_ATTRS = new Set(["data-av-x", "data-av-x-part", POST_ID_ATTR]);
const ADDED_CONTROLS = "[data-av-ui], [data-av-media-button]";

/**
 * X's lists can keep an article and swap the post inside it. Each feature marks the posts it has
 * handled and adds its controls once, so a swapped post would keep the previous post's verdict,
 * buttons and labels. Run before features see a batch: an article showing a different post from the
 * last pass loses what Aviary added to it, and every feature handles it as new.
 */
export function releaseReusedPosts(scopes: readonly (ParentNode | Element)[]): void {
  for (const scope of scopes) {
    for (const article of collectArticles(scope, { includeClosest: true })) {
      const id = readTweetId(article);
      if (!id) continue;
      const previous = article.getAttribute(POST_ID_ATTR);
      if (previous === id) continue;
      article.setAttribute(POST_ID_ATTR, id);
      if (previous === null) continue;
      for (const control of Array.from(article.querySelectorAll(ADDED_CONTROLS))) control.remove();
      for (const name of article.getAttributeNames()) {
        if (name.startsWith("data-av-") && !KEPT_ATTRS.has(name)) article.removeAttribute(name);
      }
    }
  }
}

/** Removes the post ids `releaseReusedPosts` recorded. */
export function forgetPostIds(root: ParentNode): void {
  for (const article of Array.from(root.querySelectorAll(`[${POST_ID_ATTR}]`))) article.removeAttribute(POST_ID_ATTR);
}

/** Reads the canonical status ID of a tweet article via the DOM adapter with link fallback. */
export function readTweetId(article: Element): string | null {
  const own = postStatusId(article);
  if (own) return own;
  for (const link of Array.from(article.querySelectorAll<HTMLAnchorElement>('a[href*="/status/"]'))) {
    const match = /\/status\/(\d{1,25})/.exec(link.getAttribute("href") ?? "");
    if (match?.[1]) {
      return match[1];
    }
  }
  return null;
}
