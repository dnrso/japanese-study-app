// Schema (table + RLS policies) lives at supabase/migrations/20260707000000_study_snapshots.sql
const tableName = "study_snapshots";

export const SNAPSHOT_CONFLICT_CODE = "SNAPSHOT_CONFLICT";

export function createSnapshotConflictError(message = "원격 스냅샷이 다른 기기에서 먼저 갱신되었습니다.") {
  const error = new Error(message);
  error.code = SNAPSHOT_CONFLICT_CODE;
  return error;
}

export function isSnapshotConflictError(error) {
  return error?.code === SNAPSHOT_CONFLICT_CODE;
}

// Guarantees the written updated_at moves strictly forward past the previous
// row's updated_at so rapid back-to-back CAS updates never collide on the same
// millisecond timestamp.
export function nextSnapshotUpdatedAt(expectedUpdatedAt, now = () => new Date()) {
  const nowMs = now().getTime();
  const prevMs = expectedUpdatedAt ? Date.parse(expectedUpdatedAt) : NaN;
  const targetMs = Number.isFinite(prevMs) && nowMs <= prevMs ? prevMs + 1 : nowMs;
  return new Date(targetMs).toISOString();
}

export async function pullSnapshot(supabase, userId) {
  const { data, error } = await supabase
    .from(tableName)
    .select("user_id, snapshot, updated_at")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) {
    throw error;
  }
  return data || null;
}

// Optimistic concurrency control (CAS) on study_snapshots.updated_at:
//  - expectedUpdatedAt === null: first insert; unique violation (23505) signals
//    another device raced us and triggers a pull-merge-push retry.
//  - expectedUpdatedAt === "<iso>": conditional update matching updated_at;
//    zero updated rows signals a concurrent write and triggers a retry.
//  - expectedUpdatedAt === undefined: legacy unconditional upsert fallback.
export async function pushSnapshot(supabase, userId, snapshot, options = {}) {
  const { expectedUpdatedAt, now } = options || {};
  const updatedAt = nextSnapshotUpdatedAt(expectedUpdatedAt, now);

  if (expectedUpdatedAt === null) {
    const { error } = await supabase
      .from(tableName)
      .insert({
        user_id: userId,
        snapshot,
        updated_at: updatedAt
      });
    if (error) {
      if (error.code === "23505") {
        throw createSnapshotConflictError();
      }
      throw error;
    }
    return { updated_at: updatedAt };
  }

  if (typeof expectedUpdatedAt === "string" && expectedUpdatedAt) {
    const { data, error } = await supabase
      .from(tableName)
      .update({
        snapshot,
        updated_at: updatedAt
      })
      .eq("user_id", userId)
      .eq("updated_at", expectedUpdatedAt)
      .select("updated_at");

    if (error) {
      throw error;
    }
    if (!Array.isArray(data) || data.length === 0) {
      throw createSnapshotConflictError();
    }
    return { updated_at: data[0]?.updated_at || updatedAt };
  }

  const { error } = await supabase
    .from(tableName)
    .upsert({
      user_id: userId,
      snapshot,
      updated_at: updatedAt
    });

  if (error) {
    throw error;
  }
  return { updated_at: updatedAt };
}
