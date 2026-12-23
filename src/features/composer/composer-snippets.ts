import type { FeatureContext, FeatureModule } from "../registry.ts";
import { localeDirection } from "../../platform/i18n-runtime.ts";
import { ft } from "../core/feature-i18n.ts";
import { removeFeatureToast, showFeatureToast } from "../core/feature-toast.ts";
import {
  MENU_CLASS,
  MENU_ITEM_CLASS,
  placeMenu,
  POST_CONTROL_CLASS,
  releasePostControlStyle,
  usePostControlStyle
} from "../core/post-control.ts";

const FEATURE_ID = "composer.snippets";
const STYLE_ID = "av-composer-snippets";
const TOOLBAR_ATTR = "data-av-composer-mounted";
const PALETTE_ATTR = "data-av-snippet-palette";

export const composerSnippetsFeature: FeatureModule = {
  id: FEATURE_ID,
  title: "Composer snippets",
  category: "core",

  init(ctx) {
    appliedSnippetsSignature = snippetsSignature(ctx);
    if (ctx.settings.composer.snippets.length === 0) {
      return;
    }
    ensureComposerStyle();
    decorate(ctx, document);
    ctx.diagnostics.info("Composer snippets initialized");
  },

  apply(ctx, root, addedNodes) {
    if (ctx.settings.composer.snippets.length === 0) {
      clearDecorations();
      appliedSnippetsSignature = undefined;
      return;
    }
    const signature = snippetsSignature(ctx);
    if (appliedSnippetsSignature !== undefined && appliedSnippetsSignature !== signature) {
      // A visible palette contains the old list. Close it before repainting the existing
      // toolbar so a subsequent click cannot choose a deleted snippet.
      closePalettes();
    }
    appliedSnippetsSignature = signature;
    ensureComposerStyle();
    if (!addedNodes || addedNodes.length === 0) {
      decorate(ctx, root);
      return;
    }
    for (const node of addedNodes) {
      decorate(ctx, node);
    }
  },

  destroy(ctx) {
    clearDecorations();
    appliedSnippetsSignature = undefined;
    ctx.diagnostics.info("Composer snippets destroyed");
  },

  getStatus(): { ok: boolean; message: string } {
    return { ok: true, message: "Composer snippets ready" };
  }
};

let openPaletteKeydown: ((event: KeyboardEvent) => void) | undefined;
let openPaletteNode: HTMLElement | undefined;
let openPaletteTrigger: HTMLElement | undefined;
let appliedSnippetsSignature: string | undefined;
let paletteSequence = 0;

function clearDecorations(): void {
  closePalettes();
  removeFeatureToast(FEATURE_ID);
  releasePostControlStyle(FEATURE_ID);
  document.getElementById(STYLE_ID)?.remove();
  for (const toolbar of Array.from(document.querySelectorAll(`[${TOOLBAR_ATTR}]`))) {
    toolbar.removeAttribute(TOOLBAR_ATTR);
  }
  for (const trigger of Array.from(document.querySelectorAll(`[${PALETTE_ATTR}="trigger"]`))) {
    trigger.remove();
  }
}

function closePalettes(restoreFocus = true): void {
  const palette = openPaletteNode;
  if (openPaletteKeydown && palette) {
    palette.removeEventListener("keydown", openPaletteKeydown);
    openPaletteKeydown = undefined;
  }
  const trigger = openPaletteTrigger;
  trigger?.setAttribute("aria-expanded", "false");
  openPaletteTrigger = undefined;
  if (palette) {
    try {
      (palette as HTMLElement & { hidePopover?: () => void }).hidePopover?.();
    } catch {
      // Keep teardown best-effort for embedded hosts without a complete Popover implementation.
    }
    palette.remove();
  }
  for (const stray of Array.from(document.querySelectorAll(`[${PALETTE_ATTR}="popover"]`))) {
    stray.remove();
  }
  openPaletteNode = undefined;
  if (restoreFocus && trigger?.isConnected) {
    trigger.focus({ preventScroll: true });
  }
}

function snippetsSignature(ctx: FeatureContext): string {
  return ctx.settings.composer.snippets.join("\u001f");
}

function decorate(ctx: FeatureContext, root: ParentNode | Element): void {
  // The trigger is only worth its place once there is something to insert. With no snippets
  // configured -- the default -- the composer is left exactly as X built it.
  if (ctx.settings.composer.snippets.length === 0) {
    return;
  }
  const toolbars =
    root instanceof Element && root.matches('[data-testid="toolBar"]')
      ? [root as HTMLElement]
      : Array.from(root.querySelectorAll<HTMLElement>('[data-testid="toolBar"]'));

  for (const toolbar of toolbars) {
    if (toolbar.getAttribute(TOOLBAR_ATTR) === "1") {
      const trigger = toolbar.querySelector<HTMLElement>(`[${PALETTE_ATTR}="trigger"]`);
      if (trigger) {
        configureTrigger(trigger);
        trigger.textContent = ft(ctx, "Snippets");
        trigger.setAttribute("aria-label", ft(ctx, "Open Aviary composer snippets"));
      }
      continue;
    }
    const button = document.createElement("button");
    button.type = "button";
    button.className = `av-snippet-trigger ${POST_CONTROL_CLASS}`;
    button.dataset.tone = "accent";
    button.setAttribute(PALETTE_ATTR, "trigger");
    configureTrigger(button);
    button.textContent = ft(ctx, "Snippets");
    button.setAttribute("aria-label", ft(ctx, "Open Aviary composer snippets"));
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      event.preventDefault();
      openPalette(button, ctx);
    });
    // Beside X's own insert buttons. After Post, it read as something to press once you were done.
    const post = toolbar.querySelector('[data-testid^="tweetButton"]');
    const postColumn = Array.from(toolbar.children).find((child) => post !== null && child.contains(post));
    toolbar.insertBefore(button, postColumn ?? null);
    toolbar.setAttribute(TOOLBAR_ATTR, "1");
  }
}

function configureTrigger(trigger: HTMLElement): void {
  if (!trigger.id) {
    const sequence = ++paletteSequence;
    trigger.id = `av-snippet-trigger-${sequence}`;
    trigger.setAttribute("aria-controls", `av-snippet-menu-${sequence}`);
  }
  trigger.setAttribute("aria-haspopup", "menu");
  trigger.setAttribute("aria-expanded", "false");
}

function openPalette(trigger: HTMLElement, ctx: FeatureContext): void {
  // Close any existing palette before opening a new one (idempotent).
  closePalettes();

  const snippets = ctx.settings.composer.snippets;
  const popover = document.createElement("div");
  popover.setAttribute("data-av-ui", "1");
  const locale = ctx.settings?.i18n?.locale;
  popover.dir =
    locale && locale !== "auto"
      ? localeDirection(locale)
      : document.documentElement.dir === "rtl"
        ? "rtl"
        : "ltr";
  popover.setAttribute(PALETTE_ATTR, "popover");
  popover.setAttribute("popover", "auto");
  popover.className = `av-snippet-popover ${MENU_CLASS}`;
  popover.setAttribute("role", "menu");
  popover.tabIndex = -1;
  popover.id = trigger.getAttribute("aria-controls") ?? `av-snippet-menu-${++paletteSequence}`;
  popover.setAttribute("aria-labelledby", trigger.id);
  trigger.setAttribute("aria-expanded", "true");
  openPaletteTrigger = trigger;

  if (snippets.length === 0) {
    const empty = document.createElement("div");
    empty.className = "av-snippet-empty";
    empty.textContent = ft(ctx, "No snippets yet. Add some in the Control Center, under Saved posts.");
    popover.append(empty);
  } else {
    for (const snippet of snippets) {
      const option = document.createElement("button");
      option.type = "button";
      option.className = `av-snippet-option ${MENU_ITEM_CLASS}`;
      const chars = [...snippet];
      option.textContent = chars.length > 80 ? `${chars.slice(0, 77).join("")}…` : snippet;
      option.setAttribute("role", "menuitem");
      option.tabIndex = -1;
      option.setAttribute("aria-label", snippet);
      option.addEventListener("click", (event) => {
        event.stopPropagation();
        event.preventDefault();
        const inserted = insertSnippet(snippet, trigger);
        if (inserted) {
          ctx.diagnostics.info("Snippet inserted", { length: snippet.length });
          void ctx.auditLog.record("snippet.insert", { length: snippet.length });
        } else {
          ctx.diagnostics.warn("Snippet insert failed: composer not focused");
          // A successful insert is self-evident (the text appears); only the failure needs
          // saying, and it needs to say what to do about it.
          showFeatureToast(ft(ctx, "Click into the composer first, then pick a snippet."), {
            owner: FEATURE_ID,
            tone: "error",
            ctx
          });
        }
        closePalettes(!inserted);
      });
      popover.append(option);
    }
  }

  document.body.append(popover);
  openPaletteNode = popover;
  const menuItems = (): HTMLButtonElement[] =>
    Array.from(popover.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
  const focusMenuItem = (index: number): void => {
    const items = menuItems();
    if (items.length === 0) {
      popover.focus({ preventScroll: true });
      return;
    }
    const next = (index + items.length) % items.length;
    items[next]?.focus({ preventScroll: true });
  };
  const keydown = (event: KeyboardEvent): void => {
    const items = menuItems();
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      closePalettes();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      event.preventDefault();
      focusMenuItem(current + 1);
      return;
    }
    if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      event.preventDefault();
      focusMenuItem(current - 1);
      return;
    }
    if (event.key === "Home") {
      event.preventDefault();
      focusMenuItem(0);
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      focusMenuItem(items.length - 1);
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      items[current]?.click();
    }
  };
  openPaletteKeydown = keydown;
  popover.addEventListener("keydown", keydown);
  popover.addEventListener("toggle", (event) => {
    const closed = (event as Event & { newState?: string }).newState === "closed";
    if (closed && openPaletteNode === popover) {
      // Escape and light-dismiss are handled by the UA. Mirror the state back to the trigger and
      // remove the detached palette so future composer mutations cannot keep stale snippets.
      closePalettes();
    }
  });
  try {
    (popover as HTMLElement & { showPopover?: () => void }).showPopover?.();
  } catch {
    // Both manifest floors ship the Popover API, and an engine without it drops the
    // `:not(:popover-open)` rule at parse time, so the authored display applies. A host with the
    // selector but no methods would otherwise get an invisible palette; the class restores it.
    popover.classList.add("av-popover-unavailable");
  }
  // Positioned after showing so it measures the shown box, matching the AI menu. This one reads
  // only the trigger, so it does not depend on the palette's own height.
  placeMenu(popover, trigger);
  focusMenuItem(0);
}

function findComposerForTrigger(trigger: HTMLElement): HTMLElement | null {
  let cursor: HTMLElement | null = trigger.parentElement;
  while (cursor && cursor !== document.body && cursor !== document.documentElement) {
    const owned = cursor.querySelector<HTMLElement>('[data-testid^="tweetTextarea_"]');
    if (owned) return owned;
    cursor = cursor.parentElement;
  }
  return document.querySelector<HTMLElement>('[data-testid="tweetTextarea_0"]');
}

function insertSnippet(snippet: string, trigger: HTMLElement): boolean {
  const composer = findComposerForTrigger(trigger);
  if (!composer) return false;
  composer.focus();
  // execCommand("insertText") is deprecated but is the only mechanism Draft.js (used by the X
  // composer) recognises as a real edit. Aviary never simulates keystrokes.
  const ok = document.execCommand("insertText", false, snippet);
  if (!ok) {
    return false;
  }
  composer.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: snippet }));
  return true;
}

function ensureComposerStyle(): void {
  usePostControlStyle(FEATURE_ID);
  if (document.getElementById(STYLE_ID)) {
    return;
  }
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = COMPOSER_CSS;
  (document.head ?? document.documentElement).append(style);
}

const COMPOSER_CSS = `
.av-snippet-trigger {
  align-self: center;
  margin-inline: auto 8px;
  font-weight: 700;
}

.av-snippet-popover {
  display: grid;
  gap: 2px;
  width: max-content;
  max-width: min(320px, calc(100vw - 24px));
  max-height: min(360px, calc(100vh - 24px));
}

.av-snippet-empty {
  padding: 8px 10px;
  color: var(--av-muted, rgb(132, 139, 145));
  font-size: 13px;
}
`;
