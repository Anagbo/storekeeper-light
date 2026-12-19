import assert from "node:assert/strict";
import { test } from "node:test";
import { bestSellersOf } from "../src/utils/whatSells.js";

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
