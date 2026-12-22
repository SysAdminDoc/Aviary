import { importSourceModule } from "./helpers/source-import.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";


test("standalone viewer is local-only, responsive, virtualized, searchable, and RTL-aware", async () => {
  const { buildExportViewer } = await importSourceModule("src/features/export/viewer.ts");
  const records = Array.from({ length: 120 }, (_, index) => ({
    tweetId: String(index + 1),
    handle: "archivist",
    displayName: "Archivist",
    conversationId: "1",
    rootId: "1",
    ...(index > 0 ? { parentId: String(index) } : {}),
    text: index === 73 ? "needle survives the filter" : `post ${index}`,
    capturedAt: `2026-08-12T12:${String(index % 60).padStart(2, "0")}:00Z`,
    surface: "home",
    media: index === 73
      ? [{ kind: "photo", url: "https://pbs.twimg.com/media/remote.jpg", capture: {
          status: "remote-reference",
          sourceUrl: "https://pbs.twimg.com/media/remote.jpg",
          capturedAt: "2026-08-12T12:00:00Z",
          byteLength: null,
          sha256: null,
          retryable: true
        } }]
      : [],
    permalink: `https://x.com/archivist/status/${index + 1}`,
    audience: "public"
  }));
  const html = new TextDecoder().decode(buildExportViewer(records));
  assert.match(html, /<title>Aviary archive<\/title>/);
  assert.equal((html.match(/<script[^>]*\bsrc=/g) || []).length, 0, "viewer must not load remote scripts");
  assert.match(html, /remote-reference/);

  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 320, height: 600 }, locale: "en-US" });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.setContent(html, { waitUntil: "load" });

    const initialCards = await page.locator("#list .record-card").count();
    assert.ok(initialCards < records.length, `virtualized viewer rendered ${initialCards} of ${records.length} cards`);
    assert.equal(await page.locator("#records").evaluate((node) => node.clientWidth <= 320), true);

    await page.locator("#search").fill("needle");
    assert.equal(await page.locator("#list .record-card").count(), 1, JSON.stringify({ summary: await page.locator("#summary").textContent(), errors: pageErrors }));
    assert.match(await page.locator("#list").textContent(), /needle survives the filter/);
    assert.match(await page.locator("#list").textContent(), /Photo: this file wasn't saved\./);

    await page.locator("#search").fill("");
    await page.locator("#thread").check();
    assert.equal(await page.locator("#list .record-card").count(), 1);
    assert.match(await page.locator("#list").textContent(), /120 posts/);
    assert.equal(await page.locator("#list .body").count(), 120, "long threads must stay continuous");

    await page.selectOption("#locale", "ar");
    assert.equal(await page.locator("html").getAttribute("dir"), "rtl");
    assert.equal(await page.locator("html").getAttribute("lang"), "ar");
    assert.match(await page.locator("#title").textContent(), /أرشيف/);
    await context.close();
  } finally {
    await browser.close();
  }
});

test("thread view renders missing parents and collapses same-author runs", async () => {
  const { buildExportViewer } = await importSourceModule("src/features/export/viewer.ts");
  const records = [
    {
      tweetId: "root-1",
      handle: "alice",
      displayName: "Alice",
      authorId: "author-a",
      conversationId: "root-1",
      rootId: "root-1",
      text: "root",
      capturedAt: "2026-08-22T12:00:00Z",
      createdAt: "2026-08-22T12:00:00Z",
      surface: "home",
      media: [],
      permalink: "https://x.com/alice/status/root-1",
      audience: "public"
    },
    {
      tweetId: "reply-1",
      handle: "alice",
      displayName: "Alice",
      authorId: "author-a",
      conversationId: "root-1",
      rootId: "root-1",
      parentId: "root-1",
      text: "same author",
      capturedAt: "2026-08-22T12:01:00Z",
      createdAt: "2026-08-22T12:01:00Z",
      surface: "home",
      media: [],
      permalink: "https://x.com/alice/status/reply-1",
      audience: "public"
    },
    {
      tweetId: "reply-2",
      handle: "bob",
      displayName: "Bob",
      authorId: "author-b",
      conversationId: "root-1",
      rootId: "root-1",
      parentId: "missing-parent",
      text: "conversation reply",
      capturedAt: "2026-08-22T12:02:00Z",
      createdAt: "2026-08-22T12:02:00Z",
      surface: "home",
      media: [],
      permalink: "https://x.com/bob/status/reply-2",
      audience: "public"
    }
  ];
  const html = new TextDecoder().decode(buildExportViewer(records));
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
    await page.setContent(html, { waitUntil: "load" });
    await page.locator("#thread").check();
    assert.equal(await page.locator(".thread-gap").count(), 1);
    assert.equal(await page.locator("details.author-run").count(), 1);
    assert.match(await page.locator("#list").textContent(), /A post is missing here/);
    assert.match(await page.locator("#list").textContent(), /3 posts/);
  } finally {
    await browser.close();
  }
});

test("thread sorting orders complete groups without breaking parent order", async () => {
  const { buildExportViewer } = await importSourceModule("src/features/export/viewer.ts");
  const records = [
    {
      tweetId: "old-root",
      handle: "zeta",
      displayName: "Zeta",
      conversationId: "old-root",
      rootId: "old-root",
      text: "old root",
      capturedAt: "2026-08-22T10:00:00Z",
      createdAt: "2026-08-22T10:00:00Z",
      surface: "home",
      media: [],
      permalink: "https://x.com/zeta/status/old-root",
      audience: "public"
    },
    {
      tweetId: "new-root",
      handle: "alpha",
      displayName: "Alpha",
      conversationId: "new-root",
      rootId: "new-root",
      text: "new root",
      capturedAt: "2026-08-22T12:00:00Z",
      createdAt: "2026-08-22T12:00:00Z",
      surface: "home",
      media: [],
      permalink: "https://x.com/alpha/status/new-root",
      audience: "public"
    },
    {
      tweetId: "new-reply",
      handle: "alpha",
      displayName: "Alpha",
      conversationId: "new-root",
      rootId: "new-root",
      parentId: "new-root",
      text: "new reply",
      capturedAt: "2026-08-22T12:01:00Z",
      createdAt: "2026-08-22T12:01:00Z",
      surface: "home",
      media: [],
      permalink: "https://x.com/alpha/status/new-reply",
      audience: "public"
    }
  ];
  const html = new TextDecoder().decode(buildExportViewer(records));
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
    await page.setContent(html, { waitUntil: "load" });
    await page.locator("#thread").check();
    assert.equal(await page.locator("#list .record-card").count(), 2);
    assert.match(await page.locator("#list .record-card").first().textContent(), /new root/);
    await page.selectOption("#sort", "oldest");
    assert.match(await page.locator("#list .record-card").first().textContent(), /old root/);
    await page.selectOption("#sort", "handle");
    assert.match(await page.locator("#list .record-card").first().textContent(), /new root/);
    assert.match(await page.locator("#list .record-card").first().textContent(), /new reply/);
  } finally {
    await browser.close();
  }
});

test("the list has no gaps and doesn't jump when posts differ in height, and prints whole", async () => {
  const { buildExportViewer } = await importSourceModule("src/features/export/viewer.ts");
  const records = Array.from({ length: 300 }, (_, index) => ({
    tweetId: String(1900000000000001000n + BigInt(index)),
    handle: "archivist",
    displayName: "Archivist",
    // One line to about forty, so an assumed card height is wrong nearly everywhere.
    text: `Note ${index}. ${"A few more words. ".repeat((index * 7) % 60)}`,
    capturedAt: "2026-12-20T00:00:00.000Z",
    createdAt: new Date(Date.UTC(2026, 10, 1, 0, index)).toISOString(),
    surface: "home",
    media: [],
    permalink: `https://x.com/archivist/status/${1900000000000001000n + BigInt(index)}`,
    audience: "public"
  }));
  const html = new TextDecoder().decode(buildExportViewer(records));
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 480, height: 900 }, locale: "en-US" });
    await page.setContent(html, { waitUntil: "load" });
    const walk = await page.evaluate(async () => {
      const list = document.getElementById("records");
      const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const cards = () => [...document.querySelectorAll("#list .record-card")].map((card) => {
        const box = card.getBoundingClientRect();
        return { id: card.querySelector("time").dateTime, top: box.top, bottom: box.bottom };
      });
      const out = { gaps: [], jumps: [] };
      const step = async (delta) => {
        const box = list.getBoundingClientRect();
        const before = cards();
        const from = list.scrollTop;
        const room = delta > 0 ? list.scrollHeight - list.clientHeight - from : from;
        list.scrollTop = from + delta;
        await frame();
        const now = cards();
        const label = `${Math.round(from)} by ${delta}`;
        if (now[0].top > box.top + 2 || now.at(-1).bottom < box.bottom - 2) out.gaps.push(label);
        const kept = before.find((card) => card.bottom > box.top && now.some((other) => other.id === card.id));
        if (kept && room > Math.abs(delta)) {
          const moved = kept.top - now.find((card) => card.id === kept.id).top;
          if (Math.abs(moved - delta) > 3) out.jumps.push(`${label}: moved ${Math.round(moved)}`);
        }
      };
      for (let index = 0; index < 12; index += 1) await step(350);
      list.scrollTop = list.scrollHeight / 2;
      await frame();
      for (let index = 0; index < 12; index += 1) await step(-350);
      list.scrollTop = list.scrollHeight;
      await frame();
      out.last = cards().at(-1).id;
      window.dispatchEvent(new Event("beforeprint"));
      out.printed = cards().length;
      window.dispatchEvent(new Event("afterprint"));
      out.afterPrint = cards().length;
      return out;
    });
    assert.deepEqual(walk.gaps, [], "blank space inside the list");
    assert.deepEqual(walk.jumps, [], "the text moved by something other than the scroll");
    assert.equal(walk.last, records[0].createdAt, "the end of the list must be reachable");
    assert.equal(walk.printed, records.length, "a printed copy must hold every post");
    assert.ok(walk.afterPrint < records.length);
  } finally {
    await browser.close();
  }
});

test("exported pages that read right to left keep handles and dates in order", async () => {
  const { buildExportViewer } = await importSourceModule("src/features/export/viewer.ts");
  const { buildStaticArchive } = await importSourceModule("src/features/export/static-archive.ts");
  const { formatExport } = await importSourceModule("src/features/export/formatters.ts");
  const generatedAt = new Date("2026-12-22T00:00:00.000Z");
  const post = (index, extra) => ({
    tweetId: String(1900000000000002000n + BigInt(index)),
    text: "Is the ridge path open?",
    capturedAt: "2026-12-20T00:00:00.000Z",
    createdAt: "2026-12-11T14:41:00.000Z",
    surface: "home",
    media: [],
    permalink: `https://x.com/northtrail/status/${1900000000000002000n + BigInt(index)}`,
    audience: "public",
    ...extra
  });
  const records = [post(0, { handle: "northtrail", displayName: "North Trail Club" }), post(1, { handle: "harborlight" })];
  const decode = (data) => (typeof data === "string" ? data : new TextDecoder().decode(data));
  const archive = buildStaticArchive(records, { generatedAt, locale: "ar" });
  const pages = {
    html: decode(formatExport("html", records, { generatedAt, locale: "ar" }).data),
    viewer: decode(buildExportViewer(records)),
    index: decode(archive.find((entry) => entry.filename.endsWith("index.html")).data),
    post: decode(archive.find((entry) => /posts\/.*0{4}\.html$/.test(entry.filename) || /2000\.html$/.test(entry.filename)).data)
  };
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 700, height: 900 }, locale: "ar" });
    const page = await context.newPage();
    for (const [name, html] of Object.entries(pages)) {
      await page.setContent(html, { waitUntil: "load" });
      const read = await page.evaluate(() => {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        const box = (node, at) => {
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + 1);
          return range.getBoundingClientRect();
        };
        const out = { dir: document.documentElement.dir, handles: [] };
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const match = /@(?:northtrail|harborlight)/.exec(node.data);
          if (!match || !node.parentElement.checkVisibility() || node.parentElement.closest("script, style")) continue;
          const at = box(node, match.index);
          const next = box(node, match.index + 1);
          out.handles.push(at.left < next.left);
        }
        // The day number has to touch its own date, not the author's name.
        const date = document.querySelector("time")?.getBoundingClientRect();
        const owner = document.querySelector("time")?.parentElement.querySelector("bdi, .handle")?.getBoundingClientRect();
        out.overlap = Boolean(date && owner && date.top < owner.bottom && owner.top < date.bottom && date.left < owner.right - 1 && owner.left < date.right - 1);
        return out;
      });
      assert.equal(read.dir, "rtl", `${name}: the page must read right to left`);
      assert.ok(read.handles.length > 0, `${name}: no handle was measured`);
      assert.ok(read.handles.every(Boolean), `${name}: a handle prints as "name@"`);
      assert.equal(read.overlap, false, `${name}: the date runs through the author's name`);
    }
  } finally {
    await browser.close();
  }
});
