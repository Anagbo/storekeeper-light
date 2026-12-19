import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import { currentShopDatabase, db } from "../src/db/db.js";
import { createProduct, updateProduct } from "../src/db/products.js";
import { rememberShopAccounts } from "../src/db/shopAccounts.js";
import { closeShop, currentShopId, startShops } from "../src/db/shops.js";
import { recordStockArrived } from "../src/db/stock.js";
import { resetSellerListMemory } from "../src/sync/sellerList.js";
import { resetSellingAs } from "../src/sync/sellingAs.js";

// rules_global.delivery_correction (D6 run 1), the data layer: what a Stock arrived Save gives back, the
// correction of one delivery line, and the 10-second Undo of a whole Save.
const HOUR = 3_600_000;
const SECOND = 1_000;
// Noon of a fixed day, in the past of every clock this runs on.
const NOON = new Date(2026, 10, 18, 12).getTime();

let shopId;

beforeEach(async () => {
  await closeShop();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  await startShops();
  shopId = currentShopId();
  resetSellerListMemory();
  resetSellingAs();
});
afterEach(() => resetSellingAs());
after(() => closeShop());

// A counted item without any stock event yet.
const item = (name, fields = {}) =>
  createProduct({ name, pricePesewas: 500, costPricePesewas: 300, stock: { trackStock: true, unit: "piece", countedQuantityMilli: null }, ...fields });
const arrive = (lines, fields = {}) => recordStockArrived({ lines, now: NOON, ...fields });
const signIn = (role) => rememberShopAccounts([shopId], { userId: "u-1", role }, { replace: true });

test("a Save gives back the cost and price before it, the event ids and the deliveryId, and stores none of it", async () => {
  const rice = await item("Rice");
  const sugar = await item("Sugar");
  const plain = await item("Plain", { pricePesewas: null, costPricePesewas: null });
  const saved = await arrive([
    { productId: rice.id, quantityMilli: 1_000, unitCostPesewas: 350, newPricePesewas: 600 },
    { productId: sugar.id, quantityMilli: 2_000 },
    { productId: plain.id, quantityMilli: 3_000, unitCostPesewas: 100, newPricePesewas: 200 },
    // The same item twice in one Save: the second line starts from what the first one set.
    { productId: rice.id, quantityMilli: 4_000, unitCostPesewas: 360, newPricePesewas: 600 }
  ]);
  assert.deepEqual(saved.undo, {
    deliveryId: saved[0].deliveryId,
    lines: [
      { stockEventId: saved[0].id, productId: rice.id, itemBefore: { cost_price_pesewas: 300, defaultPricePesewas: 500 }, itemSet: { cost_price_pesewas: 350, defaultPricePesewas: 600 } },
      { stockEventId: saved[1].id, productId: sugar.id, itemBefore: { cost_price_pesewas: 300, defaultPricePesewas: 500 }, itemSet: {} },
      { stockEventId: saved[2].id, productId: plain.id, itemBefore: { cost_price_pesewas: null, defaultPricePesewas: null }, itemSet: { cost_price_pesewas: 100, defaultPricePesewas: 200 } },
      { stockEventId: saved[3].id, productId: rice.id, itemBefore: { cost_price_pesewas: 350, defaultPricePesewas: 600 }, itemSet: { cost_price_pesewas: 360 } }
    ]
  });
  for (const event of saved) {
    assert.deepEqual(await db.stockEvents.get(event.id), event);
    assert.equal("itemBefore" in event || "itemSet" in event || "undo" in event, false);
  }
});

test("a salesperson's Save gives back no cost, also on a phone that still holds one", async () => {
  const rice = await item("Rice");
  await signIn("salesperson");
  const { undo } = await arrive([{ productId: rice.id, quantityMilli: 1_000 }]);
  assert.deepEqual(undo.lines.map(({ itemBefore, itemSet }) => [itemBefore, itemSet]), [[{ cost_price_pesewas: null, defaultPricePesewas: 500 }, {}]]);
});
