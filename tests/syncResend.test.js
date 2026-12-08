import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { getMeta } from "../src/db/meta.js";
import { REQUEUE_CHUNK, addEvent, addThing, claimUnsentEvent, requeueAll, writeRestoredRecords } from "../src/db/envelope.js";
import { pullOnce } from "../src/sync/pull.js";
import { pushOnce, readSyncState, saveSyncState } from "../src/sync/push.js";
import { resendProgress, startResend } from "../src/sync/resend.js";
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

// One record (or more) in every synced table; a salesperson's sale made on this device among them.
async function fillEveryTable() {
  const customer = { name: "Ama", phone: "0241234567", createdAt: AT };
  await addThing(db.customers, customer);
  const product = { name: "Milo 400g", defaultPricePesewas: 1200, createdAt: AT };
  await addThing(db.products, product);
  await addThing(db.suppliers, { name: "Kofi Supplies", createdAt: AT });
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
  assert.equal(await db.transactions.get(theirs.id), undefined, "the stale cursor hides it");
  assert.equal((await readSyncState(db)).cursor, 5_000);

  await startResend(db);
  assert.equal((await readSyncState(db)).cursor, 0);
  await pullOnce(meta.shopId, { fetchPage: other.fetchPage, database: db });
  assert.equal((await db.transactions.get(theirs.id))?.amountPesewas, 700);
  assert.equal((await readSyncState(db)).cursor, 1);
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
