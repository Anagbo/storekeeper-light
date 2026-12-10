import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { createShopDatabase, setCurrentShopDatabase } from "../src/db/db.js";
import { recordCashSale } from "../src/db/sales.js";
import { createSyncEngine } from "../src/sync/engine.js";
import { resetServerAwake } from "../src/sync/push.js";
import { readResendSnapshot, resendProgress, startResend } from "../src/sync/resend.js";
import { deriveSyncStatus, followSyncCounts, readSyncCounts } from "../src/sync/status.js";
import { PUSH_MAX_WAIT_MS, UNSENT_AMBER_AFTER_MS } from "../src/sync/syncPolicy.js";
import { createFakeServer } from "./helpers/fakeServer.js";
import { loadJsx } from "./helpers/renderJsx.js";

// rules_global.sync_status: the header chip is green "Saved ✓" only when nothing is unsent. With records
// unsent it is grey "Saved on this device" (also after a send fails because the server cannot be
// reached), amber "Waiting to sync (N)" after 20 minutes, and green again once the records are sent.

globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
globalThis.navigator ??= { onLine: true };
const { headerSyncKind, syncChipLabel } = await loadJsx("src/pos/syncStatusView.js");

const SHOP = "0193a8c0-0000-7000-8000-0000000000c7";
const NAME = "chip-unsent-device";
const SIGNED_IN = { state: "signedIn", needsRecoveryCode: false };
const unreachable = async () => { throw new TypeError("Failed to fetch"); };
let database;

beforeEach(async () => {
  await Dexie.delete(NAME);
  database = createShopDatabase(SHOP, { name: NAME });
  database.deviceId = "device-chip";
  await database.open();
  resetServerAwake();
});
afterEach(() => database.close());

function engineWith(transport, extra = {}) {
  const timers = { setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {} };
  return createSyncEngine({ shopId: SHOP, database, transport, isSignedIn: () => true, isOnline: () => true, prepare: async () => {}, random: () => 1, timers, ...extra });
}

// What the header shows, from the real outbox counts and the engine's status.
async function chip(engine, { auth = SIGNED_IN, now = Date.now() } = {}) {
  const counts = await readSyncCounts(database);
  const status = deriveSyncStatus({ auth, engine: engine.getStatus(), counts, now });
  return { ...headerSyncKind({ status, connected: true }), pending: status.pending, oldest: counts.oldestPendingAt };
}

async function save() {
  setCurrentShopDatabase(database);
  try {
    await recordCashSale({ amountPesewas: 1200 });
  } finally {
    setCurrentShopDatabase(null);
  }
}

test("a restore refusal counts as remaining until confirmed on retry", async () => {
  await save();
  await save();
  await database.outbox.clear();
  await startResend(database, Date.now() - UNSENT_AMBER_AFTER_MS - 1000);
  const server = createFakeServer({ shops: [SHOP] });
  let refuse = true;
  const engine = engineWith({ fetchPage: server.fetchPage, send: async ({ events }) => ({
    acceptedIds: events.slice(refuse ? 1 : 0).map(({ id }) => id),
    rejected: refuse ? [{ id: events[0].id, reason: "conflict" }] : []
  }) });
  assert.deepEqual(await resendProgress(database), { total: 2, remaining: 2 });
  assert.equal(syncChipLabel(await chip(engine)), "Waiting to sync (2)");
  assert.match((await engine.run("resend")).error.message, /could not be restored/);
  assert.deepEqual(await resendProgress(database), { total: 2, remaining: 1 });
  assert.equal((await readResendSnapshot(database)).completedAt, null);
  assert.equal(syncChipLabel(await chip(engine)), "Not sent (1)");
  assert.equal(engine.getStatus().noAnswer, false);
  await engine.run("resend");
  assert.equal(await database.syncRejected.count(), 1, "retry keeps one card for the refused record");
  refuse = false;
  assert.deepEqual(await engine.run("resend"), { ok: true });
  assert.deepEqual(await resendProgress(database), { total: 2, remaining: 0 });
  assert.ok(Number.isFinite((await readResendSnapshot(database)).completedAt));
  assert.equal(await database.syncRejected.count(), 0);
  engine.stop();
});

test("a save with the server unreachable: grey with pending N through 20 minutes, then amber, then green once sent", async () => {
  const server = createFakeServer({ shops: [SHOP] });
  let down = true;
  const transport = { send: (body) => (down ? unreachable() : server.send(body)), fetchPage: (query) => (down ? unreachable() : server.fetchPage(query)) };
  const engine = engineWith(transport);
  await save();
  await save();

  const before = await chip(engine);
  assert.deepEqual([before.kind, before.pending], ["device", 2], "1. right after the saves: grey, 2 unsent");

  const failed = await engine.run("ownerView");
  assert.match(String(failed.error?.message), /Failed to fetch/, "the send could not reach the server");
  const afterFail = await chip(engine);
  assert.deepEqual([afterFail.kind, afterFail.pending], ["device", 2], "2. after the failed send: still grey, not green");

  for (const age of [5 * 60_000 + 1, PUSH_MAX_WAIT_MS, UNSENT_AMBER_AFTER_MS]) {
    const younger = await chip(engine, { now: afterFail.oldest + age });
    assert.deepEqual([younger.kind, younger.pending], ["device", 2], `3. at ${age}ms: still grey, 2 unsent`);
  }
  const later = await chip(engine, { now: afterFail.oldest + UNSENT_AMBER_AFTER_MS + 1 });
  assert.deepEqual([later.kind, later.count], ["waiting", 2], "4. after 20 minutes: amber Waiting to sync (2)");

  down = false;
  assert.deepEqual(await engine.run("retry"), { ok: true });
  const sent = await chip(engine);
  assert.deepEqual([sent.kind, sent.pending], ["saved", 0], "5. after a successful send: green, nothing unsent");
  assert.equal(engine.getStatus().failures, 0);
});

test("5. a failed pull or refresh with nothing unsent stays green", async () => {
  const server = createFakeServer({ shops: [SHOP] });
  const pullFails = engineWith({ send: server.send, fetchPage: unreachable });
  assert.match(String((await pullFails.run()).error?.message), /Failed to fetch/);
  assert.deepEqual([(await chip(pullFails)).kind, (await chip(pullFails)).pending], ["saved", 0], "failed pull, pending 0: green");

  const refreshFails = engineWith({ send: server.send, fetchPage: server.fetchPage }, { prepare: unreachable });
  assert.match(String((await refreshFails.run()).error?.message), /Failed to fetch/);
  assert.equal((await chip(refreshFails)).kind, "saved", "failed refresh, pending 0: green");
});

test("6. Sign in to sync and Not sent (N) are unchanged, also with records unsent", async () => {
  const engine = engineWith({ send: unreachable, fetchPage: unreachable });
  await save();
  assert.equal((await chip(engine, { auth: { state: "signedOut" } })).kind, "signIn", "signed out: Sign in to sync");
  await database.syncRejected.add({ recordId: "x", table: "transactions", reason: "future_time", at: Date.now() });
  assert.deepEqual((({ kind, count }) => ({ kind, count }))(await chip(engine)), { kind: "notSent", count: 1 }, "a refused record: Not sent (1)");
});

test("6b. Not sent (N) goes once the list is empty", async () => {
  const engine = engineWith({ send: unreachable, fetchPage: unreachable });
  const id = await database.syncRejected.add({ recordId: "x", table: "transactions", reason: "future_time", at: Date.now() });
  assert.equal((await chip(engine)).kind, "notSent");
  await database.syncRejected.delete(id);
  assert.notEqual((await chip(engine)).kind, "notSent", "nothing refused: no chip");
});

test("7. right after a save the chip is grey with pending 1 on the very next tick, not after a re-read", async () => {
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  let latest = null;
  const follow = followSyncCounts((next) => { latest = next; }, { database: () => database });
  try {
    for (let i = 0; i < 50 && !latest; i += 1) await tick();
    const kindOf = () => {
      const status = deriveSyncStatus({ auth: SIGNED_IN, counts: latest });
      return [headerSyncKind({ status, connected: true }).kind, status.pending];
    };
    assert.deepEqual(kindOf(), ["saved", 0], "nothing unsent yet: green");
    await save();
    await tick();
    assert.deepEqual(kindOf(), ["device", 1], "the very next tick: grey, 1 unsent");
    for (let i = 0; i < 5; i += 1) await tick();
    assert.deepEqual(kindOf(), ["device", 1], "the read after the commit agrees");
  } finally {
    follow.stop();
  }
});
