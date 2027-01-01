import type { AviaryBuild } from "./page-claim.ts";
import { UI_FONT_STACK } from "./ui-font.ts";

const NOTICE_ID = "av-boot-notice";

/**
 * A boot failure used to be invisible: `data-av-ready="error"` went on `<html>` and nothing else
 * happened, so a user saw an enhancer that silently did nothing and had no reason to look, let
 * alone anything to report.
 *
 * This runs when the rest of Aviary did not, so it assumes nothing: no settings, no theme tokens,
 * no feature context, and no `<body>` (boot starts at document-start, and the failure can precede
 * the body element). It attaches to whichever root exists and styles itself entirely inside its own
 * shadow tree.
 */
export function showBootFailureNotice(reason: string): void {
  showNotice({
    title: "Aviary didn't start",
    copy: "X still works. Reload the page to try again.",
    reason
  });
}

/** Two copies on one page keep separate libraries and fight over the same buttons. */
export function showAlreadyRunningNotice(running: AviaryBuild | null, starting: AviaryBuild): void {
  const names = { userscript: "userscript", extension: "browser extension" };
  const first = running === null || running === starting
    ? "Another copy of Aviary"
    : `The ${names[running]}`;
  showNotice({
    title: "Aviary is already running here",
    copy: `${first} started first, so the ${names[starting]} is off on this page. ` +
      "Each keeps its own library, so turn off the one you don't use, then reload."
  });
}

function showNotice({ title: heading, copy: message, reason }: {
  title: string;
  copy: string;
  /** What went wrong. Without it, nothing did. */
  reason?: string;
}): void {
  if (typeof document === "undefined") {
    return;
  }
  const shown = document.getElementById(NOTICE_ID);
  // A failure takes the place of the other copy's "already running", which it just made untrue.
  if (shown && reason === undefined) {
    return;
  }
  const parent = document.body ?? document.documentElement;
  if (!parent) {
    return;
  }

  shown?.remove();
  const host = document.createElement("div");
  host.id = NOTICE_ID;
  host.style.position = "fixed";
  host.style.zIndex = "2147483647";
  host.style.insetInlineEnd = "16px";
  host.style.insetBlockEnd = "16px";
  const shadow = host.attachShadow({ mode: "open" });

  const style = document.createElement("style");
  style.textContent = `
    .card {
      display: flex;
      gap: 10px;
      align-items: flex-start;
      max-width: 380px;
      padding: 12px 14px;
      border: 1px solid #536471;
      border-radius: 10px;
      background: #15181c;
      color: #e7e9ea;
      font-family: ${UI_FONT_STACK};
      font-size: 13px;
      line-height: 1.45;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5);
    }
    .failed { border-color: #f4212e; }
    .body { flex: 1; }
    .title { font-weight: 700; margin-bottom: 2px; }
    .reason {
      margin-top: 6px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      color: #8b98a5;
      overflow-wrap: anywhere;
    }
    button {
      flex: none;
      min-width: 44px;
      min-height: 32px;
      padding: 0 12px;
      border: 1px solid #536471;
      border-radius: 6px;
      background: transparent;
      color: inherit;
      font-family: inherit;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    button:hover { background: color-mix(in srgb, currentColor 10%, transparent); }
    button:focus-visible { outline: 2px solid #1d9bf0; outline-offset: 2px; }
    /* X puts its own color-scheme on <html>, and that's the only thing this notice can go by. */
    @supports (color: light-dark(#fff, #000)) {
      .card {
        border-color: light-dark(#8b98a5, #536471);
        background: light-dark(#ffffff, #15181c);
        color: light-dark(#0f1419, #e7e9ea);
        box-shadow: 0 8px 24px light-dark(rgba(15, 20, 25, 0.18), rgba(0, 0, 0, 0.5));
      }
      .failed { border-color: light-dark(#c4161f, #f4212e); }
      .reason { color: light-dark(#536471, #8b98a5); }
      button { border-color: light-dark(#8b98a5, #536471); }
      button:focus-visible { outline-color: light-dark(#0b6cb0, #1d9bf0); }
    }
    @media (pointer: coarse) {
      button { min-height: 44px; }
    }
  `;

  const card = document.createElement("div");
  card.className = reason === undefined ? "card" : "card failed";
  card.setAttribute("role", reason === undefined ? "status" : "alert");

  const body = document.createElement("div");
  body.className = "body";
  const title = document.createElement("div");
  title.className = "title";
  title.textContent = heading;
  const copy = document.createElement("div");
  copy.textContent = message;
  body.append(title, copy);
  if (reason !== undefined) {
    const detail = document.createElement("div");
    detail.className = "reason";
    detail.textContent = reason;
    body.append(detail);
  }

  const dismiss = document.createElement("button");
  dismiss.type = "button";
  dismiss.textContent = "Dismiss";
  dismiss.addEventListener("click", () => host.remove());

  card.append(body, dismiss);
  shadow.append(style, card);
  parent.append(host);
}

export function removeBootFailureNotice(): void {
  document.getElementById(NOTICE_ID)?.remove();
}
