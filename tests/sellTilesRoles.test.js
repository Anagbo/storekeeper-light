import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { saleLine } from "./helpers/builders.js";
import { walk } from "./helpers/renderJsx.js";
import { freshShop, openAs, reloadQueries } from "./helpers/roleApp.js";

// rules_global.sell_tiles_four point 7 on the real PosApp: the four tiles are the same for the owner, a salesperson and
// a locked phone.
const DAY = 86_400_000;
const PIN = "4821";
const FOUR = ["Sugar", "Salt", "Rice", "Oil"];
let m;
let shopId;
let app;

beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  await m.ownerLock.loadOwnerLock();
  const items = new Map();
  for (const name of ["Bread", "Coffee", "Eggs", "Oil", "Rice", "Salt", "Sugar"]) items.set(name, await m.products.createProduct({ name, pricePesewas: 500 }));
  let attempts = 0;
  for (const [name, sales] of [["Sugar", 4], ["Salt", 3], ["Rice", 2], ["Oil", 1]]) {
    for (let sale = 0; sale < sales; sale += 1) {
      attempts += 1;
      await m.sales.recordCashSale({
        amountPesewas: 500, attemptId: `tiles-${attempts}`, now: Date.now() - DAY,
        saleItems: [saleLine({ productId: items.get(name).id, name, unit: "piece", quantityMilli: 1_000, unitPricePesewas: 500 }, { saved: true })]
      });
    }
  }
});
afterEach(() => {
  app?.unmount();
  app?.restoreConsole();
  app = null;
  m.sellingAs.resetSellingAs();
  m.sellerList.resetSellerListMemory();
  m.resetAuthMemory();
  m.ownerLock.resetOwnerLockMemory();
});

const tiles = () => [...walk(app.view.tree)].filter((node) => node.type === "button" && node.props?.["data-item-tile"] !== undefined).map((node) => node.props["data-item-tile"]);
async function sellTiles() {
  for (let round = 0; round < 20 && tiles()[0] !== FOUR[0]; round += 1) await app.settle();
  return tiles();
}

for (const [layout, width] of [["phone", undefined], ["wide", 1280]]) {
  for (const role of ["owner", "salesperson"]) {
    test(`${layout}: ${role}: the four most sold`, async () => {
      app = await openAs(m, shopId, role, { width });
      assert.equal(app.route, "SellWithItems");
      assert.deepEqual(await sellTiles(), FOUR);
    });
  }

  test(`${layout}: a locked phone: the same four`, async () => {
    await m.appDb.meta.put({ key: "auth", refreshToken: "r", refreshExpiresAt: Date.now() + DAY, userId: "u-1", role: "owner", shopIds: [shopId], name: "Owner" });
    await m.rememberShopAccounts([shopId], { userId: "u-1", role: "owner" }, { replace: true });
    await m.loadAuth();
    await m.ownerLock.setLockPin(PIN);
    reloadQueries();
    app = await openAs(m, shopId, "owner", { width });
    assert.equal(app.route, "SellWithItems");
    assert.deepEqual(await sellTiles(), FOUR);
  });
}
