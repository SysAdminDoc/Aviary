import type { FeatureContext, FeatureModule } from "../registry.ts";
import { conversationPosts, routeStatusId } from "../../platform/conversation.ts";
import type { ReplyOrder } from "../../platform/settings.ts";
import { isRewrittenXClient, postActionBar, postStatusId } from "../../platform/x-dom-adapter.ts";

/** Both clients list the reply orders as relevant, recent, liked, so a place works in any language. */
const REPLY_PLACE: Readonly<Record<Exclude<ReplyOrder, "default">, number>> = { recent: 1, likes: 2 };
const MENU = '[role="menu"]';
const LOOK_EVERY_MS = 25;
/** X draws the button before it listens to it, so a press that opened nothing is made again. */
const PRESS_AGAIN_MS = 400;
/** The older client opens the menu first and fills it in afterwards. */
const MENU_FILL_MS = 1500;
const GIVE_UP_MS = 6000;
const REMEMBERED_HOPS = 100;

interface HistoryEntries {
  currentEntry: { key: string } | null;
  addEventListener(type: "currententrychange", listener: (event: Event) => void): void;
  removeEventListener(type: "currententrychange", listener: (event: Event) => void): void;
}

let listening = false;
/** The address Back, Forward or a reload led to. Whatever it shows was on screen before. */
let returnedTo: string | null = null;
let settledSearch: string | null = null;
let settledPost: string | null = null;
let settledButtons = new WeakSet<Element>();
/** Changes whenever a running choice has to stop. */
let currentRun: object | null = null;
/** The history entry a press of ours started from, until X adds the one it leads to. */
let pressedFrom: { key: string; leadsTo: (address: URL) => boolean } | null = null;
/** Entries X added for a press of ours, each with the entry it replaced on screen. */
const hops = new Map<string, string>();

/**
 * Opens a new search on Latest and an opened post's replies in the preferred order, by pressing the
 * tab and the menu X already has for it. Each is done once per search or post, so what the reader
 * picks afterwards stays.
 */
export const sortOrderFeature: FeatureModule = {
  id: "layout.sortOrder",
  title: "Search and reply order",
  category: "layout",

  init() {
    stop();
    const [load] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
    if (load?.type === "reload" || load?.type === "back_forward") returnedTo = location.href;
  },

  apply(ctx: FeatureContext) {
    const { searchLatest, replyOrder } = ctx.settings.layout;
    if (!searchLatest && replyOrder === "default") {
      stop();
      return;
    }
    listen();
    if (returnedTo !== location.href) returnedTo = null;
    if (searchLatest) openLatest(ctx);
    if (replyOrder !== "default") orderReplies(ctx, REPLY_PLACE[replyOrder]);
  },

  destroy() {
    stop();
  }
};

function stop(): void {
  if (listening) {
    listening = false;
    globalThis.removeEventListener("popstate", onReturn, true);
    historyEntries()?.removeEventListener("currententrychange", onEntryChange);
  }
  returnedTo = null;
  settledSearch = null;
  settledPost = null;
  settledButtons = new WeakSet();
  currentRun = null;
  pressedFrom = null;
  hops.clear();
}

function listen(): void {
  if (listening) return;
  listening = true;
  globalThis.addEventListener("popstate", onReturn, true);
  historyEntries()?.addEventListener("currententrychange", onEntryChange);
}

function onReturn(): void {
  returnedTo = location.href;
}

/**
 * X adds a history entry when a tab or an order is picked. Left alone, Back from a search opened on
 * Latest would show the same search on Top, so Back passes over the entry our press started from.
 */
function onEntryChange(event: Event): void {
  const { from, navigationType } = event as Event & { from: { key: string }; navigationType: string | null };
  const here = historyEntries()?.currentEntry?.key;
  if (!here) return;
  if (navigationType === "traverse") {
    // Chrome reports the finished navigation, and Aviary its new route, before `popstate`.
    onReturn();
    if (hops.get(from.key) === here) history.back();
    return;
  }
  if (navigationType !== "push" || pressedFrom?.key !== from.key) return;
  if (pressedFrom.leadsTo(new URL(location.href))) {
    hops.set(here, from.key);
    if (hops.size > REMEMBERED_HOPS) hops.delete(hops.keys().next().value!);
  }
  pressedFrom = null;
}

function historyEntries(): HistoryEntries | undefined {
  const navigation = (globalThis as { navigation?: Partial<HistoryEntries> }).navigation;
  return navigation?.currentEntry && navigation.addEventListener ? (navigation as HistoryEntries) : undefined;
}

function press(control: HTMLElement, leadsTo: (address: URL) => boolean): void {
  const key = historyEntries()?.currentEntry?.key;
  pressedFrom = key ? { key, leadsTo } : null;
  control.click();
}

// ---------------------------------------------------------------------------------------------
// Search

function openLatest(ctx: FeatureContext): void {
  const search = searchIn(new URL(location.href));
  if (!search) {
    settledSearch = null;
    return;
  }
  if (search.tab || returnedTo || settledSearch === search.words) {
    settledSearch = search.words;
    return;
  }
  const isLatest = (address: URL): boolean => {
    const target = searchIn(address);
    return target?.words === search.words && target.tab === "live";
  };
  const latest = Array.from(document.querySelectorAll<HTMLAnchorElement>('[role="tablist"] a[role="tab"][href]')).find(
    (tab) => isLatest(new URL(tab.href))
  );
  // The tabs aren't drawn yet; the pass that sees them comes back here.
  if (!latest) return;
  settledSearch = search.words;
  press(latest, isLatest);
  ctx.diagnostics.info("Opened a search on Latest");
}

/** What a search page is about, and the tab its address names (none means Top). */
function searchIn({ pathname, searchParams }: URL): { words: string; tab: string | null } | null {
  const words = pathname === "/search" ? searchParams.get("q") : /^\/hashtag\/[^/]+/.exec(pathname)?.[0];
  return words ? { words, tab: searchParams.get("f") } : null;
}

// ---------------------------------------------------------------------------------------------
// Replies

function orderReplies(ctx: FeatureContext, place: number): void {
  const address = new URL(location.href);
  const id = openedPost(address);
  if (!id) {
    settledPost = null;
    return;
  }
  // Only the rebuilt client writes the order into the address, so only there does an address
  // without one, reached by Back, mean the reader went back to X's order.
  if (settledPost === id || address.searchParams.has("sort_replies") || (returnedTo && isRewrittenXClient())) {
    settledPost = id;
    return;
  }
  const button = replyOrderButton(id);
  if (!button) return;
  settledPost = id;
  // Still the same button after a photo or the composer closes over it on the older client.
  if (settledButtons.has(button)) return;
  settledButtons.add(button);
  void chooseReplyOrder(ctx, id, place);
}

/** The post a page is about. A photo, a quotes list and the like have an address of their own. */
function openedPost({ pathname }: URL): string | null {
  return /\/status\/\d+\/?$/.test(pathname) ? routeStatusId(pathname) : null;
}

/** The button under the opened post's engagement row that names the current reply order. */
function replyOrderButton(id: string): HTMLElement | null {
  const post = conversationPosts().find(({ article }) => postStatusId(article) === id)?.article;
  const bar = post && postActionBar(post);
  if (!bar) return null;
  return (
    Array.from(post.querySelectorAll<HTMLElement>('button[aria-haspopup="menu"]')).find(
      (button) =>
        !bar.contains(button) &&
        (bar.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 &&
        (button.textContent ?? "").trim() !== ""
    ) ?? null
  );
}

/** The three orders, or null when the menu holds anything else (or nothing yet). */
function replyOrders(menu: Element): HTMLElement[] | null {
  const items = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitemradio"], [role="menuitem"]'));
  // An ordinary menu has an icon on every row. Here only the current order carries a check mark.
  const current = items.filter((item) =>
    item.getAttribute("role") === "menuitemradio" ? item.getAttribute("aria-checked") === "true" : item.querySelector("svg")
  );
  return items.length === 3 && current.length === 1 ? items : null;
}

async function chooseReplyOrder(ctx: FeatureContext, id: string, place: number): Promise<void> {
  const run = (currentRun = {});
  const wanted = (): boolean => currentRun === run && openedPost(new URL(location.href)) === id;
  const focused = document.activeElement;
  // The menu opens and closes within a moment, so it isn't shown.
  const cover = document.createElement("style");
  cover.textContent = `${MENU}{opacity:0!important}`;
  const giveUpAt = Date.now() + GIVE_UP_MS;
  let pressAt = 0;
  let filledBy = 0;
  let chosen = false;
  try {
    while (!chosen && wanted() && Date.now() < giveUpAt) {
      const menu = document.querySelector(MENU);
      const orders = menu && cover.isConnected ? replyOrders(menu) : null;
      if (orders) {
        press(orders[place]!, (address) => openedPost(address) === id && address.searchParams.has("sort_replies"));
        chosen = true;
      } else if (menu && cover.isConnected) {
        filledBy ||= Date.now() + MENU_FILL_MS;
        if (Date.now() > filledBy) break;
      } else if (!menu && Date.now() >= pressAt) {
        // A menu that was open before the first press is the reader's, and this waits for it.
        const button = replyOrderButton(id);
        if (button) {
          document.head.append(cover);
          button.click();
          pressAt = Date.now() + PRESS_AGAIN_MS;
          continue;
        }
      }
      await pause(LOOK_EVERY_MS);
    }
    if (!chosen && wanted()) {
      ctx.diagnostics.warn("The reply order menu wasn't recognized", { feature: "layout.sortOrder" });
    }
    if (cover.isConnected) await putAway(id, chosen, focused);
  } finally {
    cover.remove();
  }
}

/** Waits for the menu to close, closing it if nothing was chosen, and gives the focus back. */
async function putAway(id: string, chosen: boolean, focused: Element | null): Promise<void> {
  if (!chosen && document.querySelector(MENU)) replyOrderButton(id)?.click();
  for (let waited = 0; waited < 1000 && document.querySelector(MENU); waited += LOOK_EVERY_MS) await pause(LOOK_EVERY_MS);
  await pause(LOOK_EVERY_MS);
  const button = document.activeElement;
  if (!(button instanceof HTMLElement) || button !== replyOrderButton(id)) return;
  if (focused instanceof HTMLElement && focused.isConnected && focused !== document.body) focused.focus({ preventScroll: true });
  else button.blur();
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
