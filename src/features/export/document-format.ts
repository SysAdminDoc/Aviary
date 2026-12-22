/** Dates for exported pages. Free of imports so the WACZ worker can use it too. */

/**
 * A date the way a person reads one, always in UTC and labeled so.
 *
 * The host's own time zone would make one library export differently on two computers, and a page
 * passed to somebody else would show the sender's clock without saying whose it was.
 */
export function documentTime(date: Date, locale: string): string {
  return formatUtc(date, locale, { hour: "numeric", minute: "2-digit", timeZoneName: "short" });
}

/** The day alone, for a list where the clock time is noise. */
export function documentDay(date: Date, locale: string): string {
  return formatUtc(date, locale, {});
}

function formatUtc(date: Date, locale: string, clock: Intl.DateTimeFormatOptions): string {
  const options: Intl.DateTimeFormatOptions = {
    year: "numeric",
    month: "short",
    day: "numeric",
    ...clock,
    timeZone: "UTC"
  };
  try {
    return new Intl.DateTimeFormat(locale, options).format(date);
  } catch {
    return new Intl.DateTimeFormat("en", options).format(date);
  }
}
