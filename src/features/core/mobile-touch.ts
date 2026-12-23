import type { FeatureModule } from "../registry.ts";
import { MENU_CLASS, MENU_ITEM_CLASS, POST_CONTROL_CLASS } from "./post-control.ts";

const STYLE_ID = "av-mobile-touch";

export const mobileTouchFeature: FeatureModule = {
  id: "core.mobileTouch",
  title: "Mobile & touch ergonomics",
  category: "accessibility",

  init(ctx) {
    ensureMobileStyle();
    applyMobileClasses();
    ctx.diagnostics.info("Mobile/touch initialized");
  },

  apply() {
    ensureMobileStyle();
    applyMobileClasses();
  },

  destroy(ctx) {
    document.getElementById(STYLE_ID)?.remove();
    document.documentElement.classList.remove("av-mobile", "av-touch");
    ctx.diagnostics.info("Mobile/touch destroyed");
  }
};

function applyMobileClasses(): void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return;
  }
  const root = document.documentElement;
  const touch = window.matchMedia("(pointer: coarse)").matches;
  const narrow = window.matchMedia("(max-width: 760px)").matches;
  root.classList.toggle("av-touch", touch);
  root.classList.toggle("av-mobile", narrow);
}

function ensureMobileStyle(): void {
  if (document.getElementById(STYLE_ID)) {
    return;
  }
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = MOBILE_CSS;
  (document.head ?? document.documentElement).append(style);
}

// The Control Center lives in a shadow root, so its touch and viewport rules ship with its
// own stylesheet (src/ui/control-center.ts). Only page DOM can be styled from here.
const MOBILE_CSS = `
html.av-touch .${POST_CONTROL_CLASS} {
  min-width: 44px;
  min-height: 44px;
  padding: 8px 10px;
}

html.av-touch [data-av-media-button] {
  min-width: 44px;
  min-height: 44px;
  padding: 8px 12px;
}

html.av-touch .${MENU_CLASS} {
  gap: 8px;
}

html.av-touch .${MENU_ITEM_CLASS} {
  min-width: 44px;
  min-height: 44px;
  padding: 10px 12px;
}

html.av-mobile [data-testid="primaryColumn"] {
  padding-inline: 0;
}
`;
