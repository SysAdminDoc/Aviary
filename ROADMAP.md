# Aviary ROADMAP

Version: `1.54.3`

Date: 2026-12-21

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
- `F132` (ad labels in more languages): X publishes its own translations, so no live captures are needed. Replaced by `F466`.
- `F374` (ad request matcher): X's code sends signed-in requests to `x.com/i/api/…`, which the matcher covers. Only a live check is left.
- Detect X's ad-blocker warning: X's code has a "client events are blocked" state and an ad-blocker notice. See `F465`.
- `F439` (Firefox consent): required for new add-ons since 2025-11-03, not yet for updates to existing ones. Changing the add-on ID leaves every current library behind, see `F473`.
- `F125` (distribution): Greasy Fork's 2 MB limit and OpenUserJS's 1 MB limit rule out the current 3.2 MB script. `awesome-userscripts` accepts one script per pull request.
- `F375` (missing CRX key): Chrome installs packages hosted outside its store only on Linux or through company policy, so releasing without the CRX affects few people.

### P0

- [ ] P0 — F452: Read post text, dates and reply parents from X's new response shape
  Why: Every post captured or mirrored on X's rebuilt client is stored with no text and no date, so it can't be searched or dated. Long posts lose everything past the opening on both clients.
  Evidence: Public samples gave text for 20 of 20 old-client bookmarks and 0 of 22, 0 of 6 and 0 of 35 new-client posts. `src/features/export/thread-capture.ts:66` and `src/features/library/bookmark-capture.ts` read only `legacy`. Twitter Web Exporter's `src/utils/api.ts` reads `details.full_text`, `details.created_at_ms`, `note_tweet`, `reply_to_results` and `quoted_tweet_results`.
  Touches: one shared post reader used by `thread-capture.ts`, `bookmark-capture.ts` and `media-metadata.ts`; `tests/` with invented samples of both shapes.
  Acceptance: Old-shape and new-shape samples of the same post give the same text, ISO date, author, parent and media. A post with a 1,000-character `note_tweet` keeps 1,000 characters. A post with no date uses the time in its ID. `retweeted_status_results` is unwrapped to the original author. An empty capture never replaces stored text.
  Complexity: M

- [ ] P0 — F453: Stop saving quoted posts as bookmarks
  Why: The bookmark mirror adds posts the user never bookmarked, and nothing marks them as extra.
  Evidence: A public new-client page of 20 bookmarks produced 22 entries, and the old-client page produced 20. `src/features/library/bookmark-capture.ts:62` skips only `quoted_status` and `quoted_status_result`.
  Touches: `src/features/library/bookmark-capture.ts`, its tests.
  Acceptance: A sample with 20 bookmarks, two of them quoting other posts, stores exactly 20 under both response shapes.
  Complexity: S

- [ ] P0 — F454: Never save over a library that couldn't be read
  Why: One failed message to the extension background can erase saved posts, notes and captures, sometimes with no click at all.
  Evidence: Script against the real modules: 200 saved posts became 1 after one failed read, one save and a reload, and 500 captured posts became 0 with no action. `src/platform/durable-storage.ts` returns defaults after a failure and never retries, `src/platform/storage-lock.ts` saves the changed default, and `src/features/export/jobs.ts:95` saves during load.
  Touches: `src/platform/durable-storage.ts`, `src/platform/storage-lock.ts`, `src/extension/durable-storage-api.ts`, `src/features/core/library-backup.ts`, `tests/durable-storage.test.mjs`.
  Acceptance: With 200 stored entries, failing one read during an append leaves at least 200 entries after a reload. A failed read rejects the change and shows a save error. The connection is retried, so later saves work without a reload. A backup is refused with a plain reason while the library can't be read. One unreadable pending entry doesn't block the others.
  Complexity: M

- [ ] P0 — F455: Capture the posts X streams into the page
  Why: The first posts on Home, profiles, posts and bookmarks arrive inside the page itself. Capture, downloads and view counts all miss them. This was reported done as `F438` and doesn't work.
  Evidence: `src/page/page-agent.ts` wraps `$R.tsr.push`, but real seroval output assigns by index: 0 entries seen when installed early, 1 when late. Twitter Web Exporter fixed the same fault in `9bbf58a` (`#159`). `src/platform/page-bridge.ts:329` also drops responses that arrive before anything subscribes.
  Touches: `src/page/page-agent.ts`, `src/platform/page-bridge.ts`, `tests/page-agent.test.mjs`, `tests/page-bridge-channel.test.mjs`.
  Acceptance: With output from the real seroval serializer, entries written before and after installation are each delivered once. The test that used `push` uses indexed writes. Up to a fixed number of early responses are held and delivered to the first subscriber, and any overflow is counted. Removing Aviary restores the original object.
  Complexity: M

### P1

- [ ] P1 — F456: Show the failure where a save failed
  Why: Buttons say "Saved locally" when nothing reached the disk, so people find out only when the post is gone.
  Evidence: With every write failing, `BookmarkStore.upsert` resolved and the disk held 0 entries. Errors are swallowed in `src/features/library/bookmarks.ts:471`, `user-notes.ts`, `snapshots.ts` and `src/features/export/jobs.ts:404`.
  Touches: those four stores, `bookmarks-feature.ts`, the archive import summary in `src/features/core/control-center.ts`, tests.
  Acceptance: With writes failing, a save rejects, the post isn't listed as saved, the button returns to its resting label and the existing "That didn't save" message appears. The import summary counts what was stored, not what was read.
  Complexity: S

- [ ] P1 — F457: Import X archives that contain videos and thousands of photos
  Why: X's official archive includes the account's own media, so ordinary archives are refused with only "Archive import failed."
  Evidence: One 26 MB video gave 0 imported posts, and so did 4,200 small photos. `src/features/export/zip-reader.ts:25` applies its limits to every entry, and `src/features/library/archive-import.ts:109` refuses files over 256 MB.
  Touches: `zip-reader.ts`, `archive-import.ts`, `archive-import-jobs.ts`, `src/ui/control-center/sections/snapshots.ts`, `docs/FAQ.md`, tests.
  Acceptance: An archive holding `data/tweets.js`, one 26 MB video and 4,200 photos imports every post without inflating media. Limits apply only to the data files that are read. A refusal states the limit that was reached and the file's size.
  Complexity: M

- [ ] P1 — F458: Keep saved posts that carry the user's own notes
  Why: Mirroring bookmarks silently deletes older saved posts, including ones the user annotated.
  Evidence: After mirroring 5,000 posts, a bookmark with a note and tags was gone. `src/features/library/bookmarks.ts` trims the oldest at 5,000 and spares only cleanup copies. No public page mentions the limit.
  Touches: `bookmarks.ts`, the library section, `docs/FEATURES.md`, tests.
  Acceptance: Entries with a note, tag, folder or reminder are never trimmed. When others are, the library shows how many and why. The docs state every library limit.
  Complexity: S

- [ ] P1 — F459: Mark captures that arrive empty, undated or cut off
  Why: Blank posts were stored for weeks with no sign that X had changed its data, and posts saved from the page stop at "Show more" without saying so.
  Evidence: All 63 new-client sample posts were stored blank and no counter changed. `src/features/media/extract.ts:454` saves the visible text with no check for a "Show more" control.
  Touches: `thread-capture.ts`, `bookmark-capture.ts`, `extract.ts`, export types, the capture health rows, tests.
  Acceptance: The capture status shows how many of the last 100 posts had no text, no date or shortened text. If more than half of 20 or more posts lack text, one notice says X's data may have changed. A shortened save is labelled and is replaced when the full text is seen. Nothing leaves the device.
  Complexity: M

- [ ] P1 — F460: Recognize reposts that hold one article inside another
  Why: Save, media buttons, cleanup and absolute times depend on a post's ID and link, which are lost when articles nest.
  Evidence: `EltonChou/TwitterMediaHarvest#418` and commit `cb4252b`. In a local browser test both possible shapes lost either the ID, link and time or the menu and photo through `postWrapper()` and `ownedBy()` in `src/platform/x-dom-adapter.ts`. X's real shape needs live validation.
  Touches: `src/platform/x-dom-adapter.ts`, `tests/x-dom-adapter.test.mjs`.
  Acceptance: For flat, action-row-inside and action-row-outside samples, the ID, link, time, "reposted by" name, menu and photo all resolve to the reposted post, with one set of Aviary buttons. A signed-in check records which shape X uses.
  Complexity: S

- [ ] P1 — F461: Show when the library was last backed up
  Why: A folder change, **Remove** in Firefox or a storage fault can cost everything, and nothing tells people their backup is old or missing.
  Evidence: No code in `src/` stores a backup time. `src/features/core/library-backup.ts:41` refuses backups over 100 MB, and raw responses count toward that.
  Touches: `library-backup.ts`, `src/features/core/control-center.ts`, the Backup section, first-run notice, tests.
  Acceptance: Backup shows the date of the last one and how many items were added since. A single quiet reminder appears after 30 days with at least 50 new items and can be turned off. Raw responses can be left out, and the size limit message says so.
  Complexity: M

- [ ] P1 — F462: Show view counts on the timeline again
  Why: X removed them in December 2026 and people want them back. Control Panel for Twitter's maintainer has declined to restore them (`#1021`).
  Evidence: All 35 posts in a public new-client Home sample still include `views.count`. At least 12 projects to restore them were created from 2026-12-14 to 2026-12-21, including `liyupi/yupi-x-helper` and `xiangningzz/x-views-restore`. Aviary can only hide counts.
  Touches: the shared post reader from `F452`, a new layout feature, `src/platform/settings.ts`, the Page cleanup section, nine translations, tests.
  Acceptance: Off by default. When on, each post shows its count beside X's actions with an accessible name, using only responses X already requested. Posts with no known count show nothing. "Hide view counts" takes priority. Turning it off removes every trace. Depends on `F452` and `F455`.
  Complexity: M

- [ ] P1 — F463: Bring back the browser's right-click menu on photos and videos
  Why: X now opens its own menu on media, so "Download media with Aviary" and the browser's Save image can't be reached.
  Evidence: `insin/control-panel-for-twitter#962` (7 reactions), fixed there in v4.99. `src/features/media/media-buttons.ts:426` records the clicked photo but doesn't stop X's menu. A tester noted that X Chat's own menu must be left alone.
  Touches: `media-buttons.ts`, settings and its normalizer, the Media section, nine translations, tests.
  Acceptance: With the setting on, right-clicking a post's photo or video opens the browser menu with Aviary's item. Right-clicking elsewhere, including X Chat, is unchanged. Checked on the signed-in new client.
  Complexity: S

- [ ] P1 — F464: Clean the address X's Copy link puts on the clipboard
  Why: "Clean tracking from links" says a copied link is the plain address, and X's share menu still adds a tracking token.
  Evidence: `insin/control-panel-for-twitter#963` (12 reactions), fixed there in v4.99. `src/features/library/clean-share-links.ts` changes links on the page only, and its list has no `a` parameter for X addresses.
  Touches: `clean-share-links.ts`, `src/page/page-agent.ts`, tests.
  Acceptance: With the setting on, Copy link on a post puts `https://x.com/<handle>/status/<id>` on the clipboard. Other copied text is never changed. `a` is removed only from X addresses.
  Complexity: M

- [ ] P1 — F465: Make "Refuse X's analytics beacons" work on the new client without breaking X
  Why: The setting promises to stop tracking pings, and X's main ones now use addresses it doesn't match.
  Evidence: X's public code sends client events to `/1.1/flow/timeline.json` and performance logs to `/1.1/graphql/viewer_context.json`. `TELEMETRY_PATTERNS` in `src/page/page-agent.ts` covers neither. uBlock Origin's rule for the first broke x.com (`uBlockOrigin/uAssets#34405`), and its current list covers only the second. X's code also tracks when client events are blocked and contains an ad-blocker notice.
  Touches: `page-agent.ts`, `docs/FAQ.md`, `docs/FEATURES.md`, the privacy section, nine translations, tests.
  Acceptance: POST requests to both addresses get an empty success answer through fetch, XHR and beacons, and GET requests pass. The timeline, search and posting work with the setting on in a signed-in session. If X's ad-blocker notice appears, Aviary says which setting is the likely cause and offers to turn it off. Until that session passes, the setting's text states what it covers.
  Complexity: M

- [ ] P1 — F466: Match ads using X's own wording
  Why: In six of the nine languages Aviary says it covers, X's exact ad, promoted or partnership label isn't in the list, so ads can stay visible.
  Evidence: X's published translations use "Publicités" (French), "الإعلان" (Arabic), "프로모션 중" (Korean), "מקוּדם" (Hebrew), "Gesponserte Partnerschaft" (German) and "有料パートナーシップ" (Japanese). `AD_LABELS` in `ad-protection.ts` needs an exact match and has none of these.
  Touches: `ad-protection.ts`, the covered-language list, the ad test samples.
  Acceptance: For each covered language, X's strings for Ad, Promoted and Paid partnership are matched and existing labels stay. Languages whose three strings are taken from X's catalogs are added to the covered list. Ordinary sentences containing those words don't match.
  Complexity: S

- [ ] P1 — F467: Write Obsidian exports Obsidian can read
  Why: The file has invalid properties, and only the first post in it could have any, so tags and fields don't work.
  Evidence: `src/features/export/external-targets.ts:61` writes `tags: [#aviary, #x/alice]`, which two YAML parsers reject. All posts go into one file, and Obsidian reads properties only at the top of a file. `tests/search-and-export-data.test.mjs:244` and `:268` expect the invalid form.
  Touches: `external-targets.ts`, `zip-store.ts` use, those two tests, `docs/FEATURES.md`.
  Acceptance: Exporting two posts gives a ZIP with two notes. Each note's properties parse as YAML, `tags` is a list without `#`, and author, post date and link are present. File names are unique and valid on Windows.
  Complexity: S

- [ ] P1 — F468: Put the post's date and context in every export
  Why: Spreadsheets show only when a post was captured, so an imported 2009 archive looks as if it was written today.
  Evidence: The CSV headers in `src/features/export/formatters.ts` and columns in `xlsx.ts:12` have no post date, author ID, reply parent, quote, poll or alt text. Page capture drops the date that `extractTweet` returns (`collector.ts:106`).
  Touches: `collector.ts`, `formatters.ts`, `xlsx.ts`, `static-archive.ts`, `document-format.ts`, tests.
  Acceptance: A post from 2019 shows its 2019 date in CSV, XLSX, HTML and Markdown. New columns come after the current ones. Quotes, polls, community notes and alt text appear in HTML, Markdown and the static site.
  Complexity: M

- [ ] P1 — F469: Download the original photo when the page shows WebP
  Why: A photo shown as WebP can be saved as a smaller, re-encoded copy while labelled the original.
  Evidence: For one public photo, `format=webp&name=orig` returned 404, `format=webp&name=4096x4096` returned 74,674 bytes, and `format=jpg&name=orig` returned 119,833. X says post photos are now requested as WebP. `normalizeImageUrl` in `src/features/media/urls.ts` keeps the page's format, and `tests/media.test.mjs:28` expects that.
  Touches: `urls.ts`, `downloader.ts`, `inline-original-images.ts`, tests.
  Acceptance: For a WebP page address, the first request uses the format in the captured media address, or jpg and then png when that's unknown. A saved fallback is never labelled as the original.
  Complexity: S

- [ ] P1 — F471: Let the AI buttons work with a local server that has no key
  Why: Ollama and LM Studio don't need a key by default, and Aviary refuses to call them until something is typed in the field.
  Evidence: Checks in `src/features/integrations/ai-provider.ts:70`, `src/features/ai/command-menu.ts:225` and `src/features/integrations/semantic-search.ts:98`. Ollama also accepts requests only from allowed addresses, set with `OLLAMA_ORIGINS`, and Aviary's request comes from `https://x.com`. Neither fact is in Aviary's docs.
  Touches: those three files, the Connections section, `docs/FAQ.md`, nine translations, tests.
  Acceptance: With the "OpenAI-compatible" provider, a local address and an empty key, a request is sent without an authorization header. Hosted providers still require a key. A refused local connection explains the origin setting. The FAQ has steps for both programs.
  Complexity: S

- [ ] P1 — F472: Say when an AI answer was cut off or a model is gone
  Why: Current models think first and can use the whole limit, so people pay for an empty answer and are told to try again. A retired model reports a wrong address.
  Evidence: `ai-provider.ts:131` and `:178` stop at 1,024 tokens and never read the stop reason. Anthropic says thinking counts toward `max_tokens`. OpenAI retires `gpt-4o`, `gpt-4o-mini`, `gpt-4.1` and `gpt-4.1-mini` on 2027-01-14.
  Touches: `ai-provider.ts`, `command-menu.ts`, `src/features/integrations/service-error.ts`, nine translations, tests.
  Acceptance: The limit leaves room for thinking. An answer stopped by the limit is shown with a note, or named as the cause when it's empty. A missing model says to pick another model and links to that field.
  Complexity: S

### P2

- [ ] P2 — F470: Recognize ads from the mark in X's own response
  Why: Label matching depends on language and runs after the post is drawn. X's code watches for promoted posts that shrink, so late hiding is also the more visible kind.
  Evidence: A public Home sample marks 7 of 35 posts with `promotedMetadata`, and Aviary already receives that response. X's code has switches named `responsive_web_extension_compatibility_scribe` (on) and `…_size_threshold` (50). Whether Aviary's hiding is noticed needs live validation.
  Touches: `page-agent.ts` metadata, `ad-protection.ts`, the early hide styles, tests.
  Acceptance: A post marked in the response is hidden in any interface language and before it's first drawn when the response came first. Posts with no mark are unaffected. X's response is never changed.
  Complexity: M

- [ ] P2 — F473: Protect the library when an install's identity changes
  Why: Extracting an update to a new folder, switching build types or changing the Firefox add-on ID opens an empty library that looks like data loss.
  Evidence: `src/extension/manifest.chrome.json` has no `key`, and the ZIP name includes the version. A small Firefox 162 test add-on kept its data across restarts with a fixed ID and lost it after **Remove**.
  Touches: `src/features/core/first-run.ts`, `docs/INSTALL.md`, both manifests when the ID is decided, tests.
  Acceptance: First run with an empty library offers "Restore a backup" and explains where an older library may be. Any release that changes an ID is preceded by one that asks people to back up. Depends on `F125` for the Firefox ID.
  Complexity: S

- [ ] P2 — F474: Tell people using a ZIP that a new version is out
  Why: Unpacked extensions never update, so people stay on a build that no longer works with X.
  Evidence: Neither manifest has an update address. `dist/aviary.meta.js` is 924 bytes and is served from GitHub. Twitter UI Customizer compares its version with GitHub's latest release.
  Touches: `src/entrypoints/extension-background.ts`, network policy, `docs/PRIVACY.md`, the About section, settings, nine translations, tests.
  Acceptance: At most one check a day, with no identifier sent. It's described in the privacy page, can be switched off, and is off in Local-only mode. A newer version shows one notice with a link. The userscript doesn't check.
  Complexity: M

- [ ] P2 — F475: Wait before adopting new npm packages
  Why: The project takes packages the day they're published, which is when poisoned ones do their damage.
  Evidence: GitHub's 2026-08-04 malware advisories covered `flat-cache` 6.1.24, `file-entry-cache` 11.1.6 and `cacheable` 2.5.1. Aviary's lockfile holds the version just before each. There's no `.npmrc`.
  Touches: `.npmrc`, the setup steps in `README.md`, the release checklist.
  Acceptance: `.npmrc` sets `min-release-age` and `ignore-scripts=true`. A clean `npm ci`, build and unit run pass with it. The release steps include `npm audit signatures`.
  Complexity: S

- [ ] P2 — F476: Run yt-dlp without the user's personal settings
  Why: A personal yt-dlp config can switch on an external downloader that older versions run unsafely.
  Evidence: `GHSA-vx4q-3cr2-7cg2` affects versions before 2026.6.9. `tools/yt-dlp-helper.mjs` starts yt-dlp without `--ignore-config` and accepts any version.
  Touches: `tools/yt-dlp-helper.mjs`, its tests, `docs/INSTALL.md`.
  Acceptance: Every run passes `--ignore-config`. The helper reports the installed version, and Aviary shows an update message below 2026.6.9.
  Complexity: S

- [ ] P2 — F477: Save new captures without rewriting all of them
  Why: Each new post rewrites the whole capture store, and a large one can pass the browser's message limit and start the failure in `F454`.
  Evidence: 4.6 MiB written per capture at 10,000 posts and 23.3 MiB at 50,000. Chrome's message limit is 64 MiB. `core/control-center.ts:1916` and `library/archive-import.ts:246` also overflow the call stack above roughly 120,000 items in Node.
  Touches: `src/features/export/jobs.ts`, `durable-storage.ts`, those two lines, a migration, tests.
  Acceptance: Adding one post to 50,000 writes less than 1 MiB. Existing stores migrate once and survive an interruption. Importing and searching 150,000 records doesn't throw.
  Complexity: L

- [ ] P2 — F478: Confirm the saved copy is on disk before cleanup deletes a post
  Why: A power cut just after the save could lose the only copy of something already deleted on X.
  Evidence: No storage call in `src/` asks for strict durability, and cleanup deletes right after the save resolves. How likely a loss is remains an assumption.
  Touches: `src/platform/durable-storage.ts`, the cleanup save path, tests.
  Acceptance: The save before a deletion uses strict durability and the deletion waits for it. Other writes are unchanged.
  Complexity: S

- [ ] P2 — F479: Stop a second copy of Aviary from running on the same page
  Why: With the userscript and an extension both on, each keeps its own library and they fight over the same buttons.
  Evidence: The guard in `src/main.ts` is a variable that the other build can't see, and the second panel removes the first (`src/ui/control-center.ts:788`). Needs live validation.
  Touches: `src/main.ts`, first-run notice, `docs/INSTALL.md`, tests.
  Acceptance: The second build to start stops before changing the page and shows one notice naming the build that's running. After the first is turned off, a reload starts the other.
  Complexity: S

- [ ] P2 — F480: Let people pinch to zoom on X
  Why: X blocks zooming, which leaves people with low vision unable to enlarge posts on touch screens.
  Evidence: x.com's page sets `maximum-scale=1,user-scalable=0`. WCAG 2.2 criterion 1.4.4 asks for text to reach 200 percent. Nothing in `src/` touches it.
  Touches: a small layout feature, settings, the Accessibility rows, nine translations, tests.
  Acceptance: With the setting on, the page's zoom limits are removed and stay removed after moving between pages. Turning it off restores X's original value.
  Complexity: S

- [ ] P2 — F481: Fix links, alt text and limits when crossposting
  Why: Links in Bluesky posts aren't clickable, alt text is dropped, and allowed sizes don't match either service.
  Evidence: `src/features/integrations/crosspost.ts` sends no `facets`, sends empty alt text (`:312`, `:320`) and allows 10 MB photos. Bluesky's schema stops at 2,000,000 bytes, and its video limit rose to 300 MB on 2026-08-11. Mastodon is fixed at 500 characters, while infosec.exchange allows 11,000. `/api/v1/media` is deprecated.
  Touches: `crosspost.ts`, its tests.
  Acceptance: Links, mentions and hashtags carry correct byte ranges, including after emoji. Alt text is passed on when known. A photo over the limit is resized or refused before upload with the limit named. Mastodon's limits come from the server.
  Complexity: M

- [ ] P2 — F482: Translate a post on the device
  Why: Translating needs a paid key today, and people object to X's automatic Grok translations.
  Evidence: Chrome's Translator API has worked on desktop since version 138 and runs on the device. `insin/control-panel-for-twitter#869` has 7 reactions. Whether it works from Aviary on x.com needs live validation.
  Touches: `src/features/ai/command-menu.ts`, the Connections section, nine translations, tests.
  Acceptance: Where the browser supports it, Translate works with no key and sends nothing. The first use says a language pack will download. Other browsers keep today's behavior.
  Complexity: M

### P3

- [ ] P3 — F483: Choose how search results and replies are sorted
  Why: X opens search on Top and replies on its own ranking, and people who want newest first must change it every time.
  Evidence: `insin/control-panel-for-twitter#1028` asks for Latest search by default. `ZACOOPER5G/x-reply-sorter` exists only for reply order. Nothing in `src/` handles either.
  Touches: a layout feature, settings, the Page cleanup section, nine translations, tests.
  Acceptance: Two settings, both off by default. A new search opens on Latest, and choosing Top afterwards is respected. Opening a post uses the chosen reply order. Aviary makes no request of its own.
  Complexity: S

- [ ] P3 — F484: Hide or dim posts X marks "Made with AI"
  Why: Aviary filters paid partnerships but has no rule for AI-made media.
  Evidence: `insin/control-panel-for-twitter#875` (4 reactions). The label's look on the new client needs live validation.
  Touches: `src/features/filtering/predicates.ts`, the rules reference, the Content filters section, nine translations, tests.
  Acceptance: A rule matches posts X has marked and never guesses from the text or image. It works in hide and dim modes.
  Complexity: S

- [ ] P3 — F485: Show the original text instead of Grok's translation
  Why: X translates posts automatically, and its own off switch is hard to find.
  Evidence: `insin/control-panel-for-twitter#869`, where the maintainer notes that the original is already loaded behind "Show original". The control's markup needs live validation.
  Touches: a layout feature modelled on `auto-expand-posts.ts`, settings, nine translations, tests.
  Acceptance: With the setting on, translated posts show the original through X's own control. Choosing the translation on one post is respected.
  Complexity: M

- [ ] P3 — F486: Open a profile's Media tab on photos
  Why: X opens it on videos, and people who follow artists and photographers want photos.
  Evidence: `insin/control-panel-for-twitter#942` (8 reactions).
  Touches: a layout feature, settings, nine translations, tests.
  Acceptance: Opening Media from a profile selects Photos through X's own control. Choosing Videos afterwards is respected until the next profile.
  Complexity: S

- [ ] P3 — F487: Offer Aviary in Traditional Chinese
  Why: Readers who use X in Traditional Chinese get English or Simplified text.
  Evidence: `insin/control-panel-for-twitter#1024` (3 comments). X publishes a Traditional Chinese catalog, and Aviary has `zh-CN` only.
  Touches: `src/platform/i18n-catalog.ts`, `i18n-locales.ts`, language settings, size budgets, tests.
  Acceptance: Every string has a `zh-TW` translation. Browsers and X pages set to `zh-TW` or `zh-HK` select it. The bundles stay within their size limits.
  Complexity: M

- [ ] P3 — F488: Save GIFs as GIF files
  Why: X stores GIFs as MP4, which many chat apps and forums won't show as an image.
  Evidence: `nyaadesu/x-giffer` exists only for this. Demand beyond that is an assumption.
  Touches: `src/features/media/downloader.ts`, the Media section, nine translations, tests.
  Acceptance: An option saves an animated GIF post as a looping `.gif`, converted on the device without freezing the page. MP4 stays the default. A clip too large to convert says so and saves the MP4.
  Complexity: M
