# Aviary feature reference

Every Control Center section, what it changes on the page, and where the code for it lives. The
[README](../README.md) is the short version. This file is the long one, kept beside the code so a
claim here can be checked against the module that makes it.

Related reading: [INSTALL.md](INSTALL.md) for setup, [PRIVACY.md](PRIVACY.md) for the local data
map, [FAQ.md](FAQ.md) for the selector-regression workflow and export tips.

## Source map

- Userscript entry: `src/entrypoints/userscript.ts`
- MV3 content entry: `src/entrypoints/extension-content.ts`
- MV3 background entry: `src/entrypoints/extension-background.ts`
- MV3 promoted-logger rule: `src/extension/ad-rule.ts` (tab-scoped session rules synchronized to the
  resolved `privacy.blockAds` setting; the background prunes closed tabs and retires the old global
  dynamic rule; Firefox uses an event-page background plus an empty static compatibility set)
- MV3 page-world entry: `src/entrypoints/extension-page.ts` (declared `"world": "MAIN"`; the userscript depends on its manager exposing the page through `unsafeWindow`)
- Page bridge and agent: `src/platform/page-bridge.ts`, `src/page/page-agent.ts`
- Document-start ad protection: `src/features/privacy/ad-protection.ts` plus the page-agent's exact
  promoted-content logger guard
- Stable selector registry: `src/platform/selectors.ts`
- Settings/storage foundations: `src/platform/settings.ts`, `src/platform/storage.ts`
- Layout declutter, reading continuity, theme, and scoped custom CSS foundations:
  `src/features/layout/declutter.ts`, `src/features/layout/auto-expand-posts.ts`,
  `src/features/layout/timeline-position.ts`, `src/features/appearance/theme.ts`,
  `src/features/appearance/custom-css.ts`
- Filter engine and predicates: `src/features/filtering/filter-engine.ts`, `src/features/filtering/predicates.ts`
- Catch-up digest: `src/features/filtering/catch-up.ts`, `src/features/filtering/catch-up-ui.ts`
- Hidden posts: `src/features/filtering/hidden-posts.ts` (store), `src/features/filtering/hidden-posts-feature.ts` (Hide button + collapse)
- Media downloads: `src/features/media/` (`media-buttons.ts`, `urls.ts`, `template.ts`, `sidecar.ts`, `history.ts`, `queue.ts`, `download-watch.ts`, `downloader.ts`, `extract.ts`, `video-extract.ts`, `media-presentation.ts`, `batch-downloader.ts`)
- Optional adaptive handoff: `src/features/media/yt-dlp-helper.ts` and `tools/yt-dlp-helper.mjs`
- Export core: `src/features/export/` (`export-feature.ts`, `collector.ts`, `formatters.ts`, `assets.ts`, `viewer.ts`, `zip-store.ts`, `zip-reader.ts`, `jobs.ts`, `query-discovery.ts`, `network-capture.ts`, `xlsx.ts`, `warc.ts`, `wacz.ts`, `wacz-signing.ts`, `wacz-worker-client.ts`, `external-targets.ts`, `types.ts`)
- AI: `src/features/ai/command-menu.ts` (local prompt builder; optionally runs through `features/integrations/ai-provider.ts` when the user supplies an API key)
- Integrations: `src/features/integrations/` (`aria2.ts`, `crosspost.ts`, `ai-provider.ts`, `semantic-search.ts`, `usage.ts`)
- Library: `src/features/library/` (`user-notes.ts`, `link-unshorten.ts`, `snapshots.ts`, `snapshots-feature.ts`, `archive-import.ts`, `cleanup-preview.ts`, `cleanup-queue.ts`, `reports.ts`, `local-search.ts`, `bookmarks.ts`, `bookmark-capture.ts`, `bookmarks-feature.ts`, `under-the-hood.ts`, `muted-accounts.ts`, with the parser in `src/platform/muted-accounts.ts`)
- Account cleanup: `src/features/account-cleanup/` (`state.ts`, `dom.ts`, `runner.ts`, `account-cleanup-feature.ts`)
- Composer: `src/features/composer/composer-snippets.ts`
- i18n: `src/platform/i18n.ts` + `src/features/core/i18n-feature.ts`
- Presets: `src/features/core/presets.ts`
- Core utilities: `src/features/core/` (`control-center.ts`, `selector-health.ts`, `audit-log.ts`, `settings-migration.ts`, `library-backup.ts`)
- Fixture tests: `tests/*.test.mjs`

## Look and layout

Noir and Wide are the install defaults. Wide releases X's inner 600px stream lane and hides the
discovery rail, so posts use the space beside navigation instead of widening an empty outer column.
Off restores X's own colors, while Default or Comfortable returns to a narrower timeline.

Post text and action rows use the full Wide content lane. Primary photo and video frames grow with
that lane until their natural shape would exceed 72% of the viewport height. Reply and quoted-post
media stays within 720px or any tighter size X supplied. A profile's identity block keeps a 960px
reading lane, with a 160px avatar on desktop and 112px on compact screens. Multi-image galleries
are treated as one frame so their tiles do not widen independently.

Under any theme, an unread notification on X's rebuilt client gets an accent bar along its
leading edge and a light accent tint. Both sit on X's own unread layer, so they fade when X marks
the row read, and the bar is a border, which forced-colors mode keeps. Text, secondary text and
links stay at 4.5:1 or better on the tint in all six themes. Read rows are left as X draws them.

- **Show view counts**, off by default. X took the number off its posts in December 2026 but still
  sends it, so Aviary reads it from the responses X already asked for and puts it beside the reply
  and like buttons. It never asks for a count itself. A post X hasn't sent a number for shows
  nothing, and **Hide view counts** wins when both are on. The numbers stay in memory and go when the
  tab closes.
- **Show who follows you**, off by default. An author who follows you gets "Follows you" beside their
  name, or "Mutual" when you follow them back. X sends that with every author in a timeline, so it's
  read from those responses the same way as view counts and never asked for. The Follow button isn't
  read, and an account X hasn't sent shows nothing. Blocking and muting are never looked at.

## Focused Home

Layout offers independent controls to hide Home's quick composer, Who to follow cards, the
right-rail subscribe/upsell modules, footer links, Grok prompt pills, X Articles cards, and
post-level analytics or share controls (including six toggles tailored to X's rebuilt `x-web`
client).
Hide trends collapses the complete current news/trend cards instead of leaving headings or empty
shells, Hide Grok also catches its sidebar promotion and floating Chat drawer, and navigation
cleanup understands X's current Follow, Chat, Grok, History, Creator Studio and Premium destinations.
You can also lock the Home tab to **Following** (blocking accidental switches back to **For You**
until you unlock it) and collapse extra-long posts with an inline expand toggle. The Minimal
preset combines the core reductions with a comfortable-width Noir timeline and can collapse the first
Home tab after selecting Following. Every choice is reversible.

## Reading continuity

Optional controls reduce the friction of opening posts and pages:

- **Expand long posts automatically** waits until scrolling has been idle for 180 milliseconds,
  then clicks an exact, localized Show more control belonging to the outer post. Controls in quoted
  posts, cards, and action groups are excluded. The feature makes no network request of its own.
- **Show the original of translated posts** presses X's own "Show original" on a post it shows
  translated, by the exact label X uses in each of its interface languages. The original is already
  on the page, so nothing is requested. A post you ask X to translate stays translated.
- **Open searches on Latest**, **Reply order** and **Open profile media on Photos** press the tab or
  menu X already has, once per search, post or visit to a profile's Media. What you pick afterwards
  stays, and Back skips the entry X adds for the press. X's rebuilt site starts Media on photos by
  itself, so the last one only acts on the older site.
- **Restore position after Back** keeps a route-scoped snapshot in tab session storage for up to 30
  minutes. The snapshot contains an absolute offset and up to six visible post ids with their
  viewport positions. On Back or a browser cache restore, Aviary uses the offset while X rebuilds
  the page and then corrects against the first matching post. Wheel, touch, pointer, and keyboard
  scrolling cancel the operation immediately.

All of them start off. Quiet Reader enables the first and the last. The position snapshots close with the browser
tab and are not included in settings or library backups.

## Privacy Model

Aviary is designed to keep account data local. It sends no telemetry, never reads or exports cookies or auth headers, and loads no remote code. Credentials you enter for optional integrations are stored locally and are redacted when you export settings.

The extension keeps durable settings and library records in one IndexedDB database owned by its
background worker. Content scripts and the options page use a typed extension message API, so X
page scripts cannot inspect the active database. On the first updated X page, Aviary copies any
database left by an older content-script build, checks every copied value with SHA-256, and includes
inactive-profile records discovered during migration. If an old tab still holds that database,
Aviary keeps booting from the verified background copy and seals the source. After the old tab
closes, the next pass recopies any late writes before deletion. The userscript never opens an
X-origin database. It uses the manager's own value store and reports a clear storage-capacity error
before a single value exceeds 16 MB. Extension and manager lock registers are shared across x.com,
twitter.com, and pro.x.com, and each accepted write carries a stale-owner fence. Extension lock
polls read a background-owned per-lock roster key rather than unrelated storage values. If extension storage is briefly unavailable, pending values and removals
share one journal. The background applies each operation and removes its marker in one transaction,
so a closed tab or restarted worker can retry without reviving old data. Settings, profiles, media
queue entries, export checkpoints and diagnostics also write only their transaction-local change,
which keeps non-conflicting edits from two open X tabs and makes clears authoritative.
Both extension manifests set `incognito` to `not_allowed`, so private windows receive no Aviary
content script or storage write. Userscript private-mode persistence remains the manager's decision
because there is no standard userscript signal for a private window.

When an older install still has unassigned stores, the Control Center offers an explicit adoption
action. Each store gets a durable SHA-256 receipt with its source hash, destination profile, and
phase. An install-wide migration lock and a per-key verify-and-retire lock keep two profiles from
claiming the same source. A restart can finish a source deletion only after verifying the same
destination value; different values remain in place and are reported as conflicts. The action
reports moved, retry-completed, skipped, conflicted, and failed counts separately.

Browser media handoffs keep their terminal state replayable to the post control and queue. A fast
completion is reconciled before the handoff response returns, and queue Resume asks the extension
background about retained browser ids before retrying, so active or completed files are not
duplicated after a reload. A quality fallback also retains a bounded terminal receipt under the
original report id, so a fast fallback completion cannot trigger a duplicate primary download.

AI and embedding calls are opt-in and show the destination, fields, estimated size, retention
notice, network status, and budget before provider work begins. Per-request and daily UTF-8 byte
limits are configurable in Integrations; profile-scoped usage history stores counters only, never
API keys or raw prompts. Local-only mode and disabled integrations make zero provider requests.

The extension can switch off a feature X has broken before a fixed version reaches you. With
**Switch off features X has broken** on in Privacy & diagnostics, the background reads
`broken-features.csv` from Aviary's GitHub repository once a day, over the same GitHub access the
version check uses. Each row names a feature id, an optional issue number and the version that
fixes it. A listed feature never starts on an older version, a toast says which one and why, and
**Turn on anyway** keeps it on for that row. Core and privacy features are never switched off, an
unknown id is ignored, and Local-only mode stops the read. The userscript has no such list.

Aviary can also refuse X's usage and speed reports, the ones sent as you scroll, click and pause.
It covers the old site and the rebuilt one, and only the reports themselves: reading the timeline
from the same address still works. X gets an empty "delivered" answer, because a failed report is
one its client sends again. The setting is off by default. If X shows its ad blocker notice in place
of For You, Aviary names the setting that's the likely cause and offers to turn it off. Ad protection is separate: the
  userscript answers only X's exact promoted-content logger locally at document start when the
  manager exposes the page world, while the
  extension blocks the same URL before a connection through one host-scoped session rule for each
  enabled X tab. Timeline, media, login, and unrelated analytics traffic stay untouched. Turning
  off **Block ads** removes that tab's rule immediately; another tab's setting is unchanged. The rule
  matches X alone, so it stays while the tab visits other sites and goes when the tab closes. Chrome
  drops the pages it keeps for Back whenever an extension changes a rule, so the extension reads its
  rules first and only changes one that needs it.

Violentmonkey's content mode cannot install the page-world observer. Its structural ad removal and
local controls work, but promoted logging refusal, analytics refusal and direct video-variant
discovery are unavailable. See [INSTALL.md](INSTALL.md) before choosing the userscript route.

## Desktop ad protection

- Starts at document start in both the userscript and MV3 builds and is enabled by default.
- Prevents the separable `/i/api/1.1/promoted_content/log.json` event from reaching the network
  through page `fetch`, XHR, or `sendBeacon` in the extension and page-world-capable userscript managers.
- Removes native `Ad` units, paid partnerships, promoted trends, Grok/Premium house promos, and
  visible video-ad containers, then collapses the owning timeline cell so no reserved gap remains.
  A promoted trend is also known by its `src=promoted_trend_click` link, in any language. The
  Grok Bot offer goes by where it links (grok.com, x.ai or its Premium sign-up page), as a rail box
  or a timeline prompt, and any other timeline prompt stays.
- Closes the Premium offer X opens after you post by pressing X's own secondary button, once per
  opening and only when that modal's own footer holds the sign-up link. Focus goes back to the
  composer, or to the main column when the composer closed too.
- On the phone layout, closes the "See this post in the app" sheet by pressing its own dismiss
  button, once per sheet and only when the sheet links to X's app store page. X then lifts its
  scroll lock itself, and focus goes to the post column. Login and other dialogs are left alone.
- Re-runs after client-side navigation and delayed timeline insertion, and reverses cleanly when
  disabled.
- A minimal synthetic corpus in `tests/fixtures/ad-corpus/` locks those structures without storing
  handles, post text, account/tweet ids, media, credentials, response bodies, or remote assets.
- Trust keeps a local, profile-scoped ring of at most 64 ad-marker observations for 30 days. Each
  entry contains only a route category, timestamp, and native/trend/house-promo/video counts. If a
  marker previously seen on that route disappears, selector health reports the contract drift;
  **Reset ad observations** clears the ring and warning.
- Selector health marks route-required surfaces as degraded without blocking the page. The launcher
  opens Trust when a required anchor is missing, names the affected feature, and clears the warning
  when the surface returns. **Copy diagnostics** on that row writes only the build, route surface,
  missing anchors and feature ids.
- **Page update timing** keeps a bounded local ring of feature apply timings. Trust shows full and
  incremental counts, total and maximum duration, and Long Animation Frame correlations when the
  browser exposes them. The reset action clears the aggregate; the copied report includes only safe
  feature ids and durations, never selectors, routes, post text, handles, or DOM values.
- Does not block HomeTimeline. X delivers native sponsored records in the same essential
  first-party response as ordinary posts, so those bytes are inseparable and only their rendering
  can be suppressed safely.

Aviary does not encrypt its local data, and deliberately offers no setting that claims to. Its vault sits in the same browser profile as X's own session cookie, auth token and cached media, none of which Aviary can encrypt, all of which are more sensitive than its copy. Use full-disk encryption, which covers all of it.

See [PRIVACY.md](PRIVACY.md) for the local data map and optional permission notes.

## Content filters

The Control Center **Content filters** page exposes:

- Master toggle for all filter rules.
- Field rules with optional titles, expiry windows, and hide or dim actions.
- Portable plain-text rule sets with a preview before adding or replacing anything.
- Imported rule sets kept as their own layers. **Keep as its own set** files a pasted set beside
  My rules, the rules typed into the panel, under the name its `# name:` line gives (or
  "Imported rules"), with its `# source:` line shown as where it came from. Each set can be switched
  off or removed without touching the others, and importing a set with the same name again replaces
  only its lines and keeps its on or off state. Up to 10 sets, each with up to 100 lines. Settings
  saved before sets existed load with every rule in My rules and filter the same.
- Keyword and regex rule lists (one per line; `/pattern/flags` or bare patterns, case-insensitive by default), plus a per-post **Mute word** quick action with Undo toast to mute selected text straight into your filter list.
- Whitelist of handles that are never filtered.
- Premium/verified action selector (off / hide / dim). It reads the verified badge on both of X's web clients, in any language.
- The same choice for posts X labels "Made with AI" or "Made with Grok Imagine". Rules can ask for the label too (`ai is true`).
- Off, hide or dim for reposts, read from X's repost icon so it works in every language. Quote posts and your pinned post aren't touched. Two more choices catch people bumping their own posts, by reposting them or by quoting them.
- Photo, video, and GIF media-type filters.
- Rules can ask whether a post's photos have a description: `alt is missing` matches a post with at least one photo posted without alt text, `alt is present` one whose photos all have it. Posts without photos match neither.
- Per-route activation chips (Home, Status, Profile, Search, Notifications, Messages).
- **Show an account's own posts on its profile** (off by default). On `/<handle>` and its posts,
  replies, media, highlights and articles tabs, a rule made only of `handle is` checks stops hiding
  that account's own posts. A rule that also asks about words or media still applies, and pages like
  Home, Explore or anything under `/i/` never count as a profile.

Filters process only tweet articles added by MutationObserver and re-evaluate existing tweets when rules change. Disabling the master toggle removes every visible filter effect without a reload. Portable sets keep titles and expiry windows, and the same rules remain part of settings exports and full library backups.

The blocked-account filter (F032) is deferred until an authenticated fixture capture lands; its settings key is reserved.

## Post opening

X turns an entire post row into a click target, which is convenient until a press lands on the
text, on the gap beside a control, or a few pixels off the one you meant. The post you never chose
opens and your place in the feed is gone.

**Open posts from the reply icon only** (Reading section, off by default) takes the click target
off the row. A press that is not on a control does nothing at all, and the reply icon opens the
post instead of X's inline composer, which is where a reply gets written anyway.

- The guard is one capture-phase listener on `window`, upstream of X's own row handler. It reads
  the setting per event, so the toggle takes effect without a reload.
- Links, buttons, form controls, media and a quoted post all keep their press, because each is its
  own destination. Only the row between them is inert. The quote boundary is the one
  `src/features/media/extract.ts` declares.
- The reply icon opens the post through the post's own permalink, so X's router handles it and the
  feed is not reloaded. Ctrl, Cmd, Shift or a middle click opens it in a new tab instead.
- The control's accessible name becomes "Open post" while the setting is on, so a screen reader is
  not told "Reply" by something that opens a post. Turning the setting off restores X's own label.
- Text selection is untouched: only `click` and `auxclick` are absorbed, never the press or release
  that starts a drag.
- The first press absorbed on a page raises a toast saying so, once. Without it a working guard and
  a build that never loaded are indistinguishable, since both do nothing when you click a row.

## Replies carrying pictures

A comment section under a popular post is mostly memes: reaction GIFs, screenshots, the same image
reposted by twenty accounts. **Hide replies with images, GIFs or video** (Reading section, off by
default) drops them.

- Carrying media is the whole test. A caption beside the image changes nothing, because meme
  replies almost always come captioned and sparing those would leave most of them on screen.
- It only acts on a conversation route, and only on rows below the post the URL names. The post
  itself keeps its own media, and so does the thread above it, which is the conversation you
  navigated into.
- The media selectors are the ones in `src/features/filtering/predicates.ts`, so this and the filter
  engine cannot disagree about what counts as a photo.
- A reply that quotes a post with a picture stays. Somebody wrote something there, and the quoted
  image is not what makes a comment section unreadable.
- JS decides only which rows are comments; a `:has()` rule decides which of them carry media. Media
  that loads after the row was marked is caught by the stylesheet, where a JS pass that had already
  finished with the row would never look again.
- The whole row is hidden rather than the media inside it, because X positions conversation rows
  absolutely and hiding the article alone leaves its slot reserved.

**Hide replies from @grok** (Content filters, off by default; enabled by the Quiet Reader preset)
hides posts authored by `@grok` (case-insensitive) on every filtered surface without hiding posts
from other accounts that merely mention Grok. Whitelisted handles still take precedence.

This is deliberately separate from the media filters above it. Those are per-surface, so pointing
them at a conversation hides the post you came to read along with the memes under it.

## Hidden Posts

Every post carries a **Hide** control next to its More menu. Clicking it records the post locally and collapses it for good, so the following post is promoted into the slot instead of leaving a gap, you can clear a timeline by tapping Hide rather than scrolling past.

- Posts are keyed by status id. Posts without a `/status/` link (promoted units, some cards) fall back to a handle + text signature so the same unit stays hidden after a refresh.
- Hiding collapses the owning `[data-testid="cellInnerDiv"]` row, not just the article, because X positions timeline rows absolutely inside a measured container. A single coalesced `resize` event lets the virtualizer close the gap without moving scroll position.
- The corner the control sits in is inert. X makes the whole row a click target, so a press a few
  pixels off the Hide button used to open the tweet. Presses on the filler around the button, in
  the gap before the More menu, or out in the corner beside them are absorbed instead. The zone is
  measured from the button and the More menu at press time, so it follows X's layout and the
  reading direction; every real control inside it, and the post's own text and media, keep their
  clicks.
- A toast with **Undo** appears after each hide; the Control Center also offers "Undo last hide", per-post Restore for the eight most recent, and "Clear hidden posts".
- Storage key: `aviary.hiddenPosts.v1`. The oldest entries are dropped once the store passes "Maximum remembered posts" (default 5000, range 100-50000).
- The Control Center "Hidden posts" section controls the master switch, the per-post button, per-route activation, and the cap. Turning the master switch off reveals everything again without forgetting anything.

## Catch-up digest

Filtering can keep a bounded local copy of posts Aviary has already rendered. The Control Center
opens a digest for the last 1, 2, 4, 6, 8, or 12 hours, plus everything older than that. It can sort
newest, oldest, or shortest first, group posts by author, show top links, and open the original post.
The default view leaves filtered rows out of the main count; the Filtered view keeps each rule's
reason visible.

Catch-up never marks anything read, requests another timeline, or claims to know what X did not
render. It stores a bounded copy of the rendered text, account, permalink, media references, and
basic engagement counts for up to 4,000 posts or 30 days. **Content filters → Dim posts you have already
seen** enables the companion store. A timeline post must keep at least half its box or 200 CSS
pixels visible for one second before it is recorded. Hidden tabs, fast scroll-through, detached
nodes, and interrupted dwell do not count; a direct Status route records its focal post immediately.
**Forget seen posts** clears both the id-only seen ledger and
the catch-up copies. Photos and videos load only when you press **Show photo** or **Show video**.

## Audience-aware export

Every captured record carries `public`, `protected`, or `unknown` audience state. GraphQL capture
uses X's explicit protected flag; DOM-only, imported, and older rows stay unknown rather than being
assumed public. The Export section shows the counts before a package is built. HTML, Markdown,
WARC, WACZ, the standalone viewer, and external Markdown targets exclude protected and unknown rows
by default, with separate controls for each group. JSON and CSV are archival formats: they retain all
rows and include the audience field so a later sharing decision can be made from the saved data.

## One-click media

The Control Center "Media" section exposes:

- Default-on master toggle for one persistent post-level Download action plus per-asset Save / Thumb / eligible Video and GIF buttons.
- Optional **Copy media links** action that places the best direct URL for each owned media asset on the
  clipboard, one per line. It uses the same quality and ownership rules as Download, so quoted-post
  and card media are excluded.
- **Video download quality** (Best by default). Up to 1080p or Up to 720p makes Save, the post action,
  Copy media links and batches take the largest direct MP4 at or under that height, even when a smaller
  file has a higher bitrate. When every file is taller, or its height is unknown, the smallest known one
  is saved. HLS and yt-dlp downloads ignore the limit.
- Original-quality preference (`name=orig` first, then `4096x4096` only if the original transfer fails).
  Transient network, timeout, and server errors retry `orig` first. A cancellation never starts a
  fallback, and PNG, JPEG, and WebP source formats stay intact when the URL has no `format=` query.
- **Save GIFs as GIF files** (off by default). X stores every GIF post as a silent MP4. With this on,
  Save, the post action and batches turn that video back into a looping `.gif` in a background worker,
  so the page keeps scrolling. Frame times are kept, and the picture is scaled down to 640 pixels on
  its longer side. If the GIF would pass 15 MB, or the browser can't decode the video, Aviary says so
  and saves the MP4. The download history treats a post's GIF and its MP4 as two different files.
- **Write post details into photos** (off by default). Each JPEG or PNG you save, from Save, the
  photo viewer or a batch, carries the author's handle, the post's link and date, and its text as
  XMP, which photo apps such as Lightroom, digiKam and Windows' file properties read. Only the
  metadata block is added, and the picture's own bytes stay exactly as X served them. A WebP or a
  photo the page can't read is saved without it. It works beside the metadata sidecar, which some
  people still want for video.
- Filename template with `{handle}`, `{account}`, `{authorId}`, `{tweetId}`, `{mediaId}`, `{index}`, `{total}`, `{date}`, `{postDate}`, `{text}`, `{ext}` fields.
  `{date}` is the UTC download date (`YYYY-MM-DD`); `{postDate}` is the owning post's UTC creation
  date (`YYYY-MM-DD`, falling back to `unknown-date` when neither a post timestamp nor a captured
  date is available). `{authorId}` uses the author's numeric X user id when captured metadata knows it.
  `{handle}`, `{text}`, `{postDate}`, `{authorId}`, and `{tweetId}` follow the media's original owner
  (including unwrapping reposts to the underlying author), so a photo saved out of a repost or quoted
  post carries the original publisher's metadata. `{account}` is an alias for `{handle}` and is
  useful as a folder segment when you want files grouped by publisher. Where X renders no permalink inside the quote
  card and no captured record supplies its id, `{tweetId}` falls back to the post the asset was
  found in -- the handle is the ownership claim, and it is never the wrong one.
- Duplicate history with hashed asset and content signatures, plus a "Clear download history"
  action. Short-lived hashed claims stop two open X tabs from starting the same transfer together.
- Live status readout (running / completed / duplicate / failed) and the size of the dedup index.

Downloads prefer `GM_download` in userscript managers, fall back to the extension service worker (`chrome.downloads` with `conflictAction: uniquify`), and finally use an anchor tag when no privileged downloader is available. Image candidates stay in quality order; the extension persists the bounded fallback while a download is active so an interrupted `orig` transfer can resume at `4096x4096` after its service worker wakes again.

Every completed job carries a bounded quality receipt in queue state and download history. The label
is `original`, `fallback`, `best-direct`, or `quality-unknown`, with known dimensions, bitrate,
and MIME when available. The receipt contains no media URL. If a fallback finishes, the post action
offers **Retry original** later. The history upgrades to original only after that new collision-safe
file completes.

The post action sits beside X's native controls and downloads every attached photo, direct video/GIF,
audio track, and caption file in one click, excluding video thumbnails and anything that is not the
post's own media.
A quoted post's photos and a link card's preview belong to somebody else: each keeps its own Save
control, saved under the account that actually published it, and the post action says in its
accessible label that it is saving only the post's own media. It remains labeled on desktop and contracts to
a 44-pixel icon action on narrow touch screens. The per-asset overlay remains for selective saves.

X's full-screen photo viewer shows the photos in a dialog outside the post, so none of those controls
reach it. The viewer gets one Download button of its own, in X's action bar under the photo, or in the
top corner when the viewer has no bar. It saves the photo on show at full size, under the same file
name the post's own button would use, and it reads which photo that is when you press it, so swiping
to the next one never saves the last. Closing the viewer takes the button with it.
Both controls report resolving, Saving, Started, Saved, Queued, Allow, or Retry in place, expose
busy state to assistive technology, preserve completed assets across a partial retry, and return to
their original action after feedback. **Started** and **Saved** are separate for a reason: the
browser's download API acknowledges a handoff, not a completed file, so in the extension build the
control reads Started until the browser reports the transfer's terminal state. An interrupted
transfer reads Retry, and is never written into the duplicate history, which is what makes the
retry possible. Failed claims are released immediately, while a tab that disappears cannot block
the file after its claim expires. The tracking survives the service worker being suspended
mid-transfer. The MV3 build also adds **Download media with Aviary** to X's native right-click menu. The
page-side handler maps the clicked player back to Aviary's captured direct variant, so X's
MediaSource `blob:` playback handle is never mistaken for a file.

X's rebuilt site opens its own menu when you right-click a post's photo or video, which hides that
item along with the browser's Save image. **Downloads → Use the browser's right-click menu**
(off by default) brings the browser's menu back on post media. Menus anywhere else, X Chat included,
stay X's.

![Aviary post-level media download action](audit/2026-08-16/media-download-action.png)

In the MV3 build `downloads` remains an optional permission. Choosing the native right-click action
requests it from that explicit browser gesture and immediately continues the save when granted.
Until it is granted, an on-post button reads **Allow** instead of claiming a save and opens Aviary's
options page. That page (toolbar icon, or Extensions → Aviary → Options) shows the live grant state
for `downloads`, for the `pbs.twimg.com` / `video.twimg.com` media hosts and for the loopback
yt-dlp helper, makes download access the recommended first step, and can revoke each one. Permission checks and results are announced,
and the setup remains usable in compact extension windows.
On the rare path where the anchor fallback still runs for a cross-origin URL, the button reads
**Opened**, not Saved. The userscript build is unaffected.

Tweets with embedded video or GIF players expose a Video / GIF button when Aviary's page-world
GraphQL capture finds a direct downloadable variant. X commonly gives timeline players a `blob:`
MediaSource URL, so blob-only players intentionally have no video control; a known poster still
gets its Thumb control. Aviary keeps only bounded media metadata, matches it to the tweet/media,
and picks the highest-bitrate complete progressive MP4 it can save. Capture covers `fetch`, `XMLHttpRequest`, and read-only TanStack Router SSR (`$R.tsr`) initial hydration payloads on X's rebuilt client, so first-paint timeline videos and metadata are captured before X replaces their direct variants with tab-local blob handles. When `tweet_video/` URLs or loop+muted players are detected, the button labels itself
"GIF" and the dedup history scopes by media kind. Direct audio and caption controls appear only when
the page or a captured response already contains a saveable URL. Aviary does not discover new media
through a background request just to populate those controls.

When capture has observed an adaptive X manifest, the post action can also show **Send to yt-dlp**
and **Copy yt-dlp command**. The direct progressive MP4 remains the default and still works with no
helper. The optional loopback process starts with `npm run yt-dlp:helper` and an
`AVIARY_YTDLP_TOKEN`; it accepts only an observed `video.twimg.com` manifest, a collision-safe
filename, and `bv*+ba/b` with `mp4/mkv` merging. It rejects unauthenticated requests, never creates
jobs from status reads, and keeps job state distinct for missing, refused, running, completed, and
failed work. The browser does not send X cookies, bearer tokens, or status URLs to it. Extension
builds call the helper from the background worker, so Chrome's local network prompt never fires
on x.com. The helper refuses a Host other than loopback, refuses browser origins other than X and
extensions, and checks its secret in constant time.

The Media section also offers **Export download history**, with optional start and end dates. The
JSON and CSV files contain hashes, quality receipts, timestamps, and match counters, never the
original media URLs.

## Media layout

The Media section also exposes:

- **Media layout**, Default, Stacked (full-width images, one per row), or Strict grid (`auto-fit` columns).
- **Label photos without a description** (Downloads, off by default) adds a "No description" tag to each photo posted without alt text. On X's newer web client that's a photo with no ALT button. The older client has no ALT button at all, so there Aviary reads the photo's own alt text. X translates the stand-in text it gives undescribed photos, so the older client needs X set to English, and in another language its photos are left untagged. The tag sits outside the photo's link, so a click still opens the photo, and screen readers read it as a note.

Reshaping applies to the post being read, with the 960px and viewport-height limits described
above. Media inside a quoted post, and inside a reply under a conversation, keeps X's tighter size
or Aviary's 720px context cap. Those belong to a post the reader is not on, and stretching them to
the full column would bury the thread under banners.

## Export core

The Control Center "Export" section exposes:

- Master capture toggle (accumulates tweets visible on each route into the live job).
- Format list (JSON, CSV, HTML, Markdown, XLSX).
- Every format carries the date X shows on the post, the quoted post, poll results, the Community Note and image
  descriptions. In CSV and XLSX they're extra columns after `textState`, so older spreadsheets still line up.
- Preserve-raw-payloads and auto-discover-query-ID toggles.
- Optional media-byte capture during an export; successful assets are packaged with byte length and
  SHA-256, while failed assets remain explicit retryable references.
- Folder name that becomes both the ZIP filename prefix and the root path inside the archive.
- "Export visible tweets", bundles the configured formats into a ZIP (stamping captured media entries with the owning post's timestamp when known), compresses a member only
  when that makes it smaller, adds a
  `manifest.json` with per-file checksums and media capture status, and triggers a download.
- **Download standalone HTML snapshot**, builds a single self-contained HTML file of visible eligible posts with optional base64-inlined media (respecting the same audience filters and never fetching media from excluded posts), localized copy, and zero remote scripts.
- Extract the ZIP and open `viewer.html` for a responsive local viewer with virtualized scrolling,
  search, sort, reconstructed thread reading, media-status filters, and built-in locale/RTL labels.
  Missing captured parents are called out instead of being silently omitted. It loads no remote
  script and only activates a remote media URL after an explicit link click.
- **Rebuild captured threads**, reads every locally captured post in parent-first order and downloads
  a ZIP with the reconstructed JSON and viewer. It never asks X for a missing reply.
- "Copy diagnostics", copies a merged redacted report from the page and background worker. It
  contains stable event ids, severity, timestamps, operation codes, and detail-key names only.
- **Copy page structure** (Privacy & diagnostics) copies a JSON measurement of the open X
  page in the shape of `_decoded/dom-schema.json`: element counts, nesting depths and layout, with
  no text, names, handles, links or ids. It's how the repository's DOM observation gets refreshed
  from a signed-in session without saving a private page.
- **Preservation archive** keeps WARC and WACZ together. WARC is the raw record stream. WACZ 1.1.1
  adds a byte-sorted CDXJ index, a page list, and checksummed package metadata for direct use in
  [replayweb.page](https://replayweb.page/). Every CDXJ entry points at an exact WARC byte range and
  carries a three-digit HTTP status. Captured media with a known response status is replayable as an
  HTTP response; bytes without that status remain honest WARC resources and are not indexed. The
  package records title, description, modified time, and the first page URL and capture date. Pages
  show authored time separately from capture time. The panel shows the expected WACZ size before
  download because its WARC and index members stay uncompressed for reliable byte-range replay.
  Assembly runs in a dedicated local worker, can be cancelled while it reports progress, and refuses
  an estimate above 256 MB. An opt-in Aviary-only WACZ proof adds an anonymous ECDSA-P384-SHA256
  signature over the exact datapackage digest. It is not the Webrecorder `wacz-auth` format and is
  verifiable only by Aviary. The signing identity stays local and its keypair has a separate export
  action.

Tweets are gathered passively from the DOM; no auth headers, cookies, or session tokens are ever read or persisted.

## Backup and reset

The Control Center **More tools → Backup & reset** page exposes:

- **Export settings**, downloads a versioned JSON envelope with every Aviary preference. API keys and passwords are replaced with a placeholder so the file is safe to share; importing it keeps the credentials already saved on this machine.
- **Import settings**, paste an envelope and choose Import. Settings are normalized, unsupported keys are dropped, and version mismatches are reported as warnings (never silent overwrites).
- **Export full library backup**, downloads one versioned JSON envelope covering **every profile**,
  not only the one you have open: each profile's local settings, bookmarks, notes, snapshots,
  archive collections, export jobs/records, media queues, indexes, usage counters, retention values,
  and other durable stores, plus the profile list and which profile was active. Integration
  credentials are excluded by default and remain local when a redacted backup is restored. The WACZ
  signing identity is treated as a credential: it travels only if you include credentials, and a
  restore that would replace a different saved identity says so and stops rather than doing it.
  Backups use schema 3 for the profile-aware checksum. Schema 1 and 2 files remain readable with
  their historical checksum rules. A separate **Export backup including credentials** action calls
  out that API keys and the WACZ signing identity will be inside the downloaded file.
- **Last backup**, the date and the number of captured posts, bookmarks and account notes added since,
  counted across every profile.
- **Include raw responses in backups**, on by default. Turn it off when a backup is over the 100 MB
  limit. Posts read from those responses are still included, and restoring such a file warns first if
  it would remove raw responses saved here.
- **Remind me to back up**, on by default. One message once 30 days have passed since the last backup
  and at least 50 items aren't in it. It doesn't come back until after the next backup.
- **Restore a library backup**, choose a backup file to preview schema versions, collection counts,
  byte totals, conflicts, and checksums. Dry-run validates without mutation; an actual restore can
  be cancelled and rolls back earlier collection writes if a later local write fails. Saves from
  another open X tab wait for restore or rollback to finish, then apply afterward. Restoring local
  stores reloads the page so in-memory feature snapshots cannot go stale.
- **Read a backup from an AI assistant.** `npm run library:mcp -- <backup.json>` (or
  `node tools/library-mcp.mjs <backup.json>` with stock Node 22 or later, no `npm install`) starts
  a read-only MCP server on stdio over one exported library backup. It offers `search` (every word
  must appear in a post's text, author, or a bookmark's tags and notes), `get_post` by X's post id,
  and `list_bookmarks` by folder or tag, 50 results at most. Answers hold an allowlist of fields:
  id, handle, name, text, dates, link, language and media links for posts, plus folder (with the X
  account, for a folder read from X), tags and notes for bookmarks. Settings, cleanup history, mute
  lists, account notes, direct messages and followers stay in the file. It has no network code, writes nothing, and refuses any argument that
  names another file. Point an MCP client at it with a command like
  `{"command": "node", "args": ["<repo>/tools/library-mcp.mjs", "<backup.json>"]}`. An assistant
  that runs in the cloud sends what it reads to its provider, and post text is written by strangers,
  so it can carry instructions aimed at the assistant. Every tool description says to treat it as data.
- **Logged actions**, read-only count of logged local actions (downloads, exports, settings round-trips, diagnostic copies).
- **Clear action log**, drops the persisted ring buffer.

The audit log lives entirely in local storage. It never leaves the browser unless the user explicitly clicks Copy diagnostics or Export settings.

## Library

The Control Center "Library" section exposes:

- **Library storage**, the measured size of each stored collection in the active profile and their total. This is Aviary's
  own measurement, taken by weighing every stored value; it is not the browser's usage figure, which
  counts index overhead and every other store on the origin and which the Storage Standard describes
  as approximate. Where the browser publishes a per-type split it is shown beside the measurement,
  and where it does not, the row says so rather than printing a zero. A store this cannot enumerate,
  such as a userscript manager's, reports no size at all.
- **Storage cap warning**, a soft ceiling in megabytes. Crossing it raises a notice before the
  capture runs and changes nothing else. Aviary never deletes stored bytes to stay under a number:
  this library is frequently the only copy of what is in it, so removal stays a decision made item
  by item in the cleanup preview, which names the heaviest records and what removing them frees.
- **Downscale captured images** and **Video poster frames only**, both off by default. They decide
  what the *next* capture keeps and never touch a record that is already stored. A reduced record
  carries what was done to it, so a later export cannot present a downscaled image or a poster frame
  as the original. Where the browser has no image decoder the downscale does not run and no
  reduction is claimed, because a wrong number on a record is worse than a larger file.
- **Copy post links as**, pick an alternate X front-end (fxtwitter, vxtwitter, fixupx, xcancel) and
  each post grows a **Copy link** control that writes that post's address on that host. Copy-time
  rewriting, never redirection: the links X rendered are left exactly as they are, no navigation is
  redirected, and nothing is requested. Off by default; the host list is closed, so a typo cannot
  produce a link somewhere you did not mean.
- **Clean tracking from links**, takes `utm_*`, `fbclid` and similar tags off links on the page, and X's
  own share tokens (`s`, `t`, `a`) off X addresses only. It also covers X's Copy link: when the text
  X copies is one X address and nothing else, the clipboard gets the plain address. The clipboard is
  never read, and anything you select and copy yourself is left alone. Needs page access, so
  Violentmonkey's content mode only cleans the links on the page.
- **Unshorten t.co links**, replaces visible `t.co` redirects in tweet body / quoted card text with the destination URL pulled from `aria-label` / `data-expanded-url` / `title` / textContent (no network calls). Reversed on destroy.
- **Account notes**, one `handle: note` per line. Posts from an account with a note carry a small
  **Note** badge beside the name. Press it to read the note on the page, and press Escape or
  anywhere else to close it. You edit notes in the Library.
- **Clear all account notes**, drops every persisted note.
- **Muted accounts**, a copy of the accounts you've muted on X, which X itself won't export. Open
  X's Settings, then Privacy and safety, Mute and block, Muted accounts, and scroll to the end.
  Aviary reads each page of that list as X sends it to the page (the `MutedAccounts` request, and
  no other) and keeps the id, handle and name of every account, one list per signed-in X account.
  It makes no requests of its own and never mutes or unmutes anyone. Each account gets a
  **Download CSV** (`id,handle,name,captured_at`) and a **Clear**, and the lists travel in the
  library backup. A list holds up to 20,000 accounts. A suspended account comes with its id only,
  since that's all X sends. If Aviary can't tell which account is signed in, it keeps nothing and
  says so in diagnostics.
- **Local bookmarks**, use the Save locally control on a rendered post, then search the Library
  and edit tags, folders, reminders, or notes. When **Keep X's raw responses** is enabled, bookmark
  timeline responses already sent to the page are mirrored into the same library, including a
  capture timestamp. The mirror only contains posts X has sent while you scrolled past them.
  If you sort bookmarks into folders on X (Premium), open a folder there and its posts arrive in the
  library with that folder's name and the account it belongs to, shown as "Recipes (@you)", so two
  accounts' folders of the same name stay apart. A folder you typed yourself is never replaced.
  This works on X's older web client. The rebuilt client's folder list isn't read yet.
  A long post saved before you open it holds only its opening, and the Library says so. Press Show
  more on the post, or come across the full text later, and Aviary fills in the rest.
  When you visit a saved post that X later reports as deleted or unavailable, Aviary marks it with a
  local vanished-post indicator so you can still tell your local copy exists.
  **Export local bookmarks** downloads JSON and CSV in bulk. **Export for bookmark managers**
  downloads a Netscape bookmark file (browsers, Karakeep, Linkwarden, linkding, Shaarli) with each
  bookmark's permalink, date, tags, folder and notes, plus the `url,folder,title,note,tags,created`
  CSV Raindrop.io imports. A bookmark with no link at all is left out of both. Removing a bookmark affects only
  Aviary's local library and leaves X's own bookmark action untouched. The library holds 5,000 posts.
  Past that, the oldest posts from X go first and then the oldest plain saves. A post with a note,
  tag, reminder or a folder you typed is never removed, even if that takes the library over 5,000.
  A folder name from X doesn't count, since X still has it. The section
  says how many were removed and when.
- **Composer snippets**, reusable replies / templates edited in Library and inserted into the focused
  composer from the Snippets toolbar button.

## Delete X activity

**Delete X activity** is separate from the Saved posts cleanup preview. The Saved posts tool reviews
local records and never acts on X. Delete X activity uses the controls X renders for the signed-in account.
It can remove bookmarks and likes, undo reposts, then delete replies and posts.

- Choose the categories and press **Run**. Deletion starts immediately, with no preview, arming
  phrase or confirmation step. Nothing is selected when the page opens, so **Run** stays off until
  you pick at least one category. The page says in every state that deleted posts and replies
  can't be restored and that Aviary can't bring back removed likes, reposts or bookmarks, which X's
  automation rules require of bulk-delete tools.
- The page also says that X's
  [automation rules](https://help.x.com/en/rules-and-policies/x-automation) forbid "scripting the 𝕏
  website" and warn that it "may result in the permanent suspension of your account". A cleanup is
  that kind of scripting, so X may suspend an account for running one. The reading features don't
  act on X, so this doesn't apply to them.
- The signed-in handle comes from X's profile navigation or account switcher. It is checked before
  the pass and while each category is scanned. A changed account blocks the run. If X stops showing
  the signed-in account mid-pass, nothing is deleted while it's missing, and the run blocks as
  signed out after 12 seconds.
- An item whose control keeps disappearing before Aviary can press it is retried twice, then counted
  as a failed action, which feeds the usual reload-and-retry recovery.
- **Advanced options** contains Careful, Balanced and Brisk pacing plus the optional action limit.
  Balanced is the default. Every speed uses short randomized waits, and the status line names each
  automatic rest before work continues. A limited run pauses at the boundary, and Resume begins a
  fresh batch. Automatic route changes and recovery reloads do not reset that limit.
- **Advanced options** also holds the keep rules. A run can skip items newer than a number of days,
  posts with at least so many likes or reposts, and your pinned post. A text rule takes words or
  phrases separated by commas, or a regular expression between slashes such as `/giveaway|contest/i`,
  and either deletes only the items whose text matches or keeps them. It reads the post's own text,
  not a post it quotes, and a post whose text Aviary can't read is kept. **Never delete these posts**
  takes post links or IDs, one per line, and those posts are kept whatever the other rules say. A
  pattern that doesn't compile, or a keep list line that isn't a post, shows an error under the field
  and **Run** won't start until it's fixed.
- A pass can move through `/i/history`, `/i/history/likes`, `/handle/reposts`,
  `/handle/with_replies` and `/handle`. The owning tab resumes after each navigation.
- Every post or reply a cleanup deletes (gone from X's page after the confirm) goes on a record for
  that account, kept apart from the run so later runs and posts that were already gone don't muddy
  it (the newest 10,000 per account). **Check again** opens `/handle/with_replies`, reads it from
  the top to the end a screen at a time, and lists any recorded post that's back, each one linked
  (200 at a time, with **Show more** for the rest). The next cleanup tries those posts again. It
  only reads the page. It runs on the signed-in account's own record and stops if the account
  changes or the page moves to another profile. A check that X cuts short (a challenge, a block, no
  connection, a profile that never loads or keeps loading) says it couldn't finish, never that
  nothing came back. It runs only when you press it. **Clear record** empties that account's record.
- End-of-list checks continue while X is adding older activity. A category finishes only after the
  timeline stops changing across consecutive checks.
- Before a destructive category finishes, Aviary reloads that route from the top and requires a
  fresh pass with no matching controls. If the reload exposes an item omitted by the long scrolled
  timeline, Aviary removes it and verifies from the top again.
- X currently returns a 500-action, 15-minute limit for Like removals. Aviary tracks that window,
  shows the remaining wait after action 500, then reloads once and continues automatically. The
  wait survives an extension reload or a manual pause.
- An unchanged action is retried. Two consecutive failures start a 30-second recovery wait, reload
  the current X page, and continue. Later waits grow gradually. Five unsuccessful recovery reloads
  block the run for review instead of skipping the item.
- X login and anti-abuse challenges block the run, and so do an identity check that only works in
  the X app and X's lost-connection notice, each with its own message. Missing delete controls are
  skipped rather than guessed.
- Cloudflare's rate-limit page (error 1015) gets its own back-off: 30 seconds, doubling up to 5
  minutes, a reload after each wait, and a stop after five. Those reloads don't count toward the
  five recovery reloads above.
- When the browser reports no network, the run waits and reloads the page once you're back online.
  That wait doesn't count as a failure or a recovery reload, and archived posts aren't marked failed
  while the connection is down.
- Deletion recognizes X's confirmation control, known localized delete labels, or X's danger-red
  menu treatment. If none is present, the menu closes and nothing is deleted.
- The resumable job keeps bounded status ids while it is active. It never stores post text. Status
  ids and per-item failure keys are dropped when the pass completes or is stopped.

## Build & preflight

`npm run verify` chains TypeScript checking, pinned ESLint static analysis, the full test suite, an esbuild bundle, and `tools/preflight.mjs`. The lint stage covers source, tests, and tooling while ignoring generated bundles and captured fixtures. The preflight gate enforces:

- Manifest version equals `package.json` version.
- `manifest_version` is 3 and `host_permissions` is not `<all_urls>`.
- CSP / bundles never include `unsafe-eval`, `wasm-eval`, raw `eval()`, or `new Function()` constructors.
- `permissions` includes `storage`, host-scoped `declarativeNetRequestWithHostAccess`, and the
  X-scoped native `contextMenus` action; it excludes test-only DNR feedback, while
  `optional_permissions` includes `downloads`.
- All devDependencies are exact-pinned.
- No `innerHTML` / `insertAdjacentHTML` / `keydown` / `keyup` / `keypress` / `backdrop-filter` outside the TrustedTypes helper.

The build also produces `dist/extension-chrome-v<version>.zip` and
`dist/extension-firefox-v<version>.zip` as reproducible STORE-only archives (fixed 1980-01-01
timestamps). They are packaged for upload, but Aviary is not published to any store: the Firefox
manifest still carries a placeholder add-on id, so an AMO submission needs a real one first.

`npm run release:local -- --plan` reconciles package versions, git tags, and GitHub releases to
exact commits. The explicit `--publish` command requires a clean tree, reruns the release gate,
creates checksummed ZIP and signed CRX3 assets, and keeps resumable state outside the checkout.
Historical versions use detached temporary worktrees, so an old release is never rebuilt from a
later working tree.

## Quick setup, i18n, desktop interaction, cleanup, bookmarks, snippets, capture

- **Quick setup**, four task cards explain where to quiet X, filter posts, download media and delete
  account activity. Six ready-made setups apply a group of settings in one click and report the
  exact changes in the status line.
- **i18n + RTL**, ten translations with English fallback, browser-native `_locales`
  bundles for Chrome and Firefox, localized manifest and media context-menu copy, shared direction
  metadata on the Options page, `av-rtl`/`av-ltr` HTML classes, canonical post-language fields, and
  Arabic/Hebrew bidi-safe tweet text in exports, replay pages, and the offline viewer. A new copy
  starts in the language X is set to, or the browser's when Aviary doesn't have X's. Both Chinese
  scripts are there, and a page or browser set to Taiwan, Hong Kong or Macau gets the Traditional one.
- **Large-library matrix**, a deterministic 50,000-row release fixture with tombstones, malformed
  rows, duplicate ids, unknown media, and missing bytes. Search, backup/restore, ZIP, WARC/WACZ,
  media selection, and content or service-worker restart recovery either complete or return a
  row-level partial. Chromium keeps the fixture below a 128 MB heap budget, and oversized WACZ
  estimates refuse before a worker is allocated.
- **Desktop interaction**, visible focus states, modal focus containment, reduced-motion support,
  and mouse/keyboard-friendly controls are verified at the supported desktop widths.
- **Hide row borders**, drops the 1px divider under each timeline post and the primary column's side rules. The rule anchors on `[data-testid="cellInnerDiv"] > div`, not on X's generated `r-*` class names, so a rename does not silently disable it.
- **Writer mode**, while focus is inside the composer, the sidebar and the timeline behind it fade back; everything returns the moment focus leaves, and hovering a faded row restores it. Driven by `focusin`/`focusout` only, Aviary registers no key handlers.
- **X archive**, under **More tools**, captures follower / following lists from the active page; imports official
  X archive ZIPs through resumable fixed-size staging; expand t.co destinations and identify numeric
  participants from the ZIP or local GraphQL captures without making a request; reject malformed or
  unrelated checkpoint evidence;
  search captured records; download a Markdown report.
- **Cleanup review queue**, a read-only surface for local Library records. Its destructive path stays disabled (`destructiveAllowed()` returns `false` by policy).
- **Delete X activity**, a direct tool for removing X bookmarks, likes, reposts, replies and posts.
  It starts as soon as you press **Run** and is the only cleanup surface that changes X account data.
- **Bookmark library**, tags, folders, reminders, and due-time queries stored locally.
- **Unified local search**, ranks exact handles, quoted phrases, and rare terms across captured posts,
  likes, bookmarks, notes, tags, folders, snapshots, and imported archive metadata. Filters and text
  ranking run entirely in the browser. Thai, Lao, Khmer, and Myanmar use browser word boundaries
  when available and a deterministic bigram fallback otherwise. A quoted phrase must occur inside
  one indexed field, and a tokenizer version change rebuilds the local index safely.
- **Composer snippets**, a Snippets button next to the post toolbar opens a popover and inserts via `document.execCommand("insertText")`. No keyboard simulation, no hotkeys.
- **XLSX export**, added to the Export format list. The writer reuses the STORE-only ZIP encoder, so there's still no external runtime dependency.
- **WARC export**, emits ISO-28500 WARC/1.1 records for archival research tooling. Captured media
  becomes a response record; uncaptured media is an explicit metadata-only record. One file per run.
- **External export targets**, Copy-as-Markdown, Obsidian (a ZIP with one note per post, each with its own properties and tags), Notion (heading-first), raw JSON. Pure local rendering; the clipboard variant never touches disk.
  **Save new posts for Obsidian** holds only posts earlier Obsidian exports didn't, and every note keeps
  the file name it got the first time, even after its author changes handle, so the ZIP unzips
  straight into the vault. The list of saved notes is written only once the browser reports the
  ZIP saved, which the extension's download path does in Chrome. Where a save can't be followed (the
  userscript, Firefox, or no download permission), nothing is recorded and the next export holds
  those posts again. A post without an id can't be told from one already saved, so it goes only
  into full exports. **Start Obsidian exports over** clears the list.
- **Batch profile-media download**, "Download all visible media" in the Media section walks every rendered tweet and pipes photos / videos / GIFs / thumbnails through the existing queue with the configured concurrency cap and dedup history.
- **Local AI command menu (off by default)**, enable it in Integrations and each tweet's action row gains an AI button offering Translate / Summarize / Explain / Fact-check. Each command exposes an accessible hint through the menu without a hover tooltip. On its own it only builds a prompt and copies it to your clipboard, with no network call and no API key. Configuring the separate AI provider runner below is what makes the same menu able to POST a prompt, and only after an explicit per-request disclosure.
- **Translate on this device**, the first command in the same menu when your browser has its own translator (Chrome 138 or later on a computer) and the post is in another language. It needs no key and sends nothing. The translation appears under the post with Copy and Hide buttons. The first time you use a language, your browser downloads a language pack, and the menu says so before you press. Emoji, tags, handles and links around the words stay as the author typed them. When X didn't tag a post with a language, your browser's language detector guesses it from the words, if its model is already on the device, and the command shows only when the guess is confident. Other browsers keep the copied prompt.
- **Summarize on this device** sits beside it when your browser has its own summarizer (Chrome 138 or later on a computer) and the post is in English, Spanish, Japanese, German or French. It sums the post up in a few key points, under the post, with Copy and Hide, in your language when the summarizer writes it and in the post's own otherwise. It needs no key and sends nothing, and it takes the place of the copied Summarize prompt unless you've set up a provider. The summarizer's model is big (Chrome wants about 22 GB free for it), and the browser only starts that download from your press, so the menu says so first and the panel shows how far it's got.
- **Explain on this device** uses your browser's built-in language model to explain jargon and references under the post. It works in Local-only mode without a key. If the model needs a download, the menu tells you before you choose Explain. You can copy the explanation or press Hide to stop it. Fact-check stays a separate prompt.
- **Passive GraphQL capture (opt-in)**, when "Keep X's raw responses" is on, Aviary records GraphQL response bodies under 1.5 MB into the CheckpointStore as a `capture-<operation>` job and mirrors bookmark timeline responses into the local Library, scrubbing `ct0` and Bearer tokens on the way in. Toggle off and the wrapper uninstalls.
- **Latest captures**, a line in the Export section that counts how many of the last 100 posts read from X arrived without text, without a date or cut off. If most of them have no text, Aviary tells you once that X may have changed its data. The counts stay on your device.
- **Checkpoint retention (opt-in)**, cap jobs, records per job, or job age through the Export section. Zero disables each limit; the sweep runs at boot and after new jobs are created.

## Integrations (every one is opt-in)

The Control Center "Integrations" section gates each integration behind a per-feature toggle. Every block defaults disabled; no requests fire until you've enabled it *and* filled in the credentials.

- **Aria2 handoff**, when configured and the request exceeds the minimum-bytes threshold, `Downloader` posts an `aria2.addUri` JSON-RPC call to your self-hosted Aria2 daemon (with optional `token:` secret). Falls through to GM_download / extension SW / anchor otherwise. The Integrations panel also lists in-flight transfers and lets you cancel one with a click.
- **Adaptive yt-dlp handoff**, keeps direct MP4 as the default and offers a local authenticated helper only when an observed X adaptive manifest can improve the saved quality. The helper uses yt-dlp's best-video-plus-audio policy, merges to MP4 when compatible, and reports each job state. The browser sends only the observed manifest, filename, and format policy. Start it with `npm run yt-dlp:helper` and `AVIARY_YTDLP_TOKEN`, then copy the same secret into Integrations.
- **Bluesky / Mastodon crosspost**, sends the current composer text to your Bluesky AT-protocol account or your Mastodon instance. Two explicit Control Center actions; never auto-cross. Mastodon post visibility (`public`, `unlisted`, `private`, or `direct`) can be chosen in Connections. Links, hashtags and mentions of Bluesky accounts are clickable on Bluesky, and a long post is split without cutting a link. The Mastodon length limit comes from your server. Toggle "Crosspost as thread" to chunk on blank lines, Bluesky gets `reply.root/parent` refs, Mastodon chains `in_reply_to_id`.
- **Crosspost media (opt-in)**, the "Attach last download" toggle uploads the last successful Aviary media source to Bluesky or Mastodon and attaches it to the first post only (using Bluesky's native `video.bsky.app` job upload with short-lived service auth for MP4 videos). The description its author gave a photo goes along. A photo over the service's size limit is swapped for the largest smaller copy X offers, and refused with the limit named if none fits. The source URL and filename stay local until that explicit action.
- **AI provider runner**, when enabled, the per-tweet AI command menu shows the provider, endpoint, fields, character/token estimate, retention notice, network status, and budget before POSTing a prompt to Anthropic, OpenAI, or an OpenAI-compatible endpoint. Per-request and daily UTF-8 byte limits stop calls before they leave the browser; OpenAI-compatible endpoints negotiate their supported completion-limit name once per endpoint and report a provider reason when both names are refused. With no key, the menu remains a local prompt builder, plus the browser's own translation where there is one.
- **Semantic search**, embeds captured records via your provider's embeddings endpoint and keeps the
  bounded vectors locally. The Library can blend those results with its local text ranking instead
  of replacing it, and labels the signal used for every hit. Exact text still works with no key.
  Embeddings only fire when you rebuild the index, run a semantic query, or enable auto-embedding.
  Local-only mode stops before a provider request.

The Integrations panel also surfaces a "Recent integration errors" readout that distills failed audit-log entries, handy when a Bluesky token expires or your Aria2 daemon stops listening. Aria2 history stores completed/queued gids locally and prevents the same media URL from being requeued across browser sessions.
