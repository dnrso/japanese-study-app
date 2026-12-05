import { isSnapshotConflictError } from "./snapshot.js";

const SYNCED_COLLECTIONS = [
  ["studyDays", row => String(row?.studyDate ?? "")],
  ["dailyEntries", row => String(row?.id ?? "")],
  ["dailyEntryLinks", row => String(row?.id || `${row?.entryId || row?.entry_id || ""}::${row?.sentenceId || row?.sentence_id || ""}`)],
  ["tasks", row => String(row?.id ?? "")],
  ["items", row => String(row?.id ?? "")],
  ["notes", row => String(row?.id ?? "")]
];

function canonicalizeValue(value) {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (value && typeof value === "object") {
    const sorted = {};
    Object.keys(value).sort().forEach(key => {
      if (value[key] !== undefined) {
        sorted[key] = canonicalizeValue(value[key]);
      }
    });
    return sorted;
  }
  return value;
}

function collectionRows(snapshot, name) {
  if (!snapshot || typeof snapshot !== "object") {
    return [];
  }
  if (name === "dailyEntries") {
    const list = snapshot.dailyEntries ?? snapshot.allDailyEntries;
    return Array.isArray(list) ? list : [];
  }
  return Array.isArray(snapshot[name]) ? snapshot[name] : [];
}

// Canonical signature across the 6 synced collections, ignoring ephemeral
// `selectedDate` and Postgres jsonb key/row ordering so we can skip pushing
// when a merge produced no changes relative to the remote snapshot.
export function canonicalSnapshotSignature(snapshot) {
  const normalized = {};
  SYNCED_COLLECTIONS.forEach(([name, keyOf]) => {
    const rows = collectionRows(snapshot, name)
      .map(row => canonicalizeValue(row))
      .sort((left, right) => {
        const keyCmp = keyOf(left).localeCompare(keyOf(right));
        if (keyCmp !== 0) {
          return keyCmp;
        }
        return JSON.stringify(left).localeCompare(JSON.stringify(right));
      });
    normalized[name] = rows;
  });
  return JSON.stringify(normalized);
}

export function snapshotsEquivalent(left, right) {
  if (!left || !right || typeof left !== "object" || typeof right !== "object") {
    return false;
  }
  return canonicalSnapshotSignature(left) === canonicalSnapshotSignature(right);
}

// The pull-merge-push sequence behind syncNow(), kept free of any Supabase
// import so tests can drive it with fake pull/push functions.
//
// Local data is deliberately NOT exported before the pull: the merge runs
// inside storage.applyRemoteSnapshot() against the rows as they are when the
// pull finishes, so a write made while the network request was in flight is
// merged instead of being overwritten by a stale pre-pull export.
//
// Bandwidth & concurrency safeguards:
//  - When the merged snapshot is identical to the remote snapshot, push() is
//    skipped completely (e.g. pull-only refresh on tab return).
//  - When push() reports SNAPSHOT_CONFLICT (another device wrote between pull
//    and push), the sequence retries pull -> merge -> push up to `maxRetries`.
export async function runSnapshotSync({
  storage,
  mergeSnapshots,
  pull,
  push,
  maxRetries = 2
}) {
  const attempts = Math.max(1, Number(maxRetries) + 1);
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const remote = await pull();

    let applied;
    if (remote?.snapshot) {
      applied = await storage.applyRemoteSnapshot(remote.snapshot, mergeSnapshots);
    } else {
      const exported = (await storage.exportData()).data;
      applied = { data: exported, state: await storage.getState(exported.selectedDate) };
    }

    if (remote?.snapshot && snapshotsEquivalent(remote.snapshot, applied.data)) {
      return { skipped: false, pushed: false, state: applied.state };
    }

    const expectedUpdatedAt = remote?.snapshot ? (remote.updated_at ?? undefined) : null;
    try {
      await push(applied.data, { expectedUpdatedAt });
      return { skipped: false, pushed: true, state: applied.state };
    } catch (error) {
      if (isSnapshotConflictError(error) && attempt + 1 < attempts) {
        continue;
      }
      throw error;
    }
  }
}
