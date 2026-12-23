import { ROUTE_NAMES } from "./page-part-names.ts";

/**
 * How a saved job's state reads in the panel. The stores keep the short internal words, because
 * those are written to disk and into exported reports.
 */
export const JOB_STATUS_NAMES: Record<string, string> = {
  active: "Running",
  cancelled: "Cancelled",
  complete: "Finished",
  completed: "Finished",
  error: "Failed",
  failed: "Failed",
  paused: "Paused",
  queued: "Waiting",
  removed: "Removed",
  running: "Running",
  waiting: "Waiting"
};

/** Where a job's posts came from: a page of X, an archive, or the data X itself loads. */
export const JOB_SOURCES: Record<string, string> = {
  ...ROUTE_NAMES,
  archive: "X archive",
  capture: "Captured posts"
};

const INTERRUPTED = /^Interrupted before\b/;
const SAYS_NO_MORE_THAN_THE_STATUS = /^(?:Paused|Cancelled) by user\.$/;

export function jobStatusName(t: (english: string) => string, status: string): string {
  const name = JOB_STATUS_NAMES[status];
  return name ? t(name) : status;
}

/** The note after a job's counts, or nothing when the status already covers it. */
export function jobErrorNote(t: (english: string) => string, error: string | undefined): string {
  if (!error || SAYS_NO_MORE_THAN_THE_STATUS.test(error)) return "";
  const text = INTERRUPTED.test(error)
    ? t("The page closed before this finished. Resume it when you're ready.")
    : error;
  return ` · ${text}`;
}
