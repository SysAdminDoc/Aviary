export type AddedNodeHandler = (nodes: Element[], root: ParentNode) => void;

/**
 * X mutates the timeline continuously, and Aviary's own decorations (buttons, badges)
 * are themselves childList mutations. Delivering every batch straight through made each
 * feature re-scan — and the Control Center re-render — many times per second. A busy page
 * gets at most one delivery per window instead.
 */
const FLUSH_DELAY_MS = 120;

/** Ceiling on one coalesced batch; beyond this a full re-scan is cheaper than node bookkeeping. */
const MAX_BATCH_NODES = 400;

export function observeAddedElements(root: Element, onAdded: AddedNodeHandler): () => void {
  let pending = new Set<Element>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let frame: number | undefined;
  let lastFlushAt = Number.NEGATIVE_INFINITY;
  let overflowed = false;
  let stopped = false;

  const cancelScheduled = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    if (frame !== undefined) cancelAnimationFrame(frame);
    timer = undefined;
    frame = undefined;
  };

  const flush = (): void => {
    cancelScheduled();
    if (stopped) {
      return;
    }
    lastFlushAt = performance.now();

    const batch = overflowed ? [] : [...pending].filter((node) => node.isConnected);
    const wasOverflowed = overflowed;
    pending = new Set();
    overflowed = false;

    // An overflowed batch degrades to a full re-scan, which every feature already supports
    // when it receives no explicit node list.
    if (wasOverflowed) {
      onAdded([], root);
      return;
    }
    if (batch.length > 0) {
      onAdded(batch, root);
    }
  };

  // The first batch after a quiet spell runs in the next animation frame, which the browser runs
  // before it paints. Holding it for the whole window painted a post X had just rendered at its
  // own 600px and widened it a beat later, every time a post opened. Batches inside the window
  // still wait for it to close, and the timer covers a background tab, which runs no frames.
  const schedule = (): void => {
    if (timer !== undefined || frame !== undefined) {
      return;
    }
    const wait = lastFlushAt + FLUSH_DELAY_MS - performance.now();
    if (wait <= 0 && typeof requestAnimationFrame === "function") {
      frame = requestAnimationFrame(flush);
    }
    timer = setTimeout(flush, wait > 0 ? wait : FLUSH_DELAY_MS);
  };

  const add = (node: Element): void => {
    if (overflowed) return;
    if (pending.size >= MAX_BATCH_NODES) {
      overflowed = true;
      pending.clear();
      return;
    }
    pending.add(node);
  };

  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      if (mutation.type === "attributes") {
        // X's list can keep an article and put another post in it: its permalink then points at a
        // different status. Hand the whole post back so every feature reads it again.
        const target = mutation.target;
        if (
          target instanceof Element &&
          !isAviaryOwnedChrome(target) &&
          statusIdIn(target.getAttribute(mutation.attributeName ?? "")) !== statusIdIn(mutation.oldValue)
        ) {
          add(outermostArticle(target) ?? target);
        }
        continue;
      }
      for (const node of Array.from(mutation.addedNodes)) {
        if (!(node instanceof Element) || isAviaryOwnedChrome(node)) {
          continue;
        }
        add(node);
        // A new permalink inside an article that stayed is the same swap, made by replacing nodes.
        const article = node.parentElement ? outermostArticle(node.parentElement) : null;
        if (article && (node.matches(STATUS_LINK) || node.querySelector(STATUS_LINK))) add(article);
      }
    }

    if (pending.size === 0 && !overflowed) {
      return;
    }
    schedule();
  });

  observer.observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["href", "data-href"],
    attributeOldValue: true
  });

  return () => {
    stopped = true;
    observer.disconnect();
    cancelScheduled();
    pending = new Set();
  };
}

const STATUS_LINK = 'a[href*="/status/"]';

function statusIdIn(href: string | null | undefined): string | null {
  return href?.match(/\/status\/(\d+)/)?.[1] ?? null;
}

/** A repost or a quote nests articles; the post the reader sees is the outermost one. */
function outermostArticle(node: Element): Element | null {
  let article = node.closest("article");
  for (let outer = article?.parentElement?.closest("article") ?? null; outer; outer = outer.parentElement?.closest("article") ?? null) {
    article = outer;
  }
  return article;
}

function isAviaryOwnedChrome(node: Element): boolean {
  if (
    node.hasAttribute("data-av-reading-separator") ||
    node.hasAttribute("data-av-ui") ||
    node.id === "av-control-center" ||
    node.classList.contains("av-toast-region")
  ) {
    return true;
  }
  return Boolean(node.closest?.("[data-av-reading-separator], [data-av-ui], .av-toast-region"));
}
