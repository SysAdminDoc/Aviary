/**
 * The list of Aviary features X has broken, read from `broken-features.csv` in the repository.
 *
 * Each row names a feature id and the first version that works again, nothing else. The list can
 * only keep a feature off until then. It never carries code, and a fixed set of features can't be
 * named at all: Aviary's own workings (`core.*`) and ad and privacy protection (`privacy.*`).
 * Delete X activity's safety stops aren't a feature of their own. They go with the run, so
 * switching cleanup off stops a run along with them and never leaves one going without them.
 */

export interface BrokenFeatureRow {
  id: string;
  /** The Aviary issue that describes the break, when there is one. */
  issue: number | null;
  /** The first version in which the feature works again. */
  fixedIn: string;
}

/** What a page has switched off, as the panel shows it. */
export interface SwitchedOffFeature {
  id: string;
  title: string;
  fixedIn: string;
  issue: number | null;
}

/** The panel row that switches the list on, which its notice opens. */
export const FEATURE_SWITCH_ROW = "Switch off features X has broken";
export const BROKEN_FEATURES_LIMIT = 100;
const ID = /^[a-z][A-Za-z0-9]{0,40}(?:\.[a-z][A-Za-z0-9]{0,40})?$/;
const VERSION = /^\d{1,5}\.\d{1,5}\.\d{1,5}$/;
const ISSUE = /^\d{1,7}$/;

/** `feature,issue,fixed_in`, one row a line. Blank lines, `#` comments and malformed rows are skipped. */
export function parseBrokenFeatures(text: string): BrokenFeatureRow[] {
  const rows: BrokenFeatureRow[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const cells = line.split(",").map((cell) => cell.trim());
    if (cells.length !== 3) continue;
    const [id = "", issue = "", fixedIn = ""] = cells;
    if (id === "feature" && fixedIn === "fixed_in") continue;
    const row = normalizeBrokenFeatureRow({ id, issue: issue === "" ? null : issue, fixedIn });
    // The first row for a feature wins, so a later typo can't change it.
    if (!row || rows.some((held) => held.id === row.id)) continue;
    rows.push(row);
    if (rows.length >= BROKEN_FEATURES_LIMIT) break;
  }
  return rows;
}

export function normalizeBrokenFeatureRow(value: unknown): BrokenFeatureRow | null {
  if (!value || typeof value !== "object") return null;
  const { id, issue, fixedIn } = value as Record<string, unknown>;
  if (typeof id !== "string" || !ID.test(id) || typeof fixedIn !== "string" || !VERSION.test(fixedIn)) return null;
  const issueText = typeof issue === "number" ? String(issue) : issue;
  if (issueText !== null && issueText !== undefined && (typeof issueText !== "string" || !ISSUE.test(issueText))) return null;
  return { id, issue: typeof issueText === "string" ? Number(issueText) : null, fixedIn };
}

export function isNewerVersion(candidate: string, current: string): boolean {
  const left = candidate.split(".").map(Number);
  const right = current.split(".").map(Number);
  for (let index = 0; index < 3; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return false;
}

export function isProtectedFeature(id: string): boolean {
  return id.startsWith("core.") || id.startsWith("privacy.");
}

/** What "Turn on anyway" remembers. A later row for the same feature asks again. */
export function overrideKey(row: Pick<BrokenFeatureRow, "id" | "fixedIn">): string {
  return `${row.id}@${row.fixedIn}`;
}

/** The rows that keep a feature off on this page: known, not protected, fixed in a later version, not overridden. */
export function rowsToSwitchOff(
  rows: readonly BrokenFeatureRow[],
  { knownIds, currentVersion, overrides }: { knownIds: readonly string[]; currentVersion: string; overrides: readonly string[] }
): BrokenFeatureRow[] {
  const known = new Set(knownIds);
  const overridden = new Set(overrides);
  return rows.filter(
    (row) =>
      known.has(row.id) &&
      !isProtectedFeature(row.id) &&
      isNewerVersion(row.fixedIn, currentVersion) &&
      !overridden.has(overrideKey(row))
  );
}
