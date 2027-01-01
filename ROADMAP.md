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

- External live verification: the `F497` and `F498` checks can't run on the maintainer's account any more. It had the rebuilt client from 2026-12-16 to 2026-12-24 and the older one on every page probed on 2027-01-01. Use a logged-out session or a test account X has on the rebuilt client. The `/i/oauth2/authorize` entry (`F513`) only lasts until the tab reloads or closes, so it can't check `F497`'s first page load or a post opened in a new tab. Signed in, `/i/bookmarks` now redirects to `/i/history`, and the page runs an operation named `Bookmarks`, which `isBookmarkOperation` matches. The account had no bookmarks, so mirroring itself is still unverified. The new checks this pass found are listed there under "Added 2027-01-01".
- `F449` (Chromium floor): Chrome now ships every two weeks. 160 reaches stable on 2027-01-05 and 161 on 2027-01-19, so any "Stable 159" wording goes stale on 2027-01-05.
- `F502` remainder: `eslint.config.mjs:33-38` sets no `project` or `projectService`, so Aviary has no typed linting and typescript-eslint 8.79.0 shouldn't change any findings. The minimatch part is now `F510`.
- `F125` (distribution): TwitterMediaHarvest v4.5.16 (2026-12-30) ships a signed `.xpi` on its GitHub releases that updates itself, the model this item needs. OldTwitter #859 asks for the same thing.
- `F372`: `/i/oauth2/authorize` loads the rebuilt client for one tab even on an account X has on the older one, but Control Panel's v4.99.10 notes say "it goes away if you refresh or close the tab". It helps only with checks that stay inside one tab's in-app navigation.
- `F374` (ad request matcher): the rebuilt client also sends the ad logger to `api.x.com`. The page guard and the DNR rule both cover that host now.

### P1

### P2

- [ ] P2 — F517: Move the userscript's other ten locales into `@resource` files
  Why: The userscript is 3,710,274 bytes against a 3,720,000-byte budget (`tools/preflight.mjs:103`), about 9.5 KB of room. A third of it is translations most people never load, and every new string lands in eleven locales, so the P1 items alone could use up what's left. Build this before the string-heavy items, or raise the budget on purpose.
  Evidence: An esbuild metafile of the userscript entry puts `src/platform/i18n-catalog.ts` at 1,195,229 of 3,664,426 bytes. `src/platform/i18n-locales.ts:8` lists eleven locales (English plus ten). Tampermonkey and Violentmonkey both preload `@resource` files and hand them over through `GM_getResourceText`. The extension already loads the catalog lazily (`tests/i18n-load-lazy.test.mjs`). The release asset list (`RELEASE_ASSETS`, `tools/release-local.mjs:23`) has no locale files today.
  Touches: `tools/build.mjs` (one JSON file per locale, generated from the locale list, and the `GM_getResourceText` grant in `userscriptBanner` at `:621`), `tools/userscript-meta.mjs` (a `@resource` URL per locale pinned to the release tag), `tools/release-local.mjs` (upload the locale files as release assets), `src/platform/i18n.ts`, the budget in `tools/preflight.mjs`, `docs/PRIVACY.md` and the README, the userscript tests. Add `#sha256=` integrity hashes to each URL if both managers honor them (Tampermonkey documents them; check Violentmonkey first). The trade-off to state plainly: the manager downloads those files from the same GitHub release when it installs or updates the script, and a single-file offline install stops working. Recommend this over per-locale builds, which would make switching language mean reinstalling. At about 2.6 MB the script is still over Greasy Fork's 2 MB limit, so this doesn't help `F125`.
  Acceptance: The built userscript drops by at least 1 MB. Every `@resource` URL in the header resolves against the tagged release, one per non-English locale in the locale list. With `GM_getResourceText` stubbed, a German setting shows German strings. With it missing, English shows and a warning is logged.
  Complexity: M

- [ ] P2 — F534: Say which X client each single-client option works on
  Why: Diagnostics and the panel's Selector health rows now say which web client a tab has, but an option that only acts on one client still reads as if it works everywhere, so someone on the other client sees it do nothing.
  Evidence: X moves accounts between its two web clients in both directions (Control Panel for Twitter #972, r/Twitter 1ytu8e0). RES #5782 hides options that do nothing on new Reddit. No option description in the panel names a client today, and which options depend on markup only one client has isn't written down anywhere.
  Static audit (2027-01-01, read from the code, not yet checked live): **Open profile media on Photos** (`layout.mediaPhotos`) returns early on the rebuilt client because X already opens Media on photos there (`src/features/layout/sort-order.ts:312`). **Hide thread recommendations** needs `h2[role="heading"]` (`thread-recommendations.ts:83`), taken from a capture older than the rebuilt client. **Label photos without a description** reads a button only the rebuilt client has been seen with (`photo-alt.ts:4-10`), so the older client may get every photo labelled. **Premium / verified posts** matches `icon-verified`, which the adapter doesn't stamp, or an English-only aria-label (`predicates.ts:93`). The title badge yields to the rebuilt client on purpose (F373 in Roadmap_Blocked). Delete X activity's Reposts waits for `unretweetConfirm`, which the rebuilt client doesn't show (F372). The Premium nav chip was a gap and is fixed (990d18b). The Reposts filters are F535.
  Touches: the candidates above, checked on each client (the profile-copy probe in `tools/live-probe.mjs` for the older client, `--rebuilt` for the newer one). Fix a gap wherever a capture shows the other client's markup. Only what X itself makes moot gets a short note in its description in `src/ui/control-center/sections/`, with the matching `PANEL_STRINGS` translations. `detectXClient` in `src/platform/x-client.ts` can grey out the note's other half.
  Acceptance: Each option that works on only one client names that client in its description, checked live on both clients. Options that work on both say nothing new.
  Complexity: M

- [ ] P2 — F535: Make the Reposts filters work on X's older web client
  Why: **Reposts** and **Reposts of their own posts** only match the rebuilt client's repost icon. On the older client, which the maintainer's account has, they most likely hide nothing.
  Evidence: `REPOST_ROW_ICON` at `src/features/filtering/predicates.ts:78` is `[data-testid="socialContext"] [data-icon="icon-repost-fill"]`. On the older client `socialContext` is a text span inside the reposter's link, with the icon in a column beside it and no `data-icon` (the shape `tests/account-cleanup-dom.test.mjs:816` models), and the DOM adapter doesn't run there. `tests/reposts-filter.test.mjs` only has rebuilt-client markup (c24c4eb).
  Touches: one repost row, one pinned row and one other social row (liked, follows) copied from a signed-in Home timeline on the older client with the profile-copy probe, scrubbed into a fixture. Then a second selector in `STRUCTURAL_SELECTORS.repost` and in `readSelfRepost`, keyed on the older client's repost icon, and `tests/reposts-filter.test.mjs`.
  Acceptance: On the older-client fixture a repost hides while a pinned post, a quote and the other social row stay. The rebuilt-client cases still pass.
  Complexity: S

### P3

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

