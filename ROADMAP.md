# Aviary ROADMAP

Version: `1.56.1`

Date: 2027-01-01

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
- External live verification: gains checks for `F497`, `F498`, `F500` and `F501`, plus bookmarks opened from `/i/history`. Huntly's `d27a139` names the operations there (`bookmarkSearchQuery`, `bookmarkCollectionQuery`), and `isBookmarkOperation` (`src/features/library/bookmark-capture.ts:17`) already matches them by name, so only the live check is owed.
- `F449` (Chromium floor): Chrome 160 reaches stable on 2027-01-05. Nothing else changed.

### P2

### P3

## Research-Driven Additions (2027-01-01)

Grounded in [RESEARCH.md](RESEARCH.md) (2027-01-01). Numbering continues from `F506`. Acceptance lines here are the tests to write. Items marked "live check owed" need a page only a real session shows, and that check goes under External live verification in Roadmap_Blocked.md when the item is built.

What the new evidence changes for items already in [Roadmap_Blocked.md](Roadmap_Blocked.md):

- External live verification: the `F497` and `F498` checks can't run on the maintainer's account any more. It had the rebuilt client from 2026-12-16 to 2026-12-24 and the older one on every page probed on 2027-01-01. Use a logged-out session or a test account X has on the rebuilt client. The `/i/oauth2/authorize` entry (`F513`) only lasts until the tab reloads or closes, so it can't check `F497`'s first page load or a post opened in a new tab. Signed in, `/i/bookmarks` now redirects to `/i/history`, and the page runs an operation named `Bookmarks`, which `isBookmarkOperation` matches. The account had no bookmarks, so mirroring itself is still unverified. New checks to add: video playback with only Aviary's ad rule on (r/Twitter 1ywaf2m), file names for multi-image posts (Imagus #208), the reply connector line under Dark Reader's Noir theme (darkreader #16416), video on a profile's Quotes tab (Control Panel #1036), and "More info" on reply ads.
- `F449` (Chromium floor): Chrome now ships every two weeks. 160 reaches stable on 2027-01-05 and 161 on 2027-01-19, so any "Stable 159" wording goes stale on 2027-01-05.
- `F502` remainder: `eslint.config.mjs:33-38` sets no `project` or `projectService`, so Aviary has no typed linting and typescript-eslint 8.79.0 shouldn't change any findings. The minimatch part is now `F510`.
- `F125` (distribution): TwitterMediaHarvest v4.5.16 (2026-12-30) ships a signed `.xpi` on its GitHub releases that updates itself, the model this item needs. OldTwitter #859 asks for the same thing.
- `F372`: `/i/oauth2/authorize` loads the rebuilt client for one tab even on an account X has on the older one, but Control Panel's v4.99.10 notes say "it goes away if you refresh or close the tab". It helps only with checks that stay inside one tab's in-app navigation.
- `F374` (ad request matcher): the rebuilt client also sends the ad logger to `api.x.com`. The page guard covers that, but the DNR layer doesn't until `F508` lands.

### P1

- [ ] P1 — F507: Stop the selector-health toast on pages that aren't X's app
  Why: Every logged-out visitor sees "Selector health: Required parts missing", and so does anyone on a login, onboarding or account-access page. Nothing is broken on those pages. A false alarm on every one of them teaches people to ignore the real one.
  Evidence: Live logged-out probe on 2027-01-01 with the built extension. The toast appeared on `/`, on the login flow (which redirected to `/i/jf/onboarding/web`), on explore (same redirect), and on a fully rendered profile and post. On the profile and the post, the Navigation selectors matched 0 (stable) and 0 (fallback), and `toolBar` matched nothing under rendered posts. `selectorRelevance` (`src/platform/selectors.ts:335-350`) makes App root, Navigation and Primary column required on every route but settings (`:347`, `return route === "settings" ? "inapplicable" : "required";`), `unknown` included, and `detectSurface` (`src/platform/route.ts:113`) sends `/`, `/i/flow/*`, `/i/jf/*`, `/account/access` and `/i/oauth2/*` to `unknown`. RES #5780 (2026-12-30) made the same kind of fix for Reddit's bot check page.
  Touches: `src/platform/selectors.ts` (`selectorRelevance`, which needs the pathname, not just the surface), `src/platform/route.ts` (a non-app route check), `src/features/core/selector-health.ts` (`updateSnapshot` at `:190` calls `getSelectorHealthForRoute` with only `ctx.route.surface`), `tests/selector-health-dashboard.test.mjs`. On non-app routes, App root, Navigation, Primary column and Post actions don't apply. Other `unknown` routes that are part of the app, such as `/i/history`, keep every check. On a logged-out app page, Navigation and Post actions become optional; the logged-out signal has to be read off a saved logged-out page first (the `F513` probe can save one). Signed-in behavior doesn't change.
  Acceptance: Route fixtures for `/i/flow/login`, `/i/jf/onboarding/web`, `/account/access` and `/i/oauth2/authorize` give a health report with no required parts and no toast. A logged-out profile fixture (app frame, posts, no nav markers, no action bars) raises no toast. A signed-in home fixture missing Navigation still raises it, and so does an `/i/history` fixture missing it.
  Complexity: S

- [ ] P1 — F508: Let the ad-logger rule reach api.x.com
  Why: Chrome ignores a network rule's action on hosts the extension has no access to. Aviary's backup rule for X's ad-impression logger names `api.x.com`, `www.x.com` and `www.twitter.com`, none of which the manifests list, so that layer does nothing there.
  Evidence: Chrome's declarativeNetRequest docs say that with `declarativeNetRequestWithHostAccess`, "you must request host permissions before you can perform any action on a host". `AD_LOGGER_RULE` (`src/extension/ad-rule.ts:69-85`) has `api.x.com` in its regex and `requestDomains`. `host_permissions` in `src/extension/manifest.chrome.json` and `manifest.firefox.json` is `https://x.com/*`, `https://twitter.com/*` and `https://pro.x.com/*`. The smoke tests (`tests/smoke/dnr-chromium.smoke.mjs:436`, `tests/smoke/dnr-firefox.smoke.mjs:632`) only send `x.com/i/api/1.1/promoted_content/log.json`. The page guard (`xApiPath`, `src/page/page-agent.ts:242`) still stops page fetch and XHR to `api.x.com`, so the gap is beacons and worker requests. Firefox doesn't show hosts an update adds: MDN says "if an extension update requests new host permissions, these are not shown to the user" (Firefox bug 1893232), so upgraded Firefox installs won't have the new host until someone grants it.
  Touches: both manifests (add `https://api.x.com/*`; add the two `www.` hosts too, or drop them from `requestDomains` if a live check shows X never sends the logger there), `src/extension/ad-rule.ts`, `tests/dnr-ad-protection.test.mjs`, both DNR smoke tests (`xConnectCount` in `dnr-firefox.smoke.mjs:661` only counts `CONNECT x.com:443`, so it has to take the host as a parameter). `F516`'s check covers `api.x.com` too, so upgraded Firefox installs get a grant button. Chrome disables a packed extension whose update adds a warning, but Aviary ships no CRX and unpacked loads aren't disabled, so only policy installs would see it.
  Acceptance: A unit test fails when any host in a DNR rule's `requestDomains` isn't covered by `host_permissions` in each manifest. Both smoke tests also send the `api.x.com` URL and see it blocked. A Firefox upgrade from 1.56.1 with the new host reports it missing through `permissions.contains` until granted.
  Complexity: M

- [ ] P1 — F509: Stop cleanup at identity checks, rate-limit pages and dropped connections
  Why: A cleanup run that hits one of these either doesn't notice or spends its automatic reloads and then blames X. Either way the user gets the wrong message, and a run that doesn't notice keeps acting on a page that isn't the timeline.
  Evidence: In r/Twitter's mega thread 1y9ufh2, about six commenters say X is holding their accounts ("Your account is waiting for an identity check that only works in the X app."), and OldTweetDeck #588 and #584 describe the walls themselves (biometrics, hand gestures, a QR code). Cyd PR #770 (2027-01-01) pauses on an internet outage "instead of archiving error pages". tmd `b042895` (2026-12-28) detects the Cloudflare 1015 page X's edge returns for an IP-level 429 and backs off from 30 seconds to 5 minutes. In Aviary, `ACCOUNT_LOCKED_RE` (`src/features/account-cleanup/dom.ts:300`) has none of that wording and never reads a dialog, and nothing in `src/features/account-cleanup` checks for a lost connection or matches a 1015 page. Two budgets are in play: page recovery (`maxPageRecoveryAttempts: 5`, `state.ts:124`, counted at `runner.ts:1313`) ends with "X didn't apply the action after five automatic page reloads" (`runner.ts:1480`), and the empty-page verification pass (`requiredEmptyVerificationPasses: 1`, `state.ts:119`, phase `verification_reload` at `runner.ts:1196`). A content script can't run on the browser's own error page (Chromium's script injection skips error pages), so an offline stop has to be caught in X's page before the runner navigates.
  Touches: `src/features/account-cleanup/dom.ts` (route and page structure first, since X localizes its challenge pages: the `/account/access` redirect `LOCKED_PATH_RE` already matches, challenge frames and dialog structure, the 1015 code; English wording only as a last check), `src/features/account-cleanup/runner.ts` (before a navigation or an action, pause when X's page reports the connection gone, with `navigator.onLine` as one signal only since it stays true behind a dead router; resume on `online` or when the saved run finds X loaded again; back off on 1015), `tests/account-cleanup-dom.test.mjs`, runner tests.
  Acceptance: Fixtures for an identity-check dialog, a non-English challenge page and a Cloudflare 1015 page each stop or pause the run with their own message. A runner test that goes offline before a navigation pauses without touching either budget, and resumes on `online`. A separate test checks each budget on its own. Live check owed: how X's identity check appears on the web (see Open Questions in RESEARCH.md).
  Complexity: M

### P2

- [ ] P2 — F510: Take minimatch 11.0.33 under the security exception
  Why: Two advisories published only on minimatch's own repository cover the 11.0.25 in the lock, and `npm audit` doesn't show them yet.
  Evidence: GHSA-58cg-cf7x-xrp8 (medium, 2026-12-31) and GHSA-j45f-28x4-x885 (low, 2026-12-29) on isaacs/minimatch. The fix is 11.0.33, published 2026-12-31 at 4:46 PM ET, inside the release-age window. `d326da9` took a security fix inside the window the same way.
  Touches: `package-lock.json` only. minimatch is a dev dependency, so nothing shipped changes. Install with `--min-release-age=0 --before=` set a minute after 11.0.33's publish time, as `d326da9` did.
  Acceptance: `npm ls minimatch` shows 11.0.33 everywhere. Lint and the touched tests pass.
  Complexity: S

- [ ] P2 — F511: Record which X client a tab had
  Why: X moves accounts between its two web clients and back. A bug report or diagnostics file that doesn't say which client the page had is hard to act on.
  Evidence: Control Panel for Twitter #972 and r/Twitter 1ytu8e0 (2026-12-26 to 2027-01-01) describe accounts moving both ways ("shuffle people between both"). The maintainer's account is a live example (see the cross-reference note above). `buildDiagnosticsReport` (`src/entrypoints/extension-options.ts:110-129`) runs on the options page, not in an X tab, and carries the version, surface, loopback state and logs, never the client. Persisted events keep only their detail keys (`redactDiagnostic`, `src/platform/diagnostics-store.ts:57`; `tests/diagnostics-persistence.test.mjs:125` pins the fields), so a `{ client: "xweb" }` detail would lose its value. RES #5782 (2026-12-30) hides "Options that do nothing on new Reddit" when its settings open there.
  Touches: a small client detector beside `src/platform/x-dom-adapter.ts` (`[data-app-frame]` versus `#react-root`, plus Control Panel's entry-script check on `abs.twimg.com/x-web/x-web/entry-client*.js`), an allowlisted `client` field (`xweb`, `rweb` or `unknown`) on each persisted diagnostic event in `src/platform/diagnostics-store.ts` and its parser, `buildDiagnosticsReport`, the Control Center status line, and the descriptions of options that only act on one client.
  Acceptance: Fixtures of each shell give `xweb` and `rweb`, and a page with neither gives `unknown`. With one tab of each client in the same profile, a warning from each keeps its own client in the copied diagnostics. The redaction test allows the new field and still drops every other detail value. Each single-client option shows a note naming the client it works on.
  Complexity: M

- [ ] P2 — F512: Fix the docs that say X replaced its web app outright
  Why: The README says the older client is gone. It isn't, and a reader on it will think Aviary doesn't apply to them.
  Evidence: `README.md:164`: "on December 16, 2026 it replaced its web app outright". On 2027-01-01 the signed-in account had `#react-root` and no app frame on all six pages probed, while logged-out pages had the app frame. Tampermonkey 5.5 on Chrome "prompts for the optional download permission" on the first save. `docs/INSTALL.md:29` covers "Allow User Scripts" but not that prompt. Three paid bookmark tools sell PDF export, while Aviary's standalone snapshot already prints cleanly (`src/features/export/document-page.ts:277`, a print stylesheet that keeps posts whole and prints link targets) and nothing tells readers they can save it as PDF.
  Touches: `README.md:164`, `docs/FAQ.md` (which client a reader has and why it can change, and saving a snapshot as PDF through the browser's print dialog), `docs/INSTALL.md`.
  Acceptance: Docs only, no test. The humanizer pass runs over the changed paragraphs.
  Complexity: S

- [ ] P2 — F513: A repeatable live probe for both clients
  Why: The `F497` and `F498` checks need the rebuilt client, which the maintainer's account doesn't get now, and every research pass writes its probe from scratch.
  Evidence: Control Panel's `script.js` (branch `v5`) sends its `/i/xweb` link to `/i/oauth2/authorize`, which loads the rebuilt client for that tab and then moves within the page to `/home`. Its v4.99.10 notes say "it goes away if you refresh or close the tab". This pass's probes were throwaway scripts run against a copied browser profile.
  Touches: new `tools/live-probe.mjs`: the profile folder from an environment variable, a list of URLs, a logged-out mode, and an optional rebuilt-client mode that enters through `/i/oauth2/authorize` and then reaches each URL by in-app navigation in the same tab, never by loading it. It records the shell after every step and reports when the tab fell back to the older client. It records structure only (shell markers, Aviary stamp counts, stream scripts, selector counts, the selector-health toast's text), deletes its profile copy in `finally`, and never runs in CI. One line in the contributor docs says the rebuilt-client mode can't check a first page load or a new tab.
  Acceptance: A unit test over the report builder with a saved DOM fixture shows only counts, booleans and Aviary's own strings in the output, never post text or handles. A step whose shell changed is marked in the report. The profile copy is gone after a run that throws.
  Complexity: M

- [ ] P2 — F514: Hide Grok on the rebuilt client's per-post Grok buttons
  Why: Hide Grok misses the Grok buttons X now puts on each post for accounts with the new UI.
  Evidence: Stevo's AI Blocklist #397 (2026-12-30): on accounts with the new UI, a Grok icon sits in each post's action bar. X Dim Mode's source describes "a button in every post's header ("Explain this post")". Hide Grok's selectors (`src/features/layout/declutter.ts:533-541`) match the older client's `aria-label="Grok actions"` only. `[data-icon="icon-logo-grok"]` is already known to `src/features/layout/original-text.ts:117` and `src/platform/x-dom-adapter.ts:491`.
  Touches: `src/features/layout/declutter.ts`, `tests/grok-declutter.test.mjs`, `tests/xweb-declutter.test.mjs`. X's own translate control uses the same icon and has to stay visible.
  Acceptance: A rebuilt-client fixture with a header Grok button and an action-bar Grok button hides both when Hide Grok is on, keeps the translate control with the same icon, and leaves both alone when it's off. The older-client fixtures don't change. Live check owed, signed in on the rebuilt client (the `F513` rebuilt-client mode, or a test account X has on it).
  Complexity: S

- [ ] P2 — F515: Hide the returning Grok Bot offer
  Why: X brought back its Grok Bot upsell on the older client, as a sidebar box and as cells inside the timeline, and Aviary's upsell rule misses both.
  Evidence: Stevo's AI Blocklist `9910eaf` (2026-12-31) hides a sidebar `aside` linking to `/i/premium_sign_up?referring_page=grok-bot-offer` and timeline `inlinePrompt` cells linking to grok.com, x.ai or the same offer. `HOUSE_PROMO_SELECTOR` (`src/features/privacy/ad-protection.ts:20-26`) matches the upsell only as a `section`, which an `aside` isn't, and nothing in `src` matches `inlinePrompt`.
  Touches: `src/features/privacy/ad-protection.ts`, `tests/ad-protection.test.mjs`. Match by link target inside the sidebar and by the cell's test id, never by class names (`9910eaf`'s class names will break on X's next build).
  Acceptance: Fixtures of the sidebar offer and an `inlinePrompt` cell pointing at grok.com are hidden. An `inlinePrompt` cell pointing anywhere else stays. Live check owed.
  Complexity: S

- [ ] P2 — F516: Warn when x.com access is switched off
  Why: Chrome now has a per-site access switch in the toolbar. With x.com access withheld, Aviary does nothing and gives no sign why.
  Evidence: Chrome Status 5168812180766720 (2026-12-03) ships the toolbar's per-site access toggle. The options page checks host access only for the media, helper and update origins (`src/entrypoints/extension-options.ts:177-195`).
  Touches: `src/entrypoints/extension-options.ts` (a `permissions.contains` check for every required host in the manifest, `https://api.x.com/*` included once `F508` adds it, and one grant button through `permissions.request`), `src/entrypoints/extension-background.ts` (a badge mark while access is missing). The same code covers Firefox, where MV3 host access can be revoked and hosts added by an update start out ungranted.
  Acceptance: With `permissions.contains` stubbed to false for `https://x.com/*`, or for `https://api.x.com/*` alone, the options page shows the warning and the grant button, and the badge shows the mark. With every host granted, neither appears.
  Complexity: S

- [ ] P2 — F517: Move the userscript's other ten locales into `@resource` files
  Why: The userscript is 3,710,274 bytes against a 3,720,000-byte budget (`tools/preflight.mjs:103`), about 9.5 KB of room. A third of it is translations most people never load, and every new string lands in eleven locales, so the P1 items alone could use up what's left. Build this before the string-heavy items, or raise the budget on purpose.
  Evidence: An esbuild metafile of the userscript entry puts `src/platform/i18n-catalog.ts` at 1,195,229 of 3,664,426 bytes. `src/platform/i18n-locales.ts:8` lists eleven locales (English plus ten). Tampermonkey and Violentmonkey both preload `@resource` files and hand them over through `GM_getResourceText`. The extension already loads the catalog lazily (`tests/i18n-load-lazy.test.mjs`). The release asset list (`RELEASE_ASSETS`, `tools/release-local.mjs:23`) has no locale files today.
  Touches: `tools/build.mjs` (one JSON file per locale, generated from the locale list, and the `GM_getResourceText` grant in `userscriptBanner` at `:621`), `tools/userscript-meta.mjs` (a `@resource` URL per locale pinned to the release tag), `tools/release-local.mjs` (upload the locale files as release assets), `src/platform/i18n.ts`, the budget in `tools/preflight.mjs`, `docs/PRIVACY.md` and the README, the userscript tests. Add `#sha256=` integrity hashes to each URL if both managers honor them (Tampermonkey documents them; check Violentmonkey first). The trade-off to state plainly: the manager downloads those files from the same GitHub release when it installs or updates the script, and a single-file offline install stops working. Recommend this over per-locale builds, which would make switching language mean reinstalling. At about 2.6 MB the script is still over Greasy Fork's 2 MB limit, so this doesn't help `F125`.
  Acceptance: The built userscript drops by at least 1 MB. Every `@resource` URL in the header resolves against the tagged release, one per non-English locale in the locale list. With `GM_getResourceText` stubbed, a German setting shows German strings. With it missing, English shows and a warning is logged.
  Complexity: M

### P3

- [ ] P3 — F518: Raise the Node floor past the December security releases
  Why: `engines` still allows Node versions from before the 2026-12-09 security fixes.
  Evidence: Node's 2026-12-09 release fixed several high-severity issues in 22.24.0, 24.24.0 and 26.15.0. `package.json` allows `^22.23.2 || ^24.18.1 || >=26.15.1`. `.node-version` already pins 24.24.0, and the only thing Aviary runs in Node is the loopback yt-dlp helper (plain HTTP), so nothing shipped is exposed.
  Touches: `package.json` (`^22.24.0 || ^24.24.0 || >=26.15.1`), the Node line in the README and contributor docs. Node 22 reaches end of life on 2027-04-30, when its range can go.
  Acceptance: None beyond the install check; `npm install` on 24.23 warns.
  Complexity: S

- [ ] P3 — F519: Select cleanup targets by keyword or regex, with a keep list
  Why: Aviary's cleanup chooses posts by age, likes, reposts and the pinned post only. Paid tools charge for text matching and hand-picked exclusions.
  Evidence: delete.tweets.app sells "Search (Keyword/Regex/ Users/Mentions)". TweetEraser sells "Exclude up to 100 individual tweets from deletion". Aviary's keep rules are `minAgeDays`, `minLikes`, `minReposts` and `keepPinned` (`src/features/account-cleanup/state.ts:133-142`).
  Touches: `src/features/account-cleanup/state.ts` (new fields, and a migration for stored cleanup state), the runner's selection, the cleanup page, i18n strings, the account-cleanup tests.
  Acceptance: With "only matching" set, a post whose text matches the pattern is selected and others aren't. A post on the keep list survives every rule. An invalid pattern shows an error and blocks the start. Stored state from before the change loads unchanged.
  Complexity: M

- [ ] P3 — F520: Download from X's full-screen media viewer
  Why: The full-screen viewer is where people look at photos closely, and Aviary's download buttons don't show there.
  Evidence: x-downloader `47e2ace` (2027-01-01) added downloads "next to Share" in X's full-screen photo viewer. feedsieve had to handle that viewer's Share button sitting outside the post. Nothing in `src/features/media` handles the viewer dialog.
  Touches: `src/features/media/media-buttons.ts` (a button in the viewer that resolves the post from the dialog's status link), `src/features/media/downloader.ts`, media button tests.
  Acceptance: A viewer fixture (a modal dialog with the photo and the post's status link) gets one download button that saves the shown image at full size with the usual file name. Closing the dialog removes the button. Live check owed on both clients.
  Complexity: M

- [ ] P3 — F521: Summarize on the device in the AI menu
  Why: The AI menu's Summarize is a copied prompt or a paid provider call. Chrome can now summarize on the device for free, the way "Translate on this device" already works.
  Evidence: Chrome's Summarizer API runs from Chrome 138 in pages and extensions. It "accepts "en", "ja", "es", "de", and "fr"" and needs "At least 22 GB of free space" for the model. `src/features/ai/command-menu.ts:40-72` builds Summarize as a prompt. `src/features/ai/on-device-translation.ts` uses only `Translator`.
  Touches: new `src/features/ai/on-device-summarize.ts` beside the translator, `command-menu.ts`, AI tests. The API works only in the top frame, and whether x.com's Permissions-Policy allows it wasn't checked (Open Questions in RESEARCH.md).
  Acceptance: With a stub `Summarizer` reporting "available", Summarize shows the result in the panel and makes no network call. "downloadable" or "downloading" starts the model download only from the user's click (creating the summarizer then needs a user gesture) and shows progress. "unavailable", or a post in a language the API doesn't take, keeps the prompt path.
  Complexity: M

- [ ] P3 — F522: Detect the language of untagged posts before translating on the device
  Why: X tags some posts `und` or with its own `q` codes. Those reach the on-device translator with no real source language, so no translation is offered.
  Evidence: `normalizePostLanguage` (`src/features/export/language.ts:6`) passes `und` and `q` codes through, and `on-device-translation.ts:75-90` hands the result to `Translator.availability` as the source. Chrome's Language Detector API "works in Chrome on desktop (Windows, macOS, Linux, and ChromeOS) from Chrome 138", and MDN lists Edge 148 too.
  Touches: `src/features/ai/on-device-translation.ts`, its tests.
  Acceptance: With a stub `LanguageDetector` returning `de` at high confidence, an `und` post offers a German-to-reader translation. Low confidence or a missing API offers nothing, as now.
  Complexity: S

- [ ] P3 — F523: Optional XMP metadata in saved images
  Why: Photo apps read the author, link and date from inside the file. A sidecar file gets lost when the image is moved.
  Evidence: TwitterMediaHarvest #429 (2027-01-01) asks for XMP written into saved images. Greasy Fork's Twitter/X Media Downloader (script 529453) already does it. Aviary writes sidecar files only (`src/features/media/sidecar.ts`).
  Touches: a new XMP writer for JPEG (APP1) and PNG (iTXt), the download path in `src/features/media/downloader.ts` (which has to hold the bytes to add the block), an option that's off by default.
  Acceptance: A JPEG fixture gains an XMP block with the author, post URL and date, and the image data after it is byte-for-byte unchanged. A PNG fixture gains an iTXt chunk. With the option off, files are untouched.
  Complexity: M

- [ ] P3 — F524: Show X's "probable spam" replies once per thread (optional)
  Why: X hides ordinary replies behind its spam filter, and readers have to open that section by hand on every thread.
  Evidence: r/Twitter 1yvkgk0 (11 points): normal replies are "flagged as spam". Nothing in `src` presses X's reveal control.
  Touches: a new option in the reading features, pressing X's own reveal control once per conversation and never again after X re-renders it. Gate first: check in the network panel on both clients whether pressing the control makes X fetch the hidden replies (it may be a timeline cursor that loads them through another `TweetDetail` request). If it does, pressing it automatically means Aviary causes requests the user didn't make, so drop this item and add it to Rejected Ideas in RESEARCH.md.
  Acceptance: Only if the gate passes: a thread fixture with the control gets one press per load, a re-render doesn't cause a second, and with the option off nothing is pressed.
  Complexity: S

- [ ] P3 — F525: A stronger unread highlight on Notifications
  Why: X's unread tint is too faint for some readers to see.
  Evidence: r/Twitter 1y9ufh2: the unread highlight "was so soft it was basically unnoticeable". `src/features/appearance/theme.ts` has no notification rule.
  Touches: `src/features/appearance/theme.ts` (a rule on X's unread marker, once a live check finds it), theme tests.
  Acceptance: An unread notification fixture gets an edge bar, drawn as a border so it survives forced-colors mode, with at least 3:1 contrast against the row's background in each theme. The unread row keeps a light tint, so its text, muted text and links stay at 4.5:1 or better. Read rows don't change. Live check owed for the unread marker.
  Complexity: S

- [ ] P3 — F527: Keep imported rule sets as layers
  Why: An imported rule set merges into one flat list, so it can't later be switched off, updated or removed as a unit.
  Evidence: Bluesky's moderation lets users stack lists and labelers, "layering them like building blocks on top of the Bluesky app's foundation" (2024-03-12). Aviary's import merges into `filter.rules` (`src/features/filtering/rule-import.ts`), and the only modes are `add` and `replace` (`src/features/filtering/rules.ts:105`). Titles, expiry and a preview exist, but the set's identity is lost on import.
  Touches: the settings schema in `src/platform/settings.ts` (a list of rule sets with an id, title, source, on/off state and lines, plus a migration), `rule-import.ts`, the filter evaluator, the rules UI, settings and filter tests. Changes the stored format.
  Acceptance: Importing two sets and switching one off stops only its rules from matching. Importing the same set again replaces only its own lines. Settings from before the change load with every existing rule in one "My rules" layer and filter exactly as before.
  Complexity: L

- [ ] P3 — F528: A read-only local MCP server over an exported backup
  Why: Letting an AI assistant read your saved posts is the newest paid feature among bookmark tools. Aviary can offer it with no server and no change to the extension.
  Evidence: Tweetsmash's $99 Yearly Pass includes an "MCP server for AI agents". Raindrop lists MCP under Pro. Matter says "Give your agents access to your library with our API and CLI." SingleFile v1.52.0 (2026-12-30) saves to a user-run MCP server on localhost. Aviary's yt-dlp helper (`tools/yt-dlp-helper.mjs`) is already a user-run local tool of the same kind.
  Touches: new `tools/library-mcp.mjs`, a stdio server that opens one backup file named at start and offers search, get-post and list-bookmarks. A small hand-written JSON-RPC loop on stock Node, like the yt-dlp helper, so it runs without `npm install`. It makes no network calls and writes nothing, and it returns only an allowlist of post and bookmark fields, never settings, cleanup history or mute lists from the same backup. A README section that also warns that post text is written by strangers and can carry instructions aimed at the assistant.
  Acceptance: A test starts it on a fixture backup, sends `initialize`, `tools/list` and a search over stdio, and gets the matching posts. No response contains a field outside the allowlist. It refuses any file path other than the one it was started with.
  Complexity: M

- [ ] P3 — F529: Switch off a broken feature through the opt-in update check
  Why: When X breaks a feature, users wait for a release to stop it misbehaving. A data-only list can switch it off sooner.
  Evidence: Refined GitHub keeps `broken-features.csv` ("Feature name, Issue describing bug, Minimum working version"), read by `hotfix.tsx` (2026-12-14), and its options page says "This feature was disabled until version…". Aviary's opt-in update check (`src/extension/update-check.ts`) already reads one file from GitHub, so a list needs no new permission.
  Touches: `src/extension/update-check.ts`, `src/features/registry.ts` (feature ids), `src/features/core/update-notice.ts` (the notice), a `broken-features.csv` in the repo, `tests/update-check.test.mjs`. The list only ever names known feature ids and versions. It never carries code. It gets its own opt-in switch, separate from the update check, since people who turned on update notices didn't agree to remote changes. A fixed list of features can never be switched off this way (ad and privacy protection, cleanup's safety stops), and each switched-off feature offers "Turn on anyway". Extension only: the userscript has no update fetch of its own.
  Acceptance: With the switch on, a list naming a feature with a minimum version above the running one keeps that feature off and shows why, and "Turn on anyway" brings it back. A newer running version ignores the entry. Unknown ids, protected ids and malformed rows are skipped. With the switch off, the list is never fetched, even when the update check is on.
  Complexity: M

- [ ] P3 — F530: Export to Obsidian only what's new
  Why: Every Obsidian export is a full ZIP, so keeping a vault current means importing everything again.
  Evidence: The x-bookmarks-sync Obsidian plugin adds only bookmarks the vault doesn't have, and "when it can't, the next one re-scans in full rather than assuming". Aviary's Obsidian export builds a fresh `aviary-obsidian.zip` every time (`src/features/export/external-targets.ts:58-104`). `src/features/library/snapshots.ts` already tracks whether a scan reached the end (`reachedEnd`).
  Touches: `src/features/export/external-targets.ts` (stable file names per post, a "new since last export" mode), a stored record of the last export's post ids in the active Aviary profile, written only after the download reports complete, the export UI and its tests.
  Acceptance: After adding two posts, a second export holds exactly those two, and unchanged posts keep the same file names as in the first export. A cancelled or failed download leaves the record as it was. Clearing the record makes the next export a full one.
  Complexity: M

- [ ] P3 — F531: Check a finished cleanup again later
  Why: Users report deleted posts coming back days later. Aviary only checks within the same run.
  Evidence: tweetdelete #1: deletions reappeared, "including tweets I deleted by hand", and r/Twitter 1yws6tc reports the same. Aviary's cleanup has a same-run verification reload (`src/features/account-cleanup/runner.ts:1196`) and nothing after the run ends. The run state's `deletedIds` (`state.ts:487`, the last 10,000) can't answer "what did that run delete": it's carried into the next run (`runner.ts:145`), it also holds posts that were already gone (`runner.ts:754-755`), and an archive retry skips ids that already have an outcome (`runner.ts:675`).
  Touches: `src/features/account-cleanup/state.ts` (a separate, capped record of confirmed deletions per run, tied to the X account it ran on, with a clear button), `src/features/account-cleanup/runner.ts` (a "Check again" scan of that account's profile that lists any that came back, and a retry that isn't skipped by old outcomes), the cleanup page. A scan that didn't reach the end reports "couldn't finish", never "nothing came back". No schedule; it runs only when the user asks.
  Acceptance: A profile fixture holding two confirmed deletions from a finished run makes "Check again" list those two and no others, and a post that was already gone before the run isn't listed. Signed in as another account, the check refuses to run. A scan cut short reports that it couldn't finish. Clearing the record empties it.
  Complexity: L

- [ ] P3 — F532: Keep X's bookmark folder names
  Why: Premium users sort bookmarks into folders on X, and Aviary's library drops those names.
  Evidence: Dewey will "Bring your folders from X", and Tweetsmash exports "Twitter Blue bookmark folders". Huntly's `d27a139` names X's folder operation (`bookmarkCollectionQuery`). Aviary's `folder` field (`src/features/library/bookmarks.ts:44`) is a label the user sets, and `parseCapturedBookmarks` (`src/features/library/bookmark-capture.ts:24`) reads posts from bookmark responses but never a folder name.
  Touches: `src/features/library/bookmark-capture.ts` (read the folder list and a folder's timeline when the user opens them), `src/features/library/bookmarks.ts` (fill `folder` only when the user hasn't set one, and keep which X account the folder came from, since the library is kept per Aviary profile, not per X account), library tests.
  Acceptance: With a scrubbed folder-timeline fixture, captured bookmarks get that folder's name, and a folder the user already set isn't overwritten. A same-named folder captured from a second account stays separate. Live check owed: needs a Premium account with folders to record the fixture.
  Complexity: M

- [ ] P3 — F533: Export X's mute list from what the page already loads
  Why: X has no export for muted accounts, so moving to a new account means muting everyone again by hand.
  Evidence: Greasy Fork script 613013 (created 2026-12-26, updated 2026-12-30): "X has no way to save your mute list or move it to another account. This script adds one." Aviary keeps its own mute words (`docs/FEATURES.md:207`) but never reads X's muted accounts.
  Touches: passive capture of the muted-accounts response when the user opens that settings page (the operation name needs a live check), kept per X account, plus a CSV export and a place in the library backup. No requests of its own, and no import that would mute accounts on X.
  Acceptance: A scrubbed muted-accounts fixture yields every handle and id in the export, and no other operation's responses add to it. Lists captured on two accounts export separately.
  Complexity: M

