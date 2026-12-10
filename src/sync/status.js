// Client sync 2, step 4: the sync status as data (no screen or wording yet: mock first).
// state: signedOut (no sign-in: sync paused, selling goes on), offline (the browser says so),
// syncing (a run is in flight), waiting (the outbox has held a row for more than 20 minutes: the
// quiet "Waiting to sync (N)" of backend-and-sync-design.md 3.5), idle (nothing to say).
import Dexie from "dexie";
import { currentShopDatabase } from "../db/db.js";
import { readSyncState } from "./push.js";
import { onLocalSave } from "./saveSignal.js";
import { UNSENT_AMBER_AFTER_MS } from "./syncPolicy.js";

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

// The followers' reads, for a change that is neither a save nor a sync run (Got it on 79).
const followers = new Set();
export function syncCountsChanged() {
  for (const read of followers) read();
}

// The counts behind the header chip, kept current for `onCounts`: read now; on a save, counted up in
// the same step (the save signal comes inside the save's transaction, so the chip goes grey at once),
// then read again when that transaction commits (or aborts). A read started before a save is dropped,
// so it cannot put the chip back to green. `read` reads again (the hook's 30-second recheck).
export function followSyncCounts(onCounts, { database = currentShopDatabase, now = () => Date.now() } = {}) {
  let counts = null;
  let version = 0;
  let stopped = false;
  const read = () => {
    const mine = version;
    readSyncCounts(database())
      .then((next) => {
        if (stopped || mine !== version) return;
        counts = next;
        onCounts(counts);
      })
      .catch((error) => console.warn("The sync status could not be read.", error));
  };
  const stopSave = onLocalSave(() => {
    if (stopped) return;
    version += 1;
    counts = { ...counts, pending: (counts?.pending ?? 0) + 1, oldestPendingAt: counts?.oldestPendingAt ?? now() };
    onCounts(counts);
    const native = Dexie.currentTransaction?.idbtrans;
    if (!native) {
      read();
      return;
    }
    native.addEventListener("complete", read, { once: true });
    native.addEventListener("abort", read, { once: true });
  });
  followers.add(read);
  read();
  return {
    read,
    stop() {
      stopped = true;
      followers.delete(read);
      stopSave();
    }
  };
}

export function deriveSyncStatus({ auth, online = true, engine = {}, counts = {}, now = Date.now() }) {
  const pending = counts.pending ?? 0;
  let state = "idle";
  // Also signed in, but not to this shop any more (the engine waits for a sign-in after a 403).
  if (auth?.state !== "signedIn" || engine.waitingFor === "signIn") state = "signedOut";
  else if (!online) state = "offline";
  else if (engine.running) state = "syncing";
  else if (pending > 0 && Number.isFinite(counts.oldestPendingAt) && now - counts.oldestPendingAt > UNSENT_AMBER_AFTER_MS) state = "waiting";
  const times = [engine.lastSyncedAt, counts.lastSyncedAt].filter(Number.isFinite);
  return {
    state,
    pending,
    rejected: counts.rejected ?? 0,
    lastSyncedAt: times.length ? Math.max(...times) : null,
    needsRecoveryCode: Boolean(auth?.needsRecoveryCode)
  };
}
