# Research — Aviary
Date: 2027-01-02 — replaces all prior research.

Confidence labels: **Verified** means read directly in `origin/main` (`a1b6f046`) and an opened primary source traced through `fetched.tsv`. **Likely** means inferred from verified sources or code structure. **Assumption** has no direct evidence. **Needs live validation** requires a live signed-in `x.com` session or external client/binary run. All dates are US Eastern (`YYYY-MM-DD`).

Scope note: `v1.56.1` (`c334273`) is the latest GitHub release (`2027-01-01`). `origin/main` (`a1b6f046`) sits 92 commits ahead of `v1.56.1` and has drained every item from the `2027-01-01` research pass (`F507`–`F535`) plus deep-audit fixes. The local main checkout (`364e709b`) is 52 commits behind `origin/main` and holds the uncommitted Firefox `data_collection_permissions` WIP (`F439`) plus the untracked local `CLAUDE.md` (whose line 10 still says signed-in and logged-out visitors get different clients). This pass audited `origin/main` (`a1b6f046`) in a clean detached worktree so no shipped work is duplicated.

## Executive Summary

Aviary v1.56.1 is the latest published release, while `origin/main` (`a1b6f046`) already carries the full `F507`–`F535` backlog (logged-out selector health, `api.x.com` DNR host access, cleanup identity/1015/offline stops, `minimatch 11.0.33`, per-event X client diagnostics, per-post Grok and Grok Bot hiding, photo-viewer downloads, on-device Summarize/LanguageDetector, XMP photo writing, read-only library MCP server, broken-feature switch, incremental Obsidian exports, layered rule sets, X bookmark folders, muted-accounts export, cleanup "Check again", and single-client option audits). The highest-value direction now is closing five real correctness, security, licensing, and runtime-compatibility defects uncovered in the shipped stack, followed by proactive deletion rate-limit header handling, MCP `2026-07-28` compliance, clean-checkout verification fixes, full-screen video viewer / photo-overlay Grok / 5+ image carousel fixes, and local-first Chrome Prompt API (`LanguageModel`) capabilities gated on `F521`'s live `Permissions-Policy` check.

Top opportunities, in priority order:

1. **Enforce `yt-dlp` security floor before spawning and raise it to `2026.10.26` (`F536`).** Verified: `tools/yt-dlp-helper.mjs:270-281` reads `--version` and spawns `yt-dlp` anyway, warning only after completion, while `YTDLP_SAFE_VERSION` (`2026.06.09`) predates `GHSA-6v4j-43gg-vj32` (`2026-07-04`) and the `2026.10.26` executable MITM fix (`certifi` `GHSA-6q48-6c7w-9gw2` critical + `brotli`). Note: `yt-dlp 2026.10.26` also requires Python `3.11+`.
2. **Guard Popover API calls in account notes on Chrome 111–113 (`F537`).** Verified: `src/features/library/user-notes.ts:245-283` calls `matches(":popover-open")`, `hidePopover()`, and `showPopover()` unconditionally, crashing on Chrome `111–113` under the declared `CHROME_FLOOR = "111"`, and `src/extension/browser-floors.ts:46` misrecords Popover API as Chrome `116` instead of `114`.
3. **Make Tampermonkey `GM_download` permission refusal terminal across single and batch downloads (`F538`).** Verified: `src/features/media/downloader.ts:686-729` discards `onerror` reason codes (`not_permitted` on Tampermonkey 5.5+), retrying fallback URLs and opening a cross-origin tab, while `src/features/media/batch-downloader.ts:686-693, 1026-1029` only stops batches for the extension-specific `DownloadPermissionError`.
4. **Ship the MIT license notice inside both extension ZIPs and the built userscript (`F539`).** Verified: `tools/build.mjs:409-465` omits `LICENSE` from extension packages and `dist/aviary.user.js:1-23` omits `@license MIT` and the permission notice required by `LICENSE:12-13`.
5. **Handle Anthropic HTTP 200 `stop_reason: "refusal"` explicitly (`F540`).** Verified: `src/features/integrations/ai-provider.ts:203-217` returns `{ ok: true, text: "" }` on billed pre-output refusals (`2026-09-24` billing policy), encouraging paid retries.
6. **Passively observe X deletion rate-limit headers (`F541`).** Verified in Cyd PR `#734` (`v1.2.5`) and `src/page/page-agent.ts`: reading `x-rate-limit-remaining` and `x-rate-limit-reset` on X's own delete mutations lets cleanup pause before hitting 429 across all categories. Needs live validation of CORS header exposure on `api.x.com`.
7. **Support MCP `2026-07-28` (`server/discover`, envelopes, `-32022` negotiation) in `tools/library-mcp.mjs` (`F542`).** Verified: the server currently stops at `2025-11-25`, accepts uninitialized requests without version gating, and rejects `server/discover`.
8. **Fix clean-checkout build docs and CLI checks (`F543`).** Verified: `README.md:187-201` lists `npm 11.10+` (when `npm audit signatures` under `min-release-age=7` requires `npm 11.17.0`, and Node `22.24.0` bundles `npm 10.9.9`) and omits `npx playwright install chromium firefox` needed by `tests/storage-authority-browser.test.mjs:65-68`.
9. **Cover X's full-screen video viewer (`F544`), Grok "Edit Image" photo-overlay links (`F545`, including `/i/grok-redirect`), and 5+ image/mixed carousels (`F546`).** Verified in `extract.ts`, `declutter.ts`, and `media-presentation.ts`; each requires live validation on both X clients.
10. **Add on-device "Explain" (`F547`) and schema-constrained bulk bookmark auto-tagging (`F550`) via Chrome's Prompt API (`LanguageModel`, gated on `F521`'s `Permissions-Policy` check), plus bookmark-folder ZIP media export (`F548`).** Verified on `developer.chrome.com/docs/ai/built-in-apis` (Chrome `138` Extensions / `148` Web) and `src/features/export/assets.ts`.

## Product Map

- **Core workflows**
  - Quiet reading: 6 authored themes (default Noir) + Wide lane, host palette remapping, content filters with layered rule sets, seen posts, reading markers, Catch-up digest, restored view counts, mutual/follower badges, auto-expand, Back-navigation scroll restore, original-text restore, sort defaults, unread-notification edge bars, Grok/Premium/ad suppression.
  - Media archiving: photo/video/GIF-as-GIF downloads, full-screen photo viewer download button, XMP photo metadata embedding, sidecars, filename templates, quality caps, dedup history, profile media gallery, optional loopback `yt-dlp` helper, optional Aria2 RPC.
  - Local library & preservation: passive GraphQL + TanStack Router SSR (`$R.tsr` / `data-graphql-request-stream`) capture, bookmark mirroring with X folder names/IDs, muted-accounts passive export, official X archive import, local text + optional BYOK semantic search, incremental Obsidian Markdown export, JSON/CSV/HTML/XLSX/ActivityStreams/WARC/WACZ exports, zero-dep stdio MCP server (`tools/library-mcp.mjs`).
  - Deliberate account cleanup: in-page deletion of posts, replies, reposts, likes, bookmarks with keep rules (age, engagement, pinned, keyword/regex, keep IDs), challenge/1015/offline stops, and post-run "Check again" verification.
- **User personas** (Likely, from presets and feature set): daily quiet readers, media/art archivists, researchers needing verifiable WACZ/HTML records, Obsidian/AI-workflow knowledge workers, and users cleaning old account history.
- **Platforms and distribution**: Chromium `111+` (`Chrome 160` stable `2027-01-05`, `161` on `2027-01-19`), Firefox `153.0+` (`153.9.0esr` current ESR, `162.0.2` current stable), Tampermonkey / Violentmonkey userscript (`~3.13 MB` with deflate-raw compressed translations). GitHub Releases only (no CRX since `v1.55.0`, `F375`; no store listings, `F125`; uncommitted Firefox consent WIP, `F439`).
- **Key integrations and data flows**: `page.js` (`world: "MAIN"`) passively observes X's own responses and SSR streams and forwards bounded copies over a transferred `MessagePort`; durable state lives in background-origin IndexedDB (`aviary.durable.v1`) or `GM_*Value`. All outbound integrations (Aria2, `yt-dlp`, Bluesky, Mastodon, BYOK AI/embeddings, GitHub version/broken-feature checks) stay off until enabled.
- **Codebase footprint (`origin/main` `a1b6f046`)**: 284 TypeScript files (`95,718` LOC), 392 test files, 33 tools, 11 locales, 0 runtime dependencies, 0 TODO/FIXME/HACK/XXX markers.

## Competitive Landscape

Dates verified via GitHub API, Greasy Fork API, or opened pages on `2027-01-02`.

**Control Panel for Twitter** (`insin/control-panel-for-twitter`, `v4.99.10`, pushed `2026-12-31`)
- Does well: rapid adaptation to both X clients (`d2aa335` Premium upsell dismissal, `fe7d920` reduced duplicate processing on pooled rows) and deep decluttering.
- Learn from: `#915` (opened `2026-07-28`, closed `2026-08-16` EST by commit `64908f9`) fixed hiding X's photo-corner Grok `"Edit Image"` overlay by matching `:is([href^="/i/imagine"], [href^="https://grok.com/imagine"], [href^="/i/grok-redirect"])` (`F545`). `#1038` (`2027-01-01`), `#1039` (`2027-01-01`), and `#1040` (`2027-01-02`) show active edge cases around blocked quotes, font/flag-emoji stacks, and blue-check filtering on X's rebuilt client.
- Avoid: shipping an automatic `/i/xweb` redirect that overrides which X client the user receives.

**Cyd** (`lockdown-systems/cyd`, `v1.2.5`, `2026-12-21`; commercial tier `$36/yr` at `cyd.social/pricing`)
- Does well: proactive X deletion pacing (`PR #734`, merged into `v1.2.5`) by reading `x-rate-limit-remaining` and `x-rate-limit-reset` headers on `DeleteTweet`, `DeleteRetweet`, `UnfavoriteTweet`, and `DeleteBookmark` responses before hitting 429; paywalls DM deletion, unfollowing, and bulk archive-to-Bluesky migration at `$36/yr`.
- Learn from: passive delete-mutation rate-limit header observation (`F541`) and drag-and-drop archive import (`#356`, `F551`).
- Avoid: Electron desktop-browser overhead and automated bulk unfollowing (high suspension risk).

**TwitterMediaHarvest** (`EltonChou/TwitterMediaHarvest`, `v4.5.16`, pushed `2027-01-02`)
- Does well: self-updating signed `.xpi` on GitHub releases, long-lived extension messaging (`PR #430`, `2027-01-02`), and image-grid download controls.
- Learn from: `#137` ("Batch download media from Bookmarks") and `#429` (XMP metadata, which Aviary already shipped in `F523`).
- Avoid: active API fetching of bookmarked timelines.

**x-downloader** (`ataberkcemunal/x-downloader`, pushed `2027-01-01`)
- Does well: places download controls next to Share in both X's full-screen photo viewer and full-screen video viewer (`fix(x): place video viewer downloads next to Share`, `2027-01-01`).
- Learn from: extending Aviary's `extractMediaViewer` from `/photo/\d+` to `/video/\d+` (`F544`, coupled to `F520`'s live viewer check).
- Avoid: unguarded DOM assumptions without fallback placement.

**Greasy Fork active X ecosystem** (`api.greasyfork.org`, read `2027-01-02`)
- Does well: fast single-purpose fixes for X's late-2026 UI shifts — `#529453` (`13,532` installs, `38/day`, updated `2027-01-01`: one-click media ZIP packaging + XMP), `#607842` (`110` installs, updated `2027-01-02`) & `#607722` (`32` installs, updated `2027-01-01`: 5–20 image and mixed video/photo grids with `+N` expand), `#614197` (`2027-01-01`: local following monitor using `rest_id` to track handle changes), `#614239` (`2027-01-01`: hiding X Article cards via class names).
- Learn from: 5+ image & mixed carousel grid support (`F546`), ZIP media packaging (`F548`), and `rest_id`-backed rename tracking in snapshots (`F549`).
- Avoid: fragile Tailwind class-name selectors like `#614239`'s `group/article-card` (`F121` stays blocked on a semantic/payload signal).

**Dewey, Twillot, Karakeep, Readwise Reader, and Twemex** (checked `2027-01-02`)
- Do well: Dewey (`$90/yr` at `getdewey.co/pricing`) paywalls bulk AI auto-tagging and collection media exports; Twillot (`twillot.com`) markets local in-browser bookmark search and folder auto-filling; Karakeep (`karakeep.app`, OSS/self-hosted) pairs local bookmarks with AI tagging; Twemex (`twemex.app`) surfaces contextual author highlights and past conversations in a profile sidebar.
- Learn from: on-device/BYOK bulk bookmark auto-tagging (`F550`), per-folder media ZIP export (`F548`), and zero-request local profile context ("From your library", `F552`).
- Avoid: cloud-hosted reading histories and active X API scraping.

**`yt-dlp`, `gallery-dl`, `uBlockOrigin/uAssets`, and `AdguardFilters`** (checked `2027-01-02`)
- Do well: `yt-dlp` `#18080` (`2026-12-22`) highlights that X's HLS `.m3u8` streams aren't always higher quality than progressive MP4 (`F283`); `gallery-dl` `#9938` (`2026-12-29`) documents continuing account bans from active scraping; `uAssets` `#20792` (`2026-12-30`) confirms SSR `data-graphql-request-stream` `promotedMetadata` and `twclid=` reply ads (both already handled by Aviary's `ad-marks.ts` and `ad-protection.ts:390`).
- Learn from: keeping progressive MP4 as the zero-setup default and enforcing `yt-dlp >= 2026.10.26` (`F536`).
- Avoid: any unsolicited GraphQL scraping.

**SingleFile** (`gildas-lormeau/SingleFile`, `v1.52.0`, `2026-12-30`)
- Does well: resilient local preservation UX (10-second slow-resource bypass bar, cancelling saves on navigation, user-run MCP server integration).
- Learn from: keeping local preservation workflows bounded, cancellable, and compatible with modern MCP clients (`F542`, `F548`).

## Reported Issues

Aviary's own GitHub tracker (`SysAdminDoc/Aviary`) had **0 open issues, 0 closed issues, and 0 open PRs** on `2027-01-02` (discussions disabled). Issues below were sourced from direct code inspection and comparable trackers, each traced to `origin/main` (`a1b6f046`):

| Source / Signal | Symptom | Traced in Aviary (`origin/main` `a1b6f046`) | Action |
|---|---|---|---|
| `yt-dlp` `GHSA-vx4q-3cr2-7cg2` (`2026-06-09`), `GHSA-6v4j-43gg-vj32` (`2026-07-04`), `2026.10.26` (`certifi` `GHSA-6q48-6c7w-9gw2`) | Helper runs outdated/vulnerable `yt-dlp` and warns only afterward | `tools/yt-dlp-helper.mjs:270-281` spawns without gating; `src/features/media/yt-dlp-helper.ts:23` pins `2026.06.09` | `F536` (P1) |
| Chrome Popover API (`Chromium 114`) | Uncaught `SyntaxError`/`TypeError` clicking account note badges on Chrome `111–113` | `src/features/library/user-notes.ts:245-283` calls `:popover-open` / `showPopover()` unguarded; `browser-floors.ts:46` says `116` | `F537` (P1) |
| Tampermonkey 5.5 (`2026-05-08`) `GM_download` `not_permitted` | Declining download permission retries URLs, opens a tab, and leaves batches advancing | `src/features/media/downloader.ts:564-586, 686-729` and `batch-downloader.ts:686-693, 1026-1029` | `F538` (P1) |
| Aviary `LICENSE:12-13` | Extension ZIPs and userscript omit MIT copyright/permission notice | `tools/build.mjs:409-465`, `dist/aviary.user.js:1-23` omit `LICENSE` and `@license MIT` | `F539` (P1) |
| Anthropic `2026-09-24` refusal billing + `2026-06-09` guide | Billed HTTP `200` `stop_reason: "refusal"` renders as empty success | `src/features/integrations/ai-provider.ts:203-217` checks only `max_tokens` / `model_context_window_exceeded` | `F540` (P1) |
| `lockdown-systems/cyd` PR `#734` (`v1.2.5`) | Non-like cleanup hits 429 before pausing | `src/page/page-agent.ts` reads no `x-rate-limit-remaining` / `x-rate-limit-reset` headers | `F541` (P2) |
| MCP `2026-07-28` spec (`server/discover`, versioning) | Modern stateless MCP clients fail discovery or version negotiation | `tools/library-mcp.mjs:18, 249-282` stops at `2025-11-25`, ignores unsupported versions, rejects `server/discover` | `F542` (P2) |
| `npm/cli` `v11.17.0` (`#9430`), `playwright` `v1.38.0` / `v1.66.1` | Clean checkout fails `verify:fast` and `npm audit signatures` under `min-release-age=7` | `README.md:187-201` cites `npm 11.10+` and omits `npx playwright install chromium firefox` | `F543` (P2) |
| `ataberkcemunal/x-downloader` (`2027-01-01`) | No Download button in X's full-screen video viewer | `src/features/media/extract.ts:147` matches `/photo/\d+` only | `F544` (P2) |
| `control-panel-for-twitter#915` (closed `2026-08-16` EST, `64908f9`) | Grok `"Edit Image"` overlay (`/i/grok-redirect`, `/i/imagine`, `grok.com/imagine`) collides with media buttons | `src/features/layout/declutter.ts:535-545`, `src/platform/selectors.ts:93` omit photo-overlay redirect/imagine links | `F545` (P2) |
| Greasy Fork `#607842` / `#607722` (`2027-01-01/02`) | 5–20 image and mixed video/photo carousels squish inside 16:9 Grid box | `src/features/media/media-presentation.ts:81-94, 185` caps attr at `4` and clamps `padding-bottom: 56.25%` | `F546` (P2) |
| Firefox Desktop `153.0` (`2026-07-21`) Local Network Access | Docs credit only Chrome `142+`; Options queries extension-origin permission while describing it as `x.com`'s | `docs/INSTALL.md:88`, `src/platform/loopback-permission.ts:12`, `src/entrypoints/extension-options.ts:248-253` | `F553` (P3) |
| `uBlockOrigin/uAssets#20792` (`2026-12-30`) | SSR `promotedMetadata` and `twclid=` reply ads | Already handled: `page-agent.ts:1314` -> `ad-marks.ts:36`, `ad-protection.ts:390` | No action (already covered) |
| `control-panel-for-twitter#1039` (`2027-01-01`) | Font override drops Windows country flag emojis | `theme.ts:1521` only applies `av-chirp` when opt-in "Use Chirp font" is enabled (not forced off) | No action (not applicable) |
| `sytelus/xarchive` (`2026-09-05`) | Bookmark folder-rename resilience by folder ID | Already built in `src/features/library/bookmarks.ts:53, 285-286` (`F532`) | No action (already covered) |

## Security, Privacy, and Reliability

- **`yt-dlp` helper version gate (`F536`, Verified).** `tools/yt-dlp-helper.mjs:270-281` reads `yt-dlp --version` before spawning but does not block execution when the binary is outdated or unparseable; `src/features/media/media-buttons.ts:1060-1065` only warns after the job completes. Meanwhile, `YTDLP_SAFE_VERSION` (`2026.06.09`) predates `GHSA-6v4j-43gg-vj32` (`2026-07-04`, high; mitigated in Aviary because `--write-link` isn't passed) and `yt-dlp` `2026.10.26` (`certifi` `GHSA-6q48-6c7w-9gw2` critical emSign root removal + `brotli` `GHSA-9v8h-qqgm-4m35` in bundled executables). `yt-dlp 2026.10.26` also raised its Python requirement to `3.11+`, so `docs/INSTALL.md` and `CHANGELOG.md` must document the bump and `yt-dlp -U` alongside prefix-safe parsing for nightly/distro suffixes.
- **Dev dependency advisory check (Verified, clean).** On `origin/main` (`a1b6f046`), `minimatch 11.0.33` patches `GHSA-58cg-cf7x-xrp8` (`2026-12-31`) and all earlier 11.x advisories; `flatted 3.6.1`, `esbuild 0.28.2`, `ajv 6.15.0`, `brace-expansion 5.1.6`, and `picomatch 4.0.7` (`GHSA-fc5q-39xc-vjpf` withdrawn) have no unpatched advisories. `@typescript-eslint/* 8.79.0` remains held by `.npmrc` `min-release-age=7` until `2027-01-04` (`F502` in `Roadmap_Blocked.md`).
- **Supply-chain release gate (`F543`, Verified).** `tools/release-gate.mjs:17` runs `npm audit signatures` first, while `.npmrc` enforces `min-release-age=7`. Prior to `npm 11.17.0` (`2026-06-11`, `npm/cli#9430`), `npm audit signatures` applied `min-release-age` to already-installed packages and failed with `ETARGET` whenever an urgent security pin (like `minimatch 11.0.33`) sat inside the 7-day window. Node `22.24.0` (still in `engines` until Node 22 EOL on `2027-04-30`) bundles `npm 10.9.9`; `.node-version` (`24.24.0`) bundles `npm 11.21.3`.
- **Anthropic refusal billing (`F540`, Verified).** Since `2026-09-24`, Anthropic bills specified pre-output refusal categories and returns HTTP `200` with `stop_reason: "refusal"` and `stop_details`. Treating that response as `{ ok: true, text: "" }` misleads users into re-running a billed request.
- **Tampermonkey permission denial (`F538`, Verified).** Tampermonkey `5.5.0` (`2026-05-08`) prompts for optional download permission on `GM_download` and signals refusal with `not_permitted`. Falling through to alternate URLs, `triggerAnchor`, or continuing a batch queue overrides an explicit user refusal.
- **Browser Local Network Access (`F553`, Verified).** Firefox Desktop `153.0` (`2026-07-21`) enabled Local Network Access restrictions by default for all users (already at Aviary's Firefox `153.0` floor), with Firefox Android following in `160` (`2026-11-10`). `src/platform/loopback-permission.ts:12` queries `navigator.permissions` from the extension Options origin, whereas `src/entrypoints/extension-options.ts:248-253` describes the state as `x.com`'s site permission; both docs and Options copy need to distinguish website LNA prompts from extension host access.
- **Prompt-injection and cost boundaries for `LanguageModel` (`F547`, `F550`, Verified).** Unlike task-specific `Summarizer`, Chrome's general-purpose `LanguageModel` follows arbitrary instructions inside untrusted X posts and enforces a local `inputQuota`. Both features require explicit untrusted-data framing, single-post isolation, and `inputQuota` truncation; `F550`'s optional BYOK batch path also requires hard per-run caps, `F540` refusal/`429` circuit-breaking, `F439` consent gating, and `F352` userscript transport gating.
- **MIT license compliance (`F539`, Verified).** Shipping binary ZIPs and a single-file userscript without the MIT copyright and permission notice violates `LICENSE:12-13`.

## Architecture Assessment

- **Declared floor vs. unguarded Popover API (`F537`, Verified).** `src/extension/browser-floors.ts:36` declares `CHROME_FLOOR = "111"` and marks Popover API `underFloor: false` (misrecording Chrome `116` instead of `114`). `feature-toast.ts:130`, `command-menu.ts:231`, `composer-snippets.ts:98`, and `quick-mute-feature.ts:453` guard `showPopover`/`hidePopover`, but `src/features/library/user-notes.ts:245-283` calls `matches(":popover-open")`, `hidePopover()`, and `showPopover()` unguarded. Fixing `user-notes.ts` (including Escape dismissal, `aria-expanded` sync, and focus return) restores floor integrity without forcing `F449`.
- **Browser floor strategy (`F449` update, Verified).** `Element.setHTML()` (HTML Sanitizer API) shipped in Firefox `148` (`2026-02-24`) and Chrome `146` (`2026-03-10`), and Chrome's Prompt API (`LanguageModel`) reached desktop web stable in Chrome `148` (`2026-05-05`, Extensions `138`). Because `F449`'s proposed jump (`111` -> `136`) misses both by 10–12 releases while Chrome reaches `160` on `2027-01-05`, either hold `111` with feature detection or jump once to `146+`/`148+`.
- **Passive rate-limit telemetry boundary (`F541`, Likely).** `src/page/page-agent.ts` already intercepts `fetch` and `XMLHttpRequest` for X GraphQL operations. Forwarding only numeric `x-rate-limit-remaining` and `x-rate-limit-reset` headers on the four delete mutations (`DeleteTweet`, `DeleteRetweet`, `UnfavoriteTweet`, `DeleteBookmark`), clamping reset waits against clock skew, and surfacing header-observed vs. hidden status in diagnostics upgrades cleanup while preserving the existing 500/15-min Likes fallback.
- **MCP protocol alignment (`F542`, Verified).** `tools/library-mcp.mjs:249-282` currently serves `tools/list`/`tools/call` without checking `initialize` or protocol version and rejects `server/discover`. Supporting MCP `2026-07-28` requires `server/discover` (`DiscoverResult`), `resultType`, `ttlMs`, `cacheScope`, per-request `_meta` validation, and `-32022` (`UnsupportedProtocolVersionError`) negotiation while keeping `2025-11-25` initialization intact.
- **Library data model boundaries (`F548`, `F550`, `F552`, Verified).**
  - `src/features/library/query-model.ts:509, 526-527` separates bookmarks (`mediaCount: 0`) from captured export records (`folder: null`). `F548` must therefore join bookmarks to captured records by `tweetId` (preserving `folderAccount`), reuse `prepareExportPackage()` (`src/features/export/assets.ts:160-181`) and existing CORS-safe byte fetching, explicitly disable in Local-only/offline mode, and cap ZIP size and concurrency.
  - `src/features/library/bookmarks.ts:219-236, 756` (`BookmarkStore.update()`) replaces the whole `tags` array; `F550` needs a conditional lock-checked tag merge and surgical undo so concurrent manual tags in another tab are never overwritten.
  - `src/features/library/query-model.ts:164-166` implements exact author filtering via `account:` (whereas bare `@handle` matches mentions too), and `src/ui/control-center/sections/library.ts:509-516` can trigger semantic search; `F552` must invoke the lexical `account:` query path directly.
- **Snapshot identity pipeline (`F549`, Verified).** `src/features/library/snapshots-feature.ts:55` reads handles from DOM only, `src/platform/relationships.ts` carries no `userId`, and `src/features/core/control-center.ts:1035-1043` drops extra diff fields. Supporting rename detection requires a bounded passive `rest_id` (digit-only string for 64-bit Snowflakes) to handle map through the bridge, plus `control-center.ts` and `src/features/library/reports.ts`.
- **i18n catalog hygiene (`F439` constraint, Verified).** Until the uncommitted Firefox consent WIP (`F439`) lands on `main`, any item adding user-facing copy must append translations in place to `src/platform/i18n-catalog.ts` rather than running a destructive `i18n-sync`.
- **Test & doc gaps (`F543`, `F553`, Verified).** Clean checkouts fail `npm run verify:fast` because `tests/storage-authority-browser.test.mjs:65-68` requires Playwright browsers not installed by `npm ci`. Note also the untracked local `CLAUDE.md:10` in the main checkout still states signed-in and logged-out visitors get different X clients (fix locally when syncing the checkout).

## Rejected Ideas

- **Cleanup dry-run preview / arming step** (`redact.dev`, Gemini Neon discovery disagreement). Explicitly contradicts Aviary's deliberate v1.51.2 design decision (`README.md`, `design-qa.md`: immediate Run with no preview or arming gate) and Aviary already supports archive-backed cleanup and keep rules.
- **WebMCP (`document.modelContext.registerTool`) integration right now** (`developer.chrome.com/blog/webmcp-epp`, `2026-02-10`). Still Early Preview only (not Chrome Stable); revisit once standardized and shipped to stable browsers.
- **Chrome Writer / Rewriter / Proofreader APIs** (`developer.chrome.com/docs/ai/built-in-apis`, `2026-12-02`). Still Developer Trial only; Prompt API (`LanguageModel`) is already stable and covers on-device Explain and structured auto-tagging.
- **Active GraphQL bookmark pagination** (`sytelus/xarchive`). Sends unsolicited requests to X, violating Aviary's passive-only anti-suspension rule (`gallery-dl#9938`).
- **DM mass deletion / bulk unfollowing / bulk archive-to-Bluesky migration** (`cyd.social/pricing`). Bulk writes to X carry account suspension risk (`OldTweetDeck#584`, `gallery-dl#9938`), and DM capture is outside Aviary's public-timeline scope.
- **Article filtering via Tailwind class names (`group/article-card`)** (Greasy Fork `#614239`, `2027-01-01`). Generated utility classes break across X builds; `F121` stays blocked on a semantic/GraphQL marker.
- **Chrome `navigator.clipboard` in service workers** (`developer.chrome.com/docs/extensions/whats-new`, Chrome `157`, `2026-12-17`). Requires adding `clipboardWrite` permission and sits 46 versions above Aviary's Chrome `111` floor; document-context clipboard writes already work with no extra permission.
- **Long-lived extension message ports for downloads** (`TwitterMediaHarvest PR #430`, `2027-01-02`). Aviary's `DownloadWatcher` + background `downloads.search({ id })` tracking already survive service-worker restarts cleanly.
- **Citing Tweet Hunter's `2027-01-31` shutdown date** (Gemini Neon discovery lead). Not confirmed on `twemex.app` (primary page still live with no shutdown banner); dropped the shutdown claim and cited only Twemex's verified sidebar model.

## Sources

**Direct OSS competitors & filter lists**
- https://github.com/insin/control-panel-for-twitter/issues/915
- https://github.com/insin/control-panel-for-twitter/commit/64908f9aff236ccada0ab0e2bc714b465d1b9552
- https://github.com/insin/control-panel-for-twitter/issues/1038
- https://github.com/insin/control-panel-for-twitter/issues/1039
- https://github.com/insin/control-panel-for-twitter/issues/1040
- https://github.com/insin/control-panel-for-twitter/issues/1036
- https://github.com/dimdenGD/OldTweetDeck/issues/584
- https://github.com/dimdenGD/OldTwitter/issues/1459
- https://github.com/EltonChou/TwitterMediaHarvest/pull/430
- https://github.com/EltonChou/TwitterMediaHarvest/issues/429
- https://github.com/EltonChou/TwitterMediaHarvest/issues/137
- https://github.com/prinsss/twitter-web-exporter/pull/160
- https://github.com/lockdown-systems/cyd/releases/tag/v1.2.5
- https://github.com/lockdown-systems/cyd/pull/734
- https://github.com/lockdown-systems/cyd/issues/654
- https://github.com/lockdown-systems/cyd/issues/356
- https://github.com/mikf/gallery-dl/issues/9938
- https://github.com/yt-dlp/yt-dlp/issues/18080
- https://github.com/xaitax/x-account-location-device/releases/tag/v5.3.0
- https://github.com/xaitax/x-account-location-device/issues/104
- https://github.com/ataberkcemunal/x-downloader/commits/main
- https://github.com/sytelus/xarchive
- https://github.com/uBlockOrigin/uAssets/issues/20792
- https://github.com/AdguardTeam/AdguardFilters/issues/250373

**Commercial & adjacent tools, awesome-lists**
- https://getdewey.co/pricing
- https://cyd.social/pricing
- https://twillot.com/
- https://superx.so/
- https://typefully.com/pricing
- https://redact.dev/
- https://readwise.io/read
- https://twemex.app/
- https://karakeep.app/
- https://github.com/gildas-lormeau/SingleFile/releases/tag/v1.52.0
- https://api.github.com/repos/iipc/awesome-web-archiving/readme
- https://api.github.com/repos/osinttoolsio/Awesome-Browser-Extensions-for-OSINT/readme
- https://api.github.com/repos/awesome-scripts/awesome-userscripts/readme

**Community signal (Greasy Fork & Reddit)**
- https://api.greasyfork.org/en/scripts/529453.json
- https://api.greasyfork.org/en/scripts/607842.json
- https://api.greasyfork.org/en/scripts/607722.json
- https://api.greasyfork.org/en/scripts/610190.json
- https://api.greasyfork.org/en/scripts/614197.json
- https://api.greasyfork.org/en/scripts/614239.json
- https://old.reddit.com/r/uBlockOrigin/comments/1yexobi/
- https://old.reddit.com/r/uBlockOrigin/comments/1yu7ie5/
- https://old.reddit.com/r/DataHoarder/comments/1yctn9o/

**Standards, platform APIs, and specs**
- https://blog.modelcontextprotocol.io/posts/2026-07-28/
- https://modelcontextprotocol.io/specification/2026-07-28/schema
- https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning
- https://developer.chrome.com/blog/introducing-popover-api/
- https://developer.chrome.com/docs/ai/built-in-apis
- https://developer.chrome.com/docs/ai/prompt-api
- https://developer.chrome.com/blog/webmcp-epp
- https://developer.chrome.com/docs/extensions/whats-new
- https://developer.chrome.com/release-notes/146
- https://developer.mozilla.org/en-US/docs/Mozilla/Firefox/Releases/148
- https://developer.mozilla.org/en-US/docs/Mozilla/Firefox/Releases/160
- https://developer.mozilla.org/en-US/docs/Mozilla/Firefox/Releases/162
- https://www.firefox.com/en-US/firefox/153.0/releasenotes/
- https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Permissions-Policy/local-network-access
- https://chromiumdash.appspot.com/fetch_milestone_schedule?mstone=160
- https://product-details.mozilla.org/1.0/firefox_versions.json
- https://specs.webrecorder.net/wacz/1.1.1/
- https://www.tampermonkey.net/documentation.php?locale=en&q=GM_download
- https://www.tampermonkey.net/changelog.php?locale=en&more=true&old=&show=iikm
- https://platform.claude.com/docs/en/release-notes/overview
- https://platform.claude.com/cookbook/fable-5-fallback-billing-guide

**Dependencies & security advisories**
- https://github.com/yt-dlp/yt-dlp/security/advisories/GHSA-vx4q-3cr2-7cg2
- https://github.com/yt-dlp/yt-dlp/security/advisories/GHSA-6v4j-43gg-vj32
- https://github.com/yt-dlp/yt-dlp/releases/tag/2026.10.26
- https://github.com/certifi/python-certifi/security/advisories/GHSA-6q48-6c7w-9gw2
- https://github.com/npm/cli/releases/tag/v11.17.0
- https://github.com/npm/cli/pull/9430
- https://github.com/microsoft/playwright/releases/tag/v1.38.0
- https://github.com/microsoft/playwright/releases/tag/v1.66.1
- https://github.com/mozilla/web-ext/releases/tag/10.10.0
- https://nodejs.org/en/download/archive/v24.24.0
- https://nodejs.org/en/download/archive/v22.24.0
- https://raw.githubusercontent.com/nodejs/Release/main/schedule.json
- https://github.com/isaacs/minimatch/security/advisories/GHSA-58cg-cf7x-xrp8

## Open Questions

- Does X's rebuilt web client expose `x-rate-limit-remaining` and `x-rate-limit-reset` on `api.x.com/graphql/.../DeleteTweet` (and sibling delete mutations) to page-world `fetch`/`XHR` via `Access-Control-Expose-Headers`, or only on same-origin `x.com/i/api/graphql/...`? Determines whether `F541` covers both clients equally or primarily the legacy same-origin client (verify live on a disposable test account).
- Does X's `Permissions-Policy` allow `LanguageModel` (`Prompt API`) inside content scripts on `x.com`, or only in extension pages / background? Same question already open for `Summarizer` (`F521`), and answerable in one Chrome `138+` live check before building `F547` and `F550`.
- For `F449`: does the maintainer prefer holding Chrome `111` (with `F537`'s Popover guard) or jumping once to `146+`/`148+` to bring HTML Sanitizer API and Prompt API under the floor together?
