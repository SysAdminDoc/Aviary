import type { FeatureContext, FeatureModule } from "../registry.ts";
import { localeDirection } from "../../platform/i18n-runtime.ts";
import { countEveryProfile } from "./backup-reminder.ts";
import { ft } from "./feature-i18n.ts";
import { UI_FONT_STACK } from "../../platform/ui-font.ts";

export const FIRST_RUN_KEY = "aviary.firstRun.v1";
const HOST_ID = "av-first-run";
const WIDTH = 390;
const NARROWEST = 280;
const GAP = 16;

interface FirstRunState {
  version: 1;
  acknowledged: boolean;
}

let shown = false;
let offerRestore = false;
let place: (() => void) | undefined;
let placeLater: (() => void) | undefined;

/**
 * A one-time explanation of what a fresh install already changed.
 *
 * Aviary's product promise is that it changes nothing about X except what you turn on — but two
 * things are on out of the box: ad protection and the on-post media controls. A new user therefore
 * sees a page that is already different, with nothing saying so and nothing pointing at the
 * settings entry. That silence is the opposite of the trust this project trades on.
 *
 * Shown only when the profile had no stored settings at boot, so upgrading users, who already know
 * what Aviary does, never meet it.
 */
export const firstRunFeature: FeatureModule = {
  id: "core.firstRun",
  title: "First run notice",
  category: "core",

  async init(ctx) {
    if (!ctx.freshInstall || shown || typeof document === "undefined") {
      return;
    }
    let state: FirstRunState | undefined;
    try {
      state = await ctx.storage.get<FirstRunState | undefined>(FIRST_RUN_KEY, undefined);
    } catch {
      // A storage failure must not mean the notice repeats on every load; treat it as shown.
      shown = true;
      return;
    }
    if (state?.acknowledged) {
      shown = true;
      return;
    }
    shown = true;
    offerRestore = await libraryIsEmpty(ctx);
    mountNotice(ctx);
  },

  apply(ctx) {
    const host = document.getElementById(HOST_ID);
    if (!host) return;
    if (host.shadowRoot?.querySelector(".title")?.textContent === ft(ctx, "Aviary is on")) {
      place?.();
      return;
    }
    // Its translations arrived, or the reader picked another language.
    closeNotice();
    mountNotice(ctx);
  },

  destroy() {
    closeNotice();
  }
};

/**
 * A browser keeps the library with one copy of the extension. A new folder, a different build or a
 * changed add-on ID starts an empty one, which looks exactly like losing everything.
 */
async function libraryIsEmpty(ctx: FeatureContext): Promise<boolean> {
  try {
    const { items } = await countEveryProfile(ctx);
    return Object.values(items).every((count) => count === 0);
  } catch {
    // Unread isn't empty.
    return false;
  }
}

function closeNotice(): void {
  document.getElementById(HOST_ID)?.remove();
  if (placeLater) window.removeEventListener("resize", placeLater);
  place = placeLater = undefined;
}

/** Where the Aviary button is: in X's menu, or floating when there's no menu to put it in. */
function findButton(): { box: DOMRect; inMenu: boolean } | undefined {
  const host = document.getElementById("av-control-center-nav") ?? document.getElementById("av-control-center");
  const box = host?.shadowRoot?.querySelector(".av-nav-launcher, .av-launcher")?.getBoundingClientRect();
  return host && box && box.width > 0 ? { box, inMenu: host.closest("nav") !== null } : undefined;
}

function mountNotice(ctx: FeatureContext): void {
  if (document.getElementById(HOST_ID)) {
    return;
  }
  const parent = document.body ?? document.documentElement;
  if (!parent) {
    return;
  }

  const reduceMotion = prefersReducedMotion(ctx);
  const host = document.createElement("div");
  host.id = HOST_ID;
  host.dataset.avMotion = reduceMotion ? "reduce" : "full";
  const locale = ctx.settings?.i18n?.locale;
  host.dir =
    locale && locale !== "auto"
      ? localeDirection(locale)
      : document.documentElement.dir || "ltr";
  host.style.position = "fixed";
  host.style.zIndex = "2147483000";
  const shadow = host.attachShadow({ mode: "open" });

  const style = document.createElement("style");
  style.textContent = `
    :host { direction: ltr; }
    :host([dir="rtl"]) { direction: rtl; }
    .card {
      box-sizing: border-box;
      max-width: min(${WIDTH}px, calc(100vw - 16px - var(--start)));
      max-height: calc(100vh - 16px - var(--end));
      overflow-y: auto;
      padding: 12px 14px;
      border: 1px solid var(--av-border, #2f3336);
      border-radius: 10px;
      background: var(--av-surface, #16181c);
      color: var(--av-text, #e7e9ea);
      font-family: ${UI_FONT_STACK};
      font-size: 13px;
      line-height: 1.4;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.34);
      ${reduceMotion ? "" : "animation: rise 150ms ease-out;"}
    }
    @keyframes rise {
      from { opacity: 0; transform: translateY(6px); }
      to { opacity: 1; transform: none; }
    }
    :host([data-av-motion="reduce"]) .card { animation: none; }
    .title { font-weight: 700; font-size: 15px; margin-bottom: 3px; }
    ul { margin: 5px 0 0; padding-inline-start: 18px; }
    li { margin-bottom: 2px; }
    .actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-top: 8px; }
    button {
      min-height: 32px;
      padding: 0 14px;
      border: 0;
      border-radius: 8px;
      background: var(--av-accent, #4dd3d0);
      /* White on bright accent fails AA for 13px text; keep dark ink on the accent fill. */
      color: var(--av-on-accent, rgb(4, 16, 22));
      font-family: inherit;
      font-size: 13px;
      font-weight: 700;
      cursor: pointer;
      transition: background-color 150ms ease, transform 150ms ease;
    }
    button:hover { background: color-mix(in srgb, var(--av-accent, #4dd3d0) 88%, white); }
    button.secondary {
      border: 1px solid var(--av-border, #2f3336);
      background: transparent;
      color: inherit;
    }
    button.secondary:hover { background: color-mix(in srgb, currentColor 10%, transparent); }
    button:active { transform: translateY(1px); }
    button:focus-visible { outline: 2px solid var(--av-accent, #4dd3d0); outline-offset: 2px; }
    :host([data-av-motion="reduce"]) button { transition: none; transform: none; }
    @media (pointer: coarse) {
      button { min-height: 44px; padding: 8px 18px; }
    }
    @media (forced-colors: active) {
      .card { background: Canvas; color: CanvasText; border: 1px solid CanvasText; }
      button, button.secondary { background: ButtonFace; color: ButtonText; border: 1px solid ButtonBorder; }
      button:focus-visible { outline: 2px solid Highlight; }
    }
  `;

  const card = document.createElement("div");
  card.className = "card";
  card.setAttribute("role", "status");

  const title = document.createElement("div");
  title.className = "title";
  title.textContent = ft(ctx, "Aviary is on");

  const intro = document.createElement("div");
  intro.textContent = ft(ctx, "The basics are already on. Filters and connections stay off until you want them.");

  const list = document.createElement("ul");
  for (const line of [
    ft(ctx, "Sponsored posts, promoted trends and pre-rolls are hidden."),
    ft(ctx, "Photos and videos have a Download button."),
    ft(ctx, "The Noir theme, original image quality and the reading marker are on too.")
  ]) {
    const item = document.createElement("li");
    item.textContent = line;
    list.append(item);
  }

  const where = document.createElement("div");
  where.style.marginTop = "8px";
  // The notice names the Aviary button, so it mustn't lie on top of it.
  place = () => {
    const button = findButton();
    where.textContent = button && !button.inMenu
      ? ft(ctx, "Change any of it from the Aviary button at the bottom of the page.")
      : ft(ctx, "Change any of it from Aviary, at the bottom of X's left menu.");
    let start = GAP;
    let bottom = GAP;
    if (button) {
      const page = document.documentElement.clientWidth;
      const [near, far] = host.dir === "rtl"
        ? [page - button.box.right, page - button.box.left]
        : [button.box.left, button.box.right];
      if (near < GAP + WIDTH) {
        if (far + GAP + NARROWEST <= page) start = far + GAP;
        else bottom = window.innerHeight - button.box.top + GAP;
      }
    }
    host.style.setProperty("--start", `${Math.round(start)}px`);
    host.style.setProperty("--end", `${Math.round(bottom)}px`);
    host.style.insetInlineStart = `${Math.round(start)}px`;
    host.style.insetBlockEnd = `${Math.round(bottom)}px`;
  };
  // When a phone is turned, the button moves only once the page has been laid out again.
  placeLater = () => requestAnimationFrame(() => setTimeout(() => place?.()));
  window.addEventListener("resize", placeLater, { passive: true });

  const actions = document.createElement("div");
  actions.className = "actions";
  const dismiss = document.createElement("button");
  dismiss.type = "button";
  dismiss.textContent = ft(ctx, "Got it");
  dismiss.addEventListener("click", () => {
    closeNotice();
    void acknowledge(ctx);
  });
  card.append(title, intro, list, where);

  const openPanel = ctx.loadControlCenter;
  if (offerRestore && openPanel) {
    const older = document.createElement("div");
    older.style.marginTop = "8px";
    older.textContent = ft(
      ctx,
      "Used Aviary before? Your library is still in the copy that saved it: an older extension folder, another browser profile or another userscript manager. Back it up there, then restore it here."
    );
    card.append(older);
    const restore = document.createElement("button");
    restore.type = "button";
    restore.className = "secondary";
    restore.textContent = ft(ctx, "Restore a backup");
    restore.addEventListener("click", () => {
      closeNotice();
      void acknowledge(ctx);
      void openPanel({ section: "backup", row: "Choose a library backup" }).catch((error: unknown) => {
        ctx.diagnostics.error("Could not open the backup section", {
          error: error instanceof Error ? error.message : String(error)
        });
      });
    });
    actions.append(restore);
  }
  actions.append(dismiss);

  card.append(actions);
  shadow.append(style, card);
  parent.append(host);
  place();
}

async function acknowledge(ctx: FeatureContext): Promise<void> {
  try {
    await ctx.storage.set(FIRST_RUN_KEY, { version: 1, acknowledged: true } satisfies FirstRunState);
  } catch (error) {
    ctx.diagnostics.warn("First-run acknowledgement could not be saved", {
      message: error instanceof Error ? error.message : String(error)
    });
  }
}

function prefersReducedMotion(ctx: FeatureContext): boolean {
  if (ctx.settings.accessibility.reduceMotion === "always") return true;
  if (ctx.settings.accessibility.reduceMotion === "never") return false;
  return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

/** Test seam: the module-level guard must not leak between cases. */
export function resetFirstRunGuard(): void {
  shown = false;
}
