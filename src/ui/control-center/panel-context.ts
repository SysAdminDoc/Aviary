import type {
  AviarySettings,
  FilterAction,
  FilterSurface,
  MediaLayout,
  ReduceMotionMode
} from "../../platform/settings.ts";
import type { DurableStorageBreakdown } from "../../platform/durable-storage.ts";
import type { LibraryBackupPreview } from "../../features/core/library-backup.ts";
import type { RuleSetImportPreview } from "../../features/filtering/rules.ts";
import type { ControlCenterOptions } from "../control-center.ts";
import type {
  AccountCleanupCategory,
  AccountCleanupKeepRules,
  AccountCleanupPacing
} from "../../features/account-cleanup/state.ts";
import type { ControlCenterSectionId } from "./section-manifest.ts";

export type LocalizedCopy =
  | string
  | {
      source: string;
      values: Record<string, string | number>;
    };

export type DraftRollback = () => Promise<void>;
export type DraftCommit = Promise<void> | Promise<DraftRollback>;
export type RowCommitMode = "page" | "action";

/** One thing wrong with a list. `line` is null when it's about the list as a whole. */
export interface LineProblem {
  line: number | null;
  text: string;
}

/** A library search the reader typed for the ranking service, which can charge for each one. */
export interface MeaningQuestion {
  query: string;
  /** "held" when the reader left before it was sent. */
  stage: "asking" | "held" | "answered";
  failure?: string;
  /** Draws it in the search row that's on the page now, if there is one. */
  redraw: (() => void) | null;
}

export interface PanelState {
  bookmarkQuery: string;
  bookmarkReviewHandleless: boolean;
  bookmarkFilterUnavailable: boolean;
  /** The saved posts whose tags and notes are open for editing. */
  bookmarksOpen: Set<string>;
  libraryQuery: string;
  unifiedSemantic: boolean;
  meaningQuestion: MeaningQuestion | null;
  /** The switches that turned Local-only mode off, so undoing them puts it back. */
  localOnlyHeldOffBy: Set<string>;
  localOnlySwitch: HTMLInputElement | null;
  pendingFilterRuleImport: string;
  pendingFilterRulePreview: RuleSetImportPreview | null;
  pendingLibraryBackupPayload: string | null;
  pendingLibraryBackupPreview: LibraryBackupPreview | null;
  libraryRestoreRunning: boolean;
  libraryRestoreAbort: AbortController | null;
  accountCleanupCategories: Record<AccountCleanupCategory, boolean>;
  accountCleanupPacing: AccountCleanupPacing;
  accountCleanupMaxActions: number;
  accountCleanupArchiveBeforeDelete: boolean;
  accountCleanupKeepRules: AccountCleanupKeepRules;
  /** The keep list as typed, kept while it has a line that isn't a post, so a redraw doesn't lose it. */
  accountCleanupKeepListDraft: string | null;
  accountCleanupAdvancedOpen: boolean;
}

export interface PanelContext {
  readonly options: ControlCenterOptions;
  readonly settings: AviarySettings;
  readonly state: PanelState;
  readonly t: (text: string) => string;
  readonly formatCopy: (template: string, values: Record<string, string | number>) => string;
  readonly localizedCopy: (source: string, values: Record<string, string | number>) => string;
  readonly setStatus: (message: string) => void;
  readonly setStatusCopy: (source: string, values: Record<string, string | number>) => void;
  readonly save: (message: string) => Promise<void>;
  readonly saveCopy: (source: string, values: Record<string, string | number>) => Promise<void>;
  readonly render: () => void;
  readonly openSection: (section: ControlCenterSectionId) => void;
  readonly guardDraft: () => boolean;
  readonly syncFieldValidity: (control: HTMLInputElement | HTMLTextAreaElement) => boolean;
  readonly registerCleanup: (cleanup: () => void) => void;
  readonly actionRow: (
    label: string,
    description: LocalizedCopy,
    onClick: () => Promise<void>,
    failureMessage?: string
  ) => HTMLElement;
  readonly confirmActionRow: (
    label: string,
    description: LocalizedCopy,
    onClick: () => Promise<void>,
    failureMessage?: string
  ) => HTMLElement;
  /** Turns an action row's button off while the list it works on is empty. */
  readonly restWhenEmpty: (row: HTMLElement, empty: boolean) => HTMLElement;
  readonly toggleRow: (
    label: string,
    description: string,
    checked: boolean,
    onChange: (checked: boolean) => Promise<void>
  ) => HTMLElement;
  readonly selectRow: (
    label: string,
    value: string,
    options: Array<[string, string]>,
    onChange: (value: string) => Promise<void>,
    description?: string,
    translateOptions?: boolean,
    mode?: RowCommitMode
  ) => HTMLElement;
  readonly readonlyRow: (label: string, value: string) => HTMLElement;
  readonly emptyRow: (title: string, hint: string) => HTMLElement;
  readonly dataRow: (label: string, value: string) => HTMLElement;
  readonly textInputRow: (
    label: string,
    description: string,
    value: string,
    onChange: (value: string) => DraftCommit,
    mode?: RowCommitMode,
    actionLabel?: string
  ) => HTMLElement;
  readonly secretInputRow: (
    label: string,
    description: string,
    value: string,
    onChange: (value: string) => DraftCommit,
    mode?: RowCommitMode
  ) => HTMLElement;
  readonly integerInputRow: (
    label: string,
    description: string,
    value: number,
    onChange: (value: number) => DraftCommit,
    bounds?: { min?: number; max?: number },
    mode?: RowCommitMode,
    actionLabel?: string
  ) => HTMLElement;
  /** Lists the lines of a textarea row that won't work, under the box. Saving stays allowed. */
  readonly checkLines: (row: HTMLElement, check: (lines: string[]) => LineProblem[]) => HTMLElement;
  readonly lineProblemList: (problems: LineProblem[]) => HTMLElement;
  readonly textareaRow: (
    label: string,
    description: string,
    lines: string[],
    onChange: (lines: string[]) => DraftCommit,
    actionLabel?: string,
    mode?: RowCommitMode,
    preserveLines?: boolean
  ) => HTMLElement;
  readonly chipRow: <Id extends string>(
    label: string,
    description: string,
    choices: ReadonlyArray<readonly [Id, string]>,
    selected: readonly Id[],
    onChange: (next: Id[]) => Promise<void>,
    lastChoice?: string
  ) => HTMLElement;
  readonly surfaceRow: (
    label: string,
    description: string,
    selected: FilterSurface[],
    onChange: (next: FilterSurface[]) => Promise<void>,
    exclude?: readonly FilterSurface[]
  ) => HTMLElement;
  readonly bookmarkField: (caption: string, value: string) => HTMLInputElement;
  readonly splitBookmarkTags: (value: string) => string[];
  readonly toDatetimeLocal: (value: string | null) => string;
  readonly fromDatetimeLocal: (value: string) => string | null;
  readonly coerceReduceMotion: (value: string) => ReduceMotionMode;
  readonly coerceFilterAction: (value: string) => FilterAction;
  readonly coerceLayout: (value: string) => MediaLayout;
  readonly formatBytes: (value: number) => string;
  readonly formatWhen: (value: string) => string;
  /** The measured library breakdown for the Library storage view. */
  readonly libraryStorage: () => DurableStorageBreakdown | null | undefined;
  readonly defaultAiEndpoint: (provider: string) => string;
  readonly isThemeId: (value: string) => value is AviarySettings["appearance"]["theme"];
  readonly el: <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className: string,
    text?: string
  ) => HTMLElementTagNameMap[K];
  readonly button: (label: string, className: string) => HTMLButtonElement;
  readonly presetIcon: (id: string) => SVGSVGElement;
  readonly coverageRow: () => HTMLElement;
  readonly storageHealthRow: () => HTMLElement;
  readonly storageStatusRow: () => HTMLElement;
  readonly beaconRows: () => HTMLElement[];
  readonly pageScopeReason: (code: string) => string;
  readonly selectorHealthRows: () => HTMLElement[];
  readonly selectorSummary: () => string;
}
