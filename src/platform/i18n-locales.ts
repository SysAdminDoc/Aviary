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

const LEFT_TO_RIGHT_ISOLATE = String.fromCharCode(0x2066);
const FIRST_STRONG_ISOLATE = String.fromCharCode(0x2068);
const POP_ISOLATE = String.fromCharCode(0x2069);

/**
 * Keeps "@name", a filename field such as "{handle}/" and a rule's "dim:" whole inside right-to-left
 * text. The signs around the word have no direction of their own, so they take the line's and the reader sees
 * "name@". Left-to-right text comes back untouched.
 */
export function isolateHandles(text: string, direction: "ltr" | "rtl"): string {
  if (direction !== "rtl") return text;
  return text.replace(/(?<![\w.@\u2066])@\w+|(?<!\u2066)\{\w+\}\/?|(?<!\u2066)\b(?:hide|dim):/g, (handle) => `${LEFT_TO_RIGHT_ISOLATE}${handle}${POP_ISOLATE}`);
}

/** Someone else's words quoted inside a right-to-left sentence keep their own reading order. */
export function isolateQuote(text: string, direction: "ltr" | "rtl"): string {
  return direction === "rtl" ? `${FIRST_STRONG_ISOLATE}${text}${POP_ISOLATE}` : text;
}

/** Turns a label into a question the way the language writes one. */
export function asQuestion(text: string, locale: string): string {
  if (locale === "es") return `\u00bf${text}?`;
  if (locale === "ar") return `${text}\u061f`;
  if (locale === "ja" || locale === "zh-CN") return `${text}\uff1f`;
  if (locale === "fr") return `${text}\u202f?`;
  return `${text}?`;
}

export function supportedLocales(): LocaleEntry[] {
  return LOCALES.map((entry) => ({ ...entry }));
}
