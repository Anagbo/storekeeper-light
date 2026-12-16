import "fake-indexeddb/auto";
import { useTestShop } from "./helpers/backupShop.js";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { createProduct } from "../src/db/products.js";
import { recordStockArrived } from "../src/db/stock.js";
import { buildBackup, importDatabaseFromJson } from "../src/utils/backup.js";

// Stock batches: deliveryId, opening, arrivedAt and the delivery cost survive a backup and restore.
const TABLES = ["transactions", "payments", "debts", "customers", "products", "suppliers", "reminders", "signatures", "stockEvents"];

after(async () => {
  db.close();
  await db.delete();
});

beforeEach(async () => {
  await useTestShop();
  await Promise.all(TABLES.map((name) => db.table(name).clear()));
});

test("a backup restore keeps deliveryId, opening, arrivedAt and the event cost", async () => {
  const bread = await createProduct({ name: "Bread", price: "5", cost: "3", stock: { trackStock: true, unit: "piece", lowStockAtMilli: null, countedQuantityMilli: 4000 } });
  await recordStockArrived({ lines: [{ productId: bread.id, quantityMilli: 2000 }], arrivedAt: new Date(2026, 11, 1).getTime() });
  const before = (await db.stockEvents.toArray()).sort((a, b) => a.id.localeCompare(b.id));
  assert.equal(before.some((event) => event.opening === true), true);
  assert.equal(before.some((event) => typeof event.deliveryId === "string"), true);
  const backup = await buildBackup();
  await Promise.all(TABLES.map((name) => db.table(name).clear()));
  await importDatabaseFromJson({ text: async () => JSON.stringify(backup) });
  const after = (await db.stockEvents.toArray()).sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(after, before);
  assert.equal((await db.products.get(bread.id)).onHandMilli, 6000);
});
