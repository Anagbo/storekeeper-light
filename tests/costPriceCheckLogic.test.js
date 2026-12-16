import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { createProduct } from "../src/db/products.js";
import { recordCashSale } from "../src/db/sales.js";
import { recordStockArrived } from "../src/db/stock.js";
import { costNotBelowPrice, amountTextPesewas } from "../src/utils/costNotBelowPrice.js";
import { loadJsx, render, setLiveQuery, walk } from "./helpers/renderJsx.js";

// rules_global.cost_price_check (decided 16 Dec 2026), the parts that need no full app (so test:fast runs them):
// the helper, the New selling price field on a Stock arrived line, the save in one transaction, the warning on the line.
// The full-app cases (permissions, Save never blocked, Edit item 40 and New item 41) are in costPriceCheck.test.js.
const WARNING = "Selling price is not above the cost.";
let sugar;

beforeEach(async () => {
  db.close();
  await Dexie.delete(db.name);
  await db.open();
  sugar = await createProduct({ name: "Sugar", price: "12", cost: "9", stock: { trackStock: true, unit: "piece", lowStockAtMilli: null, countedQuantityMilli: 1000 } });
});
afterEach(() => setLiveQuery(null));
after(() => db.close());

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

test("field: shown only with the cost permission, the price permission and a Paid for one value", async () => {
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
  const price = async () => (await db.products.get(sugar.id)).defaultPricePesewas;
  await recordStockArrived({ lines: [{ productId: sugar.id, quantityMilli: 1000, unitCostPesewas: 950, newPricePesewas: null }] });
  assert.equal(await price(), 1200);
  await recordStockArrived({ lines: [{ productId: sugar.id, quantityMilli: 1000, unitCostPesewas: 950, newPricePesewas: 0 }] });
  assert.equal(await price(), 1200);
  await recordStockArrived({ lines: [{ productId: sugar.id, quantityMilli: 1000, unitCostPesewas: 950, newPricePesewas: 1500 }] });
  const item = await db.products.get(sugar.id);
  assert.equal(item.defaultPricePesewas, 1500);
  assert.equal(item.cost_price_pesewas, 950);
  assert.equal(item.onHandMilli, 4000);
  // The same outbox path as an item edit: the product has queued changes.
  assert.ok((await db.outbox.toArray()).some((row) => row.table === "products" && row.recordId === sugar.id));
});

test("save: if the transaction fails nothing is written, the price included", async () => {
  const soap = await createProduct({ name: "Soap", price: "4" });
  const before = { sugar: await db.products.get(sugar.id), events: await db.stockEvents.count(), outbox: await db.outbox.count() };
  // The first line (with a new price) is applied, then the second line (an item not counted) throws.
  await assert.rejects(recordStockArrived({ lines: [
    { productId: sugar.id, quantityMilli: 1000, unitCostPesewas: 950, newPricePesewas: 2000 },
    { productId: soap.id, quantityMilli: 1000, unitCostPesewas: 100, newPricePesewas: null }
  ] }), TypeError);
  assert.deepEqual(await db.products.get(sugar.id), before.sugar);
  assert.equal(await db.stockEvents.count(), before.events);
  assert.equal(await db.outbox.count(), before.outbox, "no queued change either");
});

test("save: a typed price needs a cost on the line", async () => {
  await assert.rejects(recordStockArrived({ lines: [{ productId: sugar.id, quantityMilli: 1000, newPricePesewas: 2000 }] }), TypeError);
  assert.equal((await db.products.get(sugar.id)).defaultPricePesewas, 1200);
});

test("save: on hand, deliveryId, sales and old sale lines are the same with and without the price", async () => {
  await recordCashSale({ amountPesewas: 1200, saleItems: [{ productId: sugar.id, name: "Sugar", quantityMilli: 1000, unit: "piece", unitPricePesewas: 1200, total_amount: 1200 }] });
  const sale = async () => (await db.transactions.toArray()).find((row) => row.type === "sale");
  const saleBefore = await sale();
  const onHandBefore = (await db.products.get(sugar.id)).onHandMilli;
  await recordStockArrived({ lines: [{ productId: sugar.id, quantityMilli: 5000, unitCostPesewas: 950, newPricePesewas: 1500 }] });
  const events = (await db.stockEvents.toArray()).filter((event) => event.kind === "in");
  assert.equal(events.length, 1);
  assert.ok(events[0].deliveryId);
  assert.equal(events[0].unitCostPesewas, 950);
  assert.equal("newPricePesewas" in events[0], false);
  assert.equal((await db.products.get(sugar.id)).onHandMilli, onHandBefore + 5000);
  assert.deepEqual(await sale(), saleBefore, "the sale keeps its own price");
});

test("warning on a Stock arrived line: cost below, equal and above the old price", async () => {
  assert.equal(warns(await stockLine({ cost: "9" })), false);
  assert.equal(warns(await stockLine({ cost: "12" })), true);
  assert.equal(warns(await stockLine({ cost: "13" })), true);
  assert.equal(warns(await stockLine({ cost: "" })), false);
  // The warning is the icon plus the words (the amber notice look), so the wording is read from its text span.
  const [warning] = lineNodes(await stockLine({ cost: "12" }), "data-cost-price-warning");
  assert.ok([...walk(warning)].some((node) => node.props?.children === WARNING));
});

test("warning on a Stock arrived line: the typed new price wins over the old one", async () => {
  assert.equal(warns(await stockLine({ cost: "13", price: "15" })), false);
  assert.equal(warns(await stockLine({ cost: "13", price: "13" })), true);
  assert.equal(warns(await stockLine({ cost: "9", price: "8" })), true);
  // 0 or empty means the old price (12.00) still counts.
  assert.equal(warns(await stockLine({ cost: "13", price: "0" })), true);
  assert.equal(warns(await stockLine({ cost: "9", price: "0" })), false);
});
