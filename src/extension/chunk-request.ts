/**
 * Asks the background worker to inject one named panel chunk into this tab, then waits for the
 * chunk's global to appear. Every on-demand chunk goes through here.
 */
export async function loadExtensionChunk(
  resource: string,
  label: string,
  isReady: () => boolean
): Promise<void> {
  const host = globalThis as typeof globalThis & {
    browser?: { runtime?: ExtensionRuntimeLike };
    chrome?: { runtime?: ExtensionRuntimeLike };
  };
  const browserRuntime = host.browser?.runtime;
  const chromeRuntime = host.chrome?.runtime;
  if (!browserRuntime?.sendMessage && !chromeRuntime?.sendMessage) {
    throw new Error(`Aviary ${label} loader is unavailable`);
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
        : `Aviary ${label} chunk did not load`;
    throw new Error(errorText);
  }

  const deadline = Date.now() + 15_000;
  while (!isReady() && Date.now() < deadline) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 25);
    });
  }
  if (!isReady()) {
    throw new Error(`Aviary ${label} chunk did not initialize`);
  }
}

interface ExtensionRuntimeLike {
  lastError?: { message?: string };
  sendMessage?: (
    message: unknown,
    callback?: (response: unknown) => void
  ) => Promise<unknown> | undefined;
}
