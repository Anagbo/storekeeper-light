import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db, SCHEMA_V15, SCHEMA_V16, SCHEMA_V17, SCHEMA_V18, SHOP_SCHEMA, SHOP_SCHEMA_VERSION, TEST_SHOP_DATABASE_NAME } from "../src/db/db.js";
import { createProduct } from "../src/db/products.js";
import { product } from "./helpers/builders.js";

// Data model 1G-1: a shop database starts at the full schema (version 2 since 1H-1 dropped unused
// indexes on removed duplicate fields; the v15 to v18 steps are
// kept in db.js as the record of what each step added). The old single database is not upgraded: it
// is deleted at start (tests/shops.test.js).
const NAME = db.name;

async function reset() {
  db.close();
  await Dexie.delete(NAME);
}

function primaryKeyOf(tableName) {
  return db.table(tableName).schema.primKey;
}

beforeEach(reset);
after(reset);

test("with no shop opened, tests reach the default test shop database", () => {
  assert.equal(NAME, TEST_SHOP_DATABASE_NAME);
  assert.equal(NAME, "storekeeper-shop-test");
});

test("a shop database has every table of v18 plus the shop record, the sync tables and the price levels, at version 5", async () => {
  await db.open();
  assert.equal(SHOP_SCHEMA_VERSION, 5);
  assert.equal(db.verno, 5);
  assert.deepEqual(new Set(db.tables.map((table) => table.name)), new Set(Object.keys(SHOP_SCHEMA)));
  assert.deepEqual(Object.keys(SHOP_SCHEMA).filter((name) => !(name in SCHEMA_V18)), ["shop", "outbox", "syncState", "syncRejected", "priceLevels", "itemPrices"]);
  assert.deepEqual(Object.keys(SCHEMA_V16).filter((name) => !(name in SCHEMA_V15)), ["meta"]);
  assert.deepEqual(Object.keys(SCHEMA_V17).filter((name) => !(name in SCHEMA_V16)), ["signatures"]);
  assert.deepEqual(Object.keys(SCHEMA_V18).filter((name) => !(name in SCHEMA_V17)), ["stockEvents"]);
  for (const table of db.tables) assert.equal(await table.count(), 0, `${table.name} is empty`);
  // products: string primary key, no auto-increment.
  assert.equal(primaryKeyOf("products").keyPath, "id");
  assert.equal(primaryKeyOf("products").auto, false);
  const indexes = new Set(db.products.schema.indexes.map((index) => index.name));
  for (const name of ["name", "category", "defaultPricePesewas", "updatedAt", "syncStatus", "synced", "[name+updatedAt]", "[syncStatus+updatedAt]", "[category+name]"]) {
    assert.ok(indexes.has(name), `products index ${name}`);
  }
  assert.equal(primaryKeyOf("shop").keyPath, "id");
});

test("a new item is saved with a UUID v7 id and found by it", async () => {
  await db.open();
  const saved = await createProduct({ name: "Milo", price: "12.50" });
  assert.match(saved.id, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(typeof saved.createdAt, "number");
  assert.equal((await db.products.get(saved.id)).name, "Milo");
});

test("GUARD: opening a shop database again keeps its data", async () => {
  await db.open();
  const bread = product({ name: "Bread", defaultPricePesewas: 1500 });
  await db.products.add(bread);
  await db.transactions.add({ id: "sale-1", type: "sale", amountPesewas: 1500, createdAt: 100 });
  await db.settings.put({ key: "sellMode", value: "items" });
  db.close();

  // A reload: the same app code opens the same database again.
  await db.open();
  assert.deepEqual(await db.products.get(bread.id), bread);
  assert.equal(await db.transactions.count(), 1);
  assert.deepEqual(await db.settings.get("sellMode"), { key: "sellMode", value: "items" });
});

test("1H-1 GUARD: a version 1 shop database opens at the current version and keeps its records", async () => {
  const first = new Dexie(NAME);
  first.version(1).stores({ ...SCHEMA_V18, shop: "id" });
  await first.open();
  await first.table("debts").add({ id: "debt-1", customerId: "c1", status: "unpaid", amountPesewas: 500, createdAt: 1, updatedAt: 1 });
  await first.table("transactions").add({ id: "sale-1", type: "sale", amountPesewas: 1500, createdAt: 100 });
  first.close();

  await db.open();
  assert.equal(db.verno, SHOP_SCHEMA_VERSION);
  assert.equal((await db.debts.get("debt-1")).amountPesewas, 500);
  assert.equal(await db.transactions.count(), 1);
  assert.equal(db.debts.schema.indexes.some((index) => index.name.includes("created_at")), false);
  assert.equal(db.transactions.schema.indexes.some((index) => index.name.includes("timestamp")), false);
});

test("GUARD: a later version on top of version 1 keeps the data", async () => {
  await db.open();
  const rice = product({ name: "Rice", defaultPricePesewas: 250 });
  await db.products.add(rice);
  db.close();

  // The same step as db.js, plus an imagined version 2 that adds an index.
  const later = new Dexie(NAME);
  later.version(1).stores(SHOP_SCHEMA);
  later.version(2).stores({ ...SHOP_SCHEMA, products: `${SHOP_SCHEMA.products}, nameLower` });
  await later.open();
  assert.deepEqual(await later.table("products").get(rice.id), rice);
  later.close();
});
