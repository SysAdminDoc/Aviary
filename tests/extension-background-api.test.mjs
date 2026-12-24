import { importSourceModule } from "./helpers/source-import.mjs";
import assert from "node:assert/strict";
import { after, test } from "node:test";

/**
 * The background service worker's message surface, driven through a stubbed `chrome`.
 *
 * These claims were twelve regexes over `extension-background.ts` — `/AVIARY_DOWNLOAD_CAPABILITY/`,
 * `/openOptionsPage/`, `/action\?\.onClicked/`, `/\.\.\.\(message\.fallbackUrls \?\? \[\]\)/`. A
 * mention of an identifier is not a working handler: every one of them passes for a listener that
 * is registered but never answers, or answers with the wrong shape. Each test below registers the
 * listener the way Chrome does and sends it a message.
 */

/**
 * Loads the background worker against a stubbed `chrome`, returning the listeners it registered
 * and a `send` that drives the message listener the way `chrome.runtime.sendMessage` does.
 */
async function loadBackground(overrides = {}) {
  const registered = {
    message: null,
    action: null,
    contextMenu: null,
    installed: null,
    startup: null,
    tabRemoved: null,
    tabUpdated: null
  };
  const calls = { openOptions: 0, downloads: [], permissionQueries: [] };

  const chrome = {
    runtime: {
      onInstalled: { addListener(listener) { registered.installed = listener; } },
      onStartup: { addListener(listener) { registered.startup = listener; } },
      onMessage: { addListener(listener) { registered.message = listener; } },
      async openOptionsPage() { calls.openOptions++; },
      ...overrides.runtime
    },
    action: { onClicked: { addListener(listener) { registered.action = listener; } } },
    contextMenus: {
      create() { return "aviary-download-media"; },
      removeAll(callback) { callback?.(); },
      onClicked: { addListener(listener) { registered.contextMenu = listener; } }
    },
    permissions: {
      async contains(request) {
        calls.permissionQueries.push(request);
        return overrides.granted ?? true;
      },
      async request() { return overrides.granted ?? true; }
    },
    downloads: overrides.downloads ?? {
      async download(options) {
        calls.downloads.push(options);
        return calls.downloads.length;
      },
      onChanged: { addListener() {} }
    },
    tabs: overrides.tabs ?? {
      async query() { return []; },
      onRemoved: { addListener(listener) { registered.tabRemoved = listener; } },
      onUpdated: { addListener(listener) { registered.tabUpdated = listener; } }
    },
    storage: {
      local: {
        async get() { return {}; },
        async set() {},
        async remove() {}
      }
    },
    ...overrides.chrome
  };

  // Left installed for the life of the test: the worker reads `globalThis.chrome` at call time,
  // not at import time, so restoring it here would leave every handler talking to nothing --
  // which is exactly how a "permission missing" assertion passes without a permission check.
  globalThis.chrome = chrome;
  {
    const module = await importSourceModule("src/entrypoints/extension-background.ts", { fresh: true });
    assert.equal(typeof registered.message, "function", "the background registered no message listener");

    /** Resolves with whatever the listener passes to `sendResponse`. */
    const send = (message, sender = { id: "test" }) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`no response to ${JSON.stringify(message)}`)), 2000);
        const async = registered.message(message, sender, (response) => {
          clearTimeout(timer);
          resolve(response);
        });
        if (async === false) {
          clearTimeout(timer);
          resolve(undefined);
        }
      });

    return { module, registered, calls, send };
  }
}

after(() => {
  delete globalThis.chrome;
});

test("a chunk goes into the asking tab at once, without waiting for the page to be idle", async () => {
  const injected = [];
  const { send } = await loadBackground({
    chrome: { scripting: { async executeScript(details) { injected.push(details); return []; } } }
  });
  const resource = "chunks/extension-panel-i18n.js";
  const answer = await send({ type: "AVIARY_LOAD_PANEL", resource }, { id: "test", tab: { id: 7 } });
  assert.deepEqual(answer, { ok: true });
  assert.deepEqual(injected, [{ target: { tabId: 7 }, files: [resource], injectImmediately: true }]);
});

test("the version check asks for GitHub access first and sends nothing without it", async (t) => {
  const requests = t.mock.method(globalThis, "fetch", async () => new Response("// @version 99.0.0\n"));
  const refused = await loadBackground({ granted: false });
  assert.deepEqual(await refused.send({ type: "AVIARY_UPDATE_CHECK" }), { ok: true, access: false, newVersion: null });
  assert.deepEqual(refused.calls.permissionQueries.at(-1), { origins: ["https://raw.githubusercontent.com/*"] });
  assert.equal(requests.mock.callCount(), 0);
});

test("the capability probe answers with what the browser actually granted", async () => {
  const granted = await loadBackground({ granted: true });
  assert.deepEqual(await granted.send({ type: "AVIARY_DOWNLOAD_CAPABILITY" }), { ok: true, granted: true });
  assert.deepEqual(
    granted.calls.permissionQueries.at(-1),
    { permissions: ["downloads"] },
    "the probe must ask about the downloads permission specifically"
  );

  const refused = await loadBackground({ granted: false });
  assert.deepEqual(await refused.send({ type: "AVIARY_DOWNLOAD_CAPABILITY" }), { ok: true, granted: false });
});

test("the content script can open the options page, and the toolbar button does too", async () => {
  const background = await loadBackground();

  assert.deepEqual(await background.send({ type: "AVIARY_OPEN_OPTIONS" }), { ok: true });
  assert.equal(background.calls.openOptions, 1, "the grant surface must actually open");

  // No popup: the toolbar button is the durable route to the permission surface.
  assert.equal(typeof background.registered.action, "function", "the toolbar button does nothing");
  background.registered.action({ id: 1 });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(background.calls.openOptions, 2);
});

test("the native media menu forwards only an X document URL to the selected tab", async () => {
  const sent = [];
  const background = await loadBackground({
    tabs: {
      async sendMessage(tabId, message) {
        sent.push({ tabId, message });
      }
    }
  });

  background.registered.contextMenu(
    { menuItemId: "aviary-download-media", pageUrl: "https://x.com/home" },
    { id: 41 }
  );
  background.registered.contextMenu(
    { menuItemId: "aviary-download-media", pageUrl: "https://example.com/" },
    { id: 42 }
  );
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.deepEqual(sent, [
    {
      tabId: 41,
      message: { type: "AVIARY_DOWNLOAD_CONTEXT_MEDIA", documentUrl: "https://x.com/home" }
    }
  ]);
});

test("a download without the permission reports the shared code the content script reacts to", async () => {
  const background = await loadBackground({ granted: false });

  const response = await background.send({
    type: "AVIARY_DOWNLOAD",
    url: "https://pbs.twimg.com/media/a.jpg",
    filename: "a.jpg"
  });

  assert.equal(response.ok, false);
  assert.equal(
    response.code,
    background.module.DOWNLOAD_PERMISSION_CODE,
    "the content script keys its 'Allow' surface off this exact code"
  );
  assert.equal(background.calls.downloads.length, 0, "a refused permission must not reach downloads");
});

test("fallback candidates are walked in order, deduplicated, and filtered by scheme", async () => {
  const attempted = [];
  const background = await loadBackground({
    downloads: {
      async download(options) {
        attempted.push(options.url);
        // Every candidate but the last fails, so the walk down the list is observable.
        if (attempted.length < 2) throw new Error("404");
        return 7;
      },
      onChanged: { addListener() {} }
    }
  });

  const response = await background.send({
    type: "AVIARY_DOWNLOAD",
    url: "https://pbs.twimg.com/media/a?name=orig",
    fallbackUrls: [
      // A repeat of the primary, which must not be attempted twice.
      "https://pbs.twimg.com/media/a?name=orig",
      "https://pbs.twimg.com/media/a?name=4096x4096",
      "javascript:alert(1)"
    ],
    filename: "a.jpg"
  });

  // `pending` is the contract: the browser took the request, and nothing yet knows whether the
  // bytes arrive. The tab waits for the terminal state before it says Saved.
  assert.deepEqual(response, { ok: true, id: 7, pending: true });
  assert.deepEqual(attempted, [
    "https://pbs.twimg.com/media/a?name=orig",
    "https://pbs.twimg.com/media/a?name=4096x4096"
  ]);
  assert.ok(
    !attempted.some((url) => url.startsWith("javascript:")),
    "only http(s) candidates may reach the downloads API"
  );
});

test("a file the page made is saved like any other, and other kinds of address aren't", async () => {
  const background = await loadBackground();
  const ask = (url) => background.send({ type: "AVIARY_DOWNLOAD", url, filename: "Aviary/a.gif" });
  const made = "blob:https://x.com/0b0f6d1e-7f6a-4a43-9d3c-0d6a4a1c2b11";
  assert.deepEqual(await ask(made), { ok: true, id: 1, pending: true });
  for (const url of ["blob:null/0b0f6d1e", "blob:http://x.com/0b0f6d1e", "data:text/html,hi", "file:///C:/a.gif"]) {
    assert.equal((await ask(url)).ok, false, url);
  }
  assert.deepEqual(background.calls.downloads.map(({ url, filename }) => [url, filename]), [[made, "Aviary/a.gif"]]);
});

test("a photo that turns out to be a PNG is saved under a PNG name", async () => {
  const saved = [];
  const background = await loadBackground({
    downloads: {
      async download(options) {
        saved.push(options.filename);
        if (saved.length < 2) throw new Error("404");
        return 8;
      },
      onChanged: { addListener() {} }
    }
  });
  const response = await background.send({
    type: "AVIARY_DOWNLOAD",
    url: "https://pbs.twimg.com/media/a?format=jpg&name=orig",
    fallbackUrls: ["https://pbs.twimg.com/media/a?format=png&name=orig"],
    filename: "Aviary/a.jpg"
  });
  assert.deepEqual(response, { ok: true, id: 8, pending: true });
  assert.deepEqual(saved, ["Aviary/a.jpg", "Aviary/a.png"]);
});

test("an over-long fallback list is refused outright, not quietly trimmed", async () => {
  const background = await loadBackground();

  // A content script asking for more than three retries is not the content script this build
  // ships; the message is rejected rather than partially honoured.
  const response = await background.send({
    type: "AVIARY_DOWNLOAD",
    url: "https://pbs.twimg.com/media/a?name=orig",
    fallbackUrls: [
      "https://pbs.twimg.com/media/a?name=4096x4096",
      "https://pbs.twimg.com/media/a?name=large",
      "https://pbs.twimg.com/media/a?name=medium",
      "https://pbs.twimg.com/media/a?name=small"
    ],
    filename: "a.jpg"
  });

  assert.equal(response, undefined, "an unrecognised message must go unanswered");
  assert.equal(background.calls.downloads.length, 0, "and must not reach the downloads API");
});

test("a download that exhausts every candidate reports the last failure rather than success", async () => {
  const background = await loadBackground({
    downloads: {
      async download() { throw new Error("disk full"); },
      onChanged: { addListener() {} }
    }
  });

  const response = await background.send({
    type: "AVIARY_DOWNLOAD",
    url: "https://pbs.twimg.com/media/a.jpg",
    filename: "a.jpg"
  });

  assert.equal(response.ok, false);
  assert.match(response.error, /disk full/);
});

/** The one rule for every tab that versions before 1.48 left behind. */
const LEGACY_RULE = { id: 73001, priority: 1, action: { type: "block" }, condition: {} };

/** A `chrome` stub that records tab-scoped session rule changes and legacy cleanup. */
function dnrStub({ sessionRules = [], dynamicRules = [] } = {}) {
  const state = { sessionRules: [...sessionRules], dynamicRules: [...dynamicRules], updates: [], legacyUpdates: [], removedStorageKeys: [] };
  return {
    state,
    declarativeNetRequest: {
      async getSessionRules() {
        return state.sessionRules;
      },
      async updateSessionRules(update) {
        state.updates.push({
          added: (update.addRules ?? []).map((rule) => rule.id),
          removed: update.removeRuleIds ?? [],
          rules: structuredClone(update.addRules ?? [])
        });
        const removed = new Set(update.removeRuleIds ?? []);
        state.sessionRules = [
          ...state.sessionRules.filter((rule) => !removed.has(rule.id)),
          ...(update.addRules ?? [])
        ];
      },
      async getDynamicRules() {
        return state.dynamicRules;
      },
      async updateDynamicRules(update) {
        state.legacyUpdates.push(update);
        const removed = new Set(update.removeRuleIds ?? []);
        state.dynamicRules = [
          ...state.dynamicRules.filter((rule) => !removed.has(rule.id)),
          ...(update.addRules ?? [])
        ];
      }
    },
    storage: {
      local: {
        // The worker compacts fenced records on start; an empty area gives it nothing to remove.
        async get() { return {}; },
        async remove(key) {
          state.removedStorageKeys.push(key);
        }
      }
    }
  };
}

test("install and update remove the legacy global rule without creating a cross-tab rule", async () => {
  const dnr = dnrStub({ dynamicRules: [LEGACY_RULE] });
  const background = await loadBackground({ chrome: dnr, tabs: { query: async () => [] } });

  assert.equal(typeof background.registered.installed, "function", "no onInstalled listener");
  background.registered.installed({ reason: "install" });
  await new Promise((resolve) => setTimeout(resolve, 30));

  assert.deepEqual(dnr.state.sessionRules, [], "install must wait for a tab's resolved settings");
  assert.deepEqual(dnr.state.dynamicRules, [], "the legacy dynamic rule was not removed");
  assert.equal(dnr.state.legacyUpdates.length, 1);
  assert.deepEqual([...new Set(dnr.state.removedStorageKeys)], ["aviary.runtime.adLoggerRule.v1"]);
});

// Any change to an extension's rules, even one that changes nothing, empties Chrome's Back cache for
// every tab and every site.
test("starting up with nothing to tidy changes no rules", async () => {
  const kept = { id: 32, priority: 1, action: { type: "block" }, condition: { ...dnrRuleCondition(), tabIds: [32] } };
  const dnr = dnrStub({ sessionRules: [kept] });
  const background = await loadBackground({ chrome: dnr, tabs: { query: async () => [{ id: 32 }] } });
  background.registered.installed({ reason: "update" });
  background.registered.startup();
  await new Promise((resolve) => setTimeout(resolve, 30));

  assert.ok(dnr.state.removedStorageKeys.length > 0, "the start-up tidy never ran");
  assert.deepEqual(dnr.state.updates, []);
  assert.deepEqual(dnr.state.legacyUpdates, []);
  assert.deepEqual(dnr.state.sessionRules, [kept]);
});

test("asking for the state a tab already has changes no rules", async () => {
  const dnr = dnrStub();
  const background = await loadBackground({ chrome: dnr });
  const ask = (enabled) => background.send({ type: "AVIARY_SYNC_AD_RULE", enabled }, { tab: { id: 61 } });

  assert.deepEqual(await ask(false), { ok: true, enabled: false });
  assert.equal(dnr.state.updates.length, 0, "turning off a rule that isn't there is a change");
  assert.deepEqual(await ask(true), { ok: true, enabled: true });
  assert.deepEqual(await ask(true), { ok: true, enabled: true });
  assert.equal(dnr.state.updates.length, 1, "the next X page in the tab set the same rule again");
  assert.deepEqual(await ask(false), { ok: true, enabled: false });
  assert.equal(dnr.state.updates.length, 2);
  assert.deepEqual(dnr.state.sessionRules, []);
});

test("two tabs can hold opposing rule states without changing each other", async () => {
  const dnr = dnrStub();
  const background = await loadBackground({ chrome: dnr });

  const on = await background.send(
    { type: "AVIARY_SYNC_AD_RULE", enabled: true },
    { tab: { id: 41 } }
  );
  assert.deepEqual(on, { ok: true, enabled: true });
  assert.deepEqual(dnr.state.sessionRules.map((rule) => rule.condition.tabIds), [[41]]);

  const off = await background.send(
    { type: "AVIARY_SYNC_AD_RULE", enabled: false },
    { tab: { id: 42 } }
  );
  assert.deepEqual(off, { ok: true, enabled: false });
  assert.deepEqual(dnr.state.sessionRules.map((rule) => rule.condition.tabIds), [[41]], "tab 41 was changed by tab 42");

  const tab41Off = await background.send(
    { type: "AVIARY_SYNC_AD_RULE", enabled: false },
    { tab: { id: 41 } }
  );
  assert.deepEqual(tab41Off, { ok: true, enabled: false });
  assert.deepEqual(dnr.state.sessionRules, []);
});

test("a rule stays while its tab visits another page and goes when the tab closes", async () => {
  const dnr = dnrStub();
  const background = await loadBackground({ chrome: dnr });
  await background.send({ type: "AVIARY_SYNC_AD_RULE", enabled: true }, { tab: { id: 55 } });
  assert.equal(dnr.state.sessionRules.length, 1);

  // The page Back brings out of the browser's cache never asks for its rule again.
  background.registered.tabUpdated?.(55, { status: "loading" });
  background.registered.tabUpdated?.(55, { url: "https://example.com/" });
  background.registered.tabUpdated?.(90, { status: "loading" });
  background.registered.tabRemoved(90, {});
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(dnr.state.sessionRules.map((rule) => rule.condition.tabIds), [[55]]);
  assert.equal(dnr.state.updates.length, 1, "browsing another site changed the rules");

  background.registered.tabRemoved(55, {});
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(dnr.state.sessionRules, []);
  assert.equal(dnr.state.updates.length, 2);
});

test("a privileged sender must name a target tab, while content senders use sender.tab", async () => {
  const dnr = dnrStub();
  const background = await loadBackground({ chrome: dnr });
  const missing = await background.send({ type: "AVIARY_SYNC_AD_RULE", enabled: true });
  assert.deepEqual(missing, { ok: false, enabled: true, error: "tab context unavailable" });

  const named = await background.send({ type: "AVIARY_SYNC_AD_RULE", enabled: true, tabId: 77 });
  assert.deepEqual(named, { ok: true, enabled: true });
  assert.deepEqual(dnr.state.sessionRules[0].condition.tabIds, [77]);
});

test("startup prunes closed tabs and clears the legacy global rule", async () => {
  const dnr = dnrStub({ dynamicRules: [LEGACY_RULE], sessionRules: [{ id: 21, priority: 1, action: { type: "block" }, condition: { ...dnrRuleCondition(), tabIds: [21] } }] });
  const background = await loadBackground({ chrome: dnr, tabs: { query: async () => [{ id: 22 }] } });
  background.registered.startup();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual(dnr.state.sessionRules, []);
  assert.equal(dnr.state.legacyUpdates.length, 1);
});

test("a service-worker start prunes stale session rules before any browser event", async () => {
  const dnr = dnrStub({ dynamicRules: [LEGACY_RULE], sessionRules: [
    { id: 31, priority: 1, action: { type: "block" }, condition: { ...dnrRuleCondition(), tabIds: [31] } }
  ] });
  await loadBackground({ chrome: dnr, tabs: { query: async () => [{ id: 32 }] } });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual(dnr.state.sessionRules, []);
  assert.equal(dnr.state.legacyUpdates.length, 1);
});

function dnrRuleCondition() {
  return {
    regexFilter: "^https://(?:api[.]x[.]com|[^/]+/i/api)/1[.]1/promoted_content/log[.]json([?].*)?$",
    requestDomains: ["x.com"],
    resourceTypes: ["xmlhttprequest"]
  };
}

test("a background with no declarativeNetRequest reports the failure instead of claiming success", async () => {
  const background = await loadBackground({ chrome: { declarativeNetRequest: undefined } });
  const response = await background.send({ type: "AVIARY_SYNC_AD_RULE", enabled: true });

  assert.equal(response.ok, false);
  assert.equal(response.enabled, true, "the answer must name the state that was asked for");
  assert.ok(response.error, "a refusal must carry a reason");
});
