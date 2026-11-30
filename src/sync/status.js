// Client sync 2, step 4: the sync status as data (no screen or wording yet: mock first).
// state: signedOut (no sign-in: sync paused, selling goes on), offline (the browser says so),
// syncing (a run is in flight), waiting (the outbox has held a row for more than 5 minutes: the
// quiet "Waiting to sync (N)" of backend-and-sync-design.md 3.5), idle (nothing to say).
import { currentShopDatabase } from "../db/db.js";
import { readSyncState } from "./push.js";

export const WAITING_AFTER_MS = 5 * 60_000;

// What the status needs from the shop database: outbox size and its oldest row, rejected count, and
// the last pull or push time.
export async function readSyncCounts(database = currentShopDatabase()) {
  const [pending, oldest, rejected, state] = await Promise.all([
    database.outbox.count(),
    database.outbox.orderBy("createdAt").first(),
    database.syncRejected.count(),
    readSyncState(database)
  ]);
  return {
    pending,
    oldestPendingAt: oldest?.createdAt ?? null,
    rejected,
    lastSyncedAt: state.lastPullAt ?? state.lastPushAt ?? null
  };
}

export function deriveSyncStatus({ auth, online = true, engine = {}, counts = {}, now = Date.now() }) {
  const pending = counts.pending ?? 0;
  let state = "idle";
  if (auth?.state !== "signedIn") state = "signedOut";
  else if (!online) state = "offline";
  else if (engine.running) state = "syncing";
  else if (pending > 0 && Number.isFinite(counts.oldestPendingAt) && now - counts.oldestPendingAt > WAITING_AFTER_MS) state = "waiting";
  const times = [engine.lastSyncedAt, counts.lastSyncedAt].filter(Number.isFinite);
  return {
    state,
    pending,
    rejected: counts.rejected ?? 0,
    lastSyncedAt: times.length ? Math.max(...times) : null,
    needsRecoveryCode: Boolean(auth?.needsRecoveryCode)
  };
}
