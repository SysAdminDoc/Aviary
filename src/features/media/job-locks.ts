/**
 * Marks the queued files an open page is saving, so a press and Resume, or two tabs, never save one
 * twice. The browser lets go of a page's marks when it closes, which a stored flag can't do.
 */
export interface HeldJobs {
  /** The ones that were free. Another page, or another part of this one, is saving the rest. */
  ids: ReadonlySet<string>;
  release(): void;
}

type LockManagerLike = {
  request(name: string, options: { ifAvailable: true }, callback: (lock: unknown) => unknown): Promise<unknown>;
};

const PREFIX = "aviary.media.job.";
/** Stands in for the browser's locks where there are none. It covers this page only. */
const heldHere = new Set<string>();

export async function holdJobs(ids: readonly string[]): Promise<HeldJobs> {
  const taken = new Set<string>();
  const locks = (globalThis.navigator as { locks?: LockManagerLike } | undefined)?.locks;
  if (typeof locks?.request !== "function") {
    for (const id of ids) {
      if (heldHere.has(id)) continue;
      heldHere.add(id);
      taken.add(id);
    }
    return { ids: taken, release: () => taken.forEach((id) => heldHere.delete(id)) };
  }
  let release!: () => void;
  const released = new Promise<void>((resolve) => { release = resolve; });
  await Promise.all(ids.map((id) => new Promise<void>((answered) => {
    locks.request(PREFIX + id, { ifAvailable: true }, (lock) => {
      if (lock) taken.add(id);
      answered();
      return lock ? released : undefined;
    }).catch(() => {
      // A browser that refuses locks altogether can't say who else has it. The save goes ahead.
      taken.add(id);
      answered();
    });
  })));
  return { ids: taken, release };
}
