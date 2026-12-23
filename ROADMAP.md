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
- `F374` (ad request matcher): X's code sends signed-in requests to `x.com/i/api/…`, which the matcher covers. Only a live check is left.
- Detect X's ad-blocker warning: X's code has a "client events are blocked" state and an ad-blocker notice with its own icon. Aviary now looks for it; seeing the real one is still owed.
- `F439` (Firefox consent): required for new add-ons since 2025-11-03, not yet for updates to existing ones. Changing the add-on ID leaves every current library behind, see `F473`.
- `F125` (distribution): Greasy Fork's 2 MB limit and OpenUserJS's 1 MB limit rule out the current 3.2 MB script. `awesome-userscripts` accepts one script per pull request.
- `F375` (missing CRX key): Chrome installs packages hosted outside its store only on Linux or through company policy, so releasing without the CRX affects few people.

### P0

### P1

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
  Why: Each new post rewrites the whole capture store, and a large one can pass the browser's message limit, after which nothing new is saved.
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

- [ ] P2 — F490: Read polls, Community Notes and link cards on X's rebuilt client
  Why: Exports and snapshots take these from the page by test ids that only the older client has, so on the rebuilt client they go missing without a word.
  Evidence: `src/features/export/collector.ts` looks for `cardPoll`, `birdwatch-pivot` and `card.wrapper`. The adapter in `src/platform/x-dom-adapter.ts` doesn't supply them.
  Touches: `x-dom-adapter.ts`, `collector.ts`, fixtures built from X's public bundle.
  Acceptance: A fixture with the rebuilt client's markup for each of the three exports the same fields as the older markup does.
  Complexity: M

- [ ] P2 — F491: Search and export a library past 120,000 records
  Why: The panel gathers records with `all.push(...records)`. A job that large overflows the call stack, so the search page fails.
  Evidence: `collectAllRecords` in `src/features/core/control-center.ts`. Other spreads of whole record lists need the same look.
  Touches: `control-center.ts`, any other whole-list spread, a test with 150,000 records.
  Acceptance: Gathering 150,000 records from one job works.
  Complexity: S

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

- [ ] P3 — F492: Write ZIP exports with more than 65,535 files
  Why: `writeZip` refuses past the classic ZIP limit, and an Obsidian export makes one note per post.
  Evidence: The entry check in the ZIP writer. The ZIP64 end record lifts the limit, and Windows, 7-Zip and Python all read it.
  Touches: the ZIP writers, tests that read the result back with an outside reader.
  Acceptance: A 70,000 entry archive opens with a standard ZIP reader and lists every entry. Smaller archives stay byte for byte the same.
  Complexity: S

- [ ] P3 — F493: Don't replace the query list or the aria2 history after a failed read
  Why: Both load a fallback when storage can't be read, remember it as the truth and later write it back, which erases what was stored.
  Evidence: `src/features/export/query-discovery.ts` (`get`, then `replaceStored`) and `Aria2History.load` in `src/features/integrations/aria2.ts`.
  Touches: those two files, `tests/storage-outage.test.mjs`.
  Acceptance: After a failed read, neither key is written until a read has worked.
  Complexity: S

- [ ] P3 — F494: Stop counting old bookmarks as removed each time a full library is synced
  Why: At the size limit, syncing X's older bookmarks adds and drops the same ones on every visit, and the removed count grows each time.
  Evidence: `mirror` in `src/features/library/bookmarks.ts` adds first and trims after.
  Touches: `bookmarks.ts`, bookmark tests.
  Acceptance: Syncing the same old bookmarks twice into a full library changes neither the library nor the removed count.
  Complexity: S
