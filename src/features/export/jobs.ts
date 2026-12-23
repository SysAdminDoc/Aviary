import { wordsOnly } from "../../platform/inline-text.ts";
import { readStored, type StorageGateway } from "../../platform/storage.ts";
import { mutateStored, replaceStored } from "../../platform/storage-lock.ts";
import type {
  ExportCheckpoint,
  ExportFormat,
  ExportJobProgress,
  ExportJobStatus,
  ExportRecord
} from "./types.ts";

export const CHECKPOINT_KEY = "aviary.export.checkpoints.v1";

export const RETENTION_KEYS = {
  maxJobs: "aviary.retention.maxJobs",
  maxRecordsPerJob: "aviary.retention.maxRecordsPerJob",
  maxAgeDays: "aviary.retention.maxAgeDays"
} as const;

export interface RetentionPolicy {
  /** Zero disables the limit. */
  maxJobs: number;
  /** Zero disables the limit. */
  maxRecordsPerJob: number;
  /** Zero disables the limit. */
  maxAgeDays: number;
}

export interface RetentionSweepResult {
  removedJobs: number;
  removedRecords: number;
  retainedJobs: number;
  policy: RetentionPolicy;
}

export const DEFAULT_RETENTION_POLICY: RetentionPolicy = {
  maxJobs: 0,
  maxRecordsPerJob: 0,
  maxAgeDays: 0
};

export interface CheckpointStoreShape {
  jobs: Record<string, ExportCheckpoint>;
  records: Record<string, ExportRecord[]>;
}

const EMPTY: CheckpointStoreShape = { jobs: {}, records: {} };

type CheckpointField = keyof ExportCheckpoint;

type CheckpointChange =
  | { kind: "start" | "open"; job: ExportCheckpoint }
  | { kind: "append"; jobId: string; records: ExportRecord[]; total: number | null; updatedAt: string }
  | { kind: "update"; jobId: string; set: Partial<ExportCheckpoint>; remove?: readonly CheckpointField[] }
  | { kind: "updates"; updates: ReadonlyArray<{ jobId: string; set: Partial<ExportCheckpoint>; remove?: readonly CheckpointField[] }> }
  | { kind: "remove"; jobId: string }
  | { kind: "markUnavailable"; tweetId: string; observedAt: string }
  | { kind: "clearUnavailable"; tweetId: string }
  | { kind: "sweep"; policy: RetentionPolicy };

/**
 * A change that can't be written rejects, and memory keeps saying what is stored. The one
 * exception is a captured post: it stays readable in this tab and goes in with the next write.
 */
export class CheckpointStore {
  readonly #storage: StorageGateway;
  readonly #unsaved = new Map<string, ExportRecord[]>();
  #state: CheckpointStoreShape = EMPTY;
  #policy: RetentionPolicy = DEFAULT_RETENTION_POLICY;
  #loaded = false;

  constructor(storage: StorageGateway) {
    this.#storage = storage;
  }

  async load(): Promise<RetentionSweepResult> {
    if (this.#loaded) return emptySweep(this.#policy, Object.keys(this.#state.jobs).length);
    const raw = await readStored<CheckpointStoreShape>(this.#storage, CHECKPOINT_KEY, EMPTY);
    this.#state = {
      jobs: normalizeJobs(raw?.jobs),
      records: normalizeRecords(raw?.records)
    };
    this.#policy = await loadRetentionPolicy(this.#storage);
    this.#loaded = true;
    const interrupted = Object.entries(raw?.jobs ?? {})
      .filter(([, value]) => Boolean(value && typeof value === "object" && (value as Partial<ExportCheckpoint>).status === "running"))
      .map(([jobId]) => ({
        jobId,
        set: {
          status: "paused" as const,
          done: false,
          resumeOnBoot: true,
          error: "Interrupted before completion; resume when ready."
        }
      }));
    if (interrupted.length > 0) {
      // Persist the recovery transition before sweep so a second context cannot write the live
      // status back over the paused state this boot just discovered.
      await this.#tryPersist({ kind: "updates", updates: interrupted });
    }
    return this.#tidy();
  }

  get retentionPolicy(): RetentionPolicy {
    return { ...this.#policy };
  }

  list(): ExportCheckpoint[] {
    return Object.values(this.#state.jobs);
  }

  records(jobId: string): ExportRecord[] {
    return this.#state.records[jobId] ?? [];
  }

  /** Every job's records, in one list. */
  allRecords(): ExportRecord[] {
    return this.list().flatMap((job) => this.records(job.jobId));
  }

  /** Swaps a cut-off or blank text for the full one, when any job on this device has read it. */
  fillText(records: readonly ExportRecord[]): ExportRecord[] {
    const wanted = new Set(records.filter((record) => record.textState && record.tweetId).map((record) => record.tweetId));
    if (wanted.size === 0) return [...records];
    const full = new Map<string, string>();
    for (const held of Object.values(this.#state.records)) {
      for (const { tweetId, text, textState } of held) {
        if (tweetId && !textState && wanted.has(tweetId) && text.trim()) full.set(tweetId, text);
      }
    }
    return records.map((record) => {
      const text = record.textState && record.tweetId ? full.get(record.tweetId) : undefined;
      if (text === undefined) return record;
      const { textState: _cutOff, ...rest } = record;
      return { ...rest, text };
    });
  }

  hasTweetId(tweetId: string): boolean {
    const clean = tweetId.trim();
    if (!clean) return false;
    for (const records of Object.values(this.#state.records)) {
      if (records.some((record) => record.tweetId === clean)) return true;
    }
    return false;
  }

  async markUnavailable(tweetId: string, observedAt = new Date().toISOString()): Promise<number> {
    await this.load();
    const clean = tweetId.trim();
    const parsedMs = Date.parse(observedAt);
    if (!clean || !Number.isFinite(parsedMs)) return 0;
    const iso = new Date(parsedMs).toISOString();
    let matched = 0;
    for (const records of Object.values(this.#state.records)) {
      for (const record of records) {
        if (record.tweetId !== clean) continue;
        const prevMs = record.lastSeenUnavailableAt ? Date.parse(record.lastSeenUnavailableAt) : NaN;
        if (Number.isFinite(prevMs) && parsedMs - prevMs < 60_000) continue;
        matched += 1;
      }
    }
    if (matched === 0) return 0;
    return (await this.#tryPersist({ kind: "markUnavailable", tweetId: clean, observedAt: iso })) ? matched : 0;
  }

  async clearUnavailable(tweetId: string): Promise<number> {
    await this.load();
    const clean = tweetId.trim();
    if (!clean) return 0;
    let matched = 0;
    for (const records of Object.values(this.#state.records)) {
      for (const record of records) {
        if (record.tweetId === clean && record.lastSeenUnavailableAt) matched += 1;
      }
    }
    if (matched === 0) return 0;
    return (await this.#tryPersist({ kind: "clearUnavailable", tweetId: clean })) ? matched : 0;
  }

  /** Updates in-memory cache when the core vanished-post observer patches storage directly. */
  syncUnavailable(tweetId: string, observedAt: string | null): void {
    const clean = tweetId.trim();
    if (!clean) return;
    const changed = setUnavailable(this.#state, clean, observedAt);
    for (const [jobId, unsaved] of this.#unsaved) {
      this.#unsaved.set(jobId, unsaved.map((record) => changed.get(record) ?? record));
    }
  }

  unavailableRecords(query = ""): ExportRecord[] {
    const needle = query.trim().toLocaleLowerCase();
    const seen = new Set<string>();
    const matches: ExportRecord[] = [];
    for (const records of Object.values(this.#state.records)) {
      for (const record of records) {
        if (typeof record.lastSeenUnavailableAt !== "string" || record.lastSeenUnavailableAt.length === 0) {
          continue;
        }
        const key = record.tweetId ?? recordKey(record);
        if (seen.has(key)) continue;
        if (
          needle &&
          ![record.tweetId, record.handle, record.displayName, record.text, record.permalink]
            .filter(Boolean)
            .some((value) => value!.toLocaleLowerCase().includes(needle))
        ) {
          continue;
        }
        seen.add(key);
        matches.push(cloneRecord(record));
      }
    }
    return matches.sort((left, right) =>
      (right.lastSeenUnavailableAt ?? "").localeCompare(left.lastSeenUnavailableAt ?? "")
    );
  }

  async start(jobId: string, surface: string, formats: ExportFormat[], preserveRawPayloads: boolean): Promise<void> {
    await this.load();
    await this.#persist({ kind: "start", job: newJob(jobId, surface, formats, preserveRawPayloads) });
    this.#unsaved.delete(jobId);
    await this.#tidy();
  }

  /**
   * Starts a job unless one is already going. Every tab feeds the same capture job, and a tab
   * that opened before the job existed must add to it, not clear it. One that was cancelled goes
   * on, since there's no other job these posts could go to.
   */
  async open(jobId: string, surface: string, formats: ExportFormat[], preserveRawPayloads: boolean): Promise<void> {
    await this.load();
    const stored = this.#state.jobs[jobId];
    if (stored && !isTerminal(stored.status)) return;
    await this.#persist({ kind: "open", job: newJob(jobId, surface, formats, preserveRawPayloads) });
    await this.#tidy();
  }

  /** Adds to a job and returns how many posts are now stored for it, 0 when it's over or gone. */
  async append(jobId: string, batch: ExportRecord[]): Promise<number> {
    await this.load();
    const job = this.#state.jobs[jobId];
    if (!job || isTerminal(job.status)) return 0;
    const records = [...(this.#state.records[jobId] ?? [])];
    const added = mergeRecords(records, batch);
    const unsaved = [...(this.#unsaved.get(jobId) ?? []), ...added];
    if (unsaved.length === 0) return job.recordCount;
    this.#unsaved.set(jobId, unsaved);
    this.#state.records[jobId] = this.#policy.maxRecordsPerJob > 0
      ? records.slice(-this.#policy.maxRecordsPerJob)
      : records;
    await this.#persist({
      kind: "append",
      jobId,
      records: unsaved,
      total: job.progress.total,
      updatedAt: new Date().toISOString()
    });
    const stored = this.#state.jobs[jobId];
    return stored && !isTerminal(stored.status) ? stored.recordCount : 0;
  }

  async finish(jobId: string): Promise<void> {
    await this.load();
    if (!this.#state.jobs[jobId]) return;
    await this.append(jobId, []);
    const job = this.#state.jobs[jobId];
    if (!job) return;
    await this.#update(
      jobId,
      {
        done: true,
        status: "completed",
        progress: { completed: job.recordCount, total: job.progress.total ?? job.recordCount },
        resumeOnBoot: false
      },
      ["error"]
    );
  }

  async pause(jobId: string): Promise<boolean> {
    await this.load();
    const job = this.#state.jobs[jobId];
    if (!job || isTerminal(job.status)) return false;
    await this.append(jobId, []);
    await this.#update(jobId, { status: "paused", done: false, resumeOnBoot: false });
    return true;
  }

  async resume(jobId: string): Promise<boolean> {
    await this.load();
    const job = this.#state.jobs[jobId];
    if (!job || (job.status !== "paused" && job.status !== "queued")) return false;
    await this.#update(jobId, { status: "running", done: false, resumeOnBoot: false }, ["error"]);
    return true;
  }

  /** Goes on with a job that was finished because the page looked like it was closing. */
  async reopen(jobId: string): Promise<boolean> {
    await this.load();
    const job = this.#state.jobs[jobId];
    if (job?.status !== "completed") return false;
    await this.#update(jobId, { status: "running", done: false, progress: { ...job.progress, total: null } });
    return true;
  }

  async cancel(jobId: string): Promise<boolean> {
    await this.load();
    const job = this.#state.jobs[jobId];
    if (!job || isTerminal(job.status)) return false;
    await this.append(jobId, []);
    await this.#update(jobId, { status: "cancelled", done: true, resumeOnBoot: false });
    return true;
  }

  /** Never rejects: whoever calls it is already reporting `error`, and that is the one to show. */
  async fail(jobId: string, error: unknown): Promise<boolean> {
    try {
      await this.load();
    } catch {
      return false;
    }
    const job = this.#state.jobs[jobId];
    if (!job || isTerminal(job.status)) return false;
    const set: Partial<ExportCheckpoint> = {
      status: "failed",
      done: true,
      resumeOnBoot: false,
      updatedAt: new Date().toISOString(),
      error: error instanceof Error ? error.message : String(error)
    };
    const unsaved = new Set(this.#unsaved.get(jobId) ?? []);
    this.#unsaved.delete(jobId);
    if (!(await this.#tryPersist({ kind: "update", jobId, set }))) {
      this.#state.jobs[jobId] = { ...job, ...set };
      this.#state.records[jobId] = (this.#state.records[jobId] ?? []).filter((record) => !unsaved.has(record));
    }
    return true;
  }

  async updateProgress(jobId: string, progress: Partial<ExportJobProgress>): Promise<boolean> {
    await this.load();
    const job = this.#state.jobs[jobId];
    if (!job || isTerminal(job.status)) return false;
    await this.#update(jobId, {
      progress: {
        completed: nonNegativeInteger(progress.completed, job.progress.completed),
        total: progress.total === null ? null : nonNegativeInteger(progress.total, job.progress.total ?? 0)
      }
    });
    return true;
  }

  listResumable(): ExportCheckpoint[] {
    return this.list()
      .filter((job) => job.status === "paused" && job.resumeOnBoot)
      .sort(compareJobs);
  }

  async remove(jobId: string): Promise<void> {
    await this.load();
    await this.#persist({ kind: "remove", jobId });
  }

  /** Applies the limits the user chose. Rejects if what they asked to remove is still there. */
  async sweep(policy: RetentionPolicy = this.#policy): Promise<RetentionSweepResult> {
    await this.load();
    this.#policy = normalizeRetentionPolicy(policy);
    let result = emptySweep(this.#policy, Object.keys(this.#state.jobs).length);
    await this.#persist({ kind: "sweep", policy: this.#policy }, (nextResult) => {
      result = nextResult;
    });
    return result;
  }

  /** The same sweep as housekeeping after another change. The next one catches what this misses. */
  async #tidy(): Promise<RetentionSweepResult> {
    return this.sweep().catch(() => emptySweep(this.#policy, Object.keys(this.#state.jobs).length));
  }

  async #update(
    jobId: string,
    set: Partial<ExportCheckpoint>,
    remove?: readonly CheckpointField[]
  ): Promise<void> {
    await this.#persist({
      kind: "update",
      jobId,
      set: { ...set, updatedAt: new Date().toISOString() },
      ...(remove ? { remove } : {})
    });
  }

  async #tryPersist(change: CheckpointChange): Promise<boolean> {
    try {
      await this.#persist(change);
      return true;
    } catch {
      return false;
    }
  }

  async #persist(
    change: CheckpointChange,
    onResult?: (result: RetentionSweepResult) => void
  ): Promise<void> {
    const next = await mutateStored<CheckpointStoreShape>(
      this.#storage,
      CHECKPOINT_KEY,
      EMPTY,
      (stored) => {
        const applied = applyCheckpointChange(stored, change, this.#policy);
        onResult?.(applied.result);
        return applied.state;
      }
    );
    this.#state = normalizeCheckpointState(next);
    if (change.kind === "append") {
      const written = new Set(change.records);
      const left = (this.#unsaved.get(change.jobId) ?? []).filter((record) => !written.has(record));
      if (left.length > 0) this.#unsaved.set(change.jobId, left);
      else this.#unsaved.delete(change.jobId);
    }
    for (const [jobId, unsaved] of this.#unsaved) {
      const job = this.#state.jobs[jobId];
      if (!job || isTerminal(job.status)) {
        this.#unsaved.delete(jobId);
        continue;
      }
      const records = [...(this.#state.records[jobId] ?? [])];
      mergeRecords(records, unsaved);
      this.#state.records[jobId] = records;
    }
  }
}

function normalizeCheckpointState(value: unknown): CheckpointStoreShape {
  if (!value || typeof value !== "object") return { jobs: {}, records: {} };
  const raw = value as Partial<CheckpointStoreShape>;
  return {
    jobs: normalizeJobs(raw.jobs, false),
    records: normalizeRecords(raw.records)
  };
}

function newJob(
  jobId: string,
  surface: string,
  formats: ExportFormat[],
  preserveRawPayloads: boolean
): ExportCheckpoint {
  const now = new Date().toISOString();
  return {
    jobId,
    startedAt: now,
    surface,
    recordCount: 0,
    done: false,
    formats,
    preserveRawPayloads,
    status: "running",
    progress: { completed: 0, total: null },
    updatedAt: now,
    resumeOnBoot: false
  };
}

function cloneJob(job: ExportCheckpoint): ExportCheckpoint {
  return {
    ...job,
    formats: [...job.formats],
    progress: { ...job.progress }
  };
}

function cloneRecord(record: ExportRecord): ExportRecord {
  return { ...record };
}

function applyCheckpointChange(
  value: unknown,
  change: CheckpointChange,
  policy: RetentionPolicy
): { state: CheckpointStoreShape; result: RetentionSweepResult } {
  const state = normalizeCheckpointState(value);
  let result = emptySweep(policy, Object.keys(state.jobs).length);

  if (change.kind === "start") {
    state.jobs[change.job.jobId] = cloneJob(change.job);
    state.records[change.job.jobId] = [];
  } else if (change.kind === "open") {
    const job = state.jobs[change.job.jobId];
    if (!job) {
      state.jobs[change.job.jobId] = cloneJob(change.job);
      state.records[change.job.jobId] = [];
    } else if (isTerminal(job.status)) {
      goOnWith(job);
    }
  } else if (change.kind === "append") {
    const job = state.jobs[change.jobId];
    if (job && !isTerminal(job.status)) {
      // A tab that opens takes every running job for one that was cut off. This one wasn't.
      if (job.status === "paused" && job.resumeOnBoot) goOnWith(job);
      const records = state.records[change.jobId] ?? [];
      mergeRecords(records, change.records.map(cloneRecord));
      const retained = policy.maxRecordsPerJob > 0
        ? records.slice(-policy.maxRecordsPerJob)
        : records;
      state.records[change.jobId] = retained;
      job.recordCount = retained.length;
      // Preserve a total already written by another context. A stale append often carries
      // `null`, and letting it win would erase useful progress metadata while the records merge.
      job.progress = {
        completed: retained.length,
        total: job.progress.total ?? change.total
      };
      job.updatedAt = change.updatedAt;
    }
  } else if (change.kind === "update") {
    applyCheckpointUpdate(state, change.jobId, change.set, change.remove);
  } else if (change.kind === "updates") {
    for (const update of change.updates) {
      applyCheckpointUpdate(state, update.jobId, update.set, update.remove);
    }
  } else if (change.kind === "remove") {
    delete state.jobs[change.jobId];
    delete state.records[change.jobId];
  } else if (change.kind === "markUnavailable") {
    setUnavailable(state, change.tweetId, change.observedAt);
  } else if (change.kind === "clearUnavailable") {
    setUnavailable(state, change.tweetId, null);
  } else {
    const swept = sweepCheckpointState(state, policy);
    result = swept.result;
    return { state: swept.state, result };
  }

  return { state, result };
}

function goOnWith(job: ExportCheckpoint): void {
  job.status = "running";
  job.done = false;
  job.resumeOnBoot = false;
  delete job.error;
}

/** Stored records are shared and can't be edited, so a changed one takes the old one's place. */
function setUnavailable(
  state: CheckpointStoreShape,
  tweetId: string,
  observedAt: string | null
): Map<ExportRecord, ExportRecord> {
  const changed = new Map<ExportRecord, ExportRecord>();
  for (const records of Object.values(state.records)) {
    for (const [place, record] of records.entries()) {
      if (record.tweetId !== tweetId) continue;
      records[place] = { ...record, lastSeenUnavailableAt: observedAt };
      changed.set(record, records[place]);
    }
  }
  return changed;
}

function applyCheckpointUpdate(
  state: CheckpointStoreShape,
  jobId: string,
  set: Partial<ExportCheckpoint>,
  remove: readonly CheckpointField[] | undefined
): void {
  const job = state.jobs[jobId];
  // A stale update cannot recreate a job removed by another tab.
  if (!job) return;
  state.jobs[jobId] = { ...job, ...set, progress: set.progress ? { ...set.progress } : { ...job.progress } };
  for (const field of remove ?? []) delete state.jobs[jobId][field];
}

function sweepCheckpointState(
  input: CheckpointStoreShape,
  policy: RetentionPolicy
): { state: CheckpointStoreShape; result: RetentionSweepResult } {
  const state = normalizeCheckpointState(input);
  const beforeJobs = Object.keys(state.jobs).length;
  const beforeRecords = Object.values(state.records).reduce((total, records) => total + records.length, 0);
  const removeIds = new Set<string>();

  if (policy.maxAgeDays > 0) {
    const cutoff = Date.now() - policy.maxAgeDays * 24 * 60 * 60 * 1000;
    for (const job of Object.values(state.jobs)) {
      const startedAt = Date.parse(job.startedAt);
      if (Number.isFinite(startedAt) && startedAt < cutoff) removeIds.add(job.jobId);
    }
  }

  if (policy.maxJobs > 0) {
    const newest = Object.values(state.jobs)
      .filter((job) => !removeIds.has(job.jobId))
      .sort(compareJobs)
      .slice(-policy.maxJobs)
      .map((job) => job.jobId);
    const keepIds = new Set(newest);
    for (const job of Object.values(state.jobs)) {
      if (!removeIds.has(job.jobId) && !keepIds.has(job.jobId)) removeIds.add(job.jobId);
    }
  }

  for (const jobId of removeIds) {
    delete state.jobs[jobId];
    delete state.records[jobId];
  }
  for (const job of Object.values(state.jobs)) {
    const records = state.records[job.jobId] ?? [];
    if (policy.maxRecordsPerJob > 0 && records.length > policy.maxRecordsPerJob) {
      state.records[job.jobId] = records.slice(-policy.maxRecordsPerJob);
    }
    job.recordCount = state.records[job.jobId]?.length ?? 0;
  }

  const afterRecords = Object.values(state.records).reduce((total, records) => total + records.length, 0);
  return {
    state,
    result: {
      removedJobs: beforeJobs - Object.keys(state.jobs).length,
      removedRecords: beforeRecords - afterRecords,
      retainedJobs: Object.keys(state.jobs).length,
      policy: { ...policy }
    }
  };
}

export function normalizeRetentionPolicy(input: unknown): RetentionPolicy {
  const record = input && typeof input === "object" ? input as Record<string, unknown> : {};
  return {
    maxJobs: retentionNumber(record.maxJobs, DEFAULT_RETENTION_POLICY.maxJobs, 10_000),
    maxRecordsPerJob: retentionNumber(
      record.maxRecordsPerJob,
      DEFAULT_RETENTION_POLICY.maxRecordsPerJob,
      100_000
    ),
    maxAgeDays: retentionNumber(record.maxAgeDays, DEFAULT_RETENTION_POLICY.maxAgeDays, 3_650)
  };
}

export async function loadRetentionPolicy(storage: StorageGateway): Promise<RetentionPolicy> {
  const [maxJobs, maxRecordsPerJob, maxAgeDays] = await Promise.all([
    storage.get<unknown>(RETENTION_KEYS.maxJobs, DEFAULT_RETENTION_POLICY.maxJobs),
    storage.get<unknown>(RETENTION_KEYS.maxRecordsPerJob, DEFAULT_RETENTION_POLICY.maxRecordsPerJob),
    storage.get<unknown>(RETENTION_KEYS.maxAgeDays, DEFAULT_RETENTION_POLICY.maxAgeDays)
  ]);
  return normalizeRetentionPolicy({ maxJobs, maxRecordsPerJob, maxAgeDays });
}

export async function saveRetentionPolicy(
  storage: StorageGateway,
  input: RetentionPolicy
): Promise<RetentionPolicy> {
  const policy = normalizeRetentionPolicy(input);
  await Promise.all([
    replaceStored(storage, RETENTION_KEYS.maxJobs, policy.maxJobs),
    replaceStored(storage, RETENTION_KEYS.maxRecordsPerJob, policy.maxRecordsPerJob),
    replaceStored(storage, RETENTION_KEYS.maxAgeDays, policy.maxAgeDays)
  ]);
  return policy;
}

function retentionNumber(value: unknown, fallback: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(max, Math.trunc(value)));
}

function compareJobs(left: ExportCheckpoint, right: ExportCheckpoint): number {
  const leftAt = Date.parse(left.startedAt);
  const rightAt = Date.parse(right.startedAt);
  if (leftAt !== rightAt) return leftAt - rightAt;
  return left.jobId.localeCompare(right.jobId);
}

function emptySweep(policy: RetentionPolicy, retainedJobs: number): RetentionSweepResult {
  return { removedJobs: 0, removedRecords: 0, retainedJobs, policy: { ...policy } };
}

/**
 * Adds what's new to `records` and returns it. A post seen again with its full text takes the
 * place of a copy that was saved blank or cut off, and a blank or cut-off copy never joins a
 * full one.
 */
function mergeRecords(records: ExportRecord[], batch: readonly ExportRecord[]): ExportRecord[] {
  const seen = new Set<string>();
  const byPost = new Map<string, number[]>();
  const index = (record: ExportRecord, position: number): void => {
    seen.add(recordKey(record));
    if (record.tweetId) {
      const positions = byPost.get(record.tweetId);
      if (positions) positions.push(position);
      else byPost.set(record.tweetId, [position]);
    }
  };
  records.forEach(index);
  const added: ExportRecord[] = [];
  for (const record of batch) {
    if (seen.has(recordKey(record))) continue;
    const copies = record.tweetId ? byPost.get(record.tweetId) ?? [] : [];
    if (copies.some((position) => completes(records[position]!, record))) continue;
    const partial = copies.find((position) => completes(record, records[position]!));
    if (partial === undefined) {
      index(record, records.length);
      records.push(record);
    } else {
      const whole = withCapturedParts(record, records[partial]!);
      seen.add(recordKey(whole));
      records[partial] = whole;
    }
    added.push(record);
  }
  return added;
}

/**
 * True when `whole` holds everything `part` does and more. A copy marked as cut off is taken at its
 * word: the page expands links that X's own data leaves short, so its opening may not match letter
 * for letter.
 */
function completes(whole: ExportRecord, part: ExportRecord): boolean {
  if (whole.text.trim().length > 0 && !whole.textState && part.textState) return true;
  if (part.textState && whole.textState) return whole.text.length > part.text.length;
  return !(whole.textState && !part.textState) && isPartOf(part.text, whole.text);
}

/** X's own data carries no media list, so a fuller text keeps the photos the page copy had. */
function withCapturedParts(whole: ExportRecord, part: ExportRecord): ExportRecord {
  return {
    ...whole,
    media: whole.media.length > 0 ? whole.media : part.media,
    ...(whole.poll || !part.poll ? {} : { poll: part.poll }),
    ...(whole.quote || !part.quote ? {} : { quote: part.quote }),
    ...(whole.article || !part.article ? {} : { article: part.article }),
    ...(whole.birdwatch || !part.birdwatch ? {} : { birdwatch: part.birdwatch })
  };
}

/**
 * True for a blank text, one an earlier version saved without its emoji, or an opening that ends in
 * "…" with or without X's own link after it.
 */
function isPartOf(part: string, whole: string): boolean {
  if (part.length >= whole.length) return false;
  if (wordsOnly(part) === wordsOnly(whole) || part.trim().length === 0) return true;
  const opening = /^([\s\S]*\S)\s*(?:…|\.\.\.)(?:\s*https:\/\/t\.co\/\w+)?\s*$/.exec(part)?.[1];
  return opening !== undefined && whole.startsWith(opening);
}

function recordKey(record: ExportRecord): string {
  const identity = record.tweetId
    ? `tweet:${record.tweetId}`
    : `source:${record.permalink ?? ""}|${record.surface}|${record.handle ?? ""}`;
  return `${identity}|${record.text.length}|${hashRecordText(record.text)}`;
}

function normalizeJobs(input: unknown, recoverRunning = true): Record<string, ExportCheckpoint> {
  if (!input || typeof input !== "object") return {};
  const result: Record<string, ExportCheckpoint> = {};
  for (const [jobId, value] of Object.entries(input)) {
    const job = normalizeJob(value, jobId, recoverRunning);
    if (job) result[job.jobId] = job;
  }
  return result;
}

function normalizeRecords(input: unknown): Record<string, ExportRecord[]> {
  if (!input || typeof input !== "object") return {};
  const result: Record<string, ExportRecord[]> = {};
  for (const [jobId, records] of Object.entries(input)) {
    if (Array.isArray(records)) result[jobId] = records as ExportRecord[];
  }
  return result;
}

function normalizeJob(value: unknown, fallbackId: string, recoverRunning = true): ExportCheckpoint | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<ExportCheckpoint>;
  const jobId = typeof raw.jobId === "string" && raw.jobId.length > 0 ? raw.jobId : fallbackId;
  const startedAt = typeof raw.startedAt === "string" ? raw.startedAt : new Date(0).toISOString();
  const recordCount = nonNegativeInteger(raw.recordCount, 0);
  const persistedStatus = validStatus(raw.status)
    ? raw.status
    : raw.done === true
      ? "completed"
      : "paused";
  // A process that died cannot leave a live runner behind. Reclassify it as an interrupted,
  // user-visible pause and make it eligible for the next boot's explicit resume check.
  const status = recoverRunning && persistedStatus === "running" ? "paused" : persistedStatus;
  const progress = normalizeProgress(raw.progress, recordCount);
  return {
    jobId,
    startedAt,
    surface: typeof raw.surface === "string" ? raw.surface : "unknown",
    recordCount,
    done: status === "completed" || status === "cancelled" || status === "failed",
    formats: Array.isArray(raw.formats) ? raw.formats.filter(isExportFormat) : ["json"],
    preserveRawPayloads: raw.preserveRawPayloads === true,
    status,
    progress,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : startedAt,
    resumeOnBoot: status === "paused" && (persistedStatus === "running" || raw.resumeOnBoot !== false),
    ...(typeof raw.error === "string" && raw.error.length > 0 ? { error: raw.error } : {})
  };
}

function normalizeProgress(value: unknown, fallback: number): ExportJobProgress {
  if (!value || typeof value !== "object") return { completed: fallback, total: null };
  const raw = value as Partial<ExportJobProgress>;
  return {
    completed: nonNegativeInteger(raw.completed, fallback),
    total: raw.total === null ? null : nonNegativeInteger(raw.total, fallback)
  };
}

function validStatus(value: unknown): value is ExportJobStatus {
  return value === "queued" || value === "running" || value === "paused" || value === "cancelled" || value === "failed" || value === "completed";
}

function isExportFormat(value: unknown): value is ExportFormat {
  return value === "json" || value === "csv" || value === "html" || value === "markdown" || value === "xlsx";
}

function isTerminal(status: ExportJobStatus): boolean {
  return status === "cancelled" || status === "failed" || status === "completed";
}

function nonNegativeInteger(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : fallback;
}

function hashRecordText(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}
