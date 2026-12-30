import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { after, beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { db } from "../src/db/db.js";
import { addEvent, addThing, bulkAddThings, putThing, updateThing, writeCache, writePulledRecords, writeRestoredRecords } from "../src/db/envelope.js";
import { recordCashSale } from "../src/db/sales.js";
import { recordCreditSale, recordDebtCollection, undoDebtCollection } from "../src/db/debts.js";
import { correctDebtBalance, recomputeDebtCache, recordManualDebt, updateCustomerProfile } from "../src/db/debtLedger.js";
import { recordExpense, recordSupplierPayment } from "../src/db/suppliers.js";
import { recordReminderSent } from "../src/db/reminders.js";
import { upsertCustomer } from "../src/db/customers.js";
import { addStarterProducts, createProduct, removeProduct, restoreProduct, updateProduct } from "../src/db/products.js";
import { signCreditEvent } from "../src/db/signatures.js";
import { recomputeOnHand, recordStockAdjust, recordStockCount, recordStockIn, reverseStockEvent, setTrackStock } from "../src/db/stock.js";
import { closeShop, createShop, openShop, saveShopName, updateShopFields } from "../src/db/shops.js";
import { EVENT_TABLES, SYNCED_TABLE_NAMES, THING_TABLES } from "../src/sync/syncedTables.js";
import { product } from "./helpers/builders.js";

// Client sync 1, step 2: every write to a synced table queues exactly one outbox row in the same
// transaction (src/db/envelope.js is the one writer); cache-only writes and pulled records never do.

beforeEach(async () => {
  db.close();
  await Dexie.delete(db.name);
  await db.open();
});
after(() => db.close());

// --- 1. Source scan: no write to a synced table outside the central writer ---

const WRITE_METHODS = "add|put|update|bulkAdd|bulkPut|bulkUpdate|delete|bulkDelete|clear|modify";
const SYNCED = SYNCED_TABLE_NAMES.join("|");
// A write whose receiver is a synced table (db.products.put), a table picked by name
// (db.table(name).put, db[name].put) or a variable called table (table.bulkPut).
const SYNCED_WRITE = new RegExp(`(?:\\.(?:${SYNCED})|\\btable|\\.table\\([^)]*\\)|\\])\\.(?:${WRITE_METHODS})\\(`, "g");
// Raw IndexedDB writes (outside Dexie).
const RAW_IDB = /\bobjectStore\(/g;

// The one writer. (The old sync in useSync.js and sw.js was removed in client sync 2.)
const ALLOWED = new Map([
  ["src/db/envelope.js", "the central writer"],
  // Same envelope, clocks and outbox rows; tests/uploadSaveItems.test.js and uploadSaveStock.test.js compare them.
  ["src/db/envelopeBulk.js", "the central writer for one save of many items (an upload)"],
  // Writes no record: tests/viewerShopsLoad.test.js (a copy with something unsent is left as it is).
  ["src/db/viewerCopies.js", "empties the copy of a shop of the owner who may only look, before it is loaded anew"]
]);

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(js|jsx|mjs)$/.test(entry.name) ? [path] : [];
  });
}

function lineOf(text, index) {
  return text.slice(0, index).split("\n").length;
}

test("outbox scan: every write to a synced table goes through the central writer (src/db/envelope.js)", () => {
  const found = [];
  for (const file of sourceFiles("src")) {
    const name = relative(".", file).replaceAll("\\", "/");
    const text = readFileSync(file, "utf8");
    for (const pattern of [SYNCED_WRITE, RAW_IDB]) {
      for (const match of text.matchAll(pattern)) {
        if (!ALLOWED.has(name)) found.push(`${name}:${lineOf(text, match.index)} ${match[0]}`);
      }
    }
  }
  assert.deepEqual(found, [], "write to a synced table outside src/db/envelope.js");
});

test("outbox scan: the scan sees the writes it is meant to catch", () => {
  const samples = ["db.products.put(x)", "database.shop.put(r)", "table.bulkPut(rows)", "db.table(name).add(r)", "db[tableName].update(id, c)", "database.stockEvents.bulkAdd(r)"];
  for (const sample of samples) assert.ok(sample.match(SYNCED_WRITE), sample);
  for (const sample of ["db.settings.put(x)", "appDb.shops.add(r)", "db.draftSales.delete(id)", "seen.add(id)", "db.outbox.add(row)"]) {
    assert.equal(sample.match(SYNCED_WRITE), null, sample);
  }
});

// --- 2. The writer itself: one row per write, in the same transaction ---

async function outboxRows() {
  return db.outbox.orderBy("opId").toArray();
}

test("outbox: addEvent queues one event row; addThing, bulkAddThings and putThing one thing row each", async () => {
  await addEvent(db.payments, { customerId: "c-1", amountPesewas: 100, signedAmountPesewas: -100, createdAt: 10 });
  await addThing(db.customers, { name: "Ama", phone: "", nameLower: "ama", totalDebtPesewas: 0, createdAt: 20 });
  await bulkAddThings(db.products, [product({ name: "Bread" }), product({ name: "Rice" })]);
  await putThing(db.suppliers, { id: "s-1", name: "Kofi", phone: "", createdAt: 30, updatedAt: 30, deletedAt: null });
  const rows = await outboxRows();
  assert.deepEqual(rows.map((row) => [row.table, row.kind]), [
    ["payments", "event"], ["customers", "thing"], ["products", "thing"], ["products", "thing"], ["suppliers", "thing"]
  ]);
  for (const row of rows) {
    assert.equal(row.tries, 0);
    assert.equal(row.lastError, "");
    assert.equal(typeof row.createdAt, "number");
    assert.ok(row.recordId);
  }
  const customerRow = rows[1];
  assert.deepEqual(customerRow.fields.sort(), ["createdAt", "deletedAt", "name", "phone"], "cache and local fields are not queued");
  assert.equal("fields" in rows[0], false);
});

test("outbox: an update queues only when a merged field really changes, and names those fields", async () => {
  const id = await addThing(db.customers, { name: "Ama", phone: "", nameLower: "ama", ghanaCardNumber: "", totalDebtPesewas: 0, createdAt: 20 });
  await db.outbox.clear();
  await updateThing(db.customers, id, { phone: "0241234567", updatedAt: 30 });
  await updateThing(db.customers, id, { phone: "0241234567", updatedAt: 40 });
  await updateThing(db.customers, id, { ghanaCardNumber: "GHA-1", updatedAt: 50 });
  const rows = await outboxRows();
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].fields, ["phone"]);
});

test("outbox: cache-only writes and pulled records never queue", async () => {
  const id = await addThing(db.customers, { name: "Ama", phone: "", totalDebtPesewas: 0, createdAt: 20 });
  await db.outbox.clear();
  await writeCache(db.customers, id, { totalDebtPesewas: 500 });
  await writePulledRecords(db.products, [product({ name: "From the server" })]);
  assert.equal(await db.outbox.count(), 0);
});

test("outbox: the row and the record are one transaction (a failed save leaves neither)", async () => {
  await assert.rejects(db.transaction("rw", db.transactions, async () => {
    await addEvent(db.transactions, { type: "sale", amountPesewas: 100, items_json: "[]", createdAt: 1 });
    throw new Error("cancelled");
  }), /cancelled/);
  assert.equal(await db.transactions.count(), 0);
  assert.equal(await db.outbox.count(), 0);
});

test("outbox: a restore queues each restored record once", async () => {
  const restored = product({ name: "Bread" });
  await writeRestoredRecords(db.products, [restored]);
  await writeRestoredRecords(db.reminders, [{ id: "r-1", customerId: "c-1", createdAt: 1 }], { add: true });
  assert.deepEqual((await outboxRows()).map((row) => [row.table, row.recordId]), [["products", restored.id], ["reminders", "r-1"]]);
});

// --- 3. Every app writer: each event has exactly one row, each thing at least one, nothing else ---

const STROKES = [[[100, 200], [150, 260], [220, 300]], [[400, 400], [500, 450]]];
const creditSale = (extra = {}) => recordCreditSale({ name: "Ama", amountPesewas: 1000, ...extra });

async function trackedRice() {
  const rice = await createProduct({ name: "Rice", price: "9" });
  await setTrackStock(rice.id, true);
  return rice;
}

const WRITERS = [
  ["cash sale", () => recordCashSale({ amountPesewas: 1500 })],
  ["credit sale with a payment today", () => creditSale({ initialPaymentPesewas: 300 })],
  ["instalment sale", () => creditSale({ installmentPlan: { isInstallmentPlan: true, installmentAmount: 200, frequency: "weekly", nextDueDate: "2099-01-01", installmentsRemaining: 5 } })],
  ["debt collection and undo", async () => {
    const { debtId } = await creditSale();
    const collection = await recordDebtCollection({ debtId, parts: [{ paymentMethod: "cash", amountPesewas: 400 }] });
    await undoDebtCollection({ collectionId: collection.collectionId, now: Date.now() + 1000 });
  }],
  ["manual debt and correction", async () => {
    const { debt } = await recordManualDebt({ name: "Kofi", amountPesewas: 5000 });
    await correctDebtBalance({ debtId: debt.id, expectedUpdatedAt: debt.updatedAt, newBalancePesewas: 3000, reasonCode: "wrong_amount" });
  }],
  ["customer profile", async () => {
    const ama = await upsertCustomer({ name: "Ama", now: 100 });
    await upsertCustomer({ customerId: ama.id, phone: "0241234567", now: 200 });
    await updateCustomerProfile({ customerId: ama.id, name: "Ama Mensah", now: 300 });
  }],
  ["expense and supplier payment", async () => {
    await recordExpense({ amountPesewas: 800, paidAmountPesewas: 0, category: "stock", newSupplier: { name: "Market" }, payBy: "2099-01-01" });
    const [supplier] = await db.suppliers.toArray();
    await recordSupplierPayment({ supplierId: supplier.id, amountPesewas: 300, paidWith: "cash" });
  }],
  ["reminder", async () => { const { customerId } = await creditSale(); await recordReminderSent({ customerId, customerName: "Ama" }); }],
  ["signature", async () => {
    const { transactionId } = await creditSale({ name: "Abena", amountPesewas: 6000 });
    await signCreditEvent({ transactionId, strokes: STROKES });
  }],
  ["stock events", async () => {
    const rice = await trackedRice();
    const stockIn = await recordStockIn({ productId: rice.id, quantityMilli: 2000 });
    await recordStockCount({ productId: rice.id, countedQuantityMilli: 1000 });
    await recordStockAdjust({ productId: rice.id, signedQuantityMilli: -500, reason: "damaged" });
    await reverseStockEvent({ stockEventId: stockIn.id });
  }],
  ["products", async () => {
    const milo = await createProduct({ name: "Milo", price: "12.50" });
    await updateProduct(milo.id, { name: "Milo tin", price: "13" });
    await removeProduct(milo.id);
    await restoreProduct(milo.id);
    await addStarterProducts(["Bread"]);
  }],
  ["shop settings", async () => {
    await updateShopFields({ momoReceivingNumber: "0241234567" });
    await saveShopName("Ama’s Provisions");
  }]
];

for (const [name, run] of WRITERS) {
  test(`outbox: ${name} queues every record it writes, each event exactly once`, async () => {
    await run();
    const rows = await outboxRows();
    const recordIds = new Set();
    for (const table of SYNCED_TABLE_NAMES) {
      for (const record of await db.table(table).toArray()) {
        recordIds.add(record.id);
        const mine = rows.filter((row) => row.recordId === record.id);
        if (table in EVENT_TABLES) assert.equal(mine.length, 1, `${table} ${record.type ?? record.kind ?? ""} has one row`);
        else assert.ok(mine.length >= 1, `${table} ${record.name ?? record.id} is queued`);
        for (const row of mine) {
          assert.equal(row.table, table);
          assert.equal(row.kind, table in THING_TABLES ? "thing" : "event");
        }
      }
    }
    for (const row of rows) assert.ok(recordIds.has(row.recordId), `row ${row.table} ${row.recordId} names a stored record`);
  });
}

test("outbox: a product create, edit, removal and restore queue one row each", async () => {
  const milo = await createProduct({ name: "Milo", price: "12.50" });
  await updateProduct(milo.id, { name: "Milo tin", price: "12.50" });
  await removeProduct(milo.id);
  await restoreProduct(milo.id);
  const rows = (await outboxRows()).filter((row) => row.recordId === milo.id);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows[1].fields, ["name"], "only the name changed");
  assert.deepEqual(rows[2].fields, ["deletedAt"]);
  assert.deepEqual(rows[3].fields, ["deletedAt"]);
});

test("outbox: recomputing caches (debt balance, on hand) queues nothing", async () => {
  const { customerId } = await creditSale();
  const rice = await trackedRice();
  await recordStockIn({ productId: rice.id, quantityMilli: 2000 });
  await db.outbox.clear();
  await db.customers.update(customerId, { totalDebtPesewas: 1 });
  await db.products.update(rice.id, { onHandMilli: 1 });
  await recomputeDebtCache(customerId);
  await recomputeOnHand(null);
  assert.equal((await db.customers.get(customerId)).totalDebtPesewas, 1000);
  assert.equal((await db.products.get(rice.id)).onHandMilli, 2000);
  assert.equal(await db.outbox.count(), 0);
});

test("outbox: a new shop's record is queued in its own database", async () => {
  await closeShop();
  const shop = await createShop("Kiosk");
  await openShop(shop.id);
  const rows = await db.outbox.toArray();
  assert.deepEqual(rows.map((row) => [row.table, row.recordId, row.kind]), [["shop", shop.id, "thing"]]);
  assert.ok(rows[0].fields.includes("name"));
  await closeShop();
  db.close();
  await Dexie.delete(`storekeeper-shop-${shop.id}`);
  await appDb.shops.clear();
});
