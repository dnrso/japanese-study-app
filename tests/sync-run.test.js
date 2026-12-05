// Drives runSnapshotSync() (the pull-merge-push sequence behind syncNow) against
// the storage adapter with fake pull/push functions. The point is the
// ordering guarantee: local rows are read AFTER the pull finishes, inside the
// storage transaction, so a write made while the pull was in flight survives.
import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import { createIdbStorage } from "@nihongo-study/storage-idb";
import { mergeBackupData } from "../packages/core/src/index.js";
import { runSnapshotSync, snapshotsEquivalent } from "../packages/sync/src/syncRun.js";
import {
  SNAPSHOT_CONFLICT_CODE,
  createSnapshotConflictError,
  nextSnapshotUpdatedAt,
  pushSnapshot
} from "../packages/sync/src/snapshot.js";

const mergeSnapshots = (local, remote) => mergeBackupData(local, remote);

function unique(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function deferred() {
  let resolve;
  const promise = new Promise(next => {
    resolve = next;
  });
  return { promise, resolve };
}

function item(fields) {
  return { kind: "word", reading: "", ...fields };
}

const adapters = [
  {
    name: "storage-idb",
    async create() {
      const store = createIdbStorage({ dbName: unique("sync-run-idb") });
      await store.initDatabase();
      return store;
    }
  }
];

for (const adapter of adapters) {
  describe(`runSnapshotSync: ${adapter.name}`, () => {
    it("merges a local write made while the pull was in flight instead of overwriting it", async () => {
      const store = await adapter.create();
      await store.upsertItem(item({ id: "item-a", title: "あ", meaning: "A" }));

      const pulling = deferred();
      const pull = vi.fn(() => pulling.promise);
      const push = vi.fn().mockResolvedValue(undefined);
      const running = runSnapshotSync({ storage: store, mergeSnapshots, pull, push });

      await vi.waitFor(() => expect(pull).toHaveBeenCalledTimes(1));
      await store.upsertItem(item({ id: "local-new", title: "新", meaning: "new" }));
      pulling.resolve({
        snapshot: {
          items: [item({ id: "remote-r", title: "ア", meaning: "R", updatedAt: "2999-01-01T00:00:00.000Z" })]
        }
      });

      const result = await running;

      expect(result.skipped).toBe(false);
      const ids = items => items.map(row => row.id);
      expect(ids((await store.getState()).items)).toEqual(expect.arrayContaining(["item-a", "local-new", "remote-r"]));
      expect(ids(result.state.items)).toEqual(expect.arrayContaining(["item-a", "local-new", "remote-r"]));
      expect(push).toHaveBeenCalledTimes(1);
      expect(ids(push.mock.calls[0][0].items)).toEqual(expect.arrayContaining(["item-a", "local-new", "remote-r"]));
    });

    it("pushes a write made during the pull when the server has no snapshot yet", async () => {
      const store = await adapter.create();

      const pulling = deferred();
      const pull = vi.fn(() => pulling.promise);
      const push = vi.fn().mockResolvedValue(undefined);
      const running = runSnapshotSync({ storage: store, mergeSnapshots, pull, push });

      await vi.waitFor(() => expect(pull).toHaveBeenCalledTimes(1));
      await store.upsertItem(item({ id: "mid-pull", title: "中", meaning: "mid" }));
      pulling.resolve(null);

      const result = await running;

      expect(result.skipped).toBe(false);
      expect(push).toHaveBeenCalledTimes(1);
      expect(push.mock.calls[0][0].items.map(row => row.id)).toContain("mid-pull");
    });

    it("rejects without touching local data or pushing when the remote snapshot is unsafe", async () => {
      const store = await adapter.create();
      await store.upsertItem(item({ id: "item-a", title: "あ", meaning: "A" }));
      const push = vi.fn();

      await expect(runSnapshotSync({
        storage: store,
        mergeSnapshots,
        pull: async () => ({ snapshot: { items: [item({ id: "bad id<", title: "悪", meaning: "bad" })] } }),
        push
      })).rejects.toThrow();

      expect((await store.getState()).items.map(row => row.id)).toEqual(["item-a"]);
      expect(push).not.toHaveBeenCalled();
    });

    it("skips pushing when merged data is equivalent to remote despite key/row reordering or selectedDate drift", async () => {
      const store = await adapter.create();
      await store.upsertItem(item({ id: "item-a", title: "あ", meaning: "A" }));
      const exported = (await store.exportData()).data;
      // Simulate Postgres jsonb reordering object keys and a different selectedDate.
      const remoteSnapshot = {
        selectedDate: "2020-01-01",
        notes: exported.notes,
        items: exported.items.map(row => Object.fromEntries(Object.entries(row).reverse())),
        tasks: exported.tasks,
        dailyEntryLinks: exported.dailyEntryLinks,
        dailyEntries: exported.dailyEntries,
        studyDays: exported.studyDays
      };
      expect(snapshotsEquivalent(remoteSnapshot, exported)).toBe(true);

      const push = vi.fn();
      const result = await runSnapshotSync({
        storage: store,
        mergeSnapshots,
        pull: async () => ({ snapshot: remoteSnapshot, updated_at: "2026-12-04T00:00:00.000Z" }),
        push
      });

      expect(result.skipped).toBe(false);
      expect(result.pushed).toBe(false);
      expect(push).not.toHaveBeenCalled();
    });

    it("retries pull-merge-push when push reports SNAPSHOT_CONFLICT so concurrent device writes are never lost", async () => {
      const store = await adapter.create();
      await store.upsertItem(item({ id: "local-1", title: "本", meaning: "book" }));

      const pull = vi.fn()
        .mockResolvedValueOnce({
          snapshot: { items: [item({ id: "remote-1", title: "一", meaning: "one", updatedAt: "2026-12-04T01:00:00.000Z" })] },
          updated_at: "2026-12-04T01:00:00.000Z"
        })
        .mockResolvedValueOnce({
          snapshot: {
            items: [
              item({ id: "remote-1", title: "一", meaning: "one", updatedAt: "2026-12-04T01:00:00.000Z" }),
              item({ id: "remote-2", title: "二", meaning: "two", updatedAt: "2026-12-04T02:00:00.000Z" })
            ]
          },
          updated_at: "2026-12-04T02:00:00.000Z"
        });
      const push = vi.fn()
        .mockRejectedValueOnce(createSnapshotConflictError())
        .mockResolvedValueOnce({ updated_at: "2026-12-04T02:00:01.000Z" });

      const result = await runSnapshotSync({ storage: store, mergeSnapshots, pull, push });
      expect(result.skipped).toBe(false);
      expect(result.pushed).toBe(true);
      expect(pull).toHaveBeenCalledTimes(2);
      expect(push).toHaveBeenCalledTimes(2);
      expect(push.mock.calls[0][1]).toEqual({ expectedUpdatedAt: "2026-12-04T01:00:00.000Z" });
      expect(push.mock.calls[1][1]).toEqual({ expectedUpdatedAt: "2026-12-04T02:00:00.000Z" });
      expect(push.mock.calls[1][0].items.map(row => row.id)).toEqual(
        expect.arrayContaining(["local-1", "remote-1", "remote-2"])
      );
    });
  });
}

describe("pushSnapshot optimistic concurrency (CAS)", () => {
  it("moves updated_at strictly forward and surfaces SNAPSHOT_CONFLICT on raced insert or update", async () => {
    expect(nextSnapshotUpdatedAt("2026-12-04T00:00:00.000Z", () => new Date("2026-12-04T00:00:00.000Z")))
      .toBe("2026-12-04T00:00:00.001Z");

    const racedInsertClient = {
      from: () => ({
        insert: vi.fn(async () => ({ error: { code: "23505", message: "duplicate key" } }))
      })
    };
    await expect(pushSnapshot(racedInsertClient, "u1", { items: [] }, { expectedUpdatedAt: null }))
      .rejects.toMatchObject({ code: SNAPSHOT_CONFLICT_CODE });

    const racedUpdateClient = {
      from: () => ({
        update: () => ({
          eq: () => ({
            eq: () => ({
              select: vi.fn(async () => ({ data: [], error: null }))
            })
          })
        })
      })
    };
    await expect(pushSnapshot(racedUpdateClient, "u1", { items: [] }, { expectedUpdatedAt: "2026-12-04T00:00:00.000Z" }))
      .rejects.toMatchObject({ code: SNAPSHOT_CONFLICT_CODE });

    const eqCalls = [];
    const okUpdateClient = {
      from: () => ({
        update: () => ({
          eq(column, value) {
            eqCalls.push([column, value]);
            return this;
          },
          select: vi.fn(async () => ({ data: [{ updated_at: "2026-12-04T00:00:00.001Z" }], error: null }))
        })
      })
    };
    const written = await pushSnapshot(okUpdateClient, "u1", { items: [] }, {
      expectedUpdatedAt: "2026-12-04T00:00:00.000Z",
      now: () => new Date("2026-12-04T00:00:00.000Z")
    });
    expect(eqCalls).toEqual([["user_id", "u1"], ["updated_at", "2026-12-04T00:00:00.000Z"]]);
    expect(written.updated_at).toBe("2026-12-04T00:00:00.001Z");
  });
});
