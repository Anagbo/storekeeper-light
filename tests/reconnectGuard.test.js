import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import test from "node:test";
import { appDb } from "../src/db/appDb.js";
import { rememberOwner } from "../src/db/rememberedOwner.js";
import { rememberShopAccounts } from "../src/db/shopAccounts.js";
import { canReconnect, reconnectOwner } from "../src/sync/reconnect.js";

const rememberedOwner = { shopId: "shop", country: "GH", ownerUserId: "owner", ownerPhone: "+233244123456" };

test("the remembered owner's local or international number can reconnect", () => {
  for (const typedPhone of ["024 412 3456", "+233244123456"]) {
    assert.equal(canReconnect({ typedPhone, rememberedOwner }), true);
  }
});

test("a different or invalid number cannot reconnect", () => {
  for (const typedPhone of ["020 876 5432", "", "abc"]) {
    assert.equal(canReconnect({ typedPhone, rememberedOwner }), false);
  }
});

test("no shop or missing owner details cannot reconnect", () => {
  for (const owner of [null, { ...rememberedOwner, shopId: "" }, { ...rememberedOwner, ownerPhone: "" }, { ...rememberedOwner, ownerUserId: "" }]) {
    assert.equal(canReconnect({ typedPhone: "0244123456", rememberedOwner: owner }), false);
  }
});

test("salesperson and legacy accounts cannot reconnect even with the owner's number", async () => {
  const shop = { id: "shop", name: "Market", country: "GH" };
  const account = { userId: "owner", role: "owner" };
  await appDb.meta.clear();
  await rememberShopAccounts([shop.id], account);
  const allowed = async () => canReconnect({ typedPhone: "0244123456", rememberedOwner: await reconnectOwner(shop.id) });
  assert.equal(await allowed(), false);
  await rememberOwner(shop, { ...account, shopIds: [shop.id], name: "Ama", phone: rememberedOwner.ownerPhone });
  assert.equal(await allowed(), true);
  await rememberShopAccounts([shop.id], { userId: "seller", role: "salesperson" }, { replace: true });
  assert.equal(await allowed(), false);
});
