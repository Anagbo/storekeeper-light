import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db, SCHEMA_V15, SCHEMA_V16, SCHEMA_V17, SCHEMA_V18 } from "../src/db/db.js";
import { createProduct } from "../src/db/products.js";
import { product } from "./helpers/builders.js";

// Data model 1B clean slate: a device below v15 loses its old (test) data once; v15 and later keep data.
const NAME = db.name;

// The last v14 schema, as a device has it today.
const V14 = {
  products: "++id, name, category, default_price, updatedAt, syncStatus, synced, [name+updatedAt], [syncStatus+updatedAt], [category+name]",
  transactions: "id, type, customerId, supplierId, createdAt, timestamp, updatedAt, syncStatus, synced, [type+createdAt], [syncStatus+createdAt], [createdAt+id], [type+timestamp], [synced+timestamp], [supplierId+createdAt]",
  debts: "id, customerId, customerName, customer_name, phone, customer_phone, status, amountPesewas, updatedAt, syncStatus, synced, [status+updatedAt], [customerName+status], [syncStatus+updatedAt], [status+updatedAt+id], [status+amountPesewas+id], [status+created_at], nextDueDate",
  customers: "id, customerId, name, nameLower, phone, totalDebtPesewas, createdAt, updatedAt",
  settings: "key",
  payments: "id, customerId, debtId, createdAt, paymentMethod, syncStatus, synced, [customerId+createdAt], [debtId+createdAt], [syncStatus+createdAt]",
  suppliers: "id, name, nameLower, phone, createdAt, updatedAt",
  planPayments: "id, planId, createdAt, status, method, [planId+createdAt]",
  draftSales: "id, status, flow, updatedAt",
  reminders: "id, customerId, nameLower, createdAt"
};

async function reset() {
  db.close();
  await Dexie.delete(NAME);
}

async function makeV14Device() {
  const old = new Dexie(NAME);
  old.version(14).stores(V14);
  await old.open();
  await old.table("products").bulkAdd([{ name: "Bread", default_price: 15 }, { name: "Rice", default_price: 2.5 }]);
  await old.table("transactions").add({ id: "sale-1", type: "sale", amountPesewas: 1500, createdAt: 100 });
  await old.table("customers").add({ id: "c-1", name: "Ama", nameLower: "ama", totalDebtPesewas: 0 });
  await old.table("settings").put({ key: "hideAmounts", value: true });
  await old.table("reminders").add({ id: "r-1", customerId: "c-1", nameLower: "ama", createdAt: 100 });
  assert.equal(old.verno, 14);
  old.close();
}

function primaryKeyOf(tableName) {
  return db.table(tableName).schema.primKey;
}

beforeEach(reset);
after(reset);

test("a v14 device is wiped once on the upgrade and gets the v15 tables empty (plus the v16 meta table and the v17 signatures and v18 stockEvents tables)", async () => {
  await makeV14Device();
  await db.open();
  assert.equal(db.verno, 18);
  assert.deepEqual(new Set(db.tables.map((table) => table.name)), new Set(Object.keys(SCHEMA_V18)));
  assert.deepEqual(Object.keys(SCHEMA_V16).filter((name) => !(name in SCHEMA_V15)), ["meta"]);
  assert.deepEqual(Object.keys(SCHEMA_V17).filter((name) => !(name in SCHEMA_V16)), ["signatures"]);
  assert.deepEqual(Object.keys(SCHEMA_V18).filter((name) => !(name in SCHEMA_V17)), ["stockEvents"]);
  for (const table of db.tables) assert.equal(await table.count(), 0, `${table.name} is empty`);
  // products: string primary key, no auto-increment, the indexes kept with the renamed price.
  assert.equal(primaryKeyOf("products").keyPath, "id");
  assert.equal(primaryKeyOf("products").auto, false);
  const indexes = new Set(db.products.schema.indexes.map((index) => index.name));
  for (const name of ["name", "category", "defaultPricePesewas", "updatedAt", "syncStatus", "synced", "[name+updatedAt]", "[syncStatus+updatedAt]", "[category+name]"]) {
    assert.ok(indexes.has(name), `products index ${name}`);
  }
  assert.ok(!indexes.has("default_price"));
});

test("after the upgrade a new item is saved with a UUID v7 id and found by it", async () => {
  await makeV14Device();
  await db.open();
  const saved = await createProduct({ name: "Milo", price: "12.50" });
  assert.match(saved.id, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(typeof saved.createdAt, "number");
  assert.equal((await db.products.get(saved.id)).name, "Milo");
});

test("a device older than v14 (here v4) is wiped the same way", async () => {
  const old = new Dexie(NAME);
  old.version(4).stores({ products: "++id, name", transactions: "id, type", debts: "id, status" });
  await old.open();
  await old.table("products").add({ name: "Bread" });
  old.close();
  await db.open();
  assert.equal(db.verno, 18);
  assert.equal(await db.products.count(), 0);
  assert.equal(await db.transactions.count(), 0);
});

test("GUARD: opening a database that is already v15 keeps its data", async () => {
  await db.open();
  const bread = product({ name: "Bread", defaultPricePesewas: 1500 });
  await db.products.add(bread);
  await db.transactions.add({ id: "sale-1", type: "sale", amountPesewas: 1500, createdAt: 100 });
  await db.settings.put({ key: "hideAmounts", value: true });
  db.close();

  // A reload: the same app code opens the same database again.
  await db.open();
  assert.deepEqual(await db.products.get(bread.id), bread);
  assert.equal(await db.transactions.count(), 1);
  assert.deepEqual(await db.settings.get("hideAmounts"), { key: "hideAmounts", value: true });
});

test("GUARD: a v15 database with data opens as v18 with the data intact and the meta, signatures and stockEvents tables added", async () => {
  // A device on v15, as 1B-1 left it.
  const v15 = new Dexie(NAME);
  v15.version(14.5).stores(Object.fromEntries(Object.keys(SCHEMA_V15).map((name) => [name, null])));
  v15.version(15).stores(SCHEMA_V15);
  await v15.open();
  const bread = product({ name: "Bread", defaultPricePesewas: 1500 });
  await v15.table("products").add(bread);
  await v15.table("transactions").add({ id: "sale-1", type: "sale", amountPesewas: 1500, createdAt: 100 });
  await v15.table("customers").add({ id: "c-1", name: "Ama", nameLower: "ama", totalDebtPesewas: 0 });
  await v15.table("settings").put({ key: "hideAmounts", value: true });
  await v15.table("reminders").add({ id: "r-1", customerId: "c-1", nameLower: "ama", createdAt: 100 });
  assert.equal(v15.verno, 15);
  v15.close();

  await db.open();
  assert.equal(db.verno, 18);
  assert.deepEqual(await db.products.get(bread.id), bread);
  assert.deepEqual(await db.transactions.get("sale-1"), { id: "sale-1", type: "sale", amountPesewas: 1500, createdAt: 100 });
  assert.deepEqual(await db.customers.get("c-1"), { id: "c-1", name: "Ama", nameLower: "ama", totalDebtPesewas: 0 });
  assert.deepEqual(await db.settings.get("hideAmounts"), { key: "hideAmounts", value: true });
  assert.equal(await db.reminders.count(), 1);
  assert.equal(await db.meta.count(), 0);
  assert.equal(await db.signatures.count(), 0);
  assert.equal(await db.stockEvents.count(), 0);
});

test("GUARD: a later version on top of v18 keeps the data (the wipe never runs again)", async () => {
  await db.open();
  const rice = product({ name: "Rice", defaultPricePesewas: 250 });
  await db.products.add(rice);
  db.close();

  // The same steps as db.js, plus an imagined v19 that adds an index.
  const later = new Dexie(NAME);
  later.version(14.5).stores(Object.fromEntries(Object.keys(SCHEMA_V15).map((name) => [name, null])));
  later.version(15).stores(SCHEMA_V15);
  later.version(16).stores(SCHEMA_V16);
  later.version(17).stores(SCHEMA_V17);
  later.version(18).stores(SCHEMA_V18);
  later.version(19).stores({ ...SCHEMA_V18, products: `${SCHEMA_V18.products}, createdAt` });
  await later.open();
  assert.equal(later.verno, 19);
  assert.deepEqual(await later.table("products").get(rice.id), rice);
  later.close();
});
