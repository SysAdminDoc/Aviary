# Aviary ROADMAP

Version: `1.55.0`

Date: 2026-12-31

Actionable incomplete work only. `Roadmap_Blocked.md` remains the source for tasks that require a fresh authenticated X capture, distribution identity, or another external environment.

The live account cleanup repair, Control Center clarity, userscript review, and signed-in Noir
layout audit are recorded in [CHANGELOG.md](CHANGELOG.md). Browser-store distribution and unrelated
X surface captures remain tracked in [Roadmap_Blocked.md](Roadmap_Blocked.md).

## Research-Driven Additions

Evidence for every item is in [RESEARCH.md](RESEARCH.md) (2026-09-22). Items continue the F-number
scheme from F336.

### P1

### P2

### P3


## Audit Findings — 2026-12-18

End-to-end audit-only pass (zero code changes). Numbering continues sequentially from `F375` (`Roadmap_Blocked.md`). Every P0 and P1 finding survived independent fresh-context adversarial refutation. GitHub tracker (`SysAdminDoc/Aviary`) had 0 open issues, 0 closed issues, and 0 open PRs at audit time.

### P0

### P1

### P2

### P3

## Audit Follow-Ups (2026-12-21)

## Research-Driven Additions (2026-12-21)

Grounded in [RESEARCH.md](RESEARCH.md) (2026-12-21). Continues the F-number scheme sequentially from `F437`. Cross-reference note: `Roadmap_Blocked.md` `F342` (`featureSwitches.isTrue` flag-patching) is invalidated on X's December 2026 `x-web` rewrite (`QuantumDeus/x-media-grid-restore#2`/`#3`, `CPFT v5` 0 `featureSwitches` matches) and must be re-verified live before building flag hooks.

### P0

### P1

### P2

### P3

## Research-Driven Additions (2026-12-22)

Grounded in [RESEARCH.md](RESEARCH.md) (2026-12-22). Numbering continues from `F451`.

What the new evidence changes for items already in [Roadmap_Blocked.md](Roadmap_Blocked.md):

- `F342`, `F115`, `F139` (old media layout through feature switches): the evidence now conflicts. The switches are gone from the new client in one tester's report (`QuantumDeus/x-media-grid-restore#2`), while two December 2026 projects report one switch still working. Test both clients in one signed-in session before writing any code.
- `F367` (Following on Recent): Control Panel for Twitter now clicks X's own "Recent" menu item, so no request needs to change.
- Hide "More From This Author": Control Panel for Twitter matches the block by its `/i/user/` "See more" link (`#904`).
- `F374` (ad request matcher): X's code sends signed-in requests to `x.com/i/api/…`, which the matcher covers. Only a live check is left.
- Detect X's ad-blocker warning: X's code has a "client events are blocked" state and an ad-blocker notice with its own icon. Aviary now looks for it; seeing the real one is still owed.
- `F439` (Firefox consent): required for new add-ons since 2025-11-03, not yet for updates to existing ones. Changing the add-on ID leaves every current library behind, so `F125` asks for a backup reminder one release earlier.
- `F125` (distribution): Greasy Fork's 2 MB limit and OpenUserJS's 1 MB limit rule out the current 3.2 MB script. `awesome-userscripts` accepts one script per pull request.
- `F375` (missing CRX key): Chrome installs packages hosted outside its store only on Linux or through company policy, so releasing without the CRX affects few people.

### P0

### P1

### P2

### P3

## Research-Driven Additions (2026-12-31)

Grounded in [RESEARCH.md](RESEARCH.md) (2026-12-31). Numbering continues from `F496`, the last ID an earlier audit used. Acceptance lines here are the tests to write. The signed-in and phone checks each item still owes are listed under External live verification in Roadmap_Blocked.md.

What the new evidence changes for items already in [Roadmap_Blocked.md](Roadmap_Blocked.md):

- `F439` (Firefox consent): Mozilla's page, updated 2026-10-18, gives add-ons created before 2025-11-03 until "a later date", with no date set. That grace doesn't help Aviary, which has never been on AMO (its ID is still `aviary@example.local`), so its first submission counts as new and needs consent from the start. The consent work now sits merged onto v1.55.0 in the checkout, and its typecheck and touched tests pass.
- `F431` (web-ext pin): web-ext 10.10.0 (2026-12-11) is the newest, against the 10.6.0 pin in the consent smoke test.
- External live verification: gains checks for `F497`, `F498`, `F500`, `F501` and `F506`, plus bookmarks opened from `/i/history`. Huntly's `d27a139` names the operations there (`bookmarkSearchQuery`, `bookmarkCollectionQuery`), and `isBookmarkOperation` (`src/features/library/bookmark-capture.ts:17`) already matches them by name, so only the live check is owed.
- `F449` (Chromium floor): Chrome 160 reaches stable on 2027-01-05. Nothing else changed.

### P0

- [ ] P0 — F497: Read the page data X now streams as JSON
  Why: On X's rebuilt client, a server-rendered page's first answers (the opened post and its replies, the viewer, ad markers) now arrive in `<script type="application/json" data-graphql-request-stream>` elements instead of on `$R.tsr`. Aviary's observer reads only `$R.tsr` and only string bodies, so first-page capture, view counts, bookmarks and ad marks get nothing from them.
  Evidence: meoyawn's fixture `twitter/internal/service/testdata/x-web-post-stream.html` (commit `fb30dde`, 2026-12-30) has two stream scripts holding six starts (`viewerQuery`, `sidebarPaymentsQuery`, `pinnedTimelinesQuery`, `TweetResultByRestId`, `TweetDetail`, `sidebarTrendsQuery`), four successful results, one failed result and one request that never finishes. An inline script removes each stream script after it, and `$R.tsr` carries only the router's match list. uAssets #20792 (2026-12-30) says X's ad data is "hardcoded into the HTML" there. feedsieve's changelog (2026-12-31) and Twitter Web Exporter #19 and #161 describe the same channel. In Aviary, `src/page/page-agent.ts:1073` returns unless `result.value` is a string, and nothing in `src/` mentions `data-graphql-request-stream`.
  Touches: `src/page/page-agent.ts` (a stream reader beside `installSsrObserver` that shares its early buffer, `SSR_PENDING_NAME_LIMIT`, `MAX_GRAPHQL_PAYLOAD_BYTES` and uninstall path), the page-agent size budget in `tools/preflight.mjs` (38,000 bytes per build, with about 2 KB left), a scrubbed copy of the fixture under `tests/`. The reader scans stream scripts already in the document when it installs, then reads each new one once its text is complete (when the following inline script removes it, or at the end of parsing), never from a half-arrived node. It checks the text length before `JSON.parse`, and counts entries read and skipped where capture diagnostics already count oversize bodies.
  Acceptance: Replaying the fixture's two scripts yields exactly four `emitCapturedGraphql` calls, one per successful result, each with the body as JSON text and a URL that keeps X's own operation name (`TweetDetail`, `viewerQuery`). The failed and unfinished requests produce nothing. It still works when the scripts arrive before the extension's `hello`, skips malformed or oversize entries, and never moves or edits the page's nodes. The `$R.tsr` path keeps passing its tests.
  Complexity: M

### P1

- [ ] P1 — F498: Keep timeline rules working when X reuses rows
  Why: X's rebuilt client now reuses list rows. They carry `data-key`, may have no `data-index`, and a row can be emptied and filled with another post while it stays mounted. Aviary's DOM adapter stamps only `li[data-index]` rows, row folding matches only `li[data-index]`, and the shared observer only reacts to added elements. Posts in reused rows can miss hiding, folding and buttons, or keep the verdict and stamps of the post that was there before.
  Evidence: Control Panel for Twitter v4.99.10 (2026-12-25) "Fixed Tweet timelines not being processed due to rows now being reused", with commits `e025d37` ("Empty pooled slots can gain Tweet content without changing the list") and `fe7d920`. uAssets #20792 (2026-12-30): X's `li` "doesn't have `data-index`". In Aviary: `src/platform/x-dom-adapter.ts:151`, `:155`, `:308`, `:527`, `:592`, `src/platform/folded-row.ts:11`, and `observeAddedElements` (`src/platform/observer.ts:69`) walking `mutation.addedNodes` only. Ad protection marks a structurally found ad `"post"` on its cell (`src/features/privacy/ad-protection.ts:152`, `:358`), but `showUnmarkedPosts` (`:234`) only clears `"marked"`, so a cell reused for an ordinary post stays hidden. Seen posts already rechecks a reused id (`src/features/filtering/seen-posts-feature.ts:344`), the pattern to copy.
  Touches: `src/platform/x-dom-adapter.ts`, `src/platform/folded-row.ts`, `src/platform/observer.ts`, `src/platform/article-dom.ts`, `src/features/filtering/filter-engine.ts` (its `PROCESSED_ATTR` verdict must follow the post, not the element), `src/features/privacy/ad-protection.ts`, the other `foldedRowCss` callers (`hidden-posts-feature.ts:639`, `reply-media.ts:131`), tests.
  Acceptance: Two tests. In the first, one `li[data-key]` with no `data-index` shows an ad, then an ordinary post, then a post a filter hides, with the whole article replaced each time. In the second, the article element stays and only its content and permalink change. In both, driven by the real observer with no manual rescan, each post gets the right stamps, hide or dim result, folded height and media buttons, and nothing from the post before it remains (no `data-av-ad-hidden`, no stale verdict). Rows with `data-index` behave as they do now. Control Panel #1035 reports scroll jumps with 1 px folded rows. Fixing those needs X's virtualizer, which Aviary won't touch, so the live check only records whether Aviary's folding makes them worse.
  Complexity: L

- [ ] P1 — F505: Say plainly that X's rules forbid scripting its site and cleanup can cost the account
  Why: X's automation rules list "Use non-API-based forms of automation, such as scripting the 𝕏 website" under Don't, and warn it "may result in the permanent suspension of your account". Delete X activity does exactly that in bulk. The README and the cleanup page explain pacing and that deletions are permanent, but never this risk.
  Evidence: `https://help.x.com/en/rules-and-policies/x-automation` (updated April 2026), Ground Rules, Don't. `README.md:109-124` and `docs/FEATURES.md:547-557` mention no suspension risk, and no cleanup string in `src/` does either.
  Touches: `README.md` (Clear account activity deliberately), `docs/FEATURES.md` (Delete X activity), the cleanup page's notice in `src/features/account-cleanup/` with its translations appended in place in `src/platform/i18n-catalog.ts` (don't run a full `tools/i18n-sync.mjs` before `F439` lands).
  Acceptance: Both docs and the cleanup page say, in one plain sentence, that X's rules forbid scripted actions on its website and that X may suspend an account for bulk cleanup, using X's own wording for the quote. Reading features stay described as they are, since they act on nothing.
  Complexity: S

### P2

- [ ] P2 — F499: Read the newer ad markers
  Why: X has used three names for the response's ad field since 2026-11-30, and promoted trends now carry a link marker. Aviary reads two of the names, and finds promoted trends by label text only.
  Evidence: uAssets #20792 comments `7298582963` (2026-11-30, `promoted_metadata` became `promotion`), `7502157664` (2026-12-07, `promotion` became `promotedMetadata`, today's name) and `8155078199` (2026-12-28, promoted trends link with `src=promoted_trend_click`). In Aviary, `extractAdMarks` (`src/platform/ad-marks.ts:35-38`) reads `item.promotedMetadata ?? item.promoted_metadata` on the object that holds `tweet_results`, and `isPromotedTrend` (`src/features/privacy/ad-protection.ts:318`) checks text lines and placement only. The adapter's `TREND_ROW` (`src/platform/x-dom-adapter.ts:344`, `[data-href*="trend_click"]`) already matches promoted trend rows, so it needs no change.
  Touches: `src/platform/ad-marks.ts`, `src/features/privacy/ad-protection.ts`, tests.
  Acceptance: A response with the marker under `promotion` beside `tweet_results` marks its post as an ad, kept for answers cached from that week, and one with `disclosure_type: "earned"` still doesn't. A trend row whose own `data-href` has the query parameter `src=promoted_trend_click` hides with no "Promoted" text in any language, and an ordinary `src=trend_click` row stays.
  Complexity: S

- [ ] P2 — F500: Dismiss the Premium upsell that opens after posting
  Why: For accounts without Premium, X opens an upgrade dialog after a post goes out. Aviary hides the sidebar and navigation upsells but not this one.
  Evidence: Control Panel for Twitter `d2aa335` (2026-12-30), `dismissPremiumUpsellModal`, acts only when the footer actions belong to the open modal surface (`$actions?.closest('[data-slot="xds-modal-surface"]') != $surface`), the footer holds a direct `a[data-slot="xds-button"][href^="/i/premium_sign_up"]`, and an enabled secondary "later" button is present (`if (!$upgrade || !$later || $later.disabled) return`). Aviary matches only the sidebar section and `super-upsell` (`src/features/privacy/ad-protection.ts:22-23`, `:400-401`).
  Touches: `src/features/privacy/ad-protection.ts`, behind the existing `privacy.blockAds` switch (`:139`), and its description in the options strings, tests.
  Acceptance: With ad protection on, an open modal whose own footer holds the sign-up link and an enabled secondary button gets one click on that button, once per opening. A nested modal inside an unrelated dialog, a dialog with a Premium link only in its body, or one missing any marker is left alone. Focus goes to the composer if it's still there, else to the main column. This clicks X's own button, as `sort-order.ts` and `force-following.ts` already do, so the setting's description says so.
  Complexity: S

- [ ] P2 — F506: Check the userscript install link on current Chrome
  Why: Tampermonkey's Chrome beta notes say "Chrome 152+ no longer handles .user.js URLs" and add an inline install method. Chrome stable is 159. The README's userscript row is a link to the raw `.user.js` file with "Open the link in Tampermonkey or Violentmonkey".
  Evidence: `https://www.tampermonkey.net/changelog.php?show=gcal` (5.6.6242, 2026-09-29). Stable Tampermonkey is 5.5.1 (2026-10-01) and Violentmonkey stable is 2.50.0. `README.md:44` and `docs/INSTALL.md:31-32`.
  Touches: `README.md`, `docs/INSTALL.md`, and the "Install userscript" link if a better target exists.
  Acceptance: On Chrome stable with Tampermonkey stable and with Violentmonkey stable, opening the README link either shows the manager's install page or the docs give the steps that do (for example Tampermonkey's own install-from-URL), checked on a throwaway browser profile.
  Complexity: S

### P3

- [ ] P3 — F501: Dismiss X's "See this post in the app" sheet on phones
  Why: On the mobile layout X covers the post and replies with a sheet pushing its app. Firefox for Android is a declared Aviary target.
  Evidence: AdGuard Filters #250373 (bot-reproduced 2026-12-21). Its first proposal hid the dialog with CSS, but the rule it shipped on 2026-12-25 (`21ebefe`) clicks X's own dismiss button instead: `main > div[role="dialog"]:has(a[href^="https://m.x.com/"][href*="?launch_app_store=true"]) > button[data-dismiss-before-hydration]`. Hiding alone can leave X's scroll lock, focus trap or inert background in place. Aviary has no match for `launch_app_store` in `src/`, and `src/extension/manifest.firefox.json` declares `gecko_android` 142.
  Touches: `src/features/privacy/ad-protection.ts` (the module that already owns X's upsells), tests.
  Acceptance: On a phone-width test page built from that markup, the dialog's own dismiss button gets one click, once per sheet. Afterward the page scrolls by touch, the post and replies take focus and nothing in the background is left `inert` or `aria-hidden`. Login and other dialogs stay.
  Complexity: S

- [ ] P3 — F502: Exclude Node 26 releases with the JSON.parse flaw, and refresh lint
  Why: `engines` allows Node 26.5.1 through 26.15.0, which carry a critical JSON.parse flaw. The yt-dlp helper parses request bodies under whatever Node starts it. typescript-eslint 8.79.0 is out.
  Evidence: the Node.js advisory: "Node.js 26, up to 26.15.0, is affected. The fix is available in 26.15.1." Node 22 and 24 aren't affected. `package.json` has `"node": "^22.23.2 || ^24.18.1 || >=26.5.1"`. `tools/yt-dlp-helper.mjs:164` parses the body after its Host, Origin and token checks. typescript-eslint 8.79.0 came out on 2026-12-28, and its blog says TypeScript 7 typed linting "generally isn't faster" than 6 yet.
  Touches: `package.json`, `package-lock.json`, `tools/yt-dlp-helper.mjs` (a startup version check).
  Acceptance: The 26 line reads `>=26.15.1`. The helper refuses to start on Node 26.0 to 26.15.0 with a message naming the fixed version. `npm ci` and `npm run lint` pass with typescript-eslint 8.79.0 on the TypeScript 6 path, and lint reports the same findings as before.
  Complexity: S

- [ ] P3 — F503: Show an account's own posts on its profile even when a handle rule hides them
  Why: With filters set to cover profiles, a `handle is` rule hides nearly everything on that account's own profile, though you went there on purpose.
  Evidence: X-Posed #114: "When visiting an account's profile directly, temporarily bypass account-based filters for that account's tweets." Aviary applies filters by page type only (`surfaceMatches`, `src/features/filtering/filter-engine.ts:124`). Handle conditions live in `src/features/filtering/rules.ts` (`judgeRules`, `:615`) and can be combined or negated. Quick mute builds phrase rules (`hide: text contains`, `quick-mute.ts:69`), so it isn't involved. The verdict cache (`filterSignature`, `filter-engine.ts:191`) doesn't include the page, so a kept article can carry its old verdict across navigation.
  Touches: `src/features/filtering/rules.ts`, `src/features/filtering/filter-engine.ts`, `src/platform/settings.ts` (default and `normalizeSettings` branch), `src/ui/control-center/sections/reading.ts`, the new strings appended in place in `src/platform/i18n-catalog.ts` for all locales (no full `tools/i18n-sync.mjs` before `F439` lands), tests.
  Acceptance: With a new switch on (off by default), on `/<handle>` and its tabs (`/with_replies`, `/media`, `/highlights`, `/articles`, matched without regard to case) a rule that is only `handle is <that account>` stops hiding that account's own posts. Rules mixing a handle with words or media, and word, media and structural rules, still apply. Reserved paths (`/home`, `/explore`, `/i/...`) are never treated as profiles. Going Home, then to the profile, then Home again with the same article kept gives the right verdict each time. A settings backup from 1.55.0 restores with the switch off.
  Complexity: M

- [ ] P3 — F504: Let progressive video downloads stop at a chosen height
  Why: On slow or metered links people want 720p or 1080p instead of the largest file.
  Evidence: TwitterMediaHarvest #422 asks for "maximum video quality" at "1080P or 720P". Aviary already ranks variants by height, then width, then bitrate (`compareVariantQuality`, `src/features/media/video-extract.ts:281`). Two paths pick the file on their own: the post button (`resolveTarget`, `src/features/media/media-buttons.ts:1894`) and batch downloads (`src/features/media/batch-downloader.ts:1267`, `media.video.preferred`). HLS downloads go through the yt-dlp helper with a fixed format (F283), and `performance.forceVideoQuality` rewrites HLS playlists to their top rendition.
  Touches: `src/features/media/video-extract.ts` (one shared capped pick), `src/features/media/media-buttons.ts`, `src/features/media/batch-downloader.ts`, `src/platform/settings.ts`, the download options section, strings appended in place in `src/platform/i18n-catalog.ts`, tests.
  Acceptance: With a 720p limit, the button and the batch path both save the 720p MP4 from a post offering 1080p and 720p, even when the smaller file has the higher bitrate. With nothing at or under the limit, the smallest is saved, and a variant of unknown height counts as over the limit. Existing buttons pick up a changed setting. "Best" stays the default. HLS and yt-dlp downloads ignore the limit, and the setting's description says so. A 1.55.0 settings backup restores with "Best".
  Complexity: M
