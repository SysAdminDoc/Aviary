import type { AviarySettings, ThemeId } from "./settings.ts";

/**
 * Shared dark palette custom properties for all six authored themes.
 *
 * Kept in its own data-only module so `theme.ts` (content script) and `control-center.ts`
 * (extension panel chunk) share one source of truth without pulling DOM layout logic into
 * the panel bundle.
 */
export const THEME_PALETTE_VARS: Record<Exclude<ThemeId, "off">, string> = {
  dim: `
    --av-bg: rgb(0, 0, 0);
    --av-surface: rgb(15, 20, 25);
    --av-surface-raised: rgb(22, 24, 28);
    --av-border: rgb(47, 51, 54);
    --av-text: rgb(239, 243, 244);
    --av-muted: rgb(132, 139, 145);
    --av-accent: rgb(29, 155, 240);
    --av-danger: rgb(255, 120, 128);
    --av-warn: rgb(247, 183, 73);
    --av-ok: rgb(72, 211, 147);
    --av-on-accent: rgb(5, 10, 15);
    --av-on-danger: rgb(28, 8, 8);
    --av-media-success: rgb(120, 200, 130);
    --av-media-error: rgb(220, 110, 110);
    --av-media-success-text: rgb(206, 240, 210);
    --av-media-error-text: rgb(248, 200, 200);
    --av-accent-secondary: rgb(29, 155, 240);
  `,
  lightsOut: `
    --av-bg: rgb(0, 0, 0);
    --av-surface: rgb(5, 6, 7);
    --av-surface-raised: rgb(14, 15, 17);
    --av-border: rgb(36, 39, 43);
    --av-text: rgb(245, 247, 248);
    --av-muted: rgb(132, 139, 145);
    --av-accent: rgb(29, 155, 240);
    --av-danger: rgb(255, 120, 128);
    --av-warn: rgb(247, 183, 73);
    --av-ok: rgb(72, 211, 147);
    --av-on-accent: rgb(5, 10, 15);
    --av-on-danger: rgb(28, 8, 8);
    --av-media-success: rgb(120, 200, 130);
    --av-media-error: rgb(220, 110, 110);
    --av-media-success-text: rgb(206, 240, 210);
    --av-media-error-text: rgb(248, 200, 200);
    --av-accent-secondary: rgb(29, 155, 240);
  `,
  graphite: `
    --av-bg: rgb(8, 9, 11);
    --av-surface: rgb(18, 20, 23);
    --av-surface-raised: rgb(27, 30, 34);
    --av-border: rgb(55, 60, 66);
    --av-text: rgb(241, 244, 246);
    --av-muted: rgb(150, 157, 164);
    --av-accent: rgb(91, 176, 255);
    --av-danger: rgb(255, 128, 136);
    --av-warn: rgb(247, 189, 90);
    --av-ok: rgb(88, 214, 155);
    --av-on-accent: rgb(6, 10, 14);
    --av-on-danger: rgb(28, 8, 8);
    --av-media-success: rgb(126, 204, 137);
    --av-media-error: rgb(222, 116, 116);
    --av-media-success-text: rgb(208, 241, 212);
    --av-media-error-text: rgb(248, 203, 203);
    --av-accent-secondary: rgb(91, 176, 255);
  `,
  plum: `
    --av-bg: rgb(9, 5, 12);
    --av-surface: rgb(21, 14, 27);
    --av-surface-raised: rgb(32, 22, 41);
    --av-border: rgb(62, 45, 73);
    --av-text: rgb(246, 241, 249);
    --av-muted: rgb(164, 148, 174);
    --av-accent: rgb(205, 142, 255);
    --av-danger: rgb(255, 133, 150);
    --av-warn: rgb(246, 191, 108);
    --av-ok: rgb(112, 216, 168);
    --av-on-accent: rgb(14, 6, 18);
    --av-on-danger: rgb(30, 8, 12);
    --av-media-success: rgb(140, 206, 160);
    --av-media-error: rgb(224, 124, 132);
    --av-media-success-text: rgb(215, 242, 224);
    --av-media-error-text: rgb(249, 208, 212);
    --av-accent-secondary: rgb(205, 142, 255);
  `,
  midnight: `
    --av-bg: rgb(2, 8, 16);
    --av-surface: rgb(9, 18, 30);
    --av-surface-raised: rgb(16, 31, 49);
    --av-border: rgb(38, 60, 82);
    --av-text: rgb(239, 246, 252);
    --av-muted: rgb(139, 160, 178);
    --av-accent: rgb(68, 171, 255);
    --av-danger: rgb(255, 126, 138);
    --av-warn: rgb(247, 187, 96);
    --av-ok: rgb(88, 216, 164);
    --av-on-accent: rgb(3, 12, 22);
    --av-on-danger: rgb(26, 8, 12);
    --av-media-success: rgb(126, 205, 150);
    --av-media-error: rgb(222, 118, 124);
    --av-media-success-text: rgb(210, 242, 220);
    --av-media-error-text: rgb(248, 205, 208);
    --av-accent-secondary: rgb(68, 171, 255);
  `,
  noir: `
    --av-bg: rgb(5, 8, 12);
    --av-surface: rgb(11, 16, 22);
    --av-surface-raised: rgb(18, 25, 33);
    --av-border: rgb(46, 58, 69);
    --av-text: rgb(238, 242, 245);
    --av-muted: rgb(151, 164, 175);
    --av-accent: rgb(110, 194, 226);
    --av-accent-secondary: rgb(164, 148, 224);
    --av-danger: rgb(255, 130, 140);
    --av-warn: rgb(248, 190, 100);
    --av-ok: rgb(92, 219, 168);
    --av-on-accent: rgb(4, 16, 22);
    --av-on-danger: rgb(26, 8, 10);
    --av-media-success: rgb(128, 208, 152);
    --av-media-error: rgb(224, 120, 126);
    --av-media-success-text: rgb(212, 243, 222);
    --av-media-error-text: rgb(249, 206, 210);
  `
};

/**
 * Light-mode surface tokens emitted on `<html>` when `appearance.theme === "off"` on a light X
 * page so every page-injected Aviary overlay inherits WCAG AA >= 4.5:1 colors automatically.
 */
export const LIGHT_PAGE_VARS = `
  --av-bg: rgb(237, 243, 246);
  --av-surface: rgb(250, 252, 253);
  --av-surface-raised: rgb(229, 237, 241);
  --av-border: rgb(194, 207, 214);
  --av-text: rgb(15, 24, 31);
  --av-muted: rgb(78, 94, 105);
  --av-accent: rgb(0, 108, 114);
  --av-accent-secondary: rgb(0, 108, 114);
  --av-danger: rgb(179, 28, 44);
  --av-warn: rgb(139, 91, 0);
  --av-ok: rgb(0, 115, 75);
  --av-on-accent: rgb(255, 255, 255);
  --av-on-danger: rgb(255, 255, 255);
  --av-media-success: rgb(120, 200, 130);
  --av-media-error: rgb(220, 110, 110);
  --av-media-success-text: rgb(16, 98, 44);
  --av-media-error-text: rgb(160, 24, 38);
`;

/**
 * Determines whether Aviary chrome should render in light or dark mode.
 *
 * Authored themes own a dark canvas. When `appearance.theme === "off"`, inspects X's reading
 * surface luminance before falling back to `prefers-color-scheme: light`.
 */
export function detectPageColorMode(settings: AviarySettings): "dark" | "light" {
  if (settings.appearance.theme !== "off") return "dark";

  if (typeof document !== "undefined" && typeof getComputedStyle === "function") {
    for (const node of [
      document.querySelector<HTMLElement>('[data-testid="primaryColumn"]'),
      document.body,
      document.documentElement
    ]) {
      if (!node) continue;
      const match = getComputedStyle(node).backgroundColor.match(
        /rgba?\(\s*(\d+(?:\.\d+)?)\D+(\d+(?:\.\d+)?)\D+(\d+(?:\.\d+)?)(?:\D+(\d*(?:\.\d+)?))?\s*\)/i
      );
      if (!match || (match[4] !== undefined && Number(match[4]) === 0)) continue;
      const perceived = Number(match[1]) * 0.299 + Number(match[2]) * 0.587 + Number(match[3]) * 0.114;
      return perceived >= 170 ? "light" : "dark";
    }
  }

  return globalThis.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
}
