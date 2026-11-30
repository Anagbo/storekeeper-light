import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { db } from "../src/db/db.js";
import { getShopState } from "../src/db/shopState.js";
import { closeShop, createShop, getShopRecord, listShops, openShop, saveShopName, startShops } from "../src/db/shops.js";
import { COUNTRIES, getCountry, isShopCountryFields, shopCountryFields } from "../src/lib/countries.js";
import { buildBackup, importDatabaseFromJson, validateBackupData } from "../src/utils/backup.js";

// Data model 1G-2 step 1: the shop record has country, currency and currencyExponent from one config
// file (src/lib/countries.js). Ghana by default; Nigeria is supported; anything else is refused.

const file = (backup) => ({ text: async () => JSON.stringify(backup) });

async function freshDevice() {
  await closeShop();
  appDb.close();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  await appDb.open();
}

beforeEach(freshDevice);

test("countries.js lists Ghana and Nigeria with calling code, currency, exponent and phone lengths", () => {
  assert.deepEqual(Object.keys(COUNTRIES).sort(), ["GH", "NG"]);
  assert.deepEqual(
    Object.values(COUNTRIES).map(({ code, name, callingCode, currency, currencyExponent, phone }) => [code, name, callingCode, currency, currencyExponent, [...phone.nationalLengths]]),
    [["GH", "Ghana", "233", "GHS", 2, [9]], ["NG", "Nigeria", "234", "NGN", 2, [10]]]
  );
  for (const unknown of ["KE", "gh", "", null, undefined, "toString"]) assert.throws(() => getCountry(unknown), TypeError);
  assert.deepEqual(shopCountryFields(), { country: "GH", currency: "GHS", currencyExponent: 2 });
  assert.equal(isShopCountryFields({ country: "NG", currency: "GHS", currencyExponent: 2 }), false, "a currency that is not the country's");
});

test("a new shop is a Ghana shop; an NG shop has NGN; an unknown country is refused before anything is made", async () => {
  const shop = await startShops();
  assert.equal(shop.country, "GH");
  const record = await getShopRecord();
  assert.deepEqual([record.country, record.currency, record.currencyExponent], ["GH", "GHS", 2]);
  assert.deepEqual([getShopState().country, getShopState().currency, getShopState().currencyExponent], ["GH", "GHS", 2]);

  const lagos = await createShop("Lagos Shop", { country: "NG" });
  await openShop(lagos.id);
  assert.deepEqual([getShopState().country, getShopState().currency], ["NG", "NGN"]);
  assert.equal((await getShopRecord()).currency, "NGN");
  await saveShopName("Lagos Shop 2");
  assert.equal((await getShopRecord()).country, "NG", "the name writer keeps the country");

  await assert.rejects(createShop("Nairobi", { country: "KE" }), TypeError);
  assert.equal((await listShops()).length, 2);
});

test("a shop record from before 1G-2 reads as a Ghana shop", async () => {
  const shop = await startShops();
  await db.shop.put({ id: shop.id, name: "Ama", createdAt: 1, updatedAt: 1, v: 1 });
  assert.equal((await getShopRecord()).currency, "GHS");
  await saveShopName("Ama Stores");
  const stored = await db.shop.get(shop.id);
  assert.deepEqual([stored.country, stored.currency, stored.currencyExponent], ["GH", "GHS", 2], "written with the defaults");
});

test("the backup carries the three fields; restore validates them and a record without them is Ghana", async () => {
  const shop = await startShops();
  const backup = await buildBackup(new Date("2026-11-30T10:00:00Z"));
  assert.deepEqual([backup.shop.record.country, backup.shop.record.currency, backup.shop.record.currencyExponent], ["GH", "GHS", 2]);

  const withRecord = (record) => ({ ...backup, shop: { ...backup.shop, record: { ...backup.shop.record, ...record } } });
  assert.throws(() => validateBackupData(withRecord({ country: "KE", currency: "KES" })), TypeError, "unknown country");
  assert.throws(() => validateBackupData(withRecord({ currency: "NGN" })), TypeError, "not the country's currency");
  assert.throws(() => validateBackupData(withRecord({ currencyExponent: 0 })), TypeError);
  assert.doesNotThrow(() => validateBackupData(withRecord({ country: "NG", currency: "NGN" })));

  const { country, currency, currencyExponent, ...older } = backup.shop.record;
  const olderBackup = { ...backup, shop: { ...backup.shop, record: { ...older, name: "Ama", updatedAt: older.updatedAt + 1000, v: 5 } } };
  await importDatabaseFromJson(file(olderBackup));
  const restored = await db.shop.get(shop.id);
  assert.equal(restored.name, "Ama");
  assert.deepEqual([restored.country, restored.currency, restored.currencyExponent], ["GH", "GHS", 2]);
});
