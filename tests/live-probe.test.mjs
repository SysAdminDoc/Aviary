import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

import { bundleCollector, parseProbeArgs, runBudgetMs, withTimeout } from "../tools/live-probe.mjs";
import { buildProbeReport, withProfileCopy } from "../tools/live-probe-report.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = await readFile(path.join(root, "tests/fixtures/live-probe/rebuilt-home.html"), "utf8");
/** Words, a handle and an id the fixture's post carries, none of which may reach a report. */
const PRIVATE = [/harbor/i, /nets drying/i, /1900000000000000042/, /@/];

let browser;
let collector;

before(async () => {
  collector = await bundleCollector();
  browser = await chromium.launch({ headless: true });
});

after(async () => {
  await browser?.close();
});

async function observe(toast) {
  const page = await browser.newPage();
  try {
    await page.route("https://x.com/**", (route) => route.fulfill({ contentType: "text/html", body: fixture }));
    await page.goto("https://x.com/home");
    await page.evaluate((text) => {
      const shadow = document.getElementById("av-feature-toast").attachShadow({ mode: "open" });
      shadow.innerHTML = `<div class="av-ftoast"><span class="av-ftoast-text"></span></div>`;
      shadow.querySelector(".av-ftoast-text").textContent = text;
    }, toast);
    return await page.evaluate(`${collector}\nAviaryLiveProbe.collectProbeStep()`);
  } finally {
    await page.close();
  }
}

function leaves(value, out = []) {
  if (value !== null && typeof value === "object") for (const item of Object.values(value)) leaves(item, out);
  else out.push(value);
  return out;
}

test("the probe report carries counts, booleans and Aviary's own strings, and marks a changed shell", async () => {
  const rebuilt = await observe("Selector health: Required parts missing");
  const other = await observe("Saved the snippet Harbor notes");
  assert.equal(rebuilt.client, "xweb");
  assert.equal(rebuilt.surface, "home");
  assert.equal(rebuilt.aviary.stamped, 2);
  assert.equal(rebuilt.toast.selectorHealth, "Selector health: Required parts missing");
  assert.deepEqual(other.toast, { shown: true, selectorHealth: null }, "another toast's words stay out");
  const markup = rebuilt.singleClient;
  assert.deepEqual(markup.photos, {
    count: 1,
    withOwnAlt: 1,
    altButtons: 1,
    altBadges: 1,
    altBadgeHosts: ["button aria-describedby,aria-haspopup,type"]
  });
  assert.deepEqual(markup.verified, {
    testIds: 1,
    labelled: 1,
    shapes: ["svg[testid=icon-verified] aria-label,data-testid,viewBox"],
    iconPaths: ["M20.396 11c-.018-.646-.2"],
    parts: ["path"],
    fills: ["none"],
    inUserName: 0
  });
  assert.deepEqual(markup.recommendations.labelsAsAviaryReads, ["discover more"]);
  assert.equal(markup.recommendations.postlessCellsWithH2Role, 1);
  assert.equal(markup.media, null, "the Media filter is read only on a Media tab");

  const report = buildProbeReport(
    [
      { label: "entry", method: "load", observed: rebuilt },
      { label: "page 1", method: "in-app link", observed: { ...other, client: "rweb" } },
      { label: "page 2", method: "in-app history", observed: { ...other, client: "rweb" } }
    ],
    { rebuilt: true }
  );
  assert.deepEqual(
    report.steps.map((step) => [step.shellChanged, step.fellBack]),
    [[false, false], [true, true], [false, true]]
  );
  assert.equal(report.shellChanges, 1);
  assert.equal(report.fellBack, true);

  const text = JSON.stringify(report);
  for (const pattern of PRIVATE) assert.doesNotMatch(text, pattern);
  for (const leaf of leaves(report)) {
    assert.ok(["number", "boolean", "string"].includes(typeof leaf) || leaf === null, `unexpected ${typeof leaf}`);
  }
});

test("the profile copy is gone after a run that throws", async () => {
  const source = await mkdtemp(path.join(tmpdir(), "aviary-probe-source-"));
  let copy = null;
  try {
    await writeFile(path.join(source, "Preferences"), "{}", "utf8");
    await writeFile(path.join(source, "SingletonLock"), "", "utf8");
    await assert.rejects(
      withProfileCopy(source, async (dir) => {
        copy = dir;
        assert.ok(existsSync(path.join(dir, "Preferences")), "the profile was copied");
        assert.ok(!existsSync(path.join(dir, "SingletonLock")), "the running browser's lock was left behind");
        throw new Error("probe failed");
      }),
      /probe failed/
    );
    assert.ok(copy && !existsSync(copy), "the copy was deleted");
  } finally {
    await rm(source, { recursive: true, force: true });
  }
  assert.throws(() => parseProbeArgs(["/home"], {}), /AVIARY_PROBE_PROFILE/);
  assert.deepEqual(parseProbeArgs(["--logged-out", "/explore"], {}).targets, ["https://x.com/explore"]);
});

test("a run whose browser never answers times out and still deletes the profile copy", async () => {
  const source = await mkdtemp(path.join(tmpdir(), "aviary-probe-source-"));
  let copy = null;
  try {
    await writeFile(path.join(source, "Cookies"), "x", "utf8");
    await assert.rejects(
      withProfileCopy(source, (dir) => {
        copy = dir;
        return withTimeout(new Promise(() => {}), "the whole run", 50);
      }),
      /the whole run took longer than/
    );
    assert.ok(copy && !existsSync(copy), "the copy was deleted");
  } finally {
    await rm(source, { recursive: true, force: true });
  }
  assert.ok(runBudgetMs(5) >= 5 * 95_000, "every page gets a load, a settle and a read");
});
