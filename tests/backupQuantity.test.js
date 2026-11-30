import "fake-indexeddb/auto";
import { useTestShop } from "./helpers/backupShop.js";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCashSale } from "../src/db/sales.js";
import { recordCreditSale } from "../src/db/debts.js";
import { BACKUP_FORMAT_VERSION, BackupVersionError, buildBackup, importDatabaseFromJson, OLDER_BACKUP_MESSAGE } from "../src/utils/backup.js";
import { productIdFor, saleLine } from "./helpers/builders.js";

// Data model 1E: backup format v4 carries sale lines with quantityMilli and unit; a v3 file (whole-
// number quantities) is refused before anything is written, with the 1D older-backup message.

const file = (backup) => ({ text: async () => JSON.stringify(backup) });

after(async () => {
  db.close();
  await db.delete();
});

beforeEach(async () => {
  await useTestShop();
  await Promise.all(["transactions", "payments", "debts", "customers", "products", "suppliers", "reminders", "signatures"].map((name) => db.table(name).clear()));
});

test("backup round trip keeps quantityMilli and unit on sale lines and on the credit sale", async () => {
  await recordCashSale({ amountPesewas: 1500, saleItems: [
    saleLine({ productId: productIdFor(1), name: "Rice", quantityMilli: 1500, unit: "kg", unitPricePesewas: 333 }),
    saleLine({ productId: productIdFor(2), name: "Bread", quantity: 2, unitPricePesewas: 500 })
  ] });
  await recordCreditSale({ name: "Ama", amountPesewas: 1250, itemDescription: "Oil", quantityMilli: 2500, unit: "litre" });
  const before = await db.transactions.toArray();
  const backup = await buildBackup();
  assert.equal(backup.formatVersion, BACKUP_FORMAT_VERSION);
  assert.equal(BACKUP_FORMAT_VERSION, 6, "v6 (1G-1) still carries quantityMilli and unit");

  await Promise.all(["transactions", "payments", "debts", "customers"].map((name) => db.table(name).clear()));
  await importDatabaseFromJson(file(backup));
  const after = await db.transactions.toArray();
  assert.deepEqual(after.sort((a, b) => a.id.localeCompare(b.id)), before.sort((a, b) => a.id.localeCompare(b.id)));
  const cash = after.find((row) => row.type === "sale" && row.paymentType === "cash");
  assert.deepEqual(JSON.parse(cash.items_json).map((line) => [line.quantityMilli, line.unit, line.total_amount]), [[1500, "kg", 500], [2000, "piece", 1000]]);
  const credit = after.find((row) => row.paymentType === "credit");
  assert.deepEqual([credit.quantityMilli, credit.unit], [2500, "litre"]);
});

test("a version 3 backup is refused with the older-backup message and nothing is written", async () => {
  await recordCashSale({ amountPesewas: 500 });
  const backup = await buildBackup();
  await db.transactions.clear();
  const error = await importDatabaseFromJson(file({ ...backup, formatVersion: 3 })).catch((caught) => caught);
  assert.ok(error instanceof BackupVersionError);
  assert.equal(error.message, OLDER_BACKUP_MESSAGE);
  assert.equal(await db.transactions.count(), 0);
});
