import { readStored, type StorageGateway } from "../../platform/storage.ts";
import { mutateStored } from "../../platform/storage-lock.ts";
import { ArchiveRefusal } from "./archive-refusal.ts";

export const ARCHIVE_IMPORT_JOBS_KEY = "aviary.archive.imports.v1";

/**
 * Archive sources are staged as fixed-size manager-safe chunks. Versioned keys are intentional:
 * DurableStorageGateway routes every `aviary.*.vN` key to the extension-owned IndexedDB backend,
 * while the userscript gateway keeps each base64 value well below its per-value manager limit.
 */
export const archiveSourceKey = (jobId: string): string =>
  `aviary.archive.import.source.${jobId}.v1`;

export const archiveSourceChunkKey = (jobId: string, index: number): string =>
  `aviary.archive.import.source.${jobId}.chunk.${index}.v1`;

export const ARCHIVE_SOURCE_CHUNK_BYTES = 3 * 1024 * 1024;
export const ARCHIVE_SOURCE_MAX_CHUNK_BYTES = 4 * 1024 * 1024;
export const MAX_SOURCE_BYTES = 256 * 1024 * 1024;

interface ArchiveSourceManifest {
  version: 1;
  encoding: "base64-chunks";
  sourceBytes: number;
  chunkBytes: number;
  chunkCount: number;
}

export interface ArchiveByteSource {
  readonly size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}

/** Where an in-flight job's bytes were written before the key was versioned. */
const legacyArchiveSourceKey = (jobId: string): string =>
  `aviary.archive.import.source.${jobId}`;
const MAX_RETAINED_JOBS = 12;
/** Base64 costs four characters per three bytes. */
const BASE64_INFLATION = 4 / 3;

function formatMegabytes(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;
}

export type ArchiveImportJobStatus =
  | "queued"
  | "running"
  | "paused"
  | "cancelled"
  | "failed"
  | "completed";

export interface ArchiveImportJob {
  jobId: string;
  filename: string;
  sourceBytes: number;
  status: ArchiveImportJobStatus;
  filesParsed: number;
  recordCount: number;
  warningCount: number;
  errorCount: number;
  /** Photos, videos and other files left behind when the data files were taken out. */
  skippedFiles?: number;
  createdAt: string;
  updatedAt: string;
  resumeOnBoot: boolean;
  /** Empty for new jobs. Older jobs may still carry their legacy inline base64 source. */
  source: string;
  /** Number of fixed-size source chunks for jobs staged by the current build. */
  sourceChunks?: number;
  sourceChunkBytes?: number;
  error?: string;
}

export interface ArchiveImportJobActionResult {
  ok: boolean;
  error?: string;
}

interface ArchiveImportState {
  jobs: Record<string, ArchiveImportJob>;
  sequence: number;
}

const EMPTY: ArchiveImportState = { jobs: {}, sequence: 0 };

export class ArchiveImportJobStore {
  readonly #storage: StorageGateway;
  #state: ArchiveImportState = EMPTY;
  #loaded = false;
  #chunkCache: { key: string; bytes: Uint8Array } | null = null;

  constructor(storage: StorageGateway) {
    this.#storage = storage;
  }

  async load(): Promise<void> {
    if (this.#loaded) return;
    const raw = await readStored<ArchiveImportState>(this.#storage, ARCHIVE_IMPORT_JOBS_KEY, EMPTY);
    this.#state = normalizeState(raw);
    const interrupted = pauseInterrupted(this.#state);
    this.#loaded = true;
    if (interrupted) await this.#change(pauseInterrupted);
  }

  list(): ArchiveImportJob[] {
    return Object.values(this.#state.jobs).sort(compareJobs).map(cloneJob);
  }

  get(jobId: string): ArchiveImportJob | undefined {
    const job = this.#state.jobs[jobId];
    return job ? cloneJob(job) : undefined;
  }

  async start(filename: string, source: Uint8Array): Promise<ArchiveImportJob> {
    return this.#startWithReader(filename, source.byteLength, async (offset, length) =>
      source.slice(offset, offset + length)
    );
  }

  /** Stage a File/Blob without ever materialising the complete input in the page. */
  async startBlob(filename: string, source: Blob, skippedFiles = 0): Promise<ArchiveImportJob> {
    if (!source || typeof source.size !== "number") {
      throw new Error("Archive source is not readable.");
    }
    if (typeof source.slice !== "function" || typeof source.arrayBuffer !== "function") {
      throw new Error("Archive source does not support chunked reads.");
    }
    return this.#startWithReader(filename, source.size, async (offset, length) => {
      const chunk = source.slice(offset, offset + length);
      return new Uint8Array(await chunk.arrayBuffer());
    }, skippedFiles);
  }

  async #startWithReader(
    filename: string,
    sourceBytes: number,
    read: (offset: number, length: number) => Promise<Uint8Array>,
    skippedFiles = 0
  ): Promise<ArchiveImportJob> {
    await this.load();
    const ceiling = this.#sourceCeiling();
    if (!Number.isInteger(sourceBytes) || sourceBytes < 0) {
      throw new Error("Archive source has an invalid byte length.");
    }
    if (sourceBytes > MAX_SOURCE_BYTES) {
      throw new ArchiveRefusal("data-too-big", "Archive exceeds the 256 MB input limit before staging.", {
        sizeBytes: sourceBytes,
        limitBytes: MAX_SOURCE_BYTES
      });
    }
    if (sourceBytes > ceiling) {
      // Named in the message. Refusing a file with a limit the reader cannot reconcile against
      // what the panel promised is only marginally better than the quota error it replaces.
      throw new ArchiveRefusal(
        "no-room",
        `Archive is ${formatMegabytes(sourceBytes)}, over the ${formatMegabytes(ceiling)} this browser ` +
          `profile can store.`,
        { sizeBytes: sourceBytes, limitBytes: ceiling }
      );
    }
    const chunkCount = Math.ceil(sourceBytes / ARCHIVE_SOURCE_CHUNK_BYTES);
    const now = new Date().toISOString();
    const job: ArchiveImportJob = {
      jobId: `archive-${Date.now()}-${++this.#state.sequence}`,
      filename: filename || "archive.zip",
      sourceBytes,
      status: "queued",
      filesParsed: 0,
      recordCount: 0,
      warningCount: 0,
      errorCount: 0,
      ...(skippedFiles > 0 ? { skippedFiles } : {}),
      createdAt: now,
      updatedAt: now,
      resumeOnBoot: true,
      source: "",
      sourceChunks: chunkCount,
      sourceChunkBytes: ARCHIVE_SOURCE_CHUNK_BYTES
    };
    const manifest: ArchiveSourceManifest = {
      version: 1,
      encoding: "base64-chunks",
      sourceBytes,
      chunkBytes: ARCHIVE_SOURCE_CHUNK_BYTES,
      chunkCount
    };
    try {
      await this.#storage.set(archiveSourceKey(job.jobId), manifest);
      for (let index = 0; index < chunkCount; index += 1) {
        const offset = index * ARCHIVE_SOURCE_CHUNK_BYTES;
        const expected = Math.min(ARCHIVE_SOURCE_CHUNK_BYTES, sourceBytes - offset);
        const chunk = await read(offset, expected);
        if (chunk.byteLength !== expected || chunk.byteLength > ARCHIVE_SOURCE_CHUNK_BYTES) {
          throw new Error("Archive source changed while it was being staged.");
        }
        await this.#storage.set(archiveSourceChunkKey(job.jobId, index), encodeBase64(chunk));
      }
      let evicted: ArchiveImportJob[] = [];
      await this.#change((state) => {
        state.sequence = Math.max(state.sequence, this.#state.sequence);
        state.jobs[job.jobId] = job;
        const sorted = Object.values(state.jobs).sort(compareJobs);
        evicted = sorted.slice(0, Math.max(0, sorted.length - MAX_RETAINED_JOBS));
        for (const old of evicted) delete state.jobs[old.jobId];
      });
      for (const old of evicted) {
        await this.#releaseSource(old.jobId);
      }
    } catch (error) {
      await this.#releaseSource(job.jobId, chunkCount);
      throw error;
    }
    return cloneJob(job);
  }

  /**
   * The smaller of what the product promises and what this browser profile can actually hold.
   *
   * `getStatus()` is optional on the gateway and its quota is nullable, so an unknown quota means
   * the declared limit stands -- guessing lower would refuse imports that would have worked. The
   * base64 the payload is stored as inflates it by about a third, and the job record is rewritten
   * alongside it, so the usable share of the quota is well under all of it.
   */
  #sourceCeiling(): number {
    const quota = this.#storage.getStatus?.().quotaBytes ?? null;
    if (quota === null || !Number.isFinite(quota) || quota <= 0) {
      return MAX_SOURCE_BYTES;
    }
    return Math.min(MAX_SOURCE_BYTES, Math.floor((quota * 0.6) / BASE64_INFLATION));
  }

  async source(jobId: string): Promise<Uint8Array | null> {
    const reader = await this.sourceReader(jobId);
    if (!reader) return null;
    const bytes = new Uint8Array(reader.size);
    for (let offset = 0; offset < reader.size; offset += ARCHIVE_SOURCE_CHUNK_BYTES) {
      const length = Math.min(ARCHIVE_SOURCE_CHUNK_BYTES, reader.size - offset);
      bytes.set(await reader.read(offset, length), offset);
    }
    return bytes;
  }

  /** Returns bounded random reads for the ZIP parser. New jobs never decode the whole source. */
  async sourceReader(jobId: string): Promise<ArchiveByteSource | null> {
    await this.load();
    const job = this.#state.jobs[jobId];
    if (!job) return null;
    if (job.source) {
      try {
        const bytes = decodeBase64(job.source);
        return bytes.byteLength === job.sourceBytes ? byteSourceFromBytes(bytes) : null;
      } catch {
        return null;
      }
    }
    const manifestValue = await this.#storage.get<unknown>(archiveSourceKey(jobId), null);
    const manifest = normalizeManifest(manifestValue, job);
    if (manifest) {
      return {
        size: manifest.sourceBytes,
        read: async (offset, length) => this.#readChunkRange(jobId, manifest, offset, length)
      };
    }
    // Pre-versioned jobs wrote one base64 value under the old key. Keep those imports resumable.
    const legacyEncoded =
      typeof manifestValue === "string"
        ? manifestValue
        : await this.#storage.get<string>(legacyArchiveSourceKey(jobId), "");
    if (!legacyEncoded) return null;
    try {
      const bytes = decodeBase64(legacyEncoded);
      return bytes.byteLength === job.sourceBytes ? byteSourceFromBytes(bytes) : null;
    } catch {
      return null;
    }
  }

  async #readChunkRange(
    jobId: string,
    manifest: ArchiveSourceManifest,
    offset: number,
    length: number
  ): Promise<Uint8Array> {
    if (
      !Number.isInteger(offset) ||
      !Number.isInteger(length) ||
      offset < 0 ||
      length < 0 ||
      length > ARCHIVE_SOURCE_MAX_CHUNK_BYTES ||
      offset + length > manifest.sourceBytes
    ) {
      throw new Error("Archive source read is outside the staged byte range.");
    }
    const output = new Uint8Array(length);
    let written = 0;
    while (written < length) {
      const absolute = offset + written;
      const chunkIndex = Math.floor(absolute / manifest.chunkBytes);
      const chunkOffset = absolute % manifest.chunkBytes;
      const chunkKey = archiveSourceChunkKey(jobId, chunkIndex);
      let chunk: Uint8Array;
      if (this.#chunkCache?.key === chunkKey) {
        chunk = this.#chunkCache.bytes;
      } else {
        const encoded = await this.#storage.get<string>(chunkKey, "");
        if (!encoded) throw new Error("The durable archive source is unavailable or corrupted.");
        try {
          chunk = decodeBase64(encoded);
        } catch {
          throw new Error("The durable archive source is unavailable or corrupted.");
        }
        const expected = Math.min(manifest.chunkBytes, manifest.sourceBytes - chunkIndex * manifest.chunkBytes);
        if (chunk.byteLength !== expected) {
          throw new Error("The durable archive source is unavailable or corrupted.");
        }
        this.#chunkCache = { key: chunkKey, bytes: chunk };
      }
      const copy = Math.min(chunk.byteLength - chunkOffset, length - written);
      output.set(chunk.subarray(chunkOffset, chunkOffset + copy), written);
      written += copy;
    }
    return output;
  }

  async markRunning(jobId: string): Promise<boolean> {
    return this.#set(jobId, (job) => {
      if (isTerminal(job.status)) return false;
      job.status = "running";
      job.resumeOnBoot = true;
      delete job.error;
      return true;
    });
  }

  async updateProgress(
    jobId: string,
    update: Pick<ArchiveImportJob, "filesParsed" | "recordCount" | "warningCount" | "errorCount">
  ): Promise<boolean> {
    return this.#set(jobId, (job) => {
      if (isTerminal(job.status)) return false;
      // A tab that opens takes every running import for one that was cut off. This one wasn't.
      if (job.status === "paused" && job.resumeOnBoot) {
        job.status = "running";
        delete job.error;
      }
      job.filesParsed = nonNegative(update.filesParsed, job.filesParsed);
      job.recordCount = nonNegative(update.recordCount, job.recordCount);
      job.warningCount = nonNegative(update.warningCount, job.warningCount);
      job.errorCount = nonNegative(update.errorCount, job.errorCount);
      return true;
    });
  }

  async complete(
    jobId: string,
    update: Pick<ArchiveImportJob, "filesParsed" | "recordCount" | "warningCount" | "errorCount">
  ): Promise<boolean> {
    const released = await this.#set(jobId, (job) => {
      if (job.status === "cancelled") return false;
      job.status = "completed";
      job.resumeOnBoot = false;
      job.filesParsed = nonNegative(update.filesParsed, job.filesParsed);
      job.recordCount = nonNegative(update.recordCount, job.recordCount);
      job.warningCount = nonNegative(update.warningCount, job.warningCount);
      job.errorCount = nonNegative(update.errorCount, job.errorCount);
      // Completed imports no longer need the original ZIP. Drop the manifest and all chunks.
      job.source = "";
      delete job.sourceChunks;
      delete job.sourceChunkBytes;
      delete job.error;
      return true;
    });
    if (released) {
      await this.#releaseSource(jobId);
    }
    return released;
  }

  /**
   * Drops an archive's bytes. Failed and cancelled imports deliberately keep theirs, because
   * `retry` replays from exactly this payload -- releasing on every terminal state would quietly
   * delete a shipped feature. Eviction below is what bounds the space instead.
   */
  async #releaseSource(jobId: string, knownChunkCount = 0): Promise<void> {
    if (this.#chunkCache?.key.startsWith(`aviary.archive.import.source.${jobId}.`)) {
      this.#chunkCache = null;
    }
    try {
      const manifestValue = await this.#storage.get<unknown>(archiveSourceKey(jobId), null);
      const manifest = normalizeManifest(manifestValue);
      const chunkCount = Math.max(knownChunkCount, manifest?.chunkCount ?? 0);
      for (let index = 0; index < chunkCount; index += 1) {
        await this.#storage.remove(archiveSourceChunkKey(jobId, index));
      }
      await this.#storage.remove(archiveSourceKey(jobId));
      await this.#storage.remove(legacyArchiveSourceKey(jobId));
    } catch {
      // A stranded payload is wasteful, not incorrect; the job record is already authoritative.
    }
  }

  async pause(jobId: string): Promise<ArchiveImportJobActionResult> {
    return this.#action(jobId, (job) => {
      if (isTerminal(job.status)) return "Import is already finished";
      job.status = "paused";
      job.resumeOnBoot = false;
      job.error = "Paused by user.";
      return null;
    });
  }

  async resume(jobId: string): Promise<ArchiveImportJobActionResult> {
    return this.#action(jobId, (job) => {
      if (job.status !== "paused" && job.status !== "queued") return "This import isn't paused.";
      job.status = "running";
      job.resumeOnBoot = false;
      delete job.error;
      return null;
    });
  }

  async cancel(jobId: string): Promise<ArchiveImportJobActionResult> {
    return this.#action(jobId, (job) => {
      if (isTerminal(job.status)) return "Import is already finished";
      job.status = "cancelled";
      job.resumeOnBoot = false;
      job.error = "Cancelled by user.";
      return null;
    });
  }

  async retry(jobId: string): Promise<ArchiveImportJobActionResult> {
    await this.load();
    // The payload lives under its own key now, so availability is a storage question rather than a
    // field on the record. Ask before promising a retry that would immediately fail.
    const available = (await this.sourceReader(jobId)) !== null;
    return this.#action(jobId, (job) => {
      if (job.status !== "failed" && job.status !== "cancelled") return "This import doesn't need a retry.";
      if (!available) return "The original archive source is no longer available";
      job.status = "queued";
      job.resumeOnBoot = true;
      delete job.error;
      return null;
    });
  }

  async fail(jobId: string, error: unknown): Promise<boolean> {
    return this.#set(jobId, (job) => {
      // Finished counts too: another tab may have got there first and let go of the file.
      if (job.status === "cancelled" || job.status === "completed") return false;
      job.status = "failed";
      job.resumeOnBoot = false;
      job.error = error instanceof Error ? error.message : String(error);
      return true;
    });
  }

  async #set(jobId: string, mutate: (job: ArchiveImportJob) => boolean): Promise<boolean> {
    return (await this.#action(jobId, (job) => mutate(job) ? null : "refused")).ok;
  }

  async #action(
    jobId: string,
    mutate: (job: ArchiveImportJob) => string | null
  ): Promise<ArchiveImportJobActionResult> {
    await this.load();
    let result: ArchiveImportJobActionResult = { ok: true };
    const change = ({ jobs }: ArchiveImportState): void => {
      const job = jobs[jobId];
      const error = job ? mutate(job) : "Archive import job was not found";
      result = error ? { ok: false, error } : { ok: true };
      if (job && !error) job.updatedAt = new Date().toISOString();
    };
    try {
      await this.#change(change);
    } catch (error) {
      // This page still goes by it, so an import that failed on a full disk doesn't look alive.
      change(this.#state);
      throw error;
    }
    return result;
  }

  /**
   * Applies a change to what's stored now, and takes that over. Another tab may have started,
   * finished or retired imports since this one last looked, and writing an old copy would undo it.
   */
  async #change(change: (state: ArchiveImportState) => unknown): Promise<void> {
    this.#state = await mutateStored(this.#storage, ARCHIVE_IMPORT_JOBS_KEY, EMPTY, (stored) => {
      const state = normalizeState(stored);
      change(state);
      return state;
    });
  }
}

/** True when an import had been cut off. */
function pauseInterrupted(state: ArchiveImportState): boolean {
  let interrupted = false;
  for (const job of Object.values(state.jobs)) {
    if (job.status === "running" || (job.status === "queued" && job.resumeOnBoot)) {
      job.status = "paused";
      job.resumeOnBoot = true;
      job.error = "Interrupted before import completed; resume when ready.";
      job.updatedAt = new Date().toISOString();
      interrupted = true;
    }
  }
  return interrupted;
}

function normalizeState(value: unknown): ArchiveImportState {
  if (!value || typeof value !== "object") return { ...EMPTY, jobs: {} };
  const raw = value as Partial<ArchiveImportState>;
  const jobs: Record<string, ArchiveImportJob> = {};
  if (raw.jobs && typeof raw.jobs === "object") {
    for (const [fallbackId, candidate] of Object.entries(raw.jobs)) {
      const job = normalizeJob(candidate, fallbackId);
      if (job) jobs[job.jobId] = job;
    }
  }
  return {
    sequence: nonNegative(raw.sequence, 0),
    jobs
  };
}

function normalizeJob(value: unknown, fallbackId: string): ArchiveImportJob | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<ArchiveImportJob>;
  if (typeof raw.source !== "string" || typeof raw.filename !== "string") return null;
  const status = validStatus(raw.status) ? raw.status : "failed";
  const startedAt = typeof raw.createdAt === "string" ? raw.createdAt : new Date(0).toISOString();
  return {
    jobId: typeof raw.jobId === "string" && raw.jobId.length > 0 ? raw.jobId : fallbackId,
    filename: raw.filename.slice(0, 240),
    sourceBytes: nonNegative(raw.sourceBytes, 0),
    status,
    filesParsed: nonNegative(raw.filesParsed, 0),
    recordCount: nonNegative(raw.recordCount, 0),
    warningCount: nonNegative(raw.warningCount, 0),
    errorCount: nonNegative(raw.errorCount, 0),
    ...(typeof raw.skippedFiles === "number" ? { skippedFiles: nonNegative(raw.skippedFiles, 0) } : {}),
    createdAt: startedAt,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : startedAt,
    resumeOnBoot:
      status === "running" || ((status === "paused" || status === "queued") && raw.resumeOnBoot === true),
    source: raw.source,
    ...(typeof raw.sourceChunks === "number" ? { sourceChunks: nonNegative(raw.sourceChunks, 0) } : {}),
    ...(typeof raw.sourceChunkBytes === "number"
      ? { sourceChunkBytes: nonNegative(raw.sourceChunkBytes, ARCHIVE_SOURCE_CHUNK_BYTES) }
      : {}),
    ...(typeof raw.error === "string" && raw.error.length > 0 ? { error: raw.error } : {})
  };
}

function validStatus(value: unknown): value is ArchiveImportJobStatus {
  return value === "queued" || value === "running" || value === "paused" || value === "cancelled" || value === "failed" || value === "completed";
}

function isTerminal(status: ArchiveImportJobStatus): boolean {
  return status === "cancelled" || status === "failed" || status === "completed";
}

function nonNegative(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : fallback;
}

function compareJobs(left: ArchiveImportJob, right: ArchiveImportJob): number {
  return Date.parse(left.createdAt) - Date.parse(right.createdAt) || left.jobId.localeCompare(right.jobId);
}

function cloneJob(job: ArchiveImportJob): ArchiveImportJob {
  return { ...job };
}

function encodeBase64(bytes: Uint8Array): string {
  let output = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    output += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(output);
}

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function normalizeManifest(value: unknown, job?: ArchiveImportJob): ArchiveSourceManifest | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const raw = value as Partial<ArchiveSourceManifest>;
  const sourceBytes = nonNegative(raw.sourceBytes, job?.sourceBytes ?? 0);
  const chunkBytes = nonNegative(raw.chunkBytes, job?.sourceChunkBytes ?? ARCHIVE_SOURCE_CHUNK_BYTES);
  const chunkCount = nonNegative(raw.chunkCount, job?.sourceChunks ?? 0);
  if (
    raw.version !== 1 ||
    raw.encoding !== "base64-chunks" ||
    sourceBytes > MAX_SOURCE_BYTES ||
    chunkBytes <= 0 ||
    chunkBytes > ARCHIVE_SOURCE_CHUNK_BYTES ||
    chunkCount !== Math.ceil(sourceBytes / chunkBytes)
  ) {
    return null;
  }
  return { version: 1, encoding: "base64-chunks", sourceBytes, chunkBytes, chunkCount };
}

function byteSourceFromBytes(bytes: Uint8Array): ArchiveByteSource {
  return {
    size: bytes.byteLength,
    async read(offset, length) {
      if (!Number.isInteger(offset) || !Number.isInteger(length) || offset < 0 || length < 0 || offset + length > bytes.byteLength) {
        throw new Error("Archive source read is outside the staged byte range.");
      }
      return bytes.slice(offset, offset + length);
    }
  };
}
