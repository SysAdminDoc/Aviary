import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const abs = (file) => path.resolve(root, file).replaceAll(path.sep, "/");

let browser;
let page;

before(async () => {
  const temp = await mkdtemp(path.join(tmpdir(), "aviary-line-problems-"));
  let code;
  try {
    const entry = path.join(temp, "entry.ts");
    await writeFile(
      entry,
      `export { mountControlCenter } from ${JSON.stringify(abs("src/ui/control-center.ts"))};
export { compileRules } from ${JSON.stringify(abs("src/features/filtering/rules.ts"))};
export { regexLineProblems } from ${JSON.stringify(abs("src/features/filtering/predicates.ts"))};
export { loadTranslations } from ${JSON.stringify(abs("src/platform/i18n-load.ts"))};
export { DEFAULT_SETTINGS, cloneSettings } from ${JSON.stringify(abs("src/platform/settings.ts"))};`,
      "utf8"
    );
    const built = await build({
      entryPoints: [entry],
      bundle: true,
      write: false,
      format: "iife",
      globalName: "Lines",
      platform: "browser",
      target: "es2022",
      define: { __AVIARY_VERSION__: JSON.stringify("0.0.0-test") }
    });
    code = built.outputFiles[0].text;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.setContent("<!doctype html><html><body><main></main></body></html>");
  await page.addScriptTag({ content: code });
});

after(async () => {
  await browser?.close();
});

/** Mounts a fresh panel, opens one section and hands back what a list says about its own lines. */
async function openPanel({ section, filter = {}, locale = "en", notes = {} }) {
  await page.evaluate(
    async ({ section, filter, locale, notes }) => {
      const { mountControlCenter, compileRules, regexLineProblems, loadTranslations, DEFAULT_SETTINGS, cloneSettings } =
        window.Lines;
      document.getElementById("av-control-center")?.remove();
      await loadTranslations();
      const settings = cloneSettings(DEFAULT_SETTINGS);
      Object.assign(settings.filter, filter);
      settings.i18n.locale = locale;
      window.saves = 0;
      window.notes = { ...notes };
      window.settings = settings;
      mountControlCenter({
        settings,
        onChange: async () => {
          window.saves += 1;
        },
        onError: () => {},
        diagnostics: () => [],
        checkFilterLines: (kind, lines) =>
          kind === "regex" ? regexLineProblems(lines) : compileRules(lines).errors,
        getUserNotes: () => ({ ...window.notes }),
        setUserNote: async (handle, note) => {
          if (note) window.notes[handle.toLowerCase()] = note;
          else delete window.notes[handle.toLowerCase()];
        }
      });
      const shadow = document.getElementById("av-control-center").shadowRoot;
      shadow.querySelector(".av-launcher").click();
      shadow.querySelector(`[data-av-section="${section}"]`).click();
      window.list = (label) => {
        const row = shadow.querySelector(`[data-av-label="${label}"]`);
        const box = row.querySelector("textarea");
        return {
          write(value, leave = true) {
            box.value = value;
            box.dispatchEvent(new Event("input", { bubbles: true }));
            if (leave) box.dispatchEvent(new Event("change", { bubbles: true }));
          },
          problems: () => [...row.querySelectorAll(".av-line-problems li")].map((item) => item.textContent),
          described: () => {
            const ids = (box.getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean);
            return ids.length > 0 && ids.every((id) => (shadow.getElementById(id)?.textContent ?? "").length > 0);
          },
          error: () => row.querySelector(".av-field-error:not([hidden])")?.textContent ?? ""
        };
      };
      window.save = async () => {
        shadow.querySelector(".av-transaction-bar .av-button-primary").click();
        await new Promise((resolve) => setTimeout(resolve, 30));
      };
    },
    { section, filter, locale, notes }
  );
}

test("a saved rule that can't run is named under its own box, even while filters are off", async () => {
  await openPanel({
    section: "filtering",
    filter: { enabled: false, rules: ["text contains sale", "colour is blue"], regexRules: ["ok", "(a+)+b"] }
  });
  const shown = await page.evaluate(() => ({
    rules: window.list("Filter rules").problems(),
    regex: window.list("Regex rules").problems(),
    described: window.list("Filter rules").described(),
    keywords: window.list("Keyword rules").problems()
  }));

  assert.deepEqual(shown.rules, [
    "Line 2 A rule can't check \"colour\". Use one of these: text, handle, media, verified, link, ai, alt"
  ]);
  assert.equal(shown.regex.length, 1);
  assert.match(shown.regex[0], /^Line 2 .*freeze the page/);
  assert.equal(shown.described, true, "the box must point a screen reader at the message");
  assert.deepEqual(shown.keywords, []);
});

test("a half-typed line isn't called wrong, and a fixed one clears as it's typed", async () => {
  await openPanel({ section: "filtering" });
  const steps = await page.evaluate(() => {
    const rules = window.list("Filter rules");
    const seen = {};
    rules.write("text has", false);
    seen.typing = rules.problems().length;
    rules.write("text has");
    seen.left = rules.problems().length;
    rules.write("text contains sale", false);
    seen.fixed = rules.problems().length;
    return seen;
  });
  assert.deepEqual(steps, { typing: 0, left: 1, fixed: 0 });
});

test("a list with a problem line still saves, and keeps the message", async () => {
  await openPanel({ section: "filtering" });
  const result = await page.evaluate(async () => {
    window.list("Filter rules").write("text contains sale\ntext has");
    await window.save();
    return {
      saves: window.saves,
      rules: window.settings.filter.rules,
      problems: window.list("Filter rules").problems().length
    };
  });
  assert.deepEqual(result, { saves: 1, rules: ["text contains sale", "text has"], problems: 1 });
});

test("a list says what saving would cut instead of cutting it unseen", async () => {
  await openPanel({ section: "filtering" });
  const shown = await page.evaluate(() => {
    const read = (label, value) => {
      const list = window.list(label);
      list.write(value);
      return list.problems();
    };
    return {
      keywords: read("Keyword rules", Array.from({ length: 201 }, (_, i) => `word${i}`).join("\n")),
      long: read("Regex rules", `${"a".repeat(241)}\nok`),
      handles: read("Never filter these accounts", "@alice\nnot a handle\n\nbob"),
      many: read("Filter rules", Array.from({ length: 8 }, (_, i) => `text has${i}`).join("\n"))
    };
  });
  assert.deepEqual(shown.keywords, ["Only the first 200 lines are saved."]);
  assert.deepEqual(shown.long, ["Line 1 Only the first 240 characters of this line are saved."]);
  assert.deepEqual(shown.handles, ["Line 2 \"not a handle\" isn't a handle, so it won't be saved."]);
  assert.equal(shown.many.length, 6);
  assert.equal(shown.many[5], "And 3 more.");
});

test("the message follows the panel's language and keeps the rule's own words", async () => {
  await openPanel({ section: "filtering", locale: "de", filter: { rules: ["media is audio"] } });
  const [problem] = await page.evaluate(() => window.list("Filter rules").problems());
  assert.match(problem, /^Zeile 1 /);
  assert.match(problem, /photo, video/);
  assert.match(problem, /audio/);
  assert.doesNotMatch(problem, /Media can be/);
});

test("a note line that lost its colon stops the save instead of deleting the note", async () => {
  await openPanel({ section: "library", notes: { alice: "met at the expo", bob: "photos" } });
  const result = await page.evaluate(async () => {
    const list = window.list("Account notes");
    list.write("alice met at the expo\nbob: photos");
    const error = list.error();
    await window.save();
    const held = { ...window.notes };
    window.list("Account notes").write("alice: met at the expo again\nbob: photos");
    const cleared = window.list("Account notes").error();
    await window.save();
    return { error, held, cleared, after: window.notes };
  });
  assert.equal(result.error, "Line 1 needs a handle, a colon and a note.");
  assert.deepEqual(result.held, { alice: "met at the expo", bob: "photos" });
  assert.equal(result.cleared, "");
  assert.deepEqual(result.after, { alice: "met at the expo again", bob: "photos" });
});
