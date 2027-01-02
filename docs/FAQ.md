# Frequently asked questions

## Does Aviary talk to any server?

By default, no. Aviary has no telemetry or remote-code loader, and local settings, exports,
snapshots, bookmarks, notes, archive imports, and indexes stay in the browser. X still makes its
ordinary site requests while you use it, except that default-on ad protection answers the exact
promoted-content logger locally before it reaches the network.

An explicit opt-in or user action can make Aviary contact a destination you configured:

- **Media Save / Thumb** fetches the selected X media URL.
- **Aria2** sends a JSON-RPC handoff to your own configured daemon when enabled and eligible.
- **Bluesky / Mastodon** sends composer text after you click a crosspost action; media attachment
  is separately opt-in.
- **AI provider** sends the selected-post prompt only when provider runs are enabled and invoked.
- **Semantic search** sends record text to your configured embeddings endpoint when indexing or
  when you explicitly add semantic ranking to a query.

These integrations are disabled by default. The Control Center shows their configuration and
recent errors; [PRIVACY.md](PRIVACY.md) lists the data sent by each path.

Passive capture is different from an integration. It listens to bounded responses that X already
requested and does not discover a profile, timeline, or GraphQL endpoint on its own. Using X's
buttons can still make X fetch data, and Aviary cannot promise account safety or legal compliance.

## Can I use a model that runs on my own computer?

Yes. Ollama and LM Studio both work, and neither needs a key unless you've turned that on. Both refuse
requests from websites until you allow it, and Aviary's request comes from the X page.

**Ollama**

1. Allow X by setting `OLLAMA_ORIGINS` to `https://x.com`.
   - Windows: quit Ollama from the taskbar, search Settings for "environment variables", choose "Edit
     environment variables for your account", add the variable, then start Ollama again.
   - Mac: run `launchctl setenv OLLAMA_ORIGINS "https://x.com"`, then restart the Ollama app.
   - Linux: run `systemctl edit ollama.service`, add `Environment="OLLAMA_ORIGINS=https://x.com"`
     under `[Service]`, then run `systemctl daemon-reload` and `systemctl restart ollama`.
2. In Aviary's Connections page, turn on "Use an AI provider" and choose "OpenAI-compatible".
3. Set the endpoint to `http://localhost:11434/v1/chat/completions`.
4. Set the model to one you've downloaded, such as `llama3.1:8b`, and leave the key empty.
5. To get the button on posts, turn on "Show the AI button on posts" in Saved posts.

**LM Studio**

1. In the Developer tab, turn on "Enable CORS" in the server settings and start the server. From a
   terminal, `lms server start --cors` does both. That setting lets any website you visit reach the
   server, so LM Studio recommends turning on its authentication too. If you do, put the token in
   Aviary's key field.
2. Fill in Aviary's Connections page the same way. The endpoint is the address LM Studio shows,
   followed by `/v1/chat/completions`.

Your browser may ask whether X can reach devices on your local network. Aviary needs that allowed.
For Semantic search, use the same address with `/v1/embeddings` at the end and an embedding model.

## How does Library search rank results?

Text search is local and always available. It gives extra weight to exact handles, quoted phrases,
and rare terms, then applies source, account, tag, folder, date, and media filters. If you enable
semantic ranking and have built an embedding index, Aviary blends both result lists and labels each
hit as text, semantic, or combined. Local-only mode returns the text results without contacting the
embedding provider. Quoted words must occur together inside one field, so the end of a post cannot
form a phrase with the account name or another unrelated value.

## How does ad protection work?

Aviary starts its narrow ad guard at document start. The userscript answers X's separable
`/i/api/1.1/promoted_content/log.json` event locally, and the extension blocks that same exact URL
through a host-scoped session rule for the enabled X tab before a connection. Each tab is
independent, and closing one removes its rule. It then removes evidenced native sponsored posts,
paid-partnership cards, promoted trends, house promos, and visible video-ad containers without
leaving an empty virtualized row. It does not block HomeTimeline: X includes native sponsored
records in the same essential first-party response as organic posts, so blocking that request
would remove the feed. The ad bytes in that shared response are therefore an unavoidable transport
limitation even though the unit is not rendered.

## What permissions does the extension need?

The required extension permissions are `contextMenus`, `declarativeNetRequestWithHostAccess`,
`scripting`, `storage`, and `unlimitedStorage`. `declarativeNetRequestWithHostAccess` can act only
on Aviary's declared X/Twitter hosts and powers the exact promoted-logger rule; Aviary doesn't
request `<all_urls>`, `webRequest`, or the diagnostic feedback permission in a shipped package.
`contextMenus` adds the single right-click download action on X media, `scripting` registers the
content script, and `storage` with `unlimitedStorage` keeps your local library from being evicted.
`downloads`, direct access to `pbs.twimg.com`/`video.twimg.com`, and access to the local yt-dlp
helper on `127.0.0.1`/`localhost` are optional. Open the dedicated extension **Options** page to
grant or revoke each one. A grant is requested only after its button is clicked there; declining
doesn't disable the rest of Aviary.

The userscript uses its manager's local-value and download grants plus the two media `@connect`
hosts. Review the generated userscript metadata before installing it.

## A button stopped working after an X update, what should I do?

1. Open the Control Center and check **Selector health**.
2. If something's missing, the row names the part of the page Aviary can't find and the feature
   that needs it.
3. Use **Copy diagnostics** from the selector row and attach the report to a bug report. It contains
   the build, route surface, missing anchors and feature ids, not post content, handles or URLs.
   The general report still contains stable event ids,
   severity, timestamps, operation codes, and detail-key names, not URLs, filenames, provider or
   exception text, cookies, auth headers, or API keys.

## Which version of X's website do I have, and why did it change?

X runs two web apps side by side, the older one and a rebuilt one it started rolling out on
December 16, 2026. It picks one per account and moves accounts in both directions, so yours can
switch without you changing anything. Pages you see signed out currently get the rebuilt one.

Aviary works on both. To see which one a tab has, open **More tools → Privacy & diagnostics →
Selector health**. The **X client** row says **Newer web client** or **Older web client**. Copied
diagnostics name it too, for the report and for each saved warning, so if something breaks on only
one of them, the report already says which.

## Why are there no keyboard shortcuts?

Aviary intentionally has no global hotkeys. Every command is reachable through a visible button,
menu item, or toggle. Normal keyboard navigation, menu arrows, localized labels, focus trapping,
Escape dismissal, and coarse-pointer hit targets are still supported.

## How do automatic Show more and Back-position restore work?

Both are on **Page cleanup** and start off. **Expand long posts automatically** waits for scrolling
to stop, then clicks only an exact Show more control owned by the outer post. It ignores quoted
posts, cards, action bars, and similar labels such as Show more replies.

**Restore position after Back** saves the current route, scroll offset, and a few visible post ids
inside the current tab. When you use the browser Back button, Aviary first returns near the saved
offset and then lines up a matching post after X has rebuilt the timeline. Move the wheel, touch the
page, press a pointer, or use a scrolling key and the restore stops immediately. Snapshots expire
after 30 minutes and disappear when the tab closes.

## Why is there no light theme?

The shipped palettes are Dim, Lights out, Graphite, Plum, Midnight, and Noir. Noir is applied by
default. Choose **Off (X's own theme)** whenever you want the site left untouched. The Control
Center keeps its dark surface even if the host page or operating system is light so contrast stays
predictable.

## How do I hide and restore a post?

Use **Hide** beside a rendered post's More menu. Aviary stores the status id (or a bounded
handle/text signature), collapses the owning timeline row, and shows an **Undo** toast. The Hidden
posts section also has **Undo last hide**, per-post restore for recent entries, and **Clear hidden
posts**. It never changes the post on X.

## What is the Catch-up digest?

Turn on **Content filters → Dim posts you have already seen** to keep a local copy of each rendered post.
Open it from **Catch up** to review the last 1, 2, 4, 6, 8, or 12 hours, or anything older than that.
You can narrow it to posts, replies, quotes, reposts, or filtered posts, group it by author, sort it
newest, oldest, or shortest first, see the links that came up most, and open any post on X.

Catch-up does not mark posts read and does not fetch a timeline or GraphQL response. It only knows
what Aviary has already rendered in this browser profile. Filtered rows stay available in their own
view with the reason supplied by the active rule. The store keeps at most 4,000 rows for 30 days,
and **Forget seen posts** clears both the id ledger and its rendered copies. Media previews load only
after you click them.

## How do I save media, and why did it open instead?

The Media section adds one **Download** action to every media post, plus **Save**, **Thumb**, and
eligible **Video/GIF** controls for individual assets. The post action saves all attached photos,
direct videos/GIFs, audio tracks, and caption files, never the video thumbnail. Images request their source format at
`name=orig` first and fall back to `4096x4096` only when that transfer fails. A transient network,
timeout, or server failure retries `orig`; cancellation stops without a fallback. PNG, JPEG, and
WebP paths keep their validated format even when X leaves out `format=`. Videos use the
highest-bitrate complete progressive MP4 Aviary captured; a `blob:` handle or streaming manifest
is not presented as a video file. In an extension,
grant `downloads` from the options page for deterministic browser-managed saves. Without it, the
cross-origin anchor fallback can open the media in a tab; Aviary labels that path **Opened** rather
than falsely claiming **Saved**. In a userscript, a manager with `GM_download` provides the
privileged path. Aria2 handoff is optional and falls back to the browser when it is unavailable.
When a save completes through a privileged downloader, **Aviary downloaded an image** (or other
media) through that user-initiated path; an opened cross-origin tab is not reported as a download.

GIFs come down as MP4 because that's how X stores them. Turn on **Save GIFs as GIF files** if you need
a real `.gif`, for a forum or chat that won't loop a video. Your browser does the converting, which
takes a few seconds for a long clip, and the file is often several times bigger than the MP4. In
Firefox and the userscript, and in Chrome until you give Aviary the download permission, a converted GIF
goes straight to your download folder, so a folder in your filename template turns into part of the name.

Enable **Show Copy media links** for a separate **Copy media links** action. It copies the same best direct
URLs Download would use, one per line, but does not start a transfer. Only the outer post's own
media is included. Quoted-post and link-card assets keep their own controls and attribution.

Duplicate history stores hashes rather than media URLs. It recognizes another `name=` size of the
same X image and exact SHA-256 byte matches. **Match visually similar images** is separate and off
by default. It uses a 256-bit visual signature for re-encoded images, but two images with similar
flat compositions can be mistaken for a match. The Media page shows which match type fired.
A short-lived hashed claim also stops two open X tabs from starting the same file together. A
failed or interrupted save releases the claim so Retry works immediately.

A small marker identifies media that already has a completed history entry. It never treats a
queued or interrupted transfer as saved, and clearing download history removes the visible marker.
The marker names the recorded quality when it is known. A fallback result keeps **Retry original**
available, and the receipt changes only after the replacement file finishes.
**Metadata sidecar** can add a local `.txt` or `.json` file after each completed save. It contains
the saved filename, media kind, post id, account, permalink, time, and up to 10,000 characters of
post text. Duplicate, refused, and interrupted transfers do not create one.

Library search has a **Download media** action. With an empty search it uses every captured record;
with a query it uses only those local matches, including `account:`, `source:`, date, and
`has:media` filters. The queue is written before the first file handoff, survives a restart, and
keeps the browser download id when the extension owns the transfer. A file is counted as saved only
after the browser reports completion, and a quality fallback keeps its terminal result under the
original post id. It never starts a GraphQL request. It can only save media
references Aviary has already captured. The Media page can separately download captured audio or
caption tracks and export JSON or CSV download history for a chosen date range. History exports keep
hashes and timestamps but omit source media URLs.

## How do I export what I am seeing?

1. Open **Import & export** and enable capture.
2. Select any combination of JSON, CSV, HTML, Markdown, or XLSX.
3. Scroll the home/profile/search/status surface or thread so its rendered posts are collected.
4. Press **Export visible tweets**.

A local ZIP is produced, with each member compressed only when that makes it smaller. The export
also exposes preservation downloads and local targets such as Markdown, Obsidian, Notion, and raw
JSON. Media entries can still be
remote references; the output should not be treated as a byte-complete offline replay unless the
entry says it was captured. Enable **Include media files** when you want the export action
to fetch bounded media bodies into the package; failures remain retryable references in
`manifest.json`. Extract the ZIP and open `viewer.html` for local search, sorting, thread grouping,
and media-status filtering. Aviary does not silently fetch X when an exported file is opened.

Want a PDF? Use **Export standalone HTML snapshot**, open the file in your browser and print it,
then pick **Save as PDF** as the printer. The snapshot prints on a white background and tries not
to split a post across two pages. Each post's **View on X** link prints with its full address, so
the paper copy still points back to the original.

## What's the difference between WARC and WACZ?

**WARC** is the plain archival record stream. **WACZ** wraps that WARC with a CDXJ index, a page
list, and checksums so a replay tool can find individual captures without scanning the whole file.
Open **Import & export → Preservation archive** to download either one. The WACZ action shows an estimated
size before it runs, then **Open replayweb.page** takes you to the compatible browser viewer.

Aviary writes captured media as real HTTP responses when the received status is available, and gives
each derived post page a synthetic HTTP 200 response. If only bytes were retained, the media stays a
truthful WARC resource and is left out of CDXJ rather than receiving an invented status. WACZ keeps
the WARC and index members uncompressed because replay depends on their exact byte offsets, so it can
be larger than a normal export ZIP. The archive includes title, description, modified time, and the
first page URL and capture date when available. Authored post time is shown separately from capture
time. The archive is assembled in a local worker, with a 256 MB estimate guard and a cancel action,
then downloaded locally.

The optional **Aviary-only WACZ proof** action creates an anonymous ECDSA-P384-SHA256 identity on
first use and signs the exact SHA-256 hash of `datapackage.json`. The public key and signature travel
inside `datapackage-digest.json` with `format: aviary-local-wacz-proof-v1` and `scope: Aviary-only`.
This is not the Webrecorder `wacz-auth` format, so third-party WACZ tools cannot verify it. The
private key stays in this browser profile. **Export keypair** is a separate action for keeping a
copy. The proof shows that two packages came from the same local key, not that X endorsed the
archive or that the captured content was complete.

## How do I share or restore filter rules?

Open **Content filters**, then use **Portable rule set**. **Export .txt** downloads the current rules in a
documented one-rule-per-line form. Paste that file into another profile and choose **Preview**.
Aviary shows what **Add rules** and **Replace rules** would do, including duplicates and line-specific
parse errors, before either action becomes available. Rule titles, comments, and expiry windows stay
inside the text. The same rule list is also included in settings exports and full library backups.

To keep a shared set apart from your own rules, choose **Keep as its own set** instead. It lands under
**Imported rule sets**, named by its `# name:` line, where you can switch it off or remove it on its
own. When the set's author sends a newer copy with the same name, importing it again replaces just
that set's lines.

## What is XLSX, and is it still future work?

No. XLSX is a supported Export format. It is generated locally with the same bundled
STORE-only ZIP machinery and has no runtime dependency on a remote spreadsheet service.

## What does archive import do?

The Snapshots section imports an official X archive ZIP locally, classifies recognized/skipped/
malformed files, persists resumable jobs, and exposes pause/resume/cancel/retry actions. Imported
collections such as account data, lists, followers, media references, authored posts, and likes
remain in separate local stores; direct messages are kept out of public-post search. No archive
file is uploaded.

Archives with years of photos and videos are fine, including ones over 4 GB. Aviary opens only the
data files, takes a copy of those, and leaves the media where it is. One data file can be up to
100 MB and all of them together up to 250 MB. If yours is bigger, the message names the file and
its size.

During import, Aviary expands t.co links only when the ZIP or a previously stored GraphQL capture
contains the destination. It also pairs numeric participant IDs with handles already present in
that local data. Unknown IDs stay numeric and are labelled unresolved. The panel reports each count,
and this repair path makes no request.

## I want to back up my settings. Is that a full backup?

**Export settings** alone is not a full backup: it creates a versioned preferences envelope,
redacts API keys/passwords, and preserves credentials already stored on the destination browser.
Use **More tools → Backup & reset → Export full library backup** for every profile's local collections, jobs,
notes, indexes, and settings, together with the profile list and the active-profile pointer, so a
restore on a new browser rebuilds the whole install rather than one profile. Restore first offers a checksum/conflict preview and dry run,
then rolls earlier writes back if a later collection fails. A save from another open X tab waits
for that restore or rollback to finish and applies afterward. Captured media bytes remain included
only when they exist in a selected durable store/export package; live remote URLs are not silently
converted into offline assets.

**Last backup** in the same section shows the date and how many captured posts, bookmarks and notes
were added since. Once 30 days have passed and 50 or more items aren't in a backup, Aviary shows one
message with a button to that page, then stays quiet until you've made another one. **Remind me to
back up** turns it off.

One backup file can be 100 MB at most. If yours is bigger, turn off **Include raw responses in
backups**. Raw responses are what X sent, word for word, and they take the most room. The posts read
from them are still backed up.

## What is stored locally?

The active profile can contain settings, credentials, hidden posts, media history and queue,
last-download metadata, audit entries, export checkpoints, retention limits, GraphQL query ids,
Aria2 history, snapshots, bookmarks, notes, cleanup candidates, an account-cleanup pass, semantic vectors, archive-import
jobs, archive-library data, and an optional WACZ signing identity. See the complete key table and clearing guidance in
[PRIVACY.md](PRIVACY.md).

Most lists have a limit, so they can't grow forever. When one is full, its oldest entries make room.

| List | Holds |
| --- | --- |
| Saved posts | 5,000. Anything with your note, tag, folder or reminder always stays. |
| Direct messages, media, followers, following and lists from an X archive | 10,000 of each. Posts and likes from an archive have no limit. |
| Exported and captured posts | No limit, unless you set one in Import & export |
| Follower and following snapshots | 24 |
| Algorithm label reports | 24 |
| Cleanup review queue | 5,000 |
| Hidden posts | 5,000, or the number you pick (100 to 50,000) |
| Catch-up posts | 4,000, for up to 30 days |
| Posts marked as seen | 4,000 |
| Download history | 1,500 |
| Search by meaning | 400 posts |
| Action log | 500 |
| Account notes | No limit |

## Can Aviary save my X bookmarks locally?

Yes. Turn on **Export → Keep X's raw responses**, then open or scroll through the X bookmark feed.
Aviary reads the bookmark GraphQL responses X has already sent to this page and mirrors the visible
tweet text, handle, permalink, and capture timestamp into the local Library. It does not request
the bookmark feed, replay missing pages, or fetch media to fill gaps. The mirror only contains what
X sent while you scrolled past it, so it is not a complete account backup unless you have visited
the full feed. **Library → Export local bookmarks** downloads the stored set as JSON and CSV.

## Why does a saved post say only the opening was saved?

X shows long posts with a Show more button, and until you press it the page holds only the start.
Aviary saves what's there and marks it. Press **Show more** on that post and the saved copy fills
itself in. **Page cleanup → Expand long posts automatically** opens them for you before you save.

The Export section also has a **Latest captures** line. It counts how many of the last 100 posts
Aviary read from X had no text, no date or a cut-off text, so a change on X's side is easy to spot.
Exported CSV and Excel files carry the same mark in the `textState` column.

## What's the audit log?

It is a capped local ring buffer of actions such as downloads, exports, settings round-trips, and
diagnostic copies. It never leaves the browser unless you explicitly choose **Copy diagnostics**.
Use **Clear action log** whenever you want to remove it.

## How does Delete X activity work?

Open **Delete X activity**, select bookmarks, likes, reposts, replies or posts, then press **Run**.
Deletion starts immediately. There is no preview, arming phrase or confirmation step. Pacing and
batch controls are tucked under **Advanced options**. Balanced is the default speed. The live status
names each automatic rest and says when X is still loading older activity, so a long pass does not
look stuck.

X currently accepts 500 Like removals in a 15-minute rate window. After removal 500, Aviary shows
the remaining wait and continues automatically when the next window opens. Closing or reloading the
Control Center does not cancel that wait.

Every selected category is reloaded from the top before it is marked complete. Aviary requires a
fresh empty pass, and repeats that verification when X exposes an item the first scrolled pass
missed.

The signed-in handle is checked throughout the pass. Cleanup stops if the account changes, if X
shows a login or anti-abuse challenge or an identity check that only works in its app, or if
repeated page reloads cannot recover an unchanged action. If your connection drops, it waits and
picks up again once you're back online. A temporary failure is retried. After two consecutive failures, Aviary waits 30 seconds,
reloads the current X page, and continues. Later recovery waits grow if X still does not accept the
action. You can also set a batch limit, pause, resume or stop. Deleted posts and replies cannot be
restored.

Some people see deleted posts turn up again days later. Aviary keeps a record of the posts and
replies it deleted, and **Check again** on the same page reads your posts and replies and lists any
of them that are back. The next cleanup tries those again. If X stops the check partway, it says
so instead of reporting that nothing came back.

## Will Aviary post, follow, like, or delete for me?

Aviary never auto-posts, follows or adds likes. Crossposting is an explicit Control Center action to
a configured Bluesky or Mastodon account. **Delete X activity** removes the selected X activity as
soon as you press **Run**. The older Library cleanup queue remains a read-only review tool for local
records.

## What can I actually change? (every control, by page)

<!-- settings-reference:start -->

<!-- Generated by tools/settings-reference.mjs from the Control Center source.
     Run `npm run docs:settings` after adding or renaming a control. -->

Every control Aviary offers, by Control Center page. 191 controls across 15 pages.

#### Look & feel

| Control | What it does |
| --- | --- |
| Theme | Choose one: Off (X's own theme), Dim, Lights out, Graphite, Plum, Midnight, Noir (default). |
| Dense mode | Fits more posts on the screen. |
| Timeline width | Choose one: Default, Comfortable, Wide (default). |
| Hide row borders | Removes the thin lines under each post and beside the timeline. |
| Restore the Chirp font | Brings back X's own font where the site has dropped to a system one. |
| Show view counts | X stopped showing how many times a post was seen but still sends the number. This puts it back beside the reply and like buttons. If you hide view counts below, they stay hidden. |
| Show who follows you | Puts "Follows you" or "Mutual" beside the name of an author who follows you. It goes by what X already sent about each account, so Aviary never asks X for anything. |
| Hide engagement counts | The main switch for the four numbers below. The buttons still work, and screen readers still read the totals. |
| Hide reply counts |  |
| Hide repost counts |  |
| Hide like counts |  |
| Hide view counts |  |
| Hide the tab title badge | Takes X's unread count out of the browser tab's title. X's newer web client puts it straight back, so there the title is left to X. |
| Absolute timestamps | Shows the exact date and time on every post instead of X's relative text. |
| Use Aviary's tab icon | Swaps X's tab icon for Aviary's, so X is easy to spot among your tabs. |
| High contrast | Uses stronger borders and text contrast. |
| Pinch to zoom | Lets you enlarge X with two fingers on a touch screen. X normally blocks this. |
| Reduced motion | Choose one: Follow system setting, Always reduce, Never reduce. |
| Posts CSS | Applies to posts. Example: article { border-radius: 8px; } |
| Media actions CSS | Applies to Aviary's download buttons. |
| Navigation CSS | Applies to X's left menu. |
| Sidebar CSS | Applies to X's right sidebar. |
| Composer CSS | Applies to the box you write posts in. |

#### Page cleanup

| Control | What it does |
| --- | --- |
| Ad-free mode | Hides sponsored posts, paid partnerships, promoted trends, X's own promos and ads before videos. It also presses X's own button to close the Premium offer X opens after you post, and the sheet on phones that pushes X's app. |
| Refuse X's ad logging call | Works with Ad-free mode. Aviary refuses exactly one request, the one X uses to log ad views, and nothing else. If X complains, turn this off. Ads stay hidden either way. |
| Hide right sidebar | Removes trends, suggestions and footer links. |
| Hide trends | Removes trending topics and news. |
| Hide follow suggestions | Removes Who to follow cards without hiding the rest of the sidebar. |
| Hide home composer | Removes the box for writing a post at the top of Home. The Post button still works. |
| Hide thread recommendations | Ends a conversation at its last real reply, without Discover more or the suggested posts below it. |
| Hide Grok | Removes Grok's drawer, menu link, image tools and post buttons. |
| Hide live broadcast bar | Removes the strip of live broadcasts and Spaces above the timeline. |
| Hide collapsed Chat badge | Removes the unread count from the closed Chat drawer. You can still open the drawer. |
| Suppress hover previews | Stops profile cards and tooltips from opening when the pointer rests on something. Menus you click still open. |
| Open Following instead of For you | Picks Following each time you arrive at Home. If you switch to For you, it stays there until you leave the page. |
| Hide For You tab | Opens Following and hides the For you tab on Home. |
| For You commitment lock | Choose one: Off (unlocked), Lock for 24 hours, Lock for 3 days, Lock for 7 days, Lock for 30 days. |
| Open searches on Latest | Shows the newest posts first when you search. If you switch to Top, that search stays there. |
| Reply order | Choose one: X's order (default), Newest first, Most liked first. |
| Open profile media on Photos | Shows photos first when you open Media on a profile. If you switch to Videos, that profile stays there. X's newer web client already opens Media on photos. |
| Expand long posts automatically | Presses Show more for you once you stop scrolling. Replies and quoted posts stay as they are. |
| Show the original of translated posts | When X translates a post for you, switches it back to what its author wrote. "Show translation" on the post still works. |
| Collapse long posts | Shortens tall posts in feeds and adds a button to open each one in place. |
| Restore position after Back | Takes you back to the post you were reading when you press Back. Scrolling cancels it. |
| Show read marker | Remembers where you stopped in each feed and marks what's new since then. No unread badges. |
| Show the marker on | The feeds that remember your place. |
| Open posts from the reply icon only | On X, a click anywhere on a post opens it. With this on, only the reply icon does. Links, buttons, media and quoted posts keep working. |
| Focus mode | Outside the hours below, a calm panel covers the timeline. The menus still work, and one click lets you through for five minutes. |
| Reading hours start | When the timeline opens. |
| Reading hours end | When Focus mode covers it again. A time earlier than the start means the next morning. |
| Stop the timeline after | How many posts to show before a button asks if you want more. 0 leaves X's endless scroll alone. |
| Writer mode | Fades everything but the composer while you write. Click away and it all comes back. |
| Hide navigation items | Pick the links you don't want in X's left menu. |

#### Video playback

| Control | What it does |
| --- | --- |
| Pause video that scrolls out of view | Pauses a video once it leaves the screen and plays it again when it's back. One you paused yourself stays paused. |
| Keep video playing when the tab loses focus | X stops a playing video when you switch tabs. This plays it again when you come back. One you paused yourself stays paused. |
| Loop videos | Restarts a video when it reaches the end instead of stopping. |
| Play the best video quality | X often picks less than your connection can handle. This plays the highest quality on offer and uses more data. |

#### Content filters

| Control | What it does |
| --- | --- |
| Enable filters | The main switch for word, media, account and engagement filters. |
| Mute word button on posts | Adds a Mute button to every post. Pick a word from the post to hide others like it. You can undo it. |
| Dim posts you have already seen | Fades posts the second time they scroll past and keeps a copy for Catch up. Hover a faded post to bring it back. |
| Dim seen posts on | The pages where seen posts fade. |
| Filter rules | One rule per line, such as: text contains spoiler. Matching posts are hidden unless the rule starts with dim: |
| Keyword rules | One word or phrase per line. Capitals don't matter, and it matches inside longer words. |
| Regex rules | One regular expression per line. Use /pattern/flags, or just the pattern to ignore capitals. |
| Never filter these accounts | One handle per line, without the @. |
| Premium / verified posts | A choice control. |
| Quote posts | A choice control. |
| Reposts | A choice control. |
| Reposts of their own posts | A choice control. |
| Quotes of their own posts | A choice control. |
| Posts made with AI | A choice control. |
| Hide replies with images, GIFs or video | Under a post you open, hides every reply with a photo, a GIF or a video, captioned or not. The post itself stays. This works on its own, even with filters off. |
| Hide replies from @grok | Hides posts written by @grok. Posts from other people that mention Grok stay. |
| Show an account's own posts on its profile | On someone's profile and its tabs, a rule that only names that account stops hiding their posts. Rules that also check words or media still apply. |
| Say why a post was filtered | A choice control. |
| Low-engagement posts | A choice control. |
| Engagement measured in | A choice control. |
| Minimum engagement | Posts under this count are filtered. 0 leaves every post alone. |
| Active on | The pages where filters run. |
| Imported rule sets | Each set filters beside My rules. Switch one off to stop only its rules. |
| Portable rule set | Save your rules as plain text, or paste a set and preview it before you add or replace anything. |

#### Catch up

| Control | What it does |
| --- | --- |
| Open catch-up digest | Look back over a stretch of time, sort by kind or author, and open any post. Nothing is loaded from X. |

#### Hidden posts

| Control | What it does |
| --- | --- |
| Hide dismissed posts | Keeps posts you hid collapsed so the next post rises to the top. |
| Show hide buttons | Adds a Hide button beside every post's More menu. |
| Active on | The pages where hiding works. |
| Maximum remembered posts | Past this number, the oldest are forgotten (100 to 50,000). |

#### X archive

| Control | What it does |
| --- | --- |
| Import official X archive | Choose the ZIP that X sent you. It's read on this device, and you can pause and pick up again. |
| Search captured records | Searches the posts from your latest export. |

#### Saved posts

| Control | What it does |
| --- | --- |
| X Under the Hood | Reads the monthly report X gives you about labels on your posts. It doesn't show how posts are ranked. |
| Search all local collections | Looks through posts, likes, bookmarks, notes and captures. |
| Auto-tag bookmarks | Assigns only tags from your list, one bookmark at a time, up to 25 per batch. |
| Find local bookmarks | Search by text, handle, tag, folder or ID. Bookmarks from X show up here once you've scrolled past them. |
| Show saved library count on profiles | Shows a From your library button on profile pages when this browser already holds posts or bookmarks by that account. Reads local storage only. |
| Show the AI button on posts | Adds a button with Translate, Summarize, Explain and Fact-check. Where your browser has its own translator, Translate works right on your device. Without an AI provider, everything else copies a prompt for you to paste, and nothing is sent. |
| Unshorten t.co links | Shows where a link really goes instead of X's t.co address. |
| Clean tracking from links | Removes tracking tags such as utm_* and fbclid from links, so what you copy is the plain address. |
| Copy post links as | Choose one: X (x.com), fxtwitter.com, vxtwitter.com, fixupx.com, xcancel.com. |
| Account colors | One per line, as handle: color. Colors are amber, rose, violet, sky, green or slate. Delete a line to remove its tag. |
| Account notes | One per line, as handle: note. Delete a line to remove its note. |
| Composer snippets | One per line. Insert them from the Snippets button in the composer. |
| Muted accounts | X can't export the accounts you mute. Open X's Settings, then Privacy and safety, Mute and block, Muted accounts, and scroll to the end. Aviary keeps a copy for each account you sign in with. |
| Storage cap warning | Warns you before saved data passes this many megabytes. 0 turns it off. Aviary never deletes anything on its own. |
| Downscale captured images | Choose one: Keep the original, Three quarters, Half, Quarter. |
| Video poster frames only | Saves a video's still picture instead of the video. The record says the video was left out. |

#### Import & export

| Control | What it does |
| --- | --- |
| Capture visible posts | Collects posts as you scroll, ready for your next export. |
| Export formats | Each format you pick becomes its own file in the ZIP. |
| Keep X's raw responses | Keeps exactly what X sent, so posts can be read again later. Sign-in tokens are removed first. |
| Include media files | Downloads photos and videos into the export. Anything that fails keeps its link so you can try again. |
| Auto-discover query IDs | Reads X's current query IDs from its own scripts and remembers them on this device. |
| Include protected posts in share exports | Protected posts stay out of HTML, Markdown, web archives and the offline viewer unless you turn this on. JSON and CSV include them, marked as protected. |
| Include unknown-audience posts in share exports | Some posts were saved without a record of who could see them. They stay out of the same files unless you turn this on. JSON and CSV include them. |
| Folder name | The folder inside the ZIP, and the start of each file name. |
| Records per ZIP | Splits a long export into several ZIPs instead of one huge file (25 to 1,000). |
| Maximum export jobs | How many past exports to keep. 0 keeps them all. |
| Maximum records per job | How many of the newest records each export keeps. 0 keeps them all. |
| Maximum export age (days) | Exports older than this are removed when Aviary starts. 0 keeps them. |
| Preservation archive | Standard web archive files. Open a WACZ in replayweb.page, or use a WARC with archiving tools. |
| Aviary-only WACZ proof | Aviary-only WACZ proof actions |

#### Downloads

| Control | What it does |
| --- | --- |
| Show download buttons | Adds a Download button to every post with media. |
| Show Copy media links | Adds a button that copies the links to a post's photos, videos, audio and captions, one per line. |
| Label photos without a description | Adds "No description" to photos posted without alt text. Screen readers announce it too. On X's older web client it needs X set to English. |
| Show post image card button | Adds a Card button that turns a post into a PNG picture with its author, time, link and alt text. |
| Use the browser's right-click menu | X opens its own menu when you right-click a photo or video in a post. This brings back your browser's, with Save image and, in the extension, Aviary's download. |
| Prefer original quality | Saves the original upload, or the largest copy when X won't give that one. |
| Video download quality | Choose one: Best, Up to 1080p, Up to 720p. |
| Save GIFs as GIF files | X keeps GIFs as MP4 video. This turns them back into looping GIFs on this device, up to 640 pixels wide or tall. GIF files are much bigger. |
| Show images at original quality | Loads full-size photos in the timeline. They're sharper, and use several times the data. |
| Media layout | A choice control. |
| Filename template | Fields: {handle}, {account}, {authorId}, {tweetId}, {mediaId}, {index}, {total}, {date} (download date), {postDate} (post date), {text}, {ext}. Start with {account}/ to give each account its own folder. |
| Metadata sidecar | Choose one: Off, Text, JSON. |
| Write post details into photos | Puts the author, the post's link and date, and its text inside each JPEG or PNG you save, where photo apps can read them. Other formats are saved as they are. |
| Match visually similar images | Also skips pictures that look the same. Plain images can be mistaken for each other, so this starts off. |
| Duplicate history | Skips files you've already saved. Aviary keeps a fingerprint of each one, never its link. |
| Concurrent downloads | How many files download at once (1 to 6). |
| Download pacing | Choose one: Conservative, Balanced. |
| Export download history | Saves the list of past downloads as JSON and CSV for the dates you pick. Links aren't included. |
| Active media batch |  |

#### Privacy & diagnostics

| Control | What it does |
| --- | --- |
| Local-only mode | Blocks Aria2, crossposting, AI, embedding, version check and broken-feature list requests. Photos and videos still come from X. Turning on a connection turns this off. |
| Refuse X's analytics beacons | Stops the usage and speed reports X sends as you scroll, click and pause, on its old site and its new one. Nothing else is refused, so posts, media and signing in work as usual. |
| Monitor selector health | Checks whether the parts of X that Aviary relies on are still there. |
| Switch profile | A choice control. |
| New profile | Starts empty. Useful for a second account or another archive. |
| Tell me about new versions | Reads Aviary's latest version number from GitHub once a day and shows one message when there's a newer one. No ID, account or settings are sent. Turning this on turns Local-only mode off. |

#### Connections

| Control | What it does |
| --- | --- |
| Aria2 handoff | Sends large downloads to your own Aria2 server. |
| Aria2 endpoint | For example http://localhost:6800 |
| Aria2 RPC secret | Only needed if your server asks for one. |
| Hand off files larger than (MB) | Smaller files save through the browser. When X doesn't say how big a file is, it goes to Aria2. |
| Aria2 active downloads | What your server is downloading right now. |
| Local yt-dlp handoff | Saves higher-quality video through a helper running on this computer. |
| yt-dlp helper endpoint | For example http://127.0.0.1:8787. It has to be on this computer. |
| yt-dlp helper secret | The AVIARY_YTDLP_TOKEN you gave the helper. |
| Bluesky crosspost | Copies what you write on X to Bluesky when you press the button. |
| Bluesky service URL | Default: https://bsky.social |
| Bluesky handle | Without the @, such as you.bsky.social |
| Bluesky app password | Make an app password in Bluesky's settings. Don't use your main one. |
| Mastodon crosspost | Copies what you write on X to Mastodon when you press the button. |
| Mastodon instance | The server your account is on, such as https://mastodon.social. |
| Mastodon access token | A token from Mastodon's development settings with write:statuses, plus write:media to attach files. |
| Mastodon post visibility | Choose one: Public, Unlisted, Followers only, Direct. |
| Attach last download | Adds your most recent Aviary download to the first post. |
| Crosspost as thread | A blank line starts a new post, and each one replies to the last. |
| Use an AI provider | Lets the AI button on posts send prompts to the provider below. |
| AI provider | Choose one: Anthropic Messages API, OpenAI Chat Completions, OpenAI-compatible (Ollama, LM Studio, …). |
| AI endpoint (optional) | Leave this empty to use the provider's own address. Ollama's is http://localhost:11434/v1/chat/completions. |
| AI model | The model's ID, such as claude-sonnet-5-6 or llama3.1:8b. |
| AI API key | Stays in this browser. Aviary only sends it to your provider. A server on this computer may not need one. |
| Largest AI request (KB) | Bigger requests are stopped before they're sent. 0 blocks them all. |
| AI daily limit (KB) | Once a day's requests reach this, Aviary stops until tomorrow. 0 blocks them all. |
| Semantic search | Finds captured posts by what they mean. Their text goes to the embedding service below. |
| Embedding endpoint | The address of an embeddings API in OpenAI's format. |
| Embedding model | The model's ID, such as text-embedding-3-small. |
| Embedding API key | Stays in this browser. Aviary only sends it to your provider. A server on this computer may not need one. |
| Largest record to embed (KB) | Longer records are skipped. 0 blocks every embedding request. |
| Embedding daily limit (KB) | Once a day's records reach this, Aviary stops until tomorrow. 0 blocks every embedding request. |
| Auto-embed every export | After each export, sends new records to the embedding service in the background. Check the address and limits above first. |
| Search by meaning | Describe a post in your own words. Each search sends your phrase to the embedding service. |
| Recent integration errors | The latest failed requests, from your action log. |

#### Backup & reset

| Control | What it does |
| --- | --- |
| Import settings (JSON) | Paste a settings file exported from Aviary, then choose Import. Redacted credentials keep the values already saved here. |
| Include raw responses in backups | X's raw responses take the most room. Turn this off when a backup is too big. The posts in them are still backed up. |
| Remind me to back up | Shows one message when 30 days have passed and 50 or more items aren't in a backup. |
| Choose a library backup | Pick a backup file. Aviary checks it and shows what would change before anything is restored. |
| Keep a local action log | Records downloads, exports and settings changes on this device, so you can check what Aviary did. Turn it off and new entries stop. Old ones stay until you clear them. |

#### Delete X activity

| Control | What it does |
| --- | --- |
| Check again | Check again reads your posts and replies and lists any that came back. |
| What to delete | Selected activity is removed in this order: bookmarks, likes, reposts, replies, posts. |
| Speed | Choose one: Careful, Balanced, Brisk. |
| Actions per batch | Pauses after this many matches. Use 0 for no limit. Resume starts a fresh batch. |
| Advanced options | Save local copies before deleting, keep selected posts, or adjust speed and batch size. |
| Text rule | Choose one: Only delete items that match, Keep items that match. |
| Run | Sign in to X before running. |

#### Quick setup

| Control | What it does |
| --- | --- |
| Language | A choice control. |
| Common tasks |  |

<!-- settings-reference:end -->

## How do I save an adaptive video at the best available quality?

Direct progressive MP4 is Aviary's default and needs no extra process. If a post also exposes an
observed adaptive manifest, enable **Local yt-dlp handoff**, run `npm run yt-dlp:helper` with a
shared `AVIARY_YTDLP_TOKEN`, and enter the loopback endpoint and secret in Integrations. The post
action then offers **Send to yt-dlp** and **Copy yt-dlp command**. Only the observed manifest,
filename, and format policy leave the page. Cookies, bearer tokens, and the X post URL stay out of
the helper request.
