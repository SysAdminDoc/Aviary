/**
 * Single source of truth for Aviary's supported locales and writing directions.
 *
 * Shared by both the lightweight document-start runtime (`i18n-runtime.ts`) and the full
 * translation catalog (`i18n.ts`) so locale additions never drift across two tables.
 */

export type LocaleCode = "en" | "es" | "pt" | "fr" | "de" | "ja" | "ko" | "zh-CN" | "zh-TW" | "ar" | "he";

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
  { code: "zh-TW", label: "繁體中文", direction: "ltr" },
  { code: "ar", label: "العربية", direction: "rtl" },
  { code: "he", label: "עברית", direction: "rtl" }
];

/**
 * The language Aviary has for a tag a page or a browser gives, such as "es-MX" or "zh-Hant-HK".
 * Chinese goes by its script, which the tag names or the place implies.
 */
export function matchLocale(tag: string | null | undefined): LocaleCode | undefined {
  const [language, ...parts] = (tag ?? "").trim().toLowerCase().split(/[-_]/);
  if (language === "zh") {
    if (parts.includes("hans")) return "zh-CN";
    return parts.some((part) => part === "hant" || part === "tw" || part === "hk" || part === "mo") ? "zh-TW" : "zh-CN";
  }
  return LOCALES.find((entry) => entry.code === language)?.code;
}

/** The language X shows the reader, or else the browser's, when Aviary has it. */
export function readerLocale(): LocaleCode {
  return matchLocale(document.documentElement?.lang) ?? matchLocale(navigator.language) ?? "en";
}

export function localeDirection(locale: string): "ltr" | "rtl" {
  return LOCALES.find((entry) => entry.code === locale)?.direction ?? "ltr";
}

const RIGHT_TO_LEFT_MARK = String.fromCharCode(0x200f);
const LEFT_TO_RIGHT_ISOLATE = String.fromCharCode(0x2066);
const FIRST_STRONG_ISOLATE = String.fromCharCode(0x2068);
const POP_ISOLATE = String.fromCharCode(0x2069);

/**
 * Keeps "@name", a filename field such as "{handle}/", a file ending such as ".txt", a rule's "dim:" and "utm_*"
 * whole inside right-to-left text. The signs around the word have no direction of their own, so they take the
 * line's and the reader sees "name@". Left-to-right text comes back untouched.
 */
export function isolateHandles(text: string, direction: "ltr" | "rtl"): string {
  if (direction !== "rtl") return text;
  return text.replace(/(?<![\w.@\u2066])@\w+|(?<!\u2066)\{\w+\}\/?|(?<!\u2066)\b(?:(?:hide|dim):|utm_\*)|(?<![\w.\u2066])\.[a-z]\w{1,4}\b/g, (handle) => `${LEFT_TO_RIGHT_ISOLATE}${handle}${POP_ISOLATE}`);
}

/** Someone else's words quoted inside a right-to-left sentence keep their own reading order. */
export function isolateQuote(text: string, direction: "ltr" | "rtl"): string {
  return direction === "rtl" ? `${FIRST_STRONG_ISOLATE}${text}${POP_ISOLATE}` : text;
}

/**
 * Keeps the parts of a right-to-left line in order. A number after a Latin word takes that word's
 * direction, so "alice · 3 · 5" would run left to right. A mark at each separator ends the word.
 */
export function separateParts(text: string, direction: "ltr" | "rtl"): string {
  if (direction !== "rtl") return text;
  return text.replace(/(?<!\u200f) · /g, (gap) => `${RIGHT_TO_LEFT_MARK}${gap}`);
}

/** "Saved posts: 3 MB", with the colon the way the language writes it. */
export function labelled(label: string, value: string, locale: string): string {
  if (locale === "fr") return `${label}\u00a0: ${value}`;
  if (locale === "zh-CN" || locale === "zh-TW") return `${label}\uff1a${value}`;
  return `${label}${localeDirection(locale) === "rtl" ? RIGHT_TO_LEFT_MARK : ""}: ${value}`;
}

/** Turns a label into a question the way the language writes one. */
export function asQuestion(text: string, locale: string): string {
  if (locale === "es") return `\u00bf${text}?`;
  if (locale === "ar") return `${text}\u061f`;
  if (locale === "ja" || locale === "zh-CN" || locale === "zh-TW") return `${text}\uff1f`;
  if (locale === "fr") return `${text}\u202f?`;
  return `${text}?`;
}

export function supportedLocales(): LocaleEntry[] {
  return LOCALES.map((entry) => ({ ...entry }));
}
