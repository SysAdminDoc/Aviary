# Research — Aviary
Date: 2026-12-22 — replaces all prior research.

Confidence labels: **Verified** means the code was run or read here and any outside source was opened. **Likely** means one link in the chain is inferred. **Assumption** has no direct evidence. **Needs live validation** means it still has to be seen on a signed-in x.com page. Nothing in this pass was run on a signed-in session.

## Executive Summary

Aviary v1.54.3 is a local-first X enhancer built from one TypeScript source into a readable userscript and Chromium and Firefox extensions. Its strongest side is breadth without a backend: media downloads, a searchable local library, archive import, reversible reading controls and careful account cleanup, with no account, no tracking and no runtime dependencies. Its weakest side today is that the library, the part people trust most, can lose or blank data without saying so. X is moving signed-in users to a rebuilt web client one country at a time (announced 2026-11-04), its responses keep post text and dates under new names, and Aviary's capture stores those posts empty. Separately, one failed storage read in an extension build can lead to the whole library being overwritten. The best direction for the next release is to make capture and storage trustworthy on both X clients, then restore the promises X's changes broke (view counts, right-click download, clean copied links, ad labels), and only then add features.

Top opportunities, in order:

1. **Read posts in X's new response shape (F452, F453).** Text and dates come out empty for every post in the new-client samples tested, and quoted posts are saved as bookmarks. Verified.
2. **Never save over a library that couldn't be read (F454).** One failed read turned 200 saved posts into 1 after a reload. Verified by script, extension builds.
3. **Capture the first page X streams into the document (F455).** The observer shipped as F438 listens for a call X's stream never makes. Verified by script.
4. **Say when a save or an import fails (F456, F457, F458, F459).** Failed writes show "Saved locally", and ordinary X archives with video are refused. Verified.
5. **Bring view counts back from data X already sends (F462).** X dropped them from the timeline in mid-December 2026, and at least 12 small projects appeared within about a week to restore them. Verified demand.
6. **Repair three controls X's rebuild broke (F463, F464, F465).** The right-click download, "Clean tracking from links" and the analytics switch. Verified in code, live check owed.
7. **Match X's own ad wording (F466).** X publishes its translations, and Aviary's labels miss the exact string in six of its nine languages. Verified.
8. **Make backups visible (F461).** Nothing shows when the library was last backed up, and backups fail above 100 MB. Verified.
9. **Write exports people can use elsewhere (F467, F468).** The Obsidian file has invalid properties, and spreadsheets leave out the post's date. Verified.
10. **Tell ZIP users a new version exists (F474).** Unpacked copies never update, and v1.54.0 predates X's rebuilt client. Verified.

## Product Map

- **Core workflows**
  - Read with less noise: themes, layout width, page cleanup, hide or dim rules, seen posts, reading position, Catch up.
  - Save media: photo and video buttons, filename templates, a queue with history, a profile gallery, an optional local yt-dlp helper.
  - Keep a local library: saved posts with notes, tags and folders, mirrored bookmarks, page and response capture, X archive import, text and optional meaning-based search, and more than ten export formats.
  - Clean up an account through X's own buttons, saving a local copy first.
- **User personas** (Likely, from the shipped presets): daily readers, media archivists, writers, researchers who need records they can check, and people clearing old account history.
- **Platforms and distribution:** Chromium 111 and later, Firefox 153 and later, and userscript managers. GitHub releases only, as ZIP, CRX and userscript. No store listing. v1.54.0 (2026-09-23) is still the newest release, and only the userscript updates itself.
- **Key integrations and data flows:** a page-world script passively watches responses X already requested and hands bounded copies to the extension. The library lives in extension IndexedDB or the userscript manager's storage. aria2, yt-dlp, Bluesky, Mastodon and AI providers are off until the user sets them up.

## Competitive Landscape

Stars, versions and dates were read on 2026-12-22 and are in US Eastern time.

**Control Panel for Twitter** (2,748 stars, v4.99.9, 2026-12-16)
- Does well: the fastest repairs for X's new client, with release notes that separate new-client fixes from the rest. Its notes also say `https://x.com/i/xweb` opens the new client for people who don't have it yet, which gives Aviary a way to test.
- Learn from: restoring the browser's right-click menu on media (#962), cleaning X's Copy link (#963), hiding posts marked "Made with AI" (#875), and default search order (#1028, F483).
- Avoid: rewriting X's requests, a paid split for core filters, one-click blocking and age-check bypasses.

**Twitter Web Exporter** (2,875 stars, v1.4.3, 2026-08-31)
- Does well: passive export. Its unreleased December 2026 code already reads the new response shape and X's page stream.
- Learn from: intercepting indexed writes on the stream (`9bbf58a`), and falling back to the time inside a post's ID when a date is missing.
- Avoid: leaving the repair unreleased while users hit the problem (#159).

**TwitterMediaHarvest** (1,343 stars, v4.5.15, 2026-12-18)
- Does well: file naming, and quick support for renamed response keys (`6f2db6a`).
- Learn from: handling articles that X swaps inside rows that stay mounted (`cb4252b`).
- Avoid: assuming a row's content is final once it mounts. Its button vanished on reposts until v4.5.15 (#418).

**OldTwitter** (2,786 stars, v1.9.14, 2026-12-19)
- Does well: a complete older look, which shows lasting demand for the old layout.
- Learn from: how much people value a familiar layout.
- Avoid: replacing X's client with direct API calls. Its suspension thread (#1222) has 153 comments. The cause is disputed there, so treat it as a risk, not proof.

**OldTweetDeck** (2,465 stars, v4.4.1, 2026-10-28)
- Does well: columns for people who follow many feeds at once.
- Learn from: nothing Aviary should copy now.
- Avoid: polling. Users report repeated account checks (#584).

**Minimal Theme for Twitter** (1,009 stars, last push 2026-11-26)
- Does well: a short list of plain switches.
- Learn from: how few choices most readers need.
- Avoid: going quiet while X changes underneath.

**Cyd** (256 stars, v1.2.5, 2026-12-21)
- Does well: guided deletion with progress people can follow.
- Learn from: its reports of cleanup stopping early on the new client (#767), as a warning for account cleanup.
- Avoid: running with no visible sign that zero items were handled.

**BetterX** (Greasy Fork 588748, v4.5.0, 2026-12-21)
- Does well: ported to the new timeline, post, profile and media layouts within days.
- Learn from: how quickly one script covered every surface.
- Avoid: its age-check bypass.

**View-count tools** (yupi-x-helper, x-views-restore, viewback and at least nine others, created 2026-12-14 to 2026-12-21)
- Do well: one job, no extra requests, using the count X still sends.
- Learn from: reading `views.count` from responses already on the page.
- Avoid: relying on a feature switch that X can remove, and "views per hour" scores that add pressure.
- The opening: Control Panel's maintainer has said they won't restore the counts (#1021), so the largest similar project leaves this to others.

**Obsidian bookmark exporters** (MarkHarbor, 5 stars; x-bookmarks-obsidian-importer, 0 stars)
- Do well: one note per post with properties Obsidian can read.
- Learn from: the one-note-per-post layout.
- Avoid: nothing notable. Both are small.

**Dewey and Tweetsmash** (paid)
- Do well: automatic sync and simple exports. Dewey charges $10 a month, $250 for life or $50 for 48 hours of exports. A competitor's page lists Tweetsmash at $84 to $99 a year and $49 for an export pass.
- Learn from: people pay just to get their bookmarks out, so a blank capture is costly.
- Avoid: cloud storage of private reading history.

**Reddit Enhancement Suite and X to Karakeep** (adjacent)
- Do well: Reddit Enhancement Suite documents one-button backup and restore. X to Karakeep syncs saved posts to a self-hosted server every 15 minutes.
- Learn from: backup as a named, visible feature.
- Avoid: a permanent background sync to another server as a default.

## Reported Issues

Aviary's own tracker has never had an issue or pull request, open or closed, as of 2026-12-22. The reports below come from similar projects and describe the same causes in Aviary's code.

| Report | Signal | Aviary today | Item |
|---|---|---|---|
| Twitter Web Exporter #159, no data on the new client | 7 comments, open | Same cause in the page observer | F455 |
| Control Panel #963, tracking in copied links | 12 reactions, closed | X's Copy link isn't cleaned | F464 |
| Control Panel #962, browser right-click menu gone | 7 reactions, closed | "Download media with Aviary" can't be reached | F463 |
| Control Panel #1021 and #1034, view counts missing | 2 reactions on the first, second filed 2026-12-22 | Aviary can only hide counts | F462 |
| Control Panel #869, Grok translates automatically | 7 reactions, open | No control | F482, F485 |
| Control Panel #875, hide "Made with AI" | 4 reactions, open | Paid partnerships only | F484 |
| Control Panel #942, profile Media opens on videos | 8 reactions, open | No control | F486 |
| TwitterMediaHarvest #418, button disappears | 3 comments, open | Likely the same nested-article problem | F460 |
| uBlock Origin #34405, blocking analytics broke X | 3 reactions, closed | A trap for any repair of the analytics switch | F465 |

## Security, Privacy, and Reliability

**Bugs, verified by running Aviary's own code**

- `src/platform/durable-storage.ts` and `src/platform/storage-lock.ts`: after one failed read, a tab returns empty defaults for the rest of its life. The next save writes "empty plus one", and the next page load copies that over the real library. Captured posts can be lost with no click, because loading checkpoints also saves them (`src/features/export/jobs.ts:95`). A backup made in that state is empty and reports success. (F454)
- `src/features/export/thread-capture.ts:66` and `src/features/library/bookmark-capture.ts`: new-client posts have text in `details.full_text` and dates in `details.created_at_ms`. Public samples gave text for 20 of 20 bookmarks from the old client and 0 of 22, 0 of 6 and 0 of 35 posts from the new one. `note_tweet` is never read, so long posts keep only their opening. (F452)
- `src/features/library/bookmark-capture.ts:62`: only the old names for quoted posts are skipped, so 20 real bookmarks became 22 entries. (F453)
- `src/page/page-agent.ts`: the stream observer wraps `push`, but X's stream assigns entries by number. With real stream output it saw 0 entries when installed early, which is the normal case. Its test uses `push`, so it passes. (F455)
- `src/platform/page-bridge.ts:329`: responses that arrive before the capture feature subscribes are dropped and not counted. (F455)
- `src/features/library/bookmarks.ts:471`, `user-notes.ts`, `snapshots.ts` and `src/features/export/jobs.ts:404`: write errors are swallowed, so the button says "Saved locally" with nothing on disk. (F456)
- `src/features/export/zip-reader.ts:25`: limits of 4,096 entries, 25 MB per entry and 100 MB in total apply to photos and videos that the import never reads. One 26 MB video blocks the whole archive. (F457)
- `src/features/library/bookmarks.ts`: at 5,000 saved posts the oldest are dropped, including ones with the user's notes and tags. (F458)
- `src/features/media/urls.ts`: the page's WebP format is kept when asking for the original photo. X's image server answers 404 for that and the fallback is a smaller, re-encoded copy. One public photo was 119,833 bytes as the original and 74,674 as the fallback. (F469)
- `src/features/export/external-targets.ts:61`: Obsidian properties contain `[#aviary, …]`, which isn't valid YAML. (F467)
- `src/features/integrations/ai-provider.ts`: local servers are refused without a key, answers stop at 1,024 tokens with no explanation, and a retired model is reported as a wrong address. (F471, F472)
- `src/features/integrations/crosspost.ts`: Bluesky links aren't clickable, alt text is empty, and the photo limit is five times what Bluesky accepts. (F481)
- Ad hiding waits for a label in the page's language, although X's response already marks promoted posts: 7 of 35 in a public sample. (F466, F470)

**Privacy promises that no longer hold**

- "Refuse X's analytics beacons" matches only `/jot/` paths and `analytics.twitter.com`. X's current bundle sends client events to `/1.1/flow/timeline.json` and performance logs to `/1.1/graphql/viewer_context.json`. Blocking carelessly is risky: uBlock Origin's September 2026 rule for the first address broke x.com and had to be narrowed (#34405). X's code also keeps a "client events are blocked" state and ships an ad-blocker notice, so any repair needs the notice handled with it. The link between the two is Likely. (F465)
- "Clean tracking from links" rewrites links on the page but not the address X's own Copy link puts on the clipboard. (F464)

**Supply chain**

- On 2026-08-04 GitHub published malware advisories for eight npm packages in the cache family that ESLint uses. Aviary's lockfile isn't in any affected range, but flat-cache, file-entry-cache and cacheable are each one patch below the bad version. All are development tools and never ship. There's no `.npmrc` with an age limit or a block on install scripts. (F475)
- GHSA-vx4q-3cr2-7cg2 (yt-dlp before 2026.6.9) allows code execution through manifest downloads that use aria2c. The local helper passes manifests without `--ignore-config` and accepts any version. It takes only video.twimg.com addresses, so practical risk is low. (F476)

**Recovery and rollback needs**

- No last-backup time, no reminder, and a 100 MB ceiling that includes raw responses. (F461)
- An unpacked Chrome extension without a manifest `key` gets its identity from its folder, so a new folder opens an empty library. Firefox keeps a temporary add-on's data across restarts when the ID is fixed, but **Remove** erases it, and changing the ID leaves the old library behind. (F473)
- Cleanup saves a post and then deletes it on X without asking the browser for a flushed write. (F478)

## Architecture Assessment

- **Three separate post readers.** Thread capture, bookmark capture and media details each parse X's responses alone, and past fixes for X's changes had to be repeated in each. One shared reader with old-client and new-client samples would stop repeat misses. (F452)
- **One value per store.** Every new capture rewrites the full capture store: 4.6 MiB at 10,000 posts and 23.3 MiB at 50,000. Browser messages stop at 64 MiB, which can turn a large library into the failed-read case above. (F477)
- **Spread calls on large lists.** `core/control-center.ts:1916` and `library/archive-import.ts:246` overflow the call stack above roughly 120,000 items in Node. (F477)
- **Nested reposts.** `postWrapper()` and `ownedBy()` in `src/platform/x-dom-adapter.ts` assume one article per post. In a local test, both possible nested shapes lost either the post ID, link and time, or the menu and photo. Which shape X uses needs live validation. (F460)
- **Test gaps:** no test uses `note_tweet`, the new response fields, indexed stream writes, an outage followed by a read-change-write, or an archive with a large video. Obsidian tests assert the invalid output.
- **Documentation gaps:** no public page names the archive limits, the 5,000-post cap, or how to let a local AI server accept requests from x.com. Running the userscript and an extension together is not mentioned. (F457, F458, F471, F479)
- **Most-changed files** in the last 200 commits: the translation catalog (55), `src/ui/control-center.ts` (48) and `src/features/core/control-center.ts` (33). Splitting the last two further would cost more than it returns now, so no item is proposed.

**Category coverage**

- Security: F465, F475, F476.
- Accessibility: F480. One web search for screen reader reports about X's new client found nothing, so this area is under-researched rather than clear.
- Languages: F466, F487.
- Observability, kept on the device: F459.
- Testing: acceptance lines on F452 to F457.
- Documentation: F471, F473, F479.
- Distribution and upgrades: F473, F474, plus blocked items F125 and F375.
- Plugin ecosystem: no item. Remote code is refused, and shared rule files already work.
- Everyday viewing and saving: F483, F484, F485, F486, F488. Small requests, each with a report or a single-purpose project behind it.
- Mobile: no item. The narrow layout was rebuilt this week, and Chrome on Android doesn't run extensions.
- Offline use: covered by design.
- Multiple profiles and users: F479 covers two builds at once. Local profiles already exist.
- Migration: F454, F473.

## Rejected Ideas

- **Listing on Greasy Fork or OpenUserJS.** Greasy Fork caps scripts at 2 MB and forbids shrinking code to fit, OpenUserJS caps at 1 MB, and Aviary's script is about 3.2 MB. (greasyfork.org code rules, OpenUserJS `settings.json`)
- **Removing ads from X's responses.** It rewrites X's data and breaks whenever paths change. Aviary only observes. (uBlock Origin #20792)
- **Blocking every `flow` address.** uBlock Origin's rule for one of them broke x.com. (#34405)
- **Views per hour and "viral" scores.** They add the pressure Aviary exists to remove. (x-views-restore)
- **Fetching posts, likes or bookmarks through X's private API.** X's automation rules warn that scripting the site may end in permanent suspension, and OldTweetDeck users report repeated checks. (help.x.com automation rules, OldTweetDeck #584)
- **Age-check bypasses.** They break Aviary's safety policy. (BetterX)
- **One-click or automatic blocking of verified accounts.** Mistaken taps are costly and hard to undo. (Blue Blocker)
- **Cloud sync, hosted search or an AI server for bookmarks.** They need a backend and move private data off the device. (Dewey)
- **OpenAI's Responses API.** The current endpoint works, and the change gives users nothing. (OpenAI reasoning guide)
- **A listing on awesome-web-archiving.** Its rules exclude tools for backing up your own data. (its contribution guide)
- **Shrinking the page script now.** Nobody has measured a delay from it on X. Measure first.

## Sources

**Similar projects**
- https://github.com/insin/control-panel-for-twitter
- https://github.com/insin/control-panel-for-twitter/releases
- https://github.com/insin/control-panel-for-twitter/issues/869
- https://github.com/insin/control-panel-for-twitter/issues/875
- https://github.com/insin/control-panel-for-twitter/issues/904
- https://github.com/insin/control-panel-for-twitter/issues/942
- https://github.com/insin/control-panel-for-twitter/issues/962
- https://github.com/insin/control-panel-for-twitter/issues/963
- https://github.com/insin/control-panel-for-twitter/issues/1021
- https://github.com/insin/control-panel-for-twitter/issues/1024
- https://github.com/insin/control-panel-for-twitter/issues/1028
- https://github.com/insin/control-panel-for-twitter/issues/1034
- https://github.com/prinsss/twitter-web-exporter
- https://github.com/prinsss/twitter-web-exporter/issues/159
- https://github.com/prinsss/twitter-web-exporter/commit/9bbf58a
- https://github.com/prinsss/twitter-web-exporter/blob/HEAD/src/utils/api.ts
- https://github.com/EltonChou/TwitterMediaHarvest
- https://github.com/EltonChou/TwitterMediaHarvest/issues/418
- https://github.com/EltonChou/TwitterMediaHarvest/commit/6f2db6a
- https://github.com/EltonChou/TwitterMediaHarvest/commit/cb4252b
- https://github.com/dimdenGD/OldTwitter/issues/1222
- https://github.com/dimdenGD/OldTweetDeck/issues/584
- https://github.com/typefully/minimal-twitter
- https://github.com/lockdown-systems/cyd/issues/767
- https://github.com/QuantumDeus/x-media-grid-restore/issues/2
- https://github.com/kheina-com/Blue-Blocker
- https://github.com/Ablaze-MIRAI/Twitter-UI-Customizer/blob/main/src/background.ts
- https://github.com/ZACOOPER5G/x-reply-sorter
- https://github.com/nyaadesu/x-giffer
- https://greasyfork.org/en/scripts/588748/versions

**View counts**
- https://github.com/liyupi/yupi-x-helper
- https://github.com/xiangningzz/x-views-restore
- https://github.com/muhammedilyasy/viewback
- https://update.greasyfork.org/scripts/611282.user.js

**Paid and adjacent tools**
- https://getdewey.co/pricing/
- https://bookmark.gallery/blog/best-x-bookmark-managers
- https://redditenhancementsuite.com/privacy/
- https://chromewebstore.google.com/detail/x-to-karakeep/hjgdbhcljhkdojeiiffkegdehhoaoadk
- https://github.com/dososo/markharbor
- https://github.com/jfstgermain/x-bookmarks-obsidian-importer

**X's rebuilt client**
- https://blog.x.com/en/engineering/rebuilding-the-global-town-square-from-scratch
- https://www.theverge.com/tech/1027113/x-says-its-updated-web-app-is-way-faster
- https://abs.twimg.com/x-web/x-web/assets/startup-c36b9a6e0e0bb.js
- https://abs.twimg.com/x-web/x-web/assets/cb8cda17915f1.js
- https://abs.twimg.com/x-web/x-web/assets/messages-logged-in-fr-c3fff5f5d2de8.json
- https://abs.twimg.com/x-web/x-web/assets/messages-logged-in-ar-c4f44b8bc1bc2.json
- https://abs.twimg.com/x-web/x-web/assets/messages-logged-in-zh-tw-cda05307adcfe.json
- https://github.com/alperferitko/better-bookmarks-for-x/tree/HEAD/lib/x/fixtures/new
- https://github.com/HassakuTb/TwitterImageDownloader2/blob/HEAD/knowledges/x-client/x-web-dom.md
- https://github.com/TanStack/router/blob/main/packages/router-core/src/ssr/tsrScript.ts
- https://github.com/lxsmnsyc/seroval/blob/main/packages/seroval/src/core/keys.ts
- https://help.x.com/en/rules-and-policies/x-automation

**Blocking and filter lists**
- https://github.com/uBlockOrigin/uAssets/issues/20792
- https://github.com/uBlockOrigin/uAssets/issues/33072
- https://github.com/uBlockOrigin/uAssets/issues/34405
- https://github.com/uBlockOrigin/uAssets/blob/master/filters/privacy.txt
- https://piunikaweb.com/2026/07/10/x-ad-blocker-warning-browser-users/

**Browser platform and distribution**
- https://developer.chrome.com/docs/ai/translator-api
- https://developer.chrome.com/docs/extensions/develop/concepts/messaging
- https://developer.chrome.com/docs/extensions/how-to/distribute
- https://developer.chrome.com/docs/extensions/how-to/distribute/host-on-linux
- https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/
- https://extensionworkshop.com/documentation/develop/testing-persistent-and-restart-features/
- https://extensionworkshop.com/documentation/manage/updating-your-extension/
- https://greasyfork.org/en/help/code-rules
- https://github.com/OpenUserJS/OpenUserJS.org/blob/master/models/settings.json
- https://github.com/awesome-scripts/awesome-userscripts
- https://github.com/iipc/awesome-web-archiving/blob/main/CONTRIBUTING.md

**Integrations and export formats**
- https://github.com/bluesky-social/atproto/blob/main/packages/api/lexicons/app/bsky/richtext/facet.json
- https://github.com/bluesky-social/atproto/blob/main/packages/api/lexicons/app/bsky/embed/images.json
- https://github.com/bluesky-social/atproto/pull/5373
- https://docs.joinmastodon.org/entities/Instance/
- https://docs.joinmastodon.org/methods/media/
- https://infosec.exchange/api/v2/instance
- https://docs.ollama.com/faq
- https://lmstudio.ai/docs/developer/core/authentication
- https://platform.claude.com/docs/en/build-with-claude/thinking.md
- https://developers.openai.com/api/docs/guides/reasoning.md
- https://developers.openai.com/api/docs/deprecations.md
- https://github.com/obsidianmd/obsidian-help/blob/master/en/Editing%20and%20formatting/Properties.md
- https://github.com/obsidianmd/obsidian-help/blob/master/en/Bases/Layouts/Cards%20view.md

**Security and standards**
- https://github.com/advisories/GHSA-8jxr-wprf-45g8
- https://github.com/advisories/GHSA-qp89-2g43-jg8j
- https://github.com/advisories/GHSA-jpjx-r3gh-v5pf
- https://github.com/advisories/GHSA-vx4q-3cr2-7cg2
- https://docs.npmjs.com/cli/v11/using-npm/config
- https://www.databricks.com/blog/what-5400-malicious-npm-packages-reveal-about-software-supply-chain-risk-2026
- https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html

## Open Questions

1. **Does the next release ship without the CRX?** The signing key is missing (F375), and v1.54.0, which predates X's rebuilt client, is what every install path serves. Chrome accepts packages hosted outside its store only on Linux or through company policy, so leaving the CRX out affects few people. Recommended: ship without it.
2. **What is the permanent Firefox add-on ID?** F125 and F439 both wait on it. Each new user makes a later change more expensive, because a new ID starts with an empty library. Recommended: choose it before the next release.
3. **Which article shape does X use for reposts on the new client?** F460 can't be accepted until one signed-in page shows it.
