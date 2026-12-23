import type { FeatureContext, FeatureModule } from "../registry.ts";
import { postActionBar } from "../../platform/x-dom-adapter.ts";
import { detectPageColorMode } from "../../platform/theme-palettes.ts";
import { localeDirection } from "../../platform/i18n-runtime.ts";
import { ft } from "../core/feature-i18n.ts";
import { removeFeatureToast, showFeatureToast } from "../core/feature-toast.ts";
import {
  addPostControl,
  MENU_CLASS,
  MENU_ITEM_CLASS,
  placeMenu,
  POST_CONTROL_CLASS,
  POST_CONTROL_ORDER,
  releasePostControlStyle,
  removePostControl,
  usePostControlStyle
} from "../core/post-control.ts";
import {
  canCopyPngToClipboard,
  copyPostCardInGesture,
  downloadPostCardPng,
  extractPostCardFromArticle,
  type PostCardInput
} from "./post-card.ts";

const FEATURE_ID = "media.postCard";
const PROCESSED_ATTR = "data-av-card-processed";
const BUTTON_ATTR = "data-av-card-trigger";

let openMenuNode: HTMLElement | undefined;
let openMenuTrigger: HTMLButtonElement | undefined;
let openMenuDismissCleanup: (() => void) | undefined;
let suppressNextClickTrigger: HTMLButtonElement | undefined;
let lifecycleGeneration = 0;

/** The post as a card, with the words around it in the reader's language. */
function readCard(ctx: FeatureContext, article: Element, theme: "dark" | "light"): PostCardInput {
  return {
    ...extractPostCardFromArticle(article, theme),
    labels: {
      photo: ft(ctx, "Photo"),
      video: ft(ctx, "Video"),
      quoted: ft(ctx, "Quoted post"),
      linkPreview: ft(ctx, "Link preview"),
      noText: ft(ctx, "This post has no text."),
      unknownAuthor: ft(ctx, "Unknown author")
    }
  };
}

export const postCardFeature: FeatureModule = {
  id: FEATURE_ID,
  title: "Post image card",
  category: "media",

  init(ctx) {
    if (!ctx.settings.media.postCardButton) {
      clearDecorations();
      return;
    }
    usePostControlStyle(FEATURE_ID);
    decorate(ctx, document);
  },

  apply(ctx, root) {
    if (!ctx.settings.media.postCardButton) {
      clearDecorations();
      return;
    }
    usePostControlStyle(FEATURE_ID);
    decorate(ctx, root);
  },

  destroy(ctx) {
    lifecycleGeneration += 1;
    clearDecorations();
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

function clearDecorations(): void {
  suppressNextClickTrigger = undefined;
  closeOpenMenu(false);
  removeFeatureToast(FEATURE_ID);
  releasePostControlStyle(FEATURE_ID);
  for (const article of Array.from(document.querySelectorAll(`[${PROCESSED_ATTR}]`))) {
    article.removeAttribute(PROCESSED_ATTR);
  }
  for (const trigger of Array.from(document.querySelectorAll(`[${BUTTON_ATTR}]`))) {
    removePostControl(trigger);
  }
}

function decorate(ctx: FeatureContext, root: ParentNode | Element): void {
  const articles =
    root instanceof Element && root.matches('article[data-testid="tweet"]')
      ? [root]
      : Array.from(root.querySelectorAll('article[data-testid="tweet"]'));

  for (const article of articles) {
    if (article.getAttribute(PROCESSED_ATTR) === "1") {
      const existing = article.querySelector<HTMLButtonElement>(`[${BUTTON_ATTR}]`);
      if (existing) {
        existing.textContent = ft(ctx, "Card");
        existing.setAttribute("aria-label", ft(ctx, "Post image card actions"));
      }
      continue;
    }
    const bar = postActionBar(article);
    if (!bar) continue;
    article.setAttribute(PROCESSED_ATTR, "1");

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = `av-card-trigger ${POST_CONTROL_CLASS}`;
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
    addPostControl(bar, trigger, POST_CONTROL_ORDER.card);
  }
}

function openCardMenu(ctx: FeatureContext, article: Element, trigger: HTMLButtonElement): void {
  closeOpenMenu(false);
  const generation = lifecycleGeneration;
  const menu = document.createElement("div");
  menu.className = `av-card-menu ${MENU_CLASS}`;
  menu.setAttribute("data-av-ui", "1");
  menu.setAttribute("popover", "auto");
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", ft(ctx, "Post image card actions"));
  const locale = ctx.settings?.i18n?.locale;
  menu.dir =
    locale && locale !== "auto"
      ? localeDirection(locale)
      : document.documentElement.dir === "rtl"
        ? "rtl"
        : "ltr";

  const theme = detectPageColorMode(ctx.settings);
  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = MENU_ITEM_CLASS;
  copyBtn.setAttribute("role", "menuitem");
  copyBtn.textContent = ft(ctx, "Copy image card");
  copyBtn.disabled = !canCopyPngToClipboard();
  if (copyBtn.disabled) {
    copyBtn.setAttribute(
      "aria-label",
      `${ft(ctx, "Copy image card")} (${ft(ctx, "Couldn't copy the card. Download the PNG instead.")})`
    );
  }
  copyBtn.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const cardInput = readCard(ctx, article, theme);
    // Start clipboard write synchronously inside the click gesture for Chrome 107+.
    const copyPromise = copyPostCardInGesture(cardInput);
    trigger.setAttribute("aria-busy", "true");
    closeOpenMenu(true);
    void copyPromise
      .then((res) => {
        if (generation !== lifecycleGeneration) return;
        if (res.copied) {
          showFeatureToast(
            res.withPermalink
              ? ft(ctx, "Copied the card and its link.")
              : ft(ctx, "Copied the card."),
            { owner: FEATURE_ID, ctx }
          );
        } else {
          showFeatureToast(ft(ctx, "Couldn't copy the card. Download the PNG instead."), {
            owner: FEATURE_ID,
            tone: "error",
            ctx
          });
        }
      })
      .finally(() => {
        trigger.removeAttribute("aria-busy");
      });
  });

  const downloadBtn = document.createElement("button");
  downloadBtn.type = "button";
  downloadBtn.className = MENU_ITEM_CLASS;
  downloadBtn.setAttribute("role", "menuitem");
  downloadBtn.textContent = ft(ctx, "Download PNG card");
  downloadBtn.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const cardInput = readCard(ctx, article, theme);
    trigger.setAttribute("aria-busy", "true");
    closeOpenMenu(true);
    void downloadPostCardPng(cardInput)
      .then(
        () => {
          if (generation !== lifecycleGeneration) return;
          showFeatureToast(ft(ctx, "Card downloaded."), { owner: FEATURE_ID, ctx });
        },
        () => {
          if (generation !== lifecycleGeneration) return;
          showFeatureToast(ft(ctx, "Couldn't make the card."), { owner: FEATURE_ID, tone: "error", ctx });
        }
      )
      .finally(() => {
        trigger.removeAttribute("aria-busy");
      });
  });

  menu.append(copyBtn, downloadBtn);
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
  placeMenu(menu, trigger);
  (copyBtn.disabled ? downloadBtn : copyBtn).focus({ preventScroll: true });
}
