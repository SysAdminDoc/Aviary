# Aviary blocked roadmap

2026-12-24: every entry was re-tested against a signed-in probe of the rebuilt client; finished and moot entries were removed, and F365 and F130 moved to ROADMAP.md because the probe found their markers.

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

Recommendation: Pick the permanent Gecko add-on ID, review the uncommitted consent WIP in the working tree, and land it as its own dedicated commit so Firefox builds pass `web-ext lint` and AMO signing cleanly.

Mozilla requires `browser_specific_settings.gecko.data_collection_permissions` on AMO for all new and updated add-on submissions in 2026 (`extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/`). Uncommitted local WIP (`src/features/integrations/data-consent.ts`, `tools/data-consent-map.mjs`, `tests/data-consent.test.mjs`, `tests/smoke/firefox-web-ext-lint.smoke.mjs`, and consent hunks in `manifest.firefox.json`, `extension-options.ts`, and integration modules) is intentionally held unstaged in the main checkout per the repo notes, and unlisted AMO signing also requires replacing the placeholder Gecko ID `aviary@example.local` with a permanent add-on ID.

Re-tested 2026-12-24: still waits on the uncommitted consent work in the main checkout. Its translated strings stay in `src/platform/i18n-catalog.ts`; a full `tools/i18n-sync.mjs` run drops them because the extract can't see source that isn't on main, so new strings get appended in place until this lands.

## F449: Raise Chromium floor from 111 to 136+

Chrome Stable reached `159` and Firefox ESR is `153.9.0esr` as of 2026-12-21, making Popover API (Chrome 114/FF 125), `@scope` (Chrome 118/FF 146), `RegExp.escape()` (Chrome 136/FF 134), and Invoker Commands `commandfor` (Chrome 135/FF 144) all Baseline. Raising `minimum_chrome_version` in `src/extension/manifest.chrome.json` and `src/extension/browser-floors.ts` drops Chrome 111–135 users, which is a platform-support policy call requiring human sign-off.

Recommendation: Raise `CHROME_FLOOR` to `"136"` at the next minor release unless frozen Chromium 111–135 enterprise forks must remain supported, then delete the now-redundant Popover and `RegExp.escape` fallback branches.

Re-tested 2026-12-24: nothing changed; still a support-floor decision.

## F502 (remainder): Refresh typescript-eslint to 8.79.0, from 2027-01-04

Waits on the repo's own `.npmrc` hold (`min-release-age=7`), which lifts only for urgent security fixes. typescript-eslint 8.79.0 was published 2026-12-28 at 20:50 UTC, so npm takes it from 2027-01-04 at 3:50 PM EST. The Node half of F502 shipped on 2026-12-31: `engines` now reads `>=26.15.1` on the 26 line, and `tools/yt-dlp-helper.mjs` refuses Node 26.0 to 26.15.0 through `nodeVersionProblem`.

Recommend: on or after 2027-01-04, set `@typescript-eslint/eslint-plugin` and `@typescript-eslint/parser` to `8.79.0` in `package.json` (exact pins, preflight checks that), run `npm install --package-lock-only`, then `npm ci` in a clean worktree and `npm run lint` there and on the old lock. Accept it when both report the same findings on the TypeScript 6 path. The blog post for 8.79.0 says TypeScript 7 typed linting "generally isn't faster" yet, so lint stays on TypeScript 6. If 8.79.0 is pulled or adds findings, stay on 8.77.0 and look at the next release.

## External live-environment verification (2026-12-22)

Unit tests, source contracts, Playwright visual/reflow/a11y suites, and clean-worktree preflight all pass, but this environment has no live signed-in `x.com` rebuilt-client browser session, live `yt-dlp` binary, live external endpoints (Aria2, Bluesky, Mastodon, Anthropic/OpenAI), or manual NVDA/VoiceOver screen-reader pass (`src/platform/x-dom-adapter.ts`, `tools/yt-dlp-helper.mjs`, `src/features/integrations/`, `src/ui/control-center.ts`).

Also owed here: open a repost on a signed-in Home timeline and note whether X keeps the engagement row inside or outside the original's `<article>`. `postOf()` handles a flat repost and both nested shapes in tests, so this only says which one X really uses.

Also owed on the same session:
- **Use the browser's right-click menu** (Downloads): on Home and on one open post, right-click a photo and a video. The browser's menu should open with Save image and "Download media with Aviary". Then right-click a picture in X Chat, where X's own menu should still open. Tests cover a page whose handlers sit on the document, as X's do.
- **Clean tracking from links** (Library): with it on, use Share, then Copy link on a post and paste it somewhere. It should be `https://x.com/<handle>/status/<id>` and nothing more. Tests cover all three ways a page can copy, so this only says which one X uses.
- **Refuse X's analytics beacons** (Advanced): turn it on, reload, then scroll Home and For You, run a search and open the composer. All of it should work, and the Network tab should show no POST to `flow/timeline.json` or `viewer_context.json`. Post something only on a test account. If X's ad blocker notice turns up, Aviary's message should name the setting. Tests cover both addresses, all three ways of sending, and a copy of how X's client reads the answer.
- **Search, reply and media order** (Layout, on both of X's clients): with "Open searches on Latest" on, a new search should open on Latest and one Back should leave the search. With "Reply order" set, an opened post should sort its replies without a menu flashing up. On the older client, "Open profile media on Photos" should show photos when you press Media on a profile, and choosing Videos should stick. Tests cover both clients with stand-ins built from X's public code and other people's notes on the older markup.
- **Posts made with AI** (Content filters, on both clients): find a post X marks "Made with AI" and one marked "Made with Grok Imagine", set the row to Dim, and check both dim while ordinary posts don't. Nobody has seen yet whether the older client shows the Grok Imagine label at all.
- **Reposts filters on the older client** (F535, Content filters): on a signed-in Home timeline on the older client, set **Reposts** to Dim and check a repost dims while a pinned post, a community post and a quote don't. Then set **Reposts of their own posts** and find someone reposting their own post. The older client's glyph comes from Control Panel for Twitter's notification reader and a fixture, not from a capture of the timeline line itself.
- **Show the original of translated posts** (Layout, on both clients): on a profile that writes in another language, posts X translated by itself should switch back. Press "Show translation" on one and scroll away and back. It should stay translated. The older client's exact button wording comes from X's text files and hasn't been seen on screen.
- **Save GIFs as GIF files** (Downloads, on both clients): press the GIF button on a post, then the post's own Download, and check that a looping `.gif` lands and the MP4 still saves with the setting off. Tests use X's address format, its content policy and real clips, but nobody has pressed it on a signed-in page.
- **Muted accounts** (F533, Saved posts, on both clients): signed in, open X's Settings, then Privacy and safety, Mute and block, Muted accounts, and scroll to the end. Saved posts should list your handle with the same count X shows, and **Download CSV** should hold every account with its id and handle. Check in the Network tab that the list comes from a request named `MutedAccounts` (the operation name comes from a Greasy Fork script, not from a live page), and on the rebuilt client note whether its first page arrives in the page's own stream. Open the page straight from the address bar once too, since the side nav that names the account can render after the first page. Then sign in to a second account, repeat, and check the two lists stay apart.
- **X bookmark folders** (F532, Saved posts, older client): on a Premium account with at least two bookmark folders, turn on **Keep X's raw responses**, open `/i/bookmarks`, then open one folder and scroll it. Its posts should show in the library with "Folder: <name> (@your handle)", and a post you'd already given a folder of your own should keep it. In the Network tab, check the list comes from `BookmarkFoldersSlice` with a `bookmark_collections_slice` in it and the posts from `BookmarkFolderTimeline` with `bookmark_collection_id` in its `variables` (both shapes come from twikit and a synthetic fixture, not a live page), then save one real answer of each as a scrubbed fixture. Load a folder straight from the address bar once too and note whether the folder list still arrives. On the rebuilt client, note what `bookmarkCollectionQuery` sends back. Nobody has read its shape yet, so Aviary doesn't read folders there.

Added 2026-12-31 for the research items in ROADMAP.md:
- **F497, the JSON request stream**: with view counts and raw capture turned on, open a post in a new tab. Its view count should show and the post should land in capture with no scrolling. Also open a profile and `/i/bookmarks` and note whether their first page uses the stream too.
- **F498, reused rows**: with a filter hiding several posts, scroll Home for two minutes. No blank gaps, no post showing another post's hide state or buttons. Note whether scroll jumps happen with Aviary on and off (Control Panel #1035), since Aviary won't touch X's virtualizer to fix them.
- **F500, Premium upsell**: post from a non-Premium test account only (never the maintainer's own), and check the upgrade dialog closes once and focus lands in the column.
- **F501, the app sheet**: on Firefox for Android, open a post. The sheet should go away, and the page should scroll and take taps.
- **`/i/history` bookmarks**: open bookmarks from `/i/history` and check they mirror into the library like `/i/bookmarks` does.

Added 2027-01-01 for the research items in ROADMAP.md (the maintainer's account is on the older client now, so the rebuilt-client checks need a logged-out session or a test account X has on the rebuilt client):
- **F507, logged-out selector health**: logged out, open the front page, a profile and a post on each client. No "Selector health" toast should appear, and the page should carry one of the sign-in links `SIGN_IN_LINK` lists (`src/platform/selectors.ts`) and no account switcher. Signed in, hide the nav with a test stylesheet and check the toast still comes.
- **F508, ad logger on api.x.com**: run `tests/smoke/dnr-chromium.smoke.mjs` and `dnr-firefox.smoke.mjs`, which now send the logger to `api.x.com` too. They weren't run when the host was added because the machine had no memory to spare. On a Firefox install upgraded from 1.56.1, check `api.x.com` shows as not granted until you allow it, that the toolbar button shows the **!** mark, and that the options page's **Allow access to X** button clears both.
- **F516, withheld X access**: in Chrome, switch Aviary's site access for x.com off from the toolbar and check the **!** mark appears and the options page shows the warning. Then press **Allow access to X** and check Chrome re-grants it from that button. The button calls `permissions.request()` for the required hosts, which is expected to re-grant a withheld host but hasn't been seen working on a real profile. If Chrome refuses, point the warning at the toolbar switch instead.
- **F509, cleanup stops**: how X shows its identity check on the web is still unknown. The classifier reads a dialog or error notice with the English wording from the r/Twitter 1y9ufh2 reports, plus any `/i/flow/` page. With an account X holds for the check, start Delete X activity and see which reason it stops with; if it isn't "identity check", record the dialog's markup and add its structure to `classifyAccountCleanupBlock` (`src/features/account-cleanup/dom.ts`). The same pass should confirm X's lost-connection notice wording (pull the network mid-run with the router up).
- **F534, thread recommendations and the Media tab on the rebuilt client**: the 2027-01-02 probe saw the rebuilt client draw timeline headings as a bare `h2` (its "You might like" cell), and Hide thread recommendations now accepts one. The probe never scrolls to the end of a conversation, though, so "Discover more" itself wasn't seen there. On the rebuilt client, open a long post, scroll past the replies and check the recommendations collapse. The probe's rebuilt Media step counted no grid either, so check Media opens on photos there, as the option's new note says.
- **F514, per-post Grok buttons**: signed in on the rebuilt client (F513's rebuilt-client mode, or a test account X has on it), turn on Hide Grok and check the header "Explain this post" button and the action-bar Grok button are gone while X's translate row still shows. The rule hides any button inside a post that holds X's Grok icon, built from Stevo's AI Blocklist #397 and the translate row the original-text fixtures model. If either button keeps its icon outside the control, record its markup and widen `POST_GROK_BUTTON_SELECTOR` (`src/platform/selectors.ts`).
- **F515, Grok Bot offer**: on the older client with Ad-free mode on, check the sidebar Grok Bot box and the timeline prompts linking to grok.com or x.ai are gone, and that X's other timeline prompts still show. The selectors come from Stevo's AI Blocklist `9910eaf` and match by link target and the `inlinePrompt` test id; if the prompt's test id differs, record it and update `GROK_OFFER_CELL` (`src/features/privacy/ad-protection.ts`).
- **F520, the photo viewer button**: the fixture follows x-downloader's reading of the viewer (a `[role="dialog"]` at `/handle/status/id/photo/n` whose `pbs.twimg.com/media` images sit outside any article). On each client, open a post with two or more photos full screen and check there's exactly one Download button, that it sits in X's action bar (`data-av-viewer-placement="bar"`) or, if it lands in the corner, that it doesn't cover X's close or panel toggle. Swipe to the second photo and save: the file must be that photo, numbered 2. The rebuilt client's bar may not be a `role="group"` (x-downloader finds it through `[data-engagement-action="share"]`).
- **F521, Summarize on this device**: the tests use a stand-in `Summarizer`. In Chrome 138 or later on a computer with the model allowed (22 GB free), open the AI menu on an English or Spanish post on x.com, in the extension and in the userscript. Check three things: "Summarize on this device" shows (if not, x.com's Permissions-Policy or the content script's isolated world may hide `Summarizer`, which RESEARCH.md lists as open), the first press starts the model download with the percentage moving, and the finished points come back as plain text in the reader's language.
- **F529, the broken-feature switch in a real browser**: the reader was run against the live `broken-features.csv` on GitHub (200, parsed to an empty list, record written), and the tests cover the rest with a stand-in runtime. Still owed in the unpacked Chrome build: allow GitHub access in Options, turn on **Switch off features X has broken**, then answer the raw URL with a row for a harmless feature (for example `appearance.absoluteTime`) whose `fixed_in` is above the running version, reload x.com and check the feature stays off, the toast shows once with **Show**, and **Turn on anyway** brings it back after a reload. Recommend: run it with the next clean extension build's Playwright check and answer the URL through a route there, because the public file has to stay empty and the check needs the unpacked install anyway.
- **F525, unread notifications on the older client and live**: the edge bar keys on the rebuilt client's unread entry classes (`before:opacity-100` with `dark:before:bg-brand/14`), read from X's public scripts, because opening Notifications on the owner's account marks everything read. Still owed: (1) on a test account with unread notifications, open x.com/notifications in the rebuilt client under Noir and check the bar and tint show on unread rows only and fade once X marks them read; (2) in the older `#react-root` client, find what marks an unread notification (inspect an unread and a read `article[data-testid="notification"]` cell side by side) and add a rule for it. Recommend: run (1) and (2) together from a throwaway account that gets a like from a second throwaway, because it's the only way to see unread rows without clearing the owner's; if no second account is free, block X's last-seen-cursor request in the probe so the owner's notifications stay unread.
- **F522, language detection for untagged posts**: the tests use a stand-in `LanguageDetector`. In Chrome 138 or later on a computer, find a post x.com tags `und` or `qst` (inspect its `tweetText` element's `lang`) and open the AI menu in the extension and in the userscript. Check that `LanguageDetector.availability()` answers "available" on x.com (Chrome's other features may already have fetched the model; if it says "downloadable", Aviary correctly offers nothing), that "Translate on this device" then shows with the detected language, and that a short post of two or three words doesn't get a wrong guess offered.
- **Ad rule alone**: with only Aviary's ad protection on (no other blocker), play a few videos on Home. r/Twitter 1ywaf2m reports playback breaking under some blockers.
- **Multi-image file names**: save each photo of a four-image post and check the names stay in post order (Imagus #208 reports `pbs.twimg.com` default names).
- **Reply connector under Noir with Dark Reader**: open a thread with Dark Reader's Noir theme on and check the reply lines still show (darkreader #16416).
- **Quotes tab video**: on a profile's Quotes tab, scroll past a quoted video and check it stays inside its box (Control Panel #1036).
- **"More info" on reply ads**: find an ad among replies and check Aviary's ad label catches its "More info" variant.

Added 2027-01-02 for the research items in ROADMAP.md:
- **F547, Explain on this device (Chrome 138+ / 148+ `LanguageModel`)**: run alongside `F521` in Chrome 138+ (extension) or Chrome 148+ (desktop web) to verify whether `x.com`'s `Permissions-Policy` exposes `LanguageModel`, that **Explain on this device** appears only when available/downloadable, starts the download only on click with progress, and renders plain-text explanations inline.
- **F550, on-device bookmark auto-tagging (`LanguageModel` `responseConstraint`)**: run alongside `F521` and `F547` in Chrome 138+ to verify on-device JSON-Schema `responseConstraint` execution on a live `x.com` tab.
- **F541, delete rate-limit header CORS visibility on `api.x.com`**: during a signed-in Account Cleanup run on X's rebuilt client, check diagnostics (`Account cleanup delete rate-limit header visibility`) to confirm whether `api.x.com` exposes `x-rate-limit-remaining` and `x-rate-limit-reset` via `Access-Control-Expose-Headers` (`state: "observed"`) or hides them (`state: "hidden"`, falling back to the 500/15-min Likes counter).
- **F544, full-screen video viewer button**: run alongside `F520` on both X clients. Open a video post full screen (`/status/<id>/video/1`) and check there is one Download button in the viewer action bar (or non-overlapping corner fallback), that clicking it downloads the best direct MP4 under your quality cap, and that closing the viewer removes the button cleanly.
- **F546, 5+ image and mixed photo/video carousels in Grid layout**: on both X clients with **Media layout: Strict grid**, open a post containing 5 or more photos and a post mixing photos with a video. Check the first 4 tiles sit cleanly in a 2x2 grid with a `+N` button that expands the rest without clipping, that video players keep usable height, and that switching back to Default restores X's carousel.
- **F545, photo-corner Grok "Edit Image" overlay**: run alongside `F514` on both X clients with **Hide Grok** enabled. Check that the photo-corner Edit Image overlay (`/i/grok-redirect`, `/i/imagine`, `https://grok.com/imagine`) is hidden inside timeline photos and the full-screen photo viewer while ordinary Grok links in post text, alt-text badges, and Aviary's download button stay visible.

Recommendation: Run a periodic signed-in headless Brave probe (see the repo notes) plus a real screen-reader spot check on the released `v1.55.0` build, since these weren't seen live before it shipped.

Re-tested 2026-12-24: the rebuilt-client half of the old 2026-12-18 list is done (network shield matchers, carousel grid, Following sort, cleanup keep rules all checked on a signed-in session). Still open from that list: a real `yt-dlp` binary through `tools/yt-dlp-helper.mjs`, live Aria2, Bluesky, Mastodon, Anthropic, OpenAI and embedding servers, and NVDA/VoiceOver walkthroughs.

## F375: The self-hosted CRX key is gone; decide what the CRX asset becomes

`%LOCALAPPDATA%\Aviary\Aviary-selfhost.pem` (v1.54.0's CRX fingerprint `sha256:2de3339c3f038b7d57e1fdcb014a7f0adb3972a4299164e5fc6f26b8136249d5`) isn't on this PC, in `D:\Backup`, `C:\_claude-backups`, the Recycle Bin, the vault, the local secret store or Bitwarden (searched by name and by attachment, 2026-12-24). v1.55.0 shipped without a CRX (`release:local -- --publish --no-crx`); the ZIPs, userscript and source carry the same build. The release tool used to mint a new key silently when this one was missing, which would have changed every CRX install's extension id; since `33d2dd9` it refuses and points at `--no-crx`.

Recommendation: drop the CRX asset for good and keep the ZIP as the Chromium install, because Chrome only installs CRX files hosted outside its store on Linux or under company policy (2026-12-22 research), so almost nobody can use it, and a new key would strand the few who did with an empty library. Risk: a v1.54.0 CRX install gets no CRX update and has to move to the ZIP (restore from a backup carries the library over). Fallback if you want the asset back: generate a new key once with `ensureSigningKey`, keep it in Bitwarden as an attachment, and say in that release's notes that the CRX is a new extension.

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

Re-tested 2026-12-24: still needs real provider keys, and this session couldn't fetch secrets.

Recommendation: route userscript provider calls through `GM_xmlhttpRequest` with a narrow `@connect` list now, because it works under every manager regardless of where the script runs, and run the dated live check the first time keys are at hand. Risk: one more grant in the userscript header. Fallback if you'd rather not: state on the Connections page that AI providers are extension-only in the userscript.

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

Re-tested 2026-12-24: the probe confirmed X fetches `.m3u8` playlists from `video.twimg.com` as page-world XHR, so a signed-in capture of both renditions for one post is doable; it wasn't done this pass.

Recommendation: capture one public video post's progressive MP4 and adaptive manifest from the signed-in probe and compare dimensions and bitrate, because that settles the claim without touching any account. Fallback: keep progressive MP4 as the only promoted path.

## F032, Hide blocked accounts again

Blocked pending an authenticated `_decoded/` home/status capture containing the current blocked-account markup. The existing public fixtures do not expose the required `[data-testid="userActions"]` blocked state, so shipping a predicate now would be speculative.

Re-entry condition: add the authenticated capture, verify the live selector, then implement and fixture-test the predicate while preserving the handle whitelist.

Re-tested 2026-12-24: the signed-in probe's account can't be used, since blocking someone on it is a write to Matt's account. Timeline payloads do carry `core.user_results.result.relationship_perspectives.blocking` on every author, which is the language-independent marker to build from. `filter.blockedAccounts` still defaults to "off" and has no reader or panel row.

Recommendation: build it from the payload field, verified with the F372 disposable account blocking a second throwaway, because that needs no DOM guess. Since `d229b91` the page bridge keeps a per-handle relationship store (`src/platform/relationships.ts`, `bridge.relationship(handle)`) for the follower badges, so the code left is reading `blocking` there plus a `blocked` signal in `predicates.ts`; the only real blocker is the live check on a throwaway pair. Fallback: remove the dormant `filter.blockedAccounts` setting with a migration.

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

Re-tested 2026-12-24: no sensitive media turned up in the signed-in Home, NASA profile or status pages. Payloads carry `legacy.possibly_sensitive` per post.

Recommendation: stamp posts from the payload's `possibly_sensitive` through the page bridge and scope the CSS to that stamp, because it doesn't depend on X's overlay markup. Fallback: keep the honest "Blur every photo and video" label.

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

Re-tested 2026-12-24: the signed-in probe can drive an installed build headlessly now, but these lanes also need composer and crosspost writes, which stay off Matt's account.

Recommendation: run these lanes with the F372 disposable account at release time, because every remaining lane writes or needs a separate session. Fallback: keep them documented as manual release checks.

## Hide "More From This Author"

X injects a "More From This Author" module between replies (reported July 2026; Control Panel for
Twitter shipped a toggle for it in v4.23.0). The sibling module on the same routes, "Discover
more", was present in the 2026-05-19 conversation capture and is handled by
`src/features/layout/thread-recommendations.ts`, which matches a bounded heading label inside a
`cellInnerDiv` on a conversation route.

Blocked because neither capture contains "More From This Author". Measured: the string appears 0
times in the 2026-05-19 captures. Its heading text, its owning element, and
whether it even uses the same `h2` boundary shape as "Discover more" (`role="heading"` on the older client, a bare `h2` on the rebuilt one) are all
unknown, and a guess would be exactly the speculative selector this repository refuses to ship.

Re-entry condition: add a `_decoded/` capture containing the module, confirm the heading element and
its exact copy, then add the label to `HEADING_LABELS` in
`src/features/layout/thread-recommendations.ts` and extend
`tests/thread-recommendations.test.mjs` with the captured shape. If it does not use a heading
boundary, the feature needs a second predicate rather than a new string.

Localized heading labels have the same gate: only "Discover more" is verified, so other X UI
languages currently keep the module. Each added locale needs a capture proving its copy.

Re-tested 2026-12-24: a NASA status page with three replies showed no such module; a larger conversation wasn't tried.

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

A new id, or a `key` added to the Chrome manifest, opens an empty library for everyone who already
has Aviary installed. The release before that change has to ask people to back up, and the one that
makes it has to say how to restore. The first-run notice already offers the restore.

Re-tested 2026-12-24: still a distribution decision.

Recommendation: stay a private GitHub-release build with a real Gecko id minted now (for example `aviary@sysadmindoc`), because that unblocks F439 and signed Firefox installs without committing to any store listing. Risk: none user-facing. Fallback: keep the placeholder until a store decision.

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

Re-tested 2026-12-24: X's playlists arrive as page-world XHR from `video.twimg.com`, which is a path the page agent patches, so the rewrite is reachable. The counter itself wasn't read on the live page.

Recommendation: keep the setting and read `Playlists rewritten` once on a live video post, because the transport is now known to be reachable. Fallback: remove it with a migration if the counter stays at zero.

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

Re-tested 2026-12-24: a signed-in search found no Article card to capture.

Recommendation: wait for an Article in a followed timeline and capture it through the probe, because the rule field needs a real marker. Fallback: none needed; nothing ships until then.

## F372: Verify account cleanup on the rebuilt client (disposable test account required)

Blocker: Exercising undo-repost and delete confirmations (`unretweetConfirm`, `confirmationSheetConfirm`) and `/i/history` / reposts routes performs destructive actions on a live X account and must not run against the owner's personal Brave profile.
Recommendation: Run one controlled like, repost, and post through cleanup on a disposable test X account in the headless probe, stamp any missing confirmation sheet ids in `src/platform/x-dom-adapter.ts`, and pin the observed sheet markup in adapter unit tests.

Re-tested 2026-12-24: the keep rules, pinned post, not-found page and profile post count were fixed and checked against live markup read-only; a real delete pass still needs a disposable account.

## F373: Hide tab title badge on the rebuilt client (product decision)

Blocker: Product-level trade-off. X's rebuilt client re-adds its unread count via its own `<title>` observer; fighting it froze Notifications, so `title-badge.ts` yields after three fast re-assertions.
Recommendation: Leave it yielding unless users ask; intercepting X's title writes in MAIN world risks reintroducing the Notifications freeze for a minor cosmetic gain.

Re-tested 2026-12-24: still a product decision.

## F431 (remainder): Offline pinning of `tests/smoke/firefox-web-ext-lint.smoke.mjs`

Blocker: `tests/smoke/firefox-web-ext-lint.smoke.mjs` belongs to the uncommitted Firefox data-consent WIP (untracked on `main`), where its header explicitly documents running `npx web-ext@10.6.0` instead of adding hundreds of transitive devDependencies.
Recommendation: When landing the Firefox data-consent branch, decide whether to keep the pinned `npx web-ext@10.6.0` online smoke lane or pin `addons-linter` in a separate lockfiled dev tool cache for offline release gates.

Re-tested 2026-12-24: unchanged.
