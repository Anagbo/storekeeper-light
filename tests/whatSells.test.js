import assert from "node:assert/strict";
import { test } from "node:test";
import { allocateStockBatches, collectSaleLines } from "../src/utils/stockBatches.js";
import { bestSellersOf, slowMoversOf } from "../src/utils/whatSells.js";

// rules_global.what_sells points 2 and 3, worked out by hand. Plain records: no database.
const item = (id, name, more = {}) => ({ id, name, unit: "piece", active: true, ...more });
const line = (productId, units, unitPricePesewas, more = {}) => ({
  productId, name: "As sold", unit: "piece", quantityMilli: units * 1000, unitPricePesewas, total_amount: units * unitPricePesewas, ...more
});
let ids = 0;
function sale(lines, more = {}) {
  ids += 1;
  const amountPesewas = lines.reduce((total, { total_amount }) => total + total_amount, 0);
  return { id: `sale-${ids}`, type: "sale", createdAt: ids, amountPesewas, total_amount: amountPesewas, items_json: JSON.stringify(lines), ...more };
}
const undo = (saleId) => ({ id: `undo-${saleId}`, type: "income_reversal", reversalOf: saleId, reversalOfTransactionId: saleId, amountPesewas: 1, items_json: "[]" });

const RICE = item("rice", "Rice");
const SOAP = item("soap", "Soap");
const OIL = item("oil", "Oil");
const short = ({ rows }) => rows.map(({ name, salesPesewas, quantityMilli }) => [name, salesPesewas, quantityMilli]);

test("best sellers: ranked by sales money, not by quantity; a sale with several items is split between them", () => {
  // Soap 10 x 1.00 and 2 x 1.00 = 12.00. Rice 1 x 50.00 and 1 x 45.00 = 95.00. Oil 2 x 20.00 = 40.00.
  const result = bestSellersOf({
    transactions: [sale([line("soap", 10, 100), line("rice", 1, 5_000)]), sale([line("rice", 1, 4_500), line("oil", 2, 2_000), line("soap", 2, 100)])],
    products: [SOAP, OIL, RICE]
  });
  assert.deepEqual(result.rows, [
    { productId: "rice", name: "Rice", unit: "piece", salesPesewas: 9_500n, quantityMilli: 2_000, hasMixedUnit: false },
    { productId: "oil", name: "Oil", unit: "piece", salesPesewas: 4_000n, quantityMilli: 2_000, hasMixedUnit: false },
    { productId: "soap", name: "Soap", unit: "piece", salesPesewas: 1_200n, quantityMilli: 12_000, hasMixedUnit: false }
  ]);
  assert.equal(result.noItemPesewas, 0n);
});

test("best sellers: the five sale types count, nothing else does", () => {
  const types = ["sale", "cash_sale", "credit_sale", "installment_sale", "installment_addon"];
  const others = ["income", "expense", "manual_debt", "debt_adjustment", "supplier_payment"];
  const transactions = [...types, ...others].map((type) => sale([line("rice", 1, 100)], { type }));
  assert.deepEqual(short(bestSellersOf({ transactions, products: [RICE] })), [["Rice", 500n, 5_000]]);
});

test("best sellers: an undone sale is left out, named by either field, also a sale with no item", () => {
  const kept = sale([line("rice", 1, 500)]);
  const undone = sale([line("rice", 4, 500)]);
  const old = sale([line("soap", 1, 500)]);
  const keypad = sale([], { amountPesewas: 700 });
  const transactions = [kept, undone, old, keypad, undo(undone.id), { id: "r", type: "income_reversal", reversalOfTransactionId: old.id }, undo(keypad.id)];
  const result = bestSellersOf({ transactions, products: [RICE, SOAP] });
  assert.deepEqual(short(result), [["Rice", 500n, 1_000]]);
  assert.equal(result.noItemPesewas, 0n);
});

test("best sellers: a removed item is in no row and not in the sales with no item; one hidden from Sell is listed", () => {
  const result = bestSellersOf({
    transactions: [sale([line("rice", 1, 900), line("soap", 1, 500), line("gone", 1, 300)])],
    products: [{ ...RICE, deletedAt: 5 }, { ...SOAP, active: false, deletedAt: null }]
  });
  assert.deepEqual(short(result), [["Soap", 500n, 1_000]]);
  assert.equal(result.noItemPesewas, 0n);
});

test("best sellers: a line in another unit than the item's unit of now keeps the sales and omits the quantity", () => {
  const products = [item("rice", "Rice", { unit: "kg" }), item("soap", "Soap", { unit: "bag" }), item("oil", "Oil", { unit: undefined })];
  const transactions = [
    sale([line("rice", 2, 500, { unit: "kg" }), line("rice", 3, 400)]),
    // Every line in the old unit, and an item and a line that say no unit (pieces).
    sale([line("soap", 1, 900), line("oil", 2, 100, { unit: undefined })])
  ];
  assert.deepEqual(bestSellersOf({ transactions, products }).rows.map(({ name, salesPesewas, quantityMilli, hasMixedUnit }) => [name, salesPesewas, quantityMilli, hasMixedUnit]), [
    ["Rice", 2_200n, null, true],
    ["Soap", 900n, null, true],
    ["Oil", 200n, 2_000, false]
  ]);
});

test("best sellers: keypad sales, Other amount lines and goods that are only described are the sales with no item", () => {
  const result = bestSellersOf({
    transactions: [
      sale([], { amountPesewas: 1_000 }),
      sale([line("rice", 1, 500), line(null, 1, 250, { name: "Other amount" })]),
      sale([{ name: "Two bags of cement", quantityMilli: 2_000, unit: "piece", total_amount: 12_000 }], { paymentType: "credit" }),
      sale([], { amountPesewas: 30, items_json: "not a list" })
    ],
    products: [RICE]
  });
  assert.deepEqual(short(result), [["Rice", 500n, 1_000]]);
  assert.equal(result.noItemPesewas, 13_280n);
});

test("best sellers: equal sales are A to Z, two items of one name keep one order", () => {
  const products = [SOAP, item("b", "Bread"), RICE, item("a", "Bread")];
  const lines = products.map(({ id }) => line(id, 1, 500));
  for (const order of [lines, [...lines].reverse()]) {
    assert.deepEqual(bestSellersOf({ transactions: [sale(order)], products }).rows.map(({ productId }) => productId), ["a", "b", "rice", "soap"]);
  }
});

test("best sellers: a part of a unit rounds as the sale did; a sum past the safe numbers stays exact", () => {
  // 3.33 x 1.5 kg = 4.995, saved as 5.00.
  const kg = item("rice", "Rice", { unit: "kg" });
  assert.deepEqual(short(bestSellersOf({ transactions: [sale([line("rice", 1.5, 333, { unit: "kg" })])], products: [kg] })), [["Rice", 500n, 1_500]]);
  const most = Number.MAX_SAFE_INTEGER;
  assert.deepEqual(short(bestSellersOf({ transactions: [sale([line("rice", 1, most)]), sale([line("rice", 1, most)])], products: [RICE] })), [["Rice", 2n * BigInt(most), 2_000]]);
});

test("best sellers: nothing sold", () => {
  assert.deepEqual(bestSellersOf({ transactions: [], products: [RICE] }), { rows: [], noItemPesewas: 0n });
  assert.deepEqual(bestSellersOf({}), { rows: [], noItemPesewas: 0n });
});

const DAY = 86_400_000;
const NOW = new Date(2026, 11, 19, 12).getTime();
const ago = (days) => NOW - days * DAY;
const stockIn = (productId, days, units, more = {}) => ({ id: `${productId}-in-${days}`, productId, kind: "in", signedQuantityMilli: units * 1000, createdAt: ago(days), ...more });
// The real engine on plain records: each shop item with its stock events; sales as [item id, days ago, units].
function slow(items, sales = [], undone = []) {
  const transactions = sales.map(([productId, days, units]) => sale([line(productId, units, 500)], { id: `${productId}-${days}`, createdAt: ago(days) }));
  const lines = collectSaleLines(new Map(), transactions);
  const products = items.map(([product]) => ({ trackStock: true, ...product }));
  // As loadStockBatches: the items that are not counted are not in it, the removed ones are.
  const batches = new Map(products.filter(({ trackStock }) => trackStock).map(({ id, unit }, index) => [id, allocateStockBatches({
    productId: id, unit, stockEvents: items[index].slice(1), saleLines: lines.get(id) ?? [], reversedSaleIds: undone
  })]));
  return slowMoversOf({ batches, products, now: NOW });
}
const names = ({ rows }) => rows.map(({ name }) => name);

test("not sold in 30 days: sold 31 days ago is listed, sold 29 days ago is not, exactly 30 days ago is not", () => {
  const result = slow(
    [[RICE, stockIn("rice", 60, 10)], [SOAP, stockIn("soap", 60, 10)], [OIL, stockIn("oil", 60, 10)]],
    [["rice", 31, 4], ["soap", 40, 2], ["soap", 29, 1], ["oil", 30, 1]]
  );
  assert.deepEqual(result, { rows: [{ productId: "rice", name: "Rice", unit: "piece", onHandMilli: 6_000, lastSaleAt: ago(31) }], countsStock: true });
});

test("not sold in 30 days: a never sold item counts when its stock is 30 days old; new stock is never slow", () => {
  const result = slow([
    [RICE, stockIn("rice", 30, 3)],
    [SOAP, stockIn("soap", 29, 3)],
    // Recorded yesterday but arrived 40 days ago; recorded 40 days ago and topped up yesterday: both are old.
    [OIL, stockIn("oil", 1, 3, { arrivedAt: ago(40) })],
    [item("milk", "Milk"), stockIn("milk", 40, 3), stockIn("milk", 1, 3)]
  ]);
  assert.deepEqual(result.rows.map(({ name, lastSaleAt }) => [name, lastSaleAt]), [["Milk", null], ["Oil", null], ["Rice", null]]);
});

test("not sold in 30 days: the old stock is all sold and only new stock is left, so it is not slow", () => {
  // 5 came 90 days ago and were sold 50 days ago; the 8 that are here came 10 days ago.
  assert.deepEqual(names(slow([[RICE, stockIn("rice", 90, 5), stockIn("rice", 10, 8)]], [["rice", 50, 5]])), []);
  // One of the old ones is still here.
  assert.deepEqual(names(slow([[RICE, stockIn("rice", 90, 5), stockIn("rice", 10, 8)]], [["rice", 50, 4]])), ["Rice"]);
});

test("not sold in 30 days: found stock counts by the date it was found", () => {
  const found = (productId, days) => ({ id: `${productId}-count`, productId, kind: "count", signedQuantityMilli: 4_000, countedQuantityMilli: 4_000, createdAt: ago(days) });
  assert.deepEqual(names(slow([[RICE, found("rice", 35)], [SOAP, found("soap", 5)]])), ["Rice"]);
});

test("not sold in 30 days: nothing left, sold more than recorded, not counted and removed items are left out", () => {
  const result = slow([
    [RICE, stockIn("rice", 60, 5)],
    [SOAP, stockIn("soap", 60, 5)],
    [{ ...OIL, trackStock: false }, stockIn("oil", 60, 5)],
    [item("milk", "Milk", { deletedAt: ago(2) }), stockIn("milk", 60, 5)]
  ], [["rice", 50, 5], ["soap", 50, 7]]);
  assert.deepEqual(result, { rows: [], countsStock: true });
});

test("not sold in 30 days: an undone sale is not the last sale", () => {
  const items = [[RICE, stockIn("rice", 60, 5)], [SOAP, stockIn("soap", 60, 5)]];
  const sales = [["rice", 45, 1], ["rice", 3, 1], ["soap", 2, 1]];
  assert.deepEqual(names(slow(items, sales)), []);
  assert.deepEqual(slow(items, sales, ["rice-3", "soap-2"]).rows.map(({ name, onHandMilli, lastSaleAt }) => [name, onHandMilli, lastSaleAt]), [
    ["Soap", 5_000, null], ["Rice", 4_000, ago(45)]
  ]);
});

test("not sold in 30 days: never sold first (oldest stock first), then the longest unsold, ties A to Z", () => {
  const items = [["e", "Eggs", 50], ["d", "Dates", 70], ["c", "Corn", 100], ["b", "Beans", 100], ["a", "Apples", 100], ["f", "Figs", 70]];
  const result = slow(items.map(([id, name, days]) => [item(id, name), stockIn(id, days, 9)]), [["c", 40, 1], ["b", 80, 1], ["a", 40, 1]]);
  assert.deepEqual(names(result), ["Dates", "Figs", "Eggs", "Beans", "Apples", "Corn"]);
});

test("not sold in 30 days: says when no item counts stock; a removed one does not count", () => {
  assert.deepEqual(slow([]), { rows: [], countsStock: false });
  assert.deepEqual(slow([[{ ...RICE, trackStock: false }], [{ ...SOAP, deletedAt: 1 }, stockIn("soap", 60, 5)]]), { rows: [], countsStock: false });
});
