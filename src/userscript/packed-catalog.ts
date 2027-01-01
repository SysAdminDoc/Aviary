import type { PanelCatalog } from "../platform/i18n-catalog.ts";
import type { LocaleCode } from "../platform/i18n.ts";

/**
 * The userscript's translations, packed. Every language still ships inside the one file, so an
 * offline install and a locally built script keep working, but each is stored deflated and only
 * the language in use gets unpacked. English is the key list itself and never waits.
 *
 * Each packed value is base64 of the deflate-raw bytes of a JSON array aligned index-for-index
 * with the English strings, the same positional shape `platform/i18n-catalog.ts` stores. It is
 * built from that file in the same run, so the two can't drift apart.
 */

/** Turns deflate-raw bytes back into text. */
export type Inflate = (bytes: Uint8Array) => Promise<string>;

export interface PackedCatalog {
  /** Filled in as languages are unpacked; a missing language reads as English. */
  readonly catalog: PanelCatalog;
  ready(locale: string): boolean;
  load(locale: string): Promise<void>;
}

/** Every packed language at once, for the export viewer that carries all of them. */
export const ALL_PACKED_LOCALES = "*";

/** The browser's own inflater, or undefined where `DecompressionStream` doesn't exist. */
export function browserInflate(): Inflate | undefined {
  if (typeof DecompressionStream !== "function" || typeof TextDecoder !== "function") {
    return undefined;
  }
  return async (bytes) => {
    // The same route archive import takes in `features/export/zip-reader.ts`. "deflate-raw" is the
    // bare stream the build writes; "deflate" would expect a zlib header.
    const reader = new Blob([new Uint8Array(bytes)])
      .stream()
      .pipeThrough(new DecompressionStream("deflate-raw"))
      .getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        const chunk = next.value as Uint8Array;
        chunks.push(chunk);
        length += chunk.byteLength;
      }
    } finally {
      reader.releaseLock();
    }
    const joined = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      joined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new TextDecoder().decode(joined);
  };
}

function base64Bytes(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

export function createPackedCatalog(
  strings: readonly string[],
  packed: Readonly<Record<string, string>>,
  inflate: Inflate | undefined
): PackedCatalog {
  const catalog: PanelCatalog = {};
  const pending = new Map<string, Promise<void>>();

  const unpacked = (locale: string): boolean => catalog[locale as LocaleCode] !== undefined;
  const packedLocales = (): string[] => Object.keys(packed);

  const unpack = async (locale: string): Promise<void> => {
    const encoded = packed[locale];
    if (encoded === undefined || unpacked(locale)) return;
    if (!inflate) {
      throw new Error("This browser can't unpack Aviary's translations, so the panel stays in English.");
    }
    const values = JSON.parse(await inflate(base64Bytes(encoded))) as (string | null)[];
    const bundle: Record<string, string> = {};
    const count = Math.min(values.length, strings.length);
    for (let index = 0; index < count; index += 1) {
      const value = values[index];
      const key = strings[index];
      if (value != null && key !== undefined) {
        bundle[key] = value;
      }
    }
    catalog[locale as LocaleCode] = bundle;
  };

  const loadOne = (locale: string): Promise<void> => {
    if (unpacked(locale) || packed[locale] === undefined) return Promise.resolve();
    let job = pending.get(locale);
    if (!job) {
      job = unpack(locale).finally(() => {
        pending.delete(locale);
      });
      pending.set(locale, job);
    }
    return job;
  };

  return {
    catalog,
    ready(locale) {
      if (locale === ALL_PACKED_LOCALES) return packedLocales().every(unpacked);
      return locale === "en" || packed[locale] === undefined || unpacked(locale);
    },
    async load(locale) {
      if (locale === ALL_PACKED_LOCALES) {
        await Promise.all(packedLocales().map(loadOne));
        return;
      }
      if (locale === "en") return;
      await loadOne(locale);
    }
  };
}
