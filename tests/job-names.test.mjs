import assert from "node:assert/strict";
import { test } from "node:test";
import { JOB_STATUS_NAMES, jobErrorNote, jobStatusName } from "../src/ui/control-center/job-names.ts";

const upper = (text) => text.toUpperCase();

test("a job's state is shown as a word the panel can translate", () => {
  for (const status of ["queued", "running", "paused", "cancelled", "failed", "completed"]) {
    assert.ok(JOB_STATUS_NAMES[status], `${status} has no name`);
  }
  assert.equal(jobStatusName(upper, "completed"), "FINISHED");
  assert.equal(jobStatusName(upper, "something-new"), "something-new");
});

test("a job's note leaves out what its state already says", () => {
  assert.equal(jobErrorNote(upper, undefined), "");
  assert.equal(jobErrorNote(upper, "Paused by user."), "");
  assert.equal(jobErrorNote(upper, "Cancelled by user."), "");
  assert.equal(
    jobErrorNote(upper, "Interrupted before import completed; resume when ready."),
    " · THE PAGE CLOSED BEFORE THIS FINISHED. RESUME IT WHEN YOU'RE READY."
  );
  assert.equal(jobErrorNote(upper, "ZIP entry 4 is damaged"), " · ZIP entry 4 is damaged");
});
