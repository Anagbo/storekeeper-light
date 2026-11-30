import "fake-indexeddb/auto";
import { useTestShop } from "./helpers/backupShop.js";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCashSale } from "../src/db/sales.js";
import { recordStockAdjust, recordStockCount, recordStockIn, reverseStockEvent } from "../src/db/stock.js";
import { BACKUP_FORMAT_VERSION, BackupVersionError, buildBackup, importDatabaseFromJson, OLDER_BACKUP_MESSAGE } from "../src/utils/backup.js";
import { checkLedgerConsistency } from "../src/utils/consistency.js";
import { product, saleLine, stockEvent } from "./helpers/builders.js";

// Data model 1F: backup format v5 carries the stockEvents table; restore works on-hand out again from
// the events and sales (never from the file) without moving any item's updatedAt. A v4 file is refused.

const file = (backup) => ({ text: async () => JSON.stringify(backup) });
const TABLES = ["transactions", "payments", "debts", "customers", "products", "suppliers", "reminders", "signatures", "stockEvents"];

after(async () => {
  db.close();
  await db.delete();
});

beforeEach(async () => {
  await useTestShop();
  await Promise.all(TABLES.map((name) => db.table(name).clear()));
});

async function shopWithStock() {
  const rice = product({ name: "Rice", trackStock: true, defaultPricePesewas: 500, updatedAt: 100 });
  const oil = product({ name: "Oil", unit: "litre", trackStock: true, updatedAt: 200 });
  const bread = product({ name: "Bread", updatedAt: 300 });
  await db.products.bulkAdd([rice, oil, bread]);
  await recordStockIn({ productId: rice.id, quantityMilli: 10_000 });
  await recordStockIn({ productId: oil.id, quantityMilli: 4_500 });
  const spoilt = await recordStockAdjust({ productId: rice.id, signedQuantityMilli: -2_000, reason: "expired" });
  await reverseStockEvent({ stockEventId: spoilt.id });
  await recordStockCount({ productId: oil.id, countedQuantityMilli: 4_000 });
  await recordCashSale({ amountPesewas: 1_500, saleItems: [saleLine({ productId: rice.id, name: "Rice", quantity: 3, unitPricePesewas: 500 })] });
  return { rice, oil, bread };
}

test("backup round trip: stock events, items and the derived on-hand come back the same", async () => {
  const { rice, oil, bread } = await shopWithStock();
  const before = { products: await db.products.toArray(), stockEvents: await db.stockEvents.toArray() };
  assert.deepEqual(before.products.map((item) => item.onHandMilli), [7_000, 4_000, undefined]);

  const backup = await buildBackup();
  assert.equal(backup.formatVersion, BACKUP_FORMAT_VERSION);
  assert.equal(BACKUP_FORMAT_VERSION, 7, "v7 (1H-1) still carries the stock events");
  assert.equal(backup.data.stockEvents.length, 5);
  await Promise.all(TABLES.map((name) => db.table(name).clear()));

  const result = await importDatabaseFromJson(file(backup));
  assert.equal(result.stockEvents, 5);
  const byId = (rows) => rows.sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(byId(await db.stockEvents.toArray()), byId(before.stockEvents));
  assert.deepEqual(byId(await db.products.toArray()), byId(before.products));
  assert.equal((await db.products.get(rice.id)).updatedAt, 100);
  assert.equal("onHandMilli" in await db.products.get(bread.id), false);
  assert.equal((await db.products.get(oil.id)).onHandMilli, 4_000);
  assert.deepEqual((await checkLedgerConsistency()).issues, []);
});

test("after a restore the cache equals the derived sum, whatever the file said; updatedAt does not move", async () => {
  const { rice, oil } = await shopWithStock();
  const backup = await buildBackup();
  backup.data.products = backup.data.products.map((item) => (item.trackStock ? { ...item, onHandMilli: 999_000 } : item));
  await Promise.all(TABLES.map((name) => db.table(name).clear()));
  await importDatabaseFromJson(file(backup));
  const [storedRice, storedOil] = await db.products.bulkGet([rice.id, oil.id]);
  assert.deepEqual([storedRice.onHandMilli, storedOil.onHandMilli], [7_000, 4_000]);
  assert.deepEqual([storedRice.updatedAt, storedOil.updatedAt], [100, 200]);
  assert.deepEqual((await checkLedgerConsistency()).issues, []);
});

test("a restore onto a phone with the same events adds nothing twice and keeps on-hand right", async () => {
  const { rice } = await shopWithStock();
  const backup = await buildBackup();
  await importDatabaseFromJson(file(backup));
  assert.equal(await db.stockEvents.count(), 5);
  assert.equal((await db.products.get(rice.id)).onHandMilli, 7_000);
});

test("a bad stock record, or one for an item not in the file, refuses the whole file", async () => {
  const { rice } = await shopWithStock();
  const backup = await buildBackup();
  for (const bad of [stockEvent({ productId: rice.id, kind: "adjust", reason: "stolen" }), stockEvent({ productId: "not-in-file" })]) {
    await assert.rejects(importDatabaseFromJson(file({ ...backup, data: { ...backup.data, stockEvents: [...backup.data.stockEvents, bad] } })), /stock record/);
  }
});

test("a version 4 backup is refused with the older-backup message and nothing is written", async () => {
  await shopWithStock();
  const backup = await buildBackup();
  await Promise.all(TABLES.map((name) => db.table(name).clear()));
  const error = await importDatabaseFromJson(file({ ...backup, formatVersion: 4 })).catch((caught) => caught);
  assert.ok(error instanceof BackupVersionError);
  assert.equal(error.message, OLDER_BACKUP_MESSAGE);
  assert.equal(await db.stockEvents.count(), 0);
  assert.equal(await db.products.count(), 0);
});
