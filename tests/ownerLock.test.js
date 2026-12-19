import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { db } from "../src/db/db.js";
import { getMeta, setShopIdentity } from "../src/db/meta.js";
import { rememberShopAccounts } from "../src/db/shopAccounts.js";
import { closeShop, startShops } from "../src/db/shops.js";
import { recordStockArrived } from "../src/db/stock.js";
import { login, resetAuthMemory, setApiUrl, setAuthFetch } from "../src/sync/auth.js";
import { isLocked, resetOwnerLockMemory, setLockPin } from "../src/sync/ownerLock.js";
import { can } from "../src/sync/role.js";
import { product } from "./helpers/builders.js";

// rules_global.owner_lock, points 1 to 3, 8 and 9: the lock state and what it closes, through the API only
// (no screen uses it yet).
const OWNER = "u-1";
const PIN = "4821";

let shopId;

function replyWith(role, extra = {}) {
  setAuthFetch(async () => ({
    ok: true, status: 200,
    text: async () => JSON.stringify({ accessToken: "a", accessExpiresAt: Date.now() + 900_000, refreshToken: "r", refreshExpiresAt: Date.now() + 9_000_000, userId: OWNER, role, shopIds: [shopId], ...extra })
  }));
}

async function signInAs(role, extra) {
  replyWith(role, extra);
  await login({ phone: "0244123456", pin: "482913" });
}

beforeEach(async () => {
  await closeShop();
  for (const name of await Dexie.getDatabaseNames()) if (name !== appDb.name) await Dexie.delete(name);
  for (const table of appDb.tables) await table.clear();
  resetAuthMemory();
  resetOwnerLockMemory();
  await setApiUrl("http://sync.test");
  shopId = (await startShops()).id;
  // The one person this phone belongs to (src/db/shopOpener.js).
  await getMeta();
  await setShopIdentity({ shopId, localOwnerActorId: OWNER });
});
afterEach(() => resetAuthMemory());

// --- Point 8: a delivery saved while locked keeps its cost ---

test("a delivery saved while locked keeps the item's cost; a typed cost is refused; a salesperson's account saves none", async () => {
  const rice = product({ name: "Rice", trackStock: true, defaultPricePesewas: 500, cost_price_pesewas: 300 });
  await db.products.add(rice);
  const arrived = async (line = {}) => (await recordStockArrived({ lines: [{ productId: rice.id, quantityMilli: 2000, ...line }] }))[0];
  await signInAs("owner");
  assert.equal((await arrived()).unitCostPesewas, 300, "unlocked");
  await setLockPin(PIN);
  assert.deepEqual([isLocked(), can("set_costs"), can("receive_stock")], [true, false, true]);
  assert.equal((await arrived()).unitCostPesewas, 300, "locked: the cost is saved");
  await assert.rejects(arrived({ unitCostPesewas: 250 }), { name: "OwnerOnlyError" });
  assert.equal((await db.products.get(rice.id)).cost_price_pesewas, 300);

  resetAuthMemory();
  await rememberShopAccounts([shopId], { userId: OWNER, role: "salesperson" }, { replace: true });
  assert.equal("unitCostPesewas" in (await arrived()), false, "a salesperson's account: no cost, as before");
});
