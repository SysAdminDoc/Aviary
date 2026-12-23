import type { FeatureModule } from "../features/registry.ts";
import { AVIARY_VERSION } from "../platform/build-version.ts";
import { ft } from "../features/core/feature-i18n.ts";
import { localeDirection } from "../platform/i18n-runtime.ts";
import { selectorHealthHasBreak } from "../features/core/selector-health.ts";
import { detectPageColorMode } from "../platform/theme-palettes.ts";
import { findTabMenu, floatAboveBar, isBottomBar } from "../platform/x-menu.ts";

const HOST_ID = "av-control-center";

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
        border-radius: 8px;
        background: rgb(20, 32, 42);
        color: rgb(243, 247, 249);
        font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
        font-size: 14px;
        font-weight: 700;
        line-height: 1.25;
        text-align: center;
        cursor: pointer;
        transition: background-color 150ms ease, border-color 150ms ease;
      }
      @media (pointer: coarse) {
        button { min-height: 44px; }
      }
      button:hover:not(:disabled) {
        background: rgb(28, 46, 58);
        border-color: rgb(77, 211, 208);
      }
      button:active:not(:disabled) {
        background: rgb(14, 26, 36);
      }
      button:focus-visible { outline: 2px solid rgb(77, 211, 208); outline-offset: 3px; }
      button:disabled,
      button[aria-busy="true"] { cursor: progress; opacity: 0.72; }
      button[data-state="error"] { border-color: rgb(255, 130, 140); color: rgb(255, 160, 168); }
      :host([data-av-color-mode="light"]) button {
        border-color: rgb(0, 108, 114);
        background: rgb(229, 237, 241);
        color: rgb(15, 24, 31);
      }
      :host([data-av-color-mode="light"]) button:hover:not(:disabled) {
        background: rgb(214, 227, 233);
      }
      :host([data-av-color-mode="light"]) button:active:not(:disabled) {
        background: rgb(200, 216, 224);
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
        border-color: rgb(255, 130, 140);
        box-shadow: 0 0 0 3px rgba(255, 130, 140, 0.18);
      }
      button[data-av-selector-health="degraded"]::after {
        content: "";
        display: inline-block;
        vertical-align: middle;
        width: 7px;
        height: 7px;
        margin-inline-start: 8px;
        border-radius: 0;
        background: rgb(255, 130, 140);
      }
      :host([data-av-color-mode="light"]) button[data-av-selector-health="degraded"]::after {
        background: rgb(179, 28, 44);
      }
      @media (prefers-reduced-motion: reduce) {
        button { transition: none; }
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
        button:disabled,
        button[aria-busy="true"] {
          opacity: 1;
          color: GrayText;
          border-color: GrayText;
        }
        button[data-state="error"],
        button[data-av-selector-health="degraded"] {
          border-width: 2px;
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
      bar: null,
      observer: undefined,
      sizes: new ResizeObserver(() => {
        const nav = state.bar ?? host.closest("nav");
        if (!nav?.isConnected) return;
        if (isBottomBar(nav) === (nav === state.bar)) {
          floatAboveBar(host, state.bar);
          return;
        }
        // X turned the menu into a bar or back, when the phone was turned or its styles arrived.
        state.bar = null;
        host.remove();
        scheduleMount();
      }),
      rafId: undefined,
      scheduled: false
    };
    const mount = (): void => {
      state.scheduled = false;
      state.rafId = undefined;
      if (state.destroyed) return;
      host.dataset.avColorMode = detectPageColorMode(ctx.settings);
      if (host.isConnected && host.parentElement?.tagName === "NAV") {
        return;
      }
      const nav = findTabMenu();
      if (nav && nav === state.bar && host.isConnected) return;
      state.bar = nav && isBottomBar(nav) ? nav : null;
      floatAboveBar(host, state.bar);
      state.sizes.disconnect();
      if (nav) state.sizes.observe(nav);
      if (nav && !state.bar) {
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
      state.sizes.disconnect();
      state.host.remove();
    }
    document.getElementById(HOST_ID)?.remove();
  }
};

interface LauncherState {
  host: HTMLElement;
  destroyed: boolean;
  /** X's bottom bar while the button floats above it, so each page change needn't measure it again. */
  bar: HTMLElement | null;
  observer: MutationObserver | undefined;
  sizes: ResizeObserver;
  rafId: number | undefined;
  scheduled: boolean;
}

let activeLauncher: LauncherState | undefined;
