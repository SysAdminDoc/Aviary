import type { FeatureModule } from "../features/registry.ts";
import { AVIARY_VERSION } from "../platform/build-version.ts";
import { ft } from "../features/core/feature-i18n.ts";
import { localeDirection } from "../platform/i18n-runtime.ts";
import { selectorHealthHasBreak } from "../features/core/selector-health.ts";
import { detectPageColorMode } from "../platform/theme-palettes.ts";
import { findTabMenu, floatAboveBar, isBottomBar } from "../platform/x-menu.ts";
import { appendNavLauncherContent, NAV_LAUNCHER_CSS } from "../ui/control-center/nav-launcher.ts";
import type { AviarySettings } from "../platform/settings.ts";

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
    // The same button the full Control Center puts in X's menu, so loading the panel swaps
    // nothing the reader can see. Floating above a phone's tab bar, it keeps a compact pill.
    style.textContent = `:host { all: initial; }\n${NAV_LAUNCHER_CSS}\n${FLOATING_CSS}`;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "av-launcher av-nav-launcher";
    const label = appendNavLauncherContent(button, ft(ctx, "Aviary"));
    syncHostState(host, ctx.settings);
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
      label.textContent = ft(ctx, "Aviary controls unavailable. Retry");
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
      label.textContent = ft(ctx, "Loading Aviary…");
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
          syncCompact(host, state.bar ? null : nav);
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
        syncCompact(host, nav);
      } else {
        host.dataset.avNavMounted = "false";
        syncCompact(host, null);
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
    // Only the host this launcher made. The full panel's host has the same id once it takes over.
    const host = activeLauncher?.host;
    const button = host?.shadowRoot?.querySelector<HTMLButtonElement>(".av-launcher");
    const label = button?.querySelector<HTMLElement>(".av-nav-launcher-label");
    if (!host || !button || !label) return;
    const degraded = selectorHealthHasBreak(ctx.getSelectorHealth?.() ?? {
      enabled: false,
      missingRequired: []
    });
    const state = degraded ? "degraded" : "healthy";
    host.dataset.avColorMode = detectPageColorMode(ctx.settings);
    host.dir = localeDirection(ctx.settings.i18n.locale);
    syncHostState(host, ctx.settings);
    host.dataset.avSelectorHealth = state;
    button.dataset.avSelectorHealth = state;
    if (host.dataset.avLoadState === "ready") {
      label.textContent = ft(ctx, "Aviary");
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
  }
};

/** Floating in the corner or above a phone's tab bar: a compact pill, not a menu row. */
const FLOATING_CSS = `
:host([data-av-nav-mounted="false"]) {
  position: fixed;
  inset-inline-end: 16px;
  bottom: 16px;
  z-index: 2147483000;
  width: auto;
}
:host([data-av-nav-mounted="false"]) .av-nav-launcher {
  width: auto;
  min-height: 0;
  padding: 0;
}
:host([data-av-nav-mounted="false"]) .av-nav-launcher-pill {
  min-height: 44px;
  padding: 9px 14px;
}
:host([data-av-nav-mounted="false"]) .av-nav-launcher-icon {
  width: 20px;
  height: 20px;
  flex-basis: 20px;
}
:host([data-av-nav-mounted="false"]) .av-nav-launcher-label {
  max-width: 200px;
  margin-inline: 10px 2px;
  font-size: 15px;
  font-weight: 700;
  line-height: 20px;
}
`;

/** X collapses its menu to icons below this width; the button follows it, like the panel's. */
const COMPACT_NAV_WIDTH = 120;

function syncCompact(host: HTMLElement, nav: HTMLElement | null): void {
  const width = nav?.getBoundingClientRect().width ?? 0;
  const compact = String(width > 0 && width < COMPACT_NAV_WIDTH);
  if (host.dataset.avCompact !== compact) host.dataset.avCompact = compact;
}

/** Shadow content can't see the page's motion or contrast choices, so the host carries them. */
function syncHostState(host: HTMLElement, settings: AviarySettings): void {
  const motion = settings.accessibility.reduceMotion;
  const reduce = motion === "always" ||
    (motion !== "never" && (globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false));
  host.dataset.avMotion = reduce ? "reduce" : "full";
  host.dataset.avHighContrast = settings.accessibility.highContrast ? "true" : "false";
}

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
