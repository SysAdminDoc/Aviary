/**
 * When the translation catalog is available. Imported straight from source (tests, tools) the
 * catalog is already parsed, so there is nothing to wait for. Both builds swap this module: the
 * extension for `extension/i18n-load-lazy.ts`, which fetches the catalog chunk the first time
 * something other than English is needed, and the userscript for
 * `userscript/i18n-load-packed.ts`, which unpacks just the language in use from the file itself.
 */
export function translationsReady(_locale: string): boolean {
  return true;
}

export function loadTranslations(_locale: string): Promise<void> {
  return Promise.resolve();
}

/** The export viewer ships every language, so it needs the catalog even when the panel is English. */
export const ALL_LOCALES = "*";
