import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { appDb } from "../src/db/appDb.js";
import { getMeta } from "../src/db/meta.js";
import { getShopRecord } from "../src/db/shops.js";
import { getPreference, isShopSettingKey, SHOP_SETTING_KEYS, setPreference, setShopSettings } from "../src/db/preferences.js";
import { getPlanPaymentConfiguration } from "../src/pos/planPayments.js";

// Data model 1H-2: the settings that define the shop are fields of the shop record (so a second phone
// gets them through sync), written as field-level edits. getPreference / setPreference stay the API.

after(async () => {
  db.close();
  await db.delete();
});

beforeEach(async () => {
  await Promise.all([db.settings.clear(), db.shop.clear(), appDb.settings.clear()]);
});

test("the shop settings are the agreed keys", () => {
  assert.deepEqual([...SHOP_SETTING_KEYS].sort(), [
    "momoReceivingNetwork", "momoReceivingNumber", "paystackPayoutNetwork", "paystackPayoutNumber",
    "largeAmountLimitPesewas", "posSetupCompleted", "sellMode", "showEstimatedProfit", "signatureThresholdPesewas", "starterCategories"
  ].sort());
  assert.equal(isShopSettingKey("hideAmounts"), false);
  assert.equal(isShopSettingKey("momoLastUsed"), false);
});

test("a shop setting is saved on the shop record, never in the settings table", async () => {
  const { shopId } = await getMeta(db);
  await setPreference("momoReceivingNumber", "0241234567");
  await setPreference("sellMode", "items");
  await setPreference("starterCategories", ["provisions"]);
  await setPreference("showEstimatedProfit", false);
  const shop = await db.shop.get(shopId);
  assert.equal(shop.momoReceivingNumber, "0241234567");
  assert.equal(shop.sellMode, "items");
  assert.deepEqual(shop.starterCategories, ["provisions"]);
  assert.equal(shop.showEstimatedProfit, false);
  assert.equal(await db.settings.count(), 0);
  assert.equal(await getPreference("sellMode", "numbers"), "items");
  assert.equal(await getPreference("showEstimatedProfit", true), false);
  assert.equal(await getPreference("paystackPayoutNumber", ""), "");
});

test("a change writes only its own fields and moves updatedAt; other fields stay", async () => {
  const { shopId } = await getMeta(db);
  await setShopSettings({ momoReceivingNumber: "0241234567", momoReceivingNetwork: "MTN" });
  await db.shop.update(shopId, { name: "Ama Provisions", updatedAt: 10 });
  await setPreference("paystackPayoutNumber", "0551234567");
  const shop = await getShopRecord(db);
  assert.equal(shop.name, "Ama Provisions");
  assert.equal(shop.momoReceivingNumber, "0241234567");
  assert.equal(shop.momoReceivingNetwork, "MTN");
  assert.equal(shop.paystackPayoutNumber, "0551234567");
  assert.ok(shop.updatedAt > 10);
  await assert.rejects(setShopSettings({ hideAmounts: true }), /Only shop settings/);
});

test("device and business keys stay in the app database; other keys stay in the shop settings table", async () => {
  await setPreference("hideAmounts", true);
  await setPreference("subscriptionExpiry", "2027-01-01T00:00:00.000Z");
  await setPreference("momoLastUsed", "direct");
  assert.equal((await appDb.settings.get("hideAmounts")).value, true);
  assert.equal((await appDb.settings.get("subscriptionExpiry")).value, "2027-01-01T00:00:00.000Z");
  assert.equal((await db.settings.get("momoLastUsed")).value, "direct");
  assert.equal(await getShopRecord(db), null);
});

test("the plan payment screen reads no shop phone (nothing ever saved one)", async () => {
  const config = await getPlanPaymentConfiguration();
  assert.equal("shopPhone" in config, false);
});
