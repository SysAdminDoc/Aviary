import type { FeatureContext, FeatureModule } from "../registry.ts";
import { postActionBar } from "../../platform/x-dom-adapter.ts";
import { detectPageColorMode } from "../../platform/theme-palettes.ts";
import { localeDirection } from "../../platform/i18n-runtime.ts";
import { ft } from "../core/feature-i18n.ts";
import { removeFeatureToast, showFeatureToast } from "../core/feature-toast.ts";
import {
  canCopyPngToClipboard,
  copyPostCardInGesture,
  downloadPostCardPng,
  extractPostCardFromArticle
} from "./post-card.ts";

const STYLE_ID = "av-post-card-style";
const PROCESSED_ATTR = "data-av-card-processed";
const BUTTON_ATTR = "data-av-card-trigger";

let openMenuNode: HTMLElement | undefined;
let openMenuTrigger: HTMLButtonElement | undefined;
let openMenuDismissCleanup: (() => void) | undefined;
let suppressNextClickTrigger: HTMLButtonElement | undefined;
let lifecycleGeneration = 0;

export const postCardFeature: FeatureModule = {
  id: "media.postCard",
  title: "Post image card",
  category: "media",

  init(ctx) {
    if (!ctx.settings.media.postCardButton) {
      clearDecorations(false);
      return;
    }
    ensureStyle();
    decorate(ctx, document);
  },

  apply(ctx, root) {
    if (!ctx.settings.media.postCardButton) {
      clearDecorations(false);
      return;
    }
    ensureStyle();
    decorate(ctx, root);
  },

  destroy(ctx) {
    lifecycleGeneration += 1;
    clearDecorations(true);
    ctx.diagnostics.info("Post image card destroyed");
  },

  getStatus() {
    return {
      ok: true,
      message: `${document.querySelectorAll(`[${BUTTON_ATTR}]`).length} post card triggers`
    };
  }
};

function closeOpenMenu(restoreFocus = false): void {
  openMenuDismissCleanup?.();
  openMenuDismissCleanup = undefined;
  const trigger = openMenuTrigger;
  openMenuTrigger = undefined;
  if (trigger) {
    trigger.setAttribute("aria-expanded", "false");
  }
  if (openMenuNode) {
    const node = openMenuNode;
    openMenuNode = undefined;
    try {
      (node as HTMLElement & { hidePopover?: () => void }).hidePopover?.();
    } catch {
      // Ignore hosts without Popover API.
    }
    node.remove();
  }
  if (restoreFocus && trigger?.isConnected) {
    trigger.focus({ preventScroll: true });
  }
}

function clearDecorations(clearToast: boolean): void {
  suppressNextClickTrigger = undefined;
  closeOpenMenu(false);
  if (clearToast) {
    removeFeatureToast();
  }
  document.getElementById(STYLE_ID)?.remove();
  for (const article of Array.from(document.querySelectorAll(`[${PROCESSED_ATTR}]`))) {
    article.removeAttribute(PROCESSED_ATTR);
  }
  for (const trigger of Array.from(document.querySelectorAll(`[${BUTTON_ATTR}]`))) {
    trigger.remove();
  }
}

function decorate(ctx: FeatureContext, root: ParentNode | Element): void {
  const articles =
    root instanceof Element && root.matches('article[data-testid="tweet"]')
      ? [root]
      : Array.from(root.querySelectorAll('article[data-testid="tweet"]'));

  for (const article of articles) {
    if (article.getAttribute(PROCESSED_ATTR) === "1") continue;
    const bar = postActionBar(article);
    if (!bar) continue;
    article.setAttribute(PROCESSED_ATTR, "1");

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "av-card-trigger";
    trigger.setAttribute("data-av-ui", "1");
    trigger.setAttribute(BUTTON_ATTR, "1");
    trigger.textContent = ft(ctx, "Card");
    trigger.setAttribute("aria-label", ft(ctx, "Post image card actions"));
    trigger.setAttribute("aria-haspopup", "menu");
    trigger.setAttribute("aria-expanded", "false");
    trigger.addEventListener("pointerdown", () => {
      // In Popover API browsers, pointerdown on the trigger light-dismisses the open menu before
      // click fires. Remember that this trigger owned the open menu so click toggles closed instead
      // of immediately reopening it.
      if (openMenuTrigger === trigger && openMenuNode?.isConnected) {
        suppressNextClickTrigger = trigger;
      } else if (suppressNextClickTrigger === trigger) {
        suppressNextClickTrigger = undefined;
      }
    });
    trigger.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (suppressNextClickTrigger === trigger) {
        suppressNextClickTrigger = undefined;
        if (openMenuTrigger === trigger && openMenuNode?.isConnected) {
          closeOpenMenu(true);
        } else if (trigger.isConnected) {
          trigger.focus({ preventScroll: true });
        }
        return;
      }
      if (openMenuTrigger === trigger && openMenuNode?.isConnected) {
        closeOpenMenu(true);
        return;
      }
      openCardMenu(ctx, article, trigger);
    });
    bar.append(trigger);
  }
}

function openCardMenu(ctx: FeatureContext, article: Element, trigger: HTMLButtonElement): void {
  closeOpenMenu(false);
  const generation = lifecycleGeneration;
  const menu = document.createElement("div");
  menu.className = "av-card-menu";
  menu.setAttribute("data-av-ui", "1");
  menu.setAttribute("popover", "auto");
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", ft(ctx, "Post image card actions"));
  menu.dir =
    ctx.settings.i18n.locale && ctx.settings.i18n.locale !== "auto"
      ? localeDirection(ctx.settings.i18n.locale)
      : document.documentElement.dir === "rtl"
        ? "rtl"
        : "ltr";

  const theme = detectPageColorMode(ctx.settings);
  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = "av-card-menu-item";
  copyBtn.setAttribute("role", "menuitem");
  copyBtn.textContent = ft(ctx, "Copy image card");
  copyBtn.disabled = !canCopyPngToClipboard();
  if (copyBtn.disabled) {
    copyBtn.title = ft(ctx, "Could not copy the post card. Download PNG instead.");
  }
  copyBtn.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const cardInput = extractPostCardFromArticle(article, theme);
    // Start clipboard write synchronously inside the click gesture for Chrome 107+.
    const copyPromise = copyPostCardInGesture(cardInput);
    closeOpenMenu(true);
    void copyPromise.then((res) => {
      if (generation !== lifecycleGeneration) return;
      if (res.copied) {
        showFeatureToast(
          res.withPermalink
            ? ft(ctx, "Copied post card image and permalink.")
            : ft(ctx, "Copied post card image."),
          { tone: "info", ctx }
        );
      } else {
        showFeatureToast(ft(ctx, "Could not copy the post card. Download PNG instead."), {
          tone: "error",
          ctx
        });
      }
    });
  });

  const downloadBtn = document.createElement("button");
  downloadBtn.type = "button";
  downloadBtn.className = "av-card-menu-item";
  downloadBtn.setAttribute("role", "menuitem");
  downloadBtn.textContent = ft(ctx, "Download PNG card");
  downloadBtn.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const cardInput = extractPostCardFromArticle(article, theme);
    closeOpenMenu(true);
    void downloadPostCardPng(cardInput).then(
      () => {
        if (generation !== lifecycleGeneration) return;
        showFeatureToast(ft(ctx, "Downloaded post card PNG."), { tone: "info", ctx });
      },
      () => {
        if (generation !== lifecycleGeneration) return;
        showFeatureToast(ft(ctx, "Could not render post card PNG."), { tone: "error", ctx });
      }
    );
  });

  menu.append(copyBtn, downloadBtn);
  menu.addEventListener("keydown", (event) => {
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      closeOpenMenu(true);
      return;
    }
    const enabled = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'));
    if (enabled.length === 0) return;
    const currentIndex = enabled.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      enabled[(currentIndex + 1 + enabled.length) % enabled.length]?.focus({ preventScroll: true });
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      enabled[(currentIndex - 1 + enabled.length) % enabled.length]?.focus({ preventScroll: true });
    } else if (event.key === "Home") {
      event.preventDefault();
      enabled[0]?.focus({ preventScroll: true });
    } else if (event.key === "End") {
      event.preventDefault();
      enabled[enabled.length - 1]?.focus({ preventScroll: true });
    }
  });
  menu.addEventListener("toggle", (event) => {
    if ((event as Event & { newState?: string }).newState === "closed" && openMenuNode === menu) {
      // Only restore focus when focus was still inside the menu (e.g. Escape); clicking an outside
      // control must not yank focus back to the Card button.
      const focusInsideMenu = menu.contains(document.activeElement);
      closeOpenMenu(focusInsideMenu);
    }
  });

  openMenuNode = menu;
  openMenuTrigger = trigger;
  trigger.setAttribute("aria-expanded", "true");
  (document.body ?? document.documentElement).append(menu);
  const showPopover = (menu as HTMLElement & { showPopover?: () => void }).showPopover;
  let popoverShown = false;
  if (typeof showPopover === "function") {
    try {
      showPopover.call(menu);
      popoverShown = true;
    } catch {
      popoverShown = false;
    }
  }
  if (!popoverShown) {
    menu.classList.add("av-popover-unavailable");
    const onOutsidePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && (menu.contains(target) || trigger.contains(target))) return;
      closeOpenMenu(false);
    };
    document.addEventListener("pointerdown", onOutsidePointerDown, true);
    openMenuDismissCleanup = () => {
      document.removeEventListener("pointerdown", onOutsidePointerDown, true);
    };
  }
  const rect = trigger.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();
  const viewportWidth = globalThis.innerWidth || 800;
  const viewportHeight = globalThis.innerHeight || 600;
  const menuWidth = menuRect.width || 200;
  const menuHeight = menuRect.height || 88;
  menu.style.left = `${Math.max(12, Math.min(rect.left, viewportWidth - menuWidth - 12))}px`;
  const fitsBelow = rect.bottom + 6 + menuHeight <= viewportHeight - 12;
  const top = fitsBelow
    ? rect.bottom + 6
    : Math.max(12, rect.top - menuHeight - 6);
  menu.style.top = `${top}px`;
  (copyBtn.disabled ? downloadBtn : copyBtn).focus({ preventScroll: true });
}

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
    .av-card-trigger {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: 28px;
      padding: 0 10px;
      margin-inline-start: 6px;
      border: 1px solid var(--av-border, #2f3336);
      border-radius: 999px;
      background: transparent;
      color: var(--av-muted, #8b949e);
      font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .av-card-trigger:hover {
      color: var(--av-text, #eff3f4);
      border-color: var(--av-accent, #4dc7ff);
    }
    .av-card-trigger:focus-visible, .av-card-menu-item:focus-visible {
      outline: 2px solid var(--av-accent, #4dc7ff);
      outline-offset: 2px;
    }
    .av-card-menu {
      position: fixed;
      inset: auto;
      margin: 0;
      padding: 6px;
      min-width: 190px;
      border: 1px solid var(--av-border, #2f3336);
      border-radius: 10px;
      background: var(--av-surface, #16181c);
      color: var(--av-text, #eff3f4);
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.36);
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .av-card-menu.av-popover-unavailable {
      z-index: 2147483001;
    }
    .av-card-menu:not(:popover-open):not(.av-popover-unavailable) {
      display: none;
    }
    .av-card-menu-item {
      min-height: 34px;
      padding: 6px 10px;
      border: 0;
      border-radius: 7px;
      background: transparent;
      color: inherit;
      text-align: start;
      font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
      font-size: 13px;
      cursor: pointer;
    }
    .av-card-menu-item:hover:not(:disabled) {
      background: color-mix(in srgb, var(--av-accent, #4dc7ff) 16%, transparent);
    }
    .av-card-menu-item:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }
    @media (forced-colors: active) {
      .av-card-trigger, .av-card-menu {
        background: Canvas;
        color: CanvasText;
        border: 1px solid ButtonBorder;
      }
      .av-card-menu-item {
        background: ButtonFace;
        color: ButtonText;
        border: 1px solid ButtonBorder;
      }
      .av-card-menu-item:disabled {
        color: GrayText;
        opacity: 1;
      }
      .av-card-trigger:focus-visible, .av-card-menu-item:focus-visible {
        outline: 2px solid Highlight;
      }
    }
  `;
  (document.head ?? document.documentElement).append(style);
}
