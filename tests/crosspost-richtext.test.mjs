import assert from "node:assert/strict";
import { test } from "node:test";
import { allowOutbound } from "./helpers/network-policy.mjs";
import { importSourceModule } from "./helpers/source-import.mjs";

await allowOutbound();

const crosspostModule = () => importSourceModule("src/features/integrations/crosspost.ts");
const FAMILY = String.fromCodePoint(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467);
const PHOTO = "https://pbs.twimg.com/media/AbCdEf123456?format=png&name=orig";
const MEGABYTE = 1_000_000;

function settings() {
  return {
    bluesky: { enabled: true, service: "https://pds.example", handle: "me.example", appPassword: "pw" },
    mastodon: { enabled: true, instance: "https://social.example", token: "token", visibility: "public" }
  };
}

const json = (value, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });

/**
 * Both services behind one fetch, answering the way their published API pages say they do. Every
 * request is written down so a test can say what was sent, and what never was.
 */
async function withServices(options, run) {
  const seen = { requests: [], records: [], statuses: [], uploads: [], forms: [], lookups: [] };
  const original = globalThis.fetch;
  let mediaPolls = 0;
  globalThis.fetch = async (url, init = {}) => {
    const address = new URL(String(url));
    seen.requests.push(`${init.method ?? "GET"} ${address.origin}${address.pathname}`);
    if (address.hostname === "pbs.twimg.com" || address.hostname === "video.twimg.com") {
      const size = options.media ? options.media(address) : 0;
      if (size === null) return new Response(null, { status: 404 });
      const type = address.hostname === "video.twimg.com" ? "video/mp4" : `image/${address.searchParams.get("format") === "png" ? "png" : "jpeg"}`;
      // The declared size is what a refusal has to act on; the body stays small on purpose.
      return new Response(new Uint8Array(8), { headers: { "content-type": type, "content-length": String(size) } });
    }
    switch (address.pathname) {
      case "/xrpc/com.atproto.server.createSession":
        return json({ accessJwt: "jwt", did: "did:plc:me" });
      case "/xrpc/com.atproto.identity.resolveHandle": {
        const handle = address.searchParams.get("handle");
        seen.lookups.push(handle);
        const did = options.handles?.[handle];
        return did ? json({ did }) : json({ error: "InvalidRequest" }, 400);
      }
      case "/xrpc/com.atproto.repo.uploadBlob":
        seen.uploads.push({ type: init.headers["content-type"], size: init.body.size });
        return json({ blob: { $type: "blob", ref: { $link: "cid" }, mimeType: init.headers["content-type"], size: 8 } });
      case "/xrpc/com.atproto.repo.createRecord":
        seen.records.push(JSON.parse(init.body).record);
        return json({ uri: `at://did:plc:me/app.bsky.feed.post/p${seen.records.length}`, cid: `c${seen.records.length}` });
      case "/api/v2/instance":
        return options.instance === undefined ? json({ error: "Not found" }, 404) : json(options.instance);
      case "/api/v2/media":
        seen.forms.push(init.body);
        return options.processing ? json({ id: "m1", url: null }, 202) : json({ id: "m1", url: "https://social.example/m1" });
      case "/api/v1/media/m1":
        mediaPolls += 1;
        if (options.processing === "fails") return json({ error: "Error processing" }, 422);
        return mediaPolls < options.processing ? json({ id: "m1", url: null }, 206) : json({ id: "m1", url: "https://social.example/m1" });
      case "/api/v1/statuses":
        seen.statuses.push({ ...JSON.parse(init.body), afterPolls: mediaPolls });
        return json({ id: `s${seen.statuses.length}`, url: `https://social.example/@me/${seen.statuses.length}` });
      default:
        throw new Error(`Unexpected request: ${address}`);
    }
  };
  try {
    return { result: await run(), seen };
  } finally {
    globalThis.fetch = original;
  }
}

/** What a Bluesky reader would see linked: the bytes each range covers, next to where it leads. */
function linked(record) {
  const bytes = new TextEncoder().encode(record.text);
  return (record.facets ?? []).map(({ index, features: [feature] }) => [
    new TextDecoder("utf-8", { fatal: true }).decode(bytes.slice(index.byteStart, index.byteEnd)),
    feature.$type.split("#")[1],
    feature.uri ?? feature.did ?? feature.tag
  ]);
}

async function toBluesky(text, options = {}, request = {}) {
  const { crosspost } = await crosspostModule();
  return withServices(options, () => crosspost(settings(), { text, target: "bluesky", ...request }));
}

async function toMastodon(text, options = {}, request = {}) {
  const { crosspost } = await crosspostModule();
  return withServices(options, () =>
    crosspost(settings(), { text, target: "mastodon", ...request }, { videoPollIntervalMs: 5 })
  );
}

test("links, mentions and hashtags on Bluesky cover exactly their own bytes, after emoji too", async () => {
  const { result, seen } = await toBluesky(
    `${FAMILY} Café 日本 @friend.example wrote https://example.com/a?b=1. (see example.org/x) #Vögel, #日本 $tsla`,
    { handles: { "friend.example": "did:plc:friend" } }
  );
  assert.equal(result.ok, true);
  assert.deepEqual(
    linked(seen.records[0]).sort(),
    [
      ["#Vögel", "tag", "Vögel"],
      ["#日本", "tag", "日本"],
      ["$tsla", "tag", "$TSLA"],
      ["@friend.example", "mention", "did:plc:friend"],
      ["example.org/x", "link", "https://example.org/x"],
      ["https://example.com/a?b=1", "link", "https://example.com/a?b=1"]
    ].sort()
  );
});

test("text that only looks like a link, a mention or a hashtag stays plain", async () => {
  const { result, seen } = await toBluesky(
    "@nasa wrote notes.md and main.py, mail me.net@example.com, #1 of 3, a#b, @gone.example, @odd.example and $5",
    { handles: { "odd.example": "javascript:alert(1)" } }
  );
  assert.equal(result.ok, true);
  assert.deepEqual(linked(seen.records[0]), []);
  // An X handle has no dot, so it can't be a Bluesky one and there's nothing to look up.
  assert.deepEqual(seen.lookups, ["gone.example", "odd.example"]);
  assert.ok(!("facets" in seen.records[0]));

  // Two sentences without the space between them aren't an address.
  for (const text of ["I can't believe it.No way", "Thanks.Me too", "oh yes.In time", "costs 3.50.No thanks", "I'm done.it’s over"]) {
    assert.deepEqual(linked((await toBluesky(text)).seen.records[0]), [], text);
  }
});

test("a hashtag on Bluesky ends where X ends it", async () => {
  const party = String.fromCodePoint(0x1f389);
  for (const [text, ...tags] of [
    ["今日は #映画。面白かった", "映画"],
    ["#映画、最高 でした", "映画"],
    ["#news,sport", "news"],
    ["#one,#two #three_3!", "one", "three_3"],
    [`#tag${party} yes`, "tag"],
    ["#2026goals and #100", "2026goals"],
    ["#हिन्दी में", "हिन्दी"],
    [`#1${String.fromCodePoint(0xfe0f, 0x20e3)} and #${String.fromCodePoint(0xfe0f, 0x20e3)}`]
  ]) {
    const { seen } = await toBluesky(text);
    assert.deepEqual(linked(seen.records[0]), tags.map((tag) => [`#${tag}`, "tag", tag]), text);
  }
});

test("a link on Bluesky ends where X ends it, next to Japanese text, quotes and brackets", async () => {
  const link = "https://example.com/a?b=1";
  for (const [text, shown, uri = shown] of [
    [`詳細は${link}です`, link],
    [`詳細は${link}。次の話`, link],
    [`「${link}」を見て`, link],
    [`"${link}" she wrote`, link],
    [`look ${link}!!`, link],
    [`(${link})(`, link],
    [`詳細はexample.org/xです`, "example.org/x", "https://example.org/x"],
    [`“example.org” it says`, "example.org", "https://example.org"],
    ["see https://en.wikipedia.org/wiki/Heron_(bird).", "https://en.wikipedia.org/wiki/Heron_(bird)"],
    ["(see https://en.wikipedia.org/wiki/Heron_(bird))", "https://en.wikipedia.org/wiki/Heron_(bird)"],
    ["https://fr.wikipedia.org/wiki/Hérons, oui", "https://fr.wikipedia.org/wiki/Hérons"],
    ["https://日本語.jp/aです", "https://日本語.jp/a"],
    ["смотри https://пример.рф/страница?а=б.", "https://пример.рф/страница?а=б"],
    ["https://президент.рф, да", "https://президент.рф"],
    ["见 https://example.中国/a。", "https://example.中国/a"],
    ["見て https://example.com.これは", "https://example.com"],
    ["https://example.comです", "https://example.com"],
    ["https://example.com:8080です", "https://example.com:8080"],
    ["https://example.com's homepage", "https://example.com"],
    ["https://example.com,which I like", "https://example.com"],
    ["https://example.com/page(via @bob)", "https://example.com/page"],
    ["_https://example.com_", "https://example.com"],
    ["http://10.0.0.1/a", "http://10.0.0.1/a"],
    ["https://example.com/?q=café au lait", "https://example.com/?q=café"]
  ]) {
    const { seen } = await toBluesky(text);
    assert.deepEqual(linked(seen.records[0]), [[shown, "link", uri]], text);
  }
  // Letters or an @ right before it make it part of something else.
  const { seen } = await toBluesky(
    "xhttps://example.com/a and @https://example.com/b, сайтexample.com, https://me:pw@example.com/c, https://me.pw@example.com/d or done.it's, example.com:me"
  );
  assert.deepEqual(linked(seen.records[0]), []);
});

test("a hashtag on Bluesky ends where a link begins", async () => {
  const link = "https://example.com/a";
  for (const text of [`見て #東京。${link}`, `#東京${link} です`, `${link} #東京${link}`]) {
    const { seen } = await toBluesky(text);
    const found = linked(seen.records[0]);
    assert.deepEqual(found.filter(([, kind]) => kind === "tag"), [["#東京", "tag", "東京"]], text);
    assert.ok(found.length > 1 && found.every(([shown, kind]) => kind === "tag" || shown === link), text);
  }
});

test("a link too long for one Bluesky post leads to its whole address whatever stands next to it", async () => {
  const long = `https://example.com/?q=${"a".repeat(400)}`;
  const shown = `${long.slice(0, 60)}…`;
  for (const [before, after] of [["", ""], ["詳細は", "です"], ["", "。次の話"], ["「", "」"], ['"', '" she wrote'], ["look ", "!!"], ["(", ")"]]) {
    const { seen } = await toBluesky(`${before}${long}${after}`);
    assert.deepEqual(seen.records.map((record) => record.text), [`${before}${shown}${after}`]);
    assert.deepEqual(linked(seen.records[0]), [[shown, "link", long]], `${before}…${after}`);
  }
  const bare = long.replace("https://", "");
  const typed = await toBluesky(`詳細は${bare}です`);
  assert.deepEqual(linked(typed.seen.records[0]), [[`${bare.slice(0, 60)}…`, "link", long]]);
  const { seen } = await toBluesky(`${long}です ${long}b。 ${long}`);
  assert.deepEqual(linked(seen.records[0]), [
    [shown, "link", long],
    [`${shown}2`, "link", `${long}b`],
    [shown, "link", long]
  ]);
});

test("a shortened link stays in one post with its ellipsis", async () => {
  const long = `https://example.com/?q=${"a".repeat(400)}`;
  const shown = `${long.slice(0, 60)}…`;
  for (const words of [238, 239, 240]) {
    const { seen } = await toBluesky(`${"あ".repeat(words)}${long}です`);
    const posts = seen.records.map(linked).filter((links) => links.length > 0);
    assert.deepEqual(posts, [[[shown, "link", long]]], `${words} characters before it`);
    assert.equal(seen.records.map((record) => record.text).join(""), `${"あ".repeat(words)}${shown}です`);
  }
});

test("a link is never cut in half between two posts", async () => {
  const link = `https://example.com/${"a".repeat(60)}`;
  const words = "word ".repeat(56);
  const { seen } = await toBluesky(`${words}${link} end`);
  assert.equal(seen.records.length, 2);
  assert.deepEqual(linked(seen.records[0]), []);
  assert.deepEqual(linked(seen.records[1]), [[link, "link", link]]);

  const bare = link.replace("https://", "");
  const typed = await toBluesky(`${"あ".repeat(290)}${bare}`);
  assert.deepEqual(typed.seen.records.map(linked), [[], [[bare, "link", link]]]);
  // Mastodon makes no link of it, so it costs its own length there and not a link's 23.
  const { seen: mastodon } = await toMastodon(`${"あ".repeat(440)}${bare}`);
  assert.deepEqual(mastodon.statuses.map((status) => status.status), ["あ".repeat(440), bare]);
});

test("a link longer than a whole Bluesky post is shown short and still leads to the full address", async () => {
  const first = `https://example.com/${"a".repeat(400)}?id=1`;
  const second = `https://example.com/${"a".repeat(400)}?id=2`;
  const { seen } = await toBluesky(`Read ${first} and ${second}`);
  assert.equal(seen.records.length, 1);
  assert.deepEqual(linked(seen.records[0]).map(([, , uri]) => uri), [first, second]);
  assert.ok(Array.from(seen.records[0].text).length <= 300);
});

test("a Bluesky post stays under 3,000 bytes as well as 300 characters", async () => {
  const { seen } = await toBluesky(FAMILY.repeat(200));
  const sizes = seen.records.map((record) => new TextEncoder().encode(record.text).length);
  assert.ok(sizes.length > 1 && sizes.every((size) => size <= 3_000), `got ${sizes}`);
  assert.equal(seen.records.map((record) => record.text).join(""), FAMILY.repeat(200));
});

test("a photo's description goes along to both services", async () => {
  const attachment = { url: PHOTO, filename: "a.png", kind: "photo", altText: "A heron on a pier" };
  const bluesky = await toBluesky("Look", { media: () => 8 }, { attachment });
  assert.equal(bluesky.seen.records[0].embed.images[0].alt, "A heron on a pier");

  const mastodon = await toMastodon("Look", { media: () => 8 }, { attachment });
  assert.equal(mastodon.seen.forms[0].get("description"), "A heron on a pier");

  const short = await toMastodon(
    "Look",
    { media: () => 8, instance: { configuration: { media_attachments: { description_limit: 7 } } } },
    { attachment }
  );
  assert.equal(short.seen.forms[0].get("description"), "A heron");

  const undescribed = { url: PHOTO, filename: "a.png", kind: "photo" };
  const plain = await toMastodon("Look", { media: () => 8 }, { attachment: undescribed });
  assert.equal(plain.seen.forms[0].has("description"), false);
});

test("a photo over Bluesky's limit is swapped for the largest of X's smaller copies that fits", async () => {
  const sizes = { orig: 5 * MEGABYTE, "4096x4096": 2 * MEGABYTE + 1, large: 2 * MEGABYTE, medium: 1 };
  const asked = [];
  const { result, seen } = await toBluesky(
    "Look",
    {
      media: (address) => {
        asked.push(address.searchParams.get("name"));
        return sizes[address.searchParams.get("name")];
      }
    },
    { attachment: { url: PHOTO, filename: "a.png", kind: "photo" } }
  );
  assert.equal(result.ok, true);
  assert.deepEqual(asked, ["orig", "4096x4096", "large"]);
  assert.deepEqual(seen.uploads, [{ type: "image/jpeg", size: 8 }]);
});

test("a photo with no copy small enough is refused before any upload, naming the limit", async () => {
  const { result, seen } = await toBluesky(
    "Look",
    { media: (address) => (address.searchParams.get("name") === "large" ? null : 3 * MEGABYTE) },
    { attachment: { url: PHOTO, filename: "a.png", kind: "photo" } }
  );
  assert.equal(result.ok, false);
  assert.match(result.error, /exceeds the 2 MB limit/);
  assert.deepEqual([seen.uploads.length, seen.records.length], [0, 0]);

  const { explainServiceError } = await importSourceModule("src/features/integrations/service-error.ts");
  assert.match(explainServiceError((text) => text, result.error), /over the 2 MB limit/);
  assert.match(explainServiceError((text) => text, "Media attachment exceeds the 16.8 MB limit"), /over the 16\.8 MB limit/);
});

test("Mastodon's own limits decide where a post is split and what it can carry", async () => {
  const instance = {
    configuration: {
      statuses: { max_characters: 11_000, characters_reserved_per_url: 23 },
      media_attachments: { image_size_limit: 16_777_216, video_size_limit: 103_809_024 }
    }
  };
  const long = "word ".repeat(2_000).trim();
  assert.deepEqual((await toMastodon(long, { instance })).seen.statuses.map(({ status }) => status), [long]);

  const attachment = { url: "https://video.twimg.com/a.mp4", filename: "a.mp4", kind: "video" };
  const fits = await toMastodon("Look", { instance, media: () => 103_809_024 }, { attachment });
  assert.equal(fits.result.ok, true);
  const over = await toMastodon("Look", { instance, media: () => 103_809_025 }, { attachment });
  assert.match(over.result.error, /exceeds the 99 MB limit/);
  assert.deepEqual([over.seen.forms.length, over.seen.statuses.length], [0, 0]);
});

test("a Mastodon server that doesn't say, or answers nonsense, gets the usual 500 characters", async () => {
  const long = "word ".repeat(150).trim();
  const nonsense = { configuration: { statuses: { max_characters: -1, characters_reserved_per_url: "x" } } };
  for (const instance of [undefined, nonsense, null, { configuration: { statuses: { max_characters: 1e99 } } }]) {
    const { result, seen } = await toMastodon(long, { instance });
    assert.equal(result.posts, 2);
    assert.ok(seen.statuses.every(({ status }) => status.length <= 500));
  }
});

test("every link costs what Mastodon charges for it, long or short", async () => {
  const instance = { configuration: { statuses: { max_characters: 100, characters_reserved_per_url: 23 } } };
  // 60 characters of text and one 23-character charge: well inside 100, whatever the link's length.
  const long = `${"a".repeat(59)} https://example.com/${"b".repeat(300)}`;
  assert.equal((await toMastodon(long, { instance })).seen.statuses.length, 1);
  // Eight links of 13 characters look like 111 and cost 191.
  const short = Array.from({ length: 8 }, (_, index) => `https://a.co/${index}`).join(" ");
  const { seen } = await toMastodon(short, { instance });
  assert.deepEqual(seen.statuses.map(({ status }) => status.split(" ").length), [4, 4]);
});

test("a video Mastodon is still processing is waited for before the post goes out", async () => {
  const attachment = { url: "https://video.twimg.com/a.mp4", filename: "a.mp4", kind: "video" };
  const { result, seen } = await toMastodon("Look", { processing: 3, media: () => 8 }, { attachment });
  assert.equal(result.ok, true);
  assert.deepEqual(seen.statuses[0].media_ids, ["m1"]);
  assert.equal(seen.statuses[0].afterPolls, 3);

  const failed = await toMastodon("Look", { processing: "fails", media: () => 8 }, { attachment });
  assert.equal(failed.result.ok, false);
  assert.equal(failed.seen.statuses.length, 0, "a post without the video it was meant to carry must not go out");
});

test("a turned-off connection asks the server nothing", async () => {
  const { crosspost } = await crosspostModule();
  const off = settings();
  off.mastodon.enabled = false;
  const { result, seen } = await withServices({}, () => crosspost(off, { text: "Hi", target: "mastodon" }));
  assert.equal(result.ok, false);
  assert.deepEqual(seen.requests, []);
});

test("X's stand-in for a missing description isn't kept as one, in any language", async () => {
  const { describedAlt } = await importSourceModule("src/features/media/alt-text.ts");
  for (const placeholder of ["Image", " image ", "Imagen", "Bild", "画像", "이미지", "图像", "الصورة", "תמונה", "Embedded video", "", null, undefined]) {
    assert.equal(describedAlt(placeholder), "", String(placeholder));
  }
  assert.equal(describedAlt("  Image of a heron  "), "Image of a heron");
});

test("the last download keeps the photo's description, and an older entry without one still works", async () => {
  const { rememberLastDownload, getLastDownload, LAST_DOWNLOAD_KEY } = await importSourceModule(
    "src/features/media/last-download.ts"
  );
  const values = new Map();
  const storage = {
    async get(key, fallback) { return values.has(key) ? structuredClone(values.get(key)) : fallback; },
    async set(key, value) { values.set(key, structuredClone(value)); }
  };
  await rememberLastDownload(storage, { url: PHOTO, filename: "a.png", kind: "photo", altText: "A heron" });
  assert.equal((await getLastDownload(storage)).altText, "A heron");
  const { altText: _, ...older } = values.get(LAST_DOWNLOAD_KEY);
  values.set(LAST_DOWNLOAD_KEY, older);
  assert.equal((await getLastDownload(storage)).url, PHOTO);
  values.set(LAST_DOWNLOAD_KEY, { ...older, altText: 7 });
  assert.equal(await getLastDownload(storage), null);
});
