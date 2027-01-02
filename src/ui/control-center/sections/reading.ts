import type { LineProblem, PanelContext } from "../panel-context.ts";
import { lineLimits } from "../line-limits.ts";
import { asQuestion } from "../../../platform/i18n-locales.ts";
import type { RuleProblem } from "../../../features/filtering/rule-problem.ts";
import type { RuleSetImportPlan } from "../../../features/filtering/rules.ts";
import {
  ENGAGEMENT_METRIC_OPTIONS,
  FILTER_ACTION_OPTIONS,
  FILTER_REASON_OPTIONS,
  FILTER_MEDIA_COPY,
  HIDE_NAV_ITEMS,
  type NavItemId
} from "../constants.ts";
import {
  CUSTOM_CSS_SCOPE_IDS,
  sanitizeCustomCss,
  FILTER_LIST_LIMITS,
  FILTER_MEDIA_KEYS,
  isEngagementMetric,
  isFilterReasonMode,
  type ReplyOrder
} from "../../../platform/settings.ts";
import {
  FOR_YOU_LOCK_DURATIONS_MS,
  forYouLockRemainingMs,
  formatForYouLockRemaining
} from "../../../features/layout/force-following.ts";
export function buildAppearanceRows(ctx: PanelContext): HTMLElement[] {
  const rows = [
      ctx.selectRow("Theme", ctx.options.settings.appearance.theme, [
        ["off", "Off (X's own theme)"],
        ["dim", "Dim"],
        ["lightsOut", "Lights out"],
        ["graphite", "Graphite"],
        ["plum", "Plum"],
        ["midnight", "Midnight"],
        ["noir", "Noir (default)"]
      ], async (value) => {
        if (!ctx.isThemeId(value)) {
          ctx.setStatus("Theme value isn't supported.");
          return;
        }
        ctx.options.settings.appearance.theme = value;
        await ctx.save("Theme updated.");
      }, "Noir is applied automatically. Choose Off to use X's own styling."),
      ctx.toggleRow("Dense mode", "Fits more posts on the screen.", ctx.options.settings.appearance.denseMode, async (checked) => {
        ctx.options.settings.appearance.denseMode = checked;
        await ctx.save("Density updated.");
      }),
      ctx.selectRow(
        "Timeline width",
        ctx.options.settings.appearance.timelineWidth,
        [
          ["default", "Default"],
          ["comfortable", "Comfortable"],
          ["wide", "Wide (default)"]
        ],
        async (value) => {
          ctx.options.settings.appearance.timelineWidth = value as "default" | "comfortable" | "wide";
          await ctx.save("Timeline width updated.");
        },
        "Wide centers the posts and hides the right sidebar. Comfortable keeps the sidebar."
      ),
      ctx.toggleRow(
        "Hide row borders",
        "Removes the thin lines under each post and beside the timeline.",
        ctx.options.settings.appearance.hideBorders,
        async (checked) => {
          ctx.options.settings.appearance.hideBorders = checked;
          await ctx.save(checked ? "Row borders hidden." : "Row borders restored.");
        }
      ),
      ctx.toggleRow(
        "Restore the Chirp font",
        "Brings back X's own font where the site has dropped to a system one.",
        ctx.options.settings.appearance.restoreChirp,
        async (checked) => {
          ctx.options.settings.appearance.restoreChirp = checked;
          await ctx.save(checked ? "Chirp font on." : "Chirp font off.");
        }
      ),
      ctx.toggleRow(
        "Show view counts",
        "X stopped showing how many times a post was seen but still sends the number. This puts it back beside the reply and like buttons. If you hide view counts below, they stay hidden.",
        ctx.options.settings.appearance.showViewCounts,
        async (checked) => {
          ctx.options.settings.appearance.showViewCounts = checked;
          await ctx.save(checked ? "View counts shown." : "View counts off.");
        }
      ),
      ctx.toggleRow(
        "Show who follows you",
        "Puts \"Follows you\" or \"Mutual\" beside the name of an author who follows you. It goes by what X already sent about each account, so Aviary never asks X for anything.",
        ctx.options.settings.appearance.relationshipBadges,
        async (checked) => {
          ctx.options.settings.appearance.relationshipBadges = checked;
          await ctx.save(checked ? "Follower badges on." : "Follower badges off.");
        }
      ),
      ctx.toggleRow(
        "Hide engagement counts",
        "The main switch for the four numbers below. The buttons still work, and screen readers still read the totals.",
        ctx.options.settings.appearance.hideCounts,
        async (checked) => {
          ctx.options.settings.appearance.hideCounts = checked;
          await ctx.save(checked ? "Engagement counts hidden." : "Engagement counts shown.");
        }
      ),
      ctx.toggleRow(
        "Hide reply counts",
        "",
        ctx.options.settings.appearance.countMetrics.replies,
        async (checked) => {
          ctx.options.settings.appearance.countMetrics = {
            ...ctx.options.settings.appearance.countMetrics,
            replies: checked
          };
          await ctx.save("Count preference saved.");
        }
      ),
      ctx.toggleRow(
        "Hide repost counts",
        "",
        ctx.options.settings.appearance.countMetrics.reposts,
        async (checked) => {
          ctx.options.settings.appearance.countMetrics = {
            ...ctx.options.settings.appearance.countMetrics,
            reposts: checked
          };
          await ctx.save("Count preference saved.");
        }
      ),
      ctx.toggleRow(
        "Hide like counts",
        "",
        ctx.options.settings.appearance.countMetrics.likes,
        async (checked) => {
          ctx.options.settings.appearance.countMetrics = {
            ...ctx.options.settings.appearance.countMetrics,
            likes: checked
          };
          await ctx.save("Count preference saved.");
        }
      ),
      ctx.toggleRow(
        "Hide view counts",
        "",
        ctx.options.settings.appearance.countMetrics.views,
        async (checked) => {
          ctx.options.settings.appearance.countMetrics = {
            ...ctx.options.settings.appearance.countMetrics,
            views: checked
          };
          await ctx.save("Count preference saved.");
        }
      ),
      ctx.toggleRow(
        "Hide the tab title badge",
        "Takes X's unread count out of the browser tab's title. X's newer web client puts it straight back, so there the title is left to X.",
        ctx.options.settings.appearance.hideTitleBadge,
        async (checked) => {
          ctx.options.settings.appearance.hideTitleBadge = checked;
          await ctx.save(checked ? "Tab title badge hidden." : "Tab title badge shown.");
        }
      ),
      ctx.toggleRow(
        "Absolute timestamps",
        "Shows the exact date and time on every post instead of X's relative text.",
        ctx.options.settings.appearance.absoluteTimestamps,
        async (checked) => {
          ctx.options.settings.appearance.absoluteTimestamps = checked;
          await ctx.save(checked ? "Absolute timestamps on." : "Absolute timestamps off.");
        }
      ),
      ctx.toggleRow(
        "Use Aviary's tab icon",
        "Swaps X's tab icon for Aviary's, so X is easy to spot among your tabs.",
        ctx.options.settings.appearance.replaceFavicon,
        async (checked) => {
          ctx.options.settings.appearance.replaceFavicon = checked;
          await ctx.save(checked ? "Aviary tab icon on." : "X tab icon restored.");
        }
      ),
      ctx.toggleRow("High contrast", "Uses stronger borders and text contrast.", ctx.options.settings.accessibility.highContrast, async (checked) => {
        ctx.options.settings.accessibility.highContrast = checked;
        await ctx.save("Contrast preference saved.");
      }),
      ctx.toggleRow(
        "Pinch to zoom",
        "Lets you enlarge X with two fingers on a touch screen. X normally blocks this.",
        ctx.options.settings.accessibility.pinchZoom,
        async (checked) => {
          ctx.options.settings.accessibility.pinchZoom = checked;
          await ctx.save(checked ? "Pinch to zoom on." : "Pinch to zoom off.");
        }
      ),
      ctx.selectRow(
        "Reduced motion",
        ctx.options.settings.accessibility.reduceMotion,
        [
          ["system", "Follow system setting"],
          ["always", "Always reduce"],
          ["never", "Never reduce"]
        ],
        async (value) => {
          ctx.options.settings.accessibility.reduceMotion = ctx.coerceReduceMotion(value);
          await ctx.save("Motion preference saved.");
        }
      )
  ];
  const cssRows: Array<[typeof CUSTOM_CSS_SCOPE_IDS[number], string, string]> = [
    ["posts", "Posts CSS", "Applies to posts. Example: article { border-radius: 8px; }"],
    ["media", "Media actions CSS", "Applies to Aviary's download buttons."],
    ["navigation", "Navigation CSS", "Applies to X's left menu."],
    ["sidebar", "Sidebar CSS", "Applies to X's right sidebar."],
    ["composer", "Composer CSS", "Applies to the box you write posts in."]
  ];
  for (const [scope, label, description] of cssRows) {
    rows.push(
      ctx.textareaRow(
        label,
        description,
        ctx.options.settings.appearance.customCss[scope].split(/\r?\n/),
        async (lines) => {
          const candidate = lines.join("\n");
          const sanitized = sanitizeCustomCss(candidate);
          ctx.options.settings.appearance.customCss[scope] = sanitized.value;
          if (sanitized.changed && sanitized.value.length === 0) {
            await ctx.saveCopy("{scope} wasn't saved. That CSS is broken or unsafe.", { scope: ctx.t(label) });
          } else {
            await ctx.saveCopy("{scope} saved.", { scope: ctx.t(label) });
          }
        },
        "Apply",
        "page",
        true
      )
    );
  }
  return rows;
}

export function buildLayoutRows(ctx: PanelContext): HTMLElement[] {
  const hooks = ctx.options.getPageHooks?.();
  ctx.t("Works from the moment the page loads.");
  const rows = [
      ctx.toggleRow(
        "Ad-free mode",
        "Hides sponsored posts, paid partnerships, promoted trends, X's own promos and ads before videos. It also presses X's own button to close the Premium offer X opens after you post, and the sheet on phones that pushes X's app.",
        ctx.options.settings.privacy.blockAds,
        async (checked) => {
          ctx.options.settings.privacy.blockAds = checked;
          await ctx.save(checked ? "Ad-free mode on." : "Ad-free mode off.");
        }
      ),
      ctx.toggleRow(
        "Refuse X's ad logging call",
        "Works with Ad-free mode. Aviary refuses exactly one request, the one X uses to log ad views, and nothing else. If X complains, turn this off. Ads stay hidden either way.",
        ctx.options.settings.privacy.networkShield,
        async (checked) => {
          ctx.options.settings.privacy.networkShield = checked;
          await ctx.save(checked ? "Ad logging refused." : "Ad logging allowed.");
        }
      ),
      hooks
        ? ctx.dataRow(
            "Ad protection status",
            hooks.suppressedVideoAds > 0
              ? ctx.localizedCopy(
                  "{hidden} ads removed · {blocked} logging requests refused · {suppressed} video ads skipped",
                  {
                    hidden: hooks.hiddenPlacements,
                    blocked: hooks.blockedAdRequests,
                    suppressed: hooks.suppressedVideoAds
                  }
                )
              : ctx.localizedCopy("{hidden} ads removed · {blocked} logging requests refused", {
                  hidden: hooks.hiddenPlacements,
                  blocked: hooks.blockedAdRequests
                })
          )
        : ctx.readonlyRow("Ad protection status", "Works from the moment the page loads."),
      ctx.toggleRow("Hide right sidebar", "Removes trends, suggestions and footer links.", ctx.options.settings.layout.hideRightSidebar, async (checked) => {
        ctx.options.settings.layout.hideRightSidebar = checked;
        await ctx.save("Sidebar preference saved.");
      }),
      ctx.toggleRow("Hide trends", "Removes trending topics and news.", ctx.options.settings.layout.hideTrends, async (checked) => {
        ctx.options.settings.layout.hideTrends = checked;
        await ctx.save("Trend preference saved.");
      }),
      ctx.toggleRow(
        "Hide follow suggestions",
        "Removes Who to follow cards without hiding the rest of the sidebar.",
        ctx.options.settings.layout.hideFollowSuggestions,
        async (checked) => {
          ctx.options.settings.layout.hideFollowSuggestions = checked;
          await ctx.save("Layout preference saved.");
        }
      ),
      ctx.toggleRow(
        "Hide home composer",
        "Removes the box for writing a post at the top of Home. The Post button still works.",
        ctx.options.settings.layout.hideHomeComposer,
        async (checked) => {
          ctx.options.settings.layout.hideHomeComposer = checked;
          await ctx.save("Layout preference saved.");
        }
      ),
      ctx.toggleRow(
        "Hide thread recommendations",
        "Ends a conversation at its last real reply, without Discover more or the suggested posts below it.",
        ctx.options.settings.layout.hideThreadRecommendations,
        async (checked) => {
          ctx.options.settings.layout.hideThreadRecommendations = checked;
          await ctx.save("Layout preference saved.");
        }
      ),
      ctx.toggleRow("Hide Grok", "Removes Grok's drawer, menu link, image tools and post buttons.", ctx.options.settings.layout.hideGrok, async (checked) => {
        ctx.options.settings.layout.hideGrok = checked;
        await ctx.save("Grok preference saved.");
      }),
      ctx.toggleRow(
        "Hide live broadcast bar",
        "Removes the strip of live broadcasts and Spaces above the timeline.",
        ctx.options.settings.layout.hideLiveBroadcastBar,
        async (checked) => {
          ctx.options.settings.layout.hideLiveBroadcastBar = checked;
          await ctx.save(checked ? "Live broadcast bar hidden." : "Live broadcast bar shown.");
        }
      ),
      ctx.toggleRow(
        "Hide collapsed Chat badge",
        "Removes the unread count from the closed Chat drawer. You can still open the drawer.",
        ctx.options.settings.layout.hideChatDrawerBadge,
        async (checked) => {
          ctx.options.settings.layout.hideChatDrawerBadge = checked;
          await ctx.save(checked ? "Collapsed Chat badge hidden." : "Collapsed Chat badge shown.");
        }
      ),
      ctx.toggleRow(
        "Suppress hover previews",
        "Stops profile cards and tooltips from opening when the pointer rests on something. Menus you click still open.",
        ctx.options.settings.layout.suppressHoverPreviews,
        async (checked) => {
          ctx.options.settings.layout.suppressHoverPreviews = checked;
          await ctx.save("Hover preference saved.");
        }
      ),
      (() => {
        const lockRemaining = forYouLockRemainingMs(ctx.options.settings.layout.forYouLockUntil);
        const locked = lockRemaining > 0;
        const row = ctx.toggleRow(
          "Open Following instead of For you",
          "Picks Following each time you arrive at Home. If you switch to For you, it stays there until you leave the page.",
          ctx.options.settings.layout.forceFollowing || locked,
          async (checked) => {
            if (!checked && forYouLockRemainingMs(ctx.options.settings.layout.forYouLockUntil) > 0) {
              ctx.setStatus("For You commitment lock is active.");
              ctx.render();
              return;
            }
            ctx.options.settings.layout.forceFollowing = checked;
            await ctx.save(checked ? "Following timeline on." : "Following timeline off.");
          }
        );
        if (locked) {
          const input = row.querySelector<HTMLInputElement>('input[type="checkbox"]');
          if (input) {
            input.disabled = true;
            input.setAttribute("aria-disabled", "true");
          }
        }
        return row;
      })(),
      (() => {
        const lockRemaining = forYouLockRemainingMs(ctx.options.settings.layout.forYouLockUntil);
        const locked = lockRemaining > 0;
        const row = ctx.toggleRow(
          "Hide For You tab",
          "Opens Following and hides the For you tab on Home.",
          ctx.options.settings.layout.hideForYouTab || locked,
          async (checked) => {
            if (!checked && forYouLockRemainingMs(ctx.options.settings.layout.forYouLockUntil) > 0) {
              ctx.setStatus("For You commitment lock is active.");
              ctx.render();
              return;
            }
            ctx.options.settings.layout.hideForYouTab = checked;
            await ctx.save(checked ? "For You tab hidden." : "For You tab restored.");
          }
        );
        if (locked) {
          const input = row.querySelector<HTMLInputElement>('input[type="checkbox"]');
          if (input) {
            input.disabled = true;
            input.setAttribute("aria-disabled", "true");
          }
        }
        return row;
      })(),
      (() => {
        const lockRemaining = forYouLockRemainingMs(ctx.options.settings.layout.forYouLockUntil);
        if (lockRemaining > 0) {
          const formatCountdown = (ms: number): string =>
            ctx.localizedCopy(
              "Locked on Following for {remaining}. Use Reset all preferences in Backup & reset to clear early.",
              { remaining: formatForYouLockRemaining(ms) }
            );
          const row = ctx.dataRow("For You commitment lock", formatCountdown(lockRemaining));
          const description = row.querySelector<HTMLElement>(".av-row-description");
          let timer: ReturnType<typeof setInterval> | undefined;
          let disposed = false;
          ctx.registerCleanup(() => {
            disposed = true;
            if (timer !== undefined) {
              clearInterval(timer);
              timer = undefined;
            }
          });
          // Defer starting the interval until after render mounts the row into the live shadow DOM
          // so search previews that discard unmatched rows never spawn background timers.
          queueMicrotask(() => {
            if (disposed || !row.isConnected) return;
            timer = setInterval(() => {
              if (disposed || !row.isConnected) {
                if (timer !== undefined) {
                  clearInterval(timer);
                  timer = undefined;
                }
                return;
              }
              const left = forYouLockRemainingMs(ctx.options.settings.layout.forYouLockUntil);
              if (left <= 0) {
                if (timer !== undefined) {
                  clearInterval(timer);
                  timer = undefined;
                }
                ctx.render();
                return;
              }
              if (description) {
                description.textContent = formatCountdown(left);
              }
            }, 1000);
          });
          return row;
        }
        return ctx.selectRow(
          "For You commitment lock",
          "0",
          [
            ["0", "Off (unlocked)"],
            ["24h", "Lock for 24 hours"],
            ["72h", "Lock for 3 days"],
            ["168h", "Lock for 7 days"],
            ["720h", "Lock for 30 days"]
          ],
          async (value) => {
            const durationMs = FOR_YOU_LOCK_DURATIONS_MS[value];
            if (!durationMs) {
              ctx.options.settings.layout.forYouLockUntil = 0;
              await ctx.save("For You commitment lock off.");
              return;
            }
            ctx.options.settings.layout.forYouLockUntil = Date.now() + durationMs;
            ctx.options.settings.layout.forceFollowing = true;
            ctx.options.settings.layout.hideForYouTab = true;
            await ctx.save("For You commitment lock active.");
          },
          "Keeps you on Following and hides For you until the timer runs out. Only Reset all preferences ends it early.",
          true,
          "action"
        );
      })(),
      ctx.toggleRow(
        "Open searches on Latest",
        "Shows the newest posts first when you search. If you switch to Top, that search stays there.",
        ctx.options.settings.layout.searchLatest,
        async (checked) => {
          ctx.options.settings.layout.searchLatest = checked;
          await ctx.save(checked ? "New searches open on Latest." : "New searches open on Top.");
        }
      ),
      ctx.selectRow(
        "Reply order",
        ctx.options.settings.layout.replyOrder,
        [
          ["default", "X's order (default)"],
          ["recent", "Newest first"],
          ["likes", "Most liked first"]
        ],
        async (value) => {
          ctx.options.settings.layout.replyOrder = value as ReplyOrder;
          await ctx.save("Reply order updated.");
        },
        "Sorts the replies when you open a post. You can still change the order on the post itself."
      ),
      ctx.toggleRow(
        "Open profile media on Photos",
        "Shows photos first when you open Media on a profile. If you switch to Videos, that profile stays there. X's newer web client already opens Media on photos.",
        ctx.options.settings.layout.mediaPhotos,
        async (checked) => {
          ctx.options.settings.layout.mediaPhotos = checked;
          await ctx.save(checked ? "Profile media opens on Photos." : "Profile media opens the way X does it.");
        }
      ),
      ctx.toggleRow(
        "Expand long posts automatically",
        "Presses Show more for you once you stop scrolling. Replies and quoted posts stay as they are.",
        ctx.options.settings.layout.autoExpandPostText,
        async (checked) => {
          ctx.options.settings.layout.autoExpandPostText = checked;
          await ctx.save(checked ? "Long posts expand automatically." : "Long posts stay collapsed.");
        }
      ),
      ctx.toggleRow(
        "Show the original of translated posts",
        "When X translates a post for you, switches it back to what its author wrote. \"Show translation\" on the post still works.",
        ctx.options.settings.layout.showOriginalText,
        async (checked) => {
          ctx.options.settings.layout.showOriginalText = checked;
          await ctx.save(checked ? "Translated posts show the original." : "Translated posts stay translated.");
        }
      ),
      ctx.toggleRow(
        "Collapse long posts",
        "Shortens tall posts in feeds and adds a button to open each one in place.",
        ctx.options.settings.layout.collapseLongPosts,
        async (checked) => {
          ctx.options.settings.layout.collapseLongPosts = checked;
          await ctx.save(checked ? "Long posts collapsed." : "Long posts shown in full.");
        }
      ),
      ctx.toggleRow(
        "Restore position after Back",
        "Takes you back to the post you were reading when you press Back. Scrolling cancels it.",
        ctx.options.settings.layout.restoreTimelinePosition,
        async (checked) => {
          ctx.options.settings.layout.restoreTimelinePosition = checked;
          await ctx.save(checked ? "Back navigation restores your place." : "Back navigation uses X's position.");
        }
      ),
      ctx.toggleRow(
        "Show read marker",
        "Remembers where you stopped in each feed and marks what's new since then. No unread badges.",
        ctx.options.settings.layout.readMarker,
        async (checked) => {
          ctx.options.settings.layout.readMarker = checked;
          await ctx.save(checked ? "Read marker on." : "Read marker off.");
        }
      ),
      ctx.surfaceRow(
        "Show the marker on",
        "The feeds that remember your place.",
        ctx.options.settings.layout.readMarkerSurfaces,
        async (surfaces) => {
          ctx.options.settings.layout.readMarkerSurfaces = surfaces;
          await ctx.save("Read marker pages saved.");
        }
      ),
      ctx.toggleRow(
        "Open posts from the reply icon only",
        "On X, a click anywhere on a post opens it. With this on, only the reply icon does. Links, buttons, media and quoted posts keep working.",
        ctx.options.settings.layout.openFromReplyOnly,
        async (checked) => {
          ctx.options.settings.layout.openFromReplyOnly = checked;
          await ctx.save(checked ? "Posts open from the reply icon." : "Clicking a post opens it again.");
        }
      ),
      ctx.toggleRow(
        "Focus mode",
        "Outside the hours below, a calm panel covers the timeline. The menus still work, and one click lets you through for five minutes.",
        ctx.options.settings.layout.focusMode,
        async (checked) => {
          ctx.options.settings.layout.focusMode = checked;
          await ctx.save(checked ? "Focus mode on." : "Focus mode off.");
        }
      ),
      (() => {
        const startRow = ctx.textInputRow(
          "Reading hours start",
          "When the timeline opens.",
          ctx.options.settings.layout.focusStart,
          async (value) => {
            ctx.options.settings.layout.focusStart = value;
            await ctx.save("Reading hours saved.");
          }
        );
        const input = startRow.querySelector<HTMLInputElement>("input");
        if (input) {
          input.type = "time";
          input.required = true;
          const validateTime = (): void => {
            const valid = /^([01]\d|2[0-3]):[0-5]\d$/.test(input.value.trim());
            input.setCustomValidity(valid ? "" : ctx.t("Enter a time, such as 9:00 AM."));
            ctx.syncFieldValidity(input);
          };
          input.addEventListener("input", validateTime);
        }
        return startRow;
      })(),
      (() => {
        const endRow = ctx.textInputRow(
          "Reading hours end",
          "When Focus mode covers it again. A time earlier than the start means the next morning.",
          ctx.options.settings.layout.focusEnd,
          async (value) => {
            ctx.options.settings.layout.focusEnd = value;
            await ctx.save("Reading hours saved.");
          }
        );
        const input = endRow.querySelector<HTMLInputElement>("input");
        if (input) {
          input.type = "time";
          input.required = true;
          const validateTime = (): void => {
            const valid = /^([01]\d|2[0-3]):[0-5]\d$/.test(input.value.trim());
            input.setCustomValidity(valid ? "" : ctx.t("Enter a time, such as 9:00 AM."));
            ctx.syncFieldValidity(input);
          };
          input.addEventListener("input", validateTime);
        }
        return endRow;
      })(),
      ctx.integerInputRow(
        "Stop the timeline after",
        "How many posts to show before a button asks if you want more. 0 leaves X's endless scroll alone.",
        ctx.options.settings.layout.timelineStopAfter,
        async (value) => {
          ctx.options.settings.layout.timelineStopAfter = value;
          if (value > 0) {
            await ctx.saveCopy("Timeline stops after {count} posts.", { count: value });
          } else {
            await ctx.save("Timeline scrolls without stopping.");
          }
        },
        { min: 0, max: 1000 }
      ),
      ctx.toggleRow(
        "Writer mode",
        "Fades everything but the composer while you write. Click away and it all comes back.",
        ctx.options.settings.layout.writerMode,
        async (checked) => {
          ctx.options.settings.layout.writerMode = checked;
          await ctx.save(checked ? "Writer mode on." : "Writer mode off.");
        }
      )
  ];
  const layout = ctx.options.settings.layout;
  const singles = {
    money: "hideMoneyNav",
    calls: "hideCallsNav",
    articles: "hideArticlesNav",
    "account-switcher": "hideAccountSwitcher"
  } as const;
  const legacy = Object.entries(singles) as Array<[NavItemId, (typeof singles)[keyof typeof singles]]>;
  // Four of these once had a switch each. Reading both keeps an older choice visible here, and the
  // next change moves it into the one list.
  const hidden = new Set<string>([
    ...layout.hideNavItems,
    ...legacy.filter(([, flag]) => layout[flag]).map(([id]) => id)
  ]);
  rows.push(
    ctx.chipRow(
      "Hide navigation items",
      "Pick the links you don't want in X's left menu.",
      HIDE_NAV_ITEMS,
      [...hidden] as NavItemId[],
      async (next) => {
        layout.hideNavItems = next;
        for (const [, flag] of legacy) layout[flag] = false;
        await ctx.save("Navigation visibility saved.");
      }
    )
  );
  return rows;
}

export function buildPerformanceRows(ctx: PanelContext): HTMLElement[] {
  const rows: HTMLElement[] = [];

  rows.push(
    ctx.toggleRow(
      "Pause video that scrolls out of view",
      "Pauses a video once it leaves the screen and plays it again when it's back. One you paused yourself stays paused.",
      ctx.options.settings.performance.pauseOffscreenVideo,
      async (checked) => {
        ctx.options.settings.performance.pauseOffscreenVideo = checked;
        await ctx.save(checked ? "Offscreen video paused." : "Offscreen video left playing.");
      }
    )
  );

  rows.push(
    ctx.toggleRow(
      "Keep video playing when the tab loses focus",
      "X stops a playing video when you switch tabs. This plays it again when you come back. One you paused yourself stays paused.",
      ctx.options.settings.performance.keepVideoPlaying,
      async (checked) => {
        ctx.options.settings.performance.keepVideoPlaying = checked;
        await ctx.save(checked ? "Video keeps playing." : "Video pauses with the tab.");
      }
    )
  );

  rows.push(
    ctx.toggleRow(
      "Loop videos",
      "Restarts a video when it reaches the end instead of stopping.",
      ctx.options.settings.performance.loopVideos,
      async (checked) => {
        ctx.options.settings.performance.loopVideos = checked;
        await ctx.save(checked ? "Video looping on." : "Video looping off.");
      }
    )
  );

  // This row used to promise that every video played at the highest quality. Aviary can only
  // rewrite an HLS master playlist it actually sees, and a player that fetches one inside a worker
  // never passes through the page agent, so the outcome was never guaranteed. The readout below
  // reports how many playlists were rewritten this session: it states rather than promises.
  rows.push(
    ctx.toggleRow(
      "Play the best video quality",
      "X often picks less than your connection can handle. This plays the highest quality on offer and uses more data.",
      ctx.options.settings.performance.forceVideoQuality,
      async (checked) => {
        ctx.options.settings.performance.forceVideoQuality = checked;
        await ctx.save(checked ? "Best video quality on." : "Best video quality off.");
      }
    )
  );

  const hooks = ctx.options.getPageHooks?.();
  if (hooks && ctx.options.settings.performance.forceVideoQuality) {
    rows.push(
      ctx.dataRow(
        "Videos raised to best quality",
        ctx.localizedCopy("{count} this session", { count: hooks.rewrittenPlaylists })
      )
    );
  }

  return rows;
}

const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;

function readHandleLine(line: string): string {
  return line.trim().replace(/^@/, "").trim();
}

function ruleProblemText(ctx: PanelContext, problem: RuleProblem): string {
  return ctx.localizedCopy(problem.template, { ...problem.values });
}

function ruleLineProblems(ctx: PanelContext, kind: "rules" | "regex", lines: string[]): LineProblem[] {
  return (ctx.options.checkFilterLines?.(kind, lines) ?? []).map(({ line, problem }) => ({
    line,
    text: ruleProblemText(ctx, problem)
  }));
}

export function buildFilterRows(ctx: PanelContext): HTMLElement[] {
  const rows: HTMLElement[] = [];
  rows.push(
    ctx.toggleRow(
      "Enable filters",
      "The main switch for word, media, account and engagement filters.",
      ctx.options.settings.filter.enabled,
      async (checked) => {
        ctx.options.settings.filter.enabled = checked;
        await ctx.save(checked ? "Filters enabled." : "Filters disabled.");
      }
    )
  );

  rows.push(
    ctx.toggleRow(
      "Mute word button on posts",
      "Adds a Mute button to every post. Pick a word from the post to hide others like it. You can undo it.",
      ctx.options.settings.filter.quickMuteAction,
      async (checked) => {
        ctx.options.settings.filter.quickMuteAction = checked;
        await ctx.save(checked ? "Mute word button on." : "Mute word button off.");
      }
    )
  );

  if (!ctx.options.settings.filter.enabled) {
    rows.push(ctx.readonlyRow("Rule status", "Filters are off. You can still write rules here and turn them on later."));
  }

  rows.push(
    ctx.toggleRow(
      "Dim posts you have already seen",
      "Fades posts the second time they scroll past and keeps a copy for Catch up. Hover a faded post to bring it back.",
      ctx.options.settings.filter.dimSeenPosts,
      async (checked) => {
        ctx.options.settings.filter.dimSeenPosts = checked;
        await ctx.save(checked ? "Seen-post dimming on." : "Seen-post dimming off.");
      }
    )
  );

  rows.push(
    ctx.surfaceRow(
      "Dim seen posts on",
      "The pages where seen posts fade.",
      ctx.options.settings.filter.dimSeenSurfaces,
      async (surfaces) => {
        ctx.options.settings.filter.dimSeenSurfaces = surfaces;
        await ctx.save("Seen-post pages saved.");
      }
    )
  );

  if (ctx.options.clearSeenPosts) {
    rows.push(
      ctx.actionRow(
        "Forget seen posts",
        "Every post counts as new again.",
        async () => {
          try {
            await ctx.options.clearSeenPosts!();
            ctx.setStatus("Seen posts forgotten.");
          } catch (error) {
            ctx.options.onError("Could not clear seen posts", error);
            ctx.setStatus("Couldn't clear seen posts.");
          }
        }
      )
    );
  }

  const rulesRow = ctx.textareaRow(
    "Filter rules",
    "One rule per line, such as: text contains spoiler. Matching posts are hidden unless the rule starts with dim:",
    ctx.options.settings.filter.rules,
    async (lines) => {
      ctx.options.settings.filter.rules = lines.slice(0, FILTER_LIST_LIMITS.rules.maxItems);
      await ctx.save("Filter rules saved.");
    }
  );
  rulesRow.querySelector(".av-row-copy")?.append(ruleSyntaxGuide(ctx));
  rows.push(
    ctx.checkLines(rulesRow, (lines) => [
      ...ruleLineProblems(ctx, "rules", lines),
      ...lineLimits(ctx, lines, FILTER_LIST_LIMITS.rules)
    ])
  );

  if (
    ctx.options.exportFilterRules &&
    ctx.options.previewFilterRuleImport &&
    ctx.options.applyFilterRuleImport
  ) {
    rows.push(portableRuleSetRow(ctx));
  }
  if (ctx.options.settings.filter.ruleSets.length > 0) {
    rows.push(ruleSetLayersRow(ctx));
  }

  const expiredRules = ctx.options.getExpiredFilterRules?.() ?? [];
  if (expiredRules.length > 0) {
    rows.push(
      ctx.dataRow(
        "Expired rules",
        expiredRules
          .map((rule) => rule.title ?? rule.source)
          .join(" · ")
      )
    );
    if (ctx.options.renewFilterRules) {
      rows.push(
        ctx.actionRow(
          "Renew expired rules",
          "Gives each expired rule a fresh start from today. Expired rules are never deleted.",
          async () => {
            try {
              const renewed = await ctx.options.renewFilterRules!();
              ctx.setStatusCopy(renewed === 1 ? "Renewed {count} rule." : "Renewed {count} rules.", { count: String(renewed) });
              ctx.render();
            } catch (error) {
              ctx.options.onError("Could not renew filter rules", error);
              ctx.setStatus("Couldn't renew the expired rules.");
            }
          }
        )
      );
    }
  }

  rows.push(
    ctx.checkLines(
      ctx.textareaRow(
        "Keyword rules",
        "One word or phrase per line. Capitals don't matter, and it matches inside longer words.",
        ctx.options.settings.filter.keywordRules,
        async (lines) => {
          ctx.options.settings.filter.keywordRules = lines.slice(0, FILTER_LIST_LIMITS.keywordRules.maxItems);
          await ctx.saveCopy("Saved {count} keyword rules.", {
            count: ctx.options.settings.filter.keywordRules.length
          });
        }
      ),
      (lines) => lineLimits(ctx, lines, FILTER_LIST_LIMITS.keywordRules)
    )
  );

  rows.push(
    ctx.checkLines(
      ctx.textareaRow(
        "Regex rules",
        "One regular expression per line. Use /pattern/flags, or just the pattern to ignore capitals.",
        ctx.options.settings.filter.regexRules,
        async (lines) => {
          ctx.options.settings.filter.regexRules = lines.slice(0, FILTER_LIST_LIMITS.regexRules.maxItems);
          await ctx.saveCopy("Saved {count} regex rules.", {
            count: ctx.options.settings.filter.regexRules.length
          });
        }
      ),
      (lines) => [
        ...ruleLineProblems(ctx, "regex", lines),
        ...lineLimits(ctx, lines, FILTER_LIST_LIMITS.regexRules)
      ]
    )
  );

  rows.push(
    ctx.checkLines(
      ctx.textareaRow(
        "Never filter these accounts",
        "One handle per line, without the @.",
        ctx.options.settings.filter.whitelist,
        async (lines) => {
          ctx.options.settings.filter.whitelist = lines
            .map(readHandleLine)
            .filter((line) => HANDLE_RE.test(line))
            .slice(0, FILTER_LIST_LIMITS.whitelist.maxItems);
          await ctx.saveCopy("Saved {count} accounts that are never filtered.", {
            count: ctx.options.settings.filter.whitelist.length
          });
        }
      ),
      (lines) => [
        ...lines.flatMap((line, index): LineProblem[] => {
          const handle = readHandleLine(line);
          return handle.length === 0 || HANDLE_RE.test(handle)
            ? []
            : [
                {
                  line: index + 1,
                  text: ctx.localizedCopy("\"{value}\" isn't a handle, so it won't be saved.", { value: handle })
                }
              ];
        }),
        ...lineLimits(ctx, lines, { maxItems: FILTER_LIST_LIMITS.whitelist.maxItems })
      ]
    )
  );

  rows.push(
    ctx.selectRow(
      "Premium / verified posts",
      ctx.options.settings.filter.premiumRule,
      FILTER_ACTION_OPTIONS,
      async (value) => {
        ctx.options.settings.filter.premiumRule = ctx.coerceFilterAction(value);
        await ctx.save("Premium filter saved.");
      }
    )
  );

  rows.push(
    ctx.selectRow(
      "Quote posts",
      ctx.options.settings.filter.quotePosts,
      FILTER_ACTION_OPTIONS,
      async (value) => {
        ctx.options.settings.filter.quotePosts = ctx.coerceFilterAction(value);
        await ctx.save("Quote post filter saved.");
      },
      "Posts that quote another post."
    )
  );

  rows.push(
    ctx.selectRow(
      "Reposts",
      ctx.options.settings.filter.reposts,
      FILTER_ACTION_OPTIONS,
      async (value) => {
        ctx.options.settings.filter.reposts = ctx.coerceFilterAction(value);
        await ctx.save("Repost filter saved.");
      },
      "Posts in your timeline because someone reposted them. Quote posts aren't reposts."
    )
  );

  rows.push(
    ctx.selectRow(
      "Reposts of their own posts",
      ctx.options.settings.filter.selfRepost,
      FILTER_ACTION_OPTIONS,
      async (value) => {
        ctx.options.settings.filter.selfRepost = ctx.coerceFilterAction(value);
        await ctx.save("Self-repost filter saved.");
      },
      "When someone reposts a post they wrote to push it back up your timeline."
    )
  );

  rows.push(
    ctx.selectRow(
      "Quotes of their own posts",
      ctx.options.settings.filter.selfQuote,
      FILTER_ACTION_OPTIONS,
      async (value) => {
        ctx.options.settings.filter.selfQuote = ctx.coerceFilterAction(value);
        await ctx.save("Self-quote filter saved.");
      },
      "When someone quotes a post they wrote, usually to bump it. Quotes of anyone else stay."
    )
  );

  rows.push(
    ctx.selectRow(
      "Posts made with AI",
      ctx.options.settings.filter.aiMadePosts,
      FILTER_ACTION_OPTIONS,
      async (value) => {
        ctx.options.settings.filter.aiMadePosts = ctx.coerceFilterAction(value);
        await ctx.save("AI post filter saved.");
      },
      "Posts X labels \"Made with AI\" or \"Made with Grok Imagine\". Aviary goes by that label alone, so an AI post without it stays."
    )
  );

  rows.push(
    ctx.toggleRow(
      "Hide replies with images, GIFs or video",
      "Under a post you open, hides every reply with a photo, a GIF or a video, captioned or not. The post itself stays. This works on its own, even with filters off.",
      ctx.options.settings.filter.hideMediaReplies,
      async (checked) => {
        ctx.options.settings.filter.hideMediaReplies = checked;
        await ctx.save(checked ? "Media replies hidden." : "Media replies shown again.");
      }
    )
  );

  rows.push(
    ctx.toggleRow(
      "Hide replies from @grok",
      "Hides posts written by @grok. Posts from other people that mention Grok stay.",
      ctx.options.settings.filter.hideGrokReplies,
      async (checked) => {
        ctx.options.settings.filter.hideGrokReplies = checked;
        await ctx.save(checked ? "@grok replies hidden." : "@grok replies shown again.");
      }
    )
  );

  rows.push(
    ctx.toggleRow(
      "Show an account's own posts on its profile",
      "On someone's profile and its tabs, a rule that only names that account stops hiding their posts. Rules that also check words or media still apply.",
      ctx.options.settings.filter.ownPostsOnProfile,
      async (checked) => {
        ctx.options.settings.filter.ownPostsOnProfile = checked;
        await ctx.save(checked ? "Own posts shown on profiles." : "Handle rules apply on profiles again.");
      }
    )
  );

  rows.push(
    ctx.selectRow(
      "Say why a post was filtered",
      ctx.options.settings.filter.showReason,
      FILTER_REASON_OPTIONS,
      async (value) => {
        ctx.options.settings.filter.showReason = isFilterReasonMode(value)
          ? value
          : ctx.options.settings.filter.showReason;
        await ctx.save("Filter reason setting saved.");
      },
      "Dimmed posts can name what caught them. The third choice also leaves a one-line note where a post was hidden, and opens the post when you hover or tab to it."
    )
  );

  rows.push(
    ctx.selectRow(
      "Low-engagement posts",
      ctx.options.settings.filter.engagementRule,
      FILTER_ACTION_OPTIONS,
      async (value) => {
        ctx.options.settings.filter.engagementRule = ctx.coerceFilterAction(value);
        await ctx.save("Engagement filter saved.");
      },
      "Posts under the minimum below. If Aviary can't read a post's count, the post stays."
    )
  );

  rows.push(
    ctx.selectRow(
      "Engagement measured in",
      ctx.options.settings.filter.engagementMetric,
      ENGAGEMENT_METRIC_OPTIONS,
      async (value) => {
        ctx.options.settings.filter.engagementMetric = isEngagementMetric(value)
          ? value
          : ctx.options.settings.filter.engagementMetric;
        await ctx.save("Engagement metric saved.");
      },
      "Which of the counts under a post the minimum applies to."
    )
  );

  rows.push(
    ctx.integerInputRow(
      "Minimum engagement",
      "Posts under this count are filtered. 0 leaves every post alone.",
      ctx.options.settings.filter.engagementMin,
      async (value) => {
        ctx.options.settings.filter.engagementMin = value;
        await ctx.saveCopy("Minimum engagement set to {value}.", { value });
      },
      { min: 0, max: 1_000_000 }
    )
  );

  for (const key of FILTER_MEDIA_KEYS) {
    const { label, rowLabel } = FILTER_MEDIA_COPY[key];
    const current = ctx.options.settings.filter.mediaTypes[key] === true;
    rows.push(
      ctx.toggleRow(
        rowLabel,
        "",
        current,
        async (checked) => {
          ctx.options.settings.filter.mediaTypes = {
            ...ctx.options.settings.filter.mediaTypes,
            [key]: checked
          };
          await ctx.saveCopy(
            checked ? "{label} filter on." : "{label} filter off.",
            { label: ctx.t(label) }
          );
        }
      )
    );
  }

  rows.push(
    ctx.surfaceRow(
      "Active on",
      "The pages where filters run.",
      ctx.options.settings.filter.surfaces,
      async (next) => {
        ctx.options.settings.filter.surfaces = next;
        if (next.length > 0) {
          await ctx.saveCopy(
            next.length === 1 ? "Filters active on {count} page." : "Filters active on {count} pages.",
            { count: next.length }
          );
        } else {
          await ctx.save("Filters off on every page.");
        }
      }
    )
  );

  return rows;
}

/** The rule grammar, folded away under the box that needs it. Words a rule must spell stay as code. */
function ruleSyntaxGuide(ctx: PanelContext): HTMLElement {
  const details = ctx.el("details", "av-disclosure");
  details.append(ctx.el("summary", "av-disclosure-summary", ctx.t("Rule syntax")));
  const list = ctx.el("dl", "av-syntax-list");
  const entries: Array<[string, string]> = [
    [ctx.t("Fields"), "text, handle, media, verified, link, ai"],
    [ctx.t("Ways to match"), "contains, is, starts, ends, matches"],
    [ctx.t("Combine"), "and, or, not"],
    [ctx.t("Fade instead of hide"), "dim: text contains giveaway"],
    [ctx.t("Name a rule"), "[Weekend sales] text contains sale"],
    [ctx.t("Make it expire"), "for 7d from 2026-08-19T10:00:00.000Z: text contains sale"],
    [ctx.t("All together"), "[Weekend sales] dim for 7d from 2026-08-19T10:00:00.000Z: text contains sale and media is photo"]
  ];
  for (const [term, example] of entries) {
    const value = ctx.el("dd", "");
    value.append(ctx.el("code", "", example));
    list.append(ctx.el("dt", "", term), value);
  }
  details.append(list);
  return details;
}

/** What **Keep as its own set** would do with the paste, or why it can't. */
function layerPreviewText(ctx: PanelContext, plan: RuleSetImportPlan): string {
  const problem = plan.errors[0];
  if (problem) return ruleProblemText(ctx, problem.problem);
  if (!plan.set) return "";
  return plan.set.existing === null
    ? ctx.localizedCopy("Keeping it as its own set makes the set {title}.", { title: plan.set.title })
    : ctx.localizedCopy("Keeping it as its own set updates {title}, which has {count} rules now.", {
        title: plan.set.title,
        count: plan.set.existing
      });
}

/**
 * The imported sets, each switched on or off, or removed, as a unit. Set names are the user's
 * own text, so they're shown as written and never looked up in the catalog.
 */
function ruleSetLayersRow(ctx: PanelContext): HTMLElement {
  const row = ctx.el("div", "av-row av-row-stack av-rule-layers-row");
  row.dataset.avLabel = "Imported rule sets";
  const copy = ctx.el("span", "av-row-copy");
  copy.append(
    ctx.el("span", "av-row-label", ctx.t("Imported rule sets")),
    ctx.el(
      "span",
      "av-row-description",
      ctx.t("Each set filters beside My rules. Switch one off to stop only its rules.")
    )
  );
  const list = ctx.el("ul", "av-rule-layers");
  const sets = ctx.options.settings.filter.ruleSets;
  for (const set of sets) {
    const item = ctx.el("li", "av-rule-layer");
    const toggle = ctx.el("label", "av-rule-layer-toggle");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = set.enabled;
    const name = ctx.el("span", "av-rule-layer-name");
    name.textContent = set.title;
    name.title = set.title;
    name.dir = "auto";
    toggle.append(input, name);
    const count = set.lines.filter((line) => !line.startsWith("#")).length;
    const meta = ctx.el(
      "span",
      "av-rule-layer-meta",
      set.source
        ? ctx.localizedCopy("{count} rules, from {source}", { count, source: set.source })
        : ctx.localizedCopy("{count} rules", { count })
    );
    meta.title = meta.textContent ?? "";
    meta.dir = "auto";
    const remove = ctx.button("Remove", "av-button av-button-secondary");
    remove.type = "button";
    remove.setAttribute("aria-label", ctx.localizedCopy("Remove {title}", { title: set.title }));
    // The sets are stored as one list, so a change goes through the stored copy when it can; a
    // save from this panel's copy would drop a set another tab kept since the panel opened.
    const change = (next: { enabled: boolean } | { remove: true }, done: string, control: HTMLElement): void => {
      control.setAttribute("aria-busy", "true");
      void ctx.options
        .changeFilterRuleSet!(set.id, next)
        .then(({ sets: stored, found }) => {
          ctx.options.settings.filter.ruleSets = stored.map((entry) => ({ ...entry, lines: [...entry.lines] }));
          ctx.render();
          ctx.setStatus(found ? done : "Rule set removed.");
        })
        .catch((error: unknown) => {
          control.removeAttribute("aria-busy");
          input.checked = set.enabled;
          ctx.options.onError("Control Center could not save settings", error);
          ctx.setStatus("Couldn't save settings. Try again.");
        });
    };
    input.addEventListener("change", () => {
      if (ctx.guardDraft()) {
        input.checked = set.enabled;
        return;
      }
      if (ctx.options.changeFilterRuleSet) {
        change({ enabled: input.checked }, input.checked ? "Rule set on." : "Rule set off.", input);
        return;
      }
      set.enabled = input.checked;
      void ctx.save(input.checked ? "Rule set on." : "Rule set off.");
    });
    remove.addEventListener("click", () => {
      if (ctx.guardDraft()) return;
      if (ctx.options.changeFilterRuleSet) {
        change({ remove: true }, "Rule set removed.", remove);
        return;
      }
      ctx.options.settings.filter.ruleSets = sets.filter((entry) => entry.id !== set.id);
      void ctx.save("Rule set removed.");
    });
    item.append(toggle, meta, remove);
    list.append(item);
  }
  row.append(copy, list);
  return row;
}

function portableRuleSetRow(ctx: PanelContext): HTMLElement {
  const row = ctx.el("div", "av-row av-row-stack av-rule-set-row");
  row.dataset.avLabel = "Portable rule set";
  const copy = ctx.el("span", "av-row-copy");
  copy.append(
    ctx.el("span", "av-row-label", ctx.t("Portable rule set")),
    ctx.el(
      "span",
      "av-row-description",
      ctx.t("Save your rules as plain text, or paste a set and preview it before you add or replace anything.")
    )
  );

  const textarea = document.createElement("textarea");
  textarea.className = "av-textarea av-rule-set-input";
  textarea.value = ctx.state.pendingFilterRuleImport;
  textarea.placeholder = ctx.t("Paste rules here");
  textarea.rows = 4;
  textarea.spellcheck = false;
  textarea.setAttribute("aria-label", ctx.t("Portable rule set"));

  const actions = ctx.el("div", "av-rule-set-actions");
  const exportButton = ctx.button("Export .txt", "av-button av-button-secondary");
  exportButton.type = "button";
  const previewButton = ctx.button("Preview", "av-button av-button-secondary");
  previewButton.type = "button";
  const addButton = ctx.button("Add rules", "av-button av-button-primary");
  addButton.type = "button";
  const replaceButton = ctx.button("Replace rules", "av-button av-button-secondary");
  replaceButton.type = "button";
  const layerButton = ctx.button("Keep as its own set", "av-button av-button-secondary");
  layerButton.type = "button";
  const previewCopy = ctx.el("div", "av-rule-set-preview", ctx.t("Paste rules to see both import choices."));
  previewCopy.setAttribute("role", "status");
  previewCopy.setAttribute("aria-live", "polite");

  const showPreview = (): void => {
    const preview = ctx.state.pendingFilterRulePreview;
    addButton.disabled = !preview || preview.add.errors.length > 0;
    replaceButton.disabled = !preview || preview.replace.errors.length > 0;
    layerButton.disabled = !preview || preview.layer.errors.length > 0;
    previewCopy.dataset.avState = "ready";
    if (!preview) {
      previewCopy.textContent = ctx.t("Paste rules to see both import choices.");
      return;
    }
    const parseErrors = preview.replace.errors;
    if (parseErrors.length > 0) {
      previewCopy.dataset.avState = "error";
      previewCopy.replaceChildren(
        ctx.lineProblemList(
          parseErrors.map((error) => ({ line: error.line, text: ruleProblemText(ctx, error.problem) }))
        )
      );
      return;
    }
    if (preview.add.errors.length > 0) {
      previewCopy.dataset.avState = "error";
      const problem = preview.add.errors[0]!;
      previewCopy.textContent = ctx.localizedCopy(
        "{imported} rules found. Replace is ready. Add is blocked at line {line}: {error}",
        {
          imported: preview.imported,
          line: problem.line,
          error: ruleProblemText(ctx, problem.problem)
        }
      );
      return;
    }
    const summary = ctx.localizedCopy(
      "{imported} rules found, {duplicates} of them already here. Add puts in {added}. Replace swaps {replaced} for {total}.",
      {
        imported: preview.imported,
        added: preview.add.added,
        duplicates: preview.add.duplicates,
        replaced: preview.replace.replaced,
        total: preview.replace.total
      }
    );
    previewCopy.textContent = `${summary} ${layerPreviewText(ctx, preview.layer)}`;
  };

  textarea.addEventListener("input", () => {
    ctx.state.pendingFilterRuleImport = textarea.value;
    ctx.state.pendingFilterRulePreview = null;
    showPreview();
  });

  exportButton.addEventListener("click", () => {
    if (ctx.guardDraft()) return;
    exportButton.disabled = true;
    exportButton.setAttribute("aria-busy", "true");
    void ctx.options
      .exportFilterRules!()
      .then((result) => {
        ctx.setStatusCopy("Rule set exported: {filename} ({count} lines).", {
          filename: result.filename,
          count: result.rules
        });
      })
      .catch((error: unknown) => {
        ctx.options.onError("Could not export filter rules", error);
        ctx.setStatus("Couldn't export the rule set.");
      })
      .finally(() => {
        exportButton.disabled = false;
        exportButton.removeAttribute("aria-busy");
      });
  });

  previewButton.addEventListener("click", () => {
    try {
      ctx.state.pendingFilterRuleImport = textarea.value;
      ctx.state.pendingFilterRulePreview = ctx.options.previewFilterRuleImport!(
        textarea.value,
        ctx.options.settings.filter.rules,
        ctx.options.settings.filter.ruleSets
      );
      showPreview();
      const errors = ctx.state.pendingFilterRulePreview.replace.errors.length;
      ctx.setStatus(errors > 0 ? "Rule set needs attention." : "Rule-set preview ready.");
    } catch (error) {
      ctx.options.onError("Could not preview filter rules", error);
      ctx.setStatus("Couldn't preview the rule set.");
    }
  });

  const apply = (mode: "add" | "replace" | "layer", button: HTMLButtonElement): void => {
    if (ctx.guardDraft()) return;
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    void ctx.options
      .applyFilterRuleImport!(textarea.value, mode)
      .then((plan) => {
        if (plan.errors.length > 0) {
          ctx.state.pendingFilterRulePreview = ctx.options.previewFilterRuleImport!(
            textarea.value,
            ctx.options.settings.filter.rules,
            ctx.options.settings.filter.ruleSets
          );
          showPreview();
          ctx.setStatus("Rule set needs attention.");
          return;
        }
        if (plan.ruleSets) {
          ctx.options.settings.filter.ruleSets = plan.ruleSets.map((set) => ({ ...set, lines: [...set.lines] }));
        } else {
          ctx.options.settings.filter.rules = [...plan.lines];
        }
        ctx.state.pendingFilterRuleImport = "";
        ctx.state.pendingFilterRulePreview = null;
        ctx.render();
        if (mode === "layer" && plan.set) {
          ctx.setStatusCopy(
            plan.set.existing === null ? "Kept {count} rules as the set {title}." : "Updated the set {title}: {count} rules.",
            { count: plan.total, title: plan.set.title }
          );
        } else if (mode === "add") {
          ctx.setStatusCopy("Added {count} rules.", { count: plan.added });
        } else {
          ctx.setStatusCopy("Replaced the rule set with {count} rules.", { count: plan.total });
        }
      })
      .catch((error: unknown) => {
        ctx.options.onError("Could not import filter rules", error);
        ctx.setStatus("Couldn't import the rule set.");
      })
      .finally(() => {
        button.disabled = false;
        button.removeAttribute("aria-busy");
      });
  };

  addButton.addEventListener("click", () => apply("add", addButton));
  let replaceArmed = false;
  let replaceDisarmTimer: ReturnType<typeof setTimeout> | undefined;
  const clearReplaceTimer = (): void => {
    if (replaceDisarmTimer !== undefined) {
      clearTimeout(replaceDisarmTimer);
      replaceDisarmTimer = undefined;
    }
  };
  ctx.registerCleanup(clearReplaceTimer);
  const replaceCancelButton = ctx.button("Cancel", "av-button av-button-secondary");
  replaceCancelButton.type = "button";
  replaceCancelButton.hidden = true;
  const disarmReplace = (focusButton = false): void => {
    clearReplaceTimer();
    const root = row.getRootNode();
    const activeEl = root instanceof ShadowRoot || root instanceof Document ? root.activeElement : null;
    const hadFocus = activeEl === replaceCancelButton;
    replaceArmed = false;
    replaceButton.classList.remove("av-button-danger");
    replaceButton.classList.add("av-button-secondary");
    replaceButton.textContent = ctx.t("Replace rules");
    replaceCancelButton.hidden = true;
    if ((focusButton || hadFocus) && replaceButton.isConnected) {
      replaceButton.focus({ preventScroll: true });
    }
  };
  replaceCancelButton.addEventListener("click", () => {
    disarmReplace(true);
  });
  replaceButton.addEventListener("click", () => {
    if (!replaceArmed) {
      if (ctx.guardDraft()) return;
      replaceArmed = true;
      replaceButton.classList.remove("av-button-secondary");
      replaceButton.classList.add("av-button-danger");
      replaceButton.textContent = asQuestion(ctx.t("Replace rules"), ctx.settings.i18n.locale);
      replaceCancelButton.hidden = false;
      clearReplaceTimer();
      replaceDisarmTimer = setTimeout(() => disarmReplace(false), 8000);
      return;
    }
    disarmReplace(false);
    apply("replace", replaceButton);
  });
  layerButton.addEventListener("click", () => apply("layer", layerButton));
  actions.append(exportButton, previewButton, addButton, layerButton, replaceButton, replaceCancelButton);
  const editor = ctx.el("div", "av-rule-set-editor");
  editor.append(textarea, actions, previewCopy);
  row.append(copy, editor);
  showPreview();
  return row;
}

export function buildCatchUpRows(ctx: PanelContext): HTMLElement[] {
  const rows: HTMLElement[] = [];
  const status = ctx.options.getCatchUpStatus?.();
  if (!status?.tracking) {
    rows.push(
      ctx.emptyRow(
        "Catch-up is waiting",
        "Turn on Dim posts you have already seen in Content filters. Catch up then keeps the posts you scroll past."
      )
    );
  } else {
    rows.push(
      ctx.dataRow(
        "Posts available",
        status.records === 1
          ? ctx.localizedCopy("{count} rendered post kept locally for 30 days.", { count: status.records })
          : ctx.localizedCopy("{count} rendered posts kept locally for 30 days.", { count: status.records })
      )
    );
  }
  if (ctx.options.openCatchUp) {
    rows.push(
      ctx.actionRow(
        "Open catch-up digest",
        "Look back over a stretch of time, sort by kind or author, and open any post. Nothing is loaded from X.",
        async () => {
          const result = ctx.options.openCatchUp!();
          ctx.setStatusCopy(
            result.count === 1
              ? "Catch-up opened with {count} post."
              : "Catch-up opened with {count} posts.",
            { count: result.count }
          );
        },
        "The catch-up digest couldn't be opened. Nothing was lost, so reload the page and try again."
      )
    );
  }
  rows.push(
    ctx.readonlyRow(
      "What it includes",
      "Every post Aviary saw in this profile. Filtered posts are here too, with the reason."
    )
  );
  return rows;
}

export function buildHiddenPostRows(ctx: PanelContext): HTMLElement[] {
  const rows: HTMLElement[] = [];
  rows.push(
    ctx.toggleRow(
      "Hide dismissed posts",
      "Keeps posts you hid collapsed so the next post rises to the top.",
      ctx.options.settings.hidden.enabled,
      async (checked) => {
        ctx.options.settings.hidden.enabled = checked;
        await ctx.save(checked ? "Hidden posts applied." : "Hidden posts revealed.");
      }
    )
  );

  rows.push(
    ctx.toggleRow(
      "Show hide buttons",
      "Adds a Hide button beside every post's More menu.",
      ctx.options.settings.hidden.buttons,
      async (checked) => {
        ctx.options.settings.hidden.buttons = checked;
        await ctx.save(checked ? "Hide buttons on." : "Hide buttons off.");
      }
    )
  );

  rows.push(
    ctx.surfaceRow(
      "Active on",
      "The pages where hiding works.",
      ctx.options.settings.hidden.surfaces,
      async (next) => {
        ctx.options.settings.hidden.surfaces = next;
        await ctx.save(
          next.length > 0
            ? "Hidden post pages saved."
            : "Hiding off on every page."
        );
      },
      ["status"]
    )
  );

  rows.push(
    ctx.integerInputRow(
      "Maximum remembered posts",
      "Past this number, the oldest are forgotten (100 to 50,000).",
      ctx.options.settings.hidden.maxEntries,
      async (value) => {
        ctx.options.settings.hidden.maxEntries = value;
        await ctx.saveCopy("Hidden post limit set to {count}.", {
          count: ctx.options.settings.hidden.maxEntries
        });
      },
      // The same range the description states and the normalizer clamps to. Without it the panel
      // accepted anything, confirmed it, and let the next reload substitute a different number.
      { min: 100, max: 50_000 }
    )
  );

  const status = ctx.options.getHiddenPostsStatus?.();
  if (!status) {
    rows.push(ctx.readonlyRow("Hidden posts", "Hidden posts aren't available in this build."));
    return rows;
  }

  rows.push(
    ctx.dataRow(
      "Hidden posts stored",
      status.updatedAt
        ? ctx.localizedCopy("{total} · updated {time}", {
            total: status.total,
            time: ctx.formatWhen(status.updatedAt)
          })
        : String(status.total)
    )
  );

  if (ctx.options.undoLastHide) {
    rows.push(
      ctx.restWhenEmpty(
        ctx.actionRow("Undo last hide", "Restores the most recently hidden post.", async () => {
          try {
            const result = await ctx.options.undoLastHide!();
            if (result.restored) {
              if (result.handle) {
                ctx.setStatusCopy("Restored @{handle}.", { handle: result.handle });
              } else {
                ctx.setStatus("Restored the last hidden post.");
              }
            } else {
              ctx.setStatus("Nothing left to restore.");
            }
            ctx.render();
          } catch (error) {
            ctx.options.onError("Could not undo the last hide", error);
            ctx.setStatus("Couldn't undo the last hide.");
          }
        }),
        status.total === 0
      )
    );
  }

  for (const entry of status.recent) {
    const row = ctx.el("div", "av-row av-row-stack");
    const copy = ctx.el("span", "av-row-copy");
    copy.append(
      ctx.el("span", "av-row-label", entry.handle ? `@${entry.handle}` : ctx.t("Unknown account")),
      ctx.el(
        "span",
        "av-row-description",
        `${ctx.formatWhen(entry.hiddenAt)} · ${entry.text.length > 0 ? entry.text : ctx.t("(no text)")}`
      )
    );
    const restore = ctx.el("button", "av-button av-button-secondary", ctx.t("Restore")) as HTMLButtonElement;
    restore.type = "button";
    restore.addEventListener("click", () => {
      restore.disabled = true;
      restore.setAttribute("aria-busy", "true");
      void ctx.options
        .unhidePost?.(entry.key)
        .then((restored) => {
          ctx.setStatus(restored ? "Post restored." : "That post was already restored.");
          ctx.render();
        })
        .catch((error: unknown) => {
          ctx.options.onError("Could not restore the post", error);
          ctx.setStatus("Couldn't restore the post.");
          restore.disabled = false;
          restore.removeAttribute("aria-busy");
        });
    });
    row.append(copy, restore);
    rows.push(row);
  }

  if (ctx.options.clearHiddenPosts) {
    rows.push(
      ctx.restWhenEmpty(
        ctx.confirmActionRow(
          "Clear hidden posts",
          "Forgets every hidden post and brings them all back.",
          async () => {
            try {
              const removed = await ctx.options.clearHiddenPosts!();
              ctx.setStatusCopy(
                removed === 1 ? "Cleared {removed} hidden post." : "Cleared {removed} hidden posts.",
                { removed }
              );
              ctx.render();
            } catch (error) {
              ctx.options.onError("Could not clear hidden posts", error);
              ctx.setStatus("Couldn't clear hidden posts.");
            }
          }
        ),
        status.total === 0
      )
    );
  }

  return rows;
}
