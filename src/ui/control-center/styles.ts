export const NAV_LAUNCHER_CSS = `
:host {
  display: block;
  width: 100%;
  --av-nav-surface: rgb(10, 16, 22);
  --av-nav-border: rgb(43, 56, 67);
  --av-nav-text: rgb(243, 247, 249);
  --av-nav-accent: rgb(77, 211, 208);
  --av-nav-danger: rgb(255, 130, 140);
  color: var(--av-nav-text);
  font-family: inherit;
  font-size: inherit;
  font-style: inherit;
  font-weight: inherit;
  line-height: inherit;
}

:host([data-av-color-mode="light"]) {
  --av-nav-surface: rgb(241, 246, 248);
  --av-nav-border: rgb(176, 192, 201);
  --av-nav-text: rgb(15, 24, 31);
  --av-nav-accent: rgb(0, 108, 114);
  --av-nav-danger: rgb(183, 36, 50);
}

:host([data-av-high-contrast="true"]) {
  --av-nav-border: color-mix(in srgb, var(--av-nav-text) 56%, transparent);
}

.av-nav-launcher {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  width: 100%;
  min-height: 58px;
  margin: 0;
  padding: 4px 0;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  font-family: inherit;
  font-size: inherit;
  font-style: inherit;
  font-weight: inherit;
  line-height: inherit;
  text-align: start;
}

.av-nav-launcher-pill {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  min-width: 50px;
  min-height: 50px;
  padding: 12px;
  border-radius: 8px;
  background-color: var(--av-nav-surface);
  color: var(--av-nav-text);
  box-shadow: inset 0 0 0 1px var(--av-nav-border);
  transition: background-color 150ms ease, box-shadow 150ms ease;
}

.av-nav-launcher-icon {
  width: 26px;
  height: 26px;
  flex: 0 0 26px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.9;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.av-nav-launcher-label {
  margin-inline: 20px 16px;
  overflow: hidden;
  font-size: 20px;
  font-weight: 400;
  line-height: 24px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.av-nav-launcher:hover .av-nav-launcher-pill {
  background-color: color-mix(in srgb, var(--av-nav-accent) 7%, var(--av-nav-surface));
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--av-nav-accent) 56%, var(--av-nav-border));
}

.av-nav-launcher:active .av-nav-launcher-pill {
  background-color: color-mix(in srgb, var(--av-nav-accent) 14%, var(--av-nav-surface));
}

.av-nav-launcher[aria-expanded="true"] .av-nav-launcher-pill {
  background: color-mix(in srgb, var(--av-nav-accent) 11%, var(--av-nav-surface));
  color: var(--av-nav-text);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--av-nav-accent) 68%, var(--av-nav-border));
}

.av-nav-launcher:focus-visible {
  outline: none;
}

.av-nav-launcher:focus-visible .av-nav-launcher-pill {
  outline: 2px solid var(--av-nav-accent);
  outline-offset: 2px;
}

:host([data-av-selector-health="degraded"]) .av-nav-launcher-pill {
  color: var(--av-nav-danger);
}

:host([data-av-selector-health="degraded"]) .av-nav-launcher-pill::after {
  content: "";
  width: 7px;
  height: 7px;
  margin-inline-start: 8px;
  border-radius: 0;
  background: currentColor;
}

:host([data-av-compact="true"]) .av-nav-launcher {
  justify-content: center;
}

:host([data-av-compact="true"]) .av-nav-launcher-pill {
  width: 50px;
  justify-content: center;
}

:host([data-av-compact="true"]) .av-nav-launcher-label {
  display: none;
}

/* Same single source as the panel: the host attribute already carries the decision, and a media
   query here would override a reader who chose "never". */
:host([data-av-motion="reduce"]) .av-nav-launcher-pill {
  transition: none;
}

@media (forced-colors: active) {
  .av-nav-launcher-pill {
    background: ButtonFace;
    color: ButtonText;
    border: 1px solid ButtonBorder;
    box-shadow: none;
  }
  .av-nav-launcher:focus-visible .av-nav-launcher-pill {
    outline: 2px solid Highlight;
  }
  :host([data-av-selector-health="degraded"]) .av-nav-launcher-pill::after {
    background: CanvasText;
  }
}
`;

export const CONTROL_CENTER_CSS = `
:host {
  direction: ltr;
  --av-bg: rgb(5, 9, 13);
  --av-surface: rgb(10, 16, 22);
  --av-surface-raised: rgb(17, 25, 33);
  --av-border: rgb(43, 56, 67);
  --av-text: rgb(243, 247, 249);
  --av-muted: rgb(163, 175, 185);
  --av-accent: rgb(77, 211, 208);
  --av-on-accent: rgb(4, 16, 22);
  --av-danger: rgb(255, 130, 140);
  --av-danger-fill: rgb(185, 28, 44);
  --av-danger-fill-hover: rgb(158, 22, 36);
  --av-on-danger: rgb(255, 255, 255);
  --av-launcher-surface: rgb(20, 32, 42);
  --av-launcher-surface-hover: rgb(24, 42, 54);
  --av-warn: rgb(248, 190, 100);
  --av-ok: rgb(92, 219, 168);
  color-scheme: dark;
  font-family: TwitterChirp, Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
}

:host([data-av-color-mode="light"]) {
  --av-bg: rgb(237, 243, 246);
  --av-surface: rgb(250, 252, 253);
  --av-surface-raised: rgb(229, 237, 241);
  --av-border: rgb(194, 207, 214);
  --av-text: rgb(15, 24, 31);
  --av-muted: rgb(78, 94, 105);
  --av-accent: rgb(0, 108, 114);
  --av-on-accent: rgb(255, 255, 255);
  --av-danger: rgb(183, 36, 50);
  --av-danger-fill: rgb(179, 28, 44);
  --av-danger-fill-hover: rgb(148, 20, 34);
  --av-warn: rgb(122, 79, 0);
  --av-ok: rgb(0, 115, 75);
  color-scheme: light;
}

:host([data-av-high-contrast="true"]) {
  --av-border: color-mix(in srgb, var(--av-text) 56%, transparent);
  --av-muted: color-mix(in srgb, var(--av-text) 82%, transparent);
}

:host([dir="rtl"]) {
  direction: rtl;
}

.av-shell {
  position: fixed;
  inset: 0;
  pointer-events: none;
}

.av-launcher {
  position: fixed;
  inset-inline-end: 18px;
  bottom: 18px;
  min-width: 78px;
  min-height: 42px;
  border: 1px solid color-mix(in srgb, var(--av-accent) 70%, transparent);
  border-radius: 8px;
  /* Opaque, and deliberately so. This was a translucent accent wash over whatever the page had
     behind it, which worked only because Aviary used to force X dark. With the default now
     "leave X alone", the same wash sat on X's light mode at 1.12:1 against its own near-white
     label, invisible. The launcher is Aviary's own chrome and must not depend on the page.
     Measured in tests/injected-ui-contract.test.mjs by compositing on canvas. */
  background: var(--av-launcher-surface);
  color: var(--av-text);
  box-shadow: 0 12px 34px rgba(0, 0, 0, 0.42);
  cursor: pointer;
  font-weight: 700;
  font-size: 13px;
  line-height: 1.1;
  font-family: inherit;
  letter-spacing: 0;
  pointer-events: auto;
  transition: border-color 150ms ease, background-color 150ms ease;
}

.av-launcher[hidden] {
  display: none !important;
}

.av-launcher:hover {
  border-color: var(--av-accent);
  background: var(--av-launcher-surface-hover);
}

.av-launcher:active {
  background: color-mix(in srgb, var(--av-accent) 12%, var(--av-launcher-surface));
}

:host([data-av-color-mode="light"]) .av-launcher {
  border-color: color-mix(in srgb, var(--av-accent) 70%, var(--av-border));
  background: var(--av-surface-raised, rgb(229, 237, 241));
  color: var(--av-text, rgb(15, 24, 31));
  box-shadow: 0 8px 24px rgba(15, 24, 31, 0.16);
}

:host([data-av-color-mode="light"]) .av-launcher:hover {
  border-color: var(--av-accent);
  background: var(--av-surface, rgb(250, 252, 253));
}

.av-launcher[data-av-selector-health="degraded"] {
  border-color: var(--av-danger);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--av-danger) 18%, transparent), 0 12px 34px rgba(0, 0, 0, 0.42);
}

:host([data-av-color-mode="light"]) .av-launcher[data-av-selector-health="degraded"] {
  border-color: var(--av-danger);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--av-danger) 18%, transparent), 0 8px 24px rgba(15, 24, 31, 0.16);
}

/* The forced-colors block below already lists .av-nav-item and textarea; leaving them out here
   meant the panel's primary navigation fell back to the UA ring in ordinary rendering while every
   control beside it carried Aviary's. */
.av-launcher:focus-visible,
.av-button:focus-visible,
.av-select:focus-visible,
.av-nav-item:focus-visible,
.av-nav-group-toggle:focus-visible,
.av-start-task:focus-visible,
a:focus-visible,
summary:focus-visible,
input:focus-visible,
textarea:focus-visible {
  outline: 2px solid var(--av-accent);
  outline-offset: 3px;
}

.av-overlay {
  display: contents;
}

/* Fields are width: 100% of their column. Without this their padding and border land outside it,
   which pushed text areas past the divider and slid inputs under the button beside them. */
.av-panel,
.av-panel *,
.av-panel *::before,
.av-panel *::after {
  box-sizing: border-box;
}

.av-panel {
  position: fixed;
  inset: 0;
  margin: auto;
  width: min(1280px, calc(100vw - 32px));
  height: min(860px, calc(100vh - 32px));
  overflow: hidden;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--av-border, rgb(43, 56, 67));
  border-radius: 10px;
  background: var(--av-surface, rgb(10, 16, 22));
  box-shadow: 0 28px 88px rgba(0, 0, 0, 0.5);
  pointer-events: auto;
}

/* The UA hides a closed popover with [popover]:not(:popover-open) { display: none }, which is
   UA-origin and therefore loses to the author display: flex above. Without this rule the closed
   panel is laid out and painted full-screen on every page load while inert keeps it dead to
   input -- a settings window that covers X and cannot be dismissed. Authored here so the author
   sheet stops fighting the UA sheet. */
.av-panel:not(:popover-open) {
  display: none;
}

/* The escape hatch for a host with the selector above but no showPopover to satisfy it. The class
   is repeated to carry more weight than the rule it overrides rather than tying with it: this sheet
   lives in a shadow root, so there is no html element here to qualify with, and a tie would be
   settled by source order alone. */
.av-panel.av-popover-unavailable.av-popover-unavailable {
  display: flex;
}

.av-panel::backdrop {
  background: rgba(0, 0, 0, 0.5);
}

/* The panel takes focus when it opens; the UA default paints a hard white halo around the
   whole dialog. Keep the indicator, make it read as a highlighted edge instead. */
.av-panel:focus-visible {
  outline: 2px solid transparent;
  border-color: color-mix(in srgb, var(--av-page-accent, rgb(77, 199, 255)) 34%, var(--av-border));
}

.av-panel-header {
  display: grid;
  grid-template-columns: 220px minmax(320px, 520px) minmax(80px, 1fr);
  align-items: center;
  gap: 20px;
  height: 56px;
  min-height: 56px;
  padding: 8px 18px;
  box-sizing: border-box;
  border-bottom: 1px solid var(--av-border, rgb(47, 51, 54));
  background: color-mix(in srgb, var(--av-surface, rgb(10, 16, 22)) 94%, var(--av-bg));
}

.av-panel-header > .av-button {
  justify-self: end;
}

.av-title-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

/* Quiet by default -- it is a build marker, not a heading. Carries the accent so a reload reads
   as a different build at a glance. */
.av-version {
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--av-muted, rgb(132, 139, 145));
  font-weight: 600;
  font-size: 12px;
  line-height: 1.4;
  font-family: inherit;
  letter-spacing: 0.02em;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.av-title {
  margin: 0;
  color: var(--av-text, rgb(239, 243, 244));
  font-size: 16px;
  line-height: 1.25;
}

.av-subtitle {
  margin: 2px 0 0;
  color: var(--av-muted, rgb(132, 139, 145));
  font-size: 12px;
  line-height: 1.35;
}

.av-button,
.av-select {
  min-height: 34px;
  border: 1px solid var(--av-border, rgb(47, 51, 54));
  border-radius: 8px;
  background: var(--av-surface-raised, rgb(17, 25, 33));
  color: var(--av-text, rgb(239, 243, 244));
  font-weight: 600;
  font-size: 13px;
  line-height: 1.2;
  font-family: inherit;
}

.av-button {
  flex: 0 0 auto;
  max-width: 100%;
  padding: 0 14px;
  white-space: nowrap;
  cursor: pointer;
  transition: border-color 150ms ease, background 150ms ease, color 150ms ease;
}

.av-button:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--av-page-accent, var(--av-accent)) 54%, transparent);
  background: color-mix(in srgb, var(--av-page-accent, var(--av-accent)) 10%, var(--av-surface-raised));
}

.av-button:active:not(:disabled) {
  background: color-mix(in srgb, var(--av-page-accent, var(--av-accent)) 18%, var(--av-surface-raised));
}

.av-button[aria-busy="true"] {
  cursor: progress;
  border-color: color-mix(in srgb, var(--av-page-accent, var(--av-accent)) 50%, var(--av-border));
}

.av-button-primary {
  border-color: color-mix(in srgb, var(--av-page-accent, var(--av-accent)) 82%, white 18%);
  background: color-mix(in srgb, var(--av-page-accent, var(--av-accent)) 78%, white 8%);
  color: var(--av-on-accent);
  box-shadow: none;
}

.av-button-primary:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--av-page-accent, var(--av-accent)) 68%, white 32%);
  background: color-mix(in srgb, var(--av-page-accent, var(--av-accent)) 84%, white 12%);
}

.av-button-primary:active:not(:disabled) {
  background: color-mix(in srgb, var(--av-page-accent, var(--av-accent)) 72%, black 12%);
}

:host([data-av-color-mode="light"]) .av-button-primary:not(:disabled) {
  border-color: var(--av-page-accent, var(--av-accent));
  background: var(--av-page-accent, var(--av-accent));
  color: var(--av-on-accent);
}

:host([data-av-color-mode="light"]) .av-button-primary:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--av-page-accent, var(--av-accent)) 84%, black);
  background: color-mix(in srgb, var(--av-page-accent, var(--av-accent)) 84%, black);
}

.av-button-primary:disabled {
  border-color: var(--av-border);
  background: color-mix(in srgb, var(--av-page-accent, var(--av-accent)) 24%, var(--av-surface-raised));
  color: var(--av-muted);
  box-shadow: none;
}

.av-button:disabled {
  cursor: not-allowed;
  opacity: 0.55;
}

.av-searchbar {
  position: relative;
  min-width: 0;
}

.av-search-icon {
  position: absolute;
  inset-block-start: 50%;
  inset-inline-start: 13px;
  width: 17px;
  height: 17px;
  transform: translateY(-50%);
  fill: none;
  stroke: var(--av-muted, rgb(132, 139, 145));
  stroke-width: 1.8;
  stroke-linecap: round;
  pointer-events: none;
}

.av-search-input {
  width: 100%;
  height: 36px;
  padding-block: 0;
  padding-inline: 40px 14px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: var(--av-surface-raised, rgb(17, 25, 33));
  color: var(--av-text, rgb(239, 243, 244));
  font-size: 13px;
  line-height: 1.4;
  font-family: inherit;
}

.av-search-input::placeholder {
  color: var(--av-muted, rgb(132, 139, 145));
}

.av-search-input:focus-visible {
  border-color: color-mix(in srgb, var(--av-page-accent, rgb(77, 199, 255)) 70%, transparent);
  outline-color: var(--av-page-accent, rgb(77, 199, 255));
}

/* Two panes: a fixed rail and a scrolling content column. Each scrolls independently, so
   moving through a long section never scrolls the section list out of reach. */
.av-panel-body {
  display: grid;
  grid-template-columns: 220px minmax(0, 1fr);
  min-height: 0;
  flex: 1;
  overflow: hidden;
}

.av-nav {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 12px 10px;
  overflow-y: auto;
  /* Reserved so the list does not reflow the moment it becomes scrollable. */
  scrollbar-gutter: stable;
  border-inline-end: 1px solid var(--av-border, rgb(47, 51, 54));
  background: color-mix(in srgb, var(--av-surface, rgb(10, 16, 22)) 94%, var(--av-bg));
  /* The rail scrolls at thirteen sections and a short viewport, and nothing said so -- the last
     item rendered cut through its own baseline, which reads as a rendering fault rather than a
     list with more below. The mask only bites where content actually reaches the bottom edge,
     so a rail that fits is untouched. */
  mask-image: none;
}

.av-nav,
.av-content {
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, var(--av-muted, rgb(132, 139, 145)) 58%, transparent) transparent;
}

.av-nav::-webkit-scrollbar,
.av-content::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}

.av-nav::-webkit-scrollbar-thumb,
.av-content::-webkit-scrollbar-thumb {
  border-radius: 4px;
  background: color-mix(in srgb, var(--av-muted) 58%, transparent);
}

.av-nav-group {
  /* The rail is sized so all twelve sections fit without scrolling at the default panel
     height; a sliced-in-half last item reads as a rendering bug rather than as "more below". */
  margin: 11px 0 4px;
  padding: 0 12px;
  color: var(--av-muted, rgb(132, 139, 145));
  font-size: 12px;
  font-weight: 600;
  line-height: 1.2;
}

.av-nav-group:first-child {
  margin-top: 0;
}

.av-nav-group-toggle {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto 10px;
  align-items: center;
  gap: 7px;
  width: 100%;
  min-height: 34px;
  margin-top: 11px;
  padding-block: 0;
  padding-inline: 10px 8px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  font-family: inherit;
  text-align: start;
  cursor: pointer;
}

.av-nav-group-toggle:hover,
.av-nav-group-toggle:focus-visible {
  border-color: var(--av-border, rgb(47, 51, 54));
  background: var(--av-surface-raised, rgb(22, 24, 28));
  color: var(--av-text, rgb(239, 243, 244));
}

.av-nav-group-toggle::after {
  content: "";
  width: 6px;
  height: 6px;
  border-right: 1.5px solid currentColor;
  border-bottom: 1.5px solid currentColor;
  transform: rotate(45deg) translate(-1px, -1px);
  transition: transform 150ms ease;
}

.av-nav-group-toggle[aria-expanded="true"]::after {
  transform: rotate(225deg) translate(-1px, -1px);
}

.av-nav-group-label {
  min-width: 0;
}

.av-nav-group-count {
  min-width: 20px;
  padding: 2px 4px;
  border: 1px solid var(--av-border, rgb(47, 51, 54));
  border-radius: 4px;
  color: var(--av-muted, rgb(132, 139, 145));
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  line-height: 1.1;
  text-align: center;
}

.av-nav-item {
  position: relative;
  min-height: 33px;
  padding-block: 0;
  padding-inline: 12px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: color-mix(in srgb, var(--av-text) 70%, var(--av-muted));
  font-weight: 600;
  font-size: 14px;
  line-height: 1.2;
  font-family: inherit;
  text-align: start;
  cursor: pointer;
  transition: background-color 150ms ease, color 150ms ease;
}

.av-nav-item::before {
  content: "";
  position: absolute;
  inset-block: 8px;
  inset-inline-start: 4px;
  width: 2px;
  border-radius: 0;
  background: transparent;
}

.av-nav-item:hover {
  background: var(--av-surface-raised);
  color: var(--av-text);
}

.av-nav-item:active {
  background: color-mix(in srgb, var(--av-page-accent, var(--av-accent)) 14%, var(--av-surface-raised));
}

.av-nav-item.is-active {
  background: color-mix(in srgb, var(--av-page-accent, var(--av-accent)) 10%, var(--av-surface-raised));
  color: var(--av-text);
}

.av-nav-item.is-active::before {
  background: var(--av-page-accent, var(--av-accent));
  box-shadow: none;
}

.av-content {
  display: grid;
  align-content: start;
  gap: 12px;
  padding: 16px 28px 22px;
  overflow-y: auto;
  min-height: 0;
  scrollbar-gutter: stable;
  background: var(--av-surface, rgb(10, 16, 22));
}

.av-empty {
  display: grid;
  gap: 6px;
  padding: 24px 4px;
}

.av-empty-title {
  margin: 0;
  color: var(--av-text, rgb(239, 243, 244));
  font-size: 14px;
}

.av-empty-hint {
  margin: 0;
  color: var(--av-muted, rgb(132, 139, 145));
  font-size: 13px;
  line-height: 1.4;
}

.av-section {
  display: grid;
  gap: 10px;
  min-width: 0;
}

.av-page-header {
  display: flex;
  align-items: center;
  gap: 0;
  min-height: 52px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--av-border, rgb(47, 51, 54));
}

.av-page-icon {
  display: none;
}

.av-page-heading-copy {
  display: grid;
  gap: 3px;
  min-width: 0;
}

.av-page-kicker {
  display: none;
}

.av-section-title {
  margin: 0;
  color: var(--av-text, rgb(239, 243, 244));
  font-size: 24px;
  font-weight: 700;
  line-height: 1.12;
  letter-spacing: -0.025em;
}

.av-page-summary {
  margin: 0;
  color: var(--av-muted, rgb(132, 139, 145));
  font-size: 13.5px;
  line-height: 1.4;
  max-width: 760px;
  overflow-wrap: anywhere;
}

/* Rows carry 12px of inline padding so a hovered row has room around its text. The grid gives the
   same 12px back, which keeps that text on the page's own left and right edges. */
.av-page-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: stretch;
  gap: 0;
  min-width: 0;
  margin-inline: -12px;
}

.av-group-title {
  grid-column: 1 / -1;
  margin: 28px 0 2px;
  padding-inline: 12px;
  color: var(--av-text, rgb(239, 243, 244));
  font-size: 15px;
  font-weight: 700;
  line-height: 1.3;
}

.av-group-title:first-child {
  margin-top: 8px;
}

/* What a whole group needs said once, instead of a status row pretending to be a setting. */
.av-group-note {
  grid-column: 1 / -1;
  max-width: 72ch;
  margin: 0 0 6px;
  padding-inline: 12px;
  color: var(--av-muted, rgb(132, 139, 145));
  font-size: 13px;
  line-height: 1.45;
}

.av-start-guide,
.av-start-task-list {
  display: grid;
  min-width: 0;
}

.av-start-task {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  min-height: 56px;
  padding: 9px 12px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  font-family: inherit;
  text-align: start;
  cursor: pointer;
  transition: background-color 150ms ease;
}

.av-start-task:hover {
  background: var(--av-surface-raised, rgb(17, 25, 33));
}

.av-start-task:active {
  background: color-mix(in srgb, var(--av-page-accent, var(--av-accent)) 14%, var(--av-surface-raised, rgb(17, 25, 33)));
}

.av-start-task-copy {
  display: grid;
  gap: 2px;
  min-width: 0;
}

.av-start-task-title {
  color: var(--av-text, rgb(239, 243, 244));
  font-size: 14px;
  font-weight: 600;
  line-height: 1.3;
}

.av-start-task-description {
  color: var(--av-muted, rgb(132, 139, 145));
  font-size: 13px;
  line-height: 1.45;
}

.av-start-task-chevron {
  flex: 0 0 auto;
  width: 8px;
  height: 8px;
  margin-inline-end: 4px;
  border-block-start: 2px solid var(--av-muted, rgb(132, 139, 145));
  border-inline-end: 2px solid var(--av-muted, rgb(132, 139, 145));
  transform: rotate(45deg);
  transition: border-color 150ms ease;
}

:host([dir="rtl"]) .av-start-task-chevron {
  transform: rotate(-45deg);
}

.av-start-task:hover .av-start-task-chevron {
  border-color: var(--av-page-accent, var(--av-accent));
}

.av-row {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  min-width: 0;
  min-height: 52px;
  padding: 9px 12px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  transition: background-color 150ms ease, color 150ms ease;
}

/* The divider is painted inside the row so it stops where the text does. The last row of a group
   has none: the heading or the page end already closes it. */
.av-page-grid > .av-row::after,
.av-start-task::after {
  content: "";
  position: absolute;
  inset-inline: 12px;
  inset-block-end: 0;
  height: 1px;
  background: var(--av-border, rgb(47, 51, 54));
  pointer-events: none;
}

.av-page-grid > .av-row:last-child::after,
.av-page-grid > .av-row:has(+ .av-group-title)::after,
.av-start-task:last-child::after {
  content: none;
}

.av-row:has(> .av-field-error) {
  flex-wrap: wrap;
}

.av-search-count {
  grid-column: 1 / -1;
}

/* Only a row that is itself the control answers the pointer. */
label.av-row:hover {
  background: color-mix(in srgb, var(--av-surface-raised, rgb(22, 24, 28)) 62%, transparent);
}

/* A setting that belongs to the switch above it. While that switch is off the control still works,
   so it can be set up ahead of time, but it reads as resting. */
.av-row[data-av-nested] {
  padding-inline-start: 36px;
}

.av-row[data-av-nested]::after {
  inset-inline-start: 36px;
}

.av-row[data-av-inactive] > .av-toggle-control,
.av-row[data-av-inactive] > .av-select,
.av-row[data-av-inactive] > .av-text-input,
.av-row[data-av-inactive] .av-chip-group {
  opacity: 0.5;
}

.av-row[data-av-inactive]:is(:hover, :focus-within) :is(.av-toggle-control, .av-select, .av-text-input, .av-chip-group) {
  opacity: 1;
}

/* Status rows are a label and a value, not a sentence and a control. */
.av-row-readonly {
  display: grid;
  grid-template-columns: minmax(150px, 220px) minmax(0, 1fr);
  align-items: baseline;
  gap: 4px 24px;
  min-height: 40px;
}

.av-row-readonly > .av-row-label {
  font-weight: 500;
}

.av-row-readonly > .av-row-description {
  max-width: 78ch;
  color: color-mix(in srgb, var(--av-text) 82%, var(--av-muted));
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
  white-space: pre-line;
}

/* Nothing here yet: say so once, then what fills it. */
.av-row-empty {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 2px;
}

.av-row-empty > .av-row-description {
  max-width: 78ch;
  color: var(--av-muted);
}

.av-page-grid > .av-row-stack:not(.av-preset-card),
.av-page-grid > .av-row:has(.av-textarea),
.av-page-grid > .av-row:has(.av-text-input),
.av-page-grid > .av-row:has(.av-file-input),
.av-page-grid > .av-row:has(.av-search-results) {
  grid-column: 1 / -1;
}

.av-row-stack {
  flex-direction: column;
  align-items: stretch;
  gap: 7px;
}

/* Copy on one side, the field on the other. A one-line value gets a one-line field; only text
   areas take the wide column. */
.av-row-stack:has(> .av-text-input),
.av-row-stack:has(> .av-textarea),
.av-row-stack:has(> .av-file-input) {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(220px, 340px);
  align-items: center;
  gap: 8px 24px;
}

.av-row-stack:has(> .av-textarea) {
  grid-template-columns: minmax(210px, 0.8fr) minmax(300px, 1.2fr);
  align-items: start;
}

.av-row-stack:has(> .av-text-input):has(> .av-button, > .av-inline-controls),
.av-row-stack:has(> .av-file-input):has(> .av-button, > .av-inline-controls) {
  grid-template-columns: minmax(0, 1fr) minmax(200px, 340px) auto;
  column-gap: 10px;
}

.av-row-stack:has(> .av-textarea):has(> .av-button) {
  grid-template-columns: minmax(210px, 0.8fr) minmax(280px, 1.2fr) auto;
  column-gap: 10px;
}

.av-row-stack > .av-row-copy {
  padding-inline-end: 14px;
}

.av-row-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
}

.av-row-head > .av-button {
  min-width: 88px;
}

/* Extra reading that belongs to one field, folded until it's wanted. */
.av-disclosure {
  margin-top: 6px;
}

.av-disclosure-summary {
  width: fit-content;
  padding: 3px 6px 3px 0;
  border-radius: 4px;
  color: color-mix(in srgb, var(--av-page-accent, var(--av-accent)) 82%, var(--av-text));
  font-size: 13px;
  font-weight: 600;
  line-height: 1.4;
  cursor: pointer;
}

.av-disclosure-summary:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}

.av-disclosure-summary:focus-visible {
  outline: 2px solid var(--av-page-accent, var(--av-accent));
  outline-offset: 2px;
}

.av-syntax-list {
  display: grid;
  gap: 2px;
  margin: 6px 0 0;
  font-size: 12.5px;
  line-height: 1.45;
}

.av-syntax-list dt {
  color: var(--av-muted, rgb(132, 139, 145));
}

.av-syntax-list dd {
  margin: 0 0 6px;
}

.av-syntax-list code {
  color: var(--av-text);
  font-family: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
  font-size: 12px;
  overflow-wrap: anywhere;
}

.av-section[data-av-section="library"] .av-row-stack:has(> .av-library-media-actions) {
  grid-template-columns: minmax(320px, 1fr) auto;
}

.av-section[data-av-section="library"] .av-row-stack:has(> .av-library-media-actions) > .av-row-copy {
  grid-column: 1 / -1;
}

.av-row-stack:has(> .av-textarea) > .av-button {
  margin-top: 2px;
}

.av-rule-set-row {
  display: grid;
  grid-template-columns: minmax(210px, 0.8fr) minmax(300px, 1.2fr);
  align-items: start;
  gap: 8px 24px;
}

.av-rule-set-editor {
  display: grid;
  gap: 8px;
  min-width: 0;
}

.av-rule-set-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.av-rule-set-actions .av-button {
  min-width: 0;
  min-height: 32px;
  padding-inline: 10px;
}

.av-rule-set-preview {
  min-height: 18px;
  color: var(--av-muted, rgb(132, 139, 145));
  font-size: 12px;
  line-height: 1.35;
}

.av-rule-set-preview[data-av-state="error"] {
  color: var(--av-danger, rgb(244, 33, 46));
}

.av-preservation-row {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: minmax(280px, 1fr) auto;
  align-items: center;
  min-height: 64px;
}

.av-preservation-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  align-items: center;
  gap: 6px;
}

.av-preservation-actions .av-button {
  min-width: 0;
  min-height: 34px;
  padding-inline: 12px;
}

a.av-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  text-decoration: none;
}

.av-preset-card {
  display: grid;
  grid-template-columns: minmax(260px, 1.2fr) minmax(280px, 1fr) auto;
  align-items: center;
  gap: 24px;
  min-height: 68px;
}

.av-preset-header {
  display: flex;
  align-items: start;
  gap: 10px;
  min-width: 0;
}

.av-preset-icon {
  flex: 0 0 auto;
  width: 28px;
  height: 28px;
  padding: 2px;
  box-sizing: border-box;
  fill: none;
  stroke: color-mix(in srgb, var(--av-text) 70%, var(--av-muted));
  stroke-width: 1.65;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.av-preset-card .av-row-description {
  display: block;
  overflow: visible;
}

.av-preset-highlights {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 4px 14px;
}

.av-preset-highlight {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 4px;
  min-width: 0;
  font-size: 12px;
  line-height: 1.2;
}

.av-preset-highlight-label {
  color: var(--av-muted, rgb(132, 139, 145));
  white-space: normal;
}

.av-preset-highlight-value {
  flex: 0 0 auto;
  color: var(--av-text);
  font-weight: 600;
}

/* Text fields and textareas want the full row width; an action button does not. At the old
   386px panel a stretched button looked deliberate. At 780px it reads as a banner. */
.av-row-stack > .av-button {
  align-self: start;
  width: auto;
}

.av-row-stack:has(> .av-text-input, > .av-file-input) > .av-button,
.av-row-stack.av-preset-card > .av-button {
  align-self: center;
}

.av-textarea,
.av-text-input {
  width: 100%;
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid color-mix(in srgb, var(--av-border) 74%, var(--av-muted));
  border-radius: 8px;
  background: var(--av-bg);
  color: var(--av-text);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.45;
  transition: border-color 150ms ease;
}

:host([data-av-color-mode="light"]) :is(.av-textarea, .av-text-input) {
  background: white;
}

.av-textarea::placeholder,
.av-text-input::placeholder {
  color: var(--av-muted);
  opacity: 1;
}

/* Rules, patterns, CSS and templates are code. Names, handles and searches aren't. */
.av-rule-set-input,
.av-row[data-av-code] > :is(.av-textarea, .av-text-input) {
  font-family: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
  font-size: 12.5px;
}

.av-rule-set-input::placeholder {
  font-family: system-ui, "Segoe UI", sans-serif;
}

.av-text-input:is([type="number"], [type="time"]) {
  justify-self: end;
  width: 112px;
  font-variant-numeric: tabular-nums;
}

/* "12:00 PM" plus the browser's clock button. */
.av-text-input[type="time"] {
  width: 136px;
}

.av-text-input[type="date"] {
  width: 150px;
  font-variant-numeric: tabular-nums;
}

:host(:not([data-av-color-mode="light"])) .av-text-input:is([type="date"], [type="time"], [type="datetime-local"]) {
  color-scheme: dark;
}

/* A template, a rule or an address reads left to right even in an Arabic panel. Each line takes its
   direction from its own text. A lone number has none, and would leave the edge it belongs to. */
:host([dir="rtl"]) :is(.av-textarea, .av-text-input:not([type="number"])) {
  unicode-bidi: plaintext;
}

.av-textarea:hover:not(:disabled),
.av-text-input:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--av-page-accent, var(--av-accent)) 44%, var(--av-border));
}

.av-textarea:disabled,
.av-text-input:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.av-textarea {
  min-height: 76px;
  resize: vertical;
}

.av-text-input {
  height: 34px;
  padding-block: 0;
}

.av-text-input[aria-invalid="true"],
.av-textarea[aria-invalid="true"],
.av-cleanup-number[aria-invalid="true"] {
  border-color: var(--av-danger);
}

.av-field-error {
  grid-column: 1 / -1;
  flex: 1 0 100%;
  text-align: end;
  color: var(--av-danger, rgb(255, 130, 140));
  font-size: 12px;
  line-height: 1.35;
}

.av-field-error[hidden] {
  display: none;
}

/* Lines a list keeps but can't use. Amber, because the save still goes through. */
.av-line-notice {
  grid-column: 2 / -1;
}

.av-line-notice:empty {
  display: none;
}

.av-line-problems {
  display: grid;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
  color: var(--av-warn);
  font-size: 12px;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.av-rule-set-preview .av-line-problems {
  color: inherit;
}

.av-line-problems strong {
  font-weight: 700;
}

.av-file-input {
  width: 100%;
  min-width: 0;
  color: var(--av-muted, rgb(132, 139, 145));
  font-family: inherit;
  font-size: 13px;
  line-height: 1.4;
}

.av-file-input::file-selector-button {
  min-height: 34px;
  margin-inline-end: 12px;
  padding: 0 14px;
  border: 1px solid var(--av-border);
  border-radius: 8px;
  background: var(--av-surface-raised);
  color: var(--av-text);
  font-family: inherit;
  font-size: inherit;
  font-weight: 600;
  cursor: pointer;
  transition: border-color 150ms ease, background-color 150ms ease;
}

.av-file-input:hover::file-selector-button {
  border-color: color-mix(in srgb, var(--av-page-accent, var(--av-accent)) 54%, transparent);
}

.av-search-results {
  display: grid;
  gap: 6px;
  max-height: min(420px, 56vh);
  overflow: auto;
}

.av-bookmark-search > .av-search-results {
  max-height: min(560px, 62vh);
}

.av-row-stack > .av-search-note,
.av-row-stack > .av-search-results {
  grid-column: 1 / -1;
}

.av-library-media-actions {
  align-items: center;
  justify-content: flex-end;
  flex-wrap: nowrap;
}

.av-library-media-actions > .av-inline-controls {
  align-items: center;
  white-space: nowrap;
}

.av-library-media-actions .av-library-media-download {
  flex: 0 0 auto;
  min-width: 132px;
}

.av-library-media-count {
  min-width: 54px;
  text-align: end;
  white-space: nowrap;
}

.av-search-hit {
  display: grid;
  gap: 2px;
  padding: 6px 8px;
  border: 0;
  border-inline-start: 2px solid color-mix(in srgb, var(--av-page-accent, var(--av-accent)) 58%, transparent);
  border-radius: 0;
  background: color-mix(in srgb, var(--av-surface-raised) 66%, transparent);
}

.av-search-hit > .av-pill {
  justify-self: start;
  margin: 2px 0;
}

.av-bookmark-kept {
  display: flex;
  flex-wrap: wrap;
  gap: 0 14px;
  overflow-wrap: anywhere;
}

.av-bookmark-kept > .av-row-description {
  color: color-mix(in srgb, var(--av-text) 82%, var(--av-muted));
}

.av-bookmark-editor {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin-top: 6px;
}

.av-bookmark-editor[hidden] {
  display: none;
}

.av-bookmark-editor > .av-button {
  justify-self: start;
}

.av-bookmark-caption {
  display: grid;
  gap: 4px;
  color: var(--av-muted);
  font-size: 12px;
  line-height: 1.4;
}

.av-bookmark-wide {
  grid-column: 1 / -1;
}

.av-bookmark-notes {
  min-height: 54px;
}

.av-bookmark-hit > .av-inline-controls {
  flex-wrap: wrap;
  margin-top: 4px;
}

.av-textarea:focus-visible {
  outline: 2px solid var(--av-accent);
  outline-offset: 2px;
}

.av-row-stack.av-bookmark-search:has(> .av-text-input) {
  grid-template-columns: minmax(0, 1fr) minmax(220px, 340px);
  column-gap: 24px;
}

.av-bookmark-search > .av-row-copy {
  padding-inline-end: 0;
}

.av-bookmark-search > .av-inline-controls {
  grid-column: 1 / -1;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 20px;
}

.av-chip-group {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.av-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 30px;
  padding: 4px 10px;
  border: 1px solid var(--av-border);
  border-radius: 6px;
  background: var(--av-surface-raised);
  color: var(--av-text);
  cursor: pointer;
  font-size: 12px;
  line-height: 1.2;
  transition: border-color 150ms ease, background-color 150ms ease;
}

.av-chip:hover {
  border-color: color-mix(in srgb, var(--av-page-accent, var(--av-accent)) 54%, var(--av-border));
}

.av-chip:has(input:checked) {
  border-color: color-mix(in srgb, var(--av-page-accent, var(--av-accent)) 64%, var(--av-border));
  background: color-mix(in srgb, var(--av-page-accent, var(--av-accent)) 12%, var(--av-surface-raised));
}

.av-chip:has(input:focus-visible) {
  outline: 2px solid var(--av-accent);
  outline-offset: 2px;
}

.av-chip input[type="checkbox"] {
  width: 16px;
  height: 16px;
}

.av-chip-label {
  font-weight: 600;
}

.av-row-copy {
  display: grid;
  flex: 0 1 auto;
  gap: 2px;
  min-width: 0;
  max-width: 72ch;
}

.av-inline-controls {
  display: flex;
  flex: 0 0 auto;
  gap: 8px;
}

.av-row > .av-button,
.av-row > .av-inline-controls > .av-button {
  min-width: 88px;
}

.av-row-label {
  color: var(--av-text, rgb(239, 243, 244));
  font-size: 14px;
  font-weight: 600;
  line-height: 1.35;
}

/* Descriptions are never clamped: some carry syntax a reader needs in full, such as the filter
   rule grammar, and a clamp gave no way to expand them. The a11y sweep fails on any clipping.
   overflow-wrap: anywhere lets a long address (Ollama's endpoint) break, so at 320px it can't widen the grid
   track and push the row sideways. */
.av-row-description {
  color: var(--av-muted, rgb(132, 139, 145));
  font-size: 13px;
  line-height: 1.45;
  overflow-wrap: anywhere;
  text-wrap: pretty;
}

/* One checkbox everywhere. The native box ignored the panel's radius and stayed grey on dark
   surfaces, so an unticked option read as disabled. */
input[type="checkbox"] {
  display: inline-grid;
  flex: 0 0 auto;
  place-content: center;
  width: 18px;
  height: 18px;
  margin: 0;
  border: 1.5px solid color-mix(in srgb, var(--av-muted) 82%, var(--av-border));
  border-radius: 4px;
  background: var(--av-bg);
  appearance: none;
  cursor: pointer;
  transition: border-color 150ms ease, background-color 150ms ease;
}

:host([data-av-color-mode="light"]) input[type="checkbox"]:not(:checked) {
  background: white;
}

input[type="checkbox"]::before {
  content: "";
  width: 10px;
  height: 10px;
  background: var(--av-on-accent);
  clip-path: polygon(14% 44%, 0 62%, 42% 100%, 100% 20%, 82% 4%, 39% 68%);
  transform: scale(0);
  transition: transform 150ms ease;
}

input[type="checkbox"]:checked {
  border-color: var(--av-page-accent, var(--av-accent));
  background: var(--av-page-accent, var(--av-accent));
}

input[type="checkbox"]:checked::before {
  transform: scale(1);
}

input[type="checkbox"]:hover:not(:disabled) {
  border-color: var(--av-page-accent, var(--av-accent));
}

input[type="checkbox"]:disabled {
  cursor: not-allowed;
  opacity: 0.55;
}

.av-toggle-control {
  position: relative;
  flex: 0 0 38px;
  width: 38px;
  height: 22px;
}

.av-toggle-control > input[type="checkbox"] {
  position: absolute;
  inset: 0;
  z-index: 1;
  width: 100%;
  height: 100%;
  margin: 0;
  appearance: none;
  opacity: 0;
  cursor: pointer;
}

.av-toggle-control > input[type="checkbox"]:disabled {
  cursor: not-allowed;
}

.av-toggle {
  position: absolute;
  inset: 0;
  border: 1px solid color-mix(in srgb, var(--av-border) 70%, var(--av-text) 30%);
  border-radius: 6px;
  background: color-mix(in srgb, var(--av-surface) 78%, black);
  transition: border-color 150ms ease, background 150ms ease;
}

:host([data-av-color-mode="light"]) .av-toggle {
  background: color-mix(in srgb, var(--av-border) 42%, var(--av-surface-raised));
}

.av-toggle::before {
  content: "";
  position: absolute;
  inset-block-start: 3px;
  inset-inline-start: 3px;
  width: 14px;
  height: 14px;
  border-radius: 4px;
  background: var(--av-muted);
  transition: transform 150ms ease, background 150ms ease;
}

.av-toggle-control > input[type="checkbox"]:checked + .av-toggle {
  border-color: color-mix(in srgb, var(--av-page-accent, var(--av-accent)) 72%, transparent);
  background: color-mix(in srgb, var(--av-page-accent, var(--av-accent)) 28%, var(--av-surface));
}

.av-toggle-control > input[type="checkbox"]:checked + .av-toggle::before {
  background: var(--av-page-accent, var(--av-accent));
  transform: translateX(16px);
}

:host([dir="rtl"]) .av-toggle-control > input[type="checkbox"]:checked + .av-toggle::before {
  transform: translateX(-16px);
}

.av-toggle-control > input[type="checkbox"]:focus-visible + .av-toggle {
  outline: 2px solid var(--av-page-accent, var(--av-accent));
  outline-offset: 2px;
}

.av-toggle-control > input[type="checkbox"]:disabled + .av-toggle {
  opacity: 0.45;
  cursor: not-allowed;
  border-color: var(--av-border, rgb(47, 51, 54));
  background: var(--av-surface-raised, rgb(17, 25, 33));
}

.av-row:has(> .av-toggle-control > input[type="checkbox"]:disabled) {
  cursor: not-allowed;
}

.av-inline-toggle {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  color: var(--av-text, rgb(243, 247, 249));
  font-size: 13px;
  cursor: pointer;
}

.av-inline-field {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--av-muted);
  font-size: 13px;
}

.av-media-review {
  grid-column: 1 / -1;
  display: grid;
  gap: 10px;
  padding: 12px 14px;
  margin-block: 6px;
  border: 1px solid var(--av-border, rgb(43, 56, 67));
  border-radius: 8px;
  background: var(--av-surface-raised, rgb(17, 25, 33));
  color: var(--av-text, rgb(243, 247, 249));
}

.av-media-review[hidden] {
  display: none;
}

.av-media-review-list,
.av-media-review-skipped {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 6px;
  max-height: 220px;
  overflow-y: auto;
  border-block: 1px solid var(--av-border, rgb(43, 56, 67));
  padding-block: 8px;
}

.av-media-review-item {
  font-size: 12.5px;
  line-height: 1.4;
  color: var(--av-text, rgb(243, 247, 249));
}

.av-media-review-skipped .av-media-review-item {
  color: var(--av-muted, rgb(163, 175, 185));
}

.av-media-review-label {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
}

/* One width for every picker, so their edges line up down the page instead of tracking the longest
   option in each list. */
.av-select {
  flex: 0 0 auto;
  width: 208px;
  max-width: 100%;
  padding: 0 10px;
  text-overflow: ellipsis;
  cursor: pointer;
  transition: border-color 150ms ease, background-color 150ms ease;
}

.av-select:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--av-page-accent, var(--av-accent)) 54%, var(--av-border));
}

.av-select:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.av-button-danger {
  border-color: color-mix(in srgb, var(--av-danger-fill) 82%, white 18%);
  background: var(--av-danger-fill);
  color: var(--av-on-danger);
}

.av-button-danger:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--av-danger-fill-hover) 76%, white 24%);
  background: var(--av-danger-fill-hover);
  color: var(--av-on-danger);
}

.av-button-danger:active:not(:disabled) {
  background: color-mix(in srgb, var(--av-danger-fill-hover) 88%, black);
}

/* A destructive action that can't run yet shouldn't be the loudest thing on the page. */
.av-button-danger:disabled {
  border-color: var(--av-border);
  background: var(--av-surface-raised);
  color: var(--av-muted);
  opacity: 0.7;
}

.av-cleanup-workspace,
.av-cleanup-advanced {
  grid-column: 1 / -1;
  margin: 6px 12px 0;
  border: 1px solid var(--av-border, rgb(47, 51, 54));
  border-radius: 8px;
  background: color-mix(in srgb, var(--av-surface-raised, rgb(22, 24, 28)) 68%, transparent);
}

.av-cleanup-workspace + .av-cleanup-advanced {
  margin-top: 12px;
}

.av-cleanup-categories {
  grid-column: 1 / -1;
  margin: 0;
}

.av-cleanup-categories > legend {
  padding: 0;
}

.av-cleanup-category-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  width: 100%;
}

.av-cleanup-category {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  min-width: 0;
  padding: 10px;
  border: 1px solid var(--av-border);
  border-radius: 8px;
  background: var(--av-surface);
  cursor: pointer;
  transition: border-color 150ms ease, background-color 150ms ease;
}

.av-cleanup-category:hover:not(:has(input:disabled)) {
  border-color: color-mix(in srgb, var(--av-page-accent, var(--av-accent)) 46%, var(--av-border));
}

.av-cleanup-category:has(input:checked) {
  border-color: color-mix(in srgb, var(--av-page-accent, var(--av-accent)) 64%, transparent);
  background: color-mix(in srgb, var(--av-page-accent, var(--av-accent)) 8%, var(--av-surface));
}

.av-cleanup-category:has(input:disabled) {
  cursor: not-allowed;
  opacity: 0.62;
}

.av-cleanup-category input {
  flex: 0 0 auto;
  margin: 1px 0 0;
}

.av-cleanup-category-copy {
  display: grid;
  gap: 3px;
  min-width: 0;
}

.av-cleanup-category-title {
  color: var(--av-text, rgb(239, 243, 244));
  font-size: 13.5px;
  font-weight: 600;
}

.av-cleanup-category-description {
  color: var(--av-muted, rgb(132, 139, 145));
  font-size: 12px;
  line-height: 1.4;
}

.av-cleanup-number {
  width: 96px;
  min-height: 34px;
  padding: 0 10px;
  border: 1px solid var(--av-border);
  border-radius: 8px;
  background: var(--av-surface-raised);
  color: var(--av-text);
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.2;
  transition: border-color 150ms ease;
}

.av-cleanup-number:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--av-page-accent, var(--av-accent)) 46%, var(--av-border));
}

.av-cleanup-number:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.av-cleanup-workspace {
  display: grid;
  gap: 12px;
  padding: 14px;
  border-color: color-mix(in srgb, var(--av-danger) 34%, var(--av-border));
}

.av-cleanup-irreversible {
  padding: 8px 12px;
  border-inline-start: 3px solid var(--av-warn);
  border-radius: 6px;
  background: color-mix(in srgb, var(--av-warn) 10%, var(--av-surface));
  color: var(--av-text);
  font-size: 12.5px;
  line-height: 1.45;
}

.av-cleanup-guidance.av-cleanup-selection-hint,
.av-cleanup-unreachable {
  color: var(--av-muted);
  font-size: 12.5px;
  line-height: 1.45;
}

.av-cleanup-archive-outcomes {
  margin-top: 4px;
  font-size: 12.5px;
}

.av-cleanup-archive-outcomes > summary {
  color: var(--av-text);
  font-weight: 600;
  cursor: pointer;
}

.av-cleanup-archive-list {
  margin: 6px 0 0;
  padding-inline-start: 18px;
  max-height: 180px;
  overflow-y: auto;
  color: var(--av-muted);
  font-size: 12px;
  line-height: 1.45;
}

.av-cleanup-buttons {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.av-cleanup-guidance {
  color: var(--av-text, rgb(239, 243, 244));
  font-size: 13px;
  line-height: 1.45;
}

.av-cleanup-primary-action {
  min-width: 180px;
  min-height: 42px;
  padding-inline: 22px;
  font-size: 14px;
  font-weight: 700;
}

.av-cleanup-advanced {
  overflow: hidden;
}

.av-cleanup-advanced-summary {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 48px;
  padding: 10px 14px;
  list-style: none;
  color: var(--av-text);
  cursor: pointer;
  transition: background-color 150ms ease;
}

.av-cleanup-advanced-summary::-webkit-details-marker {
  display: none;
}

.av-cleanup-advanced-summary::before {
  content: "";
  flex: 0 0 auto;
  width: 7px;
  height: 7px;
  margin-inline-start: 2px;
  border-block-start: 2px solid var(--av-muted, rgb(132, 139, 145));
  border-inline-end: 2px solid var(--av-muted, rgb(132, 139, 145));
  transform: rotate(45deg);
  transition: transform 150ms ease;
}

:host([dir="rtl"]) .av-cleanup-advanced-summary::before {
  transform: rotate(-45deg);
}

.av-cleanup-advanced[open] > .av-cleanup-advanced-summary::before,
:host([dir="rtl"]) .av-cleanup-advanced[open] > .av-cleanup-advanced-summary::before {
  transform: rotate(135deg);
}

.av-cleanup-advanced-summary:hover {
  background: color-mix(in srgb, var(--av-page-accent, var(--av-accent)) 6%, transparent);
}

.av-cleanup-advanced-summary:focus-visible {
  outline: 2px solid var(--av-page-accent, var(--av-accent));
  outline-offset: -3px;
}

.av-cleanup-advanced-copy {
  display: grid;
  gap: 2px;
}

.av-cleanup-advanced-title {
  font-size: 13px;
  line-height: 1.3;
}

.av-cleanup-advanced-description {
  color: var(--av-muted, rgb(132, 139, 145));
  font-size: 12px;
  line-height: 1.4;
}

.av-cleanup-advanced-body {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 16px;
  padding: 0 12px 12px;
}

.av-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  margin-inline-start: 6px;
  border: 1px solid var(--av-border);
  border-radius: 6px;
  background: var(--av-surface-raised);
  color: var(--av-text);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.3;
  vertical-align: middle;
}

.av-pill[data-av-unavailable="true"] {
  border-color: color-mix(in srgb, var(--av-warn) 56%, var(--av-border));
  background: color-mix(in srgb, var(--av-warn) 14%, var(--av-surface-raised));
  color: var(--av-warn);
}

.av-cleanup-advanced-body .av-row {
  min-width: 0;
}

/* Half a page is too narrow for a menu beside its description. */
.av-cleanup-advanced-body > .av-row:has(> .av-select) {
  flex-wrap: wrap;
}

.av-cleanup-advanced-body > .av-row:has(> .av-select) > .av-row-copy {
  flex-basis: 100%;
}

.av-transaction-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  min-height: 54px;
  padding: 8px 18px;
  border-top: 1px solid var(--av-border, rgb(47, 51, 54));
  background: color-mix(in srgb, var(--av-surface, rgb(10, 16, 22)) 94%, var(--av-bg));
  box-shadow: none;
}

.av-transaction-status {
  display: grid;
  flex: 1 1 auto;
  gap: 2px;
  min-width: 0;
}

.av-status {
  display: flex;
  align-items: center;
  flex: 1 1 auto;
  gap: 8px;
  min-width: 0;
  color: var(--av-muted, rgb(132, 139, 145));
  font-size: 13px;
  line-height: 1.3;
}

.av-transaction-hint {
  color: var(--av-muted, rgb(132, 139, 145));
  font-size: 12px;
  line-height: 1.35;
}

.av-transaction-actions {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 8px;
}

.av-transaction-actions .av-button {
  min-width: 82px;
}

.av-status::before {
  content: "";
  flex: 0 0 7px;
  width: 7px;
  height: 7px;
  border-radius: 0;
  background: var(--av-ok);
  box-shadow: none;
}

.av-status[data-state="dirty"] {
  color: var(--av-warn);
}

.av-status[data-state="dirty"]::before {
  background: var(--av-warn);
  box-shadow: none;
}

.av-status[data-state="saving"]::before {
  background: var(--av-page-accent, var(--av-accent));
  box-shadow: none;
}

.av-status[data-state="error"] {
  color: var(--av-danger);
}

.av-status[data-state="error"]::before {
  background: var(--av-danger);
  box-shadow: none;
}

/* Touch and viewport rules must live in this stylesheet: a sheet in document.head cannot
   reach into the shadow root, so the page-level av-touch / av-mobile classes never styled
   these controls. Media queries evaluate against the viewport and do work here. */
@media (pointer: coarse) {
  .av-row {
    min-height: 56px;
  }

  .av-button,
  .av-select,
  .av-nav-item,
  .av-nav-group-toggle,
  .av-search-input,
  .av-cleanup-number {
    min-height: 44px;
  }

  .av-chip {
    min-height: 44px;
  }

  .av-text-input {
    height: 44px;
  }

  input[type="checkbox"] {
    width: 24px;
    height: 24px;
  }

  .av-chip input[type="checkbox"] {
    width: 18px;
    height: 18px;
  }
}

/*
 * Windows High Contrast and any other forced-colors mode.
 *
 * The UA overrides author colours, drops non-url() background-image to none, and drops box-shadow
 * to none. This panel signalled a great deal through exactly those three, so before this block a
 * forced-colors user got a settings cockpit whose controls were largely indistinguishable from each
 * other -- worst of all the toggle, which carried its entire on/off state in a background colour
 * and a background-coloured ::before knob.
 *
 * The toggle is the important case and the fix is to stop competing with the UA: the real checkbox
 * is normally opacity:0 with appearance:none, so here it is handed back its native rendering and
 * the painted track is hidden. The UA draws a checked box in system colours that are guaranteed to
 * contrast, which no author styling can promise. System colours also follow *native* element
 * semantics rather than ARIA roles, so a styled span could never have earned ButtonText here.
 *
 * Everywhere else, borders replace the shadows and tints that carried structure.
 */
@media (forced-colors: active) {
  .av-toggle-control > input[type="checkbox"] {
    opacity: 1;
    appearance: auto;
    inset: auto;
    /* A native box inside the grid the custom one uses has no width of its own, so auto drew
       nothing at all. */
    display: inline-block;
    width: 18px;
    height: 18px;
    position: static;
  }

  input[type="checkbox"] {
    appearance: auto;
  }

  input[type="checkbox"]::before {
    content: none;
  }

  .av-start-task-chevron {
    border-color: ButtonText;
  }

  .av-toggle {
    display: none;
  }

  .av-toggle-control {
    flex-basis: auto;
    width: auto;
    display: flex;
    justify-content: flex-end;
    align-items: center;
  }

  /* Structure that was carried by elevation or tint needs an explicit edge. */
  .av-panel,
  .av-row,
  .av-button,
  .av-select,
  .av-chip,
  .av-pill,
  .av-preset-card,
  .av-start-task,
  .av-nav-group-toggle,
  .av-transaction-bar,
  .av-nav-launcher-pill,
  .av-cleanup-workspace,
  .av-cleanup-advanced,
  .av-cleanup-category,
  .av-cleanup-irreversible,
  .av-media-review,
  .av-search-hit,
  input,
  textarea {
    border: 1px solid ButtonBorder;
  }

  .av-panel,
  .av-row,
  .av-preset-card {
    background: Canvas;
    color: CanvasText;
  }

  .av-button {
    background: ButtonFace;
    color: ButtonText;
  }

  .av-button:disabled,
  .av-select:disabled,
  .av-text-input:disabled,
  .av-textarea:disabled,
  .av-cleanup-number:disabled {
    opacity: 1;
    color: GrayText;
    border-color: GrayText;
  }

  .av-text-input[aria-invalid="true"],
  .av-textarea[aria-invalid="true"],
  .av-cleanup-number[aria-invalid="true"] {
    border: 2px dashed Highlight;
  }

  /* A selected destination was distinguished only by its background tint. */
  .av-nav-item[aria-current="page"],
  .av-nav-item[aria-current="true"],
  .av-nav-item.is-active {
    background: Highlight;
    color: HighlightText;
    forced-color-adjust: none;
  }

  /* The focus ring must not be the same colour as an ordinary border. */
  .av-launcher:focus-visible,
  .av-button:focus-visible,
  .av-select:focus-visible,
  .av-nav-item:focus-visible,
  .av-nav-group-toggle:focus-visible,
  .av-start-task:focus-visible,
  .av-cleanup-advanced-summary:focus-visible,
  a:focus-visible,
  summary:focus-visible,
  input:focus-visible,
  textarea:focus-visible {
    outline: 2px solid Highlight;
    outline-offset: 2px;
  }

  /* Status tone was colour-only; keep the text and let the UA colour it. */
  .av-status {
    padding: 2px 6px;
    border: 1px solid ButtonBorder;
  }

  /*
   * Keep the commit bar edge explicit when the UA replaces the authored surface colours.
   */
  .av-transaction-bar {
    background: Canvas;
    color: CanvasText;
  }
}

@media (max-width: 1100px) {
  .av-panel {
    width: min(960px, calc(100vw - 32px));
  }

  .av-panel-body {
    grid-template-columns: 190px minmax(0, 1fr);
  }

  .av-content {
    padding-inline: 20px;
  }

  .av-preset-card {
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 6px 14px;
  }

  .av-preset-card > .av-button {
    grid-area: 1 / 2;
  }

  /* Under the description, past the icon. */
  .av-preset-highlights {
    grid-column: 1 / -1;
    justify-content: flex-start;
    padding-inline-start: 38px;
  }

}

@media (max-width: 900px) {
  /* Keep form rows usable before the compact rail breakpoint. The old three-column minimums
     were wider than the content pane once the browser reserved space for its scrollbar. */
  .av-row-stack:has(> .av-text-input),
  .av-row-stack:has(> .av-textarea),
  .av-row-stack:has(> .av-file-input),
  .av-row-stack:has(> .av-text-input):has(> .av-button, > .av-inline-controls),
  .av-row-stack:has(> .av-file-input):has(> .av-button, > .av-inline-controls),
  .av-row-stack:has(> .av-textarea):has(> .av-button),
  .av-row-stack.av-bookmark-search:has(> .av-text-input),
  .av-rule-set-row {
    grid-template-columns: minmax(0, 1fr);
  }

  /* A field and its one button share a line. A list's button goes under the box. */
  .av-row-stack:has(> :is(.av-text-input, .av-file-input)):has(> .av-button, > .av-field-actions) {
    grid-template-columns: minmax(0, 1fr) auto;
  }

  .av-row-stack:has(> :is(.av-text-input, .av-file-input)):has(> .av-button, > .av-field-actions) > .av-row-copy {
    grid-column: 1 / -1;
  }

  .av-row-stack:has(> .av-textarea) > .av-button {
    justify-self: start;
  }

  .av-text-input[type="number"] {
    justify-self: start;
  }

  .av-field-error {
    text-align: start;
  }

  .av-line-notice {
    grid-column: 1 / -1;
  }

  .av-row-stack:has(> .av-textarea) > .av-rule-set-actions,
  .av-row-stack:has(> .av-textarea) > .av-rule-set-preview {
    grid-column: 1 / -1;
  }

  .av-rule-set-actions {
    justify-content: flex-start;
  }

  .av-section[data-av-section="library"] .av-row-stack:has(> .av-library-media-actions) {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 760px) {
  .av-inline-field {
    flex: 1 1 100%;
  }

  .av-inline-field > span {
    flex: 0 0 90px;
  }

  .av-inline-field > .av-text-input {
    flex: 1 1 auto;
  }

  .av-launcher {
    inset-inline-end: 12px;
    bottom: 12px;
    min-width: 92px;
    min-height: 48px;
  }

  /* Sized by its insets, not by viewport units: 100vw counts the page's scrollbar. */
  .av-panel {
    width: auto;
    height: auto;
    margin: 8px;
  }

  .av-panel-header {
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 10px 12px;
    height: auto;
    min-height: 0;
    padding: 12px;
  }

  .av-searchbar {
    grid-column: 1 / -1;
    grid-row: 2;
  }

  .av-subtitle {
    display: none;
  }

  /* No room for a side rail. It becomes a horizontal strip of chips above the content, which
     keeps every section one tap away instead of hiding them behind a menu. */
  .av-panel-body {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
  }

  .av-nav {
    flex-direction: row;
    gap: 6px;
    padding: 10px 12px;
    overflow-x: auto;
    overflow-y: hidden;
    border-inline-end: 0;
    border-bottom: 1px solid var(--av-border, rgb(47, 51, 54));
    mask-image: none;
    scrollbar-width: none;
  }

  .av-nav::-webkit-scrollbar {
    display: none;
  }

  .av-nav-item {
    flex: 0 0 auto;
    min-height: 44px;
  }

  /* Static group headings only make sense stacked. The More tools disclosure remains reachable. */
  .av-nav-group:not(.av-nav-group-toggle) {
    display: none;
  }

  .av-nav-group-toggle {
    display: grid;
    flex: 0 0 auto;
    width: auto;
    min-height: 44px;
    margin: 0;
    padding-inline: 12px 10px;
    border-color: var(--av-border, rgb(47, 51, 54));
    color: var(--av-muted, rgb(132, 139, 145));
  }

  .av-content {
    padding: 18px 14px 22px;
  }

  .av-transaction-bar {
    gap: 10px;
    padding: 9px 12px;
  }

  .av-transaction-actions .av-button {
    min-width: 72px;
    padding-inline: 10px;
  }

  .av-page-header {
    gap: 12px;
    padding-bottom: 14px;
  }

  .av-page-icon {
    width: 42px;
    height: 42px;
    padding: 9px;
  }

  .av-section-title {
    font-size: 21px;
  }

  .av-cleanup-category-grid,
  .av-cleanup-advanced-body {
    grid-template-columns: minmax(0, 1fr);
  }

  .av-rule-set-preview {
    grid-column: auto;
  }

  .av-preservation-row {
    grid-template-columns: minmax(0, 1fr);
    align-items: stretch;
  }

  .av-preservation-actions {
    justify-content: flex-start;
  }

  .av-section[data-av-section="library"] .av-row-stack:has(> .av-library-media-actions) {
    grid-template-columns: minmax(0, 1fr);
  }

  .av-row-readonly {
    grid-template-columns: minmax(0, 1fr);
    row-gap: 2px;
  }

  .av-library-media-actions {
    justify-content: flex-start;
    flex-wrap: wrap;
  }

  .av-library-media-count {
    text-align: start;
  }

}

/* A phone, or a window about as narrow. The panel fills it like the dialogs do at the same width. */
@media (max-width: 640px) {
  .av-panel {
    margin: 0;
    border: 0;
    border-radius: 0;
  }

  /* Text on one side, its switch or button on the other, as on a wide panel. Only a field that
     needs the width goes under its text. */
  .av-row {
    column-gap: 14px;
  }

  .av-row:not(.av-row-stack) > .av-row-copy {
    flex: 1 1 0;
  }

  .av-row:not(.av-row-stack):has(> .av-select, > .av-text-input) {
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
  }

  .av-row:not(.av-row-stack):has(> .av-select, > .av-text-input) > .av-row-copy {
    flex: 0 0 auto;
  }

  .av-row > .av-select,
  .av-row > .av-text-input:not([type="number"]) {
    width: 100%;
    max-width: 100%;
  }

  .av-row-stack {
    gap: 10px;
  }

  .av-row-stack > .av-row-copy {
    padding-inline-end: 0;
  }

  .av-bookmark-editor {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .av-bookmark-reminder {
    grid-column: 1 / -1;
  }

  .av-row:not(.av-row-stack) > :is(.av-button, .av-inline-controls) {
    flex: 0 1 auto;
    max-width: 48%;
  }

  /* Asking to confirm shows two buttons, one of them carrying the whole action name. */
  .av-row[data-av-confirm-armed] {
    flex-wrap: wrap;
  }

  .av-row[data-av-confirm-armed] > .av-row-copy {
    flex-basis: 100%;
  }

  .av-row[data-av-confirm-armed] > .av-inline-controls {
    flex: 1 1 100%;
    max-width: 100%;
  }

  .av-row[data-av-confirm-armed] > .av-inline-controls > .av-confirm-button {
    flex: 1 1 auto;
  }

  .av-inline-controls {
    flex-wrap: wrap;
  }

  .av-row-stack > .av-inline-controls:not(.av-field-actions) {
    width: 100%;
  }

  .av-inline-controls .av-text-input {
    flex: 1 1 120px;
    min-width: 0;
  }

  .av-row-stack > .av-inline-controls > .av-button {
    flex: 1 1 auto;
  }

  .av-cleanup-buttons {
    align-items: stretch;
  }

  .av-cleanup-primary-action {
    flex: 1 1 100%;
    width: 100%;
  }

  .av-button {
    white-space: normal;
  }

  .av-transaction-bar {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 6px 12px;
    padding-block-end: max(9px, env(safe-area-inset-bottom, 0px));
  }

  .av-transaction-status {
    display: contents;
  }

  .av-transaction-hint {
    grid-column: 1 / -1;
    grid-row: 2;
  }
}

/* Motion reduction is decided once, in prefersReducedMotion(), and stamped on the host as
   data-av-motion, because a page-level class cannot cross into this shadow tree. There is
   deliberately no @media (prefers-reduced-motion: reduce) block beside this. That block used to
   sit here naming .av-launcher and .av-panel, and it was wrong twice over: .av-panel has no
   transition to stop, and the media query does not know about the reduceMotion setting, so a reader
   who had explicitly chosen "never" still had their animations taken away by the OS preference.
   Under the OS preference the host already reads "reduce", so the block added nothing it did not
   also break.

   The selector is the whole tree rather than a list of controls. The list version named two and
   missed five: the toggle and its knob, buttons and rows, which is every control a reader touches
   while changing a setting. A tree-wide rule cannot fall behind a control added later. It sits last
   in the stylesheet deliberately, because it ties on specificity with the rules it overrides and
   wins on order. */
:host([data-av-motion="reduce"]) *,
:host([data-av-motion="reduce"]) *::before,
:host([data-av-motion="reduce"]) *::after {
  transition: none;
}

/* The launcher's resting lift is a transform rather than a transition, so it needs saying
   separately. */
:host([data-av-motion="reduce"]) .av-launcher,
:host([data-av-motion="reduce"]) .av-launcher:hover {
  transform: none;
}
`;
