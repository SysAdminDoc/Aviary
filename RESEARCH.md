# Research — Aviary
Date: 2026-12-31. Replaces the 2026-12-22 pass, whose items (F452 to F488) all shipped in v1.55.0.

Confidence labels: **Verified** means the code was read here and the outside source was opened. **Likely** means one link in the chain is inferred. **Assumption** has no direct evidence. **Needs live validation** means it still has to be seen on a signed-in x.com page. Nothing in this pass ran on a signed-in session. All times are US Eastern.

## Executive Summary

Aviary v1.56.1 is the current release, and 1.56.0 before it carried this pass's fixes. v1.55.0 shipped on 2026-12-24 with every fix the last pass asked for, and the roadmap was empty. In the week since, X changed two things on its rebuilt client that other projects had to repair within days, and Aviary's code still expects the old forms of both. The first is where the opening page's data lives. X now writes it into a `data-graphql-request-stream` script as plain JSON, and per uBlock Origin's filter thread the ad markers sit there too. Aviary's page observer reads only the older `$R.tsr` channel and only string bodies. The second is how the timeline holds posts. X now reuses list rows that carry `data-key` and no `data-index`, and every row rule in Aviary's DOM adapter and its row folding is keyed on `data-index`. Neither is proven broken on a signed-in Aviary session yet. Both line up with what three or more projects found independently and with a public HTML fixture.

The direction for the next release is short. Read the new stream, cope with reused rows, and tell cleanup users the risk X's own rules spell out. Then catch up with X's ad marker and upsell changes. The rest is small.

Top opportunities, in order:

1. **Read X's JSON request stream (F497).** First-page posts, view counts, bookmarks and ad marks on server-rendered pages now come through a script Aviary never reads. Verified in code, in a public fixture and in three outside projects, needs live validation.
2. **Handle reused timeline rows (F498).** Control Panel for Twitter fixed "Tweet timelines not being processed due to rows now being reused" on 2026-12-25. Aviary's row matching, its observer and its ad hiding would all miss or keep stale state on those rows. Verified in code, needs live validation.
3. **Say what X's rules say about cleanup (F505).** X lists "scripting the 𝕏 website" under Don't, with possible permanent suspension. Delete X activity does that in bulk, and nothing in the README or the cleanup page says so. Verified.
4. **Read the newer ad markers (F499).** Promoted trends now carry `src=promoted_trend_click`, and one older field name (`promotion`) isn't read. Verified in code.
5. **Dismiss the Premium upsell that opens after posting (F500).** Control Panel shipped this on 2026-12-30. Aviary hides only the sidebar and nav upsells. Verified in code.
6. **Check the userscript install link on current Chrome (F506).** Tampermonkey's beta notes say Chrome 152 and later no longer hand `.user.js` links to the manager, and the README's install row is such a link. Likely, needs a check.
7. **Smaller items:** the Node 26 JSON.parse floor (F502), handle rules on that account's own profile (F503), X's mobile app sheet (F501) and a video download height limit (F504).

## Product Map

- **Core workflows**
  - Read with less noise: themes, layout width, page cleanup, hide or dim rules, quick mute, seen posts, reading position, Catch up, restored view counts.
  - Save media: photo and video buttons (including the profile Photos grid on the rebuilt client), filename templates, a queue with history, a profile gallery, an optional local yt-dlp helper.
  - Keep a local library: saved posts with notes, tags and folders, mirrored bookmarks, page and response capture, X archive import, text and optional meaning-based search, and more than ten export formats.
  - Clean up an account through X's own buttons, saving a local copy first.
- **User personas** (Likely, from the shipped presets): daily readers, media archivists, writers, researchers who need records they can check, and people clearing old account history.
- **Platforms and distribution:** Chromium 111 and later, Firefox 153 and later (Firefox for Android 142 and later), and userscript managers. GitHub releases only. v1.55.0 shipped as ZIP and userscript without a CRX (F375). Extension builds now check `dist/aviary.meta.js` on GitHub for a newer version.
- **Key integrations and data flows:** a MAIN-world page agent passively watches responses X already requested, plus X's server-rendered stream, and hands bounded copies to the extension. The library lives in extension IndexedDB or the userscript manager's storage. aria2, yt-dlp, Bluesky, Mastodon and AI providers stay off until the user sets them up. An uncommitted change in the checkout adds a Firefox consent step before each of those sends data.
- **Size:** 256 TypeScript source files (about 93,000 lines), 264 test files, zero runtime dependencies, no TODO or FIXME markers.

## Competitive Landscape

Stars and release dates were read from the GitHub API on 2026-12-31.

**Control Panel for Twitter** (2,763 stars, v4.99.10, 2026-12-25)
- Does well: still the fastest to repair X's rebuilt client. v4.99.10 fixed timelines that stopped being processed because "rows now being reused", and commit `d2aa335` (2026-12-30) closes the Premium upsell that opens after posting.
- Learn from: its pooled-row handling (`e025d37`, `fe7d920`) and the upsell markers.
- Avoid: its scroll-jump fix for 1 px folded rows (#1035) reaches into X's React virtualizer through the fiber tree. That changes X's internal state, which Aviary's passive design rules out.

**Twitter Web Exporter** (2,888 stars, v1.4.3, 2026-08-31)
- Does well: passive capture and export.
- Learn from: its open reports. #161 says v1.4.3 captures nothing on the rebuilt client, and #19 shows the first bookmarks page only arrives through the server-rendered JSON.
- Avoid: a four-month gap between releases while the site underneath changed twice.

**TwitterMediaHarvest** (1,359 stars, v4.5.16, 2026-12-30)
- Does well: download naming and history import.
- Learn from: #422 asks for a maximum video quality (720p or 1080p) for people on slow or metered links. #411 reports downloads failing in Zen (Firefox 162) with Multi-Account Containers after Firefox's Nova redesign, cause unknown. Aviary passes no container to its downloads and X's media hosts need no cookies, so it's likely unaffected (Assumption).
- Avoid: nothing new.

**OldTwitter** (2,794 stars, v1.9.14.2, 2026-12-29)
- Does well: a full older layout. Its December commits track X's new import map and retry when the MV3 background isn't ready yet.
- Learn from: #1459 asks for a one-click download next to Share, which Aviary already has.
- Avoid: replacing X's client with direct API calls.

**OldTweetDeck** (2,470 stars, v4.4.1, 2026-10-28)
- Does well: columns for heavy readers.
- Learn from: PR #590 makes several GIFs in one post behave like single GIFs, and #588 reports repeated human-verification prompts.
- Avoid: polling.

**feedsieve** (95 stars, pushed 2026-12-31)
- Does well: the first open project found that reads X's `data-graphql-request-stream` script. Its changelog entry is dated 2026-12-31.
- Learn from: how its main-world bridge recognizes the stream script.
- Avoid: nothing found.

**gallery-dl** (21,067 stars, v1.32.23, 2026-12-22)
- Does well: kept working through X's new API shape within a week (no `legacy` object, text under `details`, numbers under `counts`, media in `media_entities2`).
- Learn from: Aviary's `post-fields.ts` already reads the same fields, which confirms the shape.
- Avoid: active paging. Its tracker reports accounts banned after scrolling past a timeline's end (#9938).

**X-Posed** (`xaitax/x-account-location-device`, v5.2.0)
- Does well: per-account country and device labels.
- Learn from: #114, which asks that account filters step aside when you open that account's profile yourself.
- Avoid: active `AboutAccountQuery` lookups for every author.

**View-count restorers** (x-views-restore v1.2.3, Impressions for X on Greasy Fork, cjkcr/x-views-restorer)
- Do well: read the count X still sends.
- Learn from: they keep chasing the first page's data. x-views-restore v1.2.3 says it reads Next.js `self.__next_f.push` chunks and `?_rsc=` responses on X, which no other source found here describes (see Open Questions).
- Avoid: "views per hour" scores (rejected before) and reading X's React state.

**Bookmark tools** (x-bookmarks-manager, oxngon/x-bookmarks-archive, Huntly)
- Do well: Huntly's `d27a139` and x-bookmarks-archive both follow X's move of bookmarks and likes into `/i/history`, where the page scrolls an inner pane.
- Learn from: Aviary's bookmark capture matches any operation with "bookmark" in its name and walks the response generically, so the new operation names should already be picked up. Only a live check is owed.
- Avoid: x-bookmarks-manager's anonymous usage counts.

**Dewey, Tweetsmash and MarkWhy** (paid bookmark managers)
- Do well: simple sync and exports. Dewey now has a free Guest plan (800 recent X saves, Markdown and CSV export) and a $10 a month or $90 a year Member plan. Its $250 lifetime plan and $50 export pass were still listed on 2026-12-11 and are gone now. Tweetsmash's $49 pass now lasts one year, and only its yearly plan deletes bookmarks on X when you delete them in Tweetsmash. MarkWhy charges $3 once.
- Learn from: the paid market keeps raising prices on getting data out, which is exactly what Aviary gives away.
- Avoid: cloud storage of private reading history.

**Redact, TweetDelete and Cyd** (account cleanup)
- Do well: guided deletion. Redact is $95.88 a year after a 30% first-year sale. TweetDelete is running 50% off annual plans. Cyd (256 stars, v1.2.5, 2026-12-21) is the open one.
- Learn from: people keep building free local deleters (a new one posted to r/Twitter in December) because paid tools want OAuth access or a subscription.
- Avoid: OAuth access to the account.

**Twitter/X Media Downloader** (Greasy Fork 529453, 13,441 installs, updated 2026-12-31)
- Does well: one-click downloads with ZIP packaging and EXIF or XMP metadata.
- Learn from: writing post details into the file itself is one thing Aviary's downloads don't do yet. Not roadmapped, since nobody asked for it in Aviary's context.
- Avoid: nothing found.

## Reported Issues

Aviary's own tracker had no issues or pull requests on 2026-12-31. These reports come from similar projects and describe causes found in Aviary's code.

| Report | Signal | Aviary today | Item |
|---|---|---|---|
| uBlock Origin uAssets #20792, ad data "hardcoded into the HTML" in `data-graphql-request-stream` (2026-12-30) | Filter maintainers changed rules the same week | Page agent reads only `$R.tsr`, string bodies only | F497 |
| Twitter Web Exporter #161 and #19, nothing captured on the rebuilt client, first bookmarks page only in page JSON | Open | Same channel gap | F497 |
| Control Panel v4.99.10, rows reused (2026-12-25), and a uAssets reply that X's `li` "doesn't have `data-index`" (2026-12-30) | Shipped fix | Every row rule keys on `li[data-index]` | F498 |
| Control Panel #1035, scroll jumps with 1 px folded rows | Open | Aviary folds hidden rows to 1 px the same way. The only known fix writes to X's virtualizer, so only a measurement is planned | F498 (live check only) |
| uAssets #20792, `promoted_metadata` renamed, then renamed again (2026-11-30, 2026-12-07) | Filter changes | `ad-marks.ts` reads today's name and the oldest, not the one in between | F499 |
| uAssets #20792, promoted trends carry `src=promoted_trend_click` (2026-12-28) | Filter change | Promoted trends found by label text only | F499 |
| Control Panel `d2aa335`, Premium upsell after posting | Shipped 2026-12-30 | Not handled | F500 |
| AdGuard Filters #250373, mobile "open in the app" sheet | Fixed in AdGuard 2026-12-25 by clicking X's dismiss button | Not handled; Firefox for Android is a target | F501 |
| Tampermonkey beta 5.6.6242, "Chrome 152+ no longer handles .user.js URLs" (2026-09-29) | Manager changelog | README install row is a raw `.user.js` link | F506 |
| X-Posed #114, bypass account filters on that account's profile | Open | `handle is` rules hide the whole profile when filters cover profiles | F503 |
| TwitterMediaHarvest #422, maximum video quality | Open | Always takes the tallest progressive file | F504 |
| r/uBlockOrigin and r/Twitter, "feed blocked" wall on For You (2026-12-25) | 155 points on r/Twitter | Not affected: Aviary never blocks `session/update.json`, and a test pins that | none |
| r/Twitter, images save at about 1,200 px tall (2026-12-20) | Several threads | Already solved: Aviary saves `name=orig` | none |

## Security, Privacy, and Reliability

- **Node advisory (Verified).** Node.js 26 up to 26.15.0 has a critical JSON.parse flaw fixed in 26.15.1. Aviary's `engines` field allows `>=26.5.1`, and `.node-version` pins 24.24.0, which isn't affected. The only place Aviary parses outside JSON in Node is the optional yt-dlp helper (`tools/yt-dlp-helper.mjs:164`), and it checks the loopback Host, Origin and bearer token before parsing. So the practical risk is low, but the floor should still exclude the affected range (F502).
- **yt-dlp advisory (Verified, not reachable).** GHSA-6v4j-43gg-vj32 affects yt-dlp before 2026.7.4 through `--write-link`. The helper starts yt-dlp with `--ignore-config` and never passes that flag. The UI already warns on versions older than 2026.06.09.
- **cross-spawn advisory (Verified, clean).** The lockfile has cross-spawn 7.1.2, past the fixed 7.1.0.
- **Update check (Verified, by design).** Off by default (`privacy.updateCheck: false`, `src/platform/settings.ts:705`), and nothing is sent until GitHub access is allowed on the Options page. When on, `src/extension/update-check.ts:12` reads `dist/aviary.meta.js` from `main` on GitHub. Only release commits change that file, according to git history. A bump that commits `dist/` without a release would announce a version that has no download. The release script already keeps those together. No item.
- **Consent work in progress.** The checkout holds an uncommitted Firefox `data_collection_permissions` change with per-integration consent (`src/features/integrations/data-consent.ts`). Its typecheck and touched tests pass after merging onto v1.55.0. Mozilla's page (updated 2026-10-18) lets add-ons created before 2025-11-03 wait until "a later date". Aviary has never been on AMO, so its first submission counts as new and must declare consent from the start. That keeps F439 tied to F125's add-on ID decision.
- **X's terms (Verified, read 2026-12-31).** X's automation rules (updated April 2026) list "Use non-API-based forms of automation, such as scripting the 𝕏 website" under Don't, adding "The use of these techniques may result in the permanent suspension of your account." They also require bulk-delete tools to "clearly state that posts are not recoverable once deleted", which the README and `docs/FEATURES.md` do. Aviary's reading features act on nothing, but Delete X activity clicks X's buttons in bulk, and neither the README nor the cleanup page mentions the suspension risk (F505). Single clicks on X's own controls (F500, F501, and the shipped Latest and Following switches) are the same kind of scripting on a much smaller scale. The terms taking effect 2027-01-17 don't change the misuse clauses.

## Architecture Assessment

- **Two server-rendered channels.** `installSsrObserver` in `src/page/page-agent.ts` (from line 1020) wraps `window.$R.tsr` and needs `result.value` to be a string (line 1073). X's newer stream puts an object there and lives in a `script[type="application/json"][data-graphql-request-stream]` element. In meoyawn's public fixture (`x-web-post-stream.html`, 18 KB), `$R.tsr` holds only the router's match list. Two stream scripts carry six starts and their results: four succeed, one fails and one never finishes. Each stream script is followed by an inline script that removes it (`d.remove();s.remove()`), and request IDs link a `kind: 0` start in one script to its `kind: 1` result in a later one. Operation names are mixed: legacy names (`TweetDetail`, `TweetResultByRestId`) sit beside camelCase Relay ones (`viewerQuery`, `sidebarPaymentsQuery`). The reader has to run at document start with a MutationObserver, scan for scripts already parsed (a userscript manager can inject late), and read each script's text only once it's complete, which is certain when the following inline script removes it. The manifest and userscript both start the agent at document start already. The cleanest fit is a second reader that turns each completed entry into the same `emitCapturedGraphql` call, with the same early buffer and size limits. Everything downstream walks responses generically, and the one operation check that looks at names (`isBookmarkOperation`) is case-insensitive, so both name styles work as they are. The page-agent bundle is capped at 38,000 bytes in `tools/preflight.mjs` and sits near 36,000, so the reader has about 2 KB to work with.
- **Row identity.** `src/platform/x-dom-adapter.ts` (lines 151, 155, 308, 527, 592) and `src/platform/folded-row.ts:11` treat `li[data-index]` as the timeline row. Pooled rows break that in two ways. A row without `data-index` is never stamped as `cellInnerDiv`, and a stamped row can later show a different post. The shared observer (`src/platform/observer.ts:69`) reacts only to added elements, so an article that stays while its content changes is never rescanned. Ad protection's `"post"` hiding on a cell is never cleared when the cell is reused (`ad-protection.ts:234` clears only `"marked"`). `hidden-posts-feature.ts` (lines 266 to 291) and `seen-posts-feature.ts:344` already recheck an id when an article is reused, which is the right pattern for the other row-level state.
- **Ad marks.** `src/platform/ad-marks.ts` walks the whole response, so X moving the marker from `content.content` to `content.itemContent` doesn't matter, as long as the marker still sits on the same object as `tweet_results`. The field name does matter.
- **Selector shelf life.** `_decoded/dom-schema.json` records the rebuilt client as captured on 2026-12-16 with a 90-day limit, so it goes stale around 2027-03-16. That falls well after the next release.
- **Tooling.** typescript-eslint 8.79.0 (2026-12-28) supports TypeScript 7.1 through an optional native backend. Its own blog says typed linting on TypeScript 7 "generally isn't faster" than on 6 yet, so keeping the TypeScript 6 lint path is right. web-ext's newest release is 10.10.0 against Aviary's 10.6.0 pin (F431).

## Rejected Ideas

- **Hooking X's virtualizer to stop scroll jumps.** Control Panel's #1035 discussion reaches into React fiber props. That writes to X's internal state, and Aviary only reads.
- **Country or region filter.** Needs an active `AboutAccountQuery` call per author. Aviary makes no requests X didn't make.
- **Switching lint to the TypeScript 7 backend.** Not faster yet and marked experimental by typescript-eslint.
- **Blocking `session/update.json`.** That's what triggers X's "feed blocked" wall on For You.
- **Syndication previews.** Karakeep's PR 3655 reports X rejecting unsigned syndication requests since about 2026-12-19, and Aviary never used them.
- **Views per hour.** Rejected in the last pass and still pressure-adding.
- **Chrome's proposed on-click site access default.** A proposal for store installs with no milestone. Watch only.
- **Media tab grid download buttons** (TwitterMediaHarvest #424). Already shipped: `extractPhotoGridTile` in `src/features/media/extract.ts` handles the Photos grid.
- **Video posters as WebP** (XClipper). Aviary already converts posters to JPEG, since `format=webp` returns 404 for them (checked 2026-12-16 in `src/features/media/urls.ts`).
- **Separate Retweets tab or merged tab** (Control Panel #1027, OldTwitter #1456). Users split on it, and X keeps flipping it.
- **Treating the update check as a privacy problem** (raised in review). It's off by default and sends nothing until GitHub access is allowed, so it fits the no-tracking rule.
- **Hiding X's app sheet with CSS alone.** AdGuard's first rule did that, then shipped a click on X's dismiss button instead, since hiding can leave the page locked.

## Sources

**X and its platform**
- https://blog.x.com/en/engineering/rebuilding-the-global-town-square-from-scratch
- https://help.x.com/en/rules-and-policies/x-automation

**Filter lists and ad markers**
- https://github.com/uBlockOrigin/uAssets/issues/20792
- https://github.com/uBlockOrigin/uAssets/commit/d166985206652fb2d52949719dfdb839a067f481
- https://github.com/AdguardTeam/AdguardFilters/issues/250373
- https://github.com/AdguardTeam/AdguardFilters/commit/21ebefedc8961ec62b6ab9e9353f329563db62f1

**JSON request stream**
- https://github.com/realchendahuang/feedsieve/blob/a47e77eb62b3ef36c7d2ebc165fa44df5978eeea/CHANGELOG.md
- https://github.com/realchendahuang/feedsieve/blob/a47e77eb62b3ef36c7d2ebc165fa44df5978eeea/apps/extension/src/lib/platform/main-world-bridge.ts
- https://github.com/meoyawn/clis/commit/fb30dde
- https://github.com/meoyawn/clis/blob/fb30ddeff8a74961b32c6b03af750dd88901e41b/twitter/internal/service/testdata/x-web-post-stream.html
- https://github.com/prinsss/twitter-web-exporter/issues/161
- https://github.com/prinsss/twitter-web-exporter/issues/19

**Competitors and related projects**
- https://github.com/insin/control-panel-for-twitter/releases/tag/v4.99.10
- https://github.com/insin/control-panel-for-twitter/commit/e025d37
- https://github.com/insin/control-panel-for-twitter/commit/fe7d920
- https://github.com/insin/control-panel-for-twitter/commit/d2aa335
- https://github.com/insin/control-panel-for-twitter/issues/1035
- https://github.com/insin/control-panel-for-twitter/issues/1027
- https://github.com/EltonChou/TwitterMediaHarvest/releases/tag/v4.5.16
- https://github.com/EltonChou/TwitterMediaHarvest/issues/422
- https://github.com/EltonChou/TwitterMediaHarvest/issues/424
- https://github.com/dimdenGD/OldTwitter/issues/1456
- https://github.com/dimdenGD/OldTwitter/issues/1459
- https://github.com/dimdenGD/OldTweetDeck/pull/590
- https://codeberg.org/mikf/gallery-dl/commit/8d109aac67331c7b20e27d878472523123e334da
- https://github.com/xaitax/x-account-location-device/issues/114
- https://github.com/xiangningzz/x-views-restore/releases/tag/v1.2.3
- https://github.com/lcomplete/huntly/commit/d27a139
- https://github.com/oxngon/x-bookmarks-archive
- https://greasyfork.org/en/scripts/613427
- https://greasyfork.org/en/scripts/529453

**Paid tools**
- https://getdewey.co/pricing
- https://web.archive.org/web/20261211153440/https://getdewey.co/pricing/
- https://tweetsmash.com/pricing
- https://markwhy.app/
- https://redact.dev/pricing
- https://tweetdelete.net/

**User reports**
- https://old.reddit.com/r/Twitter/comments/1yt80rp/
- https://old.reddit.com/r/uBlockOrigin/comments/1yt6ipl/
- https://old.reddit.com/r/Twitter/comments/1yy2vk7/
- https://old.reddit.com/r/Twitter/comments/1yskst6/
- https://old.reddit.com/r/Twitter/comments/1ytu8e0/

**Dependencies and runtime**
- https://nodejs.org/en/blog/vulnerability/december-2026-json-parse-vulnerability
- https://typescript-eslint.io/blog/native-typescript-backends/
- https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/
- https://www.tampermonkey.net/changelog.php?show=gcal

## Open Questions

- Does the JSON request stream reach every server-rendered page (profile, status, bookmarks), or only some, and is it on both clients? Answered only by a signed-in probe on `https://x.com/i/xweb` and a normal session.
- Do pooled rows appear in all timelines or only Home? Control Panel's notes don't say.
- Does any X client use Next.js flight data? x-views-restore (8 stars) says v1.2.3 reads `self.__next_f.push` and `?_rsc=` responses. meoyawn's fixture shows TanStack's `$R` plus the JSON stream and no `__next_f`, as does the December capture behind Aviary's own observer (`page-agent.ts:1021`). Treat it as unverified until a probe sees it.
- Does Tampermonkey stable (5.5.1) already carry the inline install method its Chrome beta notes describe? That decides whether F506 is a docs change or a new link target.
- F375 (CRX key) and F125 (Firefox ID and distribution) are still open in Roadmap_Blocked.md.
