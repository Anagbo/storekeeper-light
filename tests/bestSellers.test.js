import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { BEST_SELLER_DAYS, orderByBestSellers, soldInWindow } from "../src/pos/bestSellers.js";
import { loadJsx, render, setLiveQuery, walk } from "./helpers/renderJsx.js";
import { product, productIdFor } from "./helpers/builders.js";

// layout_v2 point 7 BEST SELLERS (V2-2): the Sell grid is ordered by the quantity sold over the last 30 days
// (reversed sales left out; Other amount and keypad lines ignored; quantities compared in the item's own unit);
// ties and items with no sales A to Z; Find item filters that same order; nothing is stored. The order is
// applied in useSellCart for phone 20 only: useSellableProducts (Stock arrived, Count stock) keeps A to Z.

globalThis.HTMLElement ??= class {};

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 18, 12);
const [BREAD, OIL, RICE, SUGAR, WATER] = ["Bread", "Oil", "Rice", "Sugar", "Water"].map((name, index) => product({ id: productIdFor(index + 1), name, defaultPricePesewas: 100 }));
const ALL = [WATER, SUGAR, RICE, OIL, BREAD];
let next = 0;
const line = (item, quantityMilli) => ({ productId: item.id, name: item.name, quantityMilli, unit: item.unit ?? "piece", unitPricePesewas: 100 });
const sale = (lines, { daysAgo = 1, type = "sale", id = `sale-${(next += 1)}` } = {}) => ({ id, type, createdAt: NOW - daysAgo * DAY, items_json: JSON.stringify(lines) });
const names = (list) => list.map((item) => item.name);
const order = (transactions) => names(orderByBestSellers(ALL, soldInWindow(transactions, NOW)));

test("most sold in the last 30 days first; the items with no sales follow A to Z", () => {
  assert.deepEqual(order([sale([line(RICE, 3000)]), sale([line(SUGAR, 1000), line(RICE, 1000)]), sale([line(WATER, 2000)])]), ["Rice", "Water", "Sugar", "Bread", "Oil"]);
});

test("ties are A to Z", () => {
  assert.deepEqual(order([sale([line(WATER, 2000)]), sale([line(OIL, 2000)]), sale([line(BREAD, 1000)])]), ["Oil", "Water", "Bread", "Rice", "Sugar"]);
});

test("a shop with no sales is A to Z", () => {
  assert.deepEqual(order([]), ["Bread", "Oil", "Rice", "Sugar", "Water"]);
});

test("a reversed sale is left out (income_reversal with reversalOfTransactionId, and reversalOf)", () => {
  const big = sale([line(WATER, 9000)], { id: "big" });
  const other = sale([line(SUGAR, 8000)], { id: "other" });
  const reversals = [
    { id: "undo-1", type: "income_reversal", createdAt: NOW - DAY / 2, reversalOfTransactionId: "big" },
    { id: "undo-2", type: "income_reversal", createdAt: NOW - DAY / 2, reversalOf: "other" }
  ];
  assert.deepEqual(order([big, other, sale([line(RICE, 1000)]), ...reversals]), ["Rice", "Bread", "Oil", "Sugar", "Water"]);
});

test("the window is the last 30 days: a sale older than 30 days does not count", () => {
  assert.equal(BEST_SELLER_DAYS, 30);
  assert.deepEqual(order([sale([line(WATER, 9000)], { daysAgo: 31 }), sale([line(SUGAR, 1000)], { daysAgo: 29 })]), ["Sugar", "Bread", "Oil", "Rice", "Water"]);
  assert.deepEqual(order([sale([line(WATER, 9000)], { daysAgo: 30 })]), ["Water", "Bread", "Oil", "Rice", "Sugar"], "exactly 30 days ago is inside");
});

test("Other amount and keypad lines are ignored; only sale types count (an expense with lines does not)", () => {
  const otherAmount = { productId: null, name: "Other amount", quantityMilli: 50_000, unit: "piece", unitPricePesewas: 900 };
  const keypadOnly = { id: "keypad", type: "sale", createdAt: NOW - DAY, items_json: "[]" };
  const expense = { id: "stock", type: "expense", createdAt: NOW - DAY, items_json: JSON.stringify([line(WATER, 9000)]) };
  assert.deepEqual(order([sale([otherAmount, line(OIL, 1000)]), keypadOnly, expense]), ["Oil", "Bread", "Rice", "Sugar", "Water"]);
});

test("every sale type counts (credit, instalment and add-on sales too)", () => {
  assert.deepEqual(order([sale([line(SUGAR, 1000)], { type: "credit_sale" }), sale([line(SUGAR, 1000)], { type: "installment_sale" }), sale([line(RICE, 1000)], { type: "installment_addon" })]), ["Sugar", "Rice", "Bread", "Oil", "Water"]);
});

test("quantities are compared in each item's own unit: 2.5 kg of rice beats 2 pieces of bread", () => {
  const rice = { ...RICE, unit: "kg" };
  assert.deepEqual(names(orderByBestSellers([BREAD, rice], soldInWindow([sale([line(BREAD, 2000)]), sale([{ ...line(rice, 2500), unit: "kg" }])], NOW))), ["Rice", "Bread"]);
});

test("5,000 sale lines: the order is worked out in well under 50 ms (the time is printed for the report)", () => {
  const items = Array.from({ length: 200 }, (_, index) => product({ id: productIdFor(index + 10), name: `Item ${String(index).padStart(3, "0")}`, defaultPricePesewas: 100 }));
  const transactions = Array.from({ length: 1250 }, (_, index) => sale(Array.from({ length: 4 }, (__, n) => line(items[(index * 7 + n * 13) % 200], 1000 + n * 500)), { daysAgo: (index % 45) + 0.5 }));
  const runs = [];
  for (let run = 0; run < 7; run += 1) {
    const start = performance.now();
    orderByBestSellers(items, soldInWindow(transactions, NOW));
    runs.push(performance.now() - start);
  }
  const median = runs.sort((a, b) => a - b)[3];
  console.log(`best sellers, 5,000 lines (1,250 sales x 4 lines, 200 items): median ${median.toFixed(2)} ms over 7 runs`);
  assert.ok(median < 50, `${median} ms`);
});

// ---- in the screens: phone 20 orders its tiles; Find item filters that order; Stock arrived keeps A to Z ----

let liveResults = new Map();
// The ranking is kept in memory (sell_tiles_four point 10): each test loads Sell anew, so it starts with none.
let run = 0;
const realLiveQuery = (deps, query) => {
  const key = `${String(query)}|${JSON.stringify(deps)}`;
  if (!liveResults.has(key)) {
    liveResults.set(key, undefined);
    Promise.resolve().then(query).then((value) => liveResults.set(key, value), () => liveResults.set(key, null));
  }
  return liveResults.get(key);
};
after(async () => {
  setLiveQuery(null);
  db.close();
  await db.delete();
});
beforeEach(async () => {
  liveResults = new Map();
  run += 1;
  setLiveQuery(realLiveQuery);
  await Promise.all([db.products, db.transactions].map((table) => table.clear()));
});

const settle = async (view) => {
  for (let round = 0; round < 10; round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    view.rerender();
  }
};
const tileNames = (view) => [...walk(view.tree)].filter((node) => node.type === "button" && node.props?.["data-item-tile"] !== undefined).map((node) => node.props["data-item-tile"]);

// trackStock: Stock arrived lists only the items whose stock is counted; Sell lists them all the same.
async function seedShop() {
  await db.products.bulkAdd(ALL.map((item) => ({ ...item, active: true, trackStock: true })));
  const now = Date.now();
  await db.transactions.bulkAdd([
    { ...sale([line(SUGAR, 4000)]), createdAt: now - DAY },
    { ...sale([line(OIL, 2000)]), createdAt: now - 2 * DAY },
    { ...sale([line(WATER, 9000)]), createdAt: now - 40 * DAY }
  ]);
}

async function sellWithItems() {
  const { default: SellWithItems } = await loadJsx("src/pos/SellWithItems.jsx", {}, run);
  const view = render({ type: SellWithItems, props: { params: {}, onBack() {}, onNavigate() {}, onUpdateParams() {} } });
  await settle(view);
  // rules_global.sell_tiles_four: this order is the order of all the items, behind Show more.
  [...walk(view.tree)].find((node) => node.type === "button" && node.props?.["data-sell-tiles-toggle"] !== undefined).props.onClick();
  await settle(view);
  return view;
}

test("phone 20: the tiles are in the best-seller order, from the sales on the phone", async () => {
  await seedShop();
  assert.deepEqual(tileNames(await sellWithItems()), ["Sugar", "Oil", "Bread", "Rice", "Water"]);
});

test("phone 20: Find item filters that same order", async () => {
  await seedShop();
  const view = await sellWithItems();
  [...walk(view.tree)].find((node) => node.type === "input").props.onChange({ target: { value: "r" } });
  await settle(view);
  assert.deepEqual(tileNames(view), ["Sugar", "Bread", "Rice", "Water"], "Sugar (sold) first, then A to Z");
});

test("phone 20 in a shop with no sales: A to Z", async () => {
  await db.products.bulkAdd(ALL.map((item) => ({ ...item, active: true })));
  assert.deepEqual(tileNames(await sellWithItems()), ["Bread", "Oil", "Rice", "Sugar", "Water"]);
});

test("Stock arrived (80) keeps A to Z in a shop with sales (useSellableProducts is not reordered)", async () => {
  await seedShop();
  const { default: StockArrived } = await loadJsx("src/pos/StockArrived.jsx");
  const view = render({ type: StockArrived, props: { params: {}, onBack() {}, onSaved() {}, onUpdateParams() {} } });
  await settle(view);
  // rules_global.stock_arrived_layout: 4 at first on the phone.
  assert.deepEqual(tileNames(view), ["Bread", "Oil", "Rice", "Sugar"]);
  [...walk(view.tree)].find((node) => node.type === "button" && node.props?.["data-sell-tiles-toggle"] !== undefined).props.onClick();
  await settle(view);
  assert.deepEqual(tileNames(view), ["Bread", "Oil", "Rice", "Sugar", "Water"]);
});
