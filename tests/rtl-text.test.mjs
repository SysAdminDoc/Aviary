import assert from "node:assert/strict";
import { test } from "node:test";
import { isolateHandles, isolateQuote } from "../src/platform/i18n-locales.ts";

const LRI = String.fromCharCode(0x2066);
const FSI = String.fromCharCode(0x2068);
const PDI = String.fromCharCode(0x2069);

test("a handle in right-to-left text keeps its @ in front", () => {
  assert.equal(isolateHandles("@alice", "rtl"), `${LRI}@alice${PDI}`);
  assert.equal(
    isolateHandles("نشره @alice، واقتبسه @bob_2", "rtl"),
    `نشره ${LRI}@alice${PDI}، واقتبسه ${LRI}@bob_2${PDI}`
  );
});

test("left-to-right text, email addresses and text that's already isolated are left alone", () => {
  assert.equal(isolateHandles("Posted by @alice", "ltr"), "Posted by @alice");
  assert.equal(isolateHandles("me@example.org", "rtl"), "me@example.org");
  assert.equal(isolateHandles("ابدأ بـ {account}/ ثم", "rtl"), `ابدأ بـ ${LRI}{account}/${PDI} ثم`);
  assert.equal(isolateHandles("القاعدة بـ dim:", "rtl"), `القاعدة بـ ${LRI}dim:${PDI}`);
  const once = isolateHandles("@alice", "rtl");
  assert.equal(isolateHandles(once, "rtl"), once);
});

test("a quoted description keeps its own reading order", () => {
  assert.equal(isolateQuote("A round loaf.", "rtl"), `${FSI}A round loaf.${PDI}`);
  assert.equal(isolateQuote("A round loaf.", "ltr"), "A round loaf.");
});
