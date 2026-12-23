import { reportStorageError, unreadable, type StoredRead } from "./storage.ts";
import { StorageFenceLostError, type StorageLockFence } from "./storage-fence.ts";

/**
 * Keeps one large value in parts, so a new entry in a long list rewrites the last part and a small
 * index in place of the whole value.
 *
 * Callers still read and write one value under one key. A part is always written before the index
 * that names it, and whatever it replaced is removed after, so stopping at any point leaves the old
 * value or the new one and never a mix. Every write here runs under the key's storage lock.
 */

/** The captured posts, in any profile. Their lists sit under `records`, one per capture job. */
const SPLIT_KEY = /^(?:.+\.)?export\.checkpoints\.v1$/;
const PIECE_KEY = /^((?:.+\.)?export\.checkpoints)\.(?:index|part\d+)\.v1$/;

/** Characters of JSON in one part. At three bytes a character this still stays under half a megabyte. */
const PART_LIMIT = 128 * 1024;
const READS_AT_ONCE = 8;
/** Another tab may be between two writes, so a missing part is asked for again before it counts. */
const MISSING_PART_WAITS_MS = [0, 50, 250];

export interface PieceStorage {
  /** `value` is undefined when nothing is stored there. */
  read(key: string): Promise<StoredRead<unknown>>;
  set(key: string, value: unknown, fence?: StorageLockFence): Promise<void>;
  remove(key: string, fence?: StorageLockFence): Promise<void>;
  /** Notes what is waiting in the journal now, so the next read finds it. False when it can't tell. */
  lookAgain(key: string): Promise<boolean>;
  /** False while writes go to a journal that is saved whole each time, where parts cost more. */
  takesParts(): boolean;
}

interface PartEntry {
  id: number;
  /**
   * New whenever what's in the part changes, and written into the part as well, so an index can't
   * be read with a part from another write. A part that grew also keeps the one it grew from: when
   * its index never followed, it still holds everything the older index counts.
   */
  revision: string;
  count: number;
  size: number;
}

interface SplitIndex {
  version: 1;
  revision: string;
  /** The value with its lists taken out. Absent when nothing is stored. */
  value?: unknown;
  lists: Array<{ name: string; parts: PartEntry[] }>;
  /** Part numbers no list uses that may still hold something, so nothing is ever left behind. */
  spare: number[];
}

interface HeldPart extends PartEntry {
  items: readonly unknown[];
}

interface HeldList {
  name: string;
  parts: HeldPart[];
}

interface HeldValue {
  index: SplitIndex | null;
  lists: HeldList[];
}

interface PlannedPart {
  /** Set when the part keeps its number and only grew at the end. */
  kept?: PartEntry;
  items: unknown[];
  size: number;
  changed: boolean;
}

export function isSplitKey(key: string): boolean {
  return SPLIT_KEY.test(key);
}

/** The key a piece belongs to, or the key itself. */
export function ownerOfPiece(key: string): string {
  const owner = PIECE_KEY.exec(key)?.[1];
  return owner === undefined ? key : `${owner}.v1`;
}

export class SplitValues {
  readonly #storage: PieceStorage;
  /** The parts read or written last. Their entries are frozen, because callers get the same objects. */
  #cache: { key: string; parts: Map<number, HeldPart> } = { key: "", parts: new Map() };
  /** The last index written here whose spare parts were all removed. */
  #settled = "";

  constructor(storage: PieceStorage) {
    this.#storage = storage;
  }

  async read(key: string): Promise<StoredRead<unknown>> {
    // Whole first. It is removed only after the index is there, so one of the two is always found.
    let whole = await this.#storage.read(key);
    let held = whole.ok ? await this.#load(key) : null;
    if (held && whole.value !== undefined) {
      whole = await this.#storage.read(key);
      // Moved over in the meantime, and what was read first may list posts removed since.
      if (whole.ok && whole.value === undefined) held = await this.#load(key);
    }
    if (!held || !whole.ok) return { value: undefined, ok: false };
    return { value: fold(compose(held), whole.value), ok: true };
  }

  async write(key: string, value: unknown, fence?: StorageLockFence): Promise<void> {
    let held = await this.#load(key);
    if (!held) throw unreadable(key, "write");
    if (!held.index && !this.#storage.takesParts()) {
      await this.#storage.set(key, value, fence);
      return;
    }
    const whole = await this.#storage.read(key);
    if (!whole.ok) throw unreadable(key, "write");
    if (whole.value !== undefined) {
      // Saved by an earlier release, or by a tab still running one. It moves over as it is, and only
      // then does the change go in. Otherwise a stop in between could bring back what was removed.
      held = await this.#commit(key, held, fold(compose(held), whole.value), fence);
      await this.#storage.remove(key, fence);
    }
    await this.#commit(key, held, value, fence);
  }

  async remove(key: string, fence?: StorageLockFence): Promise<void> {
    const held = await this.#load(key);
    if (!held) throw unreadable(key, "write");
    await this.#storage.remove(key, fence);
    if (!held.index) return;
    const left = await this.#commit(key, held, undefined, fence);
    // While a part is still there the index stays, because it is the only record of it.
    if (left.index?.revision === this.#settled) await this.#storage.remove(indexKey(key), fence);
  }

  /** Null when it can't be read right now, which is never the same as empty. */
  async #load(key: string): Promise<HeldValue | null> {
    let seen: string | undefined;
    for (const wait of MISSING_PART_WAITS_MS) {
      if (wait > 0) await delay(wait);
      const stored = await this.#storage.read(indexKey(key));
      if (!stored.ok) return null;
      if (stored.value === undefined) return { index: null, lists: [] };
      if (!isSplitIndex(stored.value)) {
        reportStorageError(key, new Error("The list of saved parts is damaged."), "read");
        return null;
      }
      const index = stored.value;
      const parts = await this.#loadParts(key, index);
      if (!parts) return null;
      const wanted = index.lists.flatMap((list) => list.parts);
      const lacking = wanted.filter((entry) => parts.get(entry.id)?.count !== entry.count).length;
      const last = wait === MISSING_PART_WAITS_MS.at(-1);
      if (lacking > 0 && (!last || index.revision !== seen)) {
        seen = index.revision;
        // With the disk nearly full the small index can go in while the part that grew waits.
        if (!(await this.#storage.lookAgain(key))) return null;
        continue;
      }
      if (lacking > 0) {
        // Written before the index and still not there, so it's gone. The rest must stay reachable,
        // down to the entries of a part that holds fewer than it should.
        reportStorageError(key, new Error(`${lacking} of ${wanted.length} saved parts are missing.`), "read");
      }
      this.#cache = { key, parts };
      return {
        index,
        lists: index.lists.map((list) => ({
          name: list.name,
          parts: list.parts.flatMap((entry) => parts.get(entry.id) ?? [])
        }))
      };
    }
    return null;
  }

  /** Every part the index names, with as much of it as could be found, or null when a read failed. */
  async #loadParts(key: string, index: SplitIndex): Promise<Map<number, HeldPart> | null> {
    const parts = new Map<number, HeldPart>();
    const missing: PartEntry[] = [];
    for (const entry of index.lists.flatMap((list) => list.parts)) {
      const cached = this.#cache.key === key ? this.#cache.parts.get(entry.id) : undefined;
      if (cached && cached.revision === entry.revision && cached.count === entry.count) parts.set(entry.id, cached);
      else missing.push(entry);
    }
    for (let start = 0; start < missing.length; start += READS_AT_ONCE) {
      const batch = missing.slice(start, start + READS_AT_ONCE);
      const reads = await Promise.all(batch.map((entry) => this.#storage.read(partKey(key, entry.id))));
      for (const [place, entry] of batch.entries()) {
        const stored = reads[place]!;
        if (!stored.ok) return null;
        const { revision, grewFrom, items } = asRecord(stored.value);
        if (![revision, grewFrom].includes(entry.revision) || !Array.isArray(items) || items.length === 0) continue;
        // It may hold more than the index counts: a post whose save stopped halfway.
        const found = items.slice(0, entry.count).map(freeze);
        parts.set(entry.id, { ...entry, count: found.length, items: found });
      }
    }
    return parts;
  }

  async #commit(
    key: string,
    held: HeldValue,
    value: unknown,
    fence: StorageLockFence | undefined
  ): Promise<HeldValue> {
    const { rest, lists } = takeApart(value);
    const plans = lists.map(({ name, items }) => ({
      name,
      parts: arrange(held.lists.find((list) => list.name === name)?.parts ?? [], items)
    }));

    const before = held.index?.lists.flatMap((list) => list.parts.map((part) => part.id)) ?? [];
    const spare = held.index?.spare ?? [];
    // Left by a save that stopped before its end. Whoever writes next clears it away.
    const stuck = held.index?.revision === this.#settled ? [] : await this.#removeParts(key, spare, fence);

    const revision = newRevision();
    const taken = new Set([...before, ...stuck]);
    const claimed: number[] = [];
    const next: HeldList[] = plans.map((plan) => ({
      name: plan.name,
      parts: plan.parts.map((part) => {
        const id = part.kept?.id ?? smallestFree(taken);
        if (!part.kept) claimed.push(id);
        taken.add(id);
        return {
          id,
          revision: part.kept && !part.changed ? part.kept.revision : revision,
          count: part.items.length,
          size: part.size,
          items: part.items
        };
      })
    }));

    if (claimed.length > 0) {
      // Named before they are written, so a stop from here on can't leave a part nobody knows of.
      await this.#storage.set(indexKey(key), {
        ...(held.index ?? { version: 1, lists: [] }),
        revision: newRevision(),
        spare: [...stuck, ...claimed]
      } satisfies SplitIndex, fence);
    }
    for (const [place, plan] of plans.entries()) {
      for (const [at, part] of plan.parts.entries()) {
        if (!part.changed) continue;
        const { id, revision: written, items } = next[place]!.parts[at]!;
        const grown = part.kept && { grewFrom: part.kept.revision };
        await this.#storage.set(partKey(key, id), { revision: written, ...grown, items }, fence);
      }
    }

    const used = new Set(next.flatMap((list) => list.parts.map((part) => part.id)));
    const replaced = before.filter((id) => !used.has(id));
    const index: SplitIndex = {
      version: 1,
      revision,
      ...(rest === undefined ? {} : { value: rest }),
      lists: next.map((list) => ({
        name: list.name,
        parts: list.parts.map(({ items: _items, ...entry }) => entry)
      })),
      spare: [...stuck, ...replaced]
    };
    await this.#storage.set(indexKey(key), index, fence);

    let left = stuck;
    if (replaced.length > 0) {
      // A tab that slept through its lease can get this far while a newer save wins. That save may
      // still use these parts.
      const now = await this.#storage.read(indexKey(key));
      if (asRecord(now.value).revision !== revision) {
        throw new StorageFenceLostError("Another tab saved this first.");
      }
      left = [...stuck, ...await this.#removeParts(key, replaced, fence)];
    }
    if (left.length === 0) this.#settled = revision;
    this.#cache = { key, parts: new Map(next.flatMap((list) => list.parts.map((part) => [part.id, part]))) };
    return { index, lists: next };
  }

  /** Removes parts nothing uses and returns the ones that wouldn't go. */
  async #removeParts(key: string, ids: readonly number[], fence: StorageLockFence | undefined): Promise<number[]> {
    const left: number[] = [];
    for (const id of ids) {
      try {
        await this.#storage.remove(partKey(key, id), fence);
      } catch (error) {
        reportStorageError(partKey(key, id), error, "write");
        left.push(id);
      }
    }
    return left;
  }
}

/**
 * Lays a list out over the parts it is already in. A part whose entries are all still there in the
 * same order stays as it is, and new entries fill up the part before them.
 */
function arrange(old: readonly HeldPart[], items: readonly unknown[]): PlannedPart[] {
  const startsWith = new Map(old.map((part, place) => [part.items[0], place]));
  const planned: PlannedPart[] = [];
  let place = 0;
  let passed = 0;
  let at = 0;
  while (at < items.length) {
    // Found by its first entry, or by place when the caller brought copies of the entries.
    const found = startsWith.get(items[at]) ?? place;
    const part = old[found];
    if (part && found >= place && holds(part.items, items, at)) {
      planned.push({ kept: part, items: [...part.items], size: part.size, changed: false });
      at += part.items.length;
      place = found + 1;
      passed = 0;
      continue;
    }
    add(planned, items[at]);
    at += 1;
    passed += 1;
    if (passed === old[place]?.items.length) {
      place += 1;
      passed = 0;
    }
  }
  return planned;
}

function add(planned: PlannedPart[], item: unknown): void {
  const text = JSON.stringify(item) ?? "null";
  let part = planned.at(-1);
  if (!part || part.size + text.length > PART_LIMIT) {
    part = { items: [], size: 0, changed: true };
    planned.push(part);
  }
  // A copy, so a caller that goes on editing its own object can't change what counts as saved.
  part.items.push(freeze(JSON.parse(text)));
  part.size += text.length;
  part.changed = true;
}

function holds(part: readonly unknown[], items: readonly unknown[], at: number): boolean {
  return part.length > 0 && part.every((entry, offset) => same(entry, items[at + offset]));
}

function same(left: unknown, right: unknown): boolean {
  return left === right || JSON.stringify(left) === JSON.stringify(right);
}

function takeApart(value: unknown): { rest: unknown; lists: Array<{ name: string; items: readonly unknown[] }> } {
  if (!isRecord(value) || !isRecord(value.records)) return { rest: value, lists: [] };
  const lists: Array<{ name: string; items: readonly unknown[] }> = [];
  const others: Array<[string, unknown]> = [];
  for (const [name, items] of Object.entries(value.records)) {
    if (Array.isArray(items)) lists.push({ name, items });
    else others.push([name, items]);
  }
  return { rest: { ...value, records: Object.fromEntries(others) }, lists };
}

function compose(held: HeldValue): unknown {
  // Copied, so what a caller does with it can't reach the stored copy.
  const value = structuredClone(held.index?.value);
  if (!isRecord(value) || !isRecord(value.records)) return value;
  const lists = held.lists.map((list) => [list.name, list.parts.flatMap((part) => part.items)] as const);
  return { ...value, records: { ...value.records, ...Object.fromEntries(lists) } };
}

/**
 * A whole value beside the parts is one that was being moved when something stopped, or one an older
 * release wrote since. What is in parts wins, and anything only the other has is added.
 */
function fold(held: unknown, whole: unknown): unknown {
  if (held === undefined) return whole;
  if (!isRecord(held) || !isRecord(whole)) return held;
  const merged: Record<string, unknown> = { ...whole, ...held };
  for (const [field, theirs] of Object.entries(whole)) {
    const ours = held[field];
    if (isRecord(ours) && isRecord(theirs)) merged[field] = { ...theirs, ...ours };
  }
  const records = asRecord(merged.records);
  for (const [name, theirs] of Object.entries(asRecord(whole.records))) {
    const ours = asRecord(held.records)[name];
    if (!Array.isArray(ours) || !Array.isArray(theirs)) continue;
    const known = new Set(ours.map((entry) => JSON.stringify(entry)));
    records[name] = ours.concat(theirs.filter((entry) => !known.has(JSON.stringify(entry))));
  }
  return merged;
}

function isSplitIndex(value: unknown): value is SplitIndex {
  const index = asRecord(value);
  return (
    index.version === 1 &&
    typeof index.revision === "string" &&
    Array.isArray(index.spare) &&
    index.spare.every(isPartId) &&
    Array.isArray(index.lists) &&
    index.lists.every((entry) => {
      const { name, parts } = asRecord(entry);
      return typeof name === "string" && Array.isArray(parts) && parts.every(isPartEntry);
    })
  );
}

function isPartEntry(value: unknown): value is PartEntry {
  const { id, revision, count, size } = asRecord(value);
  return isPartId(id) && typeof revision === "string" && isPartId(count) && isPartId(size);
}

function isPartId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function smallestFree(taken: ReadonlySet<number>): number {
  let id = 0;
  while (taken.has(id)) id += 1;
  return id;
}

function indexKey(key: string): string {
  return key.replace(/\.v1$/, ".index.v1");
}

function partKey(key: string, id: number): string {
  return key.replace(/\.v1$/, `.part${id}.v1`);
}

function newRevision(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function delay(ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

function freeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) freeze(inner);
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}
