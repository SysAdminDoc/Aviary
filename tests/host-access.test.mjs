import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { importSourceModule } from "./helpers/source-import.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { HOST_ACCESS_BADGE, requiredHostOrigins, syncHostAccessBadge } = await importSourceModule(
  "src/extension/host-access.ts"
);

function stubs(withheld) {
  const calls = [];
  return {
    calls,
    permissions: {
      async contains({ origins }) {
        return !origins.some((origin) => withheld.includes(origin));
      }
    },
    action: {
      setBadgeText: (details) => calls.push(["text", details.text]),
      setBadgeBackgroundColor: (details) => calls.push(["color", typeof details.color]),
      setTitle: (details) => calls.push(["title", details.title])
    }
  };
}

test("the toolbar mark shows while any of the manifest's X hosts is withheld, and clears once all are granted", async () => {
  const manifest = JSON.parse(await readFile(path.join(root, "src/extension/manifest.chrome.json"), "utf8"));
  const origins = requiredHostOrigins(manifest);
  assert.ok(origins.includes("https://x.com/*") && origins.includes("https://api.x.com/*"));
  const titles = { missing: "cannot reach", normal: "Aviary" };

  for (const withheld of [["https://x.com/*"], ["https://api.x.com/*"]]) {
    const { calls, permissions, action } = stubs(withheld);
    assert.equal(await syncHostAccessBadge(action, permissions, origins, titles), true, withheld[0]);
    assert.deepEqual(calls, [["text", HOST_ACCESS_BADGE], ["color", "string"], ["title", "cannot reach"]]);
  }

  const { calls, permissions, action } = stubs([]);
  assert.equal(await syncHostAccessBadge(action, permissions, origins, titles), false);
  assert.deepEqual(calls, [["text", ""], ["title", "Aviary"]]);
});
