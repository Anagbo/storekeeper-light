import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { freshShop, goTo, openAs } from "./helpers/roleApp.js";

// rules_global.cost_price_check (decided 16 Dec 2026), the cases that need the full app: who sees the New selling
// price field, Save never blocked by the warning on Stock arrived (80), Edit item (40) and New item (41).
// The helper, the field, the one-transaction save and the line warning are in costPriceCheckLogic.test.js (test:fast).
const WARNING = "Selling price is not above the cost.";
const ALL = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;
const allBut = (...names) => ALL.filter((name) => !names.includes(name));
let m;
let shopId;
let sugar;

beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  await m.preferences.saveHideAmounts(false);
  // Sugar 12.00, cost 9.00, counted.
  sugar = await m.products.createProduct({ name: "Sugar", price: "12", cost: "9" });
  await m.stock.setTrackStock(sugar.id, true);
});

const LINE = () => ({ stockLines: [{ productId: sugar.id, quantity: "2", cost: "13", price: "" }] });

test("field: owner with everything sees New selling price and the warning (control)", async () => {
  const app = await openAs(m, shopId, "owner");
  app.restoreConsole();
  await goTo(app, "StockArrived", LINE());
  assert.equal(app.route, "StockArrived");
  assert.match(app.text(), /New selling price/);
  assert.match(app.text(), new RegExp(WARNING.replace(".", "\\.")));
});

test("field: a salesperson never gets the New selling price field", async () => {
  const app = await openAs(m, shopId, "salesperson");
  app.restoreConsole();
  await goTo(app, "StockArrived", LINE());
  assert.doesNotMatch(app.text(), /New selling price/);
});

test("field: a plan without edit_items has no New selling price field (the cost field stays)", async () => {
  const app = await openAs(m, shopId, "owner");
  app.restoreConsole();
  await m.rememberShopAccounts([shopId], { userId: "u-1", role: "owner", capabilities: allBut("edit_items"), limits: {}, planId: "basic" }, { replace: true });
  await app.settle();
  await goTo(app, "StockArrived", LINE());
  assert.equal(app.route, "StockArrived");
  assert.doesNotMatch(app.text(), /New selling price/);
  assert.match(app.text(), /Paid for one/);
});

test("field: a plan without set_costs has no New selling price field", async () => {
  const app = await openAs(m, shopId, "owner");
  app.restoreConsole();
  await m.rememberShopAccounts([shopId], { userId: "u-1", role: "owner", capabilities: allBut("set_costs"), limits: {}, planId: "basic" }, { replace: true });
  await app.settle();
  await goTo(app, "StockArrived", LINE());
  assert.doesNotMatch(app.text(), /New selling price/);
});

test("warning never disables Save on Stock arrived and goes when the price is above the cost", async () => {
  const app = await openAs(m, shopId, "owner");
  app.restoreConsole();
  await goTo(app, "StockArrived", { stockLines: [{ productId: sugar.id, quantity: "2", cost: "", price: "" }] });
  await app.type("Paid for one Sugar", "13");
  assert.match(app.text(), new RegExp(WARNING.replace(".", "\\.")));
  assert.equal(app.button(/^Save/).props.disabled, false);
  await app.type("New selling price Sugar", "20");
  assert.doesNotMatch(app.text(), /Selling price is not above the cost/);
  assert.equal(app.button(/^Save/).props.disabled, false);
  await app.tap(/^Save/);
  const item = await m.db.products.get(sugar.id);
  assert.deepEqual([item.defaultPricePesewas, item.cost_price_pesewas], [2000, 1300]);
  app.unmount();
});

for (const [route, params, label] of [["EditItem", () => ({ itemId: sugar.id }), "Edit item (40)"], ["NewItem", () => undefined, "New item (41)"]]) {
  test(`${label}: the warning shows at cost equal or above the price, never blocks Save`, async () => {
    const app = await openAs(m, shopId, "owner");
    app.restoreConsole();
    await goTo(app, route, params());
    const save = () => app.button(/^Save/);
    await app.type("Price", "8");
    await app.type("What you paid for one", "5");
    assert.doesNotMatch(app.text(), /Selling price is not above the cost/);
    await app.type("What you paid for one", "8");
    assert.match(app.text(), /Selling price is not above the cost\./);
    assert.notEqual(save().props.disabled, true);
    await app.type("What you paid for one", "9");
    assert.match(app.text(), /Selling price is not above the cost\./);
    await app.type("Price", "10");
    assert.doesNotMatch(app.text(), /Selling price is not above the cost/);
    await app.type("What you paid for one", "");
    await app.type("Price", "8");
    assert.doesNotMatch(app.text(), /Selling price is not above the cost/);
    app.unmount();
  });
}
