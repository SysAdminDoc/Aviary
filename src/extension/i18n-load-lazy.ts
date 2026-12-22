import { loadExtensionChunk } from "./chunk-request.ts";
import { translationCatalogLoaded } from "./i18n-catalog-lazy.ts";

/** Extension-build replacement for `platform/i18n-load.ts`. English never costs a download. */
const RESOURCE = "chunks/extension-panel-i18n.js";

export const ALL_LOCALES = "*";

let inFlight: Promise<void> | undefined;

export function translationsReady(locale: string): boolean {
  return locale === "en" || translationCatalogLoaded();
}

export function loadTranslations(locale: string): Promise<void> {
  if (translationsReady(locale)) return Promise.resolve();
  inFlight ??= loadExtensionChunk(RESOURCE, "translation", translationCatalogLoaded).finally(() => {
    inFlight = undefined;
  });
  return inFlight;
}
