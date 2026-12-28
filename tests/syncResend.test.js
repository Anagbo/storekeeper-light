import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { getMeta } from "../src/db/meta.js";
import { REQUEUE_CHUNK, addEvent, addThing, claimUnsentEvent, requeueAll, writeRestoredRecords } from "../src/db/envelope.js";
import { pullOnce } from "../src/sync/pull.js";
import { pushOnce, readSyncState, saveSyncState } from "../src/sync/push.js";
import { resendProgress, startResend } from "../src/sync/resend.js";
import { fromWire } from "../src/sync/wire.js";
import { EVENT_TABLES, SYNCED_TABLE_NAMES, THING_TABLES } from "../src/sync/syncedTables.js";
import { createFakeServer } from "./helpers/fakeServer.js";

// A4-2: resend everything after the server lost the shop (requeueAll, resend rows, restore pushes).

beforeEach(async () => {
  db.close();
  await Dexie.delete(db.name);
  await db.open();
});
after(() => db.close());

const AT = 1_796_000_000_000;
const SALESPERSON = "user-salesperson";
const OWNER = "user-owner";

const batchFixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/contract/batches/${name}.json`, import.meta.url), "utf8"));

test("resend builds the restore-push contract batch", async () => {
  const { description, ...expected } = batchFixture("restore-push");
  const { deviceId, shopId } = await getMeta(db);
  for (const wire of [...expected.events, ...expected.things]) {
    const { table, record } = fromWire({ ...wire, shopId });
    await db.table(table).put(record);
    wire.shopId = shopId;
  }
  await requeueAll(db);
  let batch;
  await pushOnce(shopId, { database: db, send: async (body) => {
    batch = body;
    return { acceptedIds: [...body.events, ...body.things].map((row) => row.id), rejected: [] };
  } });
  assert.equal(typeof batch.batchId, typeof expected.batchId);
  batch.events.sort((a, b) => a.id.localeCompare(b.id));
  // Thing changes may omit actorId. The phone's field clocks keep only time and device.
  const things = expected.things.map(({ actorId, ...change }) => change);
  assert.deepEqual(batch, { ...expected, deviceId, shopId, batchId: batch.batchId, things });
});

test("pull saves the contract epoch and restarts on a stale sequence or changed epoch", async () => {
  const { shopId } = await getMeta(db);
  const { stale, emptyShop, changedEpoch } = batchFixture("pull-latest-seq");
  for (const { since, savedServerEpoch, response } of [stale, emptyShop, changedEpoch]) {
    await saveSyncState(db, { cursor: since, serverEpoch: savedServerEpoch });
    const calls = [];
    const result = await pullOnce(shopId, { database: db, fetchPage: async (q) => {
      calls.push(q.since);
      return calls.length === 1 ? response : emptyShop.response;
    } });
    assert.deepEqual(calls, since ? [since, 0] : [0]);
    assert.deepEqual(result, { pages: 1, received: 0, applied: 0, cursor: 0 });
    const state = await readSyncState(db);
    assert.equal(state.cursor, 0);
    assert.equal(state.serverEpoch, response.serverEpoch);
    assert.equal(state.latestSeq, undefined);
  }
});

// One record (or more) in every synced table; a salesperson's sale made on this device among them.
for (const [size, savedEpoch, expectedStart] of [[3, null, [5000, 0]], [5003, "old", [5000, 0]], [5003, null, [5000]], [5003, "same", [5000]]]) {
  test(`pull from 5000 with ${size} reminders and saved epoch ${savedEpoch}`, async () => {
    const { shopId } = await getMeta(db);
    const server = createFakeServer({ shops: [shopId], now: () => AT });
    for (let i = 0; i < size; i += 200) {
      const events = Array.from({ length: Math.min(200, size - i) }, (_, n) => ({
        id: String(i + n), type: "reminder", shopId, createdAt: AT, payload: {}
      }));
      assert.deepEqual(server.push({ shopId, events }).rejected, []);
    }
    const serverEpoch = server.pull({ shopId, limit: 1 }).serverEpoch;
    await saveSyncState(db, { cursor: 5000, serverEpoch: savedEpoch === "same" ? serverEpoch : savedEpoch });
    const calls = [];
    const result = await pullOnce(shopId, { database: db, fetchPage: q => {
      calls.push(q.since);
      return server.pull(q);
    } });
    assert.deepEqual(calls.slice(0, 2), expectedStart);
    assert.equal(result.cursor, size);
    assert.equal(await db.reminders.count(), expectedStart.includes(0) ? size : size - 5000);
    assert.equal((await readSyncState(db)).serverEpoch, serverEpoch);
  });
}

async function fillEveryTable() {
  const customer = { name: "Ama", phone: "0241234567", createdAt: AT };
  await addThing(db.customers, customer);
  const product = { name: "Milo 400g", defaultPricePesewas: 1200, createdAt: AT };
  await addThing(db.products, product);
  await addThing(db.suppliers, { name: "Kofi Supplies", createdAt: AT });
  const level = { name: "Wholesale", isBase: false, sort: 1, archivedAt: null, createdAt: AT };
  await addThing(db.priceLevels, level);
  await addThing(db.itemPrices, { productId: product.id, priceLevelId: level.id, pricePesewas: 1000, createdAt: AT });
  const debt = { customerId: customer.id, customerName: "Ama", originalAmountPesewas: 5000, createdAt: AT };
  await addThing(db.debts, debt);
  if (!(await db.shop.count())) await addThing(db.shop, { name: "Ama’s Shop", createdAt: AT });
  await addEvent(db.transactions, { type: "sale", amountPesewas: 1200, total_amount: 1200, actorId: SALESPERSON, createdAt: AT + 1 });
  await addEvent(db.transactions, { type: "sale", amountPesewas: 900, total_amount: 900, createdAt: AT + 2 });
  await addEvent(db.payments, { customerId: customer.id, debtId: debt.id, amountPesewas: 1000, createdAt: AT + 3 });
  await addEvent(db.reminders, { customerId: customer.id, customerName: "Ama", channel: "whatsapp", createdAt: AT + 4 });
  await addEvent(db.signatures, { customerId: customer.id, targetType: "debt", targetId: debt.id, createdAt: AT + 5 });
  await addEvent(db.stockEvents, { productId: product.id, kind: "in", signedQuantityMilli: 5000, createdAt: AT + 6 });
}

async function everyRecord() {
  const all = {};
  for (const name of SYNCED_TABLE_NAMES) all[name] = await db.table(name).toArray();
  return all;
}

const countOf = (all) => Object.values(all).reduce((sum, records) => sum + records.length, 0);

test("requeueAll: every record of every synced table is queued exactly once, as a resend row; the records are unchanged", async () => {
  await fillEveryTable();
  await db.outbox.clear(); // as after the server accepted everything
  const before = await everyRecord();
  for (const name of SYNCED_TABLE_NAMES) assert.ok(before[name].length > 0, `${name} has a record`);

  const queued = await requeueAll(db, AT + 100);

  assert.equal(queued, countOf(before));
  const rows = await db.outbox.toArray();
  assert.equal(rows.length, countOf(before));
  for (const name of SYNCED_TABLE_NAMES) {
    const ids = rows.filter((row) => row.table === name).map((row) => row.recordId).sort();
    assert.deepEqual(ids, before[name].map((record) => record.id).sort(), `${name}: each record once`);
  }
  for (const row of rows) {
    assert.equal(row.resend, true);
    assert.equal(row.kind, Object.hasOwn(EVENT_TABLES, row.table) ? "event" : "thing");
  }
  const product = rows.find((row) => row.table === "products");
  assert.deepEqual(product.fields.sort(), ["createdAt", "defaultPricePesewas", "deletedAt", "name"]);
  assert.ok(Object.keys(THING_TABLES).every((name) => rows.filter((row) => row.table === name).every((row) => row.fields.length > 0)));
  assert.deepEqual(await everyRecord(), before, "no record changed (the salesperson's sale keeps its actorId)");
  assert.equal((await everyRecord()).transactions.find((record) => record.amountPesewas === 1200).actorId, SALESPERSON);
});

test("requeueAll: a second run queues nothing new, and a record already waiting is not queued again", async () => {
  await fillEveryTable();
  const waiting = await db.outbox.count(); // every record is still unsent: nothing to add
  assert.equal(await requeueAll(db), 0);
  assert.equal(await db.outbox.count(), waiting);
  assert.equal(await db.outbox.filter((row) => row.resend === true).count(), 0);

  await db.outbox.clear();
  const first = await requeueAll(db);
  assert.equal(await requeueAll(db), 0);
  assert.equal(await db.outbox.count(), first);
});

test("requeueAll: more records than one chunk are all queued once", async () => {
  const records = Array.from({ length: REQUEUE_CHUNK + 20 }, (_, index) => ({
    id: `r-${String(index).padStart(4, "0")}`, customerId: "c-1", customerName: "Ama", channel: "sms", createdAt: AT + index
  }));
  await writeRestoredRecords(db.reminders, records, { add: true });
  await db.outbox.clear();
  assert.equal(await requeueAll(db), records.length);
  assert.equal(new Set((await db.outbox.toArray()).map((row) => row.recordId)).size, records.length);
});

test("resend state: the total is kept in storage and survives a reload; remaining counts resend rows only", async () => {
  assert.deepEqual(await resendProgress(db), { total: 0, remaining: 0 });
  await fillEveryTable();
  const unsent = await db.outbox.count();
  await db.outbox.limit(3).delete(); // three records were sent before the server lost them
  const { queued, total } = await startResend(db);
  assert.equal(queued, 3);
  assert.equal(total, 3);

  db.close();
  await db.open();
  assert.deepEqual(await resendProgress(db), { total: 3, remaining: 3 });
  assert.equal(await db.outbox.count(), unsent);

  await db.outbox.filter((row) => row.resend === true).limit(1).delete();
  assert.deepEqual(await resendProgress(db), { total: 3, remaining: 2 });
  assert.deepEqual(await startResend(db), { queued: 1, total: 4 }, "a run while one is going adds to it");
  await db.outbox.clear();
  assert.deepEqual(await startResend(db), { queued: countOf(await everyRecord()), total: countOf(await everyRecord()) }, "a new run after a finished one starts again");
});

test("push: normal rows go first without restore; then resend rows only, with restore: true; never mixed", async () => {
  const meta = await getMeta(db);
  await fillEveryTable();
  await db.outbox.clear();
  const resent = await requeueAll(db);
  const fresh = { customerId: "c-new", customerName: "Esi", channel: "sms", createdAt: AT + 50 };
  await addEvent(db.reminders, fresh); // a save made while the resend waits
  const bodies = [];
  const send = async (body) => {
    bodies.push(body);
    return { acceptedIds: [...body.events, ...body.things].map((record) => record.id), rejected: [], cursor: 1 };
  };

  const first = await pushOnce(meta.shopId, { send, actorId: OWNER, database: db });
  assert.equal(first.sent, 1);
  assert.equal("restore" in bodies[0], false);
  assert.deepEqual(bodies[0].events.map((event) => event.id), [fresh.id]);

  const second = await pushOnce(meta.shopId, { send, actorId: OWNER, database: db });
  assert.equal(second.sent, resent);
  assert.equal(bodies[1].restore, true);
  assert.equal(bodies[1].events.find((event) => event.amountPesewas === undefined && event.payload?.amountPesewas === 1200)?.actorId, SALESPERSON);
  assert.equal(second.remaining, 0);
  assert.deepEqual(await resendProgress(db), { total: 0, remaining: 0 });
});

test("pull cursor: a server whose seqs are lower than the old cursor; after the resend's reset its records are applied", async () => {
  const meta = await getMeta(db);
  await saveSyncState(db, { cursor: 5_000 }); // from before the server was wiped
  const other = createFakeServer({ now: () => AT + 1_000, shops: [meta.shopId] });
  const theirs = { id: "other-phone-sale", shopId: meta.shopId, deviceId: "phone-b", actorId: OWNER, type: "transaction", v: 1, createdAt: AT + 10, reversalOf: null, payload: { type: "sale", amountPesewas: 700, total_amount: 700 } };
  other.push({ deviceId: "phone-b", batchId: "b-1", shopId: meta.shopId, events: [theirs], things: [] });
  assert.equal(other.cursor(meta.shopId), 1);

  await pullOnce(meta.shopId, { fetchPage: other.fetchPage, database: db });
  assert.equal((await db.transactions.get(theirs.id)).amountPesewas, 700);
  assert.equal((await readSyncState(db)).cursor, 1);

  await startResend(db);
  assert.equal((await readSyncState(db)).cursor, 0);
  await pullOnce(meta.shopId, { fetchPage: other.fetchPage, database: db });
  assert.equal((await db.transactions.get(theirs.id))?.amountPesewas, 700);
  assert.equal((await readSyncState(db)).cursor, 1);
});

// A run as the engine does it: push batch after batch, then pull.
async function syncWith(server, shopId, caller) {
  for (let batch = 0; batch < 50; batch += 1) {
    const pushed = await pushOnce(shopId, { send: server.sendAs(caller), actorId: caller.userId, database: db });
    if (pushed.error) throw pushed.error;
    if (!pushed.remaining || pushed.sent === 0) break;
  }
  const pulled = await pullOnce(shopId, { fetchPage: server.fetchPage, database: db });
  if (pulled.error) throw pulled.error;
}

const thingWire = (meta, id, kind, at, changes) => ({ id, shopId: meta.shopId, kind, deviceId: "phone-b", actorId: OWNER, at, changes });

test("fake server, restore push: owner only; actorId kept; identical repeat accepted; other content a conflict; without restore invalid_actor", async () => {
  const meta = await getMeta(db);
  const server = createFakeServer({ now: () => AT + 1_000, shops: [meta.shopId] });
  const theirSale = { id: "sale-1", shopId: meta.shopId, deviceId: "phone-b", actorId: SALESPERSON, type: "transaction", v: 1, createdAt: AT, reversalOf: null, payload: { type: "sale", amountPesewas: 700, total_amount: 700 } };
  const batch = (events, restore) => ({ deviceId: "phone-b", batchId: "b", shopId: meta.shopId, events, things: [], ...(restore ? { restore: true } : {}) });

  await assert.rejects(server.sendAs({ role: "salesperson", userId: SALESPERSON })(batch([theirSale], true)), (error) => error.status === 403 && error.body.error === "owner_only");
  assert.equal(server.eventCount(), 0);
  assert.deepEqual((await server.sendAs({ role: "owner", userId: OWNER })(batch([theirSale], false))).rejected, [{ id: "sale-1", reason: "invalid_actor" }]);

  const owner = server.sendAs({ role: "owner", userId: OWNER });
  assert.deepEqual((await owner(batch([theirSale], true))).acceptedIds, ["sale-1"]);
  assert.equal(server.event("sale-1").actorId, SALESPERSON);
  assert.deepEqual((await owner(batch([theirSale], true))).acceptedIds, ["sale-1"], "an identical repeat");
  const changed = { ...theirSale, payload: { ...theirSale.payload, amountPesewas: 800, total_amount: 800 } };
  assert.deepEqual((await owner(batch([changed], true))).rejected, [{ id: "sale-1", reason: "conflict" }]);
  assert.equal(server.eventCount(), 1);
  assert.equal(server.metrics.restorePushes, 4);
});

test("round trip: phone with N records, server wiped, resend: the server holds exactly N; again still N; server-only records come down; shared ones are stored once", async () => {
  const meta = await getMeta(db);
  await fillEveryTable();
  await db.outbox.clear(); // all accepted by the server that was then wiped
  const before = await everyRecord();
  const n = countOf(before);
  const owner = { role: "owner", userId: OWNER };

  const wiped = createFakeServer({ now: () => AT + 10_000, shops: [meta.shopId] });
  // Another phone of the shop already sent to the new server.
  const otherSale = { id: "other-sale", shopId: meta.shopId, deviceId: "phone-b", actorId: OWNER, type: "transaction", v: 1, createdAt: AT + 20, reversalOf: null, payload: { type: "sale", amountPesewas: 300, total_amount: 300 } };
  wiped.push({ deviceId: "phone-b", batchId: "b-1", shopId: meta.shopId, events: [otherSale], things: [thingWire(meta, "other-supplier", "supplier", AT + 20, { name: "Yaw Supplies", createdAt: AT + 20, deletedAt: null })] });
  await saveSyncState(db, { cursor: 9_999 });

  await startResend(db);
  await syncWith(wiped, meta.shopId, owner);

  const ids = (server) => [...before.transactions, ...before.payments, ...before.reminders, ...before.signatures, ...before.stockEvents]
    .filter((record) => server.event(record.id)).length + Object.keys(THING_TABLES).flatMap((name) => before[name]).filter((record) => server.thing(record.id)).length;
  assert.equal(ids(wiped), n, "every phone record is on the server");
  assert.equal(wiped.eventCount() + wiped.thingCount(), n + 2, "exactly N of the phone's, plus the other phone's two");
  assert.equal(wiped.event(before.transactions.find((record) => record.actorId === SALESPERSON).id).actorId, SALESPERSON);
  assert.ok(wiped.metrics.restorePushes > 0);

  await startResend(db);
  await syncWith(wiped, meta.shopId, owner);
  assert.equal(wiped.eventCount() + wiped.thingCount(), n + 2, "a second resend adds nothing");

  const now = await everyRecord();
  assert.equal(countOf(now), n + 2, "the server-only records came down, the shared ones are stored once");
  assert.equal((await db.transactions.get("other-sale"))?.amountPesewas, 300);
  assert.equal((await db.suppliers.get("other-supplier"))?.name, "Yaw Supplies");
  assert.deepEqual(await resendProgress(db), { total: n + 2, remaining: 0 }, "the second resend also queued the two pulled records");
  assert.equal(await db.syncRejected.count(), 0);
});

test("claimUnsentEvent: leaves a resend row's actorId alone and still stamps a normal unsent row", async () => {
  const meta = await getMeta(db);
  const resent = { type: "sale", amountPesewas: 1200, total_amount: 1200, actorId: SALESPERSON, createdAt: AT };
  const unsent = { type: "sale", amountPesewas: 900, total_amount: 900, actorId: SALESPERSON, createdAt: AT + 1 };
  await addEvent(db.transactions, resent);
  await db.outbox.clear();
  await requeueAll(db);
  await addEvent(db.transactions, unsent);
  const rows = await db.outbox.toArray();
  const resendRow = rows.find((row) => row.recordId === resent.id);
  const normalRow = rows.find((row) => row.recordId === unsent.id);
  assert.equal(resendRow.resend, true);
  assert.equal(normalRow.resend, undefined);
  assert.equal(resent.deviceId, meta.deviceId, "made on this device");

  const kept = await claimUnsentEvent(db.transactions, await db.transactions.get(resent.id), OWNER, resendRow.opId);
  assert.equal(kept.actorId, SALESPERSON);
  assert.equal((await db.transactions.get(resent.id)).actorId, SALESPERSON);

  const claimed = await claimUnsentEvent(db.transactions, await db.transactions.get(unsent.id), OWNER, normalRow.opId);
  assert.equal(claimed.actorId, OWNER);
  assert.equal((await db.transactions.get(unsent.id)).actorId, OWNER);
});
