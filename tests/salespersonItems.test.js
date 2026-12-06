import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { OWNER_ONLY_ROUTES } from "../src/pos/ownerRoutes.js";
import { becomeRole, freshShop, goTo, has, openAs, refusesSave } from "./helpers/roleApp.js";

let m;
let shopId;
let sugar;
let rice;

beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  sugar = await m.products.createProduct({ name: "Sugar", price: "5" });
  rice = await m.products.createProduct({ name: "Rice", price: "" });
  await m.stock.setTrackStock(sugar.id, true);
});

for (const width of [undefined, 1280]) {
  const where = width ? "wide" : "phone";
  test(`items, ${where}: a salesperson views the list and nothing else`, async () => {
    const app = await openAs(m, shopId, "salesperson", { width });
    await goTo(app, "MyItems");
    const text = app.text();
    assert.match(text, /Sugar/);
    assert.match(text, /No price yet/);
    for (const hidden of [/Cost not set/, /Set price/, /New item/, /starter/i]) assert.doesNotMatch(text, hidden);
    for (const label of [/New item/, /starter/i, /Sugar/, /Rice/]) assert.equal(has(app, label), false, String(label));
    assert.equal(has(app, "Stock arrived"), true);
    app.restoreConsole();
  });

  test(`items, ${where}: the owner sees everything as before`, async () => {
    const app = await openAs(m, shopId, "owner", { width });
    await goTo(app, "MyItems");
    assert.match(app.text(), /Cost not set/);
    assert.match(app.text(), /Set price/);
    for (const label of [/New item/, /starter/i, /Sugar/, "Stock arrived"]) assert.equal(has(app, label), true, String(label));
    app.restoreConsole();
  });
}

test("items: every owner-only screen goes Home for a salesperson; the owner opens New item", async () => {
  const app = await openAs(m, shopId, "salesperson");
  for (const route of OWNER_ONLY_ROUTES.items) {
    await goTo(app, "MyItems");
    await goTo(app, route, { itemId: sugar.id, product: sugar, saleItems: [] });
    assert.equal(app.route, "Home", route);
  }
  app.restoreConsole();
  const owner = await openAs(m, shopId, "owner");
  await goTo(owner, "NewItem");
  assert.equal(owner.route, "NewItem");
  // Became a salesperson while the screen was open.
  await becomeRole(m, shopId, "salesperson");
  await owner.settle();
  assert.equal(owner.route, "Home");
  owner.restoreConsole();
});

test("items: Sell has no New item, and an item without a price is off", async () => {
  const app = await openAs(m, shopId, "salesperson");
  await goTo(app, "SellWithItems");
  assert.equal(has(app, /New item/), false);
  assert.equal(app.button(/^Rice/).props.disabled, true);
  assert.equal(app.button(/^Sugar/).props.disabled, false);
  app.restoreConsole();
  const owner = await openAs(m, shopId, "owner");
  await goTo(owner, "SellWithItems");
  assert.equal(has(owner, /New item/), true);
  assert.equal(owner.button(/^Rice/).props.disabled, false);
  owner.restoreConsole();
});

test("items: the saves are refused for a salesperson and allowed for the owner", async () => {
  await becomeRole(m, shopId, "salesperson");
  const { products, stock } = m;
  await refusesSave(m, () => products.createProduct({ name: "Milk", price: "3" }), "create");
  await refusesSave(m, () => products.updateProduct(sugar.id, { name: "Sugar", price: "9" }), "update");
  await refusesSave(m, () => products.removeProduct(sugar.id), "remove");
  await refusesSave(m, () => products.restoreProduct(sugar.id), "restore");
  await refusesSave(m, () => products.addStarterProducts(["Gari"]), "starter");
  const line = { productId: sugar.id, quantityMilli: 2000 };
  await refusesSave(m, () => stock.recordStockArrived({ lines: [{ ...line, unitCostPesewas: 300 }] }), "arrived with cost");
  await refusesSave(m, () => stock.recordStockIn({ ...line, unitCostPesewas: 300 }), "in with cost");
  await stock.recordStockArrived({ lines: [line] });
  assert.equal((await m.db.products.get(sugar.id)).onHandMilli, 2000);
  await becomeRole(m, shopId, "owner");
  await products.updateProduct(sugar.id, { name: "Sugar", price: "9" });
  await stock.recordStockArrived({ lines: [{ ...line, unitCostPesewas: 300 }] });
  assert.equal((await m.db.products.get(sugar.id)).cost_price_pesewas, 300);
});

test("items: a salesperson's phone holds no cost, so its sale carries none and saves; the owner's does", async () => {
  await m.stock.recordStockArrived({ lines: [{ productId: sugar.id, quantityMilli: 9000, unitCostPesewas: 300 }] });
  const saleItems = [{ productId: sugar.id, name: "Sugar", quantityMilli: 1000, unit: "piece", unitPricePesewas: 500 }];
  const owned = await m.sales.recordCashSale({ amountPesewas: 500, saleItems });
  await becomeRole(m, shopId, "salesperson");
  // A salesperson's pull leaves the cost out, so the item on that phone has none.
  await m.db.products.update(sugar.id, { cost_price_pesewas: undefined });
  const sold = await m.sales.recordCashSale({ amountPesewas: 500, saleItems });
  const costs = async ({ id }) => JSON.parse((await m.db.transactions.get(id)).items_json).map((line) => line.cost_at_sale_pesewas);
  assert.deepEqual(await costs(owned), [300]);
  assert.deepEqual(await costs(sold), [null]);
});
