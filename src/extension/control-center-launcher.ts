import type { FeatureModule } from "../features/registry.ts";
import { AVIARY_VERSION } from "../platform/build-version.ts";
import { ft } from "../features/core/feature-i18n.ts";
import { localeDirection } from "../platform/i18n-runtime.ts";
import { selectorHealthHasBreak } from "../features/core/selector-health.ts";
import { detectPageColorMode } from "../platform/theme-palettes.ts";

const HOST_ID = "av-control-center";
const NAV_SELECTOR = '[data-testid^="AppTabBar_"]';

/**
 * Small document-start shell for extension builds.
 *
 * The full Control Center is deliberately absent from the first content chunk. This extension-only
 * module keeps the X navigation affordance visible while the panel chunk is fetched after the user
 * asks for it. Userscript builds mount the full panel as they always did.
 */
export const controlCenterLauncherFeature: FeatureModule = {
  id: "core.controlCenterLauncher",
  title: "Control Center launcher",
  category: "core",

  init(ctx) {
    if (typeof document === "undefined" || document.getElementById(HOST_ID)) {
      return;
    }
    const host = document.createElement("div");
    host.id = HOST_ID;
    host.dataset.avOwned = "true";
    host.dataset.avDraftState = "clean";
    host.dataset.avLoadState = "ready";
    host.dataset.avVersion = AVIARY_VERSION;
    host.dataset.avColorMode = detectPageColorMode(ctx.settings);
    host.dir = localeDirection(ctx.settings.i18n.locale);
    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = `
      :host { all: initial; display: block; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
      :host([data-av-nav-mounted="false"]) {
        position: fixed;
        inset-inline-end: 16px;
        bottom: 16px;
        z-index: 2147483000;
      }
      button {
        box-sizing: border-box;
        min-height: 40px;
        max-width: 220px;
        padding: 8px 16px;
        border: 1px solid rgba(77, 211, 208, 0.55);
        border-radius: 999px;
        background: rgb(20, 32, 42);
        color: #f0f4f6;
        font: 700 14px/1.25 system-ui, -apple-system, "Segoe UI", sans-serif;
        cursor: pointer;
      }
      @media (pointer: coarse) {
        button { min-height: 44px; }
      }
      button:hover { background: rgb(28, 46, 58); }
      button:focus-visible { outline: 2px solid #4dd3d0; outline-offset: 3px; }
      button[aria-busy="true"] { cursor: progress; opacity: 0.72; }
      button[data-state="error"] { border-color: #f4212e; color: #ff8e96; }
      :host([data-av-color-mode="light"]) button {
        border-color: rgb(0, 108, 114);
        background: rgb(229, 237, 241);
        color: rgb(15, 24, 31);
      }
      :host([data-av-color-mode="light"]) button:hover {
        background: rgb(214, 227, 233);
      }
      :host([data-av-color-mode="light"]) button:focus-visible {
        outline-color: rgb(0, 108, 114);
      }
      :host([data-av-color-mode="light"]) button[data-state="error"] {
        border-color: rgb(179, 28, 44);
        color: rgb(155, 22, 36);
      }
      :host([data-av-color-mode="light"]) button[data-av-selector-health="degraded"] {
        border-color: rgb(179, 28, 44);
        box-shadow: 0 0 0 3px rgba(179, 28, 44, 0.16);
      }
      button[data-av-selector-health="degraded"] {
        border-color: #f4212e;
        box-shadow: 0 0 0 3px rgba(244, 33, 46, 0.14);
      }
      button[data-av-selector-health="degraded"]::after {
        content: "";
        display: inline-block;
        vertical-align: middle;
        width: 7px;
        height: 7px;
        margin-inline-start: 8px;
        border-radius: 50%;
        background: #f4212e;
      }
      @media (forced-colors: active) {
        button {
          background: ButtonFace;
          color: ButtonText;
          border: 1px solid ButtonBorder;
        }
        button:focus-visible {
          outline: 2px solid Highlight;
        }
        button[data-av-selector-health="degraded"]::after {
          background: CanvasText;
        }
      }
    `;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "av-launcher";
    button.textContent = ft(ctx, "Aviary");
    button.setAttribute("aria-label", ft(ctx, "Aviary settings"));
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-expanded", "false");

    const syncSelectorHealth = (): void => {
      const degraded = selectorHealthHasBreak(ctx.getSelectorHealth?.() ?? {
        enabled: false,
        missingRequired: []
      });
      const state = degraded ? "degraded" : "healthy";
      host.dataset.avSelectorHealth = state;
      button.dataset.avSelectorHealth = state;
      const baseLabel = ft(ctx, "Aviary settings");
      button.setAttribute(
        "aria-label",
        degraded ? `${baseLabel}: ${ft(ctx, "Selector health")}` : ft(ctx, "Aviary settings")
      );
    };

    let loading: Promise<void> | undefined;
    const setError = (error: unknown): void => {
      button.dataset.state = "error";
      button.removeAttribute("aria-busy");
      button.disabled = false;
      button.textContent = ft(ctx, "Aviary controls unavailable. Retry");
      button.setAttribute(
        "aria-label",
        `${ft(ctx, "Aviary controls unavailable. Retry")}. ${error instanceof Error ? error.name : ft(ctx, "load error")}`
      );
      host.dataset.avLoadError = error instanceof Error ? error.message : String(error);
      host.dataset.avLoadState = "error";
    };
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (loading) return;
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
      button.textContent = ft(ctx, "Loading Aviary…");
      button.setAttribute("aria-label", ft(ctx, "Loading Aviary…"));
      host.dataset.avLoadState = "loading";
      loading = Promise.resolve(ctx.loadControlCenter?.({ focusSelectorHealth: selectorHealthHasBreak(ctx.getSelectorHealth?.() ?? {
        enabled: false,
        missingRequired: []
      }) })).then(
        () => undefined,
        (error: unknown) => {
          setError(error);
          loading = undefined;
          throw error;
        }
      );
      void loading.catch(() => undefined);
    });
    shadow.append(style, button);

    const state: LauncherState = {
      host,
      destroyed: false,
      observer: undefined,
      rafId: undefined,
      scheduled: false
    };
    const mount = (): void => {
      state.scheduled = false;
      state.rafId = undefined;
      if (state.destroyed) return;
      if (host.isConnected && host.parentElement?.tagName === "NAV") {
        return;
      }
      host.dataset.avColorMode = detectPageColorMode(ctx.settings);
      const nav = document.querySelector<HTMLElement>(NAV_SELECTOR)?.closest<HTMLElement>("nav");
      if (nav) {
        host.dataset.avNavMounted = "true";
        if (host.parentElement !== nav) nav.append(host);
      } else {
        host.dataset.avNavMounted = "false";
        if (!host.isConnected) {
          document.documentElement.append(host);
        }
      }
    };
    const scheduleMount = (): void => {
      if (state.destroyed || state.scheduled) return;
      if (host.isConnected && host.parentElement?.tagName === "NAV") return;
      state.scheduled = true;
      if (typeof requestAnimationFrame === "function") {
        state.rafId = requestAnimationFrame(mount);
      } else {
        queueMicrotask(mount);
      }
    };
    const observer = new MutationObserver(scheduleMount);
    state.observer = observer;
    observer.observe(document.documentElement, { childList: true, subtree: true });
    mount();
    syncSelectorHealth();
    activeLauncher = state;
  },

  apply(ctx) {
    const host = document.getElementById(HOST_ID);
    const button = host?.shadowRoot?.querySelector<HTMLButtonElement>(".av-launcher");
    if (!host || !button) return;
    const degraded = selectorHealthHasBreak(ctx.getSelectorHealth?.() ?? {
      enabled: false,
      missingRequired: []
    });
    const state = degraded ? "degraded" : "healthy";
    host.dataset.avColorMode = detectPageColorMode(ctx.settings);
    host.dir = localeDirection(ctx.settings.i18n.locale);
    host.dataset.avSelectorHealth = state;
    button.dataset.avSelectorHealth = state;
    if (host.dataset.avLoadState === "ready") {
      button.textContent = ft(ctx, "Aviary");
      const baseLabel = ft(ctx, "Aviary settings");
      button.setAttribute(
        "aria-label",
        degraded ? `${baseLabel}: ${ft(ctx, "Selector health")}` : baseLabel
      );
    }
  },

  destroy() {
    const state = activeLauncher;
    activeLauncher = undefined;
    if (state) {
      state.destroyed = true;
      if (state.rafId !== undefined && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(state.rafId);
        state.rafId = undefined;
      }
      state.observer?.disconnect();
      state.host.remove();
    }
    document.getElementById(HOST_ID)?.remove();
  }
};

interface LauncherState {
  host: HTMLElement;
  destroyed: boolean;
  observer: MutationObserver | undefined;
  rafId: number | undefined;
  scheduled: boolean;
}

let activeLauncher: LauncherState | undefined;
