import type { PanelCatalog } from "../platform/i18n-catalog.ts";

/**
 * Extension-build replacement for `platform/i18n-catalog.ts` inside the panel chunk. The real
 * catalog is about a megabyte, so it lives in its own chunk and an English panel never loads it.
 * Until it arrives every lookup misses, which `translateText` already answers with English.
 */
interface CatalogHost {
  AviaryExtensionI18nChunk?: { panelCatalog(): PanelCatalog; PANEL_STRINGS: string[] };
}

const host = globalThis as typeof globalThis & CatalogHost;
const EMPTY: PanelCatalog = {};

export const PANEL_STRINGS: string[] = [];

export function translationCatalogLoaded(): boolean {
  return host.AviaryExtensionI18nChunk !== undefined;
}

export function panelCatalog(): PanelCatalog {
  return host.AviaryExtensionI18nChunk?.panelCatalog() ?? EMPTY;
}
