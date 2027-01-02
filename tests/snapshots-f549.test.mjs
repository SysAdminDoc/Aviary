import assert from "node:assert/strict";
import { test } from "node:test";
import { importSourceModule } from "./helpers/source-import.mjs";

const { extractUserIds } = await importSourceModule("src/platform/relationships.ts");
const { SnapshotStore, diffSnapshots, SNAPSHOTS_KEY } = await importSourceModule("src/features/library/snapshots.ts");
const { buildMarkdownReport } = await importSourceModule("src/features/library/reports.ts");
const { createLibraryBackup, restoreLibraryBackup } = await importSourceModule("src/features/core/library-backup.ts");

function memoryStorage() {
  const data = new Map();
  return {
    async get(key, fallback) {
      return data.has(key) ? structuredClone(data.get(key)) : fallback;
    },
    async set(key, value) {
      data.set(key, structuredClone(value));
    },
    async remove(key) {
      data.delete(key);
    },
    dump() {
      return data;
    }
  };
}

test("F549: extractUserIds preserves 19-digit 64-bit Snowflakes as digit-only strings without Number truncation", () => {
  const snowflake19 = "1844674407370955161"; // > Number.MAX_SAFE_INTEGER (9007199254740991)
  const payload = {
    body: JSON.stringify({
      data: {
        user: {
          result: {
            timeline: {
              instructions: [
                {
                  entries: [
                    {
                      content: {
                        itemContent: {
                          user_results: {
                            result: {
                              rest_id: snowflake19,
                              core: { screen_name: "AliceNew" }
                            }
                          }
                        }
                      }
                    },
                    {
                      content: {
                        itemContent: {
                          user_results: {
                            result: {
                              rest_id: "not-a-number",
                              legacy: { screen_name: "BadId" }
                            }
                          }
                        }
                      }
                    },
                    {
                      content: {
                        itemContent: {
                          user_results: {
                            result: {
                              id_str: "9876543210987654321",
                              legacy: { screen_name: "LegacyUser" }
                            }
                          }
                        }
                      }
                    }
                  ]
                }
              ]
            }
          }
        }
      }
    })
  };

  const pairs = extractUserIds(payload);
  const map = new Map(pairs);
  assert.equal(map.get("alicenew"), snowflake19);
  assert.equal(map.get("legacyuser"), "9876543210987654321");
  assert.equal(map.has("badid"), false, "non-digit IDs must be rejected");
});

test("F549: diffSnapshots and Markdown reports distinguish handle renames and recycled handles from unfollows and handle mixed legacy diffs", () => {
  const earlier = {
    kind: "followers",
    handle: "owner",
    capturedAt: "2027-01-01T10:00:00.000Z",
    source: "dom",
    coverage: { rows: 4, reachedEnd: true },
    accounts: ["kept", "oldname", "recycled", "unfollowed"],
    accountIds: {
      kept: "1000000000000000001",
      oldname: "1844674407370955161",
      recycled: "2000000000000000002",
      unfollowed: "3000000000000000003"
    }
  };
  const later = {
    kind: "followers",
    handle: "owner",
    capturedAt: "2027-01-02T10:00:00.000Z",
    source: "dom",
    coverage: { rows: 4, reachedEnd: true },
    accounts: ["kept", "newname", "recycled", "joined"],
    accountIds: {
      kept: "1000000000000000001",
      newname: "1844674407370955161",
      recycled: "9000000000000000009",
      joined: "4000000000000000004"
    }
  };

  const diff = diffSnapshots(earlier, later);
  assert.deepEqual(diff.renamed, [
    { userId: "1844674407370955161", oldHandle: "oldname", newHandle: "newname" }
  ]);
  assert.deepEqual(diff.recycled, [
    { handle: "recycled", earlierUserId: "2000000000000000002", laterUserId: "9000000000000000009" }
  ]);
  assert.deepEqual(diff.onlyEarlier, ["unfollowed"], "renamed account must not be reported as unfollowed");
  assert.deepEqual(diff.onlyLater, ["joined"], "renamed account must not be reported as a new follow");
  assert.equal(diff.inBoth, 1);
  assert.equal(diff.partial, false);

  const md = buildMarkdownReport({ audit: [], snapshots: { latest: later, diff } });
  assert.match(md, /Renamed accounts \(1\): @oldname -> @newname/);
  assert.match(md, /Recycled handles \(1\): @recycled/);

  // Mixed legacy (no accountIds) vs new (with accountIds) degrades gracefully with empty renamed/recycled.
  const legacy = {
    kind: "followers",
    handle: "owner",
    capturedAt: "2026-12-01T10:00:00.000Z",
    source: "archive",
    accounts: ["kept", "oldname"]
  };
  const mixed = diffSnapshots(legacy, later);
  assert.deepEqual(mixed.renamed, []);
  assert.deepEqual(mixed.recycled, []);
  assert.equal(mixed.inBoth, 1);
  assert.deepEqual(mixed.onlyEarlier, ["oldname"]);
  assert.deepEqual(mixed.onlyLater, ["joined", "newname", "recycled"]);
});

test("F549: SnapshotStore accountIds preserve 19-digit IDs and round-trip through library backup and restore", async () => {
  const storage = memoryStorage();
  const store = new SnapshotStore(storage);
  await store.record({
    kind: "following",
    handle: "owner",
    source: "dom",
    coverage: { rows: 2, reachedEnd: true },
    accounts: ["alice", "bob"],
    accountIds: {
      alice: "1844674407370955161",
      bob: "9007199254740993123",
      ignored_missing: "123456789"
    }
  });

  const saved = store.list("following", "owner")[0];
  assert.deepEqual(saved.accountIds, {
    alice: "1844674407370955161",
    bob: "9007199254740993123"
  });

  const { artifact } = await createLibraryBackup(storage, { appVersion: "1.56.1" });
  const targetStorage = memoryStorage();
  await restoreLibraryBackup(targetStorage, artifact.data);

  const restoredRaw = await targetStorage.get(SNAPSHOTS_KEY, { entries: [] });
  assert.equal(restoredRaw.entries.length, 1);
  assert.deepEqual(restoredRaw.entries[0].accountIds, {
    alice: "1844674407370955161",
    bob: "9007199254740993123"
  });
});
