import { readerLocale } from "./i18n-locales.ts";

export const SETTINGS_KEY = "aviary.settings.v1";

/**
 * The shape version of the persisted settings payload.
 *
 * `SETTINGS_KEY` names a storage slot, not a schema: for six releases the only thing standing
 * between an old payload and the current code was `normalizeSettings`, which silently replaces
 * anything it does not recognise with a default. That is correct for a stray key and wrong for a
 * rename — a value that moved would be read as absent and quietly reset.
 *
 * Bump this when a change cannot be expressed by normalization alone (a renamed or split key, a
 * changed unit, a value whose meaning inverted) and add the matching step to `SETTINGS_MIGRATIONS`.
 * Adding a new key with a default needs no bump; the normalizer already handles it.
 */
export const SETTINGS_SCHEMA_VERSION = 3;

type SettingsRecord = Record<string, unknown>;

/**
 * The one place a provider budget ceiling is written down. `normalizeSettings` clamps to these, the
 * v1 -> v2 migration maps a stored `0` onto them, and the Control Center caps its inputs with them —
 * three readers that have to agree, so they read the same constant instead of repeating the number.
 */
export const INTEGRATION_BUDGET_CEILINGS = {
  ai: { maxRequestBytes: 5_000_000, dailyRequestBytes: 100_000_000 },
  semanticSearch: { maxRecordBytes: 5_000_000, dailyRecordBytes: 100_000_000 }
} as const;

/**
 * Ordered upgrade steps. Key `n` migrates a payload written at version `n` to version `n + 1`.
 * Steps run in sequence, so each only has to understand the shape immediately before it.
 */
export const SETTINGS_MIGRATIONS: Record<number, (record: SettingsRecord) => SettingsRecord> = {
  /**
   * v1 read a provider budget of `0` as "no bound" — the panel said so — which made the one value
   * a worried user is most likely to type on a spending control the one value that removed the
   * bound. v2 reads `0` as zero and blocks, so the meaning of an existing stored `0` inverted and
   * normalization alone cannot carry it: it would silently turn "unlimited" into "blocked".
   *
   * Anyone holding `0` chose no ceiling, so map it to the ceiling the schema already enforces.
   * That keeps their intent, costs them nothing they could reach before, and leaves `0` free to
   * mean what it says.
   */
  1: (record) => {
    const next = { ...record };
    const integrations = asRecord(next.integrations);
    if (Object.keys(integrations).length === 0) {
      return next;
    }
    const migrated: SettingsRecord = { ...integrations };
    for (const [group, fields] of Object.entries(INTEGRATION_BUDGET_CEILINGS)) {
      const block = asRecord(migrated[group]);
      if (Object.keys(block).length === 0) {
        continue;
      }
      const updated: SettingsRecord = { ...block };
      for (const [field, ceiling] of Object.entries(fields)) {
        if (updated[field] === 0) {
          updated[field] = ceiling;
        }
      }
      migrated[group] = updated;
    }
    next.integrations = migrated;
    return next;
  },
  /**
   * v3 makes Aviary's authored desktop experience the install default.
   *
   * Older builds stored the previous defaults (`off` and `default`) in every profile, so changing
   * DEFAULT_SETTINGS alone would affect only brand-new storage. Carry those two legacy defaults to
   * Noir and Wide once. Any other chosen theme or width is preserved, and both controls remain
   * available after the migration.
   */
  2: (record) => {
    const next = { ...record };
    const appearance = asRecord(next.appearance);
    const migrated: SettingsRecord = { ...appearance };
    if (migrated.theme === undefined || migrated.theme === "off") migrated.theme = "noir";
    if (migrated.timelineWidth === undefined || migrated.timelineWidth === "default") {
      migrated.timelineWidth = "wide";
    }
    next.appearance = migrated;
    return next;
  }
};

export interface SettingsEnvelope {
  settings: AviarySettings;
  /** Version the payload was written at; `null` when it predates versioning or was absent. */
  fromVersion: number | null;
  /** True when the payload was written by a newer Aviary than this build understands. */
  fromFuture: boolean;
  /** Migration steps applied to reach the current version. */
  applied: number[];
  /**
   * The payload exactly as it was stored, kept only when {@link fromFuture}.
   *
   * The running build cannot represent what a newer schema added, so normalizing produces a
   * narrower object. Writing that back deleted every key the newer build owned. Holding the
   * original is what lets {@link mergeKnownSettings} put this build's values onto it instead.
   */
  future?: Record<string, unknown>;
}

export type ThemeId = "off" | "dim" | "lightsOut" | "graphite" | "plum" | "midnight" | "noir";

/** Stable page surfaces that accept a user-authored, local CSS override. */
export const CUSTOM_CSS_SCOPE_IDS = [
  "posts",
  "media",
  "navigation",
  "sidebar",
  "composer"
] as const;

export type CustomCssScopeId = (typeof CUSTOM_CSS_SCOPE_IDS)[number];
export type CustomCssRules = Record<CustomCssScopeId, string>;
export const CUSTOM_CSS_MAX_LENGTH = 12_000;

export const EMPTY_CUSTOM_CSS: CustomCssRules = {
  posts: "",
  media: "",
  navigation: "",
  sidebar: "",
  composer: ""
};
export type RateLimitMode = "conservative" | "balanced";
export type ReduceMotionMode = "system" | "always" | "never";
export type FilterAction = "off" | "hide" | "dim";

/**
 * A rule set kept as its own layer, beside the rules typed into the panel ("My rules", which stay
 * in `filter.rules`). Switching a set off stops only its rules, and importing a set with the same
 * name again replaces only its lines.
 */
export interface FilterRuleSet {
  /** Stable for a set's name, so a newer copy replaces it. */
  id: string;
  title: string;
  /** Where the set says it came from (its `# source:` line), or empty. Never fetched. */
  source: string;
  enabled: boolean;
  lines: string[];
}

/** How many imported rule sets can be kept at once. Each holds up to 100 lines, like My rules. */
export const FILTER_RULE_SET_LIMIT = 10;
/** How an opened post's replies are sorted. `default` leaves X's own order alone. */
export type ReplyOrder = "default" | "recent" | "likes";
export type MediaLayout = "default" | "stacked" | "grid";
export type VideoDownloadHeight = "best" | "1080" | "720";
export type MediaSidecarFormat = "off" | "text" | "json";
export type FilterSurface =
  | "home"
  | "status"
  | "profile"
  | "search"
  | "notifications"
  | "messages";

const THEME_IDS: ThemeId[] = ["off", "dim", "lightsOut", "graphite", "plum", "midnight", "noir"];
const RATE_LIMIT_MODES: RateLimitMode[] = ["conservative", "balanced"];
const REDUCE_MOTION_MODES: ReduceMotionMode[] = ["system", "always", "never"];
const FILTER_ACTIONS: FilterAction[] = ["off", "hide", "dim"];
const REPLY_ORDERS: ReplyOrder[] = ["default", "recent", "likes"];
export const FILTER_SURFACES: FilterSurface[] = [
  "home",
  "status",
  "profile",
  "search",
  "notifications",
  "messages"
];
const MEDIA_LAYOUTS: MediaLayout[] = ["default", "stacked", "grid"];
const VIDEO_DOWNLOAD_HEIGHTS: VideoDownloadHeight[] = ["best", "1080", "720"];
const MEDIA_SIDECAR_FORMATS: MediaSidecarFormat[] = ["off", "text", "json"];
export const COUNT_METRICS = ["replies", "reposts", "likes", "views"] as const;
export type CountMetric = (typeof COUNT_METRICS)[number];
export const FILTER_MEDIA_KEYS = ["photo", "video", "gif"] as const;

/** What a saved filter list holds. The panel says when a list goes past this instead of trimming it unseen. */
export const FILTER_LIST_LIMITS = {
  rules: { maxItems: 100, maxLength: 400 },
  keywordRules: { maxItems: 200, maxLength: 180 },
  regexRules: { maxItems: 100, maxLength: 240 },
  whitelist: { maxItems: 200, maxLength: 80 },
  snippets: { maxItems: 100, maxLength: 500 }
} as const;
export type FilterMediaKey = (typeof FILTER_MEDIA_KEYS)[number];

/**
 * The engagement counts X renders on every post. Each is read from its own button, never from the
 * action group's summary label: the summary omits every metric that is zero, so a post with no
 * replies has no "replies" entry to read at all.
 */
/**
 * How much a suppressed post says about why. "dimmed" names the reason on posts the reader can
 * still see, which costs no layout; "all" also turns a hidden post into a one-line strip carrying
 * its reason, which the reader can expand. "off" is the silent behaviour that shipped first.
 */
export const FILTER_REASON_MODES = ["off", "dimmed", "all"] as const;
export type FilterReasonMode = (typeof FILTER_REASON_MODES)[number];

export const ENGAGEMENT_METRICS = ["replies", "reposts", "likes"] as const;
export type EngagementMetric = (typeof ENGAGEMENT_METRICS)[number];

export function isFilterReasonMode(value: unknown): value is FilterReasonMode {
  return typeof value === "string" && (FILTER_REASON_MODES as readonly string[]).includes(value);
}

export function isEngagementMetric(value: unknown): value is EngagementMetric {
  return typeof value === "string" && (ENGAGEMENT_METRICS as readonly string[]).includes(value);
}
const EXPORT_FORMATS = ["json", "csv", "html", "markdown", "xlsx"] as const;
const BLOCKED_OBJECT_KEYS = new Set(["__proto__", "prototype", "constructor"]);

export interface IntegrationSettings {
  aria2: {
    enabled: boolean;
    endpoint: string;
    secret: string;
    minBytes: number;
  };
  ytDlp: {
    enabled: boolean;
    endpoint: string;
    secret: string;
  };
  bluesky: {
    enabled: boolean;
    service: string;
    handle: string;
    appPassword: string;
  };
  mastodon: {
    enabled: boolean;
    instance: string;
    token: string;
    visibility: "public" | "unlisted" | "private" | "direct";
  };
  ai: {
    enabled: boolean;
    provider: "anthropic" | "openai" | "openai-compatible";
    endpoint: string;
    apiKey: string;
    model: string;
    maxRequestBytes: number;
    dailyRequestBytes: number;
  };
  semanticSearch: {
    enabled: boolean;
    endpoint: string;
    apiKey: string;
    model: string;
    autoIndex: boolean;
    maxRecordBytes: number;
    dailyRecordBytes: number;
  };
  crosspost: {
    attachLastDownload: boolean;
  };
}

const AI_PROVIDERS: IntegrationSettings["ai"]["provider"][] = [
  "anthropic",
  "openai",
  "openai-compatible"
];
const MASTODON_VISIBILITIES: IntegrationSettings["mastodon"]["visibility"][] = [
  "public",
  "unlisted",
  "private",
  "direct"
];

/**
 * The hosts a post link may be copied to.
 *
 * A closed list rather than a free-text field: an arbitrary host would let a typo silently produce
 * a link to somewhere the user did not mean, and every one of these is a documented X front-end
 * that serves the same `/handle/status/id` path. `""` is X itself and is the default.
 */
export const COPY_LINK_HOSTS = [
  "",
  "fxtwitter.com",
  "vxtwitter.com",
  "fixupx.com",
  "xcancel.com"
] as const;

export type CopyLinkHost = (typeof COPY_LINK_HOSTS)[number];

export function isCopyLinkHost(value: unknown): value is CopyLinkHost {
  return typeof value === "string" && (COPY_LINK_HOSTS as readonly string[]).includes(value);
}

export interface AviarySettings {
  /** Shape version of this payload; see SETTINGS_SCHEMA_VERSION. */
  schemaVersion: number;
  appearance: {
    theme: ThemeId;
    denseMode: boolean;
    timelineWidth: "default" | "comfortable" | "wide";
    hideBorders: boolean;
    /** Repeats the view count X still sends with a post but stopped showing. */
    showViewCounts: boolean;
    /** "Follows you" or "Mutual" beside an author, from what X already sent. */
    relationshipBadges: boolean;
    hideCounts: boolean;
    /**
     * Which metrics "Hide engagement counts" applies to. Every metric defaults on, so an install
     * that had hideCounts before this existed keeps hiding exactly what it hid.
     * Bookmarks are absent deliberately: no capture shows a bookmark count element to scope to.
     */
    countMetrics: Record<CountMetric, boolean>;
    /** Strip X's unread "(3) " prefix from the browser tab title. */
    hideTitleBadge: boolean;
    /** Render post timestamps as an exact date/time instead of X's relative text. */
    absoluteTimestamps: boolean;
    /** Swap X's tab icon for Aviary's own mark. */
    replaceFavicon: boolean;
    restoreChirp: boolean;
    /** Local CSS overrides keyed by a stable page surface. Empty by default. */
    customCss: CustomCssRules;
  };
  layout: {
    hideNavItems: string[];
    hideRightSidebar: boolean;
    hideTrends: boolean;
    hideFollowSuggestions: boolean;
    hideHomeComposer: boolean;
    hideThreadRecommendations: boolean;
    hideGrok: boolean;
    hideMoneyNav: boolean;
    hideCallsNav: boolean;
    hideArticlesNav: boolean;
    hideAccountSwitcher: boolean;
    hideLiveBroadcastBar: boolean;
    hideChatDrawerBadge: boolean;
    /**
     * Suppress hover-only surfaces: X's profile cards, its visual tooltips, and any native
     * `title` bubble on a control. Click-opened menus and every accessible name are untouched,
     * because those are not hover-only and removing them would cost more than the noise does.
     */
    suppressHoverPreviews: boolean;
    writerMode: boolean;
    forceFollowing: boolean;
    /** Collapse the first tab in the Home strip after selecting Following. */
    hideForYouTab: boolean;
    /** Epoch ms until which For you stays locked off (0 when unlocked). */
    forYouLockUntil: number;
    /** Open a new search on X's Latest tab. A tab the reader picks afterwards stays. */
    searchLatest: boolean;
    /** Pick this order in X's own menu when a post is opened. */
    replyOrder: ReplyOrder;
    /** Open a profile's Media tab on photos where X opens it on videos. */
    mediaPhotos: boolean;
    /** Cover the reading column outside the window below. Local only; nothing is blocked. */
    focusMode: boolean;
    /** Start of the allowed reading window, "HH:MM" local time. */
    focusStart: string;
    /** End of the allowed reading window. An end before the start wraps midnight. */
    focusEnd: string;
    /**
     * Take the click target off the whole post and put it on the reply icon.
     *
     * X makes an entire row navigate, so a press on empty space, on the text, or a fraction off a
     * control opens a post nobody asked for. With this on, a press that is not on a control does
     * nothing, and the reply icon opens the post instead of the inline composer, which is where
     * replying happens anyway.
     */
    openFromReplyOnly: boolean;
    /** Stop extending the feed past this many posts. Zero leaves X's endless scroll alone. */
    timelineStopAfter: number;
    /** Click a post's own localized "Show more" control after scrolling settles. */
    autoExpandPostText: boolean;
    /** Switch a post X shows translated back to its author's words. */
    showOriginalText: boolean;
    /** Clamp tall post bodies in feeds via CSS with an inline expand toggle. */
    collapseLongPosts: boolean;
    /** Restore the same visible post after browser Back on a feed or conversation. */
    restoreTimelinePosition: boolean;
    /** Show a local position marker and "new since you last looked" separator. */
    readMarker: boolean;
    /** Feed surfaces where the local position marker is shown. */
    readMarkerSurfaces: FilterSurface[];
  };
  filter: {
    enabled: boolean;
    /** Opt-in post-chrome button that opens an inline quick-mute popover. */
    quickMuteAction: boolean;
    /** Field/operator/value rules, one expression per line. See features/filtering/rules.ts. */
    rules: string[];
    /** Imported rule sets, each switched on or off as a unit. */
    ruleSets: FilterRuleSet[];
    keywordRules: string[];
    regexRules: string[];
    premiumRule: FilterAction;
    blockedAccounts: FilterAction;
    /** Someone reposting their own post. Read in JS: the reposter's handle against the author's. */
    selfRepost: FilterAction;
    /** Every repost. Structural: the repost icon in the row above the post. */
    reposts: FilterAction;
    /** Someone quoting their own post. Read in JS: the quoted author's handle against the author's. */
    selfQuote: FilterAction;
    /** Posts that quote another post. Structural — see features/filtering/predicates.ts. */
    quotePosts: FilterAction;
    /** Posts X itself labels as made with AI. Never judged from the text or the picture. */
    aiMadePosts: FilterAction;
    /**
     * Drop replies whose contribution is a picture, on a conversation route only.
     *
     * Separate from `mediaTypes` because that one is per-surface: pointing it at the conversation
     * route hides the post being read along with the memes under it. This leaves the post and its
     * parent chain alone and takes only what comes after them.
     */
    hideMediaReplies: boolean;
    /** Hide posts authored by @grok (case-insensitive) on every filtered surface. */
    hideGrokReplies: boolean;
    /** On an account's own profile, a rule that only names that account doesn't hide its posts. */
    ownPostsOnProfile: boolean;
    /** Whether a suppressed post names what caught it. */
    showReason: FilterReasonMode;
    /** Posts under `engagementMin` on `engagementMetric`. Off unless the minimum is above zero. */
    engagementRule: FilterAction;
    engagementMetric: EngagementMetric;
    engagementMin: number;
    whitelist: string[];
    mediaTypes: Record<string, boolean>;
    surfaces: FilterSurface[];
    /** Fade posts that have already scrolled past once. Stores post ids only. */
    dimSeenPosts: boolean;
    /** Surfaces where already-seen posts are dimmed when the master switch is on. */
    dimSeenSurfaces: FilterSurface[];
  };
  hidden: {
    enabled: boolean;
    buttons: boolean;
    surfaces: FilterSurface[];
    maxEntries: number;
  };
  media: {
    buttons: boolean;
    /** Add a post-level action that copies the best direct URL for each owned media asset. */
    copyMediaLinks: boolean;
    /** Add a post-level Card action that renders a local PNG card carrying alt text and media ownership. */
    postCardButton: boolean;
    /** Label photos posted without alt text "No description". Off by default. */
    altBadge: boolean;
    /** Right-clicking post media opens the browser's menu instead of X's. */
    browserContextMenu: boolean;
    preferOriginalImages: boolean;
    videoDownloadHeight: VideoDownloadHeight;
    /** Saves a GIF post as a GIF, made on this device from the MP4 X keeps. */
    convertGifs: boolean;
    inlineOriginalImages: boolean;
    filenameTemplate: string;
    downloadHistory: boolean;
    perceptualDedup: boolean;
    sidecarFormat: MediaSidecarFormat;
    /** Writes the author, post link and date into a saved JPEG or PNG as XMP. */
    embedMetadata: boolean;
    zipChunkSize: number;
    layout: MediaLayout;
    lastSaveFolder: string;
  };
  jobs: {
    concurrentDownloads: number;
    rateLimitMode: RateLimitMode;
  };
  export: {
    enabled: boolean;
    formats: Array<"json" | "csv" | "html" | "markdown" | "xlsx">;
    preserveRawPayloads: boolean;
    autoDiscoverQueryIds: boolean;
    captureMediaBytes: boolean;
    includeProtected: boolean;
    includeUnknown: boolean;
    /**
     * Warn before a capture would take the local library past this many bytes. `0` is off.
     *
     * A warning, never a deletion. A cap that quietly evicts is a cap that loses the one copy of
     * something, and this library is often the only copy; the cleanup preview is where removal is
     * chosen deliberately.
     */
    storageCapBytes: number;
    /**
     * Store captured images at this fraction of their pixel dimensions. `1` keeps the original.
     *
     * Applies to bytes captured from here on. Nothing already stored is touched by changing it,
     * and the reduction is written onto the record so a later export can say what was reduced
     * rather than presenting a downscaled image as the original.
     */
    captureImageScale: number;
    /** Store a video's poster frame instead of its bytes. Off keeps the video. */
    capturePosterFramesOnly: boolean;
    /** One message when the library has grown for a month with no backup. */
    backupReminder: boolean;
    /** Whether a library backup carries X's raw responses, which can be most of its size. */
    backupRawResponses: boolean;
  };
  links: {
    cleanShareButtons: boolean;
    expandTco: boolean;
    /**
     * Host a per-post "Copy link" control writes into the clipboard, or `""` for X's own.
     *
     * Copy-time rewriting rather than redirection, deliberately. Redirecting `x.com` navigation is
     * the shape of this feature that keeps breaking: logging in through the alternate host now sets
     * an `x.com` cookie, and the front-ends people redirected to have been architecturally dead
     * since X removed guest tokens. Rewriting only what the user asked to copy touches no
     * navigation, originates no request, and cannot break a session.
     */
    copyLinkHost: CopyLinkHost;
    /**
     * Show a local "From your library" jump-link on profile pages when IndexedDB or imported
     * archive data holds posts or bookmarks authored by that profile. Off by default; reads local
     * storage only.
     */
    profileLibraryIndicator: boolean;
  };
  performance: {
    pauseOffscreenVideo: boolean;
    /** Resume a video that X paused because the tab lost focus. */
    keepVideoPlaying: boolean;
    /** Loop videos instead of stopping at the end. */
    loopVideos: boolean;
    /**
     * Rewrite an HLS master playlist to its highest rendition when Aviary sees one.
     *
     * Whether X's player fetches such a playlist through a path this can reach is unverified —
     * a player fetching inside a worker bypasses the page agent entirely. The Media section
     * therefore reports how many playlists were actually rewritten rather than claiming an effect.
     */
    forceVideoQuality: boolean;
  };
  composer: {
    snippets: string[];
  };
  ai: {
    /**
     * The per-post AI button. Deliberately NOT gated on `integrations.ai.enabled`: the menu also
     * works with no provider at all (it copies the assembled prompt), and enabling an integration
     * turns `privacy.localOnly` off as a side effect.
     */
    commandMenu: boolean;
  };
  privacy: {
    localOnly: boolean;
    telemetry: false;
    blockAds: boolean;
    /**
     * The network half of ad protection: the page-world promoted-logger stub and the extension's
     * tab-scoped session request rule. Structural suppression stays on `blockAds` alone, so turning
     * this off keeps ads hidden while making Aviary stop refusing any request.
     */
    networkShield: boolean;
    blockAnalyticsBeacons: boolean;
    auditLog: boolean;
    /** The extension reads its latest version number from GitHub once a day. */
    updateCheck: boolean;
    /** The extension reads the list of features X has broken from GitHub once a day and keeps those off. */
    featureSwitch: boolean;
    /** `feature@version` rows the reader turned on anyway. */
    featureSwitchOverrides: string[];
  };
  accessibility: {
    reduceMotion: ReduceMotionMode;
    highContrast: boolean;
    /** Takes X's zoom limits out of the page so touch screens can enlarge it. */
    pinchZoom: boolean;
  };
  i18n: {
    locale: string;
  };
  diagnostics: {
    selectorHealth: boolean;
  };
  integrations: IntegrationSettings;
}

export const DEFAULT_SETTINGS: AviarySettings = {
  schemaVersion: SETTINGS_SCHEMA_VERSION,
  appearance: {
    theme: "noir",
    denseMode: false,
    timelineWidth: "wide",
    hideBorders: false,
    showViewCounts: false,
    relationshipBadges: false,
    hideCounts: false,
    countMetrics: { replies: true, reposts: true, likes: true, views: true },
    hideTitleBadge: false,
    absoluteTimestamps: false,
    replaceFavicon: false,
    restoreChirp: false,
    customCss: { ...EMPTY_CUSTOM_CSS }
  },
  layout: {
    hideNavItems: [],
    hideRightSidebar: false,
    hideTrends: false,
    hideFollowSuggestions: false,
    hideHomeComposer: false,
    hideThreadRecommendations: false,
    hideGrok: false,
    hideMoneyNav: false,
    hideCallsNav: false,
    hideArticlesNav: false,
    hideAccountSwitcher: false,
    hideLiveBroadcastBar: false,
    hideChatDrawerBadge: false,
    suppressHoverPreviews: false,
    writerMode: false,
    forceFollowing: false,
    hideForYouTab: false,
    forYouLockUntil: 0,
    searchLatest: false,
    replyOrder: "default",
    mediaPhotos: false,
    openFromReplyOnly: false,
    focusMode: false,
    focusStart: "09:00",
    focusEnd: "18:00",
    timelineStopAfter: 0,
    autoExpandPostText: false,
    showOriginalText: false,
    collapseLongPosts: false,
    restoreTimelinePosition: false,
    readMarker: true,
    readMarkerSurfaces: ["home", "status", "profile", "search", "notifications", "messages"]
  },
  filter: {
    enabled: false,
    quickMuteAction: false,
    rules: [],
    ruleSets: [],
    keywordRules: [],
    regexRules: [],
    premiumRule: "off",
    // "off" until something reads it. F032 needs an authenticated capture containing X's
    // blocked-account markup before a predicate can be written; until then a default of "hide"
    // is a filter the settings claim to apply and the engine never applies.
    blockedAccounts: "off",
    selfRepost: "off",
    reposts: "off",
    selfQuote: "off",
    quotePosts: "off",
    aiMadePosts: "off",
    hideMediaReplies: false,
    hideGrokReplies: false,
    ownPostsOnProfile: false,
    showReason: "dimmed",
    engagementRule: "off",
    engagementMetric: "likes",
    engagementMin: 0,
    whitelist: [],
    mediaTypes: { photo: false, video: false, gif: false },
    dimSeenPosts: false,
    dimSeenSurfaces: ["home", "status", "profile", "search", "notifications", "messages"],
    surfaces: ["home", "status", "profile", "search"]
  },
  hidden: {
    enabled: false,
    // True, but gated by `enabled` above: turning the feature on should give you the button that
    // operates it, not leave you hunting for a second switch.
    buttons: true,
    surfaces: ["home", "profile", "search", "notifications"],
    maxEntries: 5000
  },
  media: {
    buttons: true,
    copyMediaLinks: false,
    postCardButton: false,
    altBadge: false,
    browserContextMenu: false,
    preferOriginalImages: true,
    videoDownloadHeight: "best",
    convertGifs: false,
    inlineOriginalImages: false,
    filenameTemplate: "{handle}_{tweetId}_{index}",
    downloadHistory: true,
    perceptualDedup: false,
    sidecarFormat: "off",
    embedMetadata: false,
    zipChunkSize: 250,
    layout: "default",
    lastSaveFolder: ""
  },
  jobs: {
    concurrentDownloads: 3,
    rateLimitMode: "conservative"
  },
  export: {
    enabled: false,
    formats: ["json", "csv", "html"],
    preserveRawPayloads: false,
    autoDiscoverQueryIds: true,
    captureMediaBytes: false,
    includeProtected: false,
    includeUnknown: false,
    storageCapBytes: 0,
    captureImageScale: 1,
    capturePosterFramesOnly: false,
    backupReminder: true,
    backupRawResponses: true
  },
  links: {
    cleanShareButtons: false,
    expandTco: false,
    // X's own URL: the control is off until a host is chosen, and nothing is rewritten by default.
    copyLinkHost: "",
    profileLibraryIndicator: false
  },
  performance: {
    pauseOffscreenVideo: false,
    keepVideoPlaying: false,
    loopVideos: false,
    // Off by default: it rewrites the playlist X's player fetches, so it changes how video is
    // delivered rather than how it is displayed. New network-affecting capabilities opt in.
    forceVideoQuality: false
  },
  composer: {
    snippets: []
  },
  ai: {
    commandMenu: false
  },
  privacy: {
    localOnly: true,
    telemetry: false,
    // Ads are the one visible exception to Aviary's otherwise opt-in defaults. Native sponsored
    // records share X's timeline response, so the safe default is to collapse those placements
    // before paint and refuse only the separable promoted-content logging endpoint.
    blockAds: true,
    // On by default: it is the stronger protection, and it is what shipped. X began testing an
    // ad-blocker warning in July 2026 that appears to key on refused requests, so this exists to
    // be turned off without giving up ad hiding.
    networkShield: true,
    // Off by default. Aviary sends no telemetry of its own either way; this refuses X's, which
    // is a change to how the site behaves and is the user's call to make, not a default.
    blockAnalyticsBeacons: false,
    auditLog: true,
    updateCheck: false,
    featureSwitch: false,
    featureSwitchOverrides: []
  },
  accessibility: {
    reduceMotion: "system",
    highContrast: false,
    pinchZoom: false
  },
  i18n: {
    locale: "en"
  },
  diagnostics: {
    selectorHealth: true
  },
  integrations: {
    aria2: { enabled: false, endpoint: "", secret: "", minBytes: 50_000_000 },
    ytDlp: { enabled: false, endpoint: "http://127.0.0.1:8787", secret: "" },
    bluesky: { enabled: false, service: "https://bsky.social", handle: "", appPassword: "" },
    mastodon: { enabled: false, instance: "", token: "", visibility: "public" },
    ai: {
      enabled: false,
      provider: "anthropic",
      endpoint: "",
      apiKey: "",
      model: "",
      maxRequestBytes: 32_000,
      dailyRequestBytes: 1_000_000
    },
    semanticSearch: {
      enabled: false,
      endpoint: "",
      apiKey: "",
      model: "",
      autoIndex: false,
      maxRecordBytes: 20_000,
      dailyRecordBytes: 2_000_000
    },
    crosspost: { attachLastDownload: false }
  }
};

/**
 * Run the upgrade ladder over a raw persisted payload.
 *
 * A payload from a *newer* build is never downgraded: the original record is returned on `future`
 * and `fromFuture` is set, so the caller can merge this build's values onto it rather than writing
 * its narrower shape over settings it does not understand. Normalization still runs alongside,
 * because the running code needs valid values.
 */
/**
 * This build's settings written onto a payload from a newer one.
 *
 * Top-level groups this build knows are replaced wholesale, because it owns their shape. Anything
 * else in `future` is carried through untouched, including a group this build has never heard of
 * and the `schemaVersion` that describes it -- so opening a profile in an older Aviary and changing
 * one setting no longer deletes everything the newer schema added.
 */
export function mergeKnownSettings(
  future: Record<string, unknown>,
  settings: AviarySettings
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...future };
  const known = normalizeSettings(cloneSettings(settings)) as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(known)) {
    // The stored schemaVersion belongs to the newer build; overwriting it would claim this build
    // wrote the whole payload, and the next boot would then migrate a shape it never saw.
    if (key === "schemaVersion") continue;
    merged[key] = value;
  }
  return merged;
}

/** Returns only the current build's changed setting leaves, preserving unrelated tab edits. */
export function diffKnownSettings(
  before: AviarySettings,
  after: AviarySettings
): Record<string, unknown> {
  const patch = diffSettingValue(
    before as unknown as Record<string, unknown>,
    after as unknown as Record<string, unknown>
  );
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return {};
  delete (patch as Record<string, unknown>).schemaVersion;
  return patch as Record<string, unknown>;
}

/** Applies a settings patch without replacing sibling groups or fields a newer build owns. */
export function applyKnownSettingsPatch(
  target: unknown,
  patch: Record<string, unknown>
): Record<string, unknown> {
  const base = isPlainSettingsRecord(target) ? cloneSettingsRecord(target) : {};
  mergeSettingsPatch(base, patch);
  return base;
}

function diffSettingValue(before: unknown, after: unknown): unknown {
  if (Object.is(before, after)) return undefined;
  if (Array.isArray(before) && Array.isArray(after)) {
    if (before.length === after.length && before.every((entry, index) =>
      diffSettingValue(entry, after[index]) === undefined
    )) {
      return undefined;
    }
    return cloneSettingsValue(after);
  }
  if (isPlainSettingsRecord(before) && isPlainSettingsRecord(after)) {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(after)) {
      const changed = diffSettingValue(before[key], value);
      if (changed !== undefined) result[key] = changed;
    }
    return Object.keys(result).length > 0 ? result : undefined;
  }
  return cloneSettingsValue(after);
}

function mergeSettingsPatch(target: Record<string, unknown>, patch: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(patch)) {
    if (BLOCKED_OBJECT_KEYS.has(key)) continue;
    if (isPlainSettingsRecord(value) && isPlainSettingsRecord(target[key])) {
      const child = cloneSettingsRecord(target[key] as Record<string, unknown>);
      mergeSettingsPatch(child, value);
      target[key] = child;
    } else {
      target[key] = cloneSettingsValue(value);
    }
  }
}

function isPlainSettingsRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function cloneSettingsRecord(value: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (!BLOCKED_OBJECT_KEYS.has(key)) result[key] = cloneSettingsValue(entry);
  }
  return result;
}

function cloneSettingsValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(cloneSettingsValue);
  if (isPlainSettingsRecord(value)) return cloneSettingsRecord(value);
  return value;
}

export function readSettingsEnvelope(input: unknown): SettingsEnvelope {
  const raw = asRecord(input);
  const declared = typeof raw.schemaVersion === "number" && Number.isFinite(raw.schemaVersion)
    ? Math.floor(raw.schemaVersion)
    : null;
  if (declared !== null && declared > SETTINGS_SCHEMA_VERSION) {
    // Never migrate a shape this build has not seen. Normalize for runtime use, and hand the
    // original back so a later save does not have to throw away what it cannot represent.
    return {
      settings: normalizeSettings(raw),
      fromVersion: declared,
      fromFuture: true,
      applied: [],
      future: { ...raw }
    };
  }

  // An unversioned payload predates versioning, which is version 1's shape by definition. Defaulting
  // to SETTINGS_SCHEMA_VERSION read as "already current" and skipped every step the moment the
  // ladder gained one, which is exactly when an old payload most needs it.
  let working: SettingsRecord = { ...raw };
  let version = declared ?? 1;
  const applied: number[] = [];
  while (version < SETTINGS_SCHEMA_VERSION) {
    const step = SETTINGS_MIGRATIONS[version];
    if (!step) {
      // A gap in the ladder must not spin; normalization still produces usable settings.
      break;
    }
    working = step(working);
    applied.push(version);
    version += 1;
  }

  return {
    settings: normalizeSettings(working),
    fromVersion: declared,
    fromFuture: false,
    applied
  };
}

function normalizeCountMetrics(input: unknown): Record<CountMetric, boolean> {
  const record = asRecord(input);
  const result = {} as Record<CountMetric, boolean>;
  for (const metric of COUNT_METRICS) {
    result[metric] = booleanValue(record[metric], DEFAULT_SETTINGS.appearance.countMetrics[metric]);
  }
  return result;
}

/** An unreadable time falls back to the default rather than locking someone out of X. */
function timeValue(input: unknown, fallback: string): string {
  return typeof input === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(input.trim())
    ? input.trim()
    : fallback;
}

export function normalizeSettings(input: unknown): AviarySettings {
  const record = asRecord(input);
  const appearance = asRecord(record.appearance);
  const layout = asRecord(record.layout);
  const filter = asRecord(record.filter);
  const hidden = asRecord(record.hidden);
  const media = asRecord(record.media);
  const jobs = asRecord(record.jobs);
  const exportSettings = asRecord(record.export);
  const links = asRecord(record.links);
  const performance = asRecord(record.performance);
  const composer = asRecord(record.composer);
  const ai = asRecord(record.ai);
  const privacy = asRecord(record.privacy);
  const accessibility = asRecord(record.accessibility);
  const i18n = asRecord(record.i18n);
  const diagnostics = asRecord(record.diagnostics);
  const integrations = asRecord(record.integrations);
  const integrationsAria = asRecord(integrations.aria2);
  const integrationsYtDlp = asRecord(integrations.ytDlp);
  const integrationsBluesky = asRecord(integrations.bluesky);
  const integrationsMastodon = asRecord(integrations.mastodon);
  const integrationsAi = asRecord(integrations.ai);
  const integrationsSemantic = asRecord(integrations.semanticSearch);
  const integrationsCrosspost = asRecord(integrations.crosspost);

  // Local-only mode became a real gate in v1.8.0. Anyone who had already configured an
  // integration was, by enabling it, opting into those requests -- so honour that rather than
  // silently breaking a working setup on upgrade. New installs keep the local-only default,
  // because every integration ships disabled.
  const isLegacyUnversioned =
    typeof record.schemaVersion !== "number" || !Number.isFinite(record.schemaVersion) || record.schemaVersion < 2;
  const anyIntegrationEnabled = [
    integrationsAria,
    integrationsYtDlp,
    integrationsBluesky,
    integrationsMastodon,
    integrationsAi,
    integrationsSemantic
  ].some((entry) => entry.enabled === true);

  return {
    // Always stamped with this build's version, so the next read knows what it is looking at.
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    appearance: {
      theme: enumValue(appearance.theme, THEME_IDS, DEFAULT_SETTINGS.appearance.theme),
      denseMode: booleanValue(appearance.denseMode, DEFAULT_SETTINGS.appearance.denseMode),
      timelineWidth: enumValue(
        appearance.timelineWidth,
        ["default", "comfortable", "wide"],
        DEFAULT_SETTINGS.appearance.timelineWidth
      ),
      hideBorders: booleanValue(appearance.hideBorders, DEFAULT_SETTINGS.appearance.hideBorders),
      showViewCounts: booleanValue(appearance.showViewCounts, DEFAULT_SETTINGS.appearance.showViewCounts),
      relationshipBadges: booleanValue(appearance.relationshipBadges, DEFAULT_SETTINGS.appearance.relationshipBadges),
      hideCounts: booleanValue(appearance.hideCounts, DEFAULT_SETTINGS.appearance.hideCounts),
      countMetrics: normalizeCountMetrics(appearance.countMetrics),
      hideTitleBadge: booleanValue(
        appearance.hideTitleBadge,
        DEFAULT_SETTINGS.appearance.hideTitleBadge
      ),
      absoluteTimestamps: booleanValue(
        appearance.absoluteTimestamps,
        DEFAULT_SETTINGS.appearance.absoluteTimestamps
      ),
      replaceFavicon: booleanValue(
        appearance.replaceFavicon,
        DEFAULT_SETTINGS.appearance.replaceFavicon
      ),
      restoreChirp: booleanValue(appearance.restoreChirp, DEFAULT_SETTINGS.appearance.restoreChirp),
      customCss: normalizeCustomCss(appearance.customCss)
    },
    layout: {
      hideNavItems: stringArray(layout.hideNavItems, { maxItems: 24, maxLength: 48 }),
      hideRightSidebar: booleanValue(layout.hideRightSidebar, DEFAULT_SETTINGS.layout.hideRightSidebar),
      hideTrends: booleanValue(layout.hideTrends, DEFAULT_SETTINGS.layout.hideTrends),
      hideFollowSuggestions: booleanValue(
        layout.hideFollowSuggestions,
        DEFAULT_SETTINGS.layout.hideFollowSuggestions
      ),
      hideHomeComposer: booleanValue(layout.hideHomeComposer, DEFAULT_SETTINGS.layout.hideHomeComposer),
      hideThreadRecommendations: booleanValue(
        layout.hideThreadRecommendations,
        DEFAULT_SETTINGS.layout.hideThreadRecommendations
      ),
      hideGrok: booleanValue(layout.hideGrok, DEFAULT_SETTINGS.layout.hideGrok),
      hideMoneyNav: booleanValue(layout.hideMoneyNav, DEFAULT_SETTINGS.layout.hideMoneyNav),
      hideCallsNav: booleanValue(layout.hideCallsNav, DEFAULT_SETTINGS.layout.hideCallsNav),
      hideArticlesNav: booleanValue(layout.hideArticlesNav, DEFAULT_SETTINGS.layout.hideArticlesNav),
      hideAccountSwitcher: booleanValue(
        layout.hideAccountSwitcher,
        DEFAULT_SETTINGS.layout.hideAccountSwitcher
      ),
      hideLiveBroadcastBar: booleanValue(
        layout.hideLiveBroadcastBar,
        DEFAULT_SETTINGS.layout.hideLiveBroadcastBar
      ),
      hideChatDrawerBadge: booleanValue(
        layout.hideChatDrawerBadge,
        DEFAULT_SETTINGS.layout.hideChatDrawerBadge
      ),
      suppressHoverPreviews: booleanValue(
        layout.suppressHoverPreviews,
        DEFAULT_SETTINGS.layout.suppressHoverPreviews
      ),
      writerMode: booleanValue(layout.writerMode, DEFAULT_SETTINGS.layout.writerMode),
      forceFollowing: booleanValue(layout.forceFollowing, DEFAULT_SETTINGS.layout.forceFollowing),
      hideForYouTab: booleanValue(layout.hideForYouTab, DEFAULT_SETTINGS.layout.hideForYouTab),
      forYouLockUntil: integerValue(
        layout.forYouLockUntil,
        DEFAULT_SETTINGS.layout.forYouLockUntil,
        0,
        4_102_444_800_000
      ),
      searchLatest: booleanValue(layout.searchLatest, DEFAULT_SETTINGS.layout.searchLatest),
      replyOrder: enumValue(layout.replyOrder, REPLY_ORDERS, DEFAULT_SETTINGS.layout.replyOrder),
      mediaPhotos: booleanValue(layout.mediaPhotos, DEFAULT_SETTINGS.layout.mediaPhotos),
      openFromReplyOnly: booleanValue(
        layout.openFromReplyOnly,
        DEFAULT_SETTINGS.layout.openFromReplyOnly
      ),
      focusMode: booleanValue(layout.focusMode, DEFAULT_SETTINGS.layout.focusMode),
      focusStart: timeValue(layout.focusStart, DEFAULT_SETTINGS.layout.focusStart),
      focusEnd: timeValue(layout.focusEnd, DEFAULT_SETTINGS.layout.focusEnd),
      timelineStopAfter: integerValue(
        layout.timelineStopAfter,
        DEFAULT_SETTINGS.layout.timelineStopAfter,
        0,
        1000
      ),
      autoExpandPostText: booleanValue(
        layout.autoExpandPostText,
        DEFAULT_SETTINGS.layout.autoExpandPostText
      ),
      showOriginalText: booleanValue(layout.showOriginalText, DEFAULT_SETTINGS.layout.showOriginalText),
      collapseLongPosts: booleanValue(
        layout.collapseLongPosts,
        DEFAULT_SETTINGS.layout.collapseLongPosts
      ),
      restoreTimelinePosition: booleanValue(
        layout.restoreTimelinePosition,
        DEFAULT_SETTINGS.layout.restoreTimelinePosition
      ),
      readMarker: booleanValue(layout.readMarker, DEFAULT_SETTINGS.layout.readMarker),
      readMarkerSurfaces: surfaceArray(
        layout.readMarkerSurfaces,
        DEFAULT_SETTINGS.layout.readMarkerSurfaces,
        true
      )
    },
    filter: {
      enabled: booleanValue(filter.enabled, DEFAULT_SETTINGS.filter.enabled),
      quickMuteAction: booleanValue(
        filter.quickMuteAction,
        DEFAULT_SETTINGS.filter.quickMuteAction
      ),
      rules: stringArray(filter.rules, FILTER_LIST_LIMITS.rules),
      ruleSets: ruleSetArray(filter.ruleSets),
      dimSeenPosts: booleanValue(filter.dimSeenPosts, DEFAULT_SETTINGS.filter.dimSeenPosts),
      dimSeenSurfaces: surfaceArray(
        filter.dimSeenSurfaces,
        DEFAULT_SETTINGS.filter.dimSeenSurfaces,
        true
      ),
      keywordRules: stringArray(filter.keywordRules, FILTER_LIST_LIMITS.keywordRules),
      regexRules: stringArray(filter.regexRules, FILTER_LIST_LIMITS.regexRules),
      premiumRule: enumValue(filter.premiumRule, FILTER_ACTIONS, DEFAULT_SETTINGS.filter.premiumRule),
      blockedAccounts: enumValue(
        filter.blockedAccounts,
        FILTER_ACTIONS,
        DEFAULT_SETTINGS.filter.blockedAccounts
      ),
      selfRepost: enumValue(filter.selfRepost, FILTER_ACTIONS, DEFAULT_SETTINGS.filter.selfRepost),
      reposts: enumValue(filter.reposts, FILTER_ACTIONS, DEFAULT_SETTINGS.filter.reposts),
      selfQuote: enumValue(filter.selfQuote, FILTER_ACTIONS, DEFAULT_SETTINGS.filter.selfQuote),
      quotePosts: enumValue(filter.quotePosts, FILTER_ACTIONS, DEFAULT_SETTINGS.filter.quotePosts),
      aiMadePosts: enumValue(filter.aiMadePosts, FILTER_ACTIONS, DEFAULT_SETTINGS.filter.aiMadePosts),
      hideMediaReplies: booleanValue(
        filter.hideMediaReplies,
        DEFAULT_SETTINGS.filter.hideMediaReplies
      ),
      hideGrokReplies: booleanValue(
        filter.hideGrokReplies,
        DEFAULT_SETTINGS.filter.hideGrokReplies
      ),
      ownPostsOnProfile: booleanValue(filter.ownPostsOnProfile, DEFAULT_SETTINGS.filter.ownPostsOnProfile),
      showReason: enumValue(
        filter.showReason,
        [...FILTER_REASON_MODES],
        DEFAULT_SETTINGS.filter.showReason
      ),
      engagementRule: enumValue(
        filter.engagementRule,
        FILTER_ACTIONS,
        DEFAULT_SETTINGS.filter.engagementRule
      ),
      engagementMetric: isEngagementMetric(filter.engagementMetric)
        ? filter.engagementMetric
        : DEFAULT_SETTINGS.filter.engagementMetric,
      engagementMin: integerValue(filter.engagementMin, DEFAULT_SETTINGS.filter.engagementMin, 0, 1_000_000),
      whitelist: stringArray(filter.whitelist, FILTER_LIST_LIMITS.whitelist),
      mediaTypes: mediaTypeRecord(filter.mediaTypes),
      surfaces: surfaceArray(filter.surfaces)
    },
    hidden: {
      enabled: booleanValue(hidden.enabled, DEFAULT_SETTINGS.hidden.enabled),
      buttons: booleanValue(hidden.buttons, DEFAULT_SETTINGS.hidden.buttons),
      surfaces: surfaceArray(hidden.surfaces, DEFAULT_SETTINGS.hidden.surfaces),
      maxEntries: integerValue(hidden.maxEntries, DEFAULT_SETTINGS.hidden.maxEntries, 100, 50_000)
    },
    media: {
      buttons: booleanValue(media.buttons, DEFAULT_SETTINGS.media.buttons),
      copyMediaLinks: booleanValue(media.copyMediaLinks, DEFAULT_SETTINGS.media.copyMediaLinks),
      postCardButton: booleanValue(media.postCardButton, DEFAULT_SETTINGS.media.postCardButton),
      altBadge: booleanValue(media.altBadge, DEFAULT_SETTINGS.media.altBadge),
      browserContextMenu: booleanValue(media.browserContextMenu, DEFAULT_SETTINGS.media.browserContextMenu),
      preferOriginalImages: booleanValue(media.preferOriginalImages, DEFAULT_SETTINGS.media.preferOriginalImages),
      videoDownloadHeight: enumValue(
        media.videoDownloadHeight,
        VIDEO_DOWNLOAD_HEIGHTS,
        DEFAULT_SETTINGS.media.videoDownloadHeight
      ),
      convertGifs: booleanValue(media.convertGifs, DEFAULT_SETTINGS.media.convertGifs),
      inlineOriginalImages: booleanValue(media.inlineOriginalImages, DEFAULT_SETTINGS.media.inlineOriginalImages),
      filenameTemplate: stringValue(media.filenameTemplate, DEFAULT_SETTINGS.media.filenameTemplate, 160),
      downloadHistory: booleanValue(media.downloadHistory, DEFAULT_SETTINGS.media.downloadHistory),
      perceptualDedup: booleanValue(media.perceptualDedup, DEFAULT_SETTINGS.media.perceptualDedup),
      sidecarFormat: enumValue(
        media.sidecarFormat,
        MEDIA_SIDECAR_FORMATS,
        DEFAULT_SETTINGS.media.sidecarFormat
      ),
      embedMetadata: booleanValue(media.embedMetadata, DEFAULT_SETTINGS.media.embedMetadata),
      zipChunkSize: integerValue(media.zipChunkSize, DEFAULT_SETTINGS.media.zipChunkSize, 25, 1000),
      layout: enumValue(media.layout, MEDIA_LAYOUTS, DEFAULT_SETTINGS.media.layout),
      lastSaveFolder: folderHintValue(media.lastSaveFolder, DEFAULT_SETTINGS.media.lastSaveFolder)
    },
    jobs: {
      concurrentDownloads: integerValue(
        jobs.concurrentDownloads,
        DEFAULT_SETTINGS.jobs.concurrentDownloads,
        1,
        6
      ),
      rateLimitMode: enumValue(jobs.rateLimitMode, RATE_LIMIT_MODES, DEFAULT_SETTINGS.jobs.rateLimitMode)
    },
    export: {
      enabled: booleanValue(exportSettings.enabled, DEFAULT_SETTINGS.export.enabled),
      formats: exportFormatArray(exportSettings.formats),
      preserveRawPayloads: booleanValue(
        exportSettings.preserveRawPayloads,
        DEFAULT_SETTINGS.export.preserveRawPayloads
      ),
      autoDiscoverQueryIds: booleanValue(
        exportSettings.autoDiscoverQueryIds,
        DEFAULT_SETTINGS.export.autoDiscoverQueryIds
      ),
      captureMediaBytes: booleanValue(
        exportSettings.captureMediaBytes,
        DEFAULT_SETTINGS.export.captureMediaBytes
      ),
      includeProtected: booleanValue(
        exportSettings.includeProtected,
        DEFAULT_SETTINGS.export.includeProtected
      ),
      includeUnknown: booleanValue(
        exportSettings.includeUnknown,
        DEFAULT_SETTINGS.export.includeUnknown
      ),
      // A cap below a megabyte would warn on the first capture of anything, which trains a reader
      // to ignore it. Zero stays zero, and means off.
      storageCapBytes: capBytesValue(exportSettings.storageCapBytes),
      captureImageScale: imageScaleValue(exportSettings.captureImageScale),
      capturePosterFramesOnly: booleanValue(
        exportSettings.capturePosterFramesOnly,
        DEFAULT_SETTINGS.export.capturePosterFramesOnly
      ),
      backupReminder: booleanValue(exportSettings.backupReminder, DEFAULT_SETTINGS.export.backupReminder),
      backupRawResponses: booleanValue(
        exportSettings.backupRawResponses,
        DEFAULT_SETTINGS.export.backupRawResponses
      )
    },
    links: {
      cleanShareButtons: booleanValue(links.cleanShareButtons, DEFAULT_SETTINGS.links.cleanShareButtons),
      expandTco: booleanValue(links.expandTco, DEFAULT_SETTINGS.links.expandTco),
      copyLinkHost: copyLinkHostValue(links.copyLinkHost),
      profileLibraryIndicator: booleanValue(
        links.profileLibraryIndicator,
        DEFAULT_SETTINGS.links.profileLibraryIndicator
      )
    },
    performance: {
      pauseOffscreenVideo: booleanValue(
        performance.pauseOffscreenVideo,
        DEFAULT_SETTINGS.performance.pauseOffscreenVideo
      ),
      keepVideoPlaying: booleanValue(
        performance.keepVideoPlaying,
        DEFAULT_SETTINGS.performance.keepVideoPlaying
      ),
      loopVideos: booleanValue(performance.loopVideos, DEFAULT_SETTINGS.performance.loopVideos),
      forceVideoQuality: booleanValue(
        performance.forceVideoQuality,
        DEFAULT_SETTINGS.performance.forceVideoQuality
      )
    },
    composer: {
      snippets: stringArray(composer.snippets, FILTER_LIST_LIMITS.snippets)
    },
    ai: {
      commandMenu: booleanValue(ai.commandMenu, DEFAULT_SETTINGS.ai.commandMenu)
    },
    privacy: {
      localOnly: isLegacyUnversioned && anyIntegrationEnabled
        ? false
        : booleanValue(privacy.localOnly, DEFAULT_SETTINGS.privacy.localOnly),
      telemetry: false,
      blockAds: booleanValue(privacy.blockAds, DEFAULT_SETTINGS.privacy.blockAds),
      networkShield: booleanValue(privacy.networkShield, DEFAULT_SETTINGS.privacy.networkShield),
      blockAnalyticsBeacons: booleanValue(
        privacy.blockAnalyticsBeacons,
        DEFAULT_SETTINGS.privacy.blockAnalyticsBeacons
      ),
      auditLog: booleanValue(privacy.auditLog, DEFAULT_SETTINGS.privacy.auditLog),
      updateCheck: booleanValue(privacy.updateCheck, DEFAULT_SETTINGS.privacy.updateCheck),
      featureSwitch: booleanValue(privacy.featureSwitch, DEFAULT_SETTINGS.privacy.featureSwitch),
      featureSwitchOverrides: stringArray(privacy.featureSwitchOverrides, { maxItems: 100, maxLength: 100 }).filter((entry) =>
        /^[a-z][A-Za-z0-9.]{0,81}@\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(entry)
      )
    },
    accessibility: {
      reduceMotion: enumValue(
        accessibility.reduceMotion,
        REDUCE_MOTION_MODES,
        DEFAULT_SETTINGS.accessibility.reduceMotion
      ),
      highContrast: booleanValue(accessibility.highContrast, DEFAULT_SETTINGS.accessibility.highContrast),
      pinchZoom: booleanValue(accessibility.pinchZoom, DEFAULT_SETTINGS.accessibility.pinchZoom)
    },
    i18n: {
      locale: localeValue(i18n.locale, DEFAULT_SETTINGS.i18n.locale)
    },
    diagnostics: {
      selectorHealth: booleanValue(diagnostics.selectorHealth, DEFAULT_SETTINGS.diagnostics.selectorHealth)
    },
    integrations: {
      aria2: {
        enabled: booleanValue(integrationsAria.enabled, DEFAULT_SETTINGS.integrations.aria2.enabled),
        endpoint: credentialedUrlValue(
          integrationsAria.endpoint,
          DEFAULT_SETTINGS.integrations.aria2.endpoint
        ),
        secret: secretValue(integrationsAria.secret, DEFAULT_SETTINGS.integrations.aria2.secret),
        minBytes: integerValue(
          integrationsAria.minBytes,
          DEFAULT_SETTINGS.integrations.aria2.minBytes,
          1_000_000,
          5_000_000_000
        )
      },
      ytDlp: {
        enabled: booleanValue(integrationsYtDlp.enabled, DEFAULT_SETTINGS.integrations.ytDlp.enabled),
        endpoint: credentialedUrlValue(
          integrationsYtDlp.endpoint,
          DEFAULT_SETTINGS.integrations.ytDlp.endpoint
        ),
        secret: secretValue(integrationsYtDlp.secret, DEFAULT_SETTINGS.integrations.ytDlp.secret)
      },
      bluesky: {
        enabled: booleanValue(integrationsBluesky.enabled, DEFAULT_SETTINGS.integrations.bluesky.enabled),
        service: credentialedUrlValue(
          integrationsBluesky.service,
          DEFAULT_SETTINGS.integrations.bluesky.service
        ),
        handle: handleOrEmpty(integrationsBluesky.handle),
        appPassword: secretValue(
          integrationsBluesky.appPassword,
          DEFAULT_SETTINGS.integrations.bluesky.appPassword
        )
      },
      mastodon: {
        enabled: booleanValue(
          integrationsMastodon.enabled,
          DEFAULT_SETTINGS.integrations.mastodon.enabled
        ),
        instance: credentialedUrlValue(
          integrationsMastodon.instance,
          DEFAULT_SETTINGS.integrations.mastodon.instance
        ),
        token: secretValue(integrationsMastodon.token, DEFAULT_SETTINGS.integrations.mastodon.token),
        visibility: enumValue(
          integrationsMastodon.visibility,
          MASTODON_VISIBILITIES,
          DEFAULT_SETTINGS.integrations.mastodon.visibility
        )
      },
      ai: {
        enabled: booleanValue(integrationsAi.enabled, DEFAULT_SETTINGS.integrations.ai.enabled),
        provider: enumValue(integrationsAi.provider, AI_PROVIDERS, DEFAULT_SETTINGS.integrations.ai.provider),
        endpoint: credentialedUrlValue(
          integrationsAi.endpoint,
          DEFAULT_SETTINGS.integrations.ai.endpoint
        ),
        apiKey: secretValue(integrationsAi.apiKey, DEFAULT_SETTINGS.integrations.ai.apiKey),
        model: stringValue(integrationsAi.model, DEFAULT_SETTINGS.integrations.ai.model, 120),
        maxRequestBytes: integerValue(
          integrationsAi.maxRequestBytes,
          DEFAULT_SETTINGS.integrations.ai.maxRequestBytes,
          0,
          INTEGRATION_BUDGET_CEILINGS.ai.maxRequestBytes
        ),
        dailyRequestBytes: integerValue(
          integrationsAi.dailyRequestBytes,
          DEFAULT_SETTINGS.integrations.ai.dailyRequestBytes,
          0,
          INTEGRATION_BUDGET_CEILINGS.ai.dailyRequestBytes
        )
      },
      semanticSearch: {
        enabled: booleanValue(
          integrationsSemantic.enabled,
          DEFAULT_SETTINGS.integrations.semanticSearch.enabled
        ),
        endpoint: credentialedUrlValue(
          integrationsSemantic.endpoint,
          DEFAULT_SETTINGS.integrations.semanticSearch.endpoint
        ),
        apiKey: secretValue(
          integrationsSemantic.apiKey,
          DEFAULT_SETTINGS.integrations.semanticSearch.apiKey
        ),
        model: stringValue(integrationsSemantic.model, DEFAULT_SETTINGS.integrations.semanticSearch.model, 120),
        autoIndex: booleanValue(
          integrationsSemantic.autoIndex,
          DEFAULT_SETTINGS.integrations.semanticSearch.autoIndex
        ),
        maxRecordBytes: integerValue(
          integrationsSemantic.maxRecordBytes,
          DEFAULT_SETTINGS.integrations.semanticSearch.maxRecordBytes,
          0,
          INTEGRATION_BUDGET_CEILINGS.semanticSearch.maxRecordBytes
        ),
        dailyRecordBytes: integerValue(
          integrationsSemantic.dailyRecordBytes,
          DEFAULT_SETTINGS.integrations.semanticSearch.dailyRecordBytes,
          0,
          INTEGRATION_BUDGET_CEILINGS.semanticSearch.dailyRecordBytes
        )
      },
      crosspost: {
        attachLastDownload: booleanValue(
          integrationsCrosspost.attachLastDownload,
          DEFAULT_SETTINGS.integrations.crosspost.attachLastDownload
        )
      }
    }
  };
}

export function cloneSettings(settings: AviarySettings): AviarySettings {
  return JSON.parse(JSON.stringify(settings)) as AviarySettings;
}

/** What a copy with nothing saved starts from: the defaults, in the reader's language. */
export function startingSettings(): AviarySettings {
  const settings = cloneSettings(DEFAULT_SETTINGS);
  settings.i18n.locale = readerLocale();
  return settings;
}

export function isThemeId(value: unknown): value is ThemeId {
  return THEME_IDS.includes(value as ThemeId);
}

export interface SanitizedCustomCss {
  value: string;
  changed: boolean;
}

/**
 * Keeps custom CSS local and inside its generated `@scope` block. Network imports, font loads,
 * script-like CSS hooks, malformed braces, and oversized payloads are refused before persistence.
 */
export function sanitizeCustomCss(value: string): SanitizedCustomCss {
  const normalized = value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .slice(0, CUSTOM_CSS_MAX_LENGTH);
  // A blocklist over source text cannot decide what the CSS tokenizer will do, because the
  // tokenizer unescapes an identifier before it resolves the function name: an escape spelling
  // out u-r-l is url() to the parser and something else entirely to a regex.
  //
  // The distinction that matters is where the escape sits. Outside a string it can build an
  // identifier, which is how the bypass worked, so it is refused. Inside a string it can only
  // ever produce a character -- `content: "\\201C"` is ordinary, already-stored CSS -- so it is
  // kept, and the walk below is the same one that measures brace balance.
  if (hasEscapeOutsideString(normalized)) {
    return { value: "", changed: normalized.length > 0 };
  }
  // url() is not the only way to name a remote file: image-set() and cross-fade() take a bare
  // <string> as a URL, src: is a descriptor that loads one, and paint() runs a worklet.
  // -webkit-image-set is covered by the image-set alternative.
  const forbidden =
    /@(?:charset|font-face|import|namespace|scope|keyframes?|property|page)\b|(?:url|expression|image-set|cross-fade|paint)\s*\(|(?:^|[;{\s])(?:behavior|-moz-binding|src)\s*:/i;
  if (forbidden.test(normalized) || !balancedCss(normalized)) {
    return { value: "", changed: normalized.length > 0 };
  }
  return { value: normalized, changed: normalized !== value };
}

/**
 * True when a backslash appears anywhere the CSS tokenizer could read it as part of an identifier.
 *
 * Escapes inside a quoted string resolve to text and are left alone. Everywhere else -- a property
 * value, a selector, an at-rule prelude -- an escape can spell a function name the source text does
 * not contain, which is what let a hidden `url(` reach the network.
 */
function hasEscapeOutsideString(value: string): boolean {
  let quote: '"' | "'" | null = null;
  let comment = false;
  for (let index = 0; index < value.length; index += 1) {
    const current = value[index]!;
    const next = value[index + 1];
    if (comment) {
      if (current === "*" && next === "/") {
        comment = false;
        index += 1;
      }
      continue;
    }
    if (quote !== null) {
      // A newline ends the string here exactly as it does for the tokenizer; balancedCss refuses
      // that input outright, so this only has to agree with it, not recover from it.
      if (current === "\n" || current === "\r") {
        quote = null;
        continue;
      }
      if (current === "\\") {
        index += 1;
        continue;
      }
      if (current === quote) quote = null;
      continue;
    }
    if (current === "/" && next === "*") {
      comment = true;
      index += 1;
    } else if (current === '"' || current === "'") {
      quote = current;
    } else if (current === "\\") {
      return true;
    }
  }
  return false;
}

function normalizeCustomCss(value: unknown): CustomCssRules {
  const raw = asRecord(value);
  const result = { ...EMPTY_CUSTOM_CSS };
  for (const scope of CUSTOM_CSS_SCOPE_IDS) {
    const candidate = raw[scope];
    if (typeof candidate === "string") {
      result[scope] = sanitizeCustomCss(candidate).value;
    }
  }
  return result;
}

function balancedCss(value: string): boolean {
  let depth = 0;
  let quote: '"' | "'" | null = null;
  let escaped = false;
  let comment = false;
  for (let index = 0; index < value.length; index += 1) {
    const current = value[index]!;
    const next = value[index + 1];
    if (comment) {
      if (current === "*" && next === "/") {
        comment = false;
        index += 1;
      }
      continue;
    }
    if (quote !== null) {
      // A newline inside a CSS string is a parse error: the tokenizer emits a bad-string token
      // and ends the string there. Counting on past it is what let a payload hide a real
      // block-closing brace inside what this function believed was still a string, and so escape
      // the generated @scope block. It is never intentional, so refuse rather than resynchronize.
      if (current === "\n" || current === "\r") {
        return false;
      }
      if (escaped) {
        escaped = false;
      } else if (current === "\\") {
        escaped = true;
      } else if (current === quote) {
        quote = null;
      }
      continue;
    }
    if (current === "/" && next === "*") {
      comment = true;
      index += 1;
    } else if (current === "\"" || current === "'") {
      quote = current;
    } else if (current === "{") {
      depth += 1;
    } else if (current === "}") {
      depth -= 1;
      if (depth < 0) return false;
    }
  }
  return depth === 0 && quote === null && !comment;
}

function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function copyLinkHostValue(value: unknown): CopyLinkHost {
  return isCopyLinkHost(value) ? value : DEFAULT_SETTINGS.links.copyLinkHost;
}

function booleanValue(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function stringValue(value: unknown, fallback: string, maxLength = 500): string {
  if (typeof value !== "string") {
    return fallback;
  }

  const normalized = value.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return normalized.length > 0 ? normalized.slice(0, maxLength) : fallback;
}

function enumValue<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "string" && allowed.includes(value as T) ? (value as T) : fallback;
}

const RULE_SET_ID = /^set-[0-9a-f]{8}$/;

function ruleSetArray(value: unknown): FilterRuleSet[] {
  if (!Array.isArray(value)) return [];
  const sets: FilterRuleSet[] = [];
  const ids = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
    const raw = entry as Partial<Record<keyof FilterRuleSet, unknown>>;
    if (typeof raw.id !== "string" || !RULE_SET_ID.test(raw.id) || ids.has(raw.id)) continue;
    const [title] = stringArray([raw.title], { maxItems: 1, maxLength: 80 });
    if (!title) continue;
    const [source = ""] = stringArray([raw.source], { maxItems: 1, maxLength: 200 });
    ids.add(raw.id);
    sets.push({
      id: raw.id,
      title,
      source,
      enabled: booleanValue(raw.enabled, true),
      lines: stringArray(raw.lines, FILTER_LIST_LIMITS.rules)
    });
    if (sets.length === FILTER_RULE_SET_LIMIT) break;
  }
  return sets;
}

function stringArray(
  value: unknown,
  options: { maxItems?: number; maxLength?: number } = {}
): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const maxItems = options.maxItems ?? 100;
  const maxLength = options.maxLength ?? 180;
  const seen = new Set<string>();
  const result: string[] = [];

  for (const item of value) {
    if (typeof item !== "string") {
      continue;
    }

    const normalized = item.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, maxLength);
    if (normalized.length === 0 || seen.has(normalized)) {
      continue;
    }

    seen.add(normalized);
    result.push(normalized);
    if (result.length >= maxItems) {
      break;
    }
  }

  return result;
}

function booleanRecord(value: unknown): Record<string, boolean> {
  if (!isRecord(value)) {
    return {};
  }

  const result: Record<string, boolean> = {};
  for (const [key, enabled] of Object.entries(value)) {
    if (!BLOCKED_OBJECT_KEYS.has(key) && /^[a-z0-9_-]{1,40}$/i.test(key) && typeof enabled === "boolean") {
      result[key] = enabled;
    }
  }
  return result;
}

function mediaTypeRecord(value: unknown): Record<string, boolean> {
  const record = booleanRecord(value);
  const result: Record<string, boolean> = {};
  for (const key of FILTER_MEDIA_KEYS) {
    result[key] = record[key] ?? DEFAULT_SETTINGS.filter.mediaTypes[key] ?? false;
  }
  // Nothing reads a key outside FILTER_MEDIA_KEYS, and this used to copy every extra one through
  // with no limit -- the only collection in the schema without a cap, and a route to inflating the
  // settings blob that a hand-edited or imported file could take.
  return result;
}

function surfaceArray(
  value: unknown,
  fallback: readonly FilterSurface[] = DEFAULT_SETTINGS.filter.surfaces,
  allowEmpty = false
): FilterSurface[] {
  if (!Array.isArray(value)) {
    return [...fallback];
  }
  const seen = new Set<FilterSurface>();
  for (const item of value) {
    if (typeof item === "string" && FILTER_SURFACES.includes(item as FilterSurface)) {
      seen.add(item as FilterSurface);
    }
  }
  return seen.size > 0 || allowEmpty ? [...seen] : [...fallback];
}

/** Off, or a real ceiling between one megabyte and a terabyte. Anything else is off. */
function capBytesValue(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return DEFAULT_SETTINGS.export.storageCapBytes;
  }
  const rounded = Math.round(value);
  return rounded < 1_000_000 || rounded > 1_000_000_000_000
    ? DEFAULT_SETTINGS.export.storageCapBytes
    : rounded;
}

/**
 * A fraction of the original dimensions, quantised to the values the panel offers.
 *
 * A free-form number would let a restored backup ask for 0.03 and store an image nobody can read
 * while the record still claims it is a capture of that post.
 */
function imageScaleValue(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_SETTINGS.export.captureImageScale;
  }
  const allowed = [1, 0.75, 0.5, 0.25];
  return allowed.includes(value) ? value : DEFAULT_SETTINGS.export.captureImageScale;
}

function integerValue(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

function exportFormatArray(value: unknown): AviarySettings["export"]["formats"] {
  if (!Array.isArray(value)) {
    return [...DEFAULT_SETTINGS.export.formats];
  }

  const formats = value.filter((item): item is (typeof EXPORT_FORMATS)[number] => {
    return typeof item === "string" && EXPORT_FORMATS.includes(item as (typeof EXPORT_FORMATS)[number]);
  });

  return formats.length > 0 ? [...new Set(formats)] : [...DEFAULT_SETTINGS.export.formats];
}

/** Longer than any endpoint, and short enough that a hand-edited file cannot inflate settings. */
const MAX_URL_LENGTH = 2048;

function urlValue(value: unknown, fallback: string): string {
  if (typeof value !== "string" || value.length > MAX_URL_LENGTH) return fallback;
  const trimmed = value.trim();
  if (trimmed.length === 0) return fallback === "" ? "" : fallback;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return fallback;
    return parsed.toString().replace(/\/$/, "");
  } catch {
    return fallback;
  }
}

/** Hosts that never leave the machine, so plaintext to them is not a transport exposure. */
function isLoopbackHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return (
    host === "localhost" ||
    host === "::1" ||
    host.endsWith(".localhost") ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
  );
}

/**
 * A URL that will carry a credential, so plaintext is refused.
 *
 * Aviary redacts these same API keys when it exports settings, which makes accepting an endpoint
 * that transmits one in the clear an odd place to stop caring. A mistyped `http://` on a remote
 * provider hands the key to anything on the path.
 *
 * Loopback stays allowed on purpose: a self-hosted provider on `http://127.0.0.1` never puts the
 * key on a network, and refusing it would break the local-first setup this project exists to serve.
 */
export function isSafeCredentialedUrl(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_URL_LENGTH) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || (parsed.protocol === "http:" && isLoopbackHost(parsed.hostname));
  } catch {
    return false;
  }
}

function credentialedUrlValue(value: unknown, fallback: string): string {
  const resolved = urlValue(value, fallback);
  if (resolved.length === 0) return resolved;
  return isSafeCredentialedUrl(resolved) ? resolved : fallback;
}

function secretValue(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return cleaned.length === 0 ? fallback : cleaned.slice(0, 4096);
}

function handleOrEmpty(value: unknown): string {
  if (typeof value !== "string") return "";
  const cleaned = value.replace(/^@/, "").trim();
  if (cleaned.length === 0) return "";
  return /^[A-Za-z0-9._-]{1,253}$/.test(cleaned) ? cleaned : "";
}

/**
 * Reserved on Windows whatever extension follows, so a folder segment must never be one.
 */
const RESERVED_PATH_SEGMENTS =
  /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9]|conin\$|conout\$|clock\$)(?:\.|$)/i;

/**
 * Reduces a folder hint to segments that cannot escape the directory they are extracted into.
 *
 * This value names the root folder inside every export ZIP, and it travels verbatim in a shared
 * settings file and in a library restore. Stripping only the Windows-illegal characters left `..`
 * intact, and the export side additionally rewrites a backslash to a forward slash, so a
 * Windows-shaped traversal became a working POSIX one on the way into the archive.
 */
export function sanitizeFolderHint(value: string, maxLength = 120): string {
  const keepSafeSegments = (path: string): string =>
    path
      .split("/")
      .map((segment) => segment.trim().replace(/[. ]+$/, ""))
      .filter(
        (segment) =>
          segment.length > 0 &&
          segment !== "." &&
          segment !== ".." &&
          !RESERVED_PATH_SEGMENTS.test(segment)
      )
      .join("/");

  const cleaned = keepSafeSegments(
    value.replace(/[<>:"|?*\u0000-\u001f]/g, "").replace(/\\/g, "/")
  );

  // Filtered, then cut, then filtered again -- because the cut can create exactly what the filter
  // just removed. Seventy-seven safe characters followed by `/..z` survived the first pass intact,
  // and slicing at 80 turned the tail back into a `..` traversal; `/CONIN$X` came back as the
  // reserved device name the same way. Both reached real ZIP entry names. A second pass over the
  // truncated string can only shorten it, so the length cap still holds.
  return keepSafeSegments(cleaned.slice(0, maxLength));
}

function folderHintValue(value: unknown, fallback: string): string {
  if (typeof value !== "string") {
    return fallback;
  }
  return sanitizeFolderHint(value);
}

function localeValue(value: unknown, fallback: string): string {
  if (typeof value !== "string") {
    return fallback;
  }
  const normalized = value.trim();
  return /^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/.test(normalized) ? normalized : fallback;
}
