// The live probe's Node side: how its steps become a report, and the profile copy it runs on.

import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * Puts the steps in order and marks each one whose client differs from the step before it. In
 * rebuilt-client mode a step that isn't on the rebuilt client also counts as a fallback.
 * Each step is `{ label, method, observed }`, where `observed` is what `collectProbeStep` returned.
 */
export function buildProbeReport(steps, { mode = "signed-in", rebuilt = false } = {}) {
  let previous = null;
  const marked = steps.map((step, index) => {
    const client = step.observed.client;
    const shellChanged = previous !== null && client !== previous;
    previous = client;
    return {
      step: index + 1,
      label: step.label,
      method: step.method,
      ...step.observed,
      shellChanged,
      fellBack: rebuilt && client !== "xweb"
    };
  });
  return {
    generator: "aviary-live-probe",
    mode,
    rebuilt,
    steps: marked,
    shellChanges: marked.filter((step) => step.shellChanged).length,
    fellBack: marked.some((step) => step.fellBack)
  };
}

/** Copies a browser profile to a private temp folder for `run`, and always deletes the copy. */
export async function withProfileCopy(source, run) {
  const copy = await mkdtemp(path.join(tmpdir(), "aviary-live-probe-"));
  try {
    if (source) {
      await cp(source, copy, {
        recursive: true,
        // A running browser's locks and caches are no use to the copy and slow it down, and a stale
        // DevToolsActivePort sends Playwright to a port nothing listens on.
        filter: (file) =>
          !/(?:^|[\\/])(?:Singleton\w*|lockfile|LOCK|DevToolsActivePort|Cache|Code Cache|GPUCache|Service Worker)$/i.test(
            file
          )
      });
    }
    return await run(copy);
  } finally {
    await rm(copy, { recursive: true, force: true });
  }
}
