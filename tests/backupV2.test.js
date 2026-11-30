import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { appDb } from "../src/db/appDb.js";
import { getMeta, META_KEY } from "../src/db/meta.js";
import { recordCashSale } from "../src/db/sales.js";
import { recordCreditSale } from "../src/db/debts.js";
import { recordReminderSent } from "../src/db/reminders.js";
import { createProduct } from "../src/db/products.js";
import { recordExpense } from "../src/db/suppliers.js";
import { BACKUP_FORMAT_VERSION, BackupShopError, BackupVersionError, buildBackup, importDatabaseFromJson } from "../src/utils/backup.js";
import { posText as t } from "../src/pos/i18n.js";

const TABLES = ["transactions", "customers", "debts", "products", "payments", "suppliers", "reminders"];
const file = (backup) => ({ text: async () => JSON.stringify(backup) });

async function freshDevice() {
  db.close();
  await Dexie.delete(db.name);
  await db.open();
}

async function seed() {
  await createProduct({ name: "Milo", price: "12.50" });
  await recordCashSale({ amountPesewas: 1500 });
  const { customerId } = await recordCreditSale({ name: "Ama", amountPesewas: 1000, initialPaymentPesewas: 300 });
  await recordReminderSent({ customerId, customerName: "Ama" });
  await recordExpense({ amountPesewas: 800, paidAmountPesewas: 0, category: "stock", newSupplier: { name: "Market" }, payBy: "2099-01-01" });
}

async function allRecords() {
  return Object.fromEntries(await Promise.all(TABLES.map(async (name) => [name, await db.table(name).toArray()])));
}

beforeEach(freshDevice);
after(() => db.close());

test("backup v2: formatVersion 2 with a shop header (shopId, localOwnerActorId, never deviceId)", async () => {
  const meta = await getMeta();
  await seed();
  const backup = await buildBackup();
  assert.equal(backup.formatVersion, BACKUP_FORMAT_VERSION);
  // v6 (1G-1) adds the shop record (the shop name); still never the device id.
  const { record, ...header } = backup.shop;
  assert.deepEqual(header, { shopId: meta.shopId, localOwnerActorId: meta.localOwnerActorId });
  assert.equal(record.id, meta.shopId);
  // 1H-1: the shop record carries its own envelope (deviceId = the device that made it), as every
  // record does; the header itself still never names this device.
  assert.equal(JSON.stringify(header).includes(meta.deviceId), false);
  assert.equal(backup.data.transactions[0].shopId, meta.shopId, "whole records travel with their envelope");
});

test("backup v2: round trip into an empty database keeps every record equal, envelope fields included", async () => {
  await seed();
  const backup = JSON.parse(JSON.stringify(await buildBackup()));
  const before = await allRecords();
  await freshDevice();
  await importDatabaseFromJson(file(backup));
  const restored = await allRecords();
  const byId = (list) => [...list].sort((a, b) => a.id.localeCompare(b.id));
  // Restore works out each customer's total owed again (as before v2), which sets updatedAt to the
  // restore time; every other field, the envelope included, is the file's.
  const withoutUpdatedAt = ({ updatedAt, ...rest }) => rest;
  for (const name of TABLES) {
    if (name === "customers") {
      assert.deepEqual(byId(restored[name]).map(withoutUpdatedAt), byId(before[name]).map(withoutUpdatedAt), name);
      for (const [index, customer] of byId(restored[name]).entries()) assert.ok(customer.updatedAt >= byId(before[name])[index].updatedAt);
    } else {
      assert.deepEqual(byId(restored[name]), byId(before[name]), name);
    }
  }
  assert.ok(restored.transactions.every((record) => record.shopId === backup.shop.shopId && record.v === 1 && record.actorId));
});

test("backup v2: restore sets the shop and owner from the file and keeps this device's deviceId and installId", async () => {
  await seed();
  const backup = await buildBackup();
  await freshDevice();
  const target = await getMeta();
  assert.notEqual(target.shopId, backup.shop.shopId);
  await importDatabaseFromJson(file(backup));
  const after = await getMeta();
  assert.equal(after.shopId, backup.shop.shopId);
  assert.equal(after.localOwnerActorId, backup.shop.localOwnerActorId);
  assert.equal(after.deviceId, target.deviceId);
  assert.equal(after.installId, target.installId);
  assert.deepEqual(await db.meta.get(META_KEY), after);
  // A new sale on this device now belongs to the restored shop, made by this device.
  const sale = await recordCashSale({ amountPesewas: 500 });
  assert.equal(sale.shopId, backup.shop.shopId);
  assert.equal(sale.deviceId, target.deviceId);
});

test("backup v2: refuses version 1 and 3 before writing anything", async () => {
  await seed();
  const backup = await buildBackup();
  await freshDevice();
  const meta = await getMeta();
  for (const formatVersion of [1, 2, 3, BACKUP_FORMAT_VERSION + 1]) {
    await assert.rejects(importDatabaseFromJson(file({ ...backup, formatVersion })), BackupVersionError);
  }
  for (const name of TABLES) assert.equal(await db.table(name).count(), 0, name);
  assert.deepEqual(await getMeta(), meta);
  assert.match(t("backup.otherVersion"), /different version of the app and cannot be restored/);
});

test("backup v2: a device holding data for a different shop refuses before writing anything", async () => {
  await seed();
  const backup = await buildBackup();
  await freshDevice();
  await recordCashSale({ amountPesewas: 700 });
  const meta = await getMeta();
  const before = await allRecords();
  const logBefore = await appDb.settings.get("backupRestoreLog");
  await assert.rejects(importDatabaseFromJson(file(backup)), BackupShopError);
  assert.deepEqual(await allRecords(), before);
  assert.deepEqual(await getMeta(), meta);
  assert.deepEqual(await appDb.settings.get("backupRestoreLog"), logBefore, "no restore logged");
  assert.match(t("backup.otherShop"), /belongs to a different shop/);
});

test("backup v2: the same shop restores into a device that holds data (merge as today)", async () => {
  await seed();
  const backup = await buildBackup();
  const extra = await recordCashSale({ amountPesewas: 700 });
  const result = await importDatabaseFromJson(file(backup));
  assert.equal(result.skippedLedgerRows > 0, true);
  assert.ok(await db.transactions.get(extra.id));
  assert.equal((await getMeta()).shopId, backup.shop.shopId);
});
