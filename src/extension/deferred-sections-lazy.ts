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

  const task = requestChunk(group).finally(() => {
    inFlight.delete(group);
  });
  inFlight.set(group, task);
  return task;
}

async function requestChunk(group: DeferredSectionGroup): Promise<void> {
  const resource = CHUNK_RESOURCES[group];
  const host = globalThis as typeof globalThis & {
    browser?: { runtime?: ExtensionRuntimeLike };
    chrome?: { runtime?: ExtensionRuntimeLike };
  };
  const browserRuntime = host.browser?.runtime;
  const chromeRuntime = host.chrome?.runtime;
  if (!browserRuntime?.sendMessage && !chromeRuntime?.sendMessage) {
    throw new Error(`Aviary ${group} panel loader is unavailable`);
  }

  let response: unknown;
  if (browserRuntime?.sendMessage) {
    // Firefox's WebExtensions `browser.runtime.sendMessage` is Promise-only and throws TypeError
    // if given a Chrome-style callback as its second argument.
    response = await browserRuntime.sendMessage({ type: "AVIARY_LOAD_PANEL", resource });
  } else {
    const api = chromeRuntime!;
    response = await new Promise<unknown>((resolve, reject) => {
      let settled = false;
      const finish = (value: unknown, error?: unknown): void => {
        if (settled) return;
        settled = true;
        if (error) reject(error);
        else resolve(value);
      };
      try {
        const pending = api.sendMessage?.(
          { type: "AVIARY_LOAD_PANEL", resource },
          (value) => {
            const message = api.lastError?.message;
            finish(value, message ? new Error(`Aviary panel chunk load failed: ${message}`) : undefined);
          }
        );
        if (pending && typeof (pending as PromiseLike<unknown>).then === "function") {
          (pending as PromiseLike<unknown>).then(
            (value) => finish(value),
            (error) => finish(undefined, error)
          );
        }
      } catch (error) {
        finish(undefined, error);
      }
    });
  }

  if (!response || typeof response !== "object" || (response as { ok?: unknown }).ok !== true) {
    const errorText =
      typeof (response as { error?: unknown } | null)?.error === "string"
        ? (response as { error: string }).error
        : `Aviary ${group} panel chunk did not load`;
    throw new Error(errorText);
  }

  let builders = readBuilders(group);
  const deadline = Date.now() + 15_000;
  while (!builders && Date.now() < deadline) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 25);
    });
    builders = readBuilders(group);
  }
  if (!builders) {
    throw new Error(`Aviary ${group} panel chunk did not initialize`);
  }
}

interface ExtensionRuntimeLike {
  lastError?: { message?: string };
  sendMessage?: (
    message: unknown,
    callback?: (response: unknown) => void
  ) => Promise<unknown> | undefined;
}
