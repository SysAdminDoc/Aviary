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

