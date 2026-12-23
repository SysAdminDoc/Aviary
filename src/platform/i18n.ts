import { PANEL_STRINGS, panelCatalog } from "./i18n-catalog.ts";
import type { LocaleCode } from "./i18n-locales.ts";

export {
  LOCALES,
  asQuestion,
  isolateHandles,
  isolateQuote,
  labelled,
  localeDirection,
  separateParts,
  supportedLocales,
  type LocaleCode,
  type LocaleEntry
} from "./i18n-locales.ts";

/**
 * Render-time lookup for panel copy. Unknown strings return themselves, so an untranslated
 * or freshly-edited label degrades to English instead of to an empty box or a key name.
 */
export function translateText(locale: string, english: string): string {
  if (locale === "en") {
    return english;
  }
  return panelCatalog()[locale as LocaleCode]?.[english] ?? english;
}

/** True when the catalog actually carries this string — not "the output differs". */
export function hasTranslation(locale: string, english: string): boolean {
  if (locale === "en") {
    return true;
  }
  return panelCatalog()[locale as LocaleCode]?.[english] !== undefined;
}

export interface LocaleCoverage {
  translated: number;
  total: number;
  percent: number;
}

/**
 * Coverage of a locale against the generated `PANEL_STRINGS` manifest. English is trivially
 * complete. This is the denominator the test suite asserts on; the panel itself reports the
 * narrower number it measured from the render it just performed.
 */
export function panelCoverage(locale: string): LocaleCoverage {
  const total = PANEL_STRINGS.length;
  if (locale === "en") {
    return { translated: total, total, percent: 100 };
  }
  const bundle = panelCatalog()[locale as LocaleCode];
  let translated = 0;
  for (const source of PANEL_STRINGS) {
    if (bundle?.[source] !== undefined) {
      translated += 1;
    }
  }
  return { translated, total, percent: Math.round((translated / total) * 100) };
}
