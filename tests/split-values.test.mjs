import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { importSourceEntry } from "./helpers/source-import.mjs";

/**
 * The captured posts are one value to every caller and many small ones in storage. These drive the
 * real gateway, message client and capture store over a map, and count or cut off what crosses.
 */
const api = await importSourceEntry([
  "src/platform/durable-storage.ts",
  "src/platform/storage.ts",
  "src/platform/profile.ts",
  "src/extension/durable-storage-api.ts",
  "src/features/export/jobs.ts"
]);

const KEY = "aviary.export.checkpoints.v1";
const INDEX = "aviary.export.checkpoints.index.v1";
const MEBIBYTE = 1024 * 1024;

const savedGlobals = new Map();
afterEach(() => {
  for (const [name, descriptor] of savedGlobals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  }
  savedGlobals.clear();
  api.setStorageErrorSink(undefined);
});

function setGlobal(name, value) {
  if (!savedGlobals.has(name)) savedGlobals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}

class MemoryBackend {
  records = new Map();
  meta = undefined;
  /** How many more writes work before everything stops, as when a browser is closed. */
  writesLeft = Infinity;
  /** Keys that fail while the rest of the store works. */
  broken = new Set();
  /** Runs after each write, and before a read of the key it names. */
  afterWrite = undefined;
  beforeRead = undefined;

  constructor(records = []) {
    for (const [key, value] of records) this.records.set(key, { value: structuredClone(value) });
  }
  #awake() {
    if (this.writesLeft < 0) throw new Error("The browser was closed.");
  }
  async #write(key, record) {
    this.#awake();
    this.writesLeft -= 1;
    this.#awake();
    this.records.set(key, record);
    await this.afterWrite?.(key);
  }
  async read(key) {
    this.#awake();
    await this.beforeRead?.(key);
    if (this.broken.has(key)) throw new Error("The value could not be read.");
    const record = this.records.get(key);
    if (!record) return { found: false, removed: false };
    return record.removed
      ? { found: true, removed: true }
      : { found: true, removed: false, value: structuredClone(record.value) };
  }
  async get(key) {
    const record = await this.read(key);
    return record.found && !record.removed ? record.value : undefined;
  }
  put(key, value) { return this.#write(key, { value: structuredClone(value) }); }
  remove(key) { return this.#write(key, { value: null, removed: true }); }
  async getMeta() { this.#awake(); return this.meta; }
  async putMany(entries, meta) {
    this.#awake();
    for (const [key, value] of entries) this.records.set(key, { value: structuredClone(value) });
    this.meta = meta;
    return [];
  }
  async stagePendingWrite() { this.#awake(); }
  async commitPendingWrite() { this.#awake(); throw new Error("Not used here."); }
  async estimate() { this.#awake(); return {}; }
  async measure() {
    const collections = [...this.records]
      .map(([key, record]) => ({ key, bytes: JSON.stringify(record.value).length, records: 1 }));
    return { totalBytes: collections.reduce((total, entry) => total + entry.bytes, 0), collections, usageDetails: null };
  }
  /** Keys under the capture store that still hold anything. */
  held() {
    return [...this.records]
      .filter(([key, record]) => key.startsWith("aviary.export.checkpoints") && !record.removed)
      .map(([key]) => key)
      .sort();
  }
}

/** A gateway as one page load has it. When the browser closes, its other storage goes too. */
function open(backend) {
  const legacy = new Map();
  const awake = () => {
    if (backend.writesLeft < 0) throw new Error("The browser was closed.");
  };
  return api.createDurableStorageGateway({
    async get(key, fallback) { return legacy.has(key) ? structuredClone(legacy.get(key)) : fallback; },
    async set(key, value) { awake(); legacy.set(key, structuredClone(value)); },
    async remove(key) { awake(); legacy.delete(key); },
    async keys() { return [...legacy.keys()]; }
  }, { backend, retryDelaysMs: [], recoverAfterMs: 0 });
}

const post = (number, text = "A captured post with about as much text as people tend to write. ".repeat(3)) => ({
  tweetId: String(190_000_000_000_000 + number),
  handle: `account${number % 400}`,
  displayName: `Account ${number % 400}`,
  text,
  capturedAt: "2026-12-01T12:00:00.000Z",
  surface: "home",
  media: [],
  permalink: `https://x.com/account${number % 400}/status/${190_000_000_000_000 + number}`,
  language: "en"
});

const job = (jobId, recordCount) => ({
  jobId,
  startedAt: "2026-12-01T12:00:00.000Z",
  surface: "home",
  recordCount,
  done: false,
  formats: ["json"],
  preserveRawPayloads: false,
  status: "queued",
  progress: { completed: recordCount, total: null },
  updatedAt: "2026-12-01T12:00:00.000Z",
  resumeOnBoot: false
});

/** Posts long enough that a few dozen fill several parts. */
const long = (number) => post(number, `${number} `.padEnd(10_000, "long "));
const library = (counts, make = long) => ({
  jobs: Object.fromEntries(Object.entries(counts).map(([id, count]) => [id, job(id, count)])),
  records: Object.fromEntries(Object.entries(counts).map(([id, count], place) =>
    [id, Array.from({ length: count }, (_, number) => make(place * 1_000_000 + number))]))
});

const ids = (value, name) => value.records[name].map((record) => record.tweetId);

test("saving one post in a library of 50,000 sends well under a megabyte", async () => {
  const backend = new MemoryBackend([[KEY, library({ capture: 50_000 }, post)]]);
  let sent = [];
  let received = 0;
  const client = new api.ExtensionDurableStorageBackend(async (message) => {
    sent.push(Buffer.byteLength(JSON.stringify(message)));
    const answer = await api.handleDurableStorageRequest(message, backend);
    received += Buffer.byteLength(JSON.stringify(answer) ?? "");
    return answer;
  });
  const store = new api.CheckpointStore(open(client));
  await store.load();
  assert.equal(await store.append("capture", [post(50_000)]), 50_001);
  assert.ok(Math.max(...sent) < MEBIBYTE, `moving the library over sent ${Math.max(...sent)} bytes in one message`);
  assert.ok(!backend.held().includes(KEY), "the old single value is gone once its posts are in parts");

  for (const number of [50_001, 50_002]) {
    sent = [];
    received = 0;
    await store.append("capture", [post(number)]);
    const total = sent.reduce((sum, bytes) => sum + bytes, 0);
    assert.ok(total < MEBIBYTE, `one more post sent ${total} bytes`);
    assert.ok(received < MEBIBYTE, `one more post read back ${received} bytes`);
  }

  const again = new api.CheckpointStore(open(client));
  await again.load();
  assert.equal(again.records("capture").length, 50_003);
  assert.equal(again.records("capture").at(-1).tweetId, post(50_002).tweetId);
  assert.deepEqual(again.records("capture")[31_234], post(31_234));
});

test("a userscript manager takes a library larger than one value may be, and small saves after", async () => {
  const manager = new Map();
  let written = 0;
  setGlobal("chrome", undefined);
  setGlobal("GM_getValue", (key, fallback) => manager.has(key) ? structuredClone(manager.get(key)) : fallback);
  setGlobal("GM_setValue", (key, value) => {
    if (key.startsWith("aviary.export.") || key.startsWith("aviary.fence.")) written += Buffer.byteLength(JSON.stringify(value));
    manager.set(key, structuredClone(value));
  });
  setGlobal("GM_deleteValue", (key) => { manager.delete(key); });
  setGlobal("GM_listValues", () => [...manager.keys()]);
  const gateway = () => api.createDurableStorageGateway(
    api.createStorageGateway("aviary", { mode: "userscript", userscriptValueLimitBytes: 1_500_000 }),
    { backend: null, legacyBackend: "userscript-manager" }
  );

  const store = new api.CheckpointStore(gateway());
  await store.start("capture", "home", ["json"], false);
  await store.append("capture", Array.from({ length: 8_000 }, (_, number) => post(number)));
  written = 0;
  await store.append("capture", [post(8_000)]);
  assert.ok(written < MEBIBYTE, `one more post wrote ${written} bytes`);

  const again = new api.CheckpointStore(gateway());
  await again.load();
  assert.equal(again.records("capture").length, 8_001);
});

const CHANGES = {
  "a post is added": (value) => {
    value.records.first = [...value.records.first, long(900)];
    value.jobs.first = { ...value.jobs.first, recordCount: value.records.first.length };
    return value;
  },
  "enough posts for new parts are added": (value) => {
    value.records.first = [...value.records.first, ...Array.from({ length: 30 }, (_, number) => long(900 + number))];
    return value;
  },
  "a post in the middle changes": (value) => {
    value.records.first = value.records.first.map((record, place) =>
      place === 17 ? { ...record, lastSeenUnavailableAt: "2026-12-02T00:00:00.000Z" } : record);
    return value;
  },
  "the oldest posts are dropped": (value) => {
    value.records.first = value.records.first.slice(15);
    return value;
  },
  "a job is deleted": (value) => {
    delete value.jobs.first;
    delete value.records.first;
    return value;
  }
};

for (const [name, change] of Object.entries(CHANGES)) {
  for (const start of ["one whole value", "parts"]) {
    test(`stopping at any write while ${name} leaves the old or the new library (from ${start})`, async () => {
      const before = library({ first: 40, second: 14 });
      const after = change(structuredClone(before));
      const seed = new MemoryBackend([[KEY, before]]);
      if (start === "parts") {
        const gateway = open(seed);
        await gateway.set(KEY, await gateway.get(KEY, null));
        assert.ok(!seed.held().includes(KEY) && seed.held().includes(INDEX));
      }

      let stops = 0;
      let kept = 0;
      for (let writes = 0; ; writes += 1) {
        const backend = new MemoryBackend();
        backend.records = new Map(seed.records);
        backend.writesLeft = writes;
        const gateway = open(backend);
        let finished = true;
        try {
          await gateway.set(KEY, change(await gateway.get(KEY, null)));
        } catch {
          finished = false;
        }
        backend.writesLeft = Infinity;

        const next = open(backend);
        const { value, ok } = await next.read(KEY, null);
        assert.equal(ok, true);
        const old = JSON.stringify(value) === JSON.stringify(before);
        if (finished || !old) assert.deepEqual(value, after, `after ${writes} writes`);
        kept += old ? 1 : 0;

        // The next save goes through and clears away whatever the stopped one left.
        await next.set(KEY, { ...value, jobs: { ...value.jobs, later: job("later", 0) } });
        const settled = open(backend);
        assert.deepEqual((await settled.get(KEY, null)).records, value.records);
        await settled.remove(KEY);
        assert.deepEqual(backend.held(), [], `${writes} writes: nothing may be left once the library is deleted`);
        if (finished) break;
        stops += 1;
      }
      assert.ok(stops >= (start === "parts" ? 1 : 6), `only ${stops} stops were tried`);
      assert.ok(kept >= 1, "a stop before the end keeps the old library");
    });
  }
}

test("deleting the library is finished later when it was stopped halfway", async () => {
  const seed = new MemoryBackend([[KEY, library({ first: 40 })]]);
  const first = open(seed);
  await first.set(KEY, await first.get(KEY, null));
  for (let writes = 0; ; writes += 1) {
    const backend = new MemoryBackend();
    backend.records = new Map(seed.records);
    backend.writesLeft = writes;
    const finished = await open(backend).remove(KEY).then(() => true, () => false);
    backend.writesLeft = Infinity;
    await open(backend).remove(KEY);
    assert.deepEqual(backend.held(), [], `after ${writes} writes`);
    assert.equal(await open(backend).get(KEY, "nothing"), "nothing");
    if (finished) break;
  }
});

test("a tab reading during a save sees the old or the new library, never a mix", async () => {
  const before = library({ first: 40 });
  const backend = new MemoryBackend([[KEY, before]]);
  const writer = open(backend);
  const after = change(await writer.get(KEY, null));
  function change(value) {
    return { ...value, records: { first: [long(777), ...value.records.first.slice(20)] } };
  }
  const views = new Set();
  let looking = false;
  backend.afterWrite = async () => {
    if (looking) return;
    looking = true;
    const { value, ok } = await open(backend).read(KEY, null);
    looking = false;
    assert.equal(ok, true);
    const seen = JSON.stringify(value);
    assert.ok([before, after].some((expected) => JSON.stringify(expected) === seen), "a reader saw a mix");
    views.add(seen);
  };
  await writer.set(KEY, after);
  assert.equal(views.size, 2);

  // And a save that finishes between a reader's index and its parts sends the reader back.
  backend.afterWrite = undefined;
  let done = false;
  backend.beforeRead = async (key) => {
    if (done || !key.includes(".part")) return;
    done = true;
    await writer.set(KEY, { ...after, records: { first: after.records.first.slice(5) } });
  };
  const { value, ok } = await open(backend).read(KEY, null);
  assert.equal(done, true);
  assert.equal(ok, true);
  assert.equal(value.records.first.length, after.records.first.length - 5);
});

test("a tab reading while an old library is moved into parts sees the old or the new one", async () => {
  const before = library({ kept: 2, cleared: 2 });
  const after = { jobs: { kept: before.jobs.kept }, records: { kept: [...before.records.kept, long(777)] } };
  const views = new Set();
  // The whole save runs after one of the reader's own reads, a later one each time.
  for (let nth = 0; ; nth += 1) {
    const backend = new MemoryBackend([[KEY, before]]);
    const writer = open(backend);
    let reads = -Infinity;
    let saved = false;
    const reader = open(new Proxy(backend, {
      get(target, name) {
        const member = Reflect.get(target, name, target);
        if (name !== "read") return typeof member === "function" ? member.bind(target) : member;
        return async (key) => {
          const record = await target.read(key);
          if (key.startsWith("aviary.export.checkpoints") && reads++ === nth) {
            saved = true;
            await writer.set(KEY, after);
          }
          return record;
        };
      }
    }));
    // Both have to be up and running first, because a starting tab makes the others wait.
    await reader.initialize();
    await writer.initialize();
    reads = 0;
    const { value, ok } = await reader.read(KEY, null);
    if (!saved) break;
    assert.equal(ok, true);
    const seen = JSON.stringify(value);
    assert.ok([before, after].some((expected) => JSON.stringify(expected) === seen), `a mix after read ${nth}: ${seen.slice(0, 300)}`);
    views.add(seen);
  }
  assert.equal(views.size, 2);
});

test("a tab that slept through its turn can't remove parts a newer save still uses", async () => {
  const backend = new MemoryBackend([[KEY, library({ first: 40 })]]);
  const sleeper = open(backend);
  await sleeper.set(KEY, await sleeper.get(KEY, null));
  const newer = structuredClone(backend.records.get(INDEX).value);
  const parts = backend.held();
  const given = await sleeper.get(KEY, null);
  // The newer save outranks the sleeper's, so its index is what storage answers with.
  let written = 0;
  backend.afterWrite = (key) => {
    if (key === INDEX && (written += 1) === 2) backend.records.set(INDEX, { value: { ...newer, revision: "newer" } });
  };
  await assert.rejects(
    () => sleeper.set(KEY, { ...given, records: { first: given.records.first.slice(20) } }),
    (error) => error.code === "storage-fence-lost"
  );
  backend.afterWrite = undefined;
  assert.ok(parts.every((key) => backend.held().includes(key)), "every part the newer save names is still there");
  assert.equal((await open(backend).get(KEY, null)).records.first.length, 40);
});

test("a part that can't be read stops saves, and one that is gone doesn't take the rest with it", async () => {
  const backend = new MemoryBackend([[KEY, library({ first: 40 })]]);
  const gateway = open(backend);
  await gateway.set(KEY, await gateway.get(KEY, null));
  const part = backend.held().find((key) => key.includes(".part1."));
  const lost = backend.records.get(part).value.items.map((record) => record.tweetId);

  backend.broken.add(part);
  const during = new api.CheckpointStore(open(backend));
  await assert.rejects(() => during.load(), /couldn't be read/);
  const direct = open(backend);
  assert.equal((await direct.read(KEY, null)).ok, false);
  const held = structuredClone([...backend.records]);
  await assert.rejects(() => direct.set(KEY, { jobs: {}, records: {} }), /couldn't be read/);
  assert.deepEqual([...backend.records], held, "nothing was written over it");
  backend.broken.clear();

  const reported = [];
  api.setStorageErrorSink((key, error) => reported.push([key, error.message]));
  backend.records.delete(part);
  const left = await open(backend).read(KEY, null);
  assert.equal(left.ok, true);
  assert.equal(left.value.records.first.length, 40 - lost.length);
  assert.ok(ids(left.value, "first").every((id) => !lost.includes(id)));
  assert.deepEqual(reported, [[KEY, "1 of 4 saved parts are missing."]]);
});

test("posts an older release saves beside the parts are added, not swapped in", async () => {
  const backend = new MemoryBackend([[KEY, library({ first: 20 })]]);
  const gateway = open(backend);
  await gateway.set(KEY, await gateway.get(KEY, null));
  // A tab opened before the update still writes the whole value to the old key.
  await backend.put(KEY, { jobs: { first: job("first", 1), other: job("other", 1) }, records: { first: [long(3), long(500)], other: [long(501)] } });

  const store = new api.CheckpointStore(open(backend));
  await store.load();
  assert.equal(store.records("first").length, 21);
  assert.equal(store.records("other").length, 1);
  await store.append("first", [long(502)]);
  assert.ok(!backend.held().includes(KEY));
  assert.equal((await open(backend).get(KEY, null)).records.first.length, 22);
});

test("callers can't change a saved post by editing what they were given", async () => {
  const backend = new MemoryBackend();
  const gateway = open(backend);
  const mine = library({ first: 3 });
  await gateway.set(KEY, mine);
  mine.records.first[0].text = "edited after the save";
  const given = await gateway.get(KEY, null);
  assert.notEqual(given.records.first[0].text, "edited after the save");
  assert.throws(() => { given.records.first[0].text = "edited in place"; }, TypeError);
  given.records.first.push(long(9));
  given.jobs.first.status = "failed";
  assert.equal((await gateway.get(KEY, null)).records.first.length, 3);
  assert.equal((await gateway.get(KEY, null)).jobs.first.status, "queued");
});

test("a post marked as gone is saved that way, also while it waits to be saved", async () => {
  const backend = new MemoryBackend([[KEY, library({ first: 20 })]]);
  const gateway = open(backend);
  const store = new api.CheckpointStore(gateway);
  await store.load();
  const seen = "2026-12-03T00:00:00.000Z";
  assert.equal(await store.markUnavailable(long(4).tweetId, seen), 1);
  store.syncUnavailable(long(5).tweetId, seen);
  assert.equal(store.records("first")[5].lastSeenUnavailableAt, seen);
  assert.equal((await gateway.get(KEY, null)).records.first[4].lastSeenUnavailableAt, seen);
  assert.equal(await store.clearUnavailable(long(4).tweetId), 1);
  assert.equal((await gateway.get(KEY, null)).records.first[4].lastSeenUnavailableAt, null);

  backend.broken.add(INDEX);
  await assert.rejects(() => store.append("first", [long(600)]));
  store.syncUnavailable(long(600).tweetId, seen);
  backend.broken.clear();
  await store.append("first", [long(601)]);
  const saved = (await open(backend).get(KEY, null)).records.first;
  assert.equal(saved.length, 22);
  assert.equal(saved[20].lastSeenUnavailableAt, seen);
});

test("each profile keeps its own parts, and they count as one collection", async () => {
  const backend = new MemoryBackend();
  const base = open(backend);
  const reader = api.createProfileStorageGateway(base, "reader");
  const other = api.createProfileStorageGateway(base, "other");
  await reader.set(KEY, library({ first: 40 }));
  await other.set(KEY, library({ first: 2 }));
  assert.equal((await reader.get(KEY, null)).records.first.length, 40);
  assert.equal((await other.get(KEY, null)).records.first.length, 2);
  const { collections } = await reader.measureCollections();
  assert.deepEqual(collections.map((entry) => entry.key), [KEY]);
  assert.ok(collections[0].bytes > 400_000);
  await other.remove(KEY);
  assert.equal((await reader.get(KEY, null)).records.first.length, 40);
});

test("150,000 posts in one job can be added and gathered", async () => {
  const store = new api.CheckpointStore(open(new MemoryBackend()));
  await store.start("archive", "archive", ["json"], false);
  await store.append("archive", Array.from({ length: 150_000 }, (_, number) => post(number, `Post ${number}`)));
  const all = store.allRecords();
  assert.equal(all.length, 150_000);
  assert.equal(all.at(-1).text, "Post 149999");
});
