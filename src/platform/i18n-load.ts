/**
 * When the translation catalog is available. The userscript carries it inline, so there is
 * nothing to wait for. The extension build swaps this module for `extension/i18n-load-lazy.ts`,
 * which fetches the catalog chunk the first time something other than English is needed.
 */
export function translationsReady(_locale: string): boolean {
  return true;
}

export function loadTranslations(_locale: string): Promise<void> {
  return Promise.resolve();
}

/** The export viewer ships every language, so it needs the catalog even when the panel is English. */
export const ALL_LOCALES = "*";
