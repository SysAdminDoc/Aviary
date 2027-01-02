import type { FeatureContext, FeatureModule } from "../registry.ts";
import type { RouteState } from "../../platform/route.ts";
import { handleFromProfileHref, normalizeHandle } from "../../platform/handles.ts";
import { UI_FONT_STACK } from "../../platform/ui-font.ts";
import { ft } from "../core/feature-i18n.ts";
import { getCheckpointStore } from "../export/export-feature.ts";
import type { ExportRecord } from "../export/types.ts";
import { getBookmarks } from "./bookmarks-feature.ts";
import type { BookmarkRecord } from "./bookmarks.ts";
import { accountFilterQuery } from "./query-model.ts";

/**
 * Opt-in local "From your library" profile indicator.
 *
 * Reads only local IndexedDB / archive records already held in this browser (never requests X)
 * and jumps into the Control Center Library using an exact lexical `account:<handle>` filter.
 */

const FEATURE_ID = "library.profileContext";
const STYLE_ID = "av-profile-context";
const INDICATOR_ATTR = "data-av-profile-library";
const LIBRARY_SEARCH_ROW_LABEL = "Search all local collections";

export interface LocalProfileLibrarySources {
  records?: readonly ExportRecord[];
  bookmarks?: readonly BookmarkRecord[];
}

export function profileHandleFromRoute(route: RouteState): string | null {
  if (route.surface !== "profile") return null;
  return handleFromProfileHref(route.path, { lowercase: true });
}

/**
 * Counts distinct locally stored posts (captured or archive-imported) and bookmarks authored by
 * `handle`. Mentions of `@handle` in posts authored by other accounts are excluded.
 */
export function countLocalLibraryItemsForHandle(
  handle: string,
  sources: LocalProfileLibrarySources
): number {
  const target = normalizeHandle(handle);
  if (!target) return 0;

  const seenTweetIds = new Set<string>();
  let unkeyedCount = 0;

  for (const record of sources.records ?? []) {
    if (normalizeHandle(record.handle) !== target) continue;
    const tweetId = typeof record.tweetId === "string" ? record.tweetId.trim() : "";
    if (tweetId) {
      seenTweetIds.add(tweetId);
    } else {
      unkeyedCount += 1;
    }
  }

  for (const bookmark of sources.bookmarks ?? []) {
    if (normalizeHandle(bookmark.handle) !== target) continue;
    const tweetId = typeof bookmark.tweetId === "string" ? bookmark.tweetId.trim() : "";
    if (tweetId) {
      seenTweetIds.add(tweetId);
    } else {
      unkeyedCount += 1;
    }
  }

  return seenTweetIds.size + unkeyedCount;
}

let activeHandle: string | null = null;
let activeCount = 0;
let activeContext: FeatureContext | undefined;

export const profileContextFeature: FeatureModule = {
  id: FEATURE_ID,
  title: "Profile library indicator",
  category: "core",

  init(ctx) {
    reconcile(ctx);
  },

  apply(ctx) {
    reconcile(ctx);
  },

  destroy(ctx) {
    clearIndicator();
    ctx.diagnostics.info("Profile library indicator destroyed");
  },

  getStatus() {
    if (!activeHandle || activeCount === 0) {
      return { ok: true, message: "Profile library indicator idle" };
    }
    return {
      ok: true,
      message: `Profile library indicator on @${activeHandle} (${activeCount})`
    };
  }
};

function formatTemplate(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_match, key: string) =>
    key in values ? String(values[key]) : `{${key}}`
  );
}

function findProfileAnchor(): { element: Element; mode: "after" | "prepend" } | null {
  const scope =
    document.querySelector('[data-testid="primaryColumn"]') ??
    document.querySelector("main") ??
    document;

  const userName = scope.querySelector('[data-testid="UserName"]');
  if (userName && userName.closest('article[data-testid="tweet"]') === null && userName.parentElement) {
    return { element: userName, mode: "after" };
  }

  const headerItems = scope.querySelector('[data-testid="UserProfileHeader_Items"]');
  if (
    headerItems &&
    headerItems.closest('article[data-testid="tweet"]') === null &&
    headerItems.parentElement
  ) {
    return { element: headerItems, mode: "after" };
  }

  if (scope instanceof Element) {
    for (const heading of Array.from(scope.querySelectorAll("h1, h2"))) {
      if (heading.closest('article[data-testid="tweet"]') === null && heading.parentElement) {
        return { element: heading, mode: "after" };
      }
    }
    return { element: scope, mode: "prepend" };
  }
  return null;
}

function reconcile(ctx: FeatureContext): void {
  if (!ctx.settings.links.profileLibraryIndicator) {
    clearIndicator();
    return;
  }

  const handle = profileHandleFromRoute(ctx.route);
  if (!handle) {
    clearIndicator();
    return;
  }

  const count = countLocalLibraryItemsForHandle(handle, {
    records: getCheckpointStore()?.allRecords() ?? [],
    bookmarks: getBookmarks()
  });
  if (count <= 0) {
    clearIndicator();
    return;
  }

  const anchor = findProfileAnchor();
  if (!anchor) {
    clearIndicator();
    return;
  }

  ensureStyle();
  activeContext = ctx;
  activeHandle = handle;
  activeCount = count;

  const visibleLabel = formatTemplate(ft(ctx, "From your library ({count})"), { count });
  const ariaLabel = count === 1
    ? formatTemplate(ft(ctx, "Open 1 saved item from @{handle} in your library"), { handle })
    : formatTemplate(ft(ctx, "Open {count} saved items from @{handle} in your library"), { count, handle });

  let button = document.querySelector<HTMLButtonElement>(`button[${INDICATOR_ATTR}]`);
  if (!button) {
    button = document.createElement("button");
    button.type = "button";
    button.className = "av-profile-library-button";
    button.setAttribute("data-av-ui", "1");
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const targetHandle = button?.getAttribute(INDICATOR_ATTR);
      const query = targetHandle ? accountFilterQuery(targetHandle) : null;
      if (!query) return;
      void activeContext?.loadControlCenter?.({
        section: "library",
        row: LIBRARY_SEARCH_ROW_LABEL,
        libraryQuery: query
      });
    });
  }

  button.setAttribute(INDICATOR_ATTR, handle);
  button.dataset.avCount = String(count);
  if (button.textContent !== visibleLabel) {
    button.textContent = visibleLabel;
  }
  if (button.getAttribute("aria-label") !== ariaLabel) {
    button.setAttribute("aria-label", ariaLabel);
  }

  if (anchor.mode === "after") {
    if (anchor.element.nextElementSibling !== button) {
      anchor.element.insertAdjacentElement("afterend", button);
    }
  } else if (anchor.element.firstElementChild !== button) {
    anchor.element.prepend(button);
  }
}

function clearIndicator(): void {
  activeHandle = null;
  activeCount = 0;
  activeContext = undefined;
  document.getElementById(STYLE_ID)?.remove();
  for (const node of Array.from(document.querySelectorAll(`[${INDICATOR_ATTR}]`))) {
    node.remove();
  }
}

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
.av-profile-library-button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 8px 0 4px;
  padding: 5px 12px;
  border-radius: 999px;
  border: 1px solid var(--av-border, rgba(113, 118, 123, 0.45));
  background: var(--av-surface-elevated, rgba(29, 155, 240, 0.12));
  color: var(--av-text, inherit);
  font-family: ${UI_FONT_STACK};
  font-size: 13px;
  font-weight: 600;
  line-height: 1.3;
  cursor: pointer;
}
.av-profile-library-button:hover {
  border-color: var(--av-accent, rgb(29, 155, 240));
}
.av-profile-library-button:focus-visible {
  outline: 2px solid var(--av-accent, rgb(29, 155, 240));
  outline-offset: 2px;
}
`;
  (document.head ?? document.documentElement).append(style);
}
