import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCashSale } from "../src/db/sales.js";
import { deriveSyncStatus, readSyncCounts } from "../src/sync/status.js";
import { UNSENT_AMBER_AFTER_MS } from "../src/sync/syncPolicy.js";

// Client sync 2, step 4: the sync status data behind useSyncStatus().

const NOW = 1_796_000_000_000;
const signedIn = { state: "signedIn", needsRecoveryCode: false };

beforeEach(async () => {
  db.close();
  await Dexie.delete(db.name);
  await db.open();
});
after(() => db.close());

test("status: signedOut beats offline beats syncing beats waiting", () => {
  const counts = { pending: 3, oldestPendingAt: NOW - UNSENT_AMBER_AFTER_MS - 1 };
  assert.equal(deriveSyncStatus({ auth: { state: "signedOut" }, online: false, engine: { running: true }, counts, now: NOW }).state, "signedOut");
  assert.equal(deriveSyncStatus({ auth: signedIn, online: false, engine: { running: true }, counts, now: NOW }).state, "offline");
  assert.equal(deriveSyncStatus({ auth: signedIn, engine: { running: true }, counts, now: NOW }).state, "syncing");
  assert.equal(deriveSyncStatus({ auth: signedIn, counts, now: NOW }).state, "waiting");
});

test("status: waiting only once the outbox has held a row for more than 20 minutes", () => {
  const at = (age) => deriveSyncStatus({ auth: signedIn, counts: { pending: 1, oldestPendingAt: NOW - age }, now: NOW }).state;
  assert.equal(UNSENT_AMBER_AFTER_MS, 20 * 60_000);
  assert.equal(at(UNSENT_AMBER_AFTER_MS), "idle");
  assert.equal(at(UNSENT_AMBER_AFTER_MS + 1), "waiting");
  assert.equal(deriveSyncStatus({ auth: signedIn, counts: { pending: 0, oldestPendingAt: null }, now: NOW }).state, "idle");
});

test("status: the shape, with pending, rejected, the latest sync time and needsRecoveryCode", () => {
  const status = deriveSyncStatus({
    auth: { state: "signedIn", needsRecoveryCode: true },
    engine: { running: false, lastSyncedAt: NOW - 10 },
    counts: { pending: 2, oldestPendingAt: NOW - 1000, rejected: 1, lastSyncedAt: NOW - 50 },
    now: NOW
  });
  assert.deepEqual(status, { state: "idle", pending: 2, rejected: 1, lastSyncedAt: NOW - 10, needsRecoveryCode: true });
  assert.deepEqual(deriveSyncStatus({ auth: null }), { state: "signedOut", pending: 0, rejected: 0, lastSyncedAt: null, needsRecoveryCode: false });
});

test("status: counts come from the outbox, syncRejected and the sync state", async () => {
  await recordCashSale({ amountPesewas: 1200, now: NOW - 1000 });
  await recordCashSale({ amountPesewas: 800, now: NOW });
  await db.syncRejected.add({ recordId: "x", table: "transactions", reason: "future_time", at: NOW });
  await db.syncState.put({ key: "sync", cursor: 4, lastPullAt: NOW - 5, lastPushAt: NOW - 9 });
  const counts = await readSyncCounts();
  assert.equal(counts.pending, 2);
  assert.equal(counts.rejected, 1);
  assert.equal(counts.lastSyncedAt, NOW - 5);
  assert.ok(Number.isFinite(counts.oldestPendingAt));
});
