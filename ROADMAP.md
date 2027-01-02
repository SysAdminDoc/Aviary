# Aviary ROADMAP

Version: `1.56.1`

Date: 2027-01-02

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

## Research-Driven Additions (2027-01-02)

Grounded in [RESEARCH.md](RESEARCH.md) (2027-01-02), audited against `origin/main` (`a1b6f046`, where `F507`–`F535` are already landed). Numbering continues sequentially from `F535`. Acceptance lines specify the automated tests to add; items requiring a live signed-in check add an entry to `Roadmap_Blocked.md` when built. Until `F439` lands on `main`, append any new translations in place in `src/platform/i18n-catalog.ts` rather than running a destructive `i18n-sync`.

What the new evidence changes for items already in [Roadmap_Blocked.md](Roadmap_Blocked.md):

- `F449` (Chromium floor): HTML Sanitizer API (`Element.setHTML()`) shipped in Firefox 148 (`2026-02-24`) and Chrome 146 (`2026-03-10`), and Chrome's Prompt API (`LanguageModel`) reached desktop web stable in Chrome 148 (`2026-05-05`, Extensions 138). Hold Chrome `111` (fixing the `user-notes.ts` crash in `F537`) or jump once to `146+`/`148+` instead of bumping twice via `136`.
- `F283` (adaptive quality comparison): `yt-dlp/yt-dlp#18080` (`2026-12-22`) reports ongoing debate over whether X's HLS `.m3u8` streams beat progressive MP4 quality, reinforcing keeping progressive MP4 as the zero-setup default until measured on a real post.
- `F121` (Articles / longform filter): Greasy Fork `#614239` (`2027-01-01`) matches Tailwind utility classes (`group/article-card`) on X's rebuilt client; remains blocked on a semantic or GraphQL payload marker.
- `Scope the media display modes to genuinely sensitive media`: `r/uBlockOrigin 1yexobi` (`2026-12-07`) notes `svg[data-icon="icon-eye-off"]` and `.blur-2xl` on X's rebuilt client; remains blocked on an authenticated sensitive-media capture (`legacy.possibly_sensitive` stays the language-independent payload path).
- `F502` remainder: `@typescript-eslint/* 8.79.0` still waits on `.npmrc` `min-release-age=7` until `2027-01-04`. Note also Node 22 reaches EOL on `2027-04-30` (`nodejs/Release` `schedule.json`) and Node `22.24.0` bundles `npm 10.9.9`, below the `npm 11.17.0` release-gate floor (`F543`).

### P1

- [ ] P1 — F536: Refuse outdated `yt-dlp` binaries before spawning and raise the floor to `2026.10.26`
  Why: `tools/yt-dlp-helper.mjs` reads `yt-dlp --version` and launches the download anyway (warning only afterward), and `YTDLP_SAFE_VERSION` (`2026.06.09`) predates `GHSA-6v4j-43gg-vj32` (`2026-07-04`) and the `2026.10.26` bundled-executable MITM fix (`certifi` `GHSA-6q48-6c7w-9gw2` critical + `brotli`).
  Evidence: `tools/yt-dlp-helper.mjs:270-281`, `src/features/media/yt-dlp-helper.ts:23`, `src/features/media/media-buttons.ts:1058-1065`; `yt-dlp` `GHSA-vx4q-3cr2-7cg2` (`2026-06-09`), `GHSA-6v4j-43gg-vj32` (`2026-07-04`), release `2026.10.26` (`2026-10-26`, also requires Python `3.11+`), `certifi` `GHSA-6q48-6c7w-9gw2` (`2026-10-20`).
  Touches: `tools/yt-dlp-helper.mjs`, `src/features/media/yt-dlp-helper.ts`, `src/features/media/media-buttons.ts`, `src/platform/i18n-catalog.ts` (append in place until F439 lands), `docs/INSTALL.md`, `CHANGELOG.md`, `tests/yt-dlp-helper.test.mjs`.
  Acceptance: A job whose `yt-dlp --version` returns an unparseable string or a version `< 2026.10.26` fails before spawning the download process with an actionable upgrade message (`yt-dlp -U`), prefix-parses valid nightly/distro suffixes (`2026.10.26.232812`, `2026.10.26+debian1`) without false refusal, documents the Python `3.11+` floor change in `docs/INSTALL.md` and `CHANGELOG.md`, and unit tests prove `spawnProcess` is called only for `--version` and never for the download.
  Complexity: S

- [ ] P1 — F537: Guard Popover API calls in account notes on Chrome 111–113 and fix the recorded floor
  Why: `src/features/library/user-notes.ts:245-283` calls `matches(":popover-open")`, `hidePopover()`, and `showPopover()` with no feature detection, throwing `SyntaxError`/`TypeError` on Chrome `111–113` under Aviary's declared `CHROME_FLOOR = "111"`, while `browser-floors.ts:46` misstates Popover API as Chrome `116` instead of `114`.
  Evidence: `src/features/library/user-notes.ts:245-283`, `src/extension/browser-floors.ts:36,46`, `src/features/core/feature-toast.ts:135`; Chrome Popover API announcement (`developer.chrome.com/blog/introducing-popover-api/`, `2023-05-23`, Chromium `114`).
  Touches: `src/features/library/user-notes.ts`, `src/extension/browser-floors.ts`, `src/features/core/feature-toast.ts`, `docs/INSTALL.md`, `tests/user-notes.test.mjs`.
  Acceptance: Clicking a note badge in a DOM without `showPopover`/`hidePopover` or `:popover-open` opens, positions, syncs `aria-expanded`, dismisses on outside click, re-click, or `Escape` (returning focus to the trigger button), and cleans up on `destroy()` without throwing; `PLATFORM_FEATURE_FLOORS` records Chrome `114` for Popover API.
  Complexity: S

- [ ] P1 — F538: Treat Tampermonkey `GM_download` permission refusal as terminal in single and batch downloads
  Why: `tryGmDownload` discards `onerror`'s reason code (including Tampermonkey 5.5's `not_permitted` when the user declines the optional download permission prompt), retrying fallback URLs and falling through to `triggerAnchor`, while `batch-downloader.ts` stops subsequent jobs only for the extension-specific `DownloadPermissionError`.
  Evidence: `src/features/media/downloader.ts:564-586, 686-729`, `src/features/media/batch-downloader.ts:686-693, 1026-1029`; Tampermonkey `5.5.0` changelog (`2026-05-08`) and `GM_download` docs (`not_permitted`).
  Touches: `src/features/media/downloader.ts`, `src/features/media/batch-downloader.ts`, `src/features/media/media-buttons.ts`, `src/platform/i18n-catalog.ts` (append in place until F439 lands), `tests/media-downloader.test.mjs`, `tests/media-batch-pacing.test.mjs`.
  Acceptance: A `GM_download` `onerror` carrying `not_permitted` (or an explicitly observed user-cancellation payload — never classifying generic `not_succeeded` as user cancel) aborts immediately without retrying remaining URLs or calling `triggerAnchor`, stops a multi-item serial batch and resumed queue without invoking the extension Options page, surfaces a localized userscript-appropriate message, and preserves fallback retries for ordinary transfer failures.
  Complexity: S

- [ ] P1 — F539: Ship the MIT license notice inside both extension ZIPs and the built userscript
  Why: `LICENSE:12-13` requires the copyright and permission notice in all copies of the software, yet `tools/build.mjs` copies no `LICENSE` into extension directories/ZIPs and `dist/aviary.user.js` carries no `@license MIT` or permission notice.
  Evidence: `LICENSE:12-13`, `tools/build.mjs:258-277, 409-465`, `dist/aviary.user.js:1-23`.
  Touches: `tools/build.mjs`, `tools/userscript-meta.mjs`, `tools/preflight.mjs`, packaging contract test.
  Acceptance: `npm run build` includes `LICENSE` inside `dist/extension-chrome/` and `dist/extension-firefox/` (and both ZIPs), emits `@license MIT` and the full MIT copyright/permission header in `dist/aviary.user.js`, and `tools/preflight.mjs` fails if any shipped artifact omits them.
  Complexity: S

- [ ] P1 — F540: Handle Anthropic HTTP 200 `stop_reason: "refusal"` explicitly
  Why: Anthropic resumed billing for pre-output refusal categories on `2026-09-24` (returning HTTP `200` with `stop_reason: "refusal"` and `stop_details`), yet `ai-provider.ts` reports it as `{ ok: true, text: "" }`, inviting the user to re-run and pay twice.
  Evidence: `src/features/integrations/ai-provider.ts:203-217`, `src/features/ai/command-menu.ts:353-380`; Anthropic release notes (`2026-09-24`) and billing guide (`2026-06-09`).
  Touches: `src/features/integrations/ai-provider.ts`, `src/features/ai/command-menu.ts`, `src/platform/i18n-catalog.ts` (append in place until F439 lands), `tests/ai-provider.test.mjs`.
  Acceptance: A synthetic HTTP `200` Anthropic response with `stop_reason: "refusal"` returns `{ ok: false, refused: true, ... }`, renders a clear localized refusal message noting the provider may still charge for the request instead of an empty answer, and keeps `max_tokens` handling intact.
  Complexity: S

### P2

- [ ] P2 — F541: Passively observe X deletion rate-limit headers to pause Account Cleanup before hitting 429
  Why: Account Cleanup paces only Likes via a hard-coded 500/15-min counter and reacts to Posts/Replies/Reposts/Bookmarks limits only after X returns errors or Cloudflare 1015, whereas Cyd (`v1.2.5`, PR `#734`) reads `x-rate-limit-remaining` and `x-rate-limit-reset` on delete mutations to pause beforehand.
  Evidence: `lockdown-systems/cyd` PR `#734` (`2026-10-18`, released in `v1.2.5`, `2026-12-21`); `src/page/page-agent.ts` (0 rate-limit header readers), `src/features/account-cleanup/runner.ts`.
  Touches: `src/page/page-agent.ts` (forward numeric `x-rate-limit-remaining`/`x-rate-limit-reset` only for `DeleteTweet`, `DeleteRetweet`, `UnfavoriteTweet`, `DeleteBookmark`), `src/platform/page-bridge.ts`, `src/features/account-cleanup/runner.ts`, `src/features/account-cleanup/state.ts`, `src/platform/i18n-catalog.ts` (append in place until F439 lands), `tests/account-cleanup*.test.mjs`.
  Acceptance: When a synthetic delete-mutation HTTP `200` response reports `x-rate-limit-remaining <= 2` and a future `x-rate-limit-reset`, cleanup clamps the wait (max 20 min, ignoring past/non-finite/ms-skewed values), pauses until reset while showing remaining wait, cancels immediately on Stop/Abort, records header-observed vs. hidden state in diagnostics while preserving the existing 500/15-min Likes fallback when headers are absent, and never pauses on peripheral GraphQL operations. Live check owed: confirm whether `api.x.com` exposes those headers via CORS on X's rebuilt client.
  Complexity: M

- [ ] P2 — F542: Add full MCP `2026-07-28` compliance (`server/discover`, envelopes, `-32022` negotiation) to `tools/library-mcp.mjs`
  Why: `tools/library-mcp.mjs:249-282` stops at `2025-11-25`, currently serves `tools/list` and `tools/call` without checking initialization or version, and rejects `server/discover`, whereas the `2026-07-28` MCP specification requires `server/discover`, `resultType`/`ttlMs`/`cacheScope` fields, per-request `_meta` validation, and `-32022` (`UnsupportedProtocolVersionError`).
  Evidence: `tools/library-mcp.mjs:18, 249-282`; MCP `2026-07-28` release post (`blog.modelcontextprotocol.io/posts/2026-07-28/`), schema (`modelcontextprotocol.io/specification/2026-07-28/schema`), and versioning spec (`modelcontextprotocol.io/specification/2026-07-28/basic/versioning`).
  Touches: `tools/library-mcp.mjs`, `tests/library-mcp.test.mjs`, `docs/FEATURES.md`.
  Acceptance: `server/discover` returns a schema-valid `DiscoverResult` (`resultType`, `ttlMs`, `cacheScope`, capabilities, supported versions including `2026-07-28`); modern `tools/list` and `tools/call` carry compliant `2026-07-28` result envelopes and validate per-request version metadata, returning JSON-RPC `-32022` (`UnsupportedProtocolVersionError` with supported versions) on unsupported versions like `1900-01-01`; legacy `2025-11-25` `initialize` sessions keep working identically.
  Complexity: M

- [ ] P2 — F543: Require `npm >= 11.17.0` and document/check Playwright browser installation on clean checkouts
  Why: `README.md:187-201` documents `npm 11.10+` and skips browser installation before `npm run verify:fast`, causing `npm audit signatures` to fail with `ETARGET` under `min-release-age=7` prior to `npm 11.17.0` (Node `22.24.0` bundles `npm 10.9.9`) and `tests/storage-authority-browser.test.mjs:65-68` to fail immediately without Playwright browsers.
  Evidence: `README.md:187-201`, `tools/release-gate.mjs:17`, `tools/verify-fast.mjs`, `tests/storage-authority-browser.test.mjs:65-68`; `npm/cli` `v11.17.0` (`2026-06-11`) & PR `#9430` (`2026-05-28`), `nodejs.org` v22.24.0 & v24.24.0, `playwright` `v1.38.0` & `v1.66.1`.
  Touches: `README.md`, `docs/INSTALL.md`, `tools/verify-fast.mjs`, `tools/release-gate.mjs`, `tests/local-release.test.mjs`.
  Acceptance: `README.md` and `docs/INSTALL.md` document `npm >= 11.17.0` (noting Node 22's bundled `npm 10.9.9`) and `npx playwright install chromium firefox` between `npm ci` and `npm run verify:fast`; `release-gate.mjs` fails fast with an actionable error when the resolved npm CLI is `< 11.17.0`, and `verify-fast.mjs` reports missing Playwright browsers clearly.
  Complexity: S

- [ ] P2 — F544: Support X's full-screen video viewer in `extractMediaViewer` and media button placement
  Why: `extractMediaViewer` (`src/features/media/extract.ts:147`) only matches `/status/<id>/photo/<n>`, so opening a video in X's full-screen viewer (`/status/<id>/video/<n>`) renders no Download button.
  Evidence: `src/features/media/extract.ts:147-205`, `src/features/media/media-buttons.ts:691-730`; `ataberkcemunal/x-downloader` commit (`2027-01-01`, "place video viewer downloads next to Share").
  Touches: `src/features/media/extract.ts`, `src/features/media/media-buttons.ts`, `tests/media-extract.test.mjs`, `tests/media-buttons.test.mjs`.
  Acceptance: A dialog fixture at `/<handle>/status/<id>/video/1` with observed video metadata renders one Download button using the viewer action-bar placement verified with `F520` (or non-overlapping corner fallback), resolves the best direct variant under the quality cap, and cleans up on dialog close or `destroy()`. Live check owed on both X clients (run alongside `F520`).
  Complexity: M

- [ ] P2 — F545: Hide X's photo-corner Grok "Edit Image" overlay under Hide Grok
  Why: X renders a photo-corner Grok `"Edit Image"` overlay (`/i/grok-redirect`, `/i/imagine`, `https://grok.com/imagine`) that collides with Aviary's media download buttons and is missed by `POST_GROK_BUTTON_SELECTOR` (`src/platform/selectors.ts:93-94`) when lacking a Grok icon or sitting inside the photo viewer outside `<article>`.
  Evidence: `src/features/layout/declutter.ts:535-545`, `src/platform/selectors.ts:93-94`; `insin/control-panel-for-twitter#915` (closed `2026-08-16` EST) and fixing commit `64908f9` (`:is([href^="/i/imagine"], [href^="https://grok.com/imagine"], [href^="/i/grok-redirect"])`).
  Touches: `src/features/layout/declutter.ts`, `src/platform/selectors.ts`, `tests/grok-declutter.test.mjs`.
  Acceptance: With `layout.hideGrok` enabled, `/i/grok-redirect`, `/i/imagine`, and `https://grok.com/imagine` photo-overlay links (with or without a Grok icon) inside `[data-testid="tweetPhoto"]` and the photo viewer dialog are hidden while keeping ordinary post-text Grok links, photo alt-text badges, and Aviary's media controls intact; disabling or destroying restores them. Live check owed on both X clients (run alongside `F514`).
  Complexity: S

- [ ] P2 — F546: Handle 5+ image and mixed photo/video carousels cleanly in Grid layout
  Why: `syncCarousels` (`src/features/media/media-presentation.ts:81-94, 185`) requires a `tweetPhoto`, caps `data-av-carousel` at `4`, and forces `padding-bottom: 56.25%`, squishing 5–20 image carousels into thin strips inside a 16:9 box.
  Evidence: `src/features/media/media-presentation.ts:81-94, 184-205`; Greasy Fork `#607842` (`2027-01-02`, 5–20 image grid with `+N` expand) and `#607722` (`2027-01-01`, mixed video/image grid with `+N`).
  Touches: `src/features/media/media-presentation.ts`, `src/platform/i18n-catalog.ts` (append in place until F439 lands), `tests/media-presentation.test.mjs`.
  Acceptance: A 5+ slide carousel fixture renders the first 4 tiles cleanly in a 2×2 grid with a `<button type="button">` `+N` reveal control carrying a localized `aria-label` and `aria-expanded` (removing the 16:9 height clamp and moving focus to the first newly revealed tile or expanded container when pressed), mixed photo+video carousels render without collapsing video players, and `destroy()` strips all added attributes and controls. Live check owed on both X clients.
  Complexity: M

### P3

- [ ] P3 — F547: Add on-device "Explain" via Chrome's stable Prompt API (`LanguageModel`), gated on `F521`'s live `Permissions-Policy` check
  Why: Translate and Summarize already run locally on Chrome `138+` with zero keys, while Explain still requires copying a prompt or a paid BYOK provider even though Chrome's Prompt API (`LanguageModel`) is stable in Chrome `138+` Extensions and `148+` Desktop Web.
  Evidence: `src/features/ai/command-menu.ts:73-77, 282-308`; `developer.chrome.com/docs/ai/built-in-apis` (`2026-12-02`) and `developer.chrome.com/docs/ai/prompt-api` (`2026-05-05`).
  Touches: new `src/features/ai/on-device-explain.ts`, `src/features/ai/command-menu.ts`, `src/platform/i18n-catalog.ts` (append in place until F439 lands), `docs/PRIVACY.md`, `docs/FEATURES.md`, `tests/on-device-explain.test.mjs`.
  Acceptance: Prerequisite: `F521`'s live Chrome `138+` check confirms `x.com` `Permissions-Policy` exposes built-in AI (or routes via extension context). When `LanguageModel` is available or downloadable, the AI menu offers "Explain on this device" (working in Local-only mode, wrapping post text in untrusted-data framing, truncating to `inputQuota`, downloading only on explicit click with progress, rendering plain text, and never offering Fact-check on-device); when absent, the menu is unchanged.
  Complexity: M

- [ ] P3 — F548: Package filtered Library or bookmark-folder captured media into a single local ZIP
  Why: Saving dozens of bookmarked images today triggers dozens of individual browser downloads, whereas Dewey (`$90/yr`) and Greasy Fork `#529453` (`13,532` installs) package multi-media saves into one ZIP, and Aviary already ships a zero-dependency ZIP writer (`src/features/export/zip-store.ts`) and asset packager (`src/features/export/assets.ts`).
  Evidence: `getdewey.co/pricing` (`$90/yr`), Greasy Fork `#529453` (`2027-01-01`, "ZIP packaging"), `EltonChou/TwitterMediaHarvest#137`, `r/DataHoarder 1yctn9o` (`2026-12-04`); `src/features/library/query-model.ts:509, 526-527`, `src/features/export/assets.ts:160-181`, `src/features/export/zip-store.ts`.
  Touches: new `src/features/media/zip-batch.ts`, `src/features/export/assets.ts`, `src/features/core/control-center.ts`, `src/ui/control-center/sections/library.ts`, `src/platform/i18n-catalog.ts` (append in place until F439 lands), `tests/library-media-zip.test.mjs`.
  Acceptance: Joins bookmark records to captured export records by `tweetId` (preserving `folderAccount`), reuses `prepareExportPackage()` and Aviary's existing CORS-safe extension/userscript media-byte fetch path (explicitly disabled with an explanation in Local-only/offline mode or when media-host grant is absent), enforces a concrete ZIP byte ceiling, bounded concurrency (2–3), and `AbortSignal` cancel/navigation teardown, writes one deterministic ZIP via `zip-store.ts`, and records any failed/expired (`403`/`404`) URLs in an archive manifest.
  Complexity: L

- [ ] P3 — F549: Retain passively observed `rest_id` strings in Snapshots to distinguish handle renames from unfollows
  Why: `src/features/library/snapshots.ts:178-226` collects and compares follower/following snapshots solely by `@handle` string, reporting an account rename as both an unfollow and a new follow.
  Evidence: `src/features/library/snapshots-feature.ts:55`, `src/features/library/snapshots.ts:178-226`, `src/platform/relationships.ts`, `src/features/core/control-center.ts:1035-1043`; Greasy Fork `#614197` (`2027-01-01`, reads `rest_id` to separate handle changes from missing accounts).
  Touches: `src/platform/page-bridge.ts`, `src/platform/relationships.ts` (or bounded passive `rest_id`-to-handle map), `src/features/library/snapshots.ts`, `src/features/library/snapshots-feature.ts`, `src/features/library/reports.ts`, `src/features/core/control-center.ts`, `src/ui/control-center/sections/snapshots.ts`, `src/platform/i18n-catalog.ts` (append in place until F439 lands), `tests/snapshots.test.mjs`.
  Acceptance: Passively maps observed follower/following GraphQL `rest_id` values as digit-only strings (preserving 19-digit 64-bit Snowflakes without `Number` truncation) onto captured snapshot entries; `diffSnapshots` and Markdown reports list same-`userId`/changed-handle entries under `renamed` (`oldHandle -> newHandle`), distinguish recycled handles (same handle, different `userId`), handle mixed legacy/new snapshot diffs cleanly, and round-trip through library backup/restore.
  Complexity: L

- [ ] P3 — F550: Add schema-constrained bulk bookmark auto-tagging (on-device `LanguageModel` or BYOK)
  Why: Keyword-guided bulk auto-tagging is Dewey's headline `$90/yr` feature, and Chrome's `LanguageModel` supports JSON-Schema `responseConstraint`, allowing zero-key local auto-tagging (or budgeted BYOK tagging with explicit disclosure) against user-supplied tags.
  Evidence: `getdewey.co/pricing`, `karakeep.app`, `developer.chrome.com/docs/ai/prompt-api` (`responseConstraint`); `src/features/library/bookmarks.ts:219-236, 756`, `src/features/integrations/ai-provider.ts`.
  Touches: new `src/features/library/bookmark-autotag.ts`, `src/features/library/bookmarks.ts` (conditional lock-checked tag addition and surgical undo), `src/ui/control-center/sections/library.ts`, `src/features/core/control-center.ts`, `src/platform/i18n-catalog.ts` (append in place until F439 lands), `tests/bookmark-autotag.test.mjs`.
  Acceptance: On-device mode gated on `F521`'s `Permissions-Policy` check; evaluates one bookmark per call with untrusted-data framing and `inputQuota` truncation, validates structured JSON output strictly against the user's tag allowlist, applies tags via a lock-checked conditional merge that skips or preserves concurrent manual edits from another tab and undoes only tags added by that batch, enforces hard per-batch caps plus `F540` refusal/`429` circuit-breaking, `F439` consent, and `F352` userscript gating on the BYOK path, and passes concurrency and undo unit tests.
  Complexity: L

- [ ] P3 — F551: Add a drag-and-drop dropzone for official X archive ZIP imports
  Why: Importing multi-gigabyte official X archive ZIPs currently requires the file picker dialog; drag-and-drop import is a direct usability improvement requested on competing archivers (`lockdown-systems/cyd#356`).
  Evidence: `lockdown-systems/cyd#356` (`2025-01-27`); `src/ui/control-center/sections/data.ts` (file input only).
  Touches: `src/ui/control-center/sections/data.ts`, `src/ui/control-center/styles.ts`, `src/platform/i18n-catalog.ts` (append in place until F439 lands), `tests/control-center-actions.test.mjs`.
  Acceptance: Dropping a `.zip` onto the Archive Import control highlights the dropzone cleanly across dark/light themes and `prefers-reduced-motion`, invokes the existing staged import pipeline, rejects non-ZIP drops with an accessible status error, and keeps the file-picker button keyboard-accessible.
  Complexity: S

- [ ] P3 — F552: Add an opt-in local "From your library" profile indicator using IndexedDB and archive data
  Why: Contextual profile sidebars (like Twemex's author highlights and past conversations) depend on X's API, whereas Aviary already stores captured posts, bookmarks, and archives locally and can surface a zero-request profile jump-link into Library filtered to the profile's author.
  Evidence: `twemex.app`; `src/features/library/query-model.ts:164-166`, `src/ui/control-center/sections/library.ts:509-516`, `src/features/library/bookmarks.ts`, `src/features/export/collector.ts`.
  Touches: new `src/features/library/profile-context.ts`, `src/platform/settings.ts`, `src/features/library/query-model.ts`, `src/features/core/control-center.ts`, `src/ui/control-center/sections/library.ts`, `src/platform/i18n-catalog.ts` (append in place until F439 lands), `tests/profile-context.test.mjs`.
  Acceptance: Off by default; when enabled on `/<handle>`, renders a `<button type="button">` with a descriptive localized `aria-label` (naming `@handle` and saved count) only when the active profile's local library holds posts or bookmarks authored by that handle, opens Library via the exact lexical `account:<handle>` filter (excluding unrelated mentions and triggering zero semantic-search provider calls even when semantic search is enabled) with focus moved into Library, and removes itself cleanly on `destroy()`.
  Complexity: M

- [ ] P3 — F553: Update Local Network Access docs for Firefox Desktop 153+ and Android 160+, and clarify Options permission context
  Why: `docs/INSTALL.md:88` documents local-network helper prompts only for Chrome `142+`, whereas Firefox Desktop `153.0` (`2026-07-21`) enabled Local Network Access restrictions by default for all users (Firefox Android in `160`, `2026-11-10`), and `src/platform/loopback-permission.ts:12` queries `navigator.permissions` from the extension Options origin while `extension-options.ts:248-253` describes the state as `x.com`'s site permission.
  Evidence: `docs/INSTALL.md:88-96`, `src/platform/loopback-permission.ts:12`, `src/entrypoints/extension-options.ts:248-253`; Firefox `153.0` release notes (`2026-07-21`), MDN `Permissions-Policy: local-network-access`.
  Touches: `docs/INSTALL.md`, `src/entrypoints/extension-options.ts`, `src/platform/i18n-catalog.ts` (append in place until F439 lands), `tests/extension-options-page.test.mjs`.
  Acceptance: `docs/INSTALL.md` documents Local Network Access prompts across Chrome `142+`, Firefox Desktop `153+`, and Firefox Android `160+` separately from extension host access; Options copy accurately reflects extension-origin loopback status vs. `x.com` site permissions and is covered by `tests/extension-options-page.test.mjs`.
  Complexity: S
