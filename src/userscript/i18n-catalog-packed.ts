import type { PanelCatalog } from "../platform/i18n-catalog.ts";
import { PACKED_LOCALES, PANEL_STRINGS } from "./i18n-catalog-data.ts";
import { browserInflate, createPackedCatalog } from "./packed-catalog.ts";

/**
 * Userscript-build replacement for `platform/i18n-catalog.ts`. Same exports, but each language
 * is unpacked only when `i18n-load-packed.ts` asks for it. Until then lookups miss, which
 * `translateText` already answers with English.
 */
export { PANEL_STRINGS };

export const packedCatalog = createPackedCatalog(PANEL_STRINGS, PACKED_LOCALES, browserInflate());

export function panelCatalog(): PanelCatalog {
  return packedCatalog.catalog;
}
