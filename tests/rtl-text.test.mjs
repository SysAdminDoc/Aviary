import assert from "node:assert/strict";
import { test } from "node:test";
import { isolateHandles, isolateQuote, labelled, separateParts } from "../src/platform/i18n-locales.ts";

const LRI = String.fromCharCode(0x2066);
const FSI = String.fromCharCode(0x2068);
const PDI = String.fromCharCode(0x2069);
const RLM = String.fromCharCode(0x200f);

test("a handle in right-to-left text keeps its @ in front", () => {
  assert.equal(isolateHandles("@alice", "rtl"), `${LRI}@alice${PDI}`);
  assert.equal(
    isolateHandles("نشره @alice، واقتبسه @bob_2", "rtl"),
    `نشره ${LRI}@alice${PDI}، واقتبسه ${LRI}@bob_2${PDI}`
  );
});

test("a file ending in right-to-left text keeps its dot in front", () => {
  assert.equal(isolateHandles("تصدير .txt", "rtl"), `تصدير ${LRI}.txt${PDI}`);
  assert.equal(isolateHandles("(.mp4)", "rtl"), `(${LRI}.mp4${PDI})`);
  for (const whole of ["notes.txt", "x.com", "...more", "نص. ثم"]) assert.equal(isolateHandles(whole, "rtl"), whole);
});

test("left-to-right text, email addresses and text that's already isolated are left alone", () => {
  assert.equal(isolateHandles("Posted by @alice", "ltr"), "Posted by @alice");
  assert.equal(isolateHandles("me@example.org", "rtl"), "me@example.org");
  assert.equal(isolateHandles("ابدأ بـ {account}/ ثم", "rtl"), `ابدأ بـ ${LRI}{account}/${PDI} ثم`);
  assert.equal(isolateHandles("القاعدة بـ dim:", "rtl"), `القاعدة بـ ${LRI}dim:${PDI}`);
  assert.equal(isolateHandles("مثل utm_* و", "rtl"), `مثل ${LRI}utm_*${PDI} و`);
  const once = isolateHandles("@alice", "rtl");
  assert.equal(isolateHandles(once, "rtl"), once);
});

test("the parts of a right-to-left line stay apart after a Latin word", () => {
  assert.equal(separateParts("alice · 3 · 5", "rtl"), `alice${RLM} · 3${RLM} · 5`);
  assert.equal(separateParts("alice · 3", "ltr"), "alice · 3");
  const once = separateParts("alice · 3", "rtl");
  assert.equal(separateParts(once, "rtl"), once);
});

test("a name and its value are joined the way each language writes a colon", () => {
  assert.equal(labelled("Saved posts", "3 MB", "en"), "Saved posts: 3 MB");
  assert.equal(labelled("Archive X", "3 Mo", "fr"), `Archive X${String.fromCharCode(0xa0)}: 3 Mo`);
  assert.equal(labelled("X 封存檔", "3 MB", "zh-TW"), `X 封存檔${String.fromCharCode(0xff1a)}3 MB`);
  assert.equal(labelled("ארכיון X", "3", "he"), `ארכיון X${RLM}: 3`);
});

test("a quoted description keeps its own reading order", () => {
  assert.equal(isolateQuote("A round loaf.", "rtl"), `${FSI}A round loaf.${PDI}`);
  assert.equal(isolateQuote("A round loaf.", "ltr"), "A round loaf.");
});
