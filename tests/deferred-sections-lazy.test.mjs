import assert from "node:assert/strict";
import test from "node:test";

import {
  deferredGroupFor,
  getDeferredSectionBuilder,
  loadDeferredSectionGroup
} from "../src/extension/deferred-sections-lazy.ts";

function stubBuilders(ids) {
  return Object.fromEntries(ids.map((id) => [id, () => []]));
}

function withRuntimeGlobals(setup, run) {
  const originalBrowser = globalThis.browser;
  const originalChrome = globalThis.chrome;
  const originalData = globalThis.AviaryExtensionDataChunk;
  const originalMore = globalThis.AviaryExtensionSpecialistChunk;
  return Promise.resolve()
    .then(async () => {
      delete globalThis.browser;
      delete globalThis.chrome;
      delete globalThis.AviaryExtensionDataChunk;
      delete globalThis.AviaryExtensionSpecialistChunk;
      setup();
      await run();
    })
    .finally(() => {
      if (originalBrowser === undefined) delete globalThis.browser;
      else globalThis.browser = originalBrowser;
      if (originalChrome === undefined) delete globalThis.chrome;
      else globalThis.chrome = originalChrome;
      if (originalData === undefined) delete globalThis.AviaryExtensionDataChunk;
      else globalThis.AviaryExtensionDataChunk = originalData;
      if (originalMore === undefined) delete globalThis.AviaryExtensionSpecialistChunk;
      else globalThis.AviaryExtensionSpecialistChunk = originalMore;
    });
}

test("deferred-sections-lazy loads data and more groups on Firefox Promise-only browser.runtime", async () => {
  const calls = [];
  await withRuntimeGlobals(
    () => {
      globalThis.browser = {
        runtime: {
          sendMessage(...args) {
            if (args.length > 1 || typeof args[1] === "function") {
              throw new TypeError("Incorrect argument types for runtime.sendMessage.");
            }
            const [message] = args;
            calls.push(message);
            if (message.resource === "chunks/extension-panel-data.js") {
              globalThis.AviaryExtensionDataChunk = {
                dataSectionBuilders: stubBuilders(["media", "library", "export", "account"])
              };
            } else if (message.resource === "chunks/extension-panel-more.js") {
              globalThis.AviaryExtensionSpecialistChunk = {
                specialistSectionBuilders: stubBuilders([
                  "catchup",
                  "hidden",
                  "performance",
                  "snapshots",
                  "integrations",
                  "backup",
                  "trust"
                ])
              };
            }
            return Promise.resolve({ ok: true });
          }
        }
      };
    },
    async () => {
      assert.equal(deferredGroupFor("media"), "data");
      assert.equal(deferredGroupFor("trust"), "more");
      assert.equal(getDeferredSectionBuilder("media"), null);
      assert.equal(getDeferredSectionBuilder("trust"), null);

      await Promise.all([loadDeferredSectionGroup("data"), loadDeferredSectionGroup("data")]);
      await loadDeferredSectionGroup("more");

      assert.equal(calls.length, 2);
      assert.deepEqual(calls[0], { type: "AVIARY_LOAD_PANEL", resource: "chunks/extension-panel-data.js" });
      assert.deepEqual(calls[1], { type: "AVIARY_LOAD_PANEL", resource: "chunks/extension-panel-more.js" });
      assert.equal(typeof getDeferredSectionBuilder("media"), "function");
      assert.equal(typeof getDeferredSectionBuilder("trust"), "function");
    }
  );
});

test("deferred-sections-lazy loads via Chrome callback runtime and surfaces lastError", async () => {
  await withRuntimeGlobals(
    () => {
      globalThis.chrome = {
        runtime: {
          lastError: undefined,
          sendMessage(message, callback) {
            if (message.resource === "chunks/extension-panel-data.js") {
              globalThis.AviaryExtensionDataChunk = {
                dataSectionBuilders: stubBuilders(["media", "library", "export", "account"])
              };
              callback({ ok: true });
              return;
            }
            globalThis.chrome.runtime.lastError = { message: "Receiving end does not exist." };
            callback(undefined);
          }
        }
      };
    },
    async () => {
      await loadDeferredSectionGroup("data");
      assert.equal(typeof getDeferredSectionBuilder("library"), "function");

      await assert.rejects(
        () => loadDeferredSectionGroup("more"),
        /Aviary panel chunk load failed: Receiving end does not exist\./
      );
    }
  );
});

test("deferred-sections-lazy surfaces background error responses without waiting", async () => {
  await withRuntimeGlobals(
    () => {
      globalThis.browser = {
        runtime: {
          sendMessage() {
            return Promise.resolve({ ok: false, error: "Aviary panel injection is unavailable" });
          }
        }
      };
    },
    async () => {
      await assert.rejects(
        () => loadDeferredSectionGroup("data"),
        /Aviary panel injection is unavailable/
      );
    }
  );
});
