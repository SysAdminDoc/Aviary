import { loadExtensionChunk } from "./chunk-request.ts";
import type { PanelContext } from "../ui/control-center/panel-context.ts";
import type {
  DataSectionBuilders,
  DataSectionId,
  DeferredSectionGroup,
  DeferredSectionId,
  SpecialistSectionBuilders,
  SpecialistSectionId
} from "../ui/control-center/deferred-sections.ts";

const CHUNK_RESOURCES: Record<DeferredSectionGroup, string> = {
  data: "chunks/extension-panel-data.js",
  more: "chunks/extension-panel-more.js"
};

interface DeferredChunkHost {
  AviaryExtensionDataChunk?: { dataSectionBuilders?: DataSectionBuilders };
  AviaryExtensionSpecialistChunk?: { specialistSectionBuilders?: SpecialistSectionBuilders };
}

const inFlight = new Map<DeferredSectionGroup, Promise<void>>();

export function deferredGroupFor(id: DeferredSectionId): DeferredSectionGroup {
  return id === "media" || id === "library" || id === "export" || id === "account" ? "data" : "more";
}

function readBuilders(group: DeferredSectionGroup): Record<string, (ctx: PanelContext) => HTMLElement[]> | null {
  const host = globalThis as typeof globalThis & DeferredChunkHost;
  return group === "data"
    ? (host.AviaryExtensionDataChunk?.dataSectionBuilders ?? null)
    : (host.AviaryExtensionSpecialistChunk?.specialistSectionBuilders ?? null);
}

export function getDeferredSectionBuilder(
  id: DeferredSectionId
): ((ctx: PanelContext) => HTMLElement[]) | null {
  const group = deferredGroupFor(id);
  const builders = readBuilders(group);
  if (!builders) return null;
  return builders[id as DataSectionId & SpecialistSectionId] ?? null;
}

export function loadDeferredSectionGroup(group: DeferredSectionGroup): Promise<void> {
  if (readBuilders(group)) return Promise.resolve();
  const existing = inFlight.get(group);
  if (existing) return existing;

  const task = loadExtensionChunk(
    CHUNK_RESOURCES[group],
    `${group} panel`,
    () => readBuilders(group) !== null
  ).finally(() => {
    inFlight.delete(group);
  });
  inFlight.set(group, task);
  return task;
}
