import { buildBackupRows, buildIntegrationRows, buildTrustRows } from "./sections/advanced.ts";
import { buildAccountCleanupRows } from "./sections/account.ts";
import { buildExportRows, buildLibraryRows, buildMediaRows, buildSnapshotRows } from "./sections/data.ts";
import { buildCatchUpRows, buildHiddenPostRows, buildPerformanceRows } from "./sections/reading.ts";
import type { PanelContext } from "./panel-context.ts";

export type DataSectionId = "media" | "library" | "export" | "account";
export type SpecialistSectionId =
  | "catchup"
  | "hidden"
  | "performance"
  | "snapshots"
  | "integrations"
  | "backup"
  | "trust";
export type DeferredSectionId = DataSectionId | SpecialistSectionId;
export type DeferredSectionGroup = "data" | "more";

export type DataSectionBuilders = Record<DataSectionId, (ctx: PanelContext) => HTMLElement[]>;
export type SpecialistSectionBuilders = Record<
  SpecialistSectionId,
  (ctx: PanelContext) => HTMLElement[]
>;

const DATA_BUILDERS: DataSectionBuilders = {
  media: buildMediaRows,
  library: buildLibraryRows,
  export: buildExportRows,
  account: buildAccountCleanupRows
};

const MORE_BUILDERS: SpecialistSectionBuilders = {
  catchup: buildCatchUpRows,
  hidden: buildHiddenPostRows,
  performance: buildPerformanceRows,
  snapshots: buildSnapshotRows,
  integrations: buildIntegrationRows,
  backup: buildBackupRows,
  trust: buildTrustRows
};

export function deferredGroupFor(id: DeferredSectionId): DeferredSectionGroup {
  return id === "media" || id === "library" || id === "export" || id === "account" ? "data" : "more";
}

export function getDeferredSectionBuilder(
  id: DeferredSectionId
): ((ctx: PanelContext) => HTMLElement[]) | null {
  return id in DATA_BUILDERS
    ? DATA_BUILDERS[id as DataSectionId]
    : MORE_BUILDERS[id as SpecialistSectionId];
}

export function loadDeferredSectionGroup(group: DeferredSectionGroup): Promise<void> {
  void group;
  return Promise.resolve();
}
