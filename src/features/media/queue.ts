import type { StorageGateway } from "../../platform/storage.ts";
import { mutateStored } from "../../platform/storage-lock.ts";
import {
  normalizeMediaSidecarRequest,
  type MediaSidecarRequest
} from "./sidecar.ts";
import { normalizeImageMetadata, type ImageMetadata } from "./xmp.ts";
import {
  normalizeDownloadQuality,
  type DownloadQualityReceipt
} from "../../extension/download-state.ts";
import { heldJobIds } from "./job-locks.ts";
import { imageFilename } from "./urls.ts";

export type JobStatus =
  | "queued"
  | "running"
  | "paused"
  | "cancelled"
  | "completed"
  | "failed"
  | "opened"
  | "duplicate";

export interface DownloadJob {
  id: string;
  url: string;
  fallbackUrls?: string[];
  fallbackQualities?: DownloadQualityReceipt[];
  filename: string;
  kind?: "photo" | "video" | "thumbnail" | "audio" | "subtitle";
  mediaId?: string | null;
  /** Quality proof retained with the queue item, never a source URL in history. */
  quality?: DownloadQualityReceipt;
  /** Browser download id retained while a handoff awaits terminal confirmation. */
  downloadId?: number;
  /** What the browser was handed under that id, which can be a GIF and not the MP4 at `url`. */
  handedQuality?: DownloadQualityReceipt;
  sidecar?: MediaSidecarRequest;
  /** The post's details to write into a photo, kept so a resumed save still writes them. */
  metadata?: ImageMetadata;
  status: JobStatus;
  error?: string;
  startedAt?: string;
  finishedAt?: string;
  resumeOnBoot?: boolean;
  /**
   * The address of the page that is saving it. The browser's locks say so too, but x.com can't see
   * pro.x.com's. Gone once the browser has the transfer, which can then be asked about it.
   */
  heldBy?: { origin: string; until: number };
}

export interface QueueSnapshot {
  total: number;
  running: number;
  queued: number;
  completed: number;
  failed: number;
  opened: number;
  duplicate: number;
  paused: number;
  cancelled: number;
  recent: DownloadJob[];
}

export const MEDIA_QUEUE_KEY = "aviary.media.queue.v1";
const RECENT_LIMIT = 40;
const QUEUE_LIMIT = 5_000;
/** How long a page that closed in the middle of a save keeps X's other addresses off that file. */
const HOLD_MS = 10 * 60 * 1000;
const ORIGIN = globalThis.location?.origin ?? "";
interface QueueState {
  sequence: number;
  jobs: DownloadJob[];
}

type QueueField = keyof DownloadJob;

type QueueChange =
  | { kind: "add"; job: DownloadJob; sequence: number }
  | { kind: "update"; id: string; set: Partial<DownloadJob>; remove?: readonly QueueField[] }
  | { kind: "updates"; updates: ReadonlyArray<{ id: string; set: Partial<DownloadJob>; remove?: readonly QueueField[] }> }
  | { kind: "retry"; ids: readonly string[] }
  | { kind: "hold"; ids: readonly string[]; until: number }
  | { kind: "interrupted"; ids: readonly string[] }
  | { kind: "remove"; id: string }
  | { kind: "clear"; sequence: number };

export class DownloadQueue {
  readonly #jobs: DownloadJob[] = [];
  readonly #listeners = new Set<(snapshot: QueueSnapshot) => void>();
  readonly #storage: StorageGateway | undefined;
  readonly #onPersistError: ((error: unknown) => void) | undefined;
  #seq = 0;
  #loaded = false;
  #persistTail: Promise<void> = Promise.resolve();
  #changeSequence = 0;
  #pendingChanges: Array<{ token: number; change: QueueChange }> = [];
  #lastPersistFailure: { token: number; error: unknown } | undefined;

  constructor(storage?: StorageGateway, onPersistError?: (error: unknown) => void) {
    this.#storage = storage;
    this.#onPersistError = onPersistError;
  }

  async load(): Promise<void> {
    if (this.#loaded) return;
    this.#loaded = true;
    if (!this.#storage) return;
    try {
      const raw = await this.#storage.get<QueueState>(MEDIA_QUEUE_KEY, { sequence: 0, jobs: [] });
      const jobs = Array.isArray(raw?.jobs) ? raw.jobs.filter(isDownloadJob).map(normalizeJob) : [];
      this.#jobs.push(...jobs.slice(-QUEUE_LIMIT));
      this.#seq = Math.max(
        Number.isFinite(raw?.sequence) ? Math.trunc(raw.sequence) : 0,
        ...this.#jobs.map((job) => sequenceFromId(job.id))
      );
      const running = jobs.filter((job) => job.status === "running");
      if (running.length > 0) {
        const held = await heldJobIds();
        const change = {
          kind: "interrupted" as const,
          ids: running.flatMap(({ id }) => held.has(id) ? [] : [id])
        };
        this.#adopt(applyQueueChange(this.#currentState(), change));
        this.#persist(change);
      }
      this.#notify();
    } catch (error) {
      this.#onPersistError?.(error);
    }
  }

  async flush(): Promise<void> {
    await this.#persistTail;
  }

  /** Takes in what other tabs have done with the queue. False when it couldn't be read. */
  async refresh(): Promise<boolean> {
    return this.#queuePersist({ kind: "updates", updates: [] }).then(() => true, () => false);
  }

  /** Marks jobs as this page's to save, and returns the ones no other X address is saving. */
  async hold(ids: Iterable<string>): Promise<ReadonlySet<string>> {
    const wanted = [...ids];
    await this.#queuePersist({ kind: "hold", ids: wanted, until: Date.now() + HOLD_MS });
    return new Set(wanted.filter((id) => {
      const job = this.get(id);
      return job && !isHeldElsewhere(job);
    }));
  }

  /** Takes this page's marks off again, once everything it did to the jobs is stored. */
  async letGo(ids: Iterable<string>): Promise<void> {
    const mine = [...ids].filter((id) => this.get(id)?.heldBy?.origin === ORIGIN);
    if (mine.length > 0) this.#persist({ kind: "hold", ids: mine, until: 0 });
    await this.flush();
  }

  get(jobId: string): DownloadJob | undefined {
    const job = this.#jobs.find((entry) => entry.id === jobId);
    return job && cloneJob(job);
  }

  /** Persists every queued item before a batch starts its first external handoff. */
  async checkpoint(): Promise<void> {
    const through = this.#changeSequence;
    await this.#persistTail;
    const failure = this.#lastPersistFailure;
    if (failure && failure.token <= through) {
      this.#lastPersistFailure = undefined;
      throw failure.error;
    }
  }

  enqueue(job: Omit<DownloadJob, "id" | "status">): DownloadJob {
    const entry: DownloadJob = {
      id: `job-${++this.#seq}-${randomSuffix()}`,
      status: "queued",
      resumeOnBoot: true,
      heldBy: { origin: ORIGIN, until: Date.now() + HOLD_MS },
      ...job
    };
    this.#jobs.push(entry);
    this.#trim();
    this.#persist({ kind: "add", job: cloneJob(entry), sequence: this.#seq });
    this.#notify();
    return entry;
  }

  /** Refreshes a queued target after a late metadata observation improves its direct URL. */
  updateTarget(
    jobId: string,
    target: Pick<DownloadJob, "url" | "fallbackUrls" | "fallbackQualities" | "mediaId" | "quality">
  ): boolean {
    const job = this.#jobs.find((entry) => entry.id === jobId);
    if (!job || (job.status !== "queued" && job.status !== "paused")) return false;
    job.url = target.url;
    if (target.fallbackUrls === undefined) delete job.fallbackUrls;
    else job.fallbackUrls = [...target.fallbackUrls];
    if (target.fallbackQualities === undefined) delete job.fallbackQualities;
    else job.fallbackQualities = target.fallbackQualities.map((quality) => ({ ...quality }));
    if (target.quality === undefined) delete job.quality;
    else job.quality = { ...target.quality };
    if (target.mediaId === undefined) delete job.mediaId;
    else job.mediaId = target.mediaId;
    const remove: QueueField[] = [];
    if (target.fallbackUrls === undefined) remove.push("fallbackUrls");
    if (target.fallbackQualities === undefined) remove.push("fallbackQualities");
    if (target.quality === undefined) remove.push("quality");
    if (target.mediaId === undefined) remove.push("mediaId");
    this.#persist({
      kind: "update",
      id: jobId,
      set: {
        url: target.url,
        ...(target.fallbackUrls === undefined ? {} : { fallbackUrls: [...target.fallbackUrls] }),
        ...(target.fallbackQualities === undefined ? {} : {
          fallbackQualities: target.fallbackQualities.map((quality) => ({ ...quality }))
        }),
        ...(target.quality === undefined ? {} : { quality: { ...target.quality } }),
        ...(target.mediaId === undefined ? {} : { mediaId: target.mediaId })
      },
      ...(remove.length > 0 ? { remove } : {})
    });
    this.#notify();
    return true;
  }

  mark(jobId: string, status: JobStatus, error?: string): void {
    const job = this.#jobs.find((entry) => entry.id === jobId);
    if (!job) {
      return;
    }
    if (status === "running" && !job.startedAt) {
      job.startedAt = new Date().toISOString();
    }
    if (status === "completed" || status === "failed" || status === "opened" || status === "duplicate" || status === "cancelled") {
      job.finishedAt = new Date().toISOString();
      job.resumeOnBoot = false;
      delete job.downloadId;
      delete job.handedQuality;
      delete job.heldBy;
    }
    job.status = status;
    if (error) {
      job.error = error;
    } else if (status !== "failed") {
      delete job.error;
    }
    const set: Partial<DownloadJob> = { status };
    const remove: QueueField[] = [];
    if (status === "running" && job.startedAt) set.startedAt = job.startedAt;
    if (status === "completed" || status === "failed" || status === "opened" || status === "duplicate" || status === "cancelled") {
      if (job.finishedAt) set.finishedAt = job.finishedAt;
      set.resumeOnBoot = false;
      remove.push("downloadId", "handedQuality", "heldBy");
    }
    if (error) set.error = error;
    else if (status !== "failed") remove.push("error");
    this.#persist({ kind: "update", id: jobId, set, remove });
    this.#notify();
  }

  trackDownload(jobId: string, downloadId: number, handedQuality: DownloadQualityReceipt): void {
    const job = this.#jobs.find((entry) => entry.id === jobId);
    if (!job || !Number.isSafeInteger(downloadId) || downloadId < 0) return;
    job.downloadId = downloadId;
    job.handedQuality = { ...handedQuality };
    delete job.heldBy;
    this.#persist({
      kind: "update",
      id: jobId,
      set: { downloadId, handedQuality: { ...handedQuality } },
      remove: ["heldBy"]
    });
    this.#notify();
  }

  /** Records the file a finished save turned out to be. Its name follows its format. */
  setQuality(jobId: string, quality: DownloadQualityReceipt): boolean {
    const job = this.#jobs.find((entry) => entry.id === jobId);
    if (!job) return false;
    job.quality = { ...quality };
    job.filename = imageFilename(job.filename, quality.mime);
    this.#persist({ kind: "update", id: jobId, set: { quality: { ...quality }, filename: job.filename } });
    this.#notify();
    return true;
  }

  /** Clears a retained browser id after reconciliation says the transfer is gone or failed. */
  forgetDownload(jobId: string): boolean {
    const job = this.#jobs.find((entry) => entry.id === jobId);
    if (!job || job.downloadId === undefined) return false;
    delete job.downloadId;
    delete job.handedQuality;
    this.#persist({ kind: "update", id: jobId, set: {}, remove: ["downloadId", "handedQuality"] });
    this.#notify();
    return true;
  }

  pause(jobId: string): boolean {
    const job = this.#jobs.find((entry) => entry.id === jobId);
    if (!job || job.status === "completed" || job.status === "failed" || job.status === "opened" || job.status === "duplicate" || job.status === "cancelled") return false;
    job.status = "paused";
    job.resumeOnBoot = false;
    job.error = "Paused by user.";
    this.#persist({
      kind: "update",
      id: jobId,
      set: { status: "paused", resumeOnBoot: false, error: "Paused by user." }
    });
    this.#notify();
    return true;
  }

  resume(jobId: string): boolean {
    const job = this.#jobs.find((entry) => entry.id === jobId);
    if (!job || (job.status !== "paused" && job.status !== "queued")) return false;
    job.status = "queued";
    job.resumeOnBoot = false;
    delete job.error;
    this.#persist({ kind: "update", id: jobId, set: { status: "queued", resumeOnBoot: false }, remove: ["error"] });
    this.#notify();
    return true;
  }

  /** Drops the ones still waiting their turn. A file that's already on its way is left to finish. */
  cancelWaiting(jobIds: Iterable<string>): void {
    const listed = new Set(jobIds);
    const waiting = this.#jobs.filter((job) => listed.has(job.id) && isWaiting(job));
    if (waiting.length === 0) return;
    const set = { status: "cancelled" as const, resumeOnBoot: false, finishedAt: new Date().toISOString() };
    for (const job of waiting) {
      Object.assign(job, set);
      delete job.heldBy;
    }
    this.#persist({ kind: "updates", updates: waiting.map(({ id }) => ({ id, set, remove: ["heldBy"] })) });
    this.#notify();
  }

  retryFailed(): DownloadJob[] {
    const retryable = this.#jobs.filter(canRetry);
    retryable.forEach(putBack);
    if (retryable.length > 0) {
      this.#persist({ kind: "retry", ids: retryable.map((job) => job.id) });
      this.#notify();
    }
    return retryable.map((job) => ({ ...job }));
  }

  pending(resumeOnBoot = false): DownloadJob[] {
    return this.#jobs
      .filter((job) => isWaiting(job) && (!resumeOnBoot || job.resumeOnBoot === true))
      .map((job) => ({ ...job }));
  }

  snapshot(): QueueSnapshot {
    const counts: Record<JobStatus, number> = {
      queued: 0,
      running: 0,
      completed: 0,
      failed: 0,
      opened: 0,
      duplicate: 0,
      paused: 0,
      cancelled: 0
    };
    for (const job of this.#jobs) {
      counts[job.status] += 1;
    }
    return {
      total: this.#jobs.length,
      queued: counts.queued,
      running: counts.running,
      completed: counts.completed,
      failed: counts.failed,
      opened: counts.opened,
      duplicate: counts.duplicate,
      paused: counts.paused,
      cancelled: counts.cancelled,
      recent: this.#jobs.slice(-RECENT_LIMIT)
    };
  }

  subscribe(listener: (snapshot: QueueSnapshot) => void): () => void {
    this.#listeners.add(listener);
    listener(this.snapshot());
    return () => {
      this.#listeners.delete(listener);
    };
  }

  clear(): void {
    this.#jobs.length = 0;
    this.#persist({ kind: "clear", sequence: this.#seq });
    this.#notify();
  }

  remove(jobId: string): boolean {
    const index = this.#jobs.findIndex((job) => job.id === jobId);
    if (index < 0) return false;
    this.#jobs.splice(index, 1);
    this.#persist({ kind: "remove", id: jobId });
    this.#notify();
    return true;
  }

  #trim(): void {
    while (this.#jobs.length > QUEUE_LIMIT) {
      this.#jobs.shift();
    }
  }

  #notify(): void {
    const snapshot = this.snapshot();
    for (const listener of this.#listeners) {
      try {
        listener(snapshot);
      } catch {
        // Listeners are non-critical; swallow errors.
      }
    }
  }

  #persist(change: QueueChange): void {
    void this.#queuePersist(change).catch(() => undefined);
  }

  #queuePersist(change: QueueChange): Promise<void> {
    if (!this.#storage) return Promise.resolve();
    const token = ++this.#changeSequence;
    this.#pendingChanges.push({ token, change });
    const write = this.#persistTail.then(() =>
      mutateStored<QueueState>(
        this.#storage!,
        MEDIA_QUEUE_KEY,
        { sequence: 0, jobs: [] },
        (stored) => applyQueueChange(stored, change)
      )
    ).then((next) => {
      this.#pendingChanges = this.#pendingChanges.filter((entry) => entry.token !== token);
      this.#adopt(next, change);
      for (const pending of this.#pendingChanges) {
        this.#adopt(applyQueueChange(this.#currentState(), pending.change));
      }
    });
    this.#persistTail = write.catch((error) => {
      this.#pendingChanges = this.#pendingChanges.filter((entry) => entry.token !== token);
      this.#lastPersistFailure = { token, error };
      this.#onPersistError?.(error);
    });
    return write;
  }

  #currentState(): QueueState {
    return { sequence: this.#seq, jobs: this.#jobs.map(cloneJob) };
  }

  #adopt(next: QueueState, change?: QueueChange): void {
    const normalized = normalizeQueueState(next);
    const preserveMissing = change !== undefined && !["add", "remove", "clear"].includes(change.kind);
    const existing = preserveMissing
      ? new Map(this.#jobs.map((job) => [job.id, cloneJob(job)]))
      : undefined;
    if (existing) {
      for (const job of normalized.jobs) existing.set(job.id, cloneJob(job));
      // Some lightweight callers intentionally provide a no-op persistence gateway. Keep their
      // local status visible when the gateway returns its empty fallback, while real writes still
      // adopt every merged job that the transaction read.
      for (const job of existing.values()) {
        if (!normalized.jobs.some((entry) => entry.id === job.id)) normalized.jobs.push(job);
      }
    }
    this.#jobs.length = 0;
    this.#jobs.push(...normalized.jobs.map(cloneJob));
    this.#seq = Math.max(normalized.sequence, ...this.#jobs.map((job) => sequenceFromId(job.id)));
  }
}

/** Whether a page on another of X's addresses is saving it, or closed in the middle of that. */
export function isHeldElsewhere({ heldBy }: Pick<DownloadJob, "heldBy">): boolean {
  return heldBy !== undefined && heldBy.origin !== ORIGIN && heldBy.until > Date.now();
}

/** Whether Resume would take it. */
export function isWaiting({ status }: Pick<DownloadJob, "status">): boolean {
  return status === "queued" || status === "paused";
}

function canRetry({ status }: DownloadJob): boolean {
  return status === "failed" || status === "cancelled";
}

function putBack(job: DownloadJob): void {
  job.status = "queued";
  job.resumeOnBoot = true;
  delete job.error;
  delete job.finishedAt;
}

function isDownloadJob(value: unknown): value is DownloadJob {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return typeof record.id === "string" && typeof record.url === "string" && typeof record.filename === "string";
}

function normalizeJob(value: DownloadJob): DownloadJob {
  const valid = value.status === "queued" || value.status === "running" || value.status === "completed" || value.status === "failed" || value.status === "opened" || value.status === "duplicate" || value.status === "paused" || value.status === "cancelled";
  const sidecar = normalizeMediaSidecarRequest(value.sidecar);
  const metadata = normalizeImageMetadata(value.metadata);
  return {
    id: value.id,
    url: value.url,
    ...(Array.isArray(value.fallbackUrls)
      ? {
          fallbackUrls: value.fallbackUrls
            .filter((url): url is string => typeof url === "string" && /^https?:\/\//i.test(url))
            .slice(0, 8)
        }
      : {}),
    ...(Array.isArray(value.fallbackQualities)
      ? { fallbackQualities: value.fallbackQualities.map(normalizeQuality) }
      : {}),
    filename: value.filename,
    ...(value.kind === "photo" || value.kind === "video" || value.kind === "thumbnail" || value.kind === "audio" || value.kind === "subtitle"
      ? { kind: value.kind }
      : {}),
    ...(typeof value.mediaId === "string"
      ? { mediaId: value.mediaId.slice(0, 160) }
      : value.mediaId === null
        ? { mediaId: null }
        : {}),
    ...(value.quality ? { quality: normalizeQuality(value.quality) } : {}),
    ...(sidecar ? { sidecar } : {}),
    ...(metadata ? { metadata } : {}),
    ...(typeof value.downloadId === "number" && Number.isSafeInteger(value.downloadId) && value.downloadId >= 0
      ? { downloadId: value.downloadId }
      : {}),
    ...(value.handedQuality ? { handedQuality: normalizeQuality(value.handedQuality) } : {}),
    status: valid ? value.status : "failed",
    ...(typeof value.error === "string" ? { error: value.error } : {}),
    ...(typeof value.startedAt === "string" ? { startedAt: value.startedAt } : {}),
    ...(typeof value.finishedAt === "string" ? { finishedAt: value.finishedAt } : {}),
    ...(typeof value.heldBy?.origin === "string" && Number.isFinite(value.heldBy.until)
      ? { heldBy: { origin: value.heldBy.origin, until: value.heldBy.until } }
      : {}),
    resumeOnBoot: value.resumeOnBoot === true
  };
}

function sequenceFromId(id: string): number {
  const match = /^job-(\d+)/.exec(id);
  return match ? Number.parseInt(match[1]!, 10) : 0;
}

function randomSuffix(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid) return uuid.replaceAll("-", "").slice(0, 12);
  return Math.random().toString(36).slice(2, 14);
}

function cloneJob(job: DownloadJob): DownloadJob {
  return {
    ...job,
    ...(job.fallbackUrls ? { fallbackUrls: [...job.fallbackUrls] } : {}),
    ...(job.fallbackQualities
      ? { fallbackQualities: job.fallbackQualities.map((quality) => ({ ...quality })) }
      : {}),
    ...(job.sidecar ? { sidecar: { ...job.sidecar } } : {}),
    ...(job.metadata ? { metadata: { ...job.metadata } } : {}),
    ...(job.quality ? { quality: { ...job.quality } } : {}),
    ...(job.handedQuality ? { handedQuality: { ...job.handedQuality } } : {})
  };
}

function normalizeQuality(value: DownloadQualityReceipt): DownloadQualityReceipt {
  return normalizeDownloadQuality(value);
}

function normalizeQueueState(value: unknown): QueueState {
  if (!value || typeof value !== "object") return { sequence: 0, jobs: [] };
  const raw = value as Partial<QueueState>;
  const jobs = Array.isArray(raw.jobs)
    ? raw.jobs.filter(isDownloadJob).map(normalizeJob).slice(-QUEUE_LIMIT)
    : [];
  const sequence = Math.max(
    Number.isFinite(raw.sequence) ? Math.trunc(raw.sequence as number) : 0,
    ...jobs.map((job) => sequenceFromId(job.id))
  );
  return { sequence, jobs };
}

function applyQueueChange(value: unknown, change: QueueChange): QueueState {
  const state = normalizeQueueState(value);
  if (change.kind === "clear") {
    return { sequence: Math.max(state.sequence, change.sequence), jobs: [] };
  }
  const byId = new Map(state.jobs.map((job) => [job.id, cloneJob(job)]));
  if (change.kind === "add") {
    byId.set(change.job.id, cloneJob(change.job));
  } else if (change.kind === "remove") {
    byId.delete(change.id);
  } else if (change.kind === "hold") {
    for (const id of change.ids) {
      const job = byId.get(id);
      if (!job || isHeldElsewhere(job)) continue;
      if (change.until > 0 && (isWaiting(job) || job.status === "running")) {
        job.heldBy = { origin: ORIGIN, until: change.until };
      } else {
        delete job.heldBy;
      }
    }
  } else if (change.kind === "retry") {
    for (const id of change.ids) {
      const job = byId.get(id);
      // Another tab may have tried it again already, and even have saved it.
      if (job && canRetry(job)) putBack(job);
    }
  } else if (change.kind === "interrupted") {
    for (const id of change.ids) {
      const job = byId.get(id);
      // Another page may have finished it since this one looked.
      if (job?.status !== "running" || isHeldElsewhere(job)) continue;
      job.status = "paused";
      job.resumeOnBoot = true;
      job.error = "Interrupted before completion; resume when ready.";
      delete job.heldBy;
    }
  } else {
    const updates = change.kind === "update" ? [change] : change.updates;
    for (const update of updates) {
      const current = byId.get(update.id);
      // An update from a stale tab must not resurrect a job explicitly cleared elsewhere.
      if (!current) continue;
      const next = { ...current, ...update.set };
      for (const field of update.remove ?? []) delete next[field];
      byId.set(update.id, next);
    }
  }
  return {
    sequence: Math.max(state.sequence, change.kind === "add" ? change.sequence : 0),
    jobs: [...byId.values()].slice(-QUEUE_LIMIT)
  };
}
