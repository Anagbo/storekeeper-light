import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { costNotBelowPrice, amountTextPesewas } from "../src/utils/costNotBelowPrice.js";
import { freshShop, goTo, openAs } from "./helpers/roleApp.js";
import { loadJsx, render, walk } from "./helpers/renderJsx.js";

// rules_global.cost_price_check (decided 16 Dec 2026): the New selling price field on Stock arrived (80),
// the warning “Selling price is not above the cost.” there and on Edit item (40) and New item (41).
const WARNING = "Selling price is not above the cost.";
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

const lineNodes = (view, attr) => [...walk(view.tree)].filter((node) => node.props?.[attr] !== undefined);
const SUGAR = { id: "p-sugar", name: "Sugar", unit: "piece", defaultPricePesewas: 1200, trackStock: true, onHandMilli: 0 };
async function stockLine(line, extra = {}) {
  const { StockLine } = await loadJsx("src/pos/StockArrived.jsx");
  return render({ type: StockLine, props: { line: { productId: SUGAR.id, quantity: "2", cost: "", price: "", ...line }, product: SUGAR, showCost: true, showPrice: true, onChange() {}, onRemove() {}, ...extra } });
}
const warns = (view) => lineNodes(view, "data-cost-price-warning").length === 1;

test("the helper compares whole pesewas: no cost or no price is no warning", () => {
  assert.equal(costNotBelowPrice(900, 1200), false);
  assert.equal(costNotBelowPrice(1200, 1200), true);
  assert.equal(costNotBelowPrice(1300, 1200), true);
  assert.equal(costNotBelowPrice(null, 1200), false);
  assert.equal(costNotBelowPrice(900, null), false);
  assert.equal(costNotBelowPrice(0, 1200), false);
  assert.equal(amountTextPesewas("12.50"), 1250);
  assert.equal(amountTextPesewas(""), null);
});

test("field: hidden for a salesperson, without edit_items and while Paid for one is empty", async () => {
  assert.equal(lineNodes(await stockLine({ cost: "9" }), "data-line-price").length, 1);
  assert.equal(lineNodes(await stockLine({ cost: "" }), "data-line-price").length, 0);
  assert.equal(lineNodes(await stockLine({ cost: "9" }, { showPrice: false }), "data-line-price").length, 0);
  assert.equal(lineNodes(await stockLine({ cost: "9" }, { showCost: false, showPrice: true }), "data-line-price").length, 0);
});

test("field: the placeholder is the current selling price", async () => {
  const view = await stockLine({ cost: "9" });
  const input = [...walk(view.tree)].find((node) => node.type === "input" && /^New selling price Sugar/.test(node.props["aria-label"] ?? ""));
  assert.equal(input.props.placeholder, "12.00");
});

test("save: empty and 0 keep the price; a typed price changes it with the events", async () => {
  const price = async () => (await m.db.products.get(sugar.id)).defaultPricePesewas;
  await m.stock.recordStockArrived({ lines: [{ productId: sugar.id, quantityMilli: 1000, unitCostPesewas: 950, newPricePesewas: null }] });
  assert.equal(await price(), 1200);
  await m.stock.recordStockArrived({ lines: [{ productId: sugar.id, quantityMilli: 1000, unitCostPesewas: 950, newPricePesewas: 0 }] });
  assert.equal(await price(), 1200);
  await m.stock.recordStockArrived({ lines: [{ productId: sugar.id, quantityMilli: 1000, unitCostPesewas: 950, newPricePesewas: 1500 }] });
  const item = await m.db.products.get(sugar.id);
  assert.equal(item.defaultPricePesewas, 1500);
  assert.equal(item.cost_price_pesewas, 950);
  assert.equal(item.onHandMilli, 3000);
  // The same outbox row path as an item edit: the product has queued changes.
  assert.ok((await m.db.outbox.toArray()).some((row) => row.table === "products" && row.recordId === sugar.id));
});

test("save: if the transaction fails nothing is written, the price included", async () => {
  const soap = await m.products.createProduct({ name: "Soap", price: "4" });
  const before = { sugar: await m.db.products.get(sugar.id), events: await m.db.stockEvents.count() };
  await assert.rejects(m.stock.recordStockArrived({ lines: [
    { productId: sugar.id, quantityMilli: 1000, unitCostPesewas: 950, newPricePesewas: 2000 },
    { productId: soap.id, quantityMilli: 1000, unitCostPesewas: 100, newPricePesewas: null }
  ] }), TypeError);
  assert.deepEqual(await m.db.products.get(sugar.id), before.sugar);
  assert.equal(await m.db.stockEvents.count(), before.events);
});

test("save: a typed price needs a cost on the line", async () => {
  await assert.rejects(m.stock.recordStockArrived({ lines: [{ productId: sugar.id, quantityMilli: 1000, newPricePesewas: 2000 }] }), TypeError);
  assert.equal((await m.db.products.get(sugar.id)).defaultPricePesewas, 1200);
});

test("save: on hand, deliveryId, sales and old sale lines are the same with and without the price", async () => {
  await m.sales.recordCashSale({ amountPesewas: 2400, saleItems: [{ productId: sugar.id, name: "Sugar", quantityMilli: 2000, unit: "piece", unitPricePesewas: 1200, total_amount: 2400 }] });
  const saleBefore = (await m.db.transactions.toArray()).find((row) => row.type === "sale");
  await m.stock.recordStockArrived({ lines: [{ productId: sugar.id, quantityMilli: 5000, unitCostPesewas: 950, newPricePesewas: 1500 }] });
  const events = (await m.db.stockEvents.toArray()).filter((event) => event.kind === "in");
  assert.equal(events.length, 1);
  assert.ok(events[0].deliveryId);
  assert.equal(events[0].unitCostPesewas, 950);
  assert.equal("newPricePesewas" in events[0], false);
  assert.deepEqual((await m.db.transactions.toArray()).find((row) => row.type === "sale"), saleBefore);
});

test("warning on a Stock arrived line: cost below, equal and above the old price", async () => {
  assert.equal(warns(await stockLine({ cost: "9" })), false);
  assert.equal(warns(await stockLine({ cost: "12" })), true);
  assert.equal(warns(await stockLine({ cost: "13" })), true);
  assert.equal(warns(await stockLine({ cost: "" })), false);
  assert.match((await stockLine({ cost: "12" })).tree && lineNodes(await stockLine({ cost: "12" }), "data-cost-price-warning")[0].props.children, new RegExp(WARNING.replace(".", "\\.")));
});

test("warning on a Stock arrived line: the typed new price wins over the old one", async () => {
  assert.equal(warns(await stockLine({ cost: "13", price: "15" })), false);
  assert.equal(warns(await stockLine({ cost: "13", price: "13" })), true);
  assert.equal(warns(await stockLine({ cost: "9", price: "8" })), true);
  // 0 or empty means the old price (12.00) still counts.
  assert.equal(warns(await stockLine({ cost: "13", price: "0" })), true);
  assert.equal(warns(await stockLine({ cost: "9", price: "0" })), false);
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
