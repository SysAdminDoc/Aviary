import {
  openMountedControlCenter,
  startControlCenter as startMountedControlCenter,
  stopControlCenter as stopMountedControlCenter
} from "../features/core/control-center.ts";
import { optionalFeatureModules } from "../features/core/optional-features.ts";
import { translateText } from "../platform/i18n.ts";
import { loadTranslations } from "../platform/i18n-load.ts";

interface RuntimeI18nBridge {
  __aviaryTranslateText?: (locale: string, english: string) => string;
}

// Bridge the full panel translation catalog back to document-start content features once this
// lazy panel chunk loads, without bundling the catalog into the initial content script.
(globalThis as unknown as RuntimeI18nBridge).__aviaryTranslateText = translateText;

export { loadTranslations, optionalFeatureModules };

export function startControlCenter(
  ...args: Parameters<typeof startMountedControlCenter>
): ReturnType<typeof startMountedControlCenter> {
  (globalThis as unknown as RuntimeI18nBridge).__aviaryTranslateText = translateText;
  return startMountedControlCenter(...args);
}

export function stopControlCenter(
  ...args: Parameters<typeof stopMountedControlCenter>
): ReturnType<typeof stopMountedControlCenter> {
  delete (globalThis as unknown as RuntimeI18nBridge).__aviaryTranslateText;
  return stopMountedControlCenter(...args);
}

export function openControlCenter(options?: { focusSelectorHealth?: boolean; section?: string; row?: string }): void {
  openMountedControlCenter(options);
}
