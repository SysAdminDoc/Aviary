/**
 * Small extension-side locale adapter. The full translated panel catalog lives in the panel
 * chunk, so document-start features use English until that chunk is requested. Direction metadata
 * stays here because it is tiny and is needed by page-level controls.
 */

export {
  LOCALES,
  localeDirection,
  supportedLocales,
  type LocaleCode,
  type LocaleEntry
} from "./i18n-locales.ts";

export function translateText(_locale: string, english: string): string {
  return english;
}

export function hasTranslation(_locale: string, english: string): boolean {
  return english.length > 0;
}

export function panelCoverage(_locale: string) {
  return { translated: 0, total: 0, percent: 0 };
}
