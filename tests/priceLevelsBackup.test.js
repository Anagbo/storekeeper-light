import "fake-indexeddb/auto";
import { TEST_SHOP, useTestShop } from "./helpers/backupShop.js";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { addThing, requeueAll } from "../src/db/envelope.js";
import { buildBackup, importDatabaseFromJson } from "../src/utils/backup.js";

// Price levels in a backup: the two tables are saved, restored and queued for sending; a backup made before
// them restores as before.

after(async () => {
  db.close();
  await db.delete();
});

beforeEach(async () => {
  await useTestShop();
  await Promise.all(["priceLevels", "itemPrices", "products", "outbox"].map((name) => db.table(name).clear()));
});

const file = (backup) => ({ text: async () => JSON.stringify(backup) });
const base = { id: "level-base", name: null, isBase: true, sort: 0, archivedAt: null, createdAt: 1 };
const wholesale = { id: "level-whole", name: "Wholesale", isBase: false, sort: 1, archivedAt: null, createdAt: 1 };
const price = { id: "price-1", productId: "item-1", priceLevelId: "level-whole", pricePesewas: 1000, createdAt: 1 };

async function shopWithLevels() {
  await addThing(db.priceLevels, { ...base });
  await addThing(db.priceLevels, { ...wholesale });
  await addThing(db.itemPrices, { ...price });
}

const levelsAndPrices = async () => [await db.priceLevels.toArray(), await db.itemPrices.toArray()];
const queued = async () => (await db.outbox.toArray()).filter((row) => ["priceLevels", "itemPrices"].includes(row.table))
  .map((row) => `${row.table} ${row.recordId}`).sort();
const ALL_QUEUED = ["itemPrices price-1", "priceLevels level-base", "priceLevels level-whole"];

test("backup: levels and item prices are saved, restored as they were and queued for sending", async () => {
  await shopWithLevels();
  const saved = await levelsAndPrices();
  const backup = await buildBackup();
  assert.equal(backup.data.priceLevels.length, 2);
  assert.equal(backup.data.itemPrices.length, 1);
  await Promise.all(["priceLevels", "itemPrices", "outbox"].map((name) => db.table(name).clear()));

  await importDatabaseFromJson(file(backup));

  assert.deepEqual(await levelsAndPrices(), saved);
  assert.deepEqual(await queued(), ALL_QUEUED);
  const rows = await db.outbox.toArray();
  assert.ok(rows.every((row) => !row.fields?.includes("deletedAt") || row.table !== "priceLevels"), "a level's deletedAt never leaves the phone");
});

test("backup: a customer's allowed levels are restored, and a customer without the list stays without it", async () => {
  await db.customers.clear();
  const ama = { id: "customer-1", name: "Ama", nameLower: "ama", priceLevelId: "level-whole", allowedPriceLevelIds: ["level-whole"], createdAt: 1 };
  const kofi = { id: "customer-2", name: "Kofi", nameLower: "kofi", createdAt: 1 };
  await addThing(db.customers, { ...ama });
  await addThing(db.customers, { ...kofi });
  const backup = await buildBackup();
  await db.customers.clear();

  await importDatabaseFromJson(file(backup));

  assert.deepEqual((await db.customers.get(ama.id)).allowedPriceLevelIds, ["level-whole"]);
  assert.equal("allowedPriceLevelIds" in (await db.customers.get(kofi.id)), false);
});

test("backup: after a restore, requeueAll still covers the two tables", async () => {
  await shopWithLevels();
  const backup = await buildBackup();
  await importDatabaseFromJson(file(backup));
  await db.outbox.clear();
  await requeueAll(db);
  assert.deepEqual(await queued(), ALL_QUEUED);
});

test("backup: a backup made before price levels restores, and this phone's levels and prices stay", async () => {
  await shopWithLevels();
  const saved = await levelsAndPrices();
  const backup = await buildBackup();
  delete backup.data.priceLevels;
  delete backup.data.itemPrices;
  await db.outbox.clear();

  await importDatabaseFromJson(file(backup));

  assert.deepEqual(await levelsAndPrices(), saved);
  assert.deepEqual(await queued(), []);
});

test("backup: an item price with a broken amount refuses the file and writes nothing", async () => {
  await shopWithLevels();
  const backup = await buildBackup();
  backup.data.itemPrices[0].pricePesewas = 10.5;
  await Promise.all(["priceLevels", "itemPrices"].map((name) => db.table(name).clear()));
  await assert.rejects(importDatabaseFromJson(file(backup)), /invalid amount/);
  assert.equal(await db.priceLevels.count() + await db.itemPrices.count(), 0);
});

test("backup: another shop's file is refused on a phone that has a level of its own", async () => {
  await shopWithLevels();
  const backup = await buildBackup();
  const other = "01900000-0000-7000-8000-0000000000c1";
  backup.shop = { ...TEST_SHOP, shopId: other, record: { ...TEST_SHOP.record, id: other, shopId: other } };
  await assert.rejects(importDatabaseFromJson(file(backup)), /different shop/);
});
