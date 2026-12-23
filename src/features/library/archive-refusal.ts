export type ArchiveRefusalReason =
  | "not-an-archive"
  | "scrollmark-database"
  | "file-too-big"
  | "data-too-big"
  | "no-room";

/** By name, because the extension's panel sections are bundled apart from the code that throws it. */
export function isArchiveRefusal(error: unknown): error is ArchiveRefusal {
  return error instanceof Error && error.name === "ArchiveRefusal";
}

/** Why a file can't be imported, in parts, so the panel can say it in the reader's language. */
export class ArchiveRefusal extends Error {
  readonly reason: ArchiveRefusalReason;
  readonly file: string;
  readonly sizeBytes: number;
  readonly limitBytes: number;

  constructor(
    reason: ArchiveRefusalReason,
    message: string,
    detail: { file?: string; sizeBytes?: number; limitBytes?: number } = {}
  ) {
    super(message);
    this.name = "ArchiveRefusal";
    this.reason = reason;
    this.file = detail.file ?? "";
    this.sizeBytes = detail.sizeBytes ?? 0;
    this.limitBytes = detail.limitBytes ?? 0;
  }
}
