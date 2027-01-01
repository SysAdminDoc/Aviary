import { UI_FONT_STACK } from "../../platform/ui-font.ts";

/**
 * The Aviary button in X's navigation, shared by the extension's early launcher and the full
 * Control Center so the two can't drift into different buttons.
 *
 * Colours read the page's `--av-*` tokens first: a custom property inherits into a shadow root, so
 * under an authored theme the button matches that theme's nav. The literals are for theme Off,
 * where the page sets no tokens and the host's colour mode picks a dark or light fallback.
 */
export const NAV_LAUNCHER_CSS = `
:host {
  display: block;
  width: 100%;
  --av-nav-surface: var(--av-surface, rgb(10, 16, 22));
  --av-nav-border: var(--av-border, rgb(43, 56, 67));
  --av-nav-text: var(--av-text, rgb(243, 247, 249));
  --av-nav-accent: var(--av-accent, rgb(77, 211, 208));
  --av-nav-danger: var(--av-danger, rgb(255, 130, 140));
  color: var(--av-nav-text);
  font-family: ${UI_FONT_STACK};
  font-size: 15px;
  font-style: normal;
  font-weight: 400;
  line-height: 20px;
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
  max-width: 100%;
  padding: 12px;
  border-radius: 8px;
  background-color: var(--av-nav-surface);
  color: var(--av-nav-text);
  box-shadow: inset 0 0 0 1px var(--av-nav-border);
  transition: background-color 150ms ease, box-shadow 150ms ease, opacity 150ms ease;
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
  min-width: 0;
  margin-inline: 20px 16px;
  overflow: hidden;
  font-size: 20px;
  font-weight: 400;
  line-height: 24px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.av-nav-launcher:hover:not(:disabled) .av-nav-launcher-pill {
  background-color: color-mix(in srgb, var(--av-nav-accent) 7%, var(--av-nav-surface));
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--av-nav-accent) 56%, var(--av-nav-border));
}

.av-nav-launcher:active:not(:disabled) .av-nav-launcher-pill {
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

/* Loading the panel: the button stays in place and says so rather than going blank. */
.av-nav-launcher[aria-busy="true"] {
  cursor: progress;
}

.av-nav-launcher[aria-busy="true"] .av-nav-launcher-pill {
  opacity: 0.72;
}

.av-nav-launcher[data-state="error"] .av-nav-launcher-pill {
  color: var(--av-nav-danger);
  box-shadow: inset 0 0 0 1px var(--av-nav-danger);
}

/* The retry message is a sentence, not a name: let it wrap rather than cut it off. */
.av-nav-launcher[data-state="error"] .av-nav-launcher-label {
  font-size: 15px;
  line-height: 20px;
  white-space: normal;
}

:host([data-av-selector-health="degraded"]) .av-nav-launcher-pill {
  color: var(--av-nav-danger);
}

:host([data-av-selector-health="degraded"]) .av-nav-launcher-pill::after {
  content: "";
  flex: 0 0 7px;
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
  .av-nav-launcher[aria-busy="true"] .av-nav-launcher-pill {
    opacity: 1;
    color: GrayText;
    border-color: GrayText;
  }
  .av-nav-launcher[data-state="error"] .av-nav-launcher-pill {
    border-width: 2px;
  }
  :host([data-av-selector-health="degraded"]) .av-nav-launcher-pill::after {
    background: CanvasText;
  }
}
`;

/** Sliders: the one mark both launchers use for Aviary's settings. */
export function navLauncherIcon(): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.classList.add("av-nav-launcher-icon");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute(
    "d",
    "M21 4h-7M10 4H3M14 2v4M21 12h-9M8 12H3M8 10v4M21 20h-5M12 20H3M16 18v4"
  );
  svg.append(path);
  return svg;
}

/** The pill with its icon and label, appended to `button`. Returns the label for state text. */
export function appendNavLauncherContent(button: HTMLButtonElement, text: string): HTMLSpanElement {
  const pill = document.createElement("span");
  pill.className = "av-nav-launcher-pill";
  const label = document.createElement("span");
  label.className = "av-nav-launcher-label";
  label.textContent = text;
  pill.append(navLauncherIcon(), label);
  button.append(pill);
  return label;
}
