import assert from "node:assert/strict";
import { test } from "node:test";
import { soldLinesInWindow } from "../src/pos/bestSellers.js";
import { mostSold } from "../src/utils/mostSold.js";

// rules_global.sell_tiles_four point 1: most sales first (the number of sales with the item, not the quantity);
// ties and items with no sales in the order they were given.
const ITEMS = ["rice", "soap", "oil", "bread", "tea"].map((id) => ({ id }));
const IDS = ITEMS.map(({ id }) => id);
const line = (saleId, productId, quantityMilli = 1_000) => ({ saleId, productId, quantityMilli });

const NOW = Date.UTC(2026, 11, 20, 12);
const DAY = 86_400_000;
const ID = (digit) => `00000000-0000-4000-8000-00000000000${digit}`;
const sale = (id, lines, { daysAgo = 1, type = "sale", ...rest } = {}) => ({ id, type, createdAt: NOW - daysAgo * DAY, items_json: JSON.stringify(lines), ...rest });

test("the item in the most sales is first, whatever the quantities", () => {
  assert.deepEqual(mostSold(ITEMS, [line("1", "rice", 900_000), line("2", "tea"), line("3", "tea"), line("3", "oil"), line("4", "oil"), line("5", "oil")]),
    ["oil", "tea", "rice", "soap", "bread"]);
});

test("ties and items with no sales keep the order they were given", () => {
  assert.deepEqual(mostSold(ITEMS, [line("1", "tea"), line("2", "soap")]), ["soap", "tea", "rice", "oil", "bread"]);
  assert.deepEqual(mostSold([...ITEMS].reverse(), [line("1", "tea"), line("2", "soap")]), ["tea", "soap", "bread", "oil", "rice"]);
});

test("no history: the order they were given; no items: nothing", () => {
  assert.deepEqual(mostSold(ITEMS, []), IDS);
  assert.deepEqual(mostSold(ITEMS), IDS);
  assert.deepEqual(mostSold([], [line("1", "tea")]), []);
});

test("a removed item is not in the list", () => {
  assert.deepEqual(mostSold(ITEMS, [line("1", "gone"), line("2", "gone"), line("3", "bread")]), ["bread", "rice", "soap", "oil", "tea"]);
});

test("a line with no item (a keypad sale) counts for nothing", () => {
  assert.deepEqual(mostSold(ITEMS, [line("1", null), line("2", undefined), line("3", null), line("3", "oil")]), ["oil", "rice", "soap", "bread", "tea"]);
});

test("the same item twice in one sale counts once", () => {
  assert.deepEqual(mostSold(ITEMS, [line("1", "tea"), line("1", "tea"), line("1", "tea"), line("2", "oil"), line("3", "oil")]), ["oil", "tea", "rice", "soap", "bread"]);
});

test("the items are not changed", () => {
  mostSold(ITEMS, [line("1", "tea")]);
  assert.deepEqual(ITEMS.map(({ id }) => id), IDS);
});

test("the lines of the last 30 days: only sales that were not undone, with no money in them", () => {
  const records = [
    sale("new", [{ productId: ID(1), quantityMilli: 2_000, unitPricePesewas: 100 }, { productId: null, quantityMilli: 1_000 }]),
    sale("credit", [{ productId: ID(2), quantityMilli: 1_000 }], { type: "credit_sale", daysAgo: 30 }),
    sale("old", [{ productId: ID(1) }], { daysAgo: 31 }),
    sale("undone", [{ productId: ID(1) }]),
    sale("undo", [], { type: "income_reversal", reversalOfTransactionId: "undone" }),
    sale("spent", [{ productId: ID(1) }], { type: "expense" }),
    { id: "broken", type: "sale", createdAt: NOW, items_json: "{" }
  ];
  assert.deepEqual(soldLinesInWindow(records, NOW), [{ saleId: "new", productId: ID(1) }, { saleId: "new", productId: null }, { saleId: "credit", productId: ID(2) }]);
});
