/** Sizes as people read them. Free of imports so the archive worker can use it too. */

const UNITS = ["byte", "kilobyte", "megabyte", "gigabyte"] as const;

/**
 * A size in the reader's own number format and unit names: "1.4 MB", "1,4 Mo", "512 bytes". Counted in
 * thousands, as the units say, so a limit someone set to 1 MB reads back as 1 MB and not 977 KB.
 */
export function formatSize(bytes: number, locale: string): string {
  let value = Math.max(0, bytes);
  let step = 0;
  while (Math.round(value) >= 1000 && step < UNITS.length - 1) {
    value /= 1000;
    step += 1;
  }
  const options: Intl.NumberFormatOptions = {
    style: "unit",
    unit: UNITS[step]!,
    unitDisplay: step === 0 ? "long" : "short",
    maximumFractionDigits: step > 0 && value < 10 ? 1 : 0
  };
  // The locale data writes "kB". Every file manager these sizes get compared with writes "KB".
  return numberFormat(locale, options).format(value).replace("kB", "KB");
}

/** A count in the reader's own number format: "12,345", "12.345", "12 345". */
export function formatCount(value: number, locale: string): string {
  return numberFormat(locale, {}).format(value);
}

/** A count the way X abbreviates one: "12.4K", "3,2 Mio.", "1.2万". */
export function formatCompactCount(value: number, locale: string): string {
  return numberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

function numberFormat(locale: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  try {
    return new Intl.NumberFormat(locale, options);
  } catch {
    return new Intl.NumberFormat("en", options);
  }
}
