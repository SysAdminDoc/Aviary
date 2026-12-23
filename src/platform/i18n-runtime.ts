/**
 * Small extension-side locale adapter for everything outside the panel chunk. The translations are
 * a megabyte, so they have a chunk of their own that start-up asks for when the reader's language
 * isn't English. Until it's there, and for English, a string is its own translation.
 */

import { panelCatalog } from "../extension/i18n-catalog-lazy.ts";
import type { LocaleCode } from "./i18n-locales.ts";

export {
  LOCALES,
  isolateHandles,
  isolateQuote,
  labelled,
  localeDirection,
  matchLocale,
  separateParts,
  supportedLocales,
  type LocaleCode,
  type LocaleEntry
} from "./i18n-locales.ts";

export function translateText(locale: string, english: string): string {
  return panelCatalog()[locale as LocaleCode]?.[english] ?? english;
}

export function hasTranslation(_locale: string, english: string): boolean {
  return english.length > 0;
}

export function panelCoverage(_locale: string) {
  return { translated: 0, total: 0, percent: 0 };
}
