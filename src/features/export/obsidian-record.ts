import type { ExportRecord } from "./types.ts";
import type { ExportAudienceSelection } from "./audience.ts";
import type { DownloaderResult } from "../media/downloader.ts";
import { renderForExternalTarget } from "./external-targets.ts";
import { readStored, type StorageGateway } from "../../platform/storage.ts";
import { mutateStored } from "../../platform/storage-lock.ts";

/**
 * Which posts the last finished Obsidian exports held, and the file name each note got.
 *
 * It lives in the active Aviary profile and is written only after the browser reports the ZIP
 * saved, so a cancelled or failed save leaves it as it was. The names keep a post's note under the
 * same file on every later export, even after its author changes handle, and keep a new note from
 * taking a name the vault already has.
 */
export const OBSIDIAN_EXPORT_KEY = "aviary.export.obsidian.v1";
/** Past this many notes the oldest are forgotten. A forgotten post comes back as new. */
export const OBSIDIAN_RECORD_LIMIT = 50_000;

export interface ObsidianExportRecord {
  version: 1;
  /** Post id and note file name, oldest first. */
  notes: Array<[string, string]>;
  savedAt: string | null;
}

export type ObsidianSettle = "complete" | "interrupted" | "pending";

export interface ObsidianSaveHooks {
  save(file: Blob, filename: string): Promise<DownloaderResult>;
  /** Waits for the browser's final word on a handed-off save. */
  settle(downloadId: number): Promise<ObsidianSettle>;
  now?: () => Date;
}

export interface ObsidianExportOutcome {
  /** Notes in the saved file. Zero means there was nothing new and nothing was saved. */
  records: number;
  onlyNew: boolean;
  /** False when the browser can't say when the save finishes, so nothing will be recorded. */
  tracked: boolean;
  /** Settles once the record has been written, or left alone. */
  recorded: Promise<boolean>;
}

const POST_ID = /^\d{1,25}$/;

function isNoteName(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 200 || !value.endsWith(".md") || value.length < 4) return false;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 32 || code === 47 || code === 92) return false;
  }
  return true;
}

export function emptyObsidianRecord(): ObsidianExportRecord {
  return { version: 1, notes: [], savedAt: null };
}

export function normalizeObsidianRecord(raw: unknown): ObsidianExportRecord {
  if (typeof raw !== "object" || raw === null || (raw as { version?: unknown }).version !== 1) {
    return emptyObsidianRecord();
  }
  const { notes, savedAt } = raw as { notes?: unknown; savedAt?: unknown };
  const byId = new Map<string, string>();
  for (const entry of Array.isArray(notes) ? notes : []) {
    if (!Array.isArray(entry) || entry.length !== 2) continue;
    const [id, name] = entry as unknown[];
    if (typeof id !== "string" || !POST_ID.test(id) || !isNoteName(name)) continue;
    byId.delete(id);
    byId.set(id, name);
  }
  return {
    version: 1,
    notes: [...byId].slice(-OBSIDIAN_RECORD_LIMIT),
    savedAt: typeof savedAt === "string" && !Number.isNaN(Date.parse(savedAt)) ? savedAt : null
  };
}

export function mergeObsidianNotes(
  record: ObsidianExportRecord,
  saved: ReadonlyArray<readonly [string, string]>,
  at: Date
): ObsidianExportRecord {
  const byId = new Map(record.notes);
  for (const [id, name] of saved) {
    byId.delete(id);
    byId.set(id, name);
  }
  return normalizeObsidianRecord({ version: 1, notes: [...byId], savedAt: at.toISOString() });
}

export async function readObsidianRecord(storage: StorageGateway): Promise<ObsidianExportRecord> {
  return normalizeObsidianRecord(await readStored<unknown>(storage, OBSIDIAN_EXPORT_KEY, undefined));
}

/** The next export holds every post again. File names are chosen fresh. */
export async function forgetObsidianExports(storage: StorageGateway): Promise<void> {
  await storage.remove(OBSIDIAN_EXPORT_KEY);
}

/**
 * Builds and saves the Obsidian ZIP, then records its notes once the browser says the save
 * finished. With `onlyNew`, the ZIP holds only posts the record doesn't have. A post without an ID
 * can't be told apart from one already saved, so it goes only into a full export.
 */
export async function saveObsidianExport(
  storage: StorageGateway,
  records: readonly ExportRecord[],
  options: { onlyNew: boolean; audience?: Partial<ExportAudienceSelection> },
  hooks: ObsidianSaveHooks
): Promise<ObsidianExportOutcome> {
  const previous = await readObsidianRecord(storage);
  const rendered = renderForExternalTarget("obsidian", records, {
    ...(options.audience ? { audience: options.audience } : {}),
    obsidian: { known: new Map(previous.notes), onlyNew: options.onlyNew }
  });
  const notes = rendered.notes ?? [];
  const artifact = rendered.artifact;
  if (!artifact || (options.onlyNew && notes.length === 0)) {
    return { records: 0, onlyNew: options.onlyNew, tracked: true, recorded: Promise.resolve(false) };
  }
  const result = await hooks.save(new Blob([new Uint8Array(artifact.data)], { type: artifact.contentType }), artifact.filename);
  const identified = notes.filter((note): note is [string, string] => note[0] !== null);
  const record = async (): Promise<boolean> => {
    // Read and write under the key's lock: another tab may save an export while this one is in
    // flight, and a plain read then write would drop that tab's notes.
    await mutateStored<unknown>(storage, OBSIDIAN_EXPORT_KEY, undefined, (stored) =>
      mergeObsidianNotes(normalizeObsidianRecord(stored), identified, hooks.now?.() ?? new Date())
    );
    return true;
  };
  const count = notes.length;
  if (result.via !== "extension") {
    return { records: count, onlyNew: options.onlyNew, tracked: false, recorded: Promise.resolve(false) };
  }
  if (!result.pending || result.downloadId === undefined) {
    return { records: count, onlyNew: options.onlyNew, tracked: true, recorded: record() };
  }
  const recorded = hooks.settle(result.downloadId).then((state) => (state === "complete" ? record() : false));
  return { records: count, onlyNew: options.onlyNew, tracked: true, recorded };
}
