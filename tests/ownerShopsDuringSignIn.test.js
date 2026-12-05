import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { setShopIdentity } from "../src/db/meta.js";
import { subscribeShopAccounts } from "../src/db/shopAccounts.js";
import { createShop, openShop } from "../src/db/shops.js";
import { login, logout, setApiUrl, setAuthFetch } from "../src/sync/auth.js";
import { loadOwnerShops } from "../src/sync/ownerShops.js";

// Sign-in and sign-out keep the shop accounts inside a transaction on appDb.meta. The listeners of
// those accounts (Your shops) read the list of shops: that read must not run in the transaction.

test("the shops are read when the accounts change during sign-in and sign-out", async () => {
  const shop = await createShop("Kejetia");
  await openShop(shop.id);
  await setShopIdentity({ shopId: shop.id, localOwnerActorId: "u-1" });
  await setApiUrl("http://sync.test");
  setAuthFetch(async () => ({
    ok: true, status: 200,
    text: async () => JSON.stringify({ accessToken: "a", accessExpiresAt: Date.now() + 900_000, refreshToken: "r", refreshExpiresAt: Date.now() + 9_000_000, userId: "u-1", role: "owner", shopIds: [shop.id] })
  }));
  const reads = [];
  const stop = subscribeShopAccounts(() => reads.push(loadOwnerShops().then((read) => read.shops.length, (error) => error.message)));
  await login({ phone: "0244123456", pin: "482913" });
  await logout();
  stop();
  assert.ok(reads.length >= 2);
  assert.deepEqual(await Promise.all(reads), reads.map(() => 1));
});
