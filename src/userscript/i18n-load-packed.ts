import { packedCatalog } from "./i18n-catalog-packed.ts";
import { ALL_PACKED_LOCALES } from "./packed-catalog.ts";

/** Userscript-build replacement for `platform/i18n-load.ts`. English never waits. */
export const ALL_LOCALES = ALL_PACKED_LOCALES;

export function translationsReady(locale: string): boolean {
  return packedCatalog.ready(locale);
}

export function loadTranslations(locale: string): Promise<void> {
  return packedCatalog.load(locale);
}
