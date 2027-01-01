# Research — Aviary
Date: 2027-01-01. Replaces the 2026-12-31 pass, whose items (F497 to F506) all shipped in v1.56.0 and v1.56.1.

Confidence labels: **Verified** means the code was read here and the outside source was opened, or the behavior was seen in a live browser this pass. **Likely** means one link in the chain is inferred. **Assumption** has no direct evidence. **Needs live validation** means it still has to be seen on an x.com page in the right state. All dates are US Eastern.

Live checks this pass, all read-only and recording only structure (counts and attribute names, no post text or ids):
- A signed-in headless Brave probe on a copy of the maintainer's profile (deleted after) with Aviary 1.56.1. Pages checked: Home, a post, a profile, search, Notifications, `/i/bookmarks` and `/i/history`.
- A logged-out Playwright Chromium probe with a fresh profile and the same build. Pages checked: `/`, `/i/flow/login`, `/explore`, a profile and a post.

## Executive Summary

Aviary v1.56.1 is the current release. It reads both of X's web clients and fixed the signed-in media collapse the day it was found. The big finding this pass is that "which client" is no longer a property of signed-in versus logged-out. X is running an experiment that assigns each account to one client and moves accounts back and forth. The maintainer's own test account had the rebuilt client from 2026-12-16 through at least 2026-12-24 (Aviary's repo notes and its December log), and today it has the older one on every page. Control Panel for Twitter, a uBlock Origin team member and several Reddit threads describe the same shuffle. So every signed-in user can land on either client on any load, and logged-out visitors always get the rebuilt one.

That makes two verified bugs on the rebuilt client matter more than they seemed:
- Logged out, selector health shows a red "Required parts missing" toast on every page, including pages that render fine.
- The browser-level rule meant to block X's ad logger can't act on `api.x.com`, where the rebuilt client sends it, because the manifests don't grant that host.

The direction for the next release: fix those two, teach cleanup three more reasons to stop, and record which client a tab had so reports can be read. After that, the rebuilt client's new Grok and Premium placements, and a userscript that has run out of size budget.

Top opportunities, in order:

1. **Stop the false selector-health toast (F507).** Verified live: the toast appeared on all five logged-out pages. The rebuilt client's logged-out navigation carries none of the markers the check requires.
2. **Let the ad-logger rule reach `api.x.com` (F508).** Verified in Chrome's docs and the manifests. The page-side guard still covers it, so the gap is the backup layer.
3. **Stop cleanup at identity checks, Cloudflare rate-limit pages and dropped connections (F509).** Verified in code, with the new wording from user reports. Needs live validation of the exact web copy.
4. **Take minimatch 11.0.33 (F510).** Two advisories published only on minimatch's repo cover the locked 11.0.25. Verified. Dev-only.
5. **Record which X client a tab had (F511), and fix the docs that say X replaced its app outright (F512).** Verified.
6. **Keep a repeatable probe for both clients (F513).** Control Panel's code shows X serves the rebuilt client at `/i/oauth2/authorize` even to accounts on the older one, but only in that tab: "it goes away if you refresh or close the tab" (its v4.99.10 notes), so it can't test a first page load. Verified in its source and release notes.
7. **Catch the rebuilt client's Grok buttons and Grok Bot offer (F514, F515).** Likely, needs live validation.
8. **Warn when x.com access is switched off (F516)** and **move the userscript's translations out of its body (F517).** Verified.

## Product Map

- **Core workflows**
  - Read with less noise: themes, layout width, hide and dim rules, seen posts, restored view counts, Catch up.
  - Save media: photo and video buttons, filename templates, a queue with history, a profile gallery, an optional local yt-dlp helper.
  - Keep a local library: saved posts and mirrored bookmarks, capture, X archive import, text and meaning search, more than ten export formats.
  - Clean up an account through X's own buttons after saving a copy.
- **User personas** (Likely, from the shipped presets): daily readers, media archivists, writers, researchers who need records they can check, and people clearing old history.
- **Platforms and distribution:** Chromium 111+, Firefox 153+ (Android 142+), Tampermonkey and Violentmonkey. GitHub releases only, no CRX since 1.55.0 (F375). Chrome now ships every two weeks: 160 on 2027-01-05, 161 on 2027-01-19.
- **Key integrations and data flows:** a MAIN-world page agent passively reads responses X already requested, plus the rebuilt client's server-rendered JSON stream, and hands bounded copies to the extension. The library lives in extension IndexedDB or the manager's storage. aria2, yt-dlp, Bluesky, Mastodon and AI providers stay off until set up. An uncommitted Firefox consent change (F439) sits in the checkout.
- **Size:** 96,690 lines of TypeScript under `src/`, 264 test files, zero runtime dependencies, no TODO or FIXME markers. The userscript is 3,710,274 bytes against a 3,720,000-byte budget (`tools/preflight.mjs:103`).

## Competitive Landscape

Dates were read from each project's own page or the GitHub API on 2027-01-01.

**Control Panel for Twitter** (v4.99.10, 2026-12-25)
- Does well: still the fastest to follow X. Its notes treat the new UI as a per-account state, and its source tells the two clients apart by which entry script X loads (`abs.twimg.com/x-web/x-web/entry-client*.js`).
- Learn from: it skips X's non-app pages (`/account/access`, `/i/oauth2/authorize`, terms and privacy) before running anything. Its `/i/xweb` redirect to `/i/oauth2/authorize` puts a tab on the rebuilt client and then moves within the page to `/home`. The notes say "it goes away if you refresh or close the tab", so it's a test route for in-app navigation only.
- Avoid: shipping that redirect to users. It chooses the client for them.

**OldTweetDeck** (PR #594, 2026-12-31; #588, 2026-12-25; #584)
- Does well: honest notes. PR #594 was tested signed in and says "X served the Vite client in my tests".
- Learn from: #588 and #584 report X's new human-verification walls (biometrics, hand gestures, a QR code). Cleanup has to recognize them.
- Avoid: polling search columns, which users there suspect of triggering those walls.

**Stevo's AI Blocklist and X Dim Mode** (#397, 2026-12-30; `9910eaf`, 2026-12-31; X Dim Mode v2.0.0, 2026-12-01)
- Do well: AI and dim-theme coverage across both clients.
- Learn from:
  - #397: on accounts with the new UI, a Grok icon sits on post action bars.
  - X Dim Mode's source puts Grok on "a button in every post's header ("Explain this post")".
  - `9910eaf` hides a sidebar aside linking to `/i/premium_sign_up?referring_page=grok-bot-offer`.
- Avoid: class-name selectors like `9910eaf`'s, which break on X's next build.

**TwitterMediaHarvest** (v4.5.16, 2026-12-30; #429, 2027-01-01)
- Does well: ships a signed `.xpi` on its GitHub releases that updates itself, the model F125 needs.
- Learn from: #429 asks for XMP metadata written into saved images. Greasy Fork's Twitter/X Media Downloader (script 529453) already does it.
- Avoid: nothing new.

**Cyd and tmd** (Cyd PR #770, 2027-01-01; tmd `b042895`, 2026-12-28)
- Do well: cleanup and download runners that survive bad network days.
- Learn from: Cyd pauses on an internet outage "instead of archiving error pages". tmd detects the Cloudflare 1015 page X's edge returns for an IP-level 429 and backs off from 30 seconds to 5 minutes.
- Avoid: Cyd's OAuth-free desktop model needs its own browser. Aviary's in-page runner doesn't.

**x-downloader and feedsieve** (`47e2ace`, 2027-01-01; feedsieve commits 2026-12-30 and 2026-12-31)
- Do well: x-downloader added downloads "next to Share" in X's full-screen photo viewer.
- Learn from: feedsieve had to handle that viewer's Share button sitting outside the post.
- Avoid: nothing found.

**Refined GitHub** (adjacent; `hotfix.tsx`, 2026-12-14)
- Does well: a data-only list (`broken-features.csv`: "Feature name, Issue describing bug, Minimum working version") that switches off a broken feature without a release. The options page shows "This feature was disabled until version…".
- Learn from: Aviary's opt-in update check already reads one file from GitHub, so a kill list needs no new permission.
- Avoid: fetching code. The list must stay data.

**Reddit Enhancement Suite** (adjacent; PRs #5780 and #5782, 2026-12-30)
- Does well: runs on two Reddit clients.
- Learn from: #5782 hides "Options that do nothing on new Reddit" when settings open there. #5780 stops counting a notice's day from the first show, "because Reddit's bot check page can load first".
- Avoid: nothing found.

**Paid bookmark and archive tools** (Dewey, Tweetsmash, Raindrop, Matter, ContextBolt, Thread Reader App; all read 2027-01-01)
- Do well:
  - Folders: Dewey will "Bring your folders from X", and Tweetsmash exports "Twitter Blue bookmark folders".
  - PDF: Thread Reader's premium saves "threads to PDF". Aviary's standalone snapshot already has a print stylesheet (`src/features/export/document-page.ts:277`: posts don't split across pages and links print their targets), so saving one as PDF through the browser's print dialog already works. Only the docs don't say so (F512).
  - AI access: Matter will "Give your agents access to your library with our API and CLI." ContextBolt charges to connect a library "to your AI".
- Learn from: MCP or agent access is the newest paywall. SingleFile v1.52.0 (2026-12-30) shows the local version, saving to the user's own MCP server.
- Avoid: cloud storage of reading history.

**Paid cleanup tools** (TweetDeleter, TweetEraser, delete.tweets.app, read 2027-01-01)
- Do well: selection.
  - delete.tweets.app: "Search (Keyword/Regex/ Users/Mentions)".
  - TweetEraser: "Exclude up to 100 individual tweets from deletion".
  - TweetDeleter charges "+$ 5.99 / mo" to keep deleted posts, which Aviary does for free.
- Learn from: Aviary's keep rules cover age, likes, reposts and the pinned post only.
- Avoid: OAuth access to the account.

## Reported Issues

Aviary's own tracker had no issues or pull requests on 2027-01-01. These reports come from similar projects, and each was traced to Aviary's code.

| Report | Signal | Aviary today | Item |
|---|---|---|---|
| Control Panel #972 (2026-11-11): the extension "DOES work when I switch to my alt account". r/uBlockOrigin 1yy8eze (2026-12-31): "they sometimes shuffle people between both". r/Twitter 1ytu8e0 (2026-12-26 to 2027-01-01) | Cluster | Both adapters run by DOM feature, so a flip needs no reset (Verified). Diagnostics don't say which client; README:164 says X "replaced its web app outright" | F511, F512 |
| Live logged-out probe, 2027-01-01 | Verified | Error toast on `/`, `/i/jf/onboarding/web` and fully rendered profile and post pages | F507 |
| Chrome DNR docs: with `declarativeNetRequestWithHostAccess` "you must request host permissions before you can perform any action on a host" | Verified | `AD_LOGGER_RULE` matches `api.x.com` (`src/extension/ad-rule.ts:74`). `host_permissions` lists only x.com, twitter.com and pro.x.com. Smoke tests fire only the `x.com/i/api` URL | F508 |
| r/Twitter mega thread 1y9ufh2: "Your account is waiting for an identity check that only works in the X app." OldTweetDeck #588, #584 | Cluster (about six comments plus two trackers) | `ACCOUNT_LOCKED_RE` (`src/features/account-cleanup/dom.ts:300`) has no such wording and doesn't scan dialogs | F509 |
| Cyd PR #770 (outage), tmd `b042895` (Cloudflare 1015) | Shipped fixes | No offline check and no 1015 match anywhere in `src/features/account-cleanup` | F509 |
| minimatch GHSA-58cg-cf7x-xrp8 (medium, 2026-12-31) and GHSA-j45f-28x4-x885 (low, 2026-12-29) | Repo-only advisories | Lock has 11.0.25, affected by both | F510 |
| Stevo's AI Blocklist #397, X Dim Mode `content.js` | Two projects | Hide Grok matches the older client's `aria-label="Grok actions"` only (`src/features/layout/declutter.ts:533-541`) | F514 |
| Stevo's AI Blocklist `9910eaf` | Shipped rule | `HOUSE_PROMO_SELECTOR` (`src/features/privacy/ad-protection.ts:20`) has no Grok Bot offer aside; nothing matches `inlinePrompt` | F515 |
| Chrome Status 5168812180766720 (2026-12-03), per-site access toggle in the toolbar | Shipped platform change | Options page checks media, helper and update hosts only, never x.com | F516 |
| x-downloader `47e2ace`, feedsieve | Shipped features | No handling of X's full-screen media dialog in `src/features/media` | F520 |
| TwitterMediaHarvest #429, Greasy Fork 529453 | New request | Sidecar files only (`src/features/media/sidecar.ts`) | F523 |
| r/Twitter 1yvkgk0 (11 points): normal replies "flagged as spam" | Cluster | Nothing presses X's "probable spam" control | Rejected (the press makes X fetch the replies) |
| r/Twitter 1y9ufh2: the unread highlight "was so soft it was basically unnoticeable" | Single, accessibility | No notification rule in `theme.ts` | F525 |
| tweetdelete #1: deletions reappeared, "including tweets I deleted by hand" | Single, backed by r/Twitter 1yws6tc | Cleanup has a same-run verification reload (`runner.ts:1196`) but nothing later | F531 |
| r/Twitter 1ywaf2m (7 comments): videos stall at about 20 seconds with uBO on | Cluster | Aviary's DNR rule blocks only `promoted_content/log.json`. Unverified with Aviary alone | Live check |
| Imagus-Reborn #208 (8 comments): multi-image saves lost `username_postid` names on the new client | Cluster on one issue | Filename templates on rebuilt-client carousels unverified | Live check |
| darkreader #16416: reply thread lines vanish on the new look | Small cluster | Noir hides X's connector on purpose (`theme.ts:736`, `:948`); whether a replacement shows is unverified | Live check |
| r/Twitter 1ywpycx: reply ads with a black "More info" bar | Single | Aviary marks ads from response data (`src/platform/ad-marks.ts`), so the label is a fallback only | Live check |
| r/Twitter 1ypp31u: mass block-chain tool | Single | Rejected (bulk writes to X) | none |

## Security, Privacy, and Reliability

- **Ad-logger backup layer is dead on the rebuilt client (Verified).** See F508. The page-world guard matches `api.x.com` (`xApiPath`, `src/page/page-agent.ts:242`), so XHR and fetch from the page are still stopped. Beacons or worker requests the page agent can't wrap are what the DNR rule exists for, and those go through on `api.x.com`. The rule also names `www.x.com` and `www.twitter.com`, which the manifests don't cover either. Adding a host has an upgrade cost: Firefox doesn't show hosts an update adds ("if an extension update requests new host permissions, these are not shown to the user", MDN, Firefox bug 1893232), so upgraded Firefox installs need a runtime grant (F516). Chrome disables a packed extension whose update adds a warning, but Aviary ships no CRX, and unpacked loads aren't disabled.
- **minimatch (Verified, dev-only).** GHSA-58cg-cf7x-xrp8, "magic pattern plus unclosed [ remains quadratic", affects `>= 11.0.0, <= 11.0.31` (fixed 11.0.33). GHSA-j45f-28x4-x885 affects `<= 11.0.30` (fixed 11.0.31). Neither shows in GitHub's global database yet, so `npm audit` is silent. minimatch only reaches Aviary through ESLint on its own globs, so the practical risk is nil. The repo notes allow skipping npm's 7-day hold for an exact security fix (`d326da9` did it for 11.0.25).
- **Node (Verified, low).** Node's 2026-12-09 security release fixed several HIGH issues in 22.x, 24.x and 26.x, in versions 22.24.0, 24.24.0 and 26.15.0. `engines` still allows `^22.23.2` and `^24.18.1`, older than those. `.node-version` pins 24.24.0, and the only server Aviary runs in Node is the loopback yt-dlp helper (plain HTTP, no TLS or HTTP/2), so this is a floor fix only (F518).
- **Cleanup reliability.** Three ways a run can misread a stop: X's new identity and human checks, Cloudflare's 1015 page, and a dropped connection. Each either goes unnoticed or gets spent on automatic reloads and blamed on X (F509). A content script can't run on the browser's own error page, so a dropped connection has to be caught in X's page before the runner navigates. X localizes its challenge pages, so route and page structure should come before wording.
- **Userscript managers (Verified, defended).** Violentmonkey's newest stable is 2.50.0 (2026-10-26). "fix GM_download in Firefox (again)" is only in beta 2.50.3. Aviary's `tryGmDownload` (`src/features/media/downloader.ts:661`) falls through on error and bounds silent stalls with a timeout, so a broken manager download degrades to the fallback. Tampermonkey 5.5 on Chrome "prompts for the optional download permission" on the first save, worth one line in `docs/INSTALL.md` (F512). ScriptCat 1.6.0-beta moved page-script GM APIs into "an environment that web pages cannot reach". Aviary doesn't list ScriptCat, so no item.
- **Chrome IndexedDB on SQLite (Verified, unaffected).** Aviary keeps one database with one store (`src/platform/durable-storage.ts:203`), and Playwright 1.66.1's Chromium 161 already runs the large-library tests on the new backend.
- **Firefox on-device ML (Verified).** Firefox removed its trialML extension API on 2026-12-14. Aviary's "copy the prompt" fallback on Firefox stays right.
- **X's automation rules.** Still as quoted in the last pass and now shown in the README and cleanup page (F505, shipped). Nothing in this pass adds a request or a write.

## Architecture Assessment

- **Client identity is per tab, not per session.** `src/platform/x-dom-adapter.ts` labels elements one at a time and every feature detects the client from the DOM, so a flip between loads is handled (Verified). What's missing is any record of which client a page had. `buildDiagnosticsReport` (`src/entrypoints/extension-options.ts:110`) carries the version, logs and loopback state only. Control Panel's entry-script check is the most reliable signal, and `[data-app-frame]` versus `#react-root` is the DOM one. Verified on today's probes: signed-in pages had `#react-root` and no frame, logged-out pages had `[data-app-frame]`.
- **Selector health assumes a signed-in app shell.** `selectorRelevance` (`src/platform/selectors.ts:335`) makes App root and Navigation required on every route, including `unknown`. `detectSurface` (`src/platform/route.ts:113`) sends `/`, `/i/flow/*`, `/i/jf/*`, `/account/access` and `/i/oauth2/*` to `unknown`. Logged out, the rebuilt client's nav matched neither `[data-testid^="AppTabBar_"]` nor `nav[aria-label] a[role="link"]` (0 and 0 on the probe), and `toolBar` was absent under rendered posts.
- **DNR rule and host list live apart.** `AD_LOGGER_RULE.condition.requestDomains` and the manifests' `host_permissions` are edited in different files with nothing tying them together, which is how `api.x.com` fell through.
- **Userscript size.** An esbuild metafile of the userscript entry put `src/platform/i18n-catalog.ts` at 1,195,229 bytes of 3,664,426 bytes of module output, a third of the script. The extension already lazy-loads the catalog (`tests/i18n-load-lazy.test.mjs`). Both managers Aviary supports preload `@resource` files with the script and hand them over through `GM_getResourceText`, which would let the userscript carry English inline and the ten other locales beside it (F517). The cost is a network fetch: the manager downloads those files from GitHub when it installs or updates the script, and a single-file offline install stops working. Even without the ten locales the script would be about 2.6 MB, still over Greasy Fork's 2 MB limit, so this is budget room, not a way onto Greasy Fork.
- **The signed-in rebuilt-client layout is still unchecked.** The maintainer's account is now on the older client, so the F497 and F498 live checks can't run there. Today's probe confirmed the older client has no `data-graphql-request-stream` scripts, no `$R`, and no `li[data-index]` or `li[data-key]` rows. Both fixes only matter on the rebuilt client. Control Panel's `/i/oauth2/authorize` route puts one tab back on it until the tab reloads, which covers in-app navigation but not F497's first page load. Logged-out pages or a test account X has on the rebuilt client cover the rest (F513).
- **Bookmarks on the older client.** Signed in, `/i/bookmarks` redirects to `/i/history` with Bookmarks and Likes tabs, and the page runs an operation named `Bookmarks`, which `isBookmarkOperation` matches. The test account had no bookmarks ("Save posts for later" empty state), so mirroring itself is still unverified.
- **Tooling.** typescript-eslint 8.78.0 widened many typed rules, but `eslint.config.mjs` sets no `project` or `projectService`, so the F502 bump to 8.79.0 should change no findings. web-ext 10.10.0 now flags the removed trialML permission, which Aviary doesn't use.

## Rejected Ideas

- **Copying Control Panel's `/i/xweb` redirect into the product** (Control Panel `script.js`). It decides which client the user gets, which changes X's behavior for them. Dev probes only (F513).
- **Settings sync through `storage.sync`** (RES, SingleFile). It sends settings through the browser vendor's servers. Export and import already exist.
- **Mass block-chain tools** (r/Twitter 1ypp31u). Bulk writes to X, the pattern behind the suspension reports.
- **Bigger meaning-search index with transformers.js** (lane 4). Adds a dependency and a model host, against the zero-dependency rule.
- **Firefox trialML for on-device models.** Removed on 2026-12-14.
- **Prompt API for Fact-check** (Chrome Status 5134603979063296). An on-device model without sources can't check facts. Explain might fit later.
- **Chrome's 45-day model removal** (Neon's discovery lead). Not on the page it cited (`developer.chrome.com/docs/ai/get-started`, updated 2026-12-02). Dropped.
- **Bio word filter** (Muffle via awesome-twitter-tools). No demand found, and author bios aren't in most responses Aviary sees.
- **Merged photos and videos profile grid** (r/Twitter 1yy1xwi). X keeps changing the profile media tab, and "Open profile media on Photos" already covers the older client.
- **Remembering video mute** (Greasy Fork 614090). One script, no demand in Aviary's space.
- **ScriptCat support** (ScriptCat 1.6.0-beta). Not a listed manager. Revisit if someone asks.
- **Chrome for Android's Translator** (Chrome Status 5106126157905920). Chromium extensions don't run there.
- **Pressing X's "probable spam" control for the reader** (F524, r/Twitter 1yvkgk0). In a conversation that control is a timeline cursor: twitter-openapi's schema (`src/openapi/schemas/content.yaml`, updated 2026-12-16) types it as `TimelineTimelineCursor` with `cursorType` `ShowMoreThreads` or `ShowMoreThreadsPrompt`, a `value` token and a `displayTreatment` label, and no posts. The hidden replies only come back from another conversation request carrying that token, so an automatic press would make Aviary send requests the reader never made. Checked from the schema, not a live trace. A trace would only matter if X ever sends those replies with the page.
- Still rejected from earlier passes: hooking X's virtualizer, a country filter, the TypeScript 7 lint backend, blocking `session/update.json`, syndication previews, views per hour.

## Sources

**X and its clients**
- https://github.com/insin/control-panel-for-twitter/issues/972
- https://github.com/insin/control-panel-for-twitter/releases/tag/v4.99.10
- https://raw.githubusercontent.com/insin/control-panel-for-twitter/v5/script.js
- https://github.com/dimdenGD/OldTweetDeck/pull/594
- https://github.com/AfterThink/AfterChat-Script/issues/3
- https://old.reddit.com/comments/1yy8eze/
- https://old.reddit.com/comments/1ytu8e0/
- https://github.com/Stevoisiak/Stevos-AI-Blocklist/issues/397
- https://github.com/juanbuis/x-dim-mode/releases/tag/v2.0.0

**Cleanup**
- https://old.reddit.com/comments/1y9ufh2/
- https://github.com/dimdenGD/OldTweetDeck/issues/588
- https://github.com/dimdenGD/OldTweetDeck/issues/584
- https://github.com/lockdown-systems/cyd/pull/770
- https://github.com/leeexx2001/tmd/commit/b042895
- https://github.com/backzso/tweetdelete/issues/1
- https://delete.tweets.app/
- https://www.tweeteraser.com/pricing
- https://tweetdeleter.com/pricing

**Platform and dependencies**
- https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest
- https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/host_permissions
- https://chromium.googlesource.com/chromium/src/+/refs/heads/main/extensions/browser/script_injection_tracker.cc
- https://chromestatus.com/api/v0/features/5168812180766720
- https://chromiumdash.appspot.com/fetch_milestone_schedule?mstone=160
- https://developer.chrome.com/docs/ai/summarizer-api
- https://developer.chrome.com/docs/ai/language-detection
- https://github.com/mozilla-firefox/firefox/commit/705c285b61b42c2757289757b3dee17a0a7b0d06
- https://github.com/isaacs/minimatch/security/advisories/GHSA-58cg-cf7x-xrp8
- https://github.com/isaacs/minimatch/security/advisories/GHSA-j45f-28x4-x885
- https://nodejs.org/en/blog/vulnerability/december-2026-security-releases
- https://violentmonkey.github.io/api/metadata-block/
- https://www.tampermonkey.net/documentation.php?locale=en&q=externals
- https://www.tampermonkey.net/changelog.php?show=dhdg
- https://github.com/violentmonkey/violentmonkey/releases/tag/v2.50.3
- https://github.com/scriptscat/scriptcat/releases/tag/v1.6.0-beta

**Competitors and adjacent tools**
- https://github.com/Stevoisiak/Stevos-AI-Blocklist/commit/9910eaf
- https://github.com/ataberkcemunal/x-downloader/commit/47e2ace
- https://github.com/EltonChou/TwitterMediaHarvest/releases/tag/v4.5.16
- https://github.com/EltonChou/TwitterMediaHarvest/issues/429
- https://github.com/refined-github/refined-github/blob/main/source/helpers/hotfix.tsx
- https://refined-github.github.io/yolo/broken-features.csv
- https://github.com/honestbleeps/Reddit-Enhancement-Suite/pull/5782
- https://github.com/honestbleeps/Reddit-Enhancement-Suite/pull/5780
- https://github.com/gildas-lormeau/SingleFile/releases/tag/v1.52.0
- https://bsky.social/about/blog/03-12-2024-stackable-moderation
- https://community.obsidian.md/plugins/x-bookmarks-sync

**Paid tools**
- https://getdewey.co/pricing
- https://tweetsmash.com/pricing
- https://www.getmatter.com/
- https://contextbolt.com/
- https://threadreaderapp.com/premium

**User reports**
- https://old.reddit.com/comments/1yvkgk0/
- https://old.reddit.com/comments/1ywaf2m/
- https://old.reddit.com/comments/1ywpycx/
- https://github.com/hababr/Imagus-Reborn/issues/208
- https://github.com/darkreader/darkreader/issues/16416

## Open Questions

- Which client do logged-out visitors get on `/i/flow/login` once signed in? The probe stopped at X's onboarding page (`/i/jf/onboarding/web`), which renders neither app root. Answered only by a test-account sign-in.
- Does X's "identity check that only works in the X app" show on the web as a page, a dialog or a redirect, and with what words? The quote comes from a user describing it. F509 needs the exact web copy, which only an affected account can show.
- Is Summarizer allowed on x.com? The API depends on the page's Permissions-Policy, which this pass didn't read (F521).
