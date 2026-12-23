import type { DownloadQueue } from "./queue.ts";

/**
 * Marks the queued files an open page is saving, so a press and Resume, or two tabs, never save one
 * twice. The browser lets go of a page's marks when it closes, which a stored flag can't do.
 */
export interface HeldJobs {
  /** The ones that were free. Another page, or another part of this one, is saving the rest. */
  ids: ReadonlySet<string>;
  /** Other tabs may touch them once everything this page did to them is stored. */
  release(): Promise<void>;
}

type LockManagerLike = {
  request(name: string, options: { ifAvailable: true }, callback: (lock: unknown) => unknown): Promise<unknown>;
  query(): Promise<{ held?: ReadonlyArray<{ name?: string }> }>;
};

const PREFIX = "aviary.media.job.";
/** Well inside the time the queue's own marks last. */
const RENEW_MS = 4 * 60 * 1000;
/** Stands in for the browser's locks where there are none. It covers this page only. */
const heldHere = new Set<string>();

function lockManager(): LockManagerLike | undefined {
  const locks = (globalThis.navigator as { locks?: LockManagerLike } | undefined)?.locks;
  return typeof locks?.request === "function" ? locks : undefined;
}

/** The files the open pages on this address are saving. */
export async function heldJobIds(): Promise<ReadonlySet<string>> {
  const locks = lockManager();
  if (!locks) return heldHere;
  // A browser that refuses to say knows of none, the same as when a file is taken.
  const { held = [] } = await locks.query().catch(() => ({ held: [] }));
  return new Set(held.flatMap(({ name }) => name?.startsWith(PREFIX) ? [name.slice(PREFIX.length)] : []));
}

export async function holdJobs(ids: readonly string[], queue: DownloadQueue | undefined): Promise<HeldJobs> {
  const { ids: taken, letGo } = await takeLocks(ids);
  const renew = setInterval(() => {
    const going = [...taken].filter((id) => queue?.get(id)?.heldBy);
    if (going.length > 0) queue?.hold(going).catch(() => undefined);
  }, RENEW_MS);
  return {
    ids: taken,
    async release() {
      clearInterval(renew);
      await queue?.letGo(taken);
      letGo();
    }
  };
}

async function takeLocks(ids: readonly string[]): Promise<{ ids: ReadonlySet<string>; letGo(): void }> {
  const taken = new Set<string>();
  const locks = lockManager();
  if (!locks) {
    for (const id of ids) {
      if (heldHere.has(id)) continue;
      heldHere.add(id);
      taken.add(id);
    }
    return { ids: taken, letGo: () => taken.forEach((id) => heldHere.delete(id)) };
  }
  let letGo!: () => void;
  const released = new Promise<void>((resolve) => { letGo = resolve; });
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
  return { ids: taken, letGo };
}
