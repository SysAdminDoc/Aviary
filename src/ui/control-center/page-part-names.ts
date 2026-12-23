import type { RouteSurface } from "../../platform/route.ts";

/**
 * What the selector health rows call each part of X and each feature that leans on it.
 *
 * `selectors.ts` keys both by an internal name that tests and the copied report rely on, so those
 * stay as they are and only the panel shows these.
 */
export const PAGE_PART_NAMES: Record<string, string> = {
  "App root": "Page root",
  "Author name": "Author name",
  Composer: "Composer",
  "Engagement counts": "Engagement counts",
  Grok: "Grok",
  "Home tab link": "Home tab",
  "Media photo": "Photo",
  Navigation: "Navigation",
  "News sidebar": "News",
  "Post actions": "Post buttons",
  "Primary column": "Main column",
  "Profile photo grid": "Profile photo grid",
  "Promoted placement": "Ad",
  "Search box": "Search box",
  Sidebar: "Sidebar",
  "Timeline cell": "Timeline row",
  Trends: "Trends",
  Tweet: "Post",
  "Tweet text": "Post text",
  Video: "Video",
  "Video component": "Video player",
  "Videos plain tweet entries": "Posts in the Videos feed",
  "Who to follow": "Who to follow"
};

export const AFFECTED_FEATURE_NAMES: Record<string, string> = {
  "Account notes, colors, handle rules": "Account notes, colors and handle rules",
  "Ad contract observations": "Ad marker checks",
  "Ad protection": "Ad protection",
  "Boot and timeline scope": "Startup and timeline",
  "Composer and crosspost": "Composer tools and crossposting",
  "Filtering and export": "Filters and export",
  "Filtering, hidden posts, thread recommendations": "Filters, hidden posts and thread recommendations",
  "Grok declutter": "Hide Grok",
  "Hide engagement counts": "Hide engagement counts",
  "Hide follow suggestions": "Hide follow suggestions",
  "Hide trends": "Hide trends",
  "Layout declutter": "Page cleanup",
  "Media buttons, AI menu, composer snippets": "Download buttons, AI button and snippets",
  "Media controls": "Download buttons",
  "Navigation declutter, open Following first": "Menu cleanup and Following first",
  "Sidebar declutter": "Sidebar cleanup",
  "Video playback preferences": "Video playback"
};

export const ROUTE_NAMES: Record<RouteSurface, string> = {
  home: "Home",
  status: "Post",
  profile: "Profile",
  notifications: "Notifications",
  messages: "Messages",
  settings: "Settings",
  search: "Search",
  grok: "Grok",
  unknown: "Another page"
};
