import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { db, shopDatabaseName } from "../src/db/db.js";
import { getMeta } from "../src/db/meta.js";
import { createProduct } from "../src/db/products.js";
import { recordCashSale } from "../src/db/sales.js";
import { getPreference, setPreference, setShopSettings } from "../src/db/preferences.js";
import { closeShop, createShop, currentShopId, currentShopName, getShopRecord, listShops, openShop, saveShopName, startShops } from "../src/db/shops.js";
import {
  BACKUP_FORMAT_VERSION,
  BackupShopError,
  BackupVersionError,
  buildBackup,
  importDatabaseFromJson,
  OLDER_BACKUP_MESSAGE
} from "../src/utils/backup.js";

// Data model 1G-1: a backup is one shop's (format v6) and carries the shop record, so a restore on a
// new phone keeps the shop name. Another shop's backup is refused on a phone that holds data.

const file = (backup) => ({ text: async () => JSON.stringify(backup) });

async function freshDevice() {
  await closeShop();
  appDb.close();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  await appDb.open();
}

// A phone with one named shop holding an item and a sale; returns its backup.
async function shopBackup() {
  await startShops();
  await saveShopName("Ama Stores");
  await createProduct({ name: "Rice", price: "25.00" });
  await recordCashSale({ amountPesewas: 700 });
  return buildBackup(new Date("2026-11-30T10:00:00Z"));
}

beforeEach(freshDevice);

test("v8: the backup carries the shop record in its shop header", async () => {
  const backup = await shopBackup();
  assert.equal(BACKUP_FORMAT_VERSION, 8);
  assert.equal(backup.formatVersion, 8);
  assert.equal(backup.shop.shopId, currentShopId());
  assert.deepEqual(backup.shop.record, await getShopRecord());
  assert.equal(backup.shop.record.name, "Ama Stores");
  assert.equal(backup.shop.record.id, backup.shop.shopId);
});

test("1H-2: the shop settings travel with the shop record to a new phone; one of the wrong kind is refused", async () => {
  await startShops();
  await setShopSettings({ momoReceivingNumber: "0241234567", momoReceivingNetwork: "MTN", sellMode: "items" });
  await setPreference("signatureThresholdPesewas", 2000);
  await setPreference("largeAmountLimitPesewas", 50000);
  const backup = await shopBackup();
  assert.equal(backup.shop.record.momoReceivingNumber, "0241234567");
  assert.equal(backup.shop.record.signatureThresholdPesewas, 2000);

  await freshDevice(); // a new phone
  await startShops();
  await importDatabaseFromJson(file(backup));
  assert.equal(await getPreference("momoReceivingNumber"), "0241234567");
  assert.equal(await getPreference("momoReceivingNetwork"), "MTN");
  assert.equal(await getPreference("sellMode"), "items");
  assert.equal(await getPreference("signatureThresholdPesewas"), 2000);
  assert.equal(await getPreference("largeAmountLimitPesewas"), 50000);

  const bad = { ...backup, shop: { ...backup.shop, record: { ...backup.shop.record, largeAmountLimitPesewas: "50000" } } };
  await assert.rejects(importDatabaseFromJson(file(bad)), /not a supported StoreKeeper Light backup/);
});

test("a Signature amount of 0 (never ask) travels to a new phone; a negative one is refused", async () => {
  await startShops();
  await setPreference("signatureThresholdPesewas", 0);
  const backup = await shopBackup();
  assert.equal(backup.shop.record.signatureThresholdPesewas, 0);

  await freshDevice(); // a new phone
  await startShops();
  await importDatabaseFromJson(file(backup));
  assert.equal(await getPreference("signatureThresholdPesewas"), 0);

  const bad = { ...backup, shop: { ...backup.shop, record: { ...backup.shop.record, signatureThresholdPesewas: -1 } } };
  await assert.rejects(importDatabaseFromJson(file(bad)), /not a supported StoreKeeper Light backup/);
});

test("1H-2: a version 7 backup is refused with the older-backup message", async () => {
  const backup = await shopBackup();
  await assert.rejects(importDatabaseFromJson(file({ ...backup, formatVersion: 7 })), (error) =>
    error instanceof BackupVersionError && error.message === OLDER_BACKUP_MESSAGE);
});

test("the shop name survives backup and restore on a new phone: the backup's shop takes the empty shop's place", async () => {
  const backup = await shopBackup();
  const oldShopId = backup.shop.shopId;

  await freshDevice(); // a new phone
  const empty = await startShops();
  assert.notEqual(empty.id, oldShopId);
  assert.equal(currentShopName(), "");

  await importDatabaseFromJson(file(backup));
  assert.equal(currentShopId(), oldShopId, "the restored shop is the open one");
  assert.equal(db.name, shopDatabaseName(oldShopId));
  assert.equal(currentShopName(), "Ama Stores");
  assert.equal((await getShopRecord()).name, "Ama Stores");
  assert.deepEqual((await listShops()).map((shop) => [shop.id, shop.name]), [[oldShopId, "Ama Stores"]], "the empty shop is gone");
  assert.equal(await Dexie.exists(shopDatabaseName(empty.id)), false);
  assert.equal(await db.products.count(), 1);
  assert.equal(await db.transactions.count(), 1);
  const meta = await getMeta();
  assert.equal(meta.shopId, oldShopId);
  assert.equal(meta.deviceId, (await appDb.meta.get("device")).deviceId, "this phone keeps its own device id");

  // A restart opens the restored shop.
  await closeShop();
  assert.equal((await startShops()).id, oldShopId);
  assert.equal(currentShopName(), "Ama Stores");
});

test("restoring the same shop keeps a newer name on this phone and brings back an older phone's name otherwise", async () => {
  const backup = await shopBackup();
  await saveShopName("Ama Stores Kumasi", { now: backup.shop.record.updatedAt + 1000 });
  await importDatabaseFromJson(file(backup));
  assert.equal((await getShopRecord()).name, "Ama Stores Kumasi", "the newer name on this phone stays");

  const newer = { ...backup, shop: { ...backup.shop, record: { ...backup.shop.record, name: "Ama Stores Accra", updatedAt: backup.shop.record.updatedAt + 5000, v: 9 } } };
  await importDatabaseFromJson(file(newer));
  assert.equal((await getShopRecord()).name, "Ama Stores Accra");
});

test("another shop's backup is refused on a phone that holds data, and when that shop is already on this phone", async () => {
  const backup = await shopBackup();
  const kofi = await createShop("Kofi Shop");
  await openShop(kofi.id);
  await recordCashSale({ amountPesewas: 300 });
  await assert.rejects(importDatabaseFromJson(file(backup)), BackupShopError);
  assert.equal(await db.transactions.count(), 1, "nothing was written");
  assert.equal((await listShops()).length, 2);

  // An empty shop, but the backup's shop is already on this phone: refused too, nothing changes.
  const empty = await createShop("");
  await openShop(empty.id);
  await assert.rejects(importDatabaseFromJson(file(backup)), BackupShopError);
  assert.equal(currentShopId(), empty.id);
  assert.equal((await listShops()).length, 3);
});

test("1G-2: the shop's own earlier backup restores over its current data on the same phone; another shop's is refused", async () => {
  const backup = await shopBackup();
  const shopId = currentShopId();
  // Later work on the same phone: one more item and sale, and a deleted product.
  await createProduct({ name: "Sugar", price: "12.00" });
  await recordCashSale({ amountPesewas: 400 });
  await db.products.where("name").equals("Rice").delete();
  assert.equal(await db.products.count(), 1);

  const result = await importDatabaseFromJson(file(backup));
  assert.ok(result, "restored");
  assert.equal(currentShopId(), shopId, "the same shop stays open");
  assert.equal(db.name, shopDatabaseName(shopId));
  const names = (await db.products.toArray()).map((product) => product.name).sort();
  assert.deepEqual(names, ["Rice", "Sugar"], "the backup's item is back; later work stays");
  assert.equal(await db.transactions.count(), 2);
  assert.equal((await listShops()).length, 1);

  // A different shop's backup on this phone that holds data: refused, nothing written.
  const other = { ...backup, shop: { ...backup.shop, shopId: "other-shop", record: { ...backup.shop.record, id: "other-shop", shopId: "other-shop" } } };
  await assert.rejects(importDatabaseFromJson(file(other)), BackupShopError);
  assert.equal(await db.transactions.count(), 2);
  assert.equal(currentShopId(), shopId);
});

test("a version 5 backup (before 1G-1) is refused with the older-backup message", async () => {
  const backup = await shopBackup();
  await freshDevice();
  await startShops();
  const error = await importDatabaseFromJson(file({ ...backup, formatVersion: 5 })).catch((caught) => caught);
  assert.ok(error instanceof BackupVersionError);
  assert.equal(error.message, OLDER_BACKUP_MESSAGE);
  assert.equal(await db.products.count(), 0);
  assert.equal((await listShops()).length, 1);
});

test("1H-1: a version 6 backup (shop record without its envelope) is refused with the older-backup message", async () => {
  const backup = await shopBackup();
  await freshDevice();
  await startShops();
  const error = await importDatabaseFromJson(file({ ...backup, formatVersion: 6 })).catch((caught) => caught);
  assert.ok(error instanceof BackupVersionError);
  assert.equal(error.message, OLDER_BACKUP_MESSAGE);
  assert.equal(await db.products.count(), 0);
});

test("1H-1: the shop record in a backup must carry its envelope (shopId = id, deviceId, v, deletedAt null)", async () => {
  const backup = await shopBackup();
  const { record } = backup.shop;
  assert.equal(record.shopId, record.id);
  assert.equal(record.deviceId, (await getMeta()).deviceId);
  assert.equal(record.v, 1);
  assert.equal(record.deletedAt, null);
  for (const change of [{ shopId: "another-shop" }, { deviceId: "" }, { deletedAt: 5 }, { v: "1" }]) {
    const bad = { ...backup, shop: { ...backup.shop, record: { ...record, ...change } } };
    await assert.rejects(importDatabaseFromJson(file(bad)), TypeError, JSON.stringify(change));
  }
});

test("a shop record that is not this backup's shop is refused before anything is written", async () => {
  const backup = await shopBackup();
  const wrong = { ...backup, shop: { ...backup.shop, record: { ...backup.shop.record, id: "another-shop" } } };
  await assert.rejects(importDatabaseFromJson(file(wrong)), TypeError);
});
