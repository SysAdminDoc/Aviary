/**
 * Single source of truth for Aviary's supported locales and writing directions.
 *
 * Shared by both the lightweight document-start runtime (`i18n-runtime.ts`) and the full
 * translation catalog (`i18n.ts`) so locale additions never drift across two tables.
 */

export type LocaleCode = "en" | "es" | "pt" | "fr" | "de" | "ja" | "ko" | "zh-CN" | "ar" | "he";

export interface LocaleEntry {
  code: LocaleCode;
  label: string;
  direction: "ltr" | "rtl";
}

export const LOCALES: LocaleEntry[] = [
  { code: "en", label: "English", direction: "ltr" },
  { code: "es", label: "Español", direction: "ltr" },
  { code: "pt", label: "Português", direction: "ltr" },
  { code: "fr", label: "Français", direction: "ltr" },
  { code: "de", label: "Deutsch", direction: "ltr" },
  { code: "ja", label: "日本語", direction: "ltr" },
  { code: "ko", label: "한국어", direction: "ltr" },
  { code: "zh-CN", label: "简体中文", direction: "ltr" },
  { code: "ar", label: "العربية", direction: "rtl" },
  { code: "he", label: "עברית", direction: "rtl" }
];

export function localeDirection(locale: string): "ltr" | "rtl" {
  return LOCALES.find((entry) => entry.code === locale)?.direction ?? "ltr";
}

export function supportedLocales(): LocaleEntry[] {
  return LOCALES.map((entry) => ({ ...entry }));
}
