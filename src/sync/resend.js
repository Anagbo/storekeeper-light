// A4-2: resending everything after the owner reconnects the same shop id (the server lost it). The
// phone queues every record once more (requeueAll, rows marked resend: true) and the push sends them
// as restore batches (src/sync/push.js). syncState.resend = { total } is kept in the shop database, so
// the progress survives a reload: remaining is the resend rows still in the outbox.
import { currentShopDatabase } from "../db/db.js";
import { requeueAll } from "../db/envelope.js";
import { readSyncState, saveSyncState } from "./push.js";
import { activeSyncEngine } from "./engine.js";
import { SYNCED_TABLE_NAMES } from "./syncedTables.js";

export async function resendRemaining(database = currentShopDatabase()) {
  return database.outbox.where("pushPriority").equals(1).count();
}

export async function readResendSnapshot(database = currentShopDatabase()) {
  return database.transaction("r", database.syncState, database.outbox, async () => {
    const { total = 0, completedAt = null } = (await readSyncState(database)).resend ?? {};
    return { total, remaining: await resendRemaining(database), completedAt };
  });
}

// { total, remaining }: total 0 when no resend ever ran.
export async function resendProgress(database = currentShopDatabase()) {
  const { total, remaining } = await readResendSnapshot(database);
  return { total, remaining };
}

// Queues everything once more and keeps the total. A run while an earlier resend is still going adds
// what it queued to that total (the records already waiting are not queued twice). The pull cursor
// goes back to 0: the wiped server numbers its records from 1 again, and the pull only moves the
// cursor forward (pull.js), so with the old high cursor the phone would never see what other phones
// send. Pulling from 0 brings everything down again; what the phone already holds is kept once
// (events by id, things merged by their clocks). Returns { queued, total }.
export async function startResend(database = currentShopDatabase(), now = Date.now(), { freshRegistration = false } = {}) {
  if (freshRegistration) {
    // A replacement server needs full records even for unsent sales and
    // partially queued edits. Replace the old queue and cursor atomically.
    return database.transaction("rw", [...SYNCED_TABLE_NAMES, "outbox", "syncState"], async () => {
      const before = await resendProgress(database);
      await database.outbox.clear();
      const queued = await requeueAll(database, now);
      const total = before.remaining > 0 ? Math.max(before.total, before.total - before.remaining + queued) : queued;
      await saveSyncState(database, { resend: { total }, cursor: 0 });
      return { queued, total };
    });
  }
  const before = await resendProgress(database);
  const queued = await requeueAll(database, now);
  const total = (before.remaining > 0 ? before.total : 0) + queued;
  await saveSyncState(database, { resend: { total }, cursor: 0 });
  void activeSyncEngine(database.shopId)?.run("resend");
  return { queued, total };
}
