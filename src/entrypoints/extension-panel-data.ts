import { buildAccountCleanupRows } from "../ui/control-center/sections/account.ts";
import { buildExportRows, buildLibraryRows, buildMediaRows } from "../ui/control-center/sections/data.ts";
import type { DataSectionBuilders } from "../ui/control-center/deferred-sections.ts";

export const dataSectionBuilders: DataSectionBuilders = {
  media: buildMediaRows,
  library: buildLibraryRows,
  export: buildExportRows,
  account: buildAccountCleanupRows
};
