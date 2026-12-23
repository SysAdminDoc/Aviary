# Aviary blocked roadmap

2026-12-16: a signed-in headless probe of a copied Brave profile now runs from a development session (repo notes, "X's rebuilt web client"), and F338 was finished with it (the DOM observation is now dated from the rebuilt client). Items below that wait only on "the F338 session" mean that signed-in probe and can be picked up through it. X replaced its web app the same day, so re-check that each surface they describe still exists before building against it.

Each item below requires a state that is absent from the privacy-safe `_decoded/` fixtures.
Read-only authenticated recon on 2026-08-13 resolved current promoted-post/trend/house-promo
contracts without exporting session data, but the inspected routes did not expose blocked-author,
self-repost, or sensitive-media examples. Those behaviors still cannot be built from a guess.

Passive GraphQL capture can produce better evidence than a full private-page screenshot: enabling
"Keep raw payloads" in Export and scrolling a disposable test timeline records the server's own
bounded post description. Any contributed fixture must be minimized and scrubbed before it enters
the repository.

## F439: Ship Firefox `data_collection_permissions` and per-integration consent gates to `main`

Mozilla requires `browser_specific_settings.gecko.data_collection_permissions` on AMO for all new and updated add-on submissions in 2026 (`extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/`). Uncommitted local WIP (`src/features/integrations/data-consent.ts`, `tools/data-consent-map.mjs`, `tests/data-consent.test.mjs`, `tests/smoke/firefox-web-ext-lint.smoke.mjs`, and consent hunks in `manifest.firefox.json`, `extension-options.ts`, and integration modules) is intentionally held unstaged in the main checkout per the repo notes, and unlisted AMO signing also requires replacing the placeholder Gecko ID `aviary@example.local` with a permanent add-on ID.

Recommendation: Pick the permanent Gecko add-on ID, review the uncommitted consent WIP in the working tree, and land it as its own dedicated commit so Firefox builds pass `web-ext lint` and AMO signing cleanly.

## F449: Raise Chromium floor from 111 to 136+

Chrome Stable reached `159` and Firefox ESR is `153.9.0esr` as of 2026-12-21, making Popover API (Chrome 114/FF 125), `@scope` (Chrome 118/FF 146), `RegExp.escape()` (Chrome 136/FF 134), and Invoker Commands `commandfor` (Chrome 135/FF 144) all Baseline. Raising `minimum_chrome_version` in `src/extension/manifest.chrome.json` and `src/extension/browser-floors.ts` drops Chrome 111–135 users, which is a platform-support policy call requiring human sign-off.

Recommendation: Raise `CHROME_FLOOR` to `"136"` at the next minor release unless frozen Chromium 111–135 enterprise forks must remain supported, then delete the now-redundant Popover and `RegExp.escape` fallback branches.

## External live-environment verification (2026-12-22)

Unit tests, source contracts, Playwright visual/reflow/a11y suites, and clean-worktree preflight all pass, but this environment has no live signed-in `x.com` rebuilt-client browser session, live `yt-dlp` binary, live external endpoints (Aria2, Bluesky, Mastodon, Anthropic/OpenAI), or manual NVDA/VoiceOver screen-reader pass (`src/platform/x-dom-adapter.ts`, `tools/yt-dlp-helper.mjs`, `src/features/integrations/`, `src/ui/control-center.ts`).

Also owed here: open a repost on a signed-in Home timeline and note whether X keeps the engagement row inside or outside the original's `<article>`. `postOf()` handles a flat repost and both nested shapes in tests, so this only says which one X really uses.

Also owed on the same session:
- **Use the browser's right-click menu** (Downloads): on Home and on one open post, right-click a photo and a video. The browser's menu should open with Save image and "Download media with Aviary". Then right-click a picture in X Chat, where X's own menu should still open. Tests cover a page whose handlers sit on the document, as X's do.
- **Clean tracking from links** (Library): with it on, use Share, then Copy link on a post and paste it somewhere. It should be `https://x.com/<handle>/status/<id>` and nothing more. Tests cover all three ways a page can copy, so this only says which one X uses.
- **Refuse X's analytics beacons** (Advanced): turn it on, reload, then scroll Home and For You, run a search and open the composer. All of it should work, and the Network tab should show no POST to `flow/timeline.json` or `viewer_context.json`. Post something only on a test account. If X's ad blocker notice turns up, Aviary's message should name the setting. Tests cover both addresses, all three ways of sending, and a copy of how X's client reads the answer.
- **Search, reply and media order** (Layout, on both of X's clients): with "Open searches on Latest" on, a new search should open on Latest and one Back should leave the search. With "Reply order" set, an opened post should sort its replies without a menu flashing up. On the older client, "Open profile media on Photos" should show photos when you press Media on a profile, and choosing Videos should stick. Tests cover both clients with stand-ins built from X's public code and other people's notes on the older markup.
- **Posts made with AI** (Content filters, on both clients): find a post X marks "Made with AI" and one marked "Made with Grok Imagine", set the row to Dim, and check both dim while ordinary posts don't. Nobody has seen yet whether the older client shows the Grok Imagine label at all.
- **Show the original of translated posts** (Layout, on both clients): on a profile that writes in another language, posts X translated by itself should switch back. Press "Show translation" on one and scroll away and back. It should stay translated. The older client's exact button wording comes from X's text files and hasn't been seen on screen.
- **Save GIFs as GIF files** (Downloads, on both clients): press the GIF button on a post, then the post's own Download, and check that a looping `.gif` lands and the MP4 still saves with the setting off. Tests use X's address format, its content policy and real clips, but nobody has pressed it on a signed-in page.

Recommendation: Run a periodic signed-in headless Brave probe (see the repo notes) plus a real screen-reader spot check before cutting `v1.55.0`.

## F375: Release v1.55.0 waits on the CRX signing key

Status on 2026-12-22: the key is still missing. Main has moved to 1.54.3 (`1009023`) with 1.54.1, 1.54.2 and 1.54.3 never released, so v1.54.0 is still what every install path serves, the raw userscript on `main` included, and v1.54.0 predates X's rebuilt client. A clean detached worktree of `1009023` passed typecheck, lint, build and preflight, plus 244 focused tests. The full unit suite, visual and smoke lanes haven't run on it. The README and install guide now link to `/releases/latest`, because their v1.54.3 links were 404s. The next release number has to be above 1.54.3.

Main is ready to ship the fixes for X's rebuilt web client (v1.54.0 doesn't work on it). On 2026-12-16 a clean detached worktree of `480373b` passed `npm run preflight` with no waiver. The full unit suite ran 1,289 tests with one failure (stale README facts, fixed in `71c5114` and rechecked), and lint and typecheck were clean. `npm run verify:release` (visual and smoke lanes) hasn't run on it yet. `tools/release-local.mjs --publish` can't run, because the self-hosted CRX key it signs with, `%LOCALAPPDATA%\Aviary\Aviary-selfhost.pem`, is gone from this PC. The whole `%LOCALAPPDATA%\Aviary` folder (key and `release-state`) is missing, and it isn't in `D:\Backup`, `C:\_claude-backups`, the Recycle Bin, the vault or the local secret store. v1.54.0's CRX was signed with fingerprint `sha256:2de3339c3f038b7d57e1fdcb014a7f0adb3972a4299164e5fc6f26b8136249d5` on 2026-09-23, so the key went missing after that. The repo notes say that identity must not be replaced. The Chromium manifest has no `key` or `update_url`, so the ZIP and userscript installs don't depend on it. Only CRX installs do, and a new key gives them a different extension id with empty storage.

Recommend: if the key is on another machine or in a password manager attachment, put it back at that path and run the release as below. If it's gone for good, ship v1.55.0 without the CRX asset (ZIPs, userscript, source, ledger, manifest, checksums), because those carry the fix to every ordinary install, and decide on a new key separately. Risk: anyone who installed the v1.54.0 CRX gets no CRX update until then. Fallback if you'd rather keep the asset set whole: generate a new key now and say in the notes that the CRX is a new identity.

Also before the cut: the first Unreleased bullet says the hide buttons and the sidebar and composer options are back. Those weren't seen working live on 2026-12-16 (Wide, media downloads, posts on Home, conversations, profiles and search, the Notifications fix and the lock fix were). Check them on the release build in a signed-in session, or narrow the bullet to what was seen.

Re-entry: `git worktree add --detach <temp> HEAD`, then `npm ci --ignore-scripts` there (Matt's uncommitted Firefox data-consent work keeps the main checkout from ever being clean). Bump every version marker to 1.55.0 (`tools/version-markers.mjs`), turn `## Unreleased` into the dated heading, run the humanizer pass, commit and push from the worktree, run `npm run release:local -- --publish` there, then replace the one-line release body with features-and-fixes notes. Afterwards, bring the main checkout forward without losing the consent hunks in `package.json`, `CHANGELOG.md` and `ROADMAP.md`.

## F352 (remainder): Userscript provider transport and a live check per AI provider

The Anthropic half shipped on 2026-09-23: the request now sends
`anthropic-dangerous-direct-browser-access: true`, which Anthropic requires for a browser-origin
call, and `tests/integration-usage.test.mjs` pins the headers. Two parts of the acceptance need
things this environment does not have:

- **A dated live check per provider**, recorded in CHANGELOG. It needs real API keys for Anthropic,
  OpenAI and an OpenAI-compatible endpoint, and a signed-in x.com page to run the call from.
- **The userscript transport decision.** Whether a provider `fetch` from a userscript reaches the
  network depends on where the manager runs it. Tampermonkey's MV3 USER_SCRIPT world and
  Violentmonkey's content mode may be exempt from x.com's `connect-src` list, while a page-context
  run is not; the extension's content script needs only CORS. Saying "providers are extension-only
  in the userscript" without that observation would be a claim this repository cannot back.

Re-entry: with keys and a signed-in session, run one prompt per provider from the extension and
from Tampermonkey 5.5 and Violentmonkey 2.49, record the outcome with its date, and then either
route userscript providers through `GM_xmlhttpRequest` with a narrow `@connect` list or state the
limit in the Connections page.

## F358 (remainder): Report the grid media layout as unavailable on X's carousel

The locale half of F358 shipped on 2026-09-23: the grid layout now keys on the `tweetPhoto` test id
instead of the English `aria-label="Image"`, proven on the generated Home document with
`lang="ja"` (`tests/media-layout-locale.test.mjs`). What remains is the carousel half of its
acceptance: "If the post-F338 carousel has no grid container, selector health reports the setting
as unavailable instead of claiming an effect." X's August 2026 carousel postdates every capture in
`_decoded/`, so whether multi-image posts still expose a grid container is unknown here.

Re-entry: the F338 session records the carousel's markup. If there is no grid container, register
the layout's surface in selector health and make the Media row say the grid layout has no effect on
the current X layout; `tests/settings-claims.test.mjs` should cover the claim.

## F342: Verify and ship flag-based reversion of the carousel and profile media tab

Blocked on the same signed-in session as F338. The flag names are known from Control Panel for Twitter and x-media-grid-restore, but this repository ships a flag write only after a first-hand session shows the write applies before X's first read and changes the rendered layout (see F115 and F139 above). Re-entry: the F338 session.

Original roadmap item, moved 2026-09-22:

- [ ] P1, F342: Verify and ship flag-based reversion of the carousel and profile media tab
  Why: The carousel and the profile media-tab change are the most requested fixes in this category. Control Panel for Twitter has reverted both in production since 2026-08-17 by wrapping `featureSwitches.isTrue`. Aviary's F115 and F139 are blocked only on first-hand verification, which the F338 session supplies.
  Evidence: CPFT v4.24.0 release notes and `script.js`; the UTDDavid uBO list; Swakshan/X-Flags daily flag diffs; CPFT issues #906, #907, #922 to #928 and #942; `Roadmap_Blocked.md` F115 and F139.
  Touches: `src/page/page-agent.ts` (install the hook before X's first read), a flag data file as Roadmap_Blocked requires, `src/platform/settings.ts` plus the normalizer, selector health for drift, the Look & feel section, tests.
  Acceptance: In a signed-in session, forcing `rweb_media_carousel_enabled` and `responsive_web_profile_redesign_enabled` off before first read restores the multi-image grid and the profile media grid. Each flag has its own toggle, off by default. Flag names live in a data file. A flag that vanishes reports through selector health. `rweb_age_assurance_flow_enabled` is refused, and a test pins its absence from the data file. Depends on F338's session.
  Complexity: M

## F367: Pin the Following tab to Recent when Following is forced

Blocked on the same signed-in session as F338. The Following sort control postdates the 2026-05-19 capture, so its markup, test ids and localized labels are unknown here, and a guessed selector is the speculative contract this repository refuses. Re-entry: the F338 session records the control.

Original roadmap item, moved 2026-09-22:

- [ ] P2, F367: Pin the Following tab to Recent when Following is forced
  Why: Since February 2026 the web Following tab defaults to a ranked "Popular" view with a Recent toggle. Aviary's force-Following selects the tab but can't choose the sort, so readers who asked for chronological order still get ranking. Control Panel for Twitter ships a Following sort, and a userscript to force Recent appeared on 2026-08-14.
  Evidence: piunikaweb.com 2026-02-15 (Following not chronological), reddit.com/r/userscripts (2026-08-14 "Sort By Recent"), CPFT feature list. `src/` has no "Recent" or "Popular" handling. The toggle's markup isn't in `_decoded/dom-schema.json`, so this depends on F338.
  Touches: the force-Following feature under `src/features/layout/`, `src/platform/selectors.ts`, the Reading section, catalog strings, tests on the refreshed schema.
  Acceptance: With force-Following on, Aviary selects Recent through X's own control, never by editing X's request, and doesn't override a reader who then picks Popular themselves. A missing control reports through selector health. It's verified in the F338 session.
  Complexity: M

## F365: Show whether a post's images carry alt text, and let filters use it

Blocked on the same signed-in session as F338. X's per-image alt-text marker is absent from `_decoded/dom-schema.json`, and deciding "no description" from X's localized default alt string alone is exactly what the acceptance forbids. Re-entry: the F338 session records the marker.

Original roadmap item, moved 2026-09-22:

- [ ] P3, F365: Show whether a post's images carry alt text, and let filters use it
  Why: Blind and low-vision readers are moving from X's apps to the web. No maintained X alt-text tool exists: Alt or Not stopped in 2022, and Greasy Fork's only script has 43 installs. Aviary already keeps alt text in its exports.
  Evidence: applevis.com forum thread (2026-07-29), abitofaccess.com/alt-or-not, the Greasy Fork alt-text search, bluesky-social/social-app issue #4155. X's alt marker isn't in `_decoded/dom-schema.json`, so this depends on F338.
  Touches: `src/features/media/`, a new `alt` field in `src/features/filtering/rules.ts`, the Reading section, catalog strings, tests on the refreshed schema.
  Acceptance: An opt-in badge states "No description" on images X serves without alt text, as a labelled element screen readers announce. `media is photo and alt is missing` works as a rule. The marker comes from the refreshed capture, not from X's localized default alt string alone.
  Complexity: M

## F134 (operator half), produce a refreshed authenticated capture

The tooling landed 2026-08-15 and changed shape on 2026-09-07 (F306): `npm run capture:decode`
turns a saved MHTML into a scrubbed page **outside** the repository, that page is measured into
`_decoded/dom-schema.json` and then deleted, and preflight warns then fails past the declared
90-day ceiling on `derivedFrom.capturedOn`. What cannot be automated is the capture itself, it
requires a signed-in X session, and nothing in this repository logs in or fetches.

**Every "measured: N hits" figure below was taken against the 2026-05-19 saved pages, which no
longer exist in the working tree.** The schema records the surfaces Aviary depends on; it does not
record the absence of surfaces it does not, so none of those measurements can be re-checked without
a fresh capture. They are historical readings, dated, not facts about X today.

The current captures are dated **2026-05-19**. Everything below that says "measured: N hits" was
measured against that date, and X shipped a media redesign on 2026-08-11/08-13 that no capture here
contains. A single refreshed pair (Home plus a conversation route) would let every measurement in
this file be re-run, and would likely settle several of them.

Re-entry condition: the operator follows "Refreshing the capture set" in the repo notes. Then re-run each
measurement, record it with the new date, and move whatever the capture now supports back into
ROADMAP.md. The waiver in `captures.json` expires 2026-09-30, after which preflight fails rather
than warns, deliberately, so the deadline is real.

## F283, authenticate the adaptive quality comparison

The observed-adaptive yt-dlp handoff is implemented and covered by scrubbed fixtures. Direct
progressive MP4 remains the zero-setup default, while an observed `video.twimg.com` manifest can be
sent to an authenticated loopback helper with only the manifest URL, filename, and fixed format
policy. The repository does not claim that an adaptive rendition is higher quality until a signed-in
X capture records both progressive and adaptive metadata for the same post.

Re-entry condition: capture a privacy-safe, authenticated post that exposes the progressive and
adaptive renditions together, record dimensions, bitrate, MIME, and container evidence, then compare
the saved outputs without exporting cookies, bearer tokens, post URLs, or response bodies. Promote
the quality claim only when the observed adaptive stream is demonstrably better and the merged file is
playable without a required transcode.

## F139, Restore what X's August 2026 media redesign changed

X replaced the 2x2 multi-image grid with a carousel (2026-08-11) and removed the desktop profile
media grid, defaulting the Media tab to Videos and moving Likes into a dropdown (2026-08-13). These
are the two highest-engagement X-UI complaint threads of that window -- 235 points/82 comments and
61 points/17 comments -- both explicitly asking for an extension that reverts them, and every
incumbent is idle or in maintenance. The carousel additionally fails to render media on Firefox 153,
which nothing currently fixes.

Blocked on the same capture as everything else here: no fixture in this repository postdates
2026-05-19, so the containers, markers and heading shapes of the new layout are all unknown. Working
community fixes name two flags -- `rweb_media_carousel_enabled` and
`responsive_web_profile_redesign_enabled` -- which moves F115 from discovery to verification but
does not make a third-party scriptlet into evidence this project accepts.

Re-entry condition: the refreshed capture (see F134's operator half), then verify each flag write
applies before X's first read and actually changes the rendered layout. Flag names belong in a data
file that can be updated without a rebuild, never compiled into a feature, and a flag that no longer
exists must degrade loudly through selector health rather than silently doing nothing.

## F032, Hide blocked accounts again

Blocked pending an authenticated `_decoded/` home/status capture containing the current blocked-account markup. The existing public fixtures do not expose the required `[data-testid="userActions"]` blocked state, so shipping a predicate now would be speculative.

Re-entry condition: add the authenticated capture, verify the live selector, then implement and fixture-test the predicate while preserving the handle whitelist.

## F033, Hide self-quotes and self-reposts

Blocked pending an authenticated `_decoded/` quote/thread capture containing the current repost attribution row. The existing fixtures do not expose the `Reposted by @<handle>` relationship needed for a reliable author-equality check.

Re-entry condition: add the authenticated capture, verify the social-context selector, then implement and fixture-test self-repost detection without broad text heuristics.

## Hide all reposts

Blocked on a fixture that contains a repost -- the roadmap entry that proposed this asserted the
public capture exposes the social-context row, and that is wrong. Measured: `socialContext`
appeared 0 times in the 2026-05-19 Home and conversation captures, and so did the strings
"reposted" and "retweeted" (case-insensitive). Neither capture contains a single repost, so there
is nothing to build a predicate against and nothing to fixture-test it with.

This is the same blocker as F033 (self-reposts): one privacy-safe capture of a real repost would
unblock both at once.

Re-entry condition: add a `_decoded/` capture containing a repost, confirm the marker against it,
then implement as a `filter.repostRule` FilterAction alongside `premiumRule`, and fixture-test
that an original post carrying a quote-tweet is untouched.

## Scope the media display modes to genuinely sensitive media

`media.sensitive` reads as a sensitive-content control, and its blur and hide rules match every
`[data-testid="tweetPhoto"]`, `videoPlayer` and `videoComponent` in the timeline -- nothing in them
tests whether X marked the media sensitive. In v1.12.1 the control was relabelled to say what it
does ("Blur every photo and video") rather than shipping a scope it does not have.

Blocked on a capture containing sensitive media. Measured across both fixtures: `home.html` holds
3 photos and 2 videos, `status.html` 2 and 2, and neither contains a single sensitive item. The
one `[data-testid="contentDisclosureButton"]` in either file sits in the composer toolbar
(`toolBar` -> `primaryColumn`), not inside any `article[data-testid="tweet"]` -- it is the control
for marking your *own* post sensitive, not a media overlay. So the existing `av-sensitive-reveal`
rule, which hides that testid inside an article, matches nothing that has ever been captured.

Re-entry condition: add a `_decoded/` capture containing sensitive media, confirm what marks it
(an overlay wrapper, an `aria-label`, a disclosure button inside the media container), then stamp
the owning media container with a `data-av-*` attribute from the feature and scope the CSS to that
attribute. Then relabel the control back to naming sensitive media --
`tests/media-scope.test.mjs` fails at that moment, which is what forces the copy to follow.

## Settings that normalize but nothing reads

An unread-settings sweep (probe self-checked against a key known to be read, so a broken regex
could not report everything as dead) found five. `timelineWidth` and `restoreChirp` were wired in
v1.9.0, and `privacy.encryptVault` was removed in v1.12.0 rather than implemented (see
CHANGELOG.md for why). Two remain, both waiting on the same capture:

- `filter.selfRepost` -- F033. Needs a capture containing a self-repost. Already defaults to
  `"off"`, so it claims nothing while it waits.
- `filter.blockedAccounts` -- the *feature* still needs a capture containing X's blocked-account
  placeholder row. The *claim* is fixed: it defaulted to `"hide"`, so every install carried a
  filter the engine never applied and every settings export published that claim. It defaults to
  `"off"` now, and `tests/settings-claims.test.mjs` fails any filter action that defaults to
  something active while nothing reads it.

Re-entry condition for both: an authenticated, privacy-safe `_decoded/` capture containing the
blocked-author placeholder and self-repost attribution. One deliberately prepared fixture can
settle both items.

## Release matrix lanes requiring external environments

The deterministic matrix is covered in `tests/release-matrix.test.mjs` and the fixture smoke lane:
all supported routes (including profile collection subroutes, Notifications, Messages, Search,
status, and the media viewer), nine locales, seven themes, keyboard/coarse-pointer modes, malformed
state/provider bodies, Unicode byte caps, ZIP expansion limits, and route subscription teardown /
reboot are exercised without credentials.

The following release lanes remain blocked and are intentionally not represented as green CI:

- Direct execution of the built userscript/MV3 extension inside an authenticated X session, plus
  real composer/crosspost attachment responses. The 2026-08-13 in-app browser session allowed
  read-only DOM/route recon but cannot side-load an unpacked extension or export its session; the
  isolated Playwright profile can load the build but is unauthenticated. Re-entry requires an
  operator-authenticated disposable extension profile, without copying cookies or private bodies.
- Video pre-roll request correlation. Visible pre-roll markers were observed on 2026-08-13 and
  their owning containers are suppressed, but no privacy-safe trace proved whether the creative
  uses a separable endpoint or the same first-party video transport as organic media. Re-entry
  requires an operator trace containing hostname, resource type, and initiator with tokens and
  response bodies omitted; broad `video.twimg.com` blocking is prohibited.
- Tampermonkey and Violentmonkey page-world access, plus Firefox/Safari and screen-reader checks.
  These require the named browser/manager combinations installed on an operator workstation.
- A successful optional download-permission grant followed by revoke. The Chromium external lane
  verifies the initial refusal and grant surface, but its temporary extension profile cannot claim
  a user-approved grant/revoke result.

Re-entry procedure: build with `npm run build`, run `npm run test:matrix`, then run `npm run smoke`
with the disposable authenticated fixture/profile or the target browser manager. Capture the route,
locale/theme, nested dialog/menu, permission state, and console/page-error result for each lane;
promote a lane only after its evidence is checked into `_decoded/` or the external smoke fixture.

## Hide "More From This Author"

X injects a "More From This Author" module between replies (reported July 2026; Control Panel for
Twitter shipped a toggle for it in v4.23.0). The sibling module on the same routes, "Discover
more", was present in the 2026-05-19 conversation capture and is handled by
`src/features/layout/thread-recommendations.ts`, which matches a bounded heading label inside a
`cellInnerDiv` on a conversation route.

Blocked because neither capture contains "More From This Author". Measured: the string appears 0
times in the 2026-05-19 captures. Its heading text, its owning element, and
whether it even uses the same `h2[role="heading"]` boundary shape as "Discover more" are all
unknown, and a guess would be exactly the speculative selector this repository refuses to ship.

Re-entry condition: add a `_decoded/` capture containing the module, confirm the heading element and
its exact copy, then add the label to `HEADING_LABELS` in
`src/features/layout/thread-recommendations.ts` and extend
`tests/thread-recommendations.test.mjs` with the captured shape. If it does not use a heading
boundary, the feature needs a second predicate rather than a new string.

Localized heading labels have the same gate: only "Discover more" is verified, so other X UI
languages currently keep the module. Each added locale needs a capture proving its copy.

## Detect X's ad-blocker warning surface

X began testing a warning in July 2026 that tells browser users an ad blocker is preventing
"Personalized Timelines" and steers them off the For You tab. Aviary now separates the observable
half of its ad protection behind `privacy.networkShield`, so a user who meets that warning can drop
to structural-only hiding without losing ad suppression.

Updated 2026-12-23: the message half is built. X's public code shows when the notice appears (its
client recorded blocked usage reports, the tab is For You, and an experiment flag is on) and that the
notice carries the icon `icon-person-sparkle` in every language. `src/features/privacy/ad-blocker-notice.ts`
looks for that icon on Home and names the setting that's the likely cause.

What's still blocked is seeing the real notice: the experiment is off for most accounts and it
appears in no `_decoded/` capture, so the selector comes from X's code and not from a live page.

Re-entry condition: an operator-authenticated session that actually renders the warning, captured
privacy-safely into `_decoded/`. Then confirm the icon selector, add it to `SURFACE_SELECTORS` and
report it through selector health beside the ad-contract observations.

Also unverified: whether Aviary's exact promoted-logger block is what triggers the warning at all.
It may key on uBlock-scale request blocking that Aviary does not do. Do not claim causation in UI
copy without a session that demonstrates the warning appearing and disappearing with the toggle.

Updated 2026-08-15, a testable hypothesis now exists. The fix that propagated through the July 2026
reports does not hide anything; it *allowlists* two XHRs, `x.com/i/api/1.1/flow/viewer.json` and
`x.com/i/api/*/viewer_context.json`. If that is right, the trigger is a probe request failing rather
than an ad rendering, which would put Aviary's single-logger refusal outside it. Two further details
worth carrying into the session: the detection does not always present as the banner, the same
reports describe "An error has occurred but it's not your fault", a blank feed, and search returning
nothing, all of which read as an X outage, and it appears account-scoped rather than universal,
so one account seeing nothing proves nothing. In at least one report the actual cause was a second
content blocker installed alongside the first. All community claim; one devtools session settles it.
ROADMAP.md F153 covers the half that can be proved without the warning: that Aviary refuses neither
probe.

## F115, "Restore old X" feature-flag reversion

X ships UI experiments behind bootstrap feature flags, and through 2026 the uBlock Origin community
has been rewriting them by hand to undo each redesign, restoring the profile media grid, disabling
the image carousel, turning off the profile redesign. Nobody productizes it, and Aviary's page-world
agent is architecturally the right layer: the extension declares `"world": "MAIN"` for `page.js`, so
it can reach page globals before first paint, and rewriting a bootstrap flag issues no request and
so stays on the safe side of the ban-risk line.

Blocked on evidence, not on design. Measured: `__INITIAL_STATE__` and `featureSwitch` appear 0 times
in the 2026-05-19 Home and conversation captures, those captures were
decoded DOM without page scripts. So the container's real name, its shape, whether it is writable
before X reads it, and the exact flag names are all unknown here. The flag names circulating in
community threads are third-party reports, not something this repository can verify, and a wrong
write to bootstrap state breaks the application rather than degrading gracefully the way a missed
CSS selector does.

Shipping the mechanism with an empty verified-flag list is also rejected: a toggle that claims to
restore a layout while matching nothing is exactly the false-claim class `tests/settings-claims.test.mjs`
exists to prevent.

Re-entry condition: capture the bootstrap state object from an authenticated session (name, nesting,
and the flags for media grid / image carousel / profile redesign), confirm a write applied before
X's first read actually changes the rendered layout, then add one toggle per verified flag with
selector-health style drift reporting for a flag name that disappears. Each flag needs its own live
verification; one working flag does not vouch for the next.

Updated 2026-08-15: two flag names are no longer unknown. Working community fixes for X's August
2026 redesign name `rweb_media_carousel_enabled` (a uBO scriptlet setting it false under both
`defaultConfig` and `user.config`, restoring the 2x2 image grid) and
`responsive_web_profile_redesign_enabled` (a trusted `$replace=` filter restoring the desktop
profile media grid). That moves the remaining unknown from *discovery* to *verification*: the
container's real name and nesting still need one authenticated session, and third-party scriptlets
are not evidence this repository accepts on their own. Note the second one requires uBO's "Allow
trusted filters", which most users will never enable, an in-page flip is a materially better answer
than the workaround the community currently has, which is the strongest argument for finishing this
item. See ROADMAP.md F139.

## F125, Distribution decision, real Firefox add-on id, update story

The Firefox manifest ships `browser_specific_settings.gecko.id` as the placeholder
`aviary@example.local`, which AMO will not accept, and neither manifest carries an `update_url`.
The userscript's `@updateURL` resolves to the declared repository (fixed 2026-08-14) and has
answered 200 since the repository went public on 2026-09-06, so the userscript half of the update
story is live and `docs/INSTALL.md` describes it that way (F183, closed 2026-09-08). What is left
here is the extension half and the listing decision.

Blocked on an operator decision, not on engineering: whether Aviary is published (AMO / Chrome Web
Store / Greasy Fork) or stays a private personal build. That single answer determines the real
add-on id, whether the repository becomes publicly readable, whether `@updateURL` should point at
raw GitHub or a release asset, and whether store listing assets are needed at all. Choosing one and
implementing it would be inventing a product decision.

Re-entry condition: the operator states the intended distribution. Then mint a stable add-on id,
point the update URLs at the decided channel, update `docs/INSTALL.md`'s update section, and, if
public, prepare listing assets and confirm the privacy disclosures match the Chrome Web Store
policy that took effect 2026-08-01.

A new id, or a `key` added to the Chrome manifest, opens an empty library for everyone who already
has Aviary installed. The release before that change has to ask people to back up, and the one that
makes it has to say how to restore. The first-run notice already offers the restore.

Updated 2026-08-15: three constraints to plan for rather than discover at submission. AMO caps the
manifest `name` at 50 characters and Edge at 45 (Chrome does not enforce one), and AMO now requires
an explicit `data-collection-permissions` declaration, verify both against MDN before writing the
listing, since the developer report they come from corrected itself once. Chrome additionally offers
to skip review for updates that only change *safe static* `declarativeNetRequest` rules, which is an
argument for expressing ad suppression as static rules where it can be. The rename that F152 covered is settled: the update URLs
name the current repository path and both were confirmed serving 200 on 2026-09-08.
`awesome-scripts/awesome-userscripts` is
active and lists no enhancer of this class, so a listing there is available the moment this is
decided.

## Proving the video-quality setting actually changes delivered quality

`performance.forceVideoQuality` rewrites an HLS master playlist to its highest rendition. The
rewrite itself is well covered, master-vs-media playlists, AVERAGE-BANDWIDTH ranking, single-variant
pass-through, and the counter it increments is now shown in Media, so a user can see whether it
ever fires for them.

What remains unproven is whether X's player hands Aviary such a playlist at all. The page agent
patches `fetch`, `XMLHttpRequest`, and `sendBeacon` in the page world; a player that fetches its
manifest inside a worker never passes through any of them, which is exactly how Kick's IVS player
behaves. No capture in this repository contains an `.m3u8` request, because the `_decoded/` fixtures
are DOM without network traffic.

Rather than delete a mechanism that may work or keep a label that promised an outcome, the row was
renamed to describe the action ("Pin video playlists to their best rendition") and now reports
`Playlists rewritten: N this session`. A user can answer the question for their own browser even
while this repository cannot.

Re-entry condition: an operator session on live X with a video post open and the setting on. If the
counter stays at zero, X is not routing playlists through a path Aviary can reach and the setting
should be removed with a migration. If it rises, record the request shape in `## Learned` and the
claim can be strengthened to name the effect.

## F121, Articles / longform filter

X's Articles surface draws steady complaint as an AI-slop vector, and the filter rule language
added in v1.23 is the natural home for it: one more field, or one predicate the rules can name.

Blocked on evidence. Measured: `twitterArticle`, `/i/article`, `article_card`, and `longform` each
appeared 0 times in the 2026-05-19 captures. The only `article`-bearing test
ids in either capture are `news_sidebar_article_*`, which belong to the right-rail news module,
a different surface, already covered by Hide trends. So the container, the marker, and whether an
Article even renders as a timeline cell are all unknown here.

Filtering on the word "article" in post text is explicitly rejected: it would hide ordinary posts
that happen to discuss articles, which is the broad-text-fragment failure the ad contracts already
refuse.

Re-entry condition: add a `_decoded/` capture containing an Article in a timeline, identify the
owning cell and its marker, then expose it as a rule field (`kind is article`) so it composes with
the existing rule language rather than becoming a separate toggle. Fixture-test that an ordinary
post carrying a link is untouched.

## F130, Relationship badges (follows you / mutual)

Blocked on evidence. Measured: "follows you" appeared 0 times in the 2026-05-19 Home and
conversation captures. The only follow-related test ids in either capture were `<userId>-follow`,
which mark the Follow *button*, an action, not a relationship. Inferring "you do not follow this
account" from the presence of that button is wrong twice over: the button also appears inside
Who-to-follow modules, and its absence has several causes.

Re-entry condition: a capture containing X's own relationship indicator on a post or hovercard,
or the relationship field inside a captured timeline payload. Either is passively available and so
stays on the safe side of the ban-risk line, but neither exists here today.

## F201, Re-verify batch media download against X's Photos/Videos split

X split the profile Media tab into Photos and Videos and dropped the 3-column grid around
2026-08-13..16. Competing downloaders report this broke batch collection specifically, and Media
Harvest reports its Likes-tab button broke when Likes moved into History. Aviary's "Download all
visible media" walks rendered tweets, so it is exposed to the same change.

No fixture can answer it: every capture in `_decoded/` predates the redesign, which is the same
blocker as F134. Guessing at the new structure would ship exactly the speculative selector this
repository refuses.

Re-entry condition: verify during F134's authenticated capture session rather than booking a second
one, open the current Photos and Videos tabs with the built artifact loaded and exercise the batch
action.

## F237, The DOM observation expires on 2026-09-30 and the build gate fails with it

`npm run preflight` passes today with a warning: `_decoded/dom-schema.json` records an observation
made on 2026-05-19, 111 days old against a 90-day ceiling, waived only until 2026-09-30. After that
the gate fails, and until the observation is refreshed no selector claim in the project can be
re-measured against anything.

F306 changed what the failure costs, not whether it happens. The fixtures are generated now, so a
stale schema no longer means stale files in the tree, and regenerating them deliberately does not
move the date. The observation itself is still 111 days old.

Nothing here can be fixed from this machine. The capture half of the procedure in the repo notes needs a
signed-in X session, which is the same blocker as F134 and F201.

Re-entry condition: take it in the same operator capture session as F134 and F201 rather than
booking a third. Take the captures, measure them into `dom-schema.json`, set
`derivedFrom.capturedOn`, then re-run every "measured: N hits" claim in this file against them and
record the new date, including the claims that stay blocked. Delete the decoded pages afterwards.
Do it before 2026-09-30, not at a release.


## F372: Verify account cleanup on the rebuilt client (disposable test account required)

Blocker: Exercising undo-repost and delete confirmations (`unretweetConfirm`, `confirmationSheetConfirm`) and `/i/history` / reposts routes performs destructive actions on a live X account and must not run against the owner's personal Brave profile.
Recommendation: Run one controlled like, repost, and post through cleanup on a disposable test X account in the headless probe, stamp any missing confirmation sheet ids in `src/platform/x-dom-adapter.ts`, and pin the observed sheet markup in adapter unit tests.

## F373: Hide tab title badge on the rebuilt client (product decision)

Blocker: Product-level trade-off. X's rebuilt client re-adds its unread count via its own `<title>` observer; fighting it froze Notifications, so `title-badge.ts` yields after three fast re-assertions.
Recommendation: Leave it yielding unless users ask; intercepting X's title writes in MAIN world risks reintroducing the Notifications freeze for a minor cosmetic gain.

## F374: Re-check the network shield's matchers on the rebuilt client (live promoted-post capture required)

Blocker: Requires a live signed-in X probe scrolling until a promoted post appears with request logging enabled to observe whether impression beacons moved to `api.x.com`.
Recommendation: Record the observed promoted-impression host and path in a live signed-in probe, update `src/extension/ad-rule.ts` and `isAdRequestUrl` in `src/page/page-agent.ts`, and pin with a `tests/page-agent.test.mjs` case.

## F431 (remainder): Offline pinning of `tests/smoke/firefox-web-ext-lint.smoke.mjs`

Blocker: `tests/smoke/firefox-web-ext-lint.smoke.mjs` belongs to the uncommitted Firefox data-consent WIP (untracked on `main`), where its header explicitly documents running `npx web-ext@10.6.0` instead of adding hundreds of transitive devDependencies.
Recommendation: When landing the Firefox data-consent branch, decide whether to keep the pinned `npx web-ext@10.6.0` online smoke lane or pin `addons-linter` in a separate lockfiled dev tool cache for offline release gates.

## Unaudited live-external verification passes (2026-12-18 audit)

- Live authenticated `x.com` session on X's 2026-12-16 rebuilt web client (F372, F374, carousel vs grid container F358, Following Recent sort toggle).
- Live real-binary/live-network end-to-end verification of `tools/yt-dlp-helper.mjs` against an installed `yt-dlp` binary, real Aria2/Bluesky/Mastodon/Anthropic/OpenAI/embedding servers, and manual NVDA/VoiceOver assistive-technology walkthroughs.


## Account Cleanup archive-pass status-page keep-rules and cold-load profile count wait (2026-12-21)

The `archiveOutcomes` 5,000-entry bound and `archiveDeletedCount` accounting shipped in this session. What remains blocked is extending status-page keep-rule readers (`keepPinned`, `minLikes`, `minReposts`) and adding a cold-load wait for `profilePostCountBefore` on X's rebuilt December 2026 client.

- **Blocker:** Requires a live signed-in capture of a rebuilt-X status page and profile header to verify exact metric and pinned-badge selectors without guessing.
- **Where:** `src/features/account-cleanup/dom.ts`, `src/features/account-cleanup/runner.ts`
- **Recommendation:** Capture one signed-in rebuilt-X focal status page (with likes, reposts, and a pinned profile header) via `npm run capture:decode`, record the verified selectors in `_decoded/dom-schema.json`, and wire status-page keep-rule extraction + bounded cold-load wait for `readProfilePostCount`.
