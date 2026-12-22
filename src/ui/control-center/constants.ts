import type {
  EngagementMetric,
  FilterAction,
  FilterMediaKey,
  FilterReasonMode,
  FilterSurface,
  MediaLayout
} from "../../platform/settings.ts";

export const MEDIA_LAYOUT_OPTIONS: Array<[MediaLayout, string]> = [
  ["default", "Default grid"],
  ["stacked", "Stacked"],
  ["grid", "Strict grid"]
];

export const FILTER_ACTION_OPTIONS: Array<[FilterAction, string]> = [
  ["off", "Off"],
  ["hide", "Hide"],
  ["dim", "Dim"]
];

export const ENGAGEMENT_METRIC_OPTIONS: Array<[EngagementMetric, string]> = [
  ["replies", "Replies"],
  ["reposts", "Reposts"],
  ["likes", "Likes"]
];

export const FILTER_REASON_OPTIONS: Array<[FilterReasonMode, string]> = [
  ["off", "Say nothing"],
  ["dimmed", "On dimmed posts"],
  ["all", "On dimmed and hidden posts"]
];

export const FILTER_SURFACE_LABELS: Record<FilterSurface, string> = {
  home: "Home",
  status: "Post",
  profile: "Profile",
  search: "Search",
  notifications: "Notifications",
  messages: "Messages"
};

export const FILTER_MEDIA_COPY: Record<FilterMediaKey, { label: string; rowLabel: string }> = {
  photo: { label: "Photos", rowLabel: "Hide posts with photos" },
  video: { label: "Videos", rowLabel: "Hide posts with videos" },
  gif: { label: "GIFs", rowLabel: "Hide posts with GIFs" }
};

/** Every X navigation entry Aviary knows how to hide, in the order X lists them. */
export const HIDE_NAV_ITEMS = [
  ["home", "Home"],
  ["explore", "Explore"],
  ["notifications", "Notifications"],
  ["follow", "Follow"],
  ["chat", "Chat"],
  ["messages", "Messages"],
  ["grok", "Grok"],
  ["history", "History"],
  ["studio", "Creator Studio"],
  ["money", "X Money"],
  ["calls", "X Calls"],
  ["articles", "Articles"],
  ["premium", "Premium"],
  ["profile", "Profile"],
  ["more", "More"],
  ["account-switcher", "Account switcher"]
] as const;
export type NavItemId = (typeof HIDE_NAV_ITEMS)[number][0];
