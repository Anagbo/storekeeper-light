import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { DEBT_CACHE_FIELDS } from "../src/db/debtLedger.js";
import { recordCashSale } from "../src/db/sales.js";
import { recordCreditSale } from "../src/db/debts.js";
import { createProduct } from "../src/db/products.js";
import { signCreditEvent } from "../src/db/signatures.js";
import { recordStockIn, setTrackStock } from "../src/db/stock.js";
import { updateThing } from "../src/db/envelope.js";
import { CACHE_FIELDS } from "../src/sync/syncedTables.js";
import { eventToWire, fromWire, thingToWire, toWire } from "../src/sync/wire.js";

// Client sync 1, step 4: toWire and fromWire agree with the server's contract fixtures
// (tests/fixtures/contract, a copy of the backend repo's contract/ folder).

const DIR = "tests/fixtures/contract";
const read = (path) => JSON.parse(readFileSync(`${DIR}/${path}`, "utf8"));
const files = (folder) => readdirSync(`${DIR}/${folder}`).filter((name) => name.endsWith(".json"));

beforeEach(async () => {
  db.close();
  await Dexie.delete(db.name);
  await db.open();
});
after(() => db.close());

for (const name of files("events")) {
  test(`wire: event fixture ${name} round-trips and toWire equals the fixture`, () => {
    const fixture = read(`events/${name}`);
    if (fixture.type === "attentionAck") {
      assert.throws(() => fromWire(fixture), /Unknown event type attentionAck/, "nothing on the phone makes or stores one yet");
      return;
    }
    const { table, record } = fromWire(fixture);
    assert.deepEqual(toWire(table, record), [fixture]);
  });
}

for (const name of files("things")) {
  test(`wire: thing fixture ${name} round-trips and toWire equals the fixture`, () => {
    const fixture = read(`things/${name}`);
    if (fixture.kind === "priceLevel" || fixture.kind === "itemPrice") {
      assert.throws(() => fromWire(fixture), /Unknown thing kind/, "no table on the phone yet (a pull skips it, tests/unknownKinds.test.js)");
      return;
    }
    const { table, record } = fromWire(fixture);
    assert.deepEqual(toWire(table, record), [fixture]);
    for (const [field, entry] of Object.entries(record.fieldClock)) {
      assert.deepEqual(entry, { t: fixture.at, d: fixture.deviceId }, field);
    }
  });
}

test("wire: the event type of each table, and a transaction keeps its own type in the payload", () => {
  const transaction = read("events/transaction.json");
  const { table, record } = fromWire(transaction);
  assert.equal(table, "transactions");
  assert.equal(record.type, "sale");
  assert.equal(typeof record.items_json, "string", "items_json stays a string");
  const tables = Object.fromEntries(files("events").filter((n) => n !== "attentionAck.json")
    .map((n) => { const f = read(`events/${n}`); return [f.type, fromWire(f).table]; }));
  assert.deepEqual(tables, { payment: "payments", reminder: "reminders", signature: "signatures", stockEvent: "stockEvents", transaction: "transactions" });
});

test("wire: the batch fixtures round-trip (debt collection events, merge and tombstone changes)", () => {
  const collection = read("batches/debt-collection.json");
  for (const event of collection.events) {
    const { table, record } = fromWire(event);
    assert.deepEqual(toWire(table, record), [event]);
  }
  for (const name of ["merge-two-devices-product.json", "tombstone-vs-older-update.json"]) {
    const batch = read(`batches/${name}`);
    for (const step of batch.changes) {
      const change = { id: batch.id, shopId: batch.shopId, kind: batch.kind, ...step };
      const { table, record } = fromWire(change);
      assert.deepEqual(toWire(table, record), [change]);
    }
  }
});

test("wire: cache fields are never sent nor taken from the server (cache-fields fixture)", () => {
  const batch = read("batches/cache-fields.json");
  for (const change of batch.things) {
    const { table, record } = fromWire(change);
    for (const field of CACHE_FIELDS[table]) assert.equal(field in record, false, `${table}.${field} not taken`);
    const caches = Object.fromEntries(CACHE_FIELDS[table].map((field) => [field, 1]));
    const [sent] = toWire(table, { ...record, ...caches });
    assert.deepEqual(sent.changes, batch.expectedData[change.id]);
  }
});

test("wire: the client's cache list is the app's (debts as DEBT_CACHE_FIELDS plus the removed total_owed)", () => {
  assert.deepEqual([...CACHE_FIELDS.debts].sort(), [...DEBT_CACHE_FIELDS, "total_owed"].sort());
  assert.deepEqual(CACHE_FIELDS.customers, ["totalDebtPesewas"]);
  assert.deepEqual(CACHE_FIELDS.products, ["onHandMilli"]);
});

test("wire: each changed field travels with its own time (fields grouped by clock)", () => {
  const record = {
    id: "p-1", shopId: "s-1", deviceId: "d-1", name: "Milo", defaultPricePesewas: 1300, createdAt: 1000, deletedAt: null, updatedAt: 3000,
    fieldClock: { name: { t: 2000, d: "d-1" }, defaultPricePesewas: { t: 3000, d: "d-1" }, createdAt: { t: 1000, d: "d-1" }, deletedAt: { t: 1000, d: "d-1" } }
  };
  assert.deepEqual(thingToWire("products", record, ["name", "defaultPricePesewas"]), [
    { id: "p-1", shopId: "s-1", kind: "product", deviceId: "d-1", at: 2000, changes: { name: "Milo" } },
    { id: "p-1", shopId: "s-1", kind: "product", deviceId: "d-1", at: 3000, changes: { defaultPricePesewas: 1300 } }
  ]);
  const { fieldClock: _clock, ...oldRecord } = record;
  assert.deepEqual(thingToWire("products", oldRecord, ["name"])[0].at, 3000, "no clock (old backup): updatedAt");
});

test("wire: records the app writes go out without caches, local-only fields or old sync markers", async () => {
  const rice = await createProduct({ name: "Rice", price: "9" });
  await setTrackStock(rice.id, true);
  await recordStockIn({ productId: rice.id, quantityMilli: 2000, unitCostPesewas: 800 });
  await recordCashSale({ amountPesewas: 900, saleItems: [{ productId: rice.id, name: "Rice", quantityMilli: 1000, unit: "piece", unitPricePesewas: 900, total_amount: 900 }] });
  const { transactionId, customerId } = await recordCreditSale({ name: "Ama", phone: "0241234567", amountPesewas: 6000, ghanaCardNumber: "GHA-123456789-0" });
  await signCreditEvent({ transactionId, strokes: [[[1, 2], [3, 4], [5, 6]]] });
  await updateThing(db.customers, customerId, { phone: "0201234567" });
  const local = ["syncStatus", "synced", "fieldClock", "nameLower", "ghanaCardNumber", "strokes"];
  for (const table of ["transactions", "payments", "signatures", "stockEvents", "products", "customers", "debts"]) {
    const forbidden = [...local, ...(CACHE_FIELDS[table] ?? [])];
    for (const record of await db.table(table).toArray()) {
      for (const wire of toWire(table, record)) {
        const body = wire.payload ?? wire.changes;
        for (const field of forbidden) assert.equal(field in body, false, `${table} sends ${field}`);
        assert.equal(JSON.stringify(wire).includes("GHA-123456789-0"), false, `${table} sends the Ghana Card number`);
        for (const time of [wire.createdAt, wire.at, body.createdAt].filter((value) => value !== undefined)) {
          assert.ok(Number.isSafeInteger(time) && time > 1_577_836_800_000, `${table} time is epoch ms`);
        }
      }
    }
  }
  const sale = (await db.transactions.toArray()).find((record) => record.type === "sale");
  assert.equal(typeof eventToWire("transactions", sale).payload.items_json, "string");
  const [customer] = await db.customers.toArray();
  const changes = toWire("customers", customer);
  assert.ok(changes.length >= 2, "the phone edit travels with its own later time");
});

test("wire: the fixture's Other amount line is exactly the line the app sends", async () => {
  const fixture = JSON.parse(read("events/transaction.json").payload.items_json).find((line) => line.productId === null);
  await recordCashSale({
    amountPesewas: 900,
    saleItems: [{ productId: null, name: "Other amount", subtitle: "From Sell", quantityMilli: 1000, unit: "piece", unitPricePesewas: 900 }]
  });
  const [sale] = await db.transactions.toArray();
  assert.deepEqual(JSON.parse(eventToWire("transactions", sale).payload.items_json), [fixture]);
});
