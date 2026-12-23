/**
 * Finds the control that opens the rest of a long post.
 *
 * Two features need the same answer: one presses the control, and the ones that save a post have to
 * know that the text on the page is only its opening.
 */
const ARTICLE_SELECTOR = 'article[data-testid="tweet"]';
const CONTROL_SELECTOR = 'button, a[role="link"], [role="button"]';
const TEXT_SELECTOR = '[data-testid="tweetText"]';
const NESTED_POST_SELECTOR = '[data-testid="card.wrapper"], [role="link"][tabindex="0"]';
/** X's own marker, which holds in the languages the labels below don't cover. */
const SHOW_MORE_TESTID = "tweet-text-show-more-link";

/** Exact labels X currently uses for a post body's expansion control. */
const SHOW_MORE_LABELS = new Set([
  "Show more",
  "Mostrar más",
  "Mostrar mais",
  "Afficher plus",
  "Mehr anzeigen",
  "さらに表示",
  "더 보기",
  "عرض المزيد",
  "הצג עוד",
  "显示更多",
  "顯示更多"
]);

/** The controls that open this post's own text, never the ones inside a post it quotes. */
export function postExpansionControls(article: Element): Element[] {
  return Array.from(article.querySelectorAll<Element>(CONTROL_SELECTOR))
    .filter((control) => isOwnPostExpansion(article, control));
}

/** True when the page shows only the opening of this post. */
export function isPostShortened(article: Element): boolean {
  return postExpansionControls(article).length > 0;
}

function isOwnPostExpansion(article: Element, control: Element): boolean {
  if (control.closest(ARTICLE_SELECTOR) !== article) return false;
  if (control.closest('[role="group"]')) return false;
  const marked = control.getAttribute("data-testid") === SHOW_MORE_TESTID;
  if (!marked && !SHOW_MORE_LABELS.has(normalizedLabel(control))) return false;

  // A quote card is inside the outer article and may have its own collapsed body. Its author owns
  // that control, so the outer post must not click it as a side effect of expanding itself.
  const nestedCard = control.closest(NESTED_POST_SELECTOR);
  if (nestedCard && nestedCard !== article && nestedCard.querySelector(TEXT_SELECTOR)) return false;

  const ownText = Array.from(article.querySelectorAll<Element>(TEXT_SELECTOR)).find((text) => {
    if (text.closest(ARTICLE_SELECTOR) !== article) return false;
    const card = text.closest(NESTED_POST_SELECTOR);
    return !card || card === article;
  });
  if (!ownText) return false;
  return ownText.contains(control) ||
    Boolean(ownText.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING);
}

function normalizedLabel(control: Element): string {
  const html = control as HTMLElement;
  return (control.textContent || control.getAttribute("aria-label") || html.innerText || "")
    .replace(/\s+/g, " ")
    .trim();
}
