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
/** Kept with the tab, since its history outlives a reload. Holds only the browser's own entry keys. */
const HOPS_KEY = "aviary.sort-order.hops";
const TAB_START = "start";

interface HistoryEntry {
  key: string;
  index: number;
}

interface HistoryEntries {
  currentEntry: HistoryEntry | null;
  entries(): HistoryEntry[];
  addEventListener(type: "currententrychange", listener: (event: Event) => void): void;
  removeEventListener(type: "currententrychange", listener: (event: Event) => void): void;
}

let listening = false;
/** The address Back, Forward or a reload led to. Whatever it shows was on screen before. */
let returnedTo: string | null = null;
let settledSearch: string | null = null;
let settledPost: string | null = null;
/** The post each reply order button was last settled for. X can draw the next post around the same button. */
let settledButtons = new WeakMap<Element, string>();
let settledMedia: string | null = null;
/** The profile whose Media is on photos, so an address without them means the reader chose videos. */
let photosOf: string | null = null;
/** The profile the reader switched to videos, until another one's Media is opened. */
let videosOf: string | null = null;
/** Changes whenever a running choice has to stop. */
let currentRun: object | null = null;
/** The history entry a press of ours started from, until X adds the one it leads to. */
let pressedFrom: { key: string; leadsTo: (address: URL) => boolean } | null = null;
/**
 * Entries X added for a press of ours, each with the entry it replaced on screen. One of those that
 * is the tab's very first page has `TAB_START`, since there's nothing before it to go back to.
 */
let hops = new Map<string, string>();

/**
 * Opens a new search on Latest, an opened post's replies in the preferred order and a profile's
 * Media on photos, by pressing the tab or menu X already has for it. Each is done once per search,
 * post or visit, so what the reader picks afterwards stays.
 */
export const sortOrderFeature: FeatureModule = {
  id: "layout.sortOrder",
  title: "Search, reply and media order",
  category: "layout",

  init(ctx: FeatureContext) {
    stop();
    if (!isOn(ctx)) return;
    hops = storedHops();
    const [load] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
    if (load?.type !== "reload" && load?.type !== "back_forward") return;
    returnedTo = location.href;
    if (load.type === "back_forward") passOver();
  },

  apply(ctx: FeatureContext) {
    const { searchLatest, replyOrder, mediaPhotos } = ctx.settings.layout;
    if (!isOn(ctx)) {
      stop();
      forgetHops();
      return;
    }
    listen();
    if (returnedTo !== location.href) returnedTo = null;
    if (searchLatest) openLatest(ctx);
    if (replyOrder !== "default") orderReplies(ctx, REPLY_PLACE[replyOrder]);
    if (mediaPhotos) openPhotos(ctx);
  },

  destroy(ctx: FeatureContext) {
    stop();
    // Closing the page ends up here too, and after a reload Back still has them to pass over.
    if (!ctx.leaving) forgetHops();
  }
};

function isOn({ settings: { layout } }: FeatureContext): boolean {
  return layout.searchLatest || layout.replyOrder !== "default" || layout.mediaPhotos;
}

function stop(): void {
  if (listening) {
    listening = false;
    globalThis.removeEventListener("popstate", onReturn, true);
    globalThis.removeEventListener("pageshow", onRestored, true);
    historyEntries()?.removeEventListener("currententrychange", onEntryChange);
  }
  returnedTo = null;
  settledSearch = null;
  settledPost = null;
  settledButtons = new WeakMap();
  settledMedia = null;
  photosOf = null;
  videosOf = null;
  currentRun = null;
  pressedFrom = null;
  hops = new Map();
}

function listen(): void {
  if (listening) return;
  listening = true;
  globalThis.addEventListener("popstate", onReturn, true);
  globalThis.addEventListener("pageshow", onRestored, true);
  historyEntries()?.addEventListener("currententrychange", onEntryChange);
}

function onReturn(): void {
  returnedTo = location.href;
}

/** The browser kept the whole page while another site was open, and shows it as it was left. */
function onRestored({ persisted }: PageTransitionEvent): void {
  if (!persisted) return;
  onReturn();
  passOver();
}

/**
 * Goes on from an entry that's passed over, when it was reached from another site. Pressing the tab
 * again would drop the pages Forward still has after it.
 */
function passOver(): void {
  if (passedOver()) history.forward();
}

/**
 * X adds a history entry when a tab or an order is picked. Left alone, Back from a search opened on
 * Latest would show the same search on Top, so Back and Forward pass over the entry our press
 * started from.
 */
function onEntryChange(event: Event): void {
  const { from, navigationType } = event as Event & { from: HistoryEntry; navigationType: string | null };
  const here = historyEntries()?.currentEntry;
  if (!here) return;
  if (navigationType === "traverse") {
    // Chrome reports the finished navigation, and Aviary its new route, before `popstate`.
    onReturn();
    if (hops.get(from.key) === here.key) {
      if (hops.get(here.key) === TAB_START) history.forward();
      else history.back();
    }
    else if (from.index < here.index) passOver();
    return;
  }
  if (navigationType !== "push" || pressedFrom?.key !== from.key) return;
  if (pressedFrom.leadsTo(new URL(location.href))) {
    hops.set(here.key, from.key);
    if (history.length === 2) hops.set(from.key, TAB_START);
    if (hops.size > REMEMBERED_HOPS) hops.delete(hops.keys().next().value!);
    storeHops();
  }
  pressedFrom = null;
}

/** Whether the entry on screen is one a press of ours led on from, to the entry after it. */
function passedOver(): boolean {
  const history = historyEntries();
  const here = history?.currentEntry;
  const next = here && history.entries()[here.index + 1];
  return Boolean(next && hops.get(next.key) === here.key);
}

function storedHops(): Map<string, string> {
  try {
    return new Map(JSON.parse(sessionStorage.getItem(HOPS_KEY) ?? "[]") as [string, string][]);
  } catch {
    return new Map();
  }
}

function storeHops(): void {
  try {
    sessionStorage.setItem(HOPS_KEY, JSON.stringify([...hops]));
  } catch {
    // Without it, only a reload forgets which entries to pass over.
  }
}

function forgetHops(): void {
  try {
    sessionStorage.removeItem(HOPS_KEY);
  } catch {
    // A browser that refuses session storage never kept any.
  }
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
  // Still the same button after a photo or the composer closes over this post on the older client.
  if (settledButtons.get(button) === id) return;
  settledButtons.set(button, id);
  void chooseFromMenu(ctx, {
    name: "reply order",
    here: (address) => openedPost(address) === id,
    opener: () => replyOrderButton(id),
    item: (menu) => menuItems(menu, 3)?.items[place] ?? null,
    leadsTo: (address) => openedPost(address) === id && address.searchParams.has("sort_replies")
  });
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

// ---------------------------------------------------------------------------------------------
// Media

/**
 * The older client opens Media on videos (`/media`) and has photos behind a menu on the selected
 * tab (`/media?filter=photo`). The rebuilt one opens on photos by itself. The older client's menu is
 * described in the notes of HassakuTb/TwitterImageDownloader2 and App-Grove/AppGrove-s-UserScripts.
 */
function openPhotos(ctx: FeatureContext): void {
  const address = new URL(location.href);
  const profile = mediaOf(address);
  if (!profile || isRewrittenXClient()) {
    settledMedia = null;
    photosOf = null;
    return;
  }
  if (videosOf !== profile) videosOf = null;
  if (address.searchParams.has("filter")) {
    photosOf = profile;
    return;
  }
  if (!returnedTo && photosOf === profile) videosOf = profile;
  if (returnedTo || videosOf === profile || settledMedia === profile || !mediaTab(profile)) return;
  settledMedia = profile;
  void chooseFromMenu(ctx, {
    name: "Media",
    here: (at) => mediaOf(at) === profile,
    opener: () => {
      // Until the tab is the selected one, a press only goes to it.
      const tab = mediaTab(profile);
      return tab?.getAttribute("aria-selected") === "true" && tab.getAttribute("aria-haspopup") === "menu" ? tab : null;
    },
    item: (menu) => {
      // Videos, the page this is, then Photos.
      const choices = menuItems(menu, 2);
      return choices && choices.current === choices.items[0] ? choices.items[1]! : null;
    },
    leadsTo: (at) => mediaOf(at) === profile && at.searchParams.get("filter") === "photo"
  });
}

/** The profile whose Media tab an address is for. */
function mediaOf({ pathname }: URL): string | null {
  return /^\/([^/]+)\/media\/?$/.exec(pathname)?.[1]?.toLowerCase() ?? null;
}

function mediaTab(profile: string): HTMLElement | null {
  return (
    Array.from(document.querySelectorAll<HTMLAnchorElement>('[role="tablist"] a[role="tab"][href]')).find(
      (tab) => mediaOf(new URL(tab.href)) === profile
    ) ?? null
  );
}

// ---------------------------------------------------------------------------------------------
// X's menus

interface MenuChoice {
  /** What is being chosen, for the diagnostics. */
  name: string;
  /** Whether an address is still the page the choice is for. */
  here(address: URL): boolean;
  /** The control that opens the menu, once it does. */
  opener(): HTMLElement | null;
  /** The item to press, or null when the menu holds anything else (or nothing yet). */
  item(menu: Element): HTMLElement | null;
  /** Whether an address is where the item leads, in a client that keeps the choice there. */
  leadsTo(address: URL): boolean;
}

/** A menu of `size` items with one marked as current, or null when it's any other menu. */
function menuItems(menu: Element, size: number): { items: HTMLElement[]; current: HTMLElement } | null {
  const items = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitemradio"], [role="menuitem"]'));
  // An ordinary menu has an icon on every row. Here only the current choice carries a check mark.
  const [current, second] = items.filter((item) =>
    item.getAttribute("role") === "menuitemradio" ? item.getAttribute("aria-checked") === "true" : item.querySelector("svg")
  );
  return items.length === size && current && !second ? { items, current } : null;
}

async function chooseFromMenu(ctx: FeatureContext, choice: MenuChoice): Promise<void> {
  const run = (currentRun = {});
  const wanted = (): boolean => currentRun === run && choice.here(new URL(location.href));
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
      const item = menu && cover.isConnected ? choice.item(menu) : null;
      if (item) {
        press(item, choice.leadsTo);
        chosen = true;
      } else if (menu && cover.isConnected) {
        filledBy ||= Date.now() + MENU_FILL_MS;
        if (Date.now() > filledBy) break;
      } else if (!menu && Date.now() >= pressAt) {
        // A menu that was open before the first press is the reader's, and this waits for it.
        const opener = choice.opener();
        if (opener) {
          document.head.append(cover);
          opener.click();
          pressAt = Date.now() + PRESS_AGAIN_MS;
          continue;
        }
      }
      await pause(LOOK_EVERY_MS);
    }
    if (!chosen && wanted()) {
      ctx.diagnostics.warn("X's menu wasn't recognized", { feature: "layout.sortOrder", menu: choice.name });
    }
    if (cover.isConnected) await putAway(choice, chosen, focused);
  } finally {
    cover.remove();
  }
}

/** Waits for the menu to close, closing it if nothing was chosen, and gives the focus back. */
async function putAway(choice: MenuChoice, chosen: boolean, focused: Element | null): Promise<void> {
  if (!chosen && document.querySelector(MENU)) choice.opener()?.click();
  for (let waited = 0; waited < 1000 && document.querySelector(MENU); waited += LOOK_EVERY_MS) await pause(LOOK_EVERY_MS);
  await pause(LOOK_EVERY_MS);
  const opener = document.activeElement;
  if (!(opener instanceof HTMLElement) || opener !== choice.opener()) return;
  if (focused instanceof HTMLElement && focused.isConnected && focused !== document.body) focused.focus({ preventScroll: true });
  else opener.blur();
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
