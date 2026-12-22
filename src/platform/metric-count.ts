/**
 * Reads the counts X prints under posts and on profiles, in whichever language X is showing.
 *
 * X abbreviates large counts and localizes the abbreviation: "1.2K" is "1,2 Tsd." in German,
 * "1,2 mil" in Spanish and "1.2万" in Japanese. A reader that only knows K, M and B turns all of
 * those into 1, which is how a post with twelve thousand likes slipped under "keep posts with at
 * least 100 likes". A number carrying a unit this table does not know is therefore reported as
 * unreadable rather than guessed at, so a caller that is about to delete something can keep it.
 */
export type MetricReading = number | "unreadable" | null;

const THOUSAND = 1_000;
const TEN_THOUSAND = 10_000;
const MILLION = 1_000_000;
const HUNDRED_MILLION = 100_000_000;
const BILLION = 1_000_000_000;

/** CJK units attach to what follows them ("1.2万件"), so they carry no word boundary. */
const CJK_UNITS: ReadonlyArray<readonly [string, number]> = [
  ["百万", MILLION], ["百萬", MILLION],
  ["千", THOUSAND], ["천", THOUSAND],
  ["万", TEN_THOUSAND], ["萬", TEN_THOUSAND], ["만", TEN_THOUSAND],
  ["億", HUNDRED_MILLION], ["亿", HUNDRED_MILLION], ["억", HUNDRED_MILLION]
];

/**
 * Word units, matched whole. "mil" is a thousand in Spanish and Portuguese while "mil." is a
 * million in Czech, Slovak and Romanian. "mi" is a million in Brazilian Portuguese, but Italian
 * labels a like "Mi piace".
 */
const WORD_UNITS: ReadonlyArray<readonly [string, number]> = [
  ["mil\\.", MILLION], ["mil", THOUSAND], ["mi(?!\\s+piace)", MILLION],
  ["k", THOUSAND], ["tsd\\.?", THOUSAND], ["tys\\.?", THOUSAND], ["tis\\.?", THOUSAND],
  ["bin", THOUSAND], ["rb", THOUSAND], ["тыс\\.?", THOUSAND], ["тис\\.?", THOUSAND],
  ["ألف", THOUSAND], ["آلاف", THOUSAND], ["אלף", THOUSAND], ["אלפים", THOUSAND],
  ["พัน", THOUSAND], ["हज़ार", THOUSAND],
  ["หมื่น", TEN_THOUSAND], ["แสน", 100_000], ["लाख", 100_000], ["करोड़", 10_000_000],
  ["m", MILLION], ["mn", MILLION], ["mio\\.?", MILLION], ["mill\\.?", MILLION], ["mln", MILLION],
  ["jt", MILLION], ["млн\\.?", MILLION], ["مليون", MILLION], ["מיליון", MILLION], ["ล้าน", MILLION],
  ["b", BILLION], ["bn", BILLION], ["mrd\\.?", BILLION], ["mld", BILLION], ["md", BILLION],
  ["млрд\\.?", BILLION], ["مليار", BILLION]
];

const CJK_LETTER = "\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Hangul}";
const WORD_END = `(?!(?![${CJK_LETTER}])[\\p{L}\\p{M}])`;
const COMPILED_WORD_UNITS = WORD_UNITS.map(
  ([source, scale]) => [new RegExp(`^${source}${WORD_END}`, "iu"), scale] as const
);

const NUMBER_RUN = /\d(?:[\d.,'’]|\s(?=\d{3}(?!\d)))*/u;
const BIDI_MARKS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

export function parseMetricCount(raw: string): MetricReading {
  const text = raw
    .replace(BIDI_MARKS, "")
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, ".")
    .replace(/٬/g, ",");
  const run = NUMBER_RUN.exec(text);
  if (!run) return null;

  const digits = run[0].replace(/[.,'’]+$/, "");
  const { value, fractional } = readNumber(digits);
  if (!Number.isFinite(value)) return null;

  const rest = text.slice(run.index + digits.length).trimStart();
  for (const [unit, scale] of CJK_UNITS) {
    if (rest.startsWith(unit)) return Math.round(value * scale);
  }
  for (const [pattern, scale] of COMPILED_WORD_UNITS) {
    if (pattern.test(rest)) return Math.round(value * scale);
  }
  // Nobody has 1.2 likes. A fraction followed by a word is an abbreviation in a language the
  // tables above do not cover, and reading it as 1 would be a guess.
  if (fractional && /^\p{L}/u.test(rest)) return "unreadable";
  return Math.round(value);
}

/**
 * Reads one engagement control.
 *
 * X puts the exact count in the button's accessible name and an abbreviated one in its text, so
 * both are read and the larger wins: every caller treats a higher count as the reason to leave a
 * post alone. `null` means the control shows no number, which is how X renders zero.
 */
export function readMetricControl(control: Element): MetricReading {
  const readings = [
    parseMetricCount(control.getAttribute("aria-label") ?? ""),
    parseMetricCount(control.textContent ?? "")
  ];
  const counts = readings.filter((reading): reading is number => typeof reading === "number");
  if (counts.length > 0) return Math.max(...counts);
  return readings.includes("unreadable") ? "unreadable" : null;
}

function readNumber(source: string): { value: number; fractional: boolean } {
  const compact = source.replace(/[\s'’]/g, "");
  const lastDot = compact.lastIndexOf(".");
  const lastComma = compact.lastIndexOf(",");
  const lastSeparator = Math.max(lastDot, lastComma);
  if (lastSeparator < 0) return { value: Number(compact), fractional: false };

  const separator = compact[lastSeparator]!;
  const occurrences = compact.split(separator).length - 1;
  const mixed = lastDot >= 0 && lastComma >= 0;
  const digitsAfter = compact.length - lastSeparator - 1;
  const groups = !mixed && (occurrences > 1 || (digitsAfter === 3 && lastSeparator <= 3));
  if (groups) return { value: Number(compact.replace(/[.,]/g, "")), fractional: false };
  const whole = compact.slice(0, lastSeparator).replace(/[.,]/g, "");
  return { value: Number(`${whole}.${compact.slice(lastSeparator + 1)}`), fractional: true };
}
