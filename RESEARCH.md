# Research — Aviary
Date: 2026-12-21 — replaces all prior research.

## Executive Summary

Aviary v1.54.3 is a local-first X enhancer shipped from one TypeScript tree as a readable userscript and Chromium/Firefox MV3 extensions (`36` feature modules, `15` Control Center destinations, `21` selector surfaces, `10` locales including `zh-CN`, `0` runtime dependencies, `1,378` passing unit tests, `16` passing visual/reflow suites, `0` `npm audit` vulnerabilities). Between 2026-09-23 and 2026-12-21, Aviary drained its prior unblocked roadmap (`F348`–`F350`, `F355`, `F357`, `F359`–`F364`, `F369`, `F371`, `F376`–`F437`), shipped the Profile Media Gallery and Local Post-to-Image Card renderer, added `core.xDomAdapter` for X's 2026-12-16 web client rewrite, and completed a 7-commit security/correctness/a11y audit (`cd9e39a`–`823fb7b`).

The ecosystem shifted materially in December 2026: X rolled out a rewritten React + Relay + TanStack Router Streaming SSR web app (`x-web`) that dropped `data-testid` attributes, moved initial page payloads into SSR HTML streams (`window.$R.tsr`), added new sidebar/chrome surfaces (`X Money`, `X Calls`, `Articles`, `Live broadcast bar`), and broke legacy `featureSwitches.isTrue` flag-patching extensions. Simultaneously, Mozilla enforced `data_collection_permissions` across all AMO add-on updates, Chrome split Local Network Access into `loopback-network`, and Control Panel for Twitter split its paid Pro tier (`customTheme` and global `mutedWords`) away from its free public build on 2026-12-20 Eastern (`2026-12-21T01:40:52Z`). Aviary's highest-value direction is closing the `x-web` SSR passive-capture blind spot, landing Firefox consent compliance on `main`, and capitalizing on its free, local-first, zero-request-forgery architecture.

Top opportunities in priority order:
1. **`F438` (P0) — Passive TanStack Router SSR (`window.$R.tsr`) observation on `x-web`:** `src/page/page-agent.ts` only hooks `fetch` and `XMLHttpRequest`, missing initial server-streamed posts, video variants, and bookmarks on X's rebuilt app (Verified: `prinsss/twitter-web-exporter#160`, commit `9bbf58a`).
2. **`F439` (P0) — Land Firefox `data_collection_permissions` and per-integration consent on `main`:** Mandatory for AMO signing across all new and updated Firefox add-ons; clean `main` (`823fb7b`) omits it while uncommitted WIP exists locally (Verified: Firefox Extension Workshop, `src/extension/manifest.firefox.json`).
3. **`F440` (P1) — Parse `data.home.home_timeline_urt` `__typename` instructions and preserve original author attribution on repost media:** Prevents silent timeline cache misses and misattributed retweet filenames (Verified: `TwitterMediaHarvest#414`, `twitter-web-exporter#158`).
4. **`F441` (P1) — Add reversible `x-web` declutter toggles (`X Money`, `X Calls`, `Articles`, `Live broadcast bar`, collapsed Chat badge):** Covers new X chrome shipped after Aviary's current `hideNavItems` list (Verified: `insin/control-panel-for-twitter` `v5` commits through `2026-12-21`).
5. **`F442` (P1) — Add immutable `{authorId}` filename token and preserve post creation dates on ZIP export media entries:** Prevents folder fragmentation across handle renames and preserves chronological file ordering (Verified: `TwitterMediaHarvest v4.5.15`, `#415`).
6. **`F443` (P1) — Surface Chrome `loopback-network` permission state and Firefox FPI download-stall recovery:** Turns opaque loopback/FPI download errors into actionable diagnostics with bounded timeouts (Verified: Chrome Local Network Access docs, `TwitterMediaHarvest v4.5.13`/`v4.5.14`).
7. **`F444` (P2) — One-click "Mute word from post" popover:** Lowers filter setup friction right as CPFT moved global muted words behind Pro (Verified: CPFT commit `85d0523`).
8. **`F445` (P2) — Passive vanished-post indicator in local library/bookmarks:** Surfaces preserved deleted posts without issuing active network probes (Verified: `getdewey.co`, `BetterX v4.5.0`, `src/features/account-cleanup/dom.ts`).
9. **`F446` (P2) — Native Bluesky video crossposting (`video.bsky.app` + `app.bsky.embed.video`):** Closes feature asymmetry with Mastodon crossposting (Verified: `bsky.network/docs/tutorials/video/`, `src/features/integrations/crosspost.ts`).
10. **`F447` / `F448` (P2) — Algorithmic feed cooldown lock, long-post collapsing, and Account Cleanup redirect/blocking diagnostics:** Hardens anti-doomscroll and bulk-deletion resilience (Verified: `OldTwitter v1.9.14`, `cyd#749`, `cyd#759`).

## Product Map

- **Core workflows (Verified: `src/ui/control-center/section-manifest.ts`, `src/features/`, `README.md`):**
  - Quiet reading & layout: Noir theme + Wide 1,180px lane (defaults), `core.xDomAdapter` translation for X's rewritten web client, declutter, writer mode, rule DSL filtering (hide/dim/windowed/regex), seen-post handling, reading marker, Catch-Up Digest, Back-position restore, and long-post auto-expansion.
  - Local media capture & sharing: Direct photo/video/poster downloads, Copy media links, filename templates, batch queue with duplicate history, optional loopback `yt-dlp` adaptive handoff, Profile Media Gallery, and Local Post-to-Image Card PNG renderer with ALT text and ownership badges.
  - Searchable local library & preservation: Bookmarks with notes/tags/folders, snapshots, X archive + Scrollmark import, full-text + optional semantic search, and exports to JSON, CSV, Markdown, Obsidian, Notion, HTML, XLSX, Netscape HTML, Raindrop CSV, Static Archive, ActivityStreams, WARC, and signed WACZ 1.1.1.
  - Deliberate account cleanup: Drives X's own UI controls across bookmarks, likes, reposts, replies, and posts with keep-rules, archive-before-delete backup, 500-like window pacing, and archive-driven status-page cleanup (`F350`).
- **User personas (Likely — inferred from shipped presets in `src/features/core/presets.ts`):** Distraction-free daily readers (`Quiet Reader`), media archivists (`Media Archivist`), writers/creators (`Creator`), researchers keeping verifiable records (`Researcher`), and users auditing or clearing account history.
- **Platforms and distribution (Verified: `src/extension/browser-floors.ts`, `src/extension/manifest.*.json`, `docs/INSTALL.md`):** Chromium `111+` and Firefox `153.0+` (ESR `153.9.0esr` / Stable `162.0.2` as of 2026-12-21; Chrome Stable `159`). Distributed as sideloaded ZIPs, self-signed CRX3 (v1.55.0 held on missing `%LOCALAPPDATA%\Aviary\Aviary-selfhost.pem`, `F375`), and self-updating userscript (`dist/aviary.user.js` + `dist/aviary.meta.js`). No browser-store listing; Firefox still carries placeholder id `aviary@example.local`.
- **Key integrations and data flows (Verified: `src/page/page-agent.ts`, `src/platform/durable-storage.ts`, `src/features/integrations/`):** MAIN-world `page-agent.ts` passively observes first-party `fetch`/`XHR` GraphQL responses (not yet `window.$R.tsr` SSR streams) and bridges bounded metadata via nonce-checked `MessagePort`. Durable storage lives in extension background IndexedDB (fenced locks) or userscript manager storage (16 MiB value guard). All external integrations (Aria2, loopback `yt-dlp`, Bluesky, Mastodon, AI provider, Semantic Search) default off and are gated by `network-policy.ts`.

## Competitive Landscape

### Control Panel for Twitter (`insin/control-panel-for-twitter`)
- **Status (Verified):** `2,746` GitHub stars, latest public release `v4.99.9` (`2026-12-16`), `v5` branch actively updated on `2026-12-21` (`e05bf25`).
- **What it does well:** Rapid adaptation to X's `x-web` rewrite (live fixes on `2026-12-21` for Live broadcast bar, Account switcher, Retweets tab re-insertion, lazy-loading ads, immersive media viewer scroll, X Money/Calls/Articles, and Firefox 162 Nova theme). Low-friction "Add muted word" item inside post menus.
- **Learn from it:** Track new `x-web` surfaces (`X Money`, `X Calls`, `Articles`, `Live broadcast bar`, collapsed Chat badge -> `F441`), add one-click post-level word muting (`F444`), and keep custom themes and global word filters free now that CPFT split `customTheme` and `mutedWords` into Pro (`85d0523`, `2026-12-20` EST / `2026-12-21T01:40:52Z`).
- **Avoid:** Age-verification bypasses, one-click fast-block buttons, and paywalling core filtering features. Note also that CPFT's `v5` repo contains `0` `featureSwitches` matches, corroborating that legacy flag patching broke on `x-web`.

### Twitter Web Exporter (`prinsss/twitter-web-exporter`)
- **Status (Verified):** `2,873` stars, MIT, `v1.4.3` (`2026-08-31`), active `x-web` commits on `2026-12-12`–`2026-12-13` (`9bbf58a`, `f6f0ea0`, beta `1.5.0-beta.1` linked in `#159`).
- **What it does well:** Solved `x-web`'s initial-load capture gap via a TanStack Router SSR hook on `window.$R.tsr` (`9bbf58a`, `#160`), added log export (`f6f0ea0`), and maintains strict passive capture without automation (`#120`).
- **Learn from it:** Add a bounded, read-only `window.$R.tsr` SSR observer in `page-agent.ts` (`F438`), and fix repost media filename attribution so original author handles are used instead of retweeter handles (`#158` -> `F440`).
- **Avoid:** Unbounded in-memory ZIP accumulation for very large media batches and `webpackChunk_twitter_responsive_web` execution-context probes that broke on `x-web` (`#157`, `#159`).

### TwitterMediaHarvest (`EltonChou/TwitterMediaHarvest`)
- **Status (Verified):** `1,341` stars, latest release `v4.5.15` (`2026-12-18`), actively updated on `2026-12-21`.
- **What it does well:** Shipped immutable `Account ID` folder grouping (`v4.5.15`), fixed Firefox First-Party Isolation download failures and blocked-download hangs (`v4.5.14`), fixed stuck loading spinners when background handlers reject (`v4.5.13`), and patched `data.home.home_timeline_urt` `__typename` parsing (`#414`).
- **Learn from it:** Add `{authorId}` filename token and post-date ZIP entry timestamps (`#415` -> `F442`), parse `home_timeline_urt` `__typename` envelopes (`F440`), and harden FPI/blocked-download timeouts (`F443`).
- **Avoid:** Depending on active client transaction-ID fetches (EltonChou noted on `2026-12-14` in `#414` that the transaction ID provider should be dropped).

### OldTwitter (`dimdenGD/OldTwitter`)
- **Status (Verified):** `2,783` stars, `v1.9.14` (`2026-12-19`), pushed `2026-12-21`.
- **What it does well:** Shipped custom timelines, a timed commitment lock blocking re-enabling of algorithmic feeds, long-post shortening, and X Chat styling (`v1.9.14`), plus flash-of-new-UI prevention (`v1.9.13`).
- **Learn from it:** Timed algorithmic-feed cooldown lock and optional long-post collapsing (`F447`).
- **Avoid:** Making direct client-originated API calls as a full client replacement, which attracts account restriction reports and high maintenance churn across every X API change.

### Minimal Theme for X (`typefully/minimal-twitter`)
- **Status (Verified):** `1,009` stars, MIT, `v6.6.0` (`2026-11-26`, PR `#269` adding support for X's rewritten web app).
- **What it does well:** Clean writer mode and rapid CSS adaptation to `x-web`.
- **Learn from it:** Issue `#272` (`2026-12-17` EST) confirms ongoing demand for `zh-CN` i18n (which Aviary already shipped in `F369`), and `#271` (`2026-12-02`) independently confirms X's `document.title` runaway loop on `x-web` (which Aviary already mitigated via `title-badge.ts` yield).
- **Avoid:** Shipping remotely loaded CSS (`main.css` hotfixes in `079cfda` / `#269`), which violates MV3 self-contained code guarantees and Aviary's zero-remote-code privacy boundary.

### Cyd (`lockdown-systems/cyd`)
- **Status (Verified):** `256` stars, GPL-3.0, desktop app, `v1.2.5` (`2026-12-21`).
- **What it does well:** Strong local archive-before-delete posture, multi-platform cleanup, and structured diagnostics for blocking pages (`#759`, `2026-12-08` EST).
- **Learn from it:** Tolerate X's client-side route redirects (`/likes` -> `/i/history/likes`, `/<user>` <-> `/with_replies`) and explicitly distinguish blocking/rate-limit pages from empty timelines (`#749`, `#759` -> `F448`).
- **Avoid:** Direct GraphQL delete mutations outside X's UI controls, which correlate with suspension reports.

### BetterX, X Gallery Mode, Media Copy & Download, Xink (Greasy Fork)
- **Status (Verified via `api.greasyfork.org`, `2026-12-21`):**
  - `BetterX` (`588748`): `v4.5.0`, `9,312` total installs (`56`/day), `+45/-0` ratings, MIT, updated `2026-12-21`. Strongest userscript overlap: local post history, search, bookmarks/notes, spam/ad filters, media downloads, post screenshot cards, deleted-post awareness.
  - `Twitter / X — Media Copy & Download` (`569424`): `v3.5.3.9`, `1,737` installs, `+15/-0`, MIT, updated `2026-12-21`. Combines copy/download, history, custom groups, and cross-item lightbox.
  - `X Gallery Mode` (`594985`): `v1.10.3`, `303` installs (`10`/day), updated `2026-12-10`. Uncropped profile masonry grid with Popular/Most recent sort.
  - `Xink` (`595869`): `v0.37.2`, MIT, updated `2026-12-21`. Post export, author tags, AI summaries, image cards, batch downloads.
- **Learn from them:** Passive deleted-post markers in local history/bookmarks (`F445`) validate against BetterX's top-rated local archive UX. Aviary already matched post image cards and profile gallery in `v1.54.1`.
- **Avoid:** Age-gate bypasses and unguarded automated actions.

### x-media-grid-restore & X-Flags
- **Status (Verified):** `QuantumDeus/x-media-grid-restore` (`75` stars, V2 `2026-11-26`) has unresolved issues `#2` (`2026-11-25`, 21 comments: "doesnt work on new X") and `#3` (`2026-12-16`: "Not working anymore"). `Swakshan/X-Flags` (`127` stars) still tracks web flag JSON diffs (`6748b5a`, `2026-12-18` EST).
- **Learn from them:** Legacy `featureSwitches.isTrue` overrides broke under `x-web`. This directly impacts blocked item `F342` (`Roadmap_Blocked.md`): verify live whether `x-web` even consults `featureSwitches` before investing in flag-override plumbing.

### gallery-dl & yt-dlp (CLI Media Archivers)
- **Status (Verified):** `mikf/gallery-dl` (`20,961` stars, `v1.32.22`, `2026-12-04`) has open `#9938` (`2026-12-15`, 12 comments: "[twitter] Accounts keep getting banned") and `#9936` (`2026-12-11`: temporary account locks). `yt-dlp/yt-dlp` (`217,300` stars, `2026.12.12`) has open `#17939` (`2026-12-19` EST: multi-video playlist extraction bug).
- **Learn from them:** Active API scraping with user cookies triggers bans even in December 2026. Aviary's strictly passive observation + manifest-only loopback `yt-dlp` handoff (zero cookies/bearer tokens sent) remains a major competitive safety moat.

### Commercial & Adjacent Tools (Dewey, Readwise, Redact, SuperX, Karakeep, Linkwarden, ArchiveBox, SingleFile)
- **Commercial pricing & paywalls (Verified `2026-12-21`):** `Dewey` (`getdewey.co`) charges ~$10/mo ($90/yr, $225 lifetime) for cross-platform bookmark sync, deleted-post preservation, folders/tags, and Notion/CSV export. `Readwise` (`readwise.io/pricing`) charges $7.99–$12.99/mo for Reader + Highlights + Obsidian/Notion sync. `Redact` (`redact.dev`) caps free deletion at 30 days and charges ~$95.88/yr for full-history bulk cleanup and scheduled auto-wipe. `SuperX` charges $49–$199/mo for creator analytics/scheduling.
- **Self-hosted archiving (Verified):** `Karakeep` (`v0.36.0`, `31,346` stars, AGPL-3.0), `Linkwarden` (`v2.17.0`, `20,734` stars), `ArchiveBox` (`v0.9.77`, `29,244` stars, MIT), and `SingleFile` (`v1.48.0`, `23,228` stars, AGPL-3.0) anchor personal archiving. Aviary already ships Netscape HTML, Raindrop CSV, Obsidian, Notion, Static Archive, WARC, and signed WACZ 1.1.1; adding a single-file self-contained HTML snapshot option (`F451`) fills the remaining lightweight-sharing gap.

## Reported Issues

Checked `SysAdminDoc/Aviary` via `gh repo view`, `gh issue list --state open/closed`, and `gh pr list --state open` on `2026-12-21`:
- **Open issues:** `0`
- **Closed issues:** `0`
- **Open pull requests:** `0`
- **Discussions:** disabled (`hasDiscussionsEnabled: false`)

Because the tracker has no user-filed issues yet, external field reports from direct competitors (`twitter-web-exporter#158`–`#160`, `TwitterMediaHarvest#414`/`#415`/`#418`, `cyd#749`/`#759`, `x-media-grid-restore#2`/`#3`, `minimal-twitter#271`/`#272`, `gallery-dl#9938`) and Aviary's own `ROADMAP.md` / `Roadmap_Blocked.md` supply the empirical bug signal.

## Security, Privacy, and Reliability

- **Firefox AMO `data_collection_permissions` gap on `main` (Verified — `src/extension/manifest.firefox.json`):** Clean `HEAD` (`823fb7b`) lacks `browser_specific_settings.gecko.data_collection_permissions`, which Mozilla requires for all new and updated AMO submissions in 2026. Tracked in `F439`.
- **Passive SSR blind spot on `x-web` (Verified — `src/page/page-agent.ts`):** Initial server-streamed page loads via `window.$R.tsr` bypass `fetch`/`XHR` hooks, causing silent capture/video-variant misses on first load. Tracked in `F438`.
- **Chrome Local Network Access (`loopback-network`) diagnostics (Verified — `src/entrypoints/extension-options.ts`, `src/features/integrations/`):** Chrome split `loopback-network` from `local-network`; querying `navigator.permissions.query({ name: "loopback-network" })` avoids opaque failures for `yt-dlp`/Aria2 users. Tracked in `F443`.
- **Dependency security posture (Verified `2026-12-21`):** `npm audit` reports `0` vulnerabilities across all `0` runtime and `10` pinned dev dependencies. Checked GHSA directly: `esbuild` `GHSA-g7r4-m6w7-qqqr` (low, Windows dev server only — Aviary never runs `esbuild --serve`) and `playwright` `CVE-2025-59288` / `GHSA-7mvr-c777-76hp` (already patched well prior to `playwright@1.66.1`).
- **Pre-existing reliability follow-ups already tracked in `ROADMAP.md` (`2026-12-21` audit):** Single-key non-CAS userscript lock roster (`src/platform/storage-lock.ts`), concurrent first-boot legacy IndexedDB migration (`src/platform/durable-storage.ts`), `adLoggerRuleIdForTab(0)` vs `(1)` (`src/extension/ad-rule.ts`), and F350 status-page keep-rules / `archiveOutcomes` bounding.
- **Release signing blocker (Verified — `Roadmap_Blocked.md` `F375`):** `%LOCALAPPDATA%\Aviary\Aviary-selfhost.pem` (`sha256:2de3339c...49d5`) is missing from this machine, holding the `v1.55.0` CRX3 asset unless the key is recovered or a non-CRX / new-identity decision is made.

## Architecture Assessment

- **Module & boundary health:** Recent `F436` modularization cleanly inverted `page-bridge.ts` -> `platform/media-metadata.ts`, split `sections/data.ts` into focused section builders, and kept bundle sizes comfortably inside preflight budgets (`aviary.user.js` `2.90 MB` vs `3.064 MB` ceiling, `extension-chrome/content.js` `835.7 kB`, `extension-panel.js` `2.14 MB` on clean `823fb7b`).
- **Browser floor drift (`src/extension/browser-floors.ts`):** `CHROME_FLOOR` remains `"111"` while Chrome Stable reached `159` and Firefox ESR is `153.9.0esr`. Raising the Chromium floor to `136+` when policy permits (`F449`) would make `Popover API` (114/125), `@scope` (118/146), `RegExp.escape()` (136/134), and Invoker Commands `commandfor` (135/144) unconditionally `underFloor: true`, letting Aviary delete polyfill/fallback branches.
- **Refactor & maintenance candidates:**
  - `src/page/page-agent.ts` — extend passive capture cleanly to observe `window.$R.tsr` SSR completions alongside `fetch`/`XHR` with symmetric teardown (`F438`).
  - `src/features/integrations/crosspost.ts` — add Bluesky `video.bsky.app` preprocessing pipeline alongside existing `uploadBlob` image path (`F446`).
  - `src/ui/control-center/sections/{reading,presets,media,advanced,library}.ts` and `src/features/export/static-archive.ts` — remaining dynamic English status strings (already logged in `ROADMAP.md` `2026-12-21` follow-ups).
- **Test and documentation gaps:**
  - Live signed-in `x-web` verification remains needed for Account Cleanup confirm sheets (`F372`), ad-logger/jot matchers (`F374`), and `F342` (now likely needing DOM/CSS rather than `featureSwitches`).
  - `tests/smoke/firefox-web-ext-lint.smoke.mjs` lives only in uncommitted WIP; landing `F439` brings automated AMO manifest linting into `main`.

## Rejected Ideas

- **Direct X GraphQL API client / active background scraping (`OldTwitter`, `gallery-dl`, `X-Posed`):** Triggers account locks and bans (`gallery-dl#9938`, `#9936`) and violates Aviary's passive-observation guarantee.
- **Age-verification / sensitive-content gate bypasses (`Control Panel for Twitter` `bypassAgeVerification`, `BetterX`):** Violates Aviary's documented safety policy (`docs/USERSCRIPT_REVIEW.md`) and user consent boundaries.
- **One-click fast-block / auto-block verified users (`Control Panel for Twitter` `fastBlock`, `Blue Blocker`):** High misclick risk on dense timelines and correlated with automation suspensions.
- **Remotely hosted hotfix CSS or dynamic filter-list code (`typefully/minimal-twitter` remote `main.css`):** Violates MV3 self-contained code requirements and Aviary's zero-remote-code privacy manifest (`docs/PRIVACY.md`).
- **Threads (Meta Graph API) direct crossposting:** Requires Meta App Review, OAuth app registration, and server-side/hosted redirect workflows incompatible with a zero-backend local-first browser extension (Verified: Threads Graph API requirements).
- **Paid cloud bookmark sync / hosted proxy (`Dewey`, `Readwise`, `Nitter`):** Contradicts Aviary's local-first, zero-account, zero-server philosophy; local export formats (Obsidian, Notion, Netscape HTML, Raindrop CSV, WACZ) cover interoperability cleanly.
- **Re-implementing `featureSwitches.isTrue` blindly for `F342` (`QuantumDeus/x-media-grid-restore`):** Proven broken on X's rewritten `x-web` client (`#2`, `#3`); any media-grid restoration must be verified against live `x-web` first.

## Sources

### Direct OSS Competitors & Ecosystem Repos
- https://github.com/insin/control-panel-for-twitter
- https://github.com/insin/control-panel-for-twitter/commit/85d0523
- https://github.com/prinsss/twitter-web-exporter
- https://github.com/prinsss/twitter-web-exporter/issues/158
- https://github.com/prinsss/twitter-web-exporter/issues/159
- https://github.com/prinsss/twitter-web-exporter/pull/160
- https://github.com/prinsss/twitter-web-exporter/commit/9bbf58a
- https://github.com/EltonChou/TwitterMediaHarvest
- https://github.com/EltonChou/TwitterMediaHarvest/issues/414
- https://github.com/EltonChou/TwitterMediaHarvest/issues/415
- https://github.com/EltonChou/TwitterMediaHarvest/issues/418
- https://github.com/dimdenGD/OldTwitter
- https://github.com/typefully/minimal-twitter
- https://github.com/typefully/minimal-twitter/pull/269
- https://github.com/typefully/minimal-twitter/issues/271
- https://github.com/typefully/minimal-twitter/issues/272
- https://github.com/lockdown-systems/cyd
- https://github.com/lockdown-systems/cyd/issues/749
- https://github.com/lockdown-systems/cyd/issues/759
- https://github.com/QuantumDeus/x-media-grid-restore
- https://github.com/QuantumDeus/x-media-grid-restore/issues/2
- https://github.com/QuantumDeus/x-media-grid-restore/issues/3
- https://github.com/Swakshan/X-Flags
- https://github.com/lucahammer/tweetXer
- https://github.com/kawamataryo/sky-follower-bridge
- https://github.com/mikf/gallery-dl
- https://github.com/mikf/gallery-dl/issues/9936
- https://github.com/mikf/gallery-dl/issues/9938
- https://github.com/yt-dlp/yt-dlp
- https://github.com/yt-dlp/yt-dlp/issues/17939
- https://github.com/uBlockOrigin/uAssets
- https://github.com/awelist/awesome-x
- https://github.com/iipc/awesome-web-archiving

### Userscripts (Greasy Fork)
- https://greasyfork.org/en/scripts/588748
- https://greasyfork.org/en/scripts/569424
- https://greasyfork.org/en/scripts/594985
- https://greasyfork.org/en/scripts/595869
- https://greasyfork.org/en/scripts/592256
- https://greasyfork.org/en/scripts/596145
- https://greasyfork.org/en/scripts/596434

### Commercial & Adjacent Archiving / Crossposting Tools
- https://soitis.dev/control-panel-for-twitter
- https://getdewey.co/
- https://readwise.io/pricing
- https://redact.dev/
- https://github.com/karakeep-app/karakeep
- https://github.com/linkwarden/linkwarden
- https://github.com/ArchiveBox/ArchiveBox
- https://github.com/gildas-lormeau/SingleFile
- https://github.com/ajayyy/SponsorBlock
- https://github.com/webrecorder/specs
- https://github.com/bluesky-social/social-app
- https://bsky.network/docs/tutorials/video/
- https://docs.joinmastodon.org/methods/media/
- https://docs.joinmastodon.org/methods/bookmarks/

### Browser Platforms, Standards, Registries & Security Advisories
- https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/
- https://developer.chrome.com/blog/local-network-access
- https://developer.mozilla.org/en-US/docs/Web/API/Invoker_Commands_API
- https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/RegExp/escape
- https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@scope
- https://developer.mozilla.org/en-US/docs/Web/API/Popover_API
- https://product-details.mozilla.org/1.0/firefox_versions.json
- https://chromiumdash.appspot.com/fetch_releases?channel=Stable&platform=Windows&num=3
- https://nodejs.org/dist/index.json
- https://registry.npmjs.org/typescript
- https://registry.npmjs.org/@typescript-eslint/eslint-plugin
- https://registry.npmjs.org/esbuild
- https://registry.npmjs.org/playwright
- https://api.github.com/advisories

## Open Questions

1. **CRX signing key disposition (`F375`):** Is `%LOCALAPPDATA%\Aviary\Aviary-selfhost.pem` (`sha256:2de3339c...49d5`) recoverable from another machine or backup, or should `v1.55.0` ship without the CRX3 asset so ZIP and userscript installs receive the `x-web` and `v1.54.1` fixes?
2. **Minimum Chromium version policy (`F449`):** Does Aviary still need to support Chromium 111–135 (e.g., frozen enterprise/older forks), or can `CHROME_FLOOR` move up to `136` alongside Firefox `153.0` to drop runtime polyfills for Popover, `@scope`, and `RegExp.escape()`?
3. **Firefox permanent add-on ID (`F439`):** Before submitting an unlisted AMO build with `data_collection_permissions`, what permanent Gecko add-on ID should replace `aviary@example.local`?
