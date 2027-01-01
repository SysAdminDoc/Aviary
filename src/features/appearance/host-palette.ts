/**
 * Repaints X's own palette with the selected Aviary theme's tokens.
 *
 * X paints its colours two ways. Static ones are React Native Web atomic classes (an `r-` class
 * holding `background-color: rgb(255, 255, 255)`) in `#react-native-stylesheet`; theme colours that
 * depend on the reader's X display setting are often written inline (`style="color: rgb(15, 20,
 * 25)"`), which no ordinary stylesheet rule outranks. An authored theme that only paints the shell
 * therefore left X's light mode as dark text on a dark canvas, and left X's black surfaces as
 * darker patches inside a Noir column.
 *
 * This module reads which palette X is using from the body colour X sets inline, then maps that
 * palette's semantic colours (canvas, raised surfaces, text, secondary text, dividers, hover
 * tints) onto `--av-*`. The class half is rebuilt from X's own sheet whenever X adds rules, so it
 * never depends on a generated class name; the inline half is a fixed set of attribute selectors.
 * Both are scoped by `:where()` so any explicit theme rule still wins over the generic mapping.
 */

export type HostTone = "light" | "dim" | "dark";

const STYLE_ID = "av-host-palette";
const TONE_ATTRIBUTE = "data-av-host-tone";
/** The properties X paints colour with in its atomic sheet. */
const COLOR_PROPERTIES = [
  "color",
  "background-color",
  "background-image",
  "border-top-color",
  "border-right-color",
  "border-bottom-color",
  "border-left-color",
  "box-shadow",
  "fill",
  "stroke",
  "outline-color"
] as const;
type ColorProperty = (typeof COLOR_PROPERTIES)[number];
type Role = "background" | "border" | "text";

interface Mapping {
  /** The Aviary token this X colour stands for. */
  token: string;
  /** Which kinds of property it is remapped on; the same value can mean different things. */
  roles: readonly Role[];
}

const ROLE_OF: Record<ColorProperty, Role> = {
  color: "text",
  fill: "text",
  stroke: "text",
  "background-color": "background",
  "background-image": "background",
  "box-shadow": "border",
  "border-top-color": "border",
  "border-right-color": "border",
  "border-bottom-color": "border",
  "border-left-color": "border",
  "outline-color": "border"
};

const BG: Role[] = ["background"];
const EDGE: Role[] = ["border"];
const INK: Role[] = ["text"];
const SURFACE_AND_EDGE: Role[] = ["background", "border"];

/**
 * X's three display palettes, as measured from its stylesheet and inline styles on 2027-01-01
 * (light and lights out, signed in). Dim is X's published dim palette. Accent, brand, status and
 * media-overlay colours are deliberately absent: they keep X's meaning in every theme.
 */
const HOST_PALETTES: Record<HostTone, Record<string, Mapping>> = {
  light: {
    "255,255,255": { token: "--av-bg", roles: [...BG, ...EDGE] },
    "15,20,25": { token: "--av-text", roles: [...INK, ...BG, ...EDGE] },
    "83,100,113": { token: "--av-muted", roles: [...INK, ...EDGE] },
    "107,127,142": { token: "--av-muted", roles: INK },
    "130,154,171": { token: "--av-muted", roles: INK },
    "239,243,244": { token: "--av-border", roles: EDGE },
    "207,217,222": { token: "--av-border", roles: [...EDGE, ...BG] },
    "185,202,211": { token: "--av-border", roles: [...EDGE, ...BG] },
    "247,249,249": { token: "--av-surface", roles: SURFACE_AND_EDGE }
  },
  dim: {
    "21,32,43": { token: "--av-bg", roles: [...BG, ...EDGE] },
    "247,249,249": { token: "--av-text", roles: INK },
    "139,152,165": { token: "--av-muted", roles: [...INK, ...EDGE] },
    "56,68,77": { token: "--av-border", roles: EDGE },
    "30,39,50": { token: "--av-surface", roles: SURFACE_AND_EDGE }
  },
  dark: {
    "0,0,0": { token: "--av-bg", roles: [...BG, ...EDGE] },
    "231,233,234": { token: "--av-text", roles: INK },
    "113,118,123": { token: "--av-muted", roles: [...INK, ...EDGE] },
    "47,51,54": { token: "--av-border", roles: EDGE },
    "22,24,28": { token: "--av-surface", roles: SURFACE_AND_EDGE },
    "32,35,39": { token: "--av-surface-raised", roles: SURFACE_AND_EDGE }
  }
};

/**
 * Light-mode surfaces that are not a plain palette colour: the raised grey X uses for the search
 * field and chips, which light mode draws as a background but dark mode as a divider.
 */
const LIGHT_RAISED = "239,243,244";

const RGB_PATTERN = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)/g;

let lastTone: HostTone | null = null;
let lastRuleCount = -1;
let lastSheet: CSSStyleSheet | null = null;

/** Which of X's palettes the page is in, from the body colour X writes inline. */
export function detectHostTone(): HostTone | null {
  const body = typeof document === "undefined" ? null : document.body;
  const inline = body?.style.backgroundColor ?? "";
  const match = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(inline);
  if (!match) return null;
  const key = `${match[1]},${match[2]},${match[3]}`;
  if (key === "255,255,255") return "light";
  if (key === "21,32,43") return "dim";
  if (key === "0,0,0") return "dark";
  const luminance = Number(match[1]) * 0.299 + Number(match[2]) * 0.587 + Number(match[3]) * 0.114;
  return luminance >= 170 ? "light" : null;
}

/**
 * Keeps the mapping in step with the page. Cheap when nothing changed: one inline style read and
 * one rule count, which is what lets the theme call it on every observer pass.
 */
export function syncHostPalette(enabled: boolean): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const tone = enabled ? detectHostTone() : null;
  if (!tone) {
    clearHostPalette();
    return;
  }
  if (root.getAttribute(TONE_ATTRIBUTE) !== tone) root.setAttribute(TONE_ATTRIBUTE, tone);
  const sheet = hostSheet();
  const ruleCount = sheet ? safeRuleCount(sheet) : 0;
  const existing = document.getElementById(STYLE_ID);
  if (existing && tone === lastTone && sheet === lastSheet && ruleCount === lastRuleCount) {
    // Keep it after every other sheet: X and other features append theirs as they load.
    if (existing.nextElementSibling !== null && existing.parentElement === document.head) {
      document.head.append(existing);
    }
    return;
  }
  lastTone = tone;
  lastSheet = sheet;
  lastRuleCount = ruleCount;
  const style = existing ?? document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = buildHostPaletteCss(tone, sheet);
  (document.head ?? root).append(style);
}

export function clearHostPalette(): void {
  if (typeof document === "undefined") return;
  document.getElementById(STYLE_ID)?.remove();
  document.documentElement.removeAttribute(TONE_ATTRIBUTE);
  lastTone = null;
  lastSheet = null;
  lastRuleCount = -1;
}

function hostSheet(): CSSStyleSheet | null {
  const node = document.getElementById("react-native-stylesheet");
  return node instanceof HTMLStyleElement ? node.sheet : null;
}

function safeRuleCount(sheet: CSSStyleSheet): number {
  try {
    return sheet.cssRules.length;
  } catch {
    return 0;
  }
}

/** Exported for tests: the whole stylesheet for one tone and one X sheet. */
export function buildHostPaletteCss(tone: HostTone, sheet: CSSStyleSheet | null): string {
  const scope = `:where(html[data-av-theme][${TONE_ATTRIBUTE}="${tone}"])`;
  return [inlineCss(tone, scope), sheet ? classCss(tone, scope, sheet) : ""].join("\n");
}

/** Replaces each mapped colour inside one declaration value, or returns null when none matched. */
export function translateValue(tone: HostTone, property: ColorProperty, value: string): string | null {
  const palette = HOST_PALETTES[tone];
  const role = ROLE_OF[property];
  let changed = false;
  const next = value.replace(RGB_PATTERN, (whole, r, g, b, alpha) => {
    const key = `${r},${g},${b}`;
    let mapping = palette[key];
    if (tone === "light" && key === LIGHT_RAISED && role === "background") {
      mapping = { token: "--av-surface-raised", roles: BG };
    }
    // Light mode's hover and pressed tints are black at a few percent, which vanish on a dark
    // canvas. Solid and heavy blacks are media letterboxes and scrims, and stay black.
    if (tone === "light" && key === "0,0,0" && role === "background" && alpha !== undefined && Number(alpha) <= 0.1) {
      mapping = { token: "--av-text", roles: BG };
    }
    if (!mapping || !mapping.roles.includes(role)) return whole;
    const share = alpha === undefined ? 1 : Number(alpha);
    // Fully transparent is the same in every palette, and counting it as a match would re-declare
    // X's reset classes after X's own sheet, where they outrank the colours meant to replace them.
    if (share <= 0) return whole;
    changed = true;
    if (share >= 1) return `var(${mapping.token})`;
    return `color-mix(in srgb, var(${mapping.token}) ${Math.round(share * 1000) / 10}%, transparent)`;
  });
  return changed ? next : null;
}

function classCss(tone: HostTone, scope: string, sheet: CSSStyleSheet): string {
  let rules: CSSRuleList;
  try {
    rules = sheet.cssRules;
  } catch {
    return "";
  }
  const out: string[] = [];
  // This sheet loads after X's, so a remapped rule outranks every X rule of equal weight, including
  // ones X declared later to override it (a longhand after its shorthand). Once a property has been
  // remapped, each later X rule for it is repeated here too, in X's order, so X's own cascade holds.
  const remapped = new Set<ColorProperty>();
  for (const rule of Array.from(rules)) {
    if (!(rule instanceof CSSStyleRule)) continue;
    // Atomic `r-` classes only. `css-` classes are React Native Web's resets (a black default
    // border, a transparent fill) that every atomic class is meant to override; compound selectors
    // are child combinators and element resets.
    if (!/^\.r-[\w-]+$/.test(rule.selectorText)) continue;
    const declarations: string[] = [];
    for (const property of COLOR_PROPERTIES) {
      const value = rule.style.getPropertyValue(property);
      if (!value) continue;
      const translated = translateValue(tone, property, value);
      if (translated) {
        remapped.add(property);
        declarations.push(`${property}: ${translated}`);
      } else if (remapped.has(property)) {
        declarations.push(`${property}: ${value}`);
      }
    }
    if (declarations.length > 0) out.push(`${scope} ${rule.selectorText} { ${declarations.join("; ")}; }`);
  }
  return out.join("\n");
}

/**
 * Inline colours outrank every stylesheet rule that isn't `!important`. A `color` match has to be
 * anchored at the start of the attribute or after a `; `, or it would also catch
 * `background-color` and `border-color`.
 */
function inlineCss(tone: HostTone, scope: string): string {
  const out: string[] = [];
  for (const [key, mapping] of Object.entries(HOST_PALETTES[tone])) {
    const rgb = `rgb(${key.split(",").join(", ")})`;
    if (mapping.roles.includes("text")) {
      out.push(
        `${scope} [style^="color: ${rgb}"], ${scope} [style*="; color: ${rgb}"] { color: var(${mapping.token}) !important; }`
      );
    }
    if (mapping.roles.includes("background")) {
      out.push(`${scope} [style*="background-color: ${rgb}"] { background-color: var(${mapping.token}) !important; }`);
    }
    if (mapping.roles.includes("border")) {
      out.push(`${scope} [style*="border-color: ${rgb}"] { border-color: var(${mapping.token}) !important; }`);
    }
  }
  if (tone === "light") {
    // Light mode's one raised grey, which the palette table maps as a divider.
    out.push(
      `${scope} [style*="background-color: rgb(239, 243, 244)"] { background-color: var(--av-surface-raised) !important; }`
    );
    // X's light mode draws its strongest buttons near-black with white type. Mapped to the theme's
    // text colour the fill turns light, so the type has to turn dark with it.
    out.push(
      `${scope} [style*="background-color: rgb(15, 20, 25)"] [style^="color: rgb(255, 255, 255)"], ` +
        `${scope} [style*="background-color: rgb(15, 20, 25)"] [style*="; color: rgb(255, 255, 255)"] ` +
        `{ color: var(--av-bg) !important; }`
    );
  }
  // The body's own scrollbar colours are X's palette too, inherited by every scroller in the page.
  out.push(
    `${scope} body { scrollbar-color: color-mix(in srgb, var(--av-muted) 46%, transparent) transparent !important; }`
  );
  return out.join("\n");
}
