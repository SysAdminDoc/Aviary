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
