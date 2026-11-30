import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { db, OLD_DATABASE_NAME, shopDatabaseName, TEST_SHOP_DATABASE_NAME } from "../src/db/db.js";
import { getMeta } from "../src/db/meta.js";
import { getPreference, loadHideAmounts, saveHideAmounts, saveSellMode, setPreference } from "../src/db/preferences.js";
import { createProduct } from "../src/db/products.js";
import { upsertCustomer } from "../src/db/customers.js";
import { closeShop, createShop, currentShopId, currentShopName, getShopRecord, listShops, openShop, saveShopName, shopGeneration, startShops } from "../src/db/shops.js";
import { appendPlanPayment, getPlanLastUsedMethod } from "../src/pos/planPayments.js";

// Data model 1G-1: one database per shop plus the app database (device settings, business keys,
// the list of shops, the device id).

// A device as the app finds it: nothing open, no shops, no databases.
async function freshDevice() {
  await closeShop();
  appDb.close();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  await appDb.open();
}

beforeEach(freshDevice);

test("first start: the old single database is deleted (no migration), one default shop is made and opened", async () => {
  const old = new Dexie(OLD_DATABASE_NAME);
  old.version(18).stores({ products: "id", settings: "key" });
  await old.open();
  await old.table("products").add({ id: "p-1", name: "Bread" });
  old.close();
  assert.equal(await Dexie.exists(OLD_DATABASE_NAME), true);

  const shop = await startShops();
  assert.equal(await Dexie.exists(OLD_DATABASE_NAME), false, "the old database is gone");
  assert.match(shop.id, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, "UUID v7 shopId");
  assert.deepEqual(await listShops(), [shop]);
  assert.deepEqual(Object.keys(shop).sort(), ["country", "createdAt", "id", "name"]);
  assert.equal(shop.name, "", "no name yet: the app shows My shop, as before");
  assert.equal(currentShopId(), shop.id);
  assert.equal(db.name, shopDatabaseName(shop.id));
  assert.equal(db.name, `storekeeper-shop-${shop.id}`);
  assert.equal(await db.products.count(), 0, "nothing came over from the old database");
  const record = await db.shop.get(shop.id);
  assert.deepEqual(Object.keys(record).sort(), ["country", "createdAt", "currency", "currencyExponent", "deletedAt", "deviceId", "fieldClock", "id", "name", "shopId", "updatedAt", "v"]);
  assert.equal(record.v, 1);
  // 1H-1: the envelope of a thing.
  assert.equal(record.shopId, shop.id);
  assert.equal(record.deviceId, (await getMeta()).deviceId);
  assert.equal(record.deletedAt, null);
  assert.equal((await getMeta()).shopId, shop.id, "records are stamped with this shop's id");

  // The next start opens the same shop and deletes nothing.
  await createProduct({ name: "Milo", price: "12.50" });
  await closeShop();
  const again = await startShops();
  assert.equal(again.id, shop.id);
  assert.equal(await db.products.count(), 1);
  assert.equal((await listShops()).length, 1);
});

test("two shops are isolated: an item in A is not in B, and a customer with the same name is two people", async () => {
  const a = await createShop("Ama Stores");
  const b = await createShop("Kofi Shop");
  assert.deepEqual((await listShops()).map((shop) => shop.name), ["Ama Stores", "Kofi Shop"]);

  await openShop(a.id);
  const rice = await createProduct({ name: "Rice", price: "25.00" });
  const amaInA = await upsertCustomer({ name: "Ama" });

  await openShop(b.id);
  assert.equal(db.name, shopDatabaseName(b.id));
  assert.equal(await db.products.get(rice.id), undefined, "A's item is not in B");
  assert.equal(await db.products.count(), 0);
  assert.equal(await db.customers.count(), 0, "A's customer is not in B");
  const amaInB = await upsertCustomer({ name: "Ama" });
  assert.notEqual(amaInB.id, amaInA.id);
  assert.equal(await db.customers.count(), 1);

  await openShop(a.id);
  assert.equal(await db.products.count(), 1);
  assert.deepEqual((await db.customers.toArray()).map((customer) => customer.id), [amaInA.id]);
  assert.equal((await db.customers.get(amaInA.id)).shopId, a.id);

  // Each shop's records carry its own shopId; the device id is the same in both.
  const metaA = await getMeta();
  await openShop(b.id);
  const metaB = await getMeta();
  assert.equal(metaA.shopId, a.id);
  assert.equal(metaB.shopId, b.id);
  assert.equal(metaA.deviceId, metaB.deviceId);
  assert.equal(metaA.deviceId, (await appDb.meta.get("device")).deviceId);
});

test("device settings and business keys are shared across shops; shop settings are not", async () => {
  const a = await createShop("Ama Stores");
  const b = await createShop("Kofi Shop");
  await openShop(a.id);
  await saveHideAmounts(true);
  await appendPlanPayment({ method: "momo_direct" });
  await setPreference("subscriptionExpiry", "2026-12-31T00:00:00.000Z");
  await saveSellMode("items");
  await setPreference("posSetupCompleted", true);
  await setPreference("momoReceivingNumber", "0241234567");

  await openShop(b.id);
  assert.equal(await loadHideAmounts(), true, "hide amounts is a device setting");
  assert.equal(await getPlanLastUsedMethod(), "momo_direct", "the last-used method is a device setting");
  assert.equal(await getPreference("subscriptionExpiry"), "2026-12-31T00:00:00.000Z", "the subscription is the business's");
  assert.equal(await getPreference("sellMode"), null, "sell mode is the shop's");
  assert.equal(await getPreference("posSetupCompleted"), null, "the setup flag is the shop's");
  assert.equal(await getPreference("momoReceivingNumber"), null, "the MoMo number is the shop's");
  assert.equal(await db.settings.get("hideAmounts"), undefined, "nothing device-wide in the shop's table");
  assert.equal(await db.planPayments.count(), 0, "plan payments stay with the shop that made them");
});

test("switching closes the current database and bumps the generation; closeShop leaves none open", async () => {
  const a = await createShop("Ama Stores");
  const b = await createShop("Kofi Shop");
  const before = shopGeneration();
  await openShop(a.id);
  const first = db.backendDB();
  assert.equal(shopGeneration(), before + 1);
  await openShop(b.id);
  assert.equal(shopGeneration(), before + 2);
  assert.notEqual(db.backendDB(), first);
  await assert.rejects(openShop("not-a-shop"), /not on this phone/);
  assert.equal(currentShopId(), b.id, "a failed open leaves the current shop open");

  await closeShop();
  assert.equal(currentShopId(), null);
  assert.equal(db.name, TEST_SHOP_DATABASE_NAME, "with no shop open, only tests reach the fallback");
});

test("the shop name lives in the shop record (and the list of shops), never in localStorage", async () => {
  const a = await createShop("");
  await openShop(a.id);
  const before = await getShopRecord();
  assert.equal(before.name, "");
  await saveShopName("  Ama Stores  ", { now: before.createdAt + 1000 });
  const after = await getShopRecord();
  assert.equal(after.name, "Ama Stores");
  // 1H-1: v is the record schema version, as on other things; an edit moves updatedAt only.
  assert.equal(after.v, 1);
  assert.deepEqual([after.shopId, after.deviceId, after.deletedAt], [before.shopId, before.deviceId, null]);
  assert.equal(after.updatedAt, before.createdAt + 1000);
  assert.equal(currentShopName(), "Ama Stores");
  assert.equal((await listShops())[0].name, "Ama Stores");
  assert.equal(globalThis.localStorage?.getItem?.("storekeeper-shop-name") ?? null, null);
  // Opening the shop again reads the name from the record.
  await closeShop();
  await openShop(a.id);
  assert.equal(currentShopName(), "Ama Stores");
});
