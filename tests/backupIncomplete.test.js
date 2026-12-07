import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { db } from "../src/db/db.js";
import { getMeta } from "../src/db/meta.js";
import { createProduct } from "../src/db/products.js";
import { recordCashSale } from "../src/db/sales.js";
import { closeShop, currentShopId, currentShopName, getShopRecord, listShops, saveShopName, startShops } from "../src/db/shops.js";
import { posText as t } from "../src/pos/i18n.js";
import {
  BackupIncompleteError,
  buildBackup,
  importDatabaseFromJson,
  INCOMPLETE_BACKUP_MESSAGE,
  validateBackupData
} from "../src/utils/backup.js";

// A3 item 5 (backlog L108): the app always writes the shop record (shop.record), so a file without one
// is incomplete. It is refused before anything on the phone is changed, with its own plain line.

const LINE = "This backup file is incomplete, so it was not restored. Nothing on this phone was changed.";
const file = (backup) => ({ text: async () => JSON.stringify(backup) });
const withoutRecord = (backup) => {
  const { record: _record, ...shop } = backup.shop;
  return { ...backup, shop };
};

async function freshDevice() {
  await closeShop();
  appDb.close();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  await appDb.open();
}

async function shopBackup() {
  await startShops();
  await saveShopName("Ama Stores");
  await createProduct({ name: "Rice", price: "25.00" });
  await recordCashSale({ amountPesewas: 700 });
  return buildBackup(new Date("2026-11-30T10:00:00Z"));
}

// Everything a restore could change on this phone.
async function phoneState() {
  return {
    shopId: currentShopId(),
    shopName: currentShopName(),
    shopRecord: await getShopRecord(),
    shops: (await listShops()).map((shop) => [shop.id, shop.name]),
    meta: await getMeta(),
    products: await db.products.toArray(),
    transactions: await db.transactions.toArray()
  };
}

beforeEach(freshDevice);

test("the line is plain, in the restore-error style, and the same in the app text", () => {
  assert.equal(INCOMPLETE_BACKUP_MESSAGE, LINE);
  assert.equal(t("backup.incomplete"), LINE);
  assert.doesNotMatch(LINE, /'/, "no straight apostrophe");
});

test("a file without a shop record is refused as incomplete (null too); a record of the wrong shape is still a bad file", async () => {
  const backup = await shopBackup();
  assert.throws(() => validateBackupData(withoutRecord(backup)), (error) => error instanceof BackupIncompleteError && error.message === LINE);
  assert.throws(() => validateBackupData({ ...backup, shop: { ...backup.shop, record: null } }), BackupIncompleteError);
  assert.throws(() => validateBackupData({ ...backup, shop: { ...backup.shop, record: { ...backup.shop.record, id: "another-shop" } } }), (error) =>
    !(error instanceof BackupIncompleteError) && /not a supported/.test(error.message));
});

test("same shop: a file without a shop record changes nothing on this phone", async () => {
  const backup = await shopBackup();
  await recordCashSale({ amountPesewas: 300 });
  const before = await phoneState();
  // The file holds a sale this phone does not have: still nothing is written.
  const incomplete = withoutRecord({ ...backup, data: { ...backup.data, transactions: [...backup.data.transactions, { ...backup.data.transactions[0], id: "01900000-0000-7000-8000-00000000ffff" }] } });
  await assert.rejects(importDatabaseFromJson(file(incomplete)), BackupIncompleteError);
  assert.deepEqual(await phoneState(), before);
});

test("new phone: a file without a shop record changes nothing (the empty shop stays, no shop is added)", async () => {
  const backup = await shopBackup();
  await freshDevice();
  await startShops();
  const before = await phoneState();
  await assert.rejects(importDatabaseFromJson(file(withoutRecord(backup))), BackupIncompleteError);
  assert.deepEqual(await phoneState(), before);
  assert.equal((await Dexie.getDatabaseNames()).filter((name) => name.includes(backup.shop.shopId)).length, 0, "no database for the file's shop");
});

test("no shop block at all is incomplete; not a backup or not JSON is a bad file; nothing changes", async () => {
  const backup = await shopBackup();
  const before = await phoneState();
  const { shop: _shop, ...noShop } = backup;
  await assert.rejects(importDatabaseFromJson(file(noShop)), BackupIncompleteError);
  const general = (error) => error instanceof TypeError && !(error instanceof BackupIncompleteError);
  const { formatVersion: _version, ...noVersion } = noShop;
  const { data: _data, ...noData } = noShop;
  for (const other of [{ hello: "world" }, noVersion, noData]) {
    await assert.rejects(importDatabaseFromJson(file(other)), general);
  }
  await assert.rejects(importDatabaseFromJson({ text: async () => "this is not json {" }), general);
  assert.deepEqual(await phoneState(), before);
});

test("a normal backup restores on a new phone, shop name included", async () => {
  const backup = await shopBackup();
  await freshDevice();
  await startShops();
  await importDatabaseFromJson(file(backup));
  assert.equal(currentShopId(), backup.shop.shopId);
  assert.equal(currentShopName(), "Ama Stores");
  assert.equal(await db.products.count(), 1);
  assert.equal(await db.transactions.count(), 1);
});

test("an older complete backup (no settings section, no optional tables) still restores", async () => {
  const backup = await shopBackup();
  const { settings: _settings, ...older } = backup;
  const { payments: _p, suppliers: _s, reminders: _r, stockEvents: _e, signatures: _g, ...coreData } = older.data;
  await freshDevice();
  await startShops();
  await importDatabaseFromJson(file({ ...older, data: coreData }));
  assert.equal(currentShopName(), "Ama Stores");
  assert.equal(await db.products.count(), 1);
  assert.equal(await db.transactions.count(), 1);
});
