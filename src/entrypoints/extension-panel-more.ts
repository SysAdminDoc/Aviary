import { buildBackupRows, buildIntegrationRows, buildTrustRows } from "../ui/control-center/sections/advanced.ts";
import { buildSnapshotRows } from "../ui/control-center/sections/data.ts";
import { buildCatchUpRows, buildHiddenPostRows, buildPerformanceRows } from "../ui/control-center/sections/reading.ts";
import type { SpecialistSectionBuilders } from "../ui/control-center/deferred-sections.ts";

export const specialistSectionBuilders: SpecialistSectionBuilders = {
  catchup: buildCatchUpRows,
  hidden: buildHiddenPostRows,
  performance: buildPerformanceRows,
  snapshots: buildSnapshotRows,
  integrations: buildIntegrationRows,
  backup: buildBackupRows,
  trust: buildTrustRows
};
