import {
  openMountedControlCenter,
  startControlCenter,
  stopControlCenter as stopMountedControlCenter
} from "../features/core/control-center.ts";
import { optionalFeatureModules } from "../features/core/optional-features.ts";
import { translateText } from "../platform/i18n.ts";

interface RuntimeI18nBridge {
  __aviaryTranslateText?: (locale: string, english: string) => string;
}

// Bridge the full panel translation catalog back to document-start content features once this
// lazy panel chunk loads, without bundling the catalog into the initial content script.
(globalThis as unknown as RuntimeI18nBridge).__aviaryTranslateText = translateText;

export { optionalFeatureModules, startControlCenter };

export function stopControlCenter(...args: Parameters<typeof stopMountedControlCenter>): ReturnType<typeof stopMountedControlCenter> {
  delete (globalThis as unknown as RuntimeI18nBridge).__aviaryTranslateText;
  return stopMountedControlCenter(...args);
}

export function openControlCenter(options?: { focusSelectorHealth?: boolean }): void {
  openMountedControlCenter(options);
}
