/**
 * Translates X's rewritten web client (December 2026) into the DOM contract Aviary was built on.
 *
 * The new client (Tailwind classes, Base UI menus, `data-slot="xds-…"` parts) dropped almost every
 * `data-testid`: no `tweet`, `cellInnerDiv`, `primaryColumn`, `User-Name`, `tweetText` or
 * `toolBar`, no `#react-root`, and no `<time>` elements. Every feature, stylesheet and test in
 * Aviary is written against those ids, so instead of forking each one this module finds the
 * equivalent element in the new markup and stamps the legacy id on it. The old client still has
 * its own ids, and an element X already labelled is never relabelled.
 *
 * What identifies each part in the new client, measured on signed-in captures (2026-12-16):
 *
 * - A post is the `<article>` that owns an engagement row: a `[role="group"]` holding
 *   `[data-engagement-action="like"]`. Timeline posts wrap it in
 *   `div[role="article"][data-href][aria-labelledby]`; the focal post of a conversation wraps it in
 *   a bare `div[data-navigation-stop]`. A quoted post is `[data-slot="embedded-tweet-frame"]`
 *   holding an `<article>` with no engagement row.
 * - A timeline post's `aria-labelledby` names its parts as `<prefix>-promoted`, `-social`,
 *   `-author`, `-time`, `-tombstone`, `-reply`, `-text`, `-attachments`, `-exclusivity`, and
 *   `-counts`. The prefix is React's `useId` (`_r_4_` on the client, `_R_…_` when server rendered),
 *   so parts are resolved through that attribute, never by guessing the prefix.
 * - Engagement buttons sit inside `[data-engagement-action="reply|retweet|like|bookmark|share"]`
 *   (sometimes on the button itself) and report state through `aria-pressed`.
 * - Timeline rows are `li[data-index]` in a virtualized `ul`, or pooled `li[data-key]` rows with no
 *   index that X empties and fills with another post while they stay mounted (late December 2026).
 *   The column is `main`, the right rail is `aside`, the composer is a plain `textarea` inside
 *   `[data-composer]`.
 * - A poll, a link card and a Community Note have no name of their own. A poll choice carries its
 *   share in `--poll-choice-share` and its words in `[data-label]`; a link card is the one link in a
 *   post that opens a new tab and holds blocks; a note lies under an empty, labelled link to itself.
 *   These three were read from X's public scripts (2026-12-22), not from a signed-in page.
 * - The left column is `[data-app-frame-nav]`: the primary `nav`, plus the Post button and the
 *   account switcher outside it. Rail modules are `section` cards; trends and account rows are
 *   `div[role="link"][data-href]`; floating surfaces are Base UI portals.
 *
 * Stamped elements carry `data-av-x="<id>"` beside the `data-testid`, so the stamp can be told
 * apart from X's own ids and removed without touching anything X wrote.
 */

export const X_DOM_STAMP_ATTRIBUTE = "data-av-x";
/**
 * Marks a part the legacy client exposed through markup rather than a test id. The only one is
 * `time`: legacy posts wrapped a `<time>` in their permalink, and features tell a post's own
 * timestamp (an organic post) from its absence (an ad) by that element.
 */
export const X_DOM_PART_ATTRIBUTE = "data-av-x-part";
/** A post's timestamp in either client: the legacy `<time>` or the rewritten client's permalink. */
export const POST_TIME_SELECTOR = `time, [${X_DOM_PART_ATTRIBUTE}="time"]`;
/** A row of the rewritten client's timeline list, indexed or pooled. */
export const TIMELINE_ROW_SELECTOR = "li[data-index], li[data-key]";
const UNSTAMPED_ROW = `li[data-index]:not([${X_DOM_STAMP_ATTRIBUTE}]), li[data-key]:not([${X_DOM_STAMP_ATTRIBUTE}])`;

const LEGACY_POST = 'article[data-testid="tweet"]';
const ACTION_ATTRIBUTE = "data-engagement-action";
const LIKE_HOST = `[${ACTION_ATTRIBUTE}="like"]`;
const QUOTE_FRAME = '[data-slot="embedded-tweet-frame"]';
/** Either client's quoted post. */
const QUOTE_BOUNDARY = `${QUOTE_FRAME}, [data-testid="quoteTweet"], div[role="link"][tabindex="0"]`;
const LIKE_CONTROL = `${LIKE_HOST}, [data-testid="like"], [data-testid="unlike"]`;
const MENU_TRIGGER = 'button[data-slot="xds-menu-trigger"]';
/** One choice of a poll on the rewritten client. The value is its share of the votes, 0 to 1. */
export const POLL_CHOICE_SELECTOR = '[style*="--poll-choice-share"]';
const NOTE_LINK = 'a[aria-label][href*="/i/birdwatch/"], a[aria-label][href*="/i/communitynotes/"]';
const HANDLE_PATH = /^\/([A-Za-z0-9_]{1,15})\/?$/;
const RESERVED_ROOT_PATHS = new Set([
  "home",
  "explore",
  "notifications",
  "messages",
  "search",
  "settings",
  "compose",
  "i",
  "jobs",
  "communities",
  "premium",
  "money",
  "calls",
  "articles",
  "tos",
  "privacy"
]);

const PROFILE_PATH = /^\/([A-Za-z0-9_]{1,15})(?:\/(?:with_replies|media|highlights|articles))?\/?$/i;

/** The account whose own posts `path` shows (its profile or one of its post tabs), lowercased. */
export function profileOwner(path: string): string | null {
  const handle = PROFILE_PATH.exec(path)?.[1]?.toLowerCase();
  return handle && !RESERVED_ROOT_PATHS.has(handle) ? handle : null;
}

/** Nav destinations the legacy client labelled `AppTabBar_*`. Matched by path, never by label. */
const NAV_PATHS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^\/home\/?$/, "AppTabBar_Home_Link"],
  [/^\/explore\/?$/, "AppTabBar_Explore_Link"],
  [/^\/notifications\/?$/, "AppTabBar_Notifications_Link"],
  [/^\/(?:messages|i\/chat)\/?$/, "AppTabBar_DirectMessage_Link"],
  [/^\/i\/connect_people\/?$/, "AppTabBar_Follow_Link"],
  [/^\/i\/money(?:\/|$)/, "AppTabBar_Money_Link"],
  [/^\/i\/calls(?:\/|$)/, "AppTabBar_Calls_Link"],
  [/^\/(?:compose\/articles|i\/articles)(?:\/|$)/, "AppTabBar_Articles_Link"],
  // The legacy client's Premium item wasn't an AppTabBar link, but it had an id of its own.
  [/^\/i\/premium_sign_up\/?$/, "premium-signup-tab"]
];

export interface XDomAdapterResult {
  /** True when the page shows the rewritten client (an engagement row or an app frame exists). */
  rewritten: boolean;
  /** Elements newly stamped or restamped during this pass. */
  stamped: number;
}

/** Whether `root` shows X's rewritten client. The legacy client has neither marker. */
export function isRewrittenXClient(root: ParentNode = document): boolean {
  return (
    root.querySelector(`[${ACTION_ATTRIBUTE}], [data-app-frame], [data-composer], [data-slot^="xds-"]`) !== null
  );
}

/**
 * Stamps legacy test ids inside `root`, or inside each node of `scopes` when an observer batch
 * says only those changed. Page-level surfaces (column, rail, navigation, composer) are checked on
 * every pass because there are only a handful and an added post never re-announces them.
 */
export function adaptXDom(root: ParentNode = document, scopes?: readonly Node[]): XDomAdapterResult {
  const doc = ownerDocument(root);
  if (!doc) return { rewritten: false, stamped: 0 };
  const incremental = Boolean(scopes && scopes.length > 0);
  const scan: ParentNode[] = incremental && scopes ? scopes.filter(isParentNode) : [root];
  if (!isRewrittenXClient(doc)) return { rewritten: false, stamped: 0 };

  let stamped = incremental ? adaptPageIncremental(doc, scan) : adaptPage(doc);
  const posts = new Set<Element>();
  const quotes = new Set<Element>();
  for (const scope of scan) {
    collectPosts(scope, posts);
    collectQuotes(scope, quotes);
  }
  for (const post of posts) stamped += adaptPost(post);
  for (const quote of quotes) stamped += adaptQuote(quote);
  return { rewritten: true, stamped };
}

/**
 * Incremental observer batches usually arrive as new timeline cells inside an already-stamped
 * `<main>`. Avoid full-document `:has()` hover-card, nav, and rail scans when no added scope
 * touches page chrome.
 */
function adaptPageIncremental(doc: Document, scopes: readonly ParentNode[]): number {
  const main = doc.querySelector("main");
  if (!main || main.getAttribute("data-testid") !== "primaryColumn") {
    return adaptPage(doc);
  }
  let stamped = 0;
  let needsFullChrome = false;
  for (const scope of scopes) {
    if (!(scope instanceof Element)) {
      needsFullChrome = true;
      break;
    }
    if (!main.contains(scope)) {
      needsFullChrome = true;
      break;
    }
    if (scope.matches(UNSTAMPED_ROW)) {
      stamped += stamp(scope, "cellInnerDiv");
    }
    for (const row of Array.from(scope.querySelectorAll(UNSTAMPED_ROW))) {
      stamped += stamp(row, "cellInnerDiv");
    }
    if (
      scope.matches('[data-composer], [role="tablist"]') ||
      scope.closest('[data-composer], [role="tablist"]') !== null ||
      scope.querySelector('[data-composer], [role="tablist"]') !== null
    ) {
      needsFullChrome = true;
      break;
    }
    stamped += adaptAccountRows(scope);
    if (
      scope.matches(LIVE_BROADCAST_LINK_SELECTOR) ||
      scope.querySelector(LIVE_BROADCAST_LINK_SELECTOR) !== null
    ) {
      stamped += adaptLiveBroadcastBar(main);
    }
  }
  if (needsFullChrome) {
    stamped += adaptPage(doc);
  }
  return stamped;
}

/** Restamps one engagement button after X flips its `aria-pressed` (like ⇄ unlike and so on). */
export function adaptEngagementButton(button: Element): number {
  const host = button.closest(`[${ACTION_ATTRIBUTE}]`);
  const action = host?.getAttribute(ACTION_ATTRIBUTE);
  if (!action) return 0;
  const id = engagementTestId(action, button.getAttribute("aria-pressed") === "true");
  return id ? stamp(button, id) : 0;
}

/** Removes every id and part marker this module added, leaving X's own attributes as they were. */
export function revertXDom(root: ParentNode = document): number {
  let removed = 0;
  const selector = `[${X_DOM_STAMP_ATTRIBUTE}], [${X_DOM_PART_ATTRIBUTE}]`;
  const targets: Element[] = [];
  if (root instanceof Element && root.matches(selector)) targets.push(root);
  targets.push(...Array.from(root.querySelectorAll(selector)));
  for (const element of targets) {
    const id = element.getAttribute(X_DOM_STAMP_ATTRIBUTE);
    if (id !== null && element.getAttribute("data-testid") === id) element.removeAttribute("data-testid");
    element.removeAttribute(X_DOM_STAMP_ATTRIBUTE);
    element.removeAttribute(X_DOM_PART_ATTRIBUTE);
    removed += 1;
  }
  return removed;
}

/**
 * The post's own engagement row (reply, repost, like…). Use this rather than the first
 * `[role="group"]` in a post: the rewritten client also gives a video player `role="group"` and an
 * `aria-label`, and it comes before the engagement row.
 */
export function postActionBar(post: Element): Element | null {
  const legacy = post.querySelector('[data-testid="reply"], [data-testid="like"], [data-testid="unlike"]');
  const fromLegacy = legacy?.closest('[role="group"]');
  if (fromLegacy && postOf(fromLegacy) === post) return fromLegacy;
  return toolbarOf(post);
}

/**
 * The post's own permalink in either client. The legacy client wraps a `<time>` in it; the
 * rewritten one exposes it as the `-time` part or, on a focal post, the `aria-current` status link.
 */
export function postPermalink(post: Element): HTMLAnchorElement | null {
  // A legacy quote is a `div[role="link"]` inside the post with its own time link, and a rebuilt
  // one an embedded frame that may not be stamped yet; a post with no timestamp of its own (an ad,
  // a reused row that lost its own) must not adopt the quote's.
  for (const time of Array.from(post.querySelectorAll('a[href*="/status/"] time'))) {
    const link = time.closest("a");
    const quote = link?.closest(`${QUOTE_FRAME}, [data-testid="quoteTweet"], div[role="link"]`);
    if (link instanceof HTMLAnchorElement && !(quote && post.contains(quote))) return link;
  }
  const part = postPart(post, "time");
  if (part instanceof HTMLAnchorElement && /\/status\/\d+/.test(part.getAttribute("href") ?? "")) return part;
  const own = ownedBy(post, "a[href*=\"/status/\"][aria-current=\"page\"]");
  for (const link of own) {
    if (link instanceof HTMLAnchorElement && STATUS_HREF.test(link.getAttribute("href") ?? "")) return link;
  }
  const wrapper = postWrapper(post);
  const target = wrapper?.getAttribute("data-href");
  if (target) {
    for (const link of ownedBy(post, "a[href*=\"/status/\"]")) {
      if (link instanceof HTMLAnchorElement && samePath(link.getAttribute("href"), target)) return link;
    }
  }
  return null;
}

/** `/handle/status/123` for a post, from its permalink or the timeline wrapper's `data-href`. */
export function postStatusPath(post: Element): string | null {
  const href = postPermalink(post)?.getAttribute("href") ?? postWrapper(post)?.getAttribute("data-href") ?? null;
  if (!href) return null;
  const match = href.match(/(?:https?:\/\/[^/]+)?(\/[A-Za-z0-9_]{1,15}\/status\/\d+)/);
  return match?.[1] ?? null;
}

/**
 * The `<article>` that stands for the post `element` is in.
 *
 * A repost can hold the original's article inside its own, with the engagement row on either side.
 * Both belong to one post, so the outer one is the answer. A quoted post keeps its own article, and
 * so does each post in an article that holds several.
 */
export function postOf(element: Element): Element | null {
  let article: Element | null = element.closest("article");
  while (article) {
    const outer: Element | null = article.parentElement?.closest("article") ?? null;
    if (!outer || outer.closest(QUOTE_BOUNDARY) !== article.closest(QUOTE_BOUNDARY) || holdsSeveralPosts(outer)) return article;
    article = outer;
  }
  return null;
}

function holdsSeveralPosts(article: Element): boolean {
  const rows = new Set<Element>();
  for (const like of Array.from(article.querySelectorAll(LIKE_CONTROL))) {
    const row = like.closest('[role="group"]');
    if (row && row.closest(QUOTE_BOUNDARY) === article.closest(QUOTE_BOUNDARY)) rows.add(row);
    if (rows.size > 1) return true;
  }
  return false;
}

/** The post's own status id, or null when neither client shows one (callers keep their fallbacks). */
export function postStatusId(post: Element): string | null {
  return postStatusPath(post)?.match(/\/status\/(\d+)/)?.[1] ?? null;
}

const X_EPOCH_MS = 1288834974657n;

/**
 * ISO time encoded in a Snowflake status id, or null for ids that predate Snowflakes (before late
 * 2010). The rewritten client shows only relative text ("2h") and has no `<time datetime>`; a
 * Snowflake's top bits are milliseconds since X's epoch.
 */
export function snowflakeTime(id: string): string | null {
  if (!/^\d{15,20}$/.test(id)) return null;
  const ms = (BigInt(id) >> 22n) + X_EPOCH_MS;
  const date = new Date(Number(ms));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

// ---------------------------------------------------------------------------------------------
// Page-level surfaces

function adaptPage(doc: Document): number {
  let stamped = 0;
  const main = doc.querySelector("main");
  stamped += stamp(main, "primaryColumn");
  if (main) {
    for (const row of Array.from(main.querySelectorAll(UNSTAMPED_ROW))) {
      stamped += stamp(row, "cellInnerDiv");
    }
    // Home's For you / Following strip. Its tabs say which pinned timeline they open; profile and
    // search tab strips don't, so only Home's strip gets the id the Following features look for.
    for (const list of Array.from(main.querySelectorAll('[role="tablist"]'))) {
      if (list.querySelector('[role="tab"][data-pinned-timeline]')) stamped += stamp(list, "ScrollSnap-List");
    }
    stamped += adaptLiveBroadcastBar(main);
  }
  const rail = Array.from(doc.querySelectorAll("aside")).find((aside) => !aside.closest("main, nav, [role=\"dialog\"]"));
  stamped += stamp(rail ?? null, "sidebarColumn");
  if (rail) stamped += adaptRail(rail);
  stamped += adaptAccountRows(doc);
  stamped += adaptNavigation(doc);
  stamped += adaptComposers(doc);
  stamped += adaptDock(doc);
  stamped += adaptHoverCards(doc);
  return stamped;
}

function adaptRail(rail: Element): number {
  let stamped = 0;
  // The news card is a rail section of `/i/trending/` stories. The id goes on the section's child
  // that holds the stories, never on the section: legacy rules hide `div:has(> news_sidebar)`,
  // and the section's parent is the sticky wrapper around the whole rail.
  for (const story of Array.from(rail.querySelectorAll('a[href^="/i/trending/"]'))) {
    const card = story.closest("section");
    if (!card || card.parentElement?.closest("section")) continue;
    const body = Array.from(card.children).find((child) => child.contains(story)) ?? null;
    stamped += stamp(body, "news_sidebar");
  }
  for (const row of Array.from(rail.querySelectorAll(TREND_ROW))) stamped += stamp(row, "trend");
  return stamped;
}

const TREND_ROW = '[role="link"][data-href*="trend_click"]';

/** Account rows (rail suggestions, follower and following lists): a link row to a bare `/handle`. */
function adaptAccountRows(scope: ParentNode): number {
  let stamped = 0;
  if (
    scope instanceof Element &&
    scope.matches(`div[role="link"][data-href]:not([${X_DOM_STAMP_ATTRIBUTE}])`)
  ) {
    const handle = pathOf(scope.getAttribute("data-href"))?.match(HANDLE_PATH)?.[1];
    if (handle && !RESERVED_ROOT_PATHS.has(handle.toLowerCase())) stamped += stamp(scope, "UserCell");
  }
  for (const row of Array.from(scope.querySelectorAll(`div[role="link"][data-href]:not([${X_DOM_STAMP_ATTRIBUTE}])`))) {
    const handle = pathOf(row.getAttribute("data-href"))?.match(HANDLE_PATH)?.[1];
    if (handle && !RESERVED_ROOT_PATHS.has(handle.toLowerCase())) stamped += stamp(row, "UserCell");
  }
  return stamped;
}

function adaptNavigation(doc: Document): number {
  let stamped = 0;
  // The left column holds the primary nav plus the Post button and the account switcher, which
  // sit outside the nav. The legacy client kept all three in a banner header around the nav.
  const column = doc.querySelector("[data-app-frame-nav]");
  const nav =
    column?.querySelector("nav") ??
    Array.from(doc.querySelectorAll("nav")).find((candidate) => !candidate.closest("main, aside, footer")) ??
    null;
  const scope: ParentNode | null = column ?? nav?.closest("header") ?? nav;
  if (!scope) return 0;
  for (const link of Array.from(scope.querySelectorAll<HTMLAnchorElement>("a[href]"))) {
    const rawHref = link.getAttribute("href");
    const navTarget = parseNavHref(rawHref);
    if (!navTarget) continue;
    if (navTarget.host === "call.x.com") {
      if (link.closest("nav")) {
        stamped += stamp(link, "AppTabBar_Calls_Link");
      }
      continue;
    }
    if (!navTarget.sameOrigin) continue;
    const path = navTarget.path;
    if (path === "/compose/post") {
      stamped += stamp(link, "SideNav_NewTweet_Button");
      continue;
    }
    // Only nav items: the X logo outside the nav also links to /home.
    if (!link.closest("nav")) continue;
    const known = NAV_PATHS.find(([pattern]) => pattern.test(path));
    if (known) {
      stamped += stamp(link, known[1]);
      continue;
    }
    const handle = path.match(HANDLE_PATH)?.[1];
    if (handle && !RESERVED_ROOT_PATHS.has(handle.toLowerCase())) {
      stamped += stamp(link, "AppTabBar_Profile_Link");
    }
  }
  for (const button of Array.from(scope.querySelectorAll('button[aria-haspopup="menu"]'))) {
    if (button.querySelector('img[src*="profile_images"], .x-avatar')) {
      stamped += stamp(button, "SideNav_AccountSwitcher_Button");
    } else if (button.closest("nav")) {
      stamped += stamp(button, "AppTabBar_More_Menu");
    }
  }
  return stamped;
}

function adaptComposers(doc: Document): number {
  let stamped = 0;
  // The dialog and the form inside it both carry `data-composer`; the field's nearest one is the
  // form whose action row holds the submit.
  const composers = new Set<Element>();
  let index = 0;
  for (const field of Array.from(doc.querySelectorAll("[data-composer] textarea"))) {
    stamped += stamp(field, `tweetTextarea_${index}`);
    index += 1;
    const composer = field.closest("[data-composer]");
    if (composer) composers.add(composer);
  }
  for (const composer of composers) {
    const submit = composerSubmit(composer);
    if (!submit) continue;
    stamped += stamp(submit, composer.closest('[role="dialog"]') ? "tweetButton" : "tweetButtonInline");
    stamped += stamp(composerToolbar(composer, submit), "toolBar");
  }
  return stamped;
}

/** The composer's submit: the last plain button of its action row (Post, Reply, Post all). */
function composerSubmit(composer: Element): Element | null {
  const textarea = composer.querySelector("textarea");
  if (!textarea) return null;
  const buttons = Array.from(composer.querySelectorAll('button[data-slot="xds-button"]')).filter(
    (button) => !button.hasAttribute("aria-label") && !button.hasAttribute("aria-haspopup")
  );
  return buttons.at(-1) ?? null;
}

/**
 * The composer's action row, what the legacy client called `toolBar`: the nearest ancestor of the
 * submit that also holds the labelled icon buttons (media, GIF, emoji, poll). It stops short of
 * the text field, so features that add a control to the row never land inside the editor.
 */
function composerToolbar(composer: Element, submit: Element): Element | null {
  for (let node = submit.parentElement; node && node !== composer; node = node.parentElement) {
    if (node.querySelector("textarea")) return null;
    if (node.querySelector('button[data-slot="xds-button"][aria-label]')) return node;
  }
  return null;
}

/**
 * Profile hover cards. Base UI portals every floating surface the same way, so the card is told
 * apart from menus, popovers and tooltips by what it holds: a profile picture or banner and no
 * menu, dialog, listbox or tooltip role.
 */
export const HOVER_CARD_SELECTOR =
  '[data-base-ui-portal] > [role="presentation"]:has(img[src*="/profile_banners/"], img[src*="/profile_images/"]):not(:has([role="menu"], [role="dialog"], [role="listbox"], [role="tooltip"]))';

function adaptHoverCards(doc: Document): number {
  let stamped = 0;
  let cards: Element[];
  try {
    cards = Array.from(doc.querySelectorAll(HOVER_CARD_SELECTOR));
  } catch {
    return 0; // An engine without :has() simply keeps X's hover cards.
  }
  for (const card of cards) stamped += stamp(card, "hoverCardParent");
  return stamped;
}

function adaptDock(doc: Document): number {
  let stamped = 0;
  for (const item of Array.from(doc.querySelectorAll('[data-slot="xds-dock-item"], [data-slot="xds-dock-window"]'))) {
    const isWindow = item.getAttribute("data-slot") === "xds-dock-window";
    if (item.querySelector('[data-icon="icon-logo-grok"], [data-icon^="icon-grok"]')) {
      stamped += stamp(item, isWindow ? "GrokDrawer" : "GrokDrawerHeader");
    } else if (item.querySelector('[data-icon^="icon-chat"], [data-icon^="icon-messages"]')) {
      stamped += stamp(item, isWindow ? "chat-drawer-main" : "chat-drawer-root");
      if (!isWindow && !item.querySelector('[data-slot="xds-dock-window"], [data-testid="chat-drawer-main"]')) {
        stamped += adaptCollapsedChatBadge(item);
      } else {
        for (const stale of Array.from(item.querySelectorAll(`[${X_DOM_STAMP_ATTRIBUTE}="av-chat-drawer-badge"]`))) {
          if (stale.getAttribute("data-testid") === "av-chat-drawer-badge") stale.removeAttribute("data-testid");
          stale.removeAttribute(X_DOM_STAMP_ATTRIBUTE);
        }
      }
    }
  }
  return stamped;
}

function adaptCollapsedChatBadge(dockItem: Element): number {
  let stamped = 0;
  for (const candidate of Array.from(dockItem.querySelectorAll('[data-slot*="badge"], [role="status"], span, div'))) {
    if (candidate.closest('[data-slot="xds-dock-window"], [data-testid="chat-drawer-main"]')) continue;
    if (candidate.parentElement?.closest('[data-testid="av-chat-drawer-badge"]')) continue;
    if (candidate.matches("button, a, svg") || candidate.querySelector("button, a, svg")) continue;
    const slot = (candidate.getAttribute("data-slot") ?? "").toLowerCase();
    const role = (candidate.getAttribute("role") ?? "").toLowerCase();
    const text = (candidate.textContent ?? "").trim();
    const isExplicitBadge = slot.includes("badge") || role === "status";
    const isNumericBadge = candidate.children.length === 0 && /^\d{1,4}\+?$/.test(text);
    if (isExplicitBadge || isNumericBadge) {
      stamped += stamp(candidate, "av-chat-drawer-badge");
    }
  }
  return stamped;
}

const LIVE_BROADCAST_LINK_SELECTOR =
  'a[href^="/i/broadcasts/"], a[href^="/i/spaces/"], a[href^="https://x.com/i/broadcasts/"], a[href^="https://x.com/i/spaces/"]';

function adaptLiveBroadcastBar(main: Element): number {
  let stamped = 0;
  for (const link of Array.from(main.querySelectorAll(LIVE_BROADCAST_LINK_SELECTOR))) {
    if (link.closest('article, [data-testid="tweet"]')) continue;
    let best: Element | null = null;
    for (let cur = link.parentElement; cur && cur !== main; cur = cur.parentElement) {
      if (cur.querySelector('article, [data-testid="tweet"], [role="tablist"], [data-composer], ul')) {
        break;
      }
      if (cur.matches(`[role="region"], section, [role="list"], [data-slot], ${TIMELINE_ROW_SELECTOR}`)) {
        best = cur;
      }
    }
    if (best) {
      stamped += stamp(best, "LiveBroadcastBar");
    }
  }
  return stamped;
}

// ---------------------------------------------------------------------------------------------
// Posts

function collectPosts(scope: ParentNode, into: Set<Element>): void {
  if (scope instanceof Element) {
    const own = postOf(scope);
    const post = own ? enclosingPost(own) : null;
    if (post) into.add(post);
  }
  for (const like of Array.from(scope.querySelectorAll(LIKE_HOST))) {
    const post = postOfLike(like);
    if (post) into.add(post);
  }
}

function collectQuotes(scope: ParentNode, into: Set<Element>): void {
  if (scope instanceof Element) {
    const own = scope.closest(QUOTE_FRAME);
    if (own) into.add(own);
  }
  for (const frame of Array.from(scope.querySelectorAll(QUOTE_FRAME))) into.add(frame);
}

/** The post `<article>` that owns this like control, or null when it isn't an engagement row. */
function postOfLike(like: Element): Element | null {
  const row = like.closest('[role="group"]');
  const article = row ? postOf(row) : null;
  return article && !article.closest(QUOTE_FRAME) ? article : null;
}

/** Walks out of a nested `<article>` (a quote) to the post that owns an engagement row. */
function enclosingPost(article: Element): Element | null {
  let current: Element | null = article;
  while (current) {
    if (current.matches(LEGACY_POST)) return current;
    const row = toolbarOf(current);
    if (row) return current;
    current = current.parentElement ? postOf(current.parentElement) : null;
  }
  return null;
}

/** The engagement row that belongs to `article` itself, not to an article nested inside it. */
function toolbarOf(article: Element): Element | null {
  for (const like of Array.from(article.querySelectorAll(LIKE_HOST))) {
    const group = like.closest('[role="group"]');
    if (group && postOf(group) === article) return group;
  }
  return null;
}

function adaptPost(article: Element): number {
  let stamped = stamp(article, "tweet");
  const toolbar = toolbarOf(article);
  stamped += stamp(article.closest(TIMELINE_ROW_SELECTOR), "cellInnerDiv");
  // The engagement row keeps its own markup: the legacy `toolBar` id named the composer's row.
  if (toolbar) stamped += adaptToolbar(toolbar);
  stamped += markPart(postPermalink(article), "time");
  stamped += stamp(postText(article), "tweetText");
  const author = postAuthor(article);
  stamped += stamp(author, "User-Name");
  stamped += stamp(postPart(article, "social"), "socialContext");
  stamped += stamp(postPart(article, "promoted"), "placementTracking");
  stamped += stamp(postCaret(article, toolbar), "caret");
  for (const avatar of ownedBy(article, "[data-post-avatar]")) stamped += stamp(avatar, "Tweet-User-Avatar");
  stamped += adaptMedia(article);
  stamped += adaptCards(article);
  stamped += stamp(pollCard(article, author), "cardPoll");
  // The note's own link is laid over the whole note and holds nothing. Links in text hold their words.
  const noteLink = ownedBy(article, NOTE_LINK).find((link) => link.childNodes.length === 0);
  stamped += stamp(noteLink?.parentElement, "birdwatch-pivot");
  return stamped;
}

function adaptQuote(frame: Element): number {
  let stamped = stamp(frame, "quoteTweet");
  const article = frame.querySelector("article");
  if (!article) return stamped;
  stamped += stamp(postText(article), "tweetText");
  stamped += stamp(postAuthor(article), "User-Name");
  stamped += adaptMedia(article);
  return stamped;
}

function adaptToolbar(toolbar: Element): number {
  let stamped = 0;
  for (const host of Array.from(toolbar.querySelectorAll(`[${ACTION_ATTRIBUTE}]`))) {
    const action = host.getAttribute(ACTION_ATTRIBUTE) ?? "";
    const button = host.matches("button") ? host : host.querySelector("button");
    if (!button) continue;
    const id = engagementTestId(action, button.getAttribute("aria-pressed") === "true");
    if (id) stamped += stamp(button, id);
  }
  for (const count of Array.from(toolbar.querySelectorAll(".x-engagement-pill > span"))) {
    stamped += stamp(count, "app-text-transition-container");
  }
  return stamped;
}

function engagementTestId(action: string, pressed: boolean): string | null {
  switch (action) {
    case "reply":
      return "reply";
    case "retweet":
      return pressed ? "unretweet" : "retweet";
    case "like":
      return pressed ? "unlike" : "like";
    case "bookmark":
      return pressed ? "removeBookmark" : "bookmark";
    default:
      return null;
  }
}

/** The post body: the `-text` part's language container, else the first owned `div[lang]`. */
function postText(article: Element): Element | null {
  const part = postPart(article, "text");
  if (part) return part.closest("div[lang]") ?? part.parentElement ?? part;
  for (const candidate of ownedBy(article, "div[lang]")) {
    if (candidate.closest('a, [role="group"], [data-testid="card.wrapper"]')) continue;
    return candidate;
  }
  return null;
}

/**
 * The name block. Timeline and quote headers keep name, handle and time together in one
 * middot group, which is what the legacy `User-Name` held; the focal post keeps its time apart, so
 * there the hover-card anchor around name and handle is the block.
 */
function postAuthor(article: Element): Element | null {
  const part = postPart(article, "author");
  const anchor = part?.closest("[data-anchor-to-hovered-child]") ?? ownedBy(article, "[data-anchor-to-hovered-child]")[0] ?? null;
  const start = anchor ?? part;
  if (!start) return null;
  const group = start.closest(".x-middot-group");
  if (group && postOf(group) === article) return group;
  return start;
}

/** The post's "More" menu trigger: the menu button outside the engagement row and attachments. */
function postCaret(article: Element, toolbar: Element | null): Element | null {
  for (const trigger of ownedBy(article, MENU_TRIGGER)) {
    if (toolbar?.contains(trigger)) continue;
    if (trigger.closest(`[${ACTION_ATTRIBUTE}], ${QUOTE_FRAME}, [data-press-control]`)) continue;
    const attachments = postPart(article, "attachments");
    if (attachments?.contains(trigger)) continue;
    return trigger;
  }
  return null;
}

function adaptMedia(article: Element): number {
  let stamped = 0;
  for (const link of ownedBy(article, 'a[href*="/photo/"]')) {
    if (!link.querySelector('img[src*="pbs.twimg.com/"]')) continue;
    stamped += stamp(link, "tweetPhoto");
  }
  for (const video of ownedBy(article, "video")) {
    const component = video.parentElement;
    stamped += stamp(component, "videoComponent");
    const player = video.closest('[data-press-control][role="group"]') ?? component?.parentElement ?? null;
    if (player && player !== component) stamped += stamp(player, "videoPlayer");
  }
  return stamped;
}

/** Link previews and X Articles. Quoted posts never show either on the rewritten client. */
function adaptCards(article: Element): number {
  let stamped = 0;
  for (const link of ownedBy(article, 'a[target="_blank"]')) {
    if (!link.querySelector(":scope > div")) continue;
    // The picture comes first and the words last. Under data saver the picture is a labelled button.
    // The site's name and the description around the title are in the secondary color.
    const title = Array.from(link.lastElementChild?.querySelectorAll('*:not([class~="text-secondary"])') ?? [])
      .find((line) => line.textContent?.trim());
    if (!title) continue;
    stamped += stamp(link, "card.wrapper") + stamp(title, "article-title");
  }
  for (const link of ownedBy(article, 'a[class~="group/article-card"]')) {
    stamped += stamp(link, "article") + stamp(link.querySelector('[class~="font-article"]'), "article-title");
  }
  return stamped;
}

/** The block that holds a poll's choices and, after them, its vote count. */
function pollCard(article: Element, author: Element | null): Element | null {
  const choice = ownedBy(article, POLL_CHOICE_SELECTOR)[0];
  if (!choice) return null;
  for (let block = choice.parentElement; block && block !== article && !block.contains(author); block = block.parentElement) {
    if (block.querySelector(".x-middot-group")) return block;
  }
  return choice.closest('[role="list"], [role="radiogroup"]') ?? choice.parentElement;
}

// ---------------------------------------------------------------------------------------------
// Helpers

/** `div[role="article"][aria-labelledby]` around a timeline post, or null on a focal post. */
function postWrapper(post: Element): Element | null {
  const wrapper = post.parentElement?.closest('[aria-labelledby][data-href], [role="article"][aria-labelledby]');
  return wrapper && wrapper.querySelector("article") === post ? wrapper : null;
}

/** A named part from the wrapper's `aria-labelledby`, resolved inside the post. */
export function postPart(post: Element, name: string): Element | null {
  const wrapper = postWrapper(post) ?? (post.hasAttribute("aria-labelledby") ? post : null);
  const ids = wrapper?.getAttribute("aria-labelledby")?.split(/\s+/) ?? [];
  const id = ids.find((token) => token.endsWith(`-${name}`));
  if (!id || !wrapper) return null;
  const direct = wrapper.ownerDocument?.getElementById(id);
  if (direct && wrapper.contains(direct)) return direct;
  for (const element of Array.from(wrapper.querySelectorAll("[id]"))) {
    if (element.id === id) return element;
  }
  return null;
}

/**
 * Descendants of `article` matching `selector` that belong to it rather than to a quoted post.
 * A quote frame's overlay link sits outside the quote's own `<article>`, so ownership is also
 * refused for anything inside a frame the article itself isn't in.
 */
function ownedBy(article: Element, selector: string): Element[] {
  return Array.from(article.querySelectorAll(selector)).filter((element) => {
    if (postOf(element) !== article) return false;
    const frame = element.closest(QUOTE_FRAME);
    return !frame || frame.contains(article);
  });
}

function stamp(element: Element | null | undefined, testId: string): number {
  if (!element) return 0;
  const current = element.getAttribute("data-testid");
  const mine = element.getAttribute(X_DOM_STAMP_ATTRIBUTE);
  if (current === testId && mine === testId) return 0;
  if (current !== null && mine === null) return 0;
  element.setAttribute("data-testid", testId);
  element.setAttribute(X_DOM_STAMP_ATTRIBUTE, testId);
  return 1;
}

/** Marks a part on an element X didn't label (see `X_DOM_PART_ATTRIBUTE`). Never on X's own `<time>`. */
function markPart(element: Element | null | undefined, part: string): number {
  if (!element || element.querySelector("time") || element.getAttribute(X_DOM_PART_ATTRIBUTE) === part) return 0;
  element.setAttribute(X_DOM_PART_ATTRIBUTE, part);
  return 1;
}

const STATUS_HREF = /\/[A-Za-z0-9_]{1,15}\/status\/\d+\/?$/;

function samePath(href: string | null, target: string): boolean {
  if (!href) return false;
  return pathOf(href) === pathOf(target);
}

const X_HOSTS = new Set(["x.com", "twitter.com", "mobile.x.com", "mobile.twitter.com"]);

function parseNavHref(href: string | null): { host: string; path: string; sameOrigin: boolean } | null {
  if (!href) return null;
  const trimmed = href.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    const path = pathOf(trimmed);
    return path ? { host: "x.com", path, sameOrigin: true } : null;
  }
  try {
    const url = new URL(trimmed, "https://x.com");
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    const host = url.hostname.toLowerCase();
    const path = url.pathname.replace(/\/+$/, "") || "/";
    return { host, path, sameOrigin: X_HOSTS.has(host) };
  } catch {
    return null;
  }
}

const SAFE_RELATIVE_PATH = /^\/(?:[A-Za-z0-9_~:@!$&'()*+,;=-]+(?:\/[A-Za-z0-9_~:@!$&'()*+,;=-]+)*)?\/?(?:[?#].*)?$/;

function pathOf(href: string | null): string | null {
  if (!href) return null;
  // Fast path for strictly safe root-relative ASCII paths (no dots, percent-encoding, control
  // chars, whitespace, or backslashes) matching `new URL(href, "https://x.com").pathname`.
  if (SAFE_RELATIVE_PATH.test(href)) {
    const q = href.indexOf("?");
    const h = href.indexOf("#");
    const end = q === -1 ? h : h === -1 ? q : Math.min(q, h);
    const raw = end === -1 ? href : href.slice(0, end);
    return raw.replace(/\/+$/, "") || "/";
  }
  try {
    return new URL(href, "https://x.com").pathname.replace(/\/+$/, "") || "/";
  } catch {
    return null;
  }
}

function ownerDocument(root: ParentNode): Document | null {
  if (root instanceof Document) return root;
  return (root as Node).ownerDocument ?? null;
}

function isParentNode(node: Node): node is Element | Document | DocumentFragment {
  return node.nodeType === 1 || node.nodeType === 9 || node.nodeType === 11;
}
