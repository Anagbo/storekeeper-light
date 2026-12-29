import assert from "node:assert/strict";
import test from "node:test";
import { safeText } from "../src/export/safeText.js";
import { closestNameFinder, nameKey, readName } from "../src/upload/names.js";
import { checkUploadText } from "../src/upload/readUpload.js";

// Upload rules 5, 7, 9 and 10: names, what the form allows, the shop's items, and the look-again marks.

const item = (id, name, more = {}) => ({ id, name, unit: "piece", trackStock: true, defaultPricePesewas: 1000, cost_price_pesewas: 800, lowStockAtMilli: 5000, ...more });
const ITEMS_HEAD = "Item name,Selling price,Cost,Quantity,Unit,Low stock warning";
const STOCK_HEAD = "Item name,Quantity,Cost,New selling price";
const rowsOf = (kind, lines, items = []) => {
  const result = checkUploadText([kind === "items" ? ITEMS_HEAD : STOCK_HEAD, ...lines].join("\n"), { kind, items });
  assert.equal(result.ok, true, JSON.stringify(result));
  return result.rows;
};
const itemsRow = (line, items) => rowsOf("items", [line], items)[0];
const stockRow = (line, items) => rowsOf("stock", [line], items)[0];
const codes = (list) => list.map(({ code, field }) => (field ? `${code}:${field}` : code));

test("names: cleaned as the form does, and what Excel changed is found", () => {
  const good = [
    ["  Milo  tin ", "Milo tin"], ["Rice\r\n5 kg", "Rice 5 kg"], ["Rice\u00a05 kg", "Rice 5 kg"], ["bread", "Bread"], ["iPhone case", "iPhone case"],
    ["265/65R17", "265/65R17"], ["1/2 inch", "1/2 inch"], ["007", "007"], ["3-in-1", "3-in-1"], ["May-flower", "May-flower"], ["Mar-2-go", "Mar-2-go"],
    ["=1+1", "=1+1"], ["@home", "@home"], ["'n Joy", "'n Joy"], ["x".repeat(80), "X".concat("x".repeat(79))]
  ];
  for (const [cell, name] of good) assert.deepEqual(readName(cell), { name, problem: null }, cell);
  for (const cell of ["01-Feb", "Jan-03", "3-Jan", "3-jan-25", "03-Jan-2025", "Sep-2024", "1/2/2025", "1.23E+11", "1,23E+11", "2E+05"]) {
    assert.equal(readName(cell).problem?.code, "name_changed_by_excel", cell);
  }
  assert.equal(readName(" \n ").problem.code, "name_missing");
  assert.deepEqual(readName("X".repeat(81)).problem, { code: "name_too_long", field: "name", value: "X".repeat(81), length: 81, max: 80 });
});

test("names from our own export come back as they were", () => {
  for (const name of ["=SUM(A1)", "+Plus", "-10% juice", "@home", "Milo"]) assert.equal(readName(safeText(name)).name, name);
});

test("one compare key: capitals, spaces and accents do not matter; other letters do", () => {
  const same = [["MILO Tin", " milo  tin "], ["Pâté", "pate"], ["Caf\u00e9", "Cafe\u0301"], ["CAFÉ", "cafe"]];
  for (const [a, b] of same) assert.equal(nameKey(a), nameKey(b), `${a} = ${b}`);
  const different = [["Milo", "Mil0"], ["Kɔkɔ", "Koko"], ["Coca-Cola", "Coca Cola"], ["1/2 inch", "12 inch"]];
  for (const [a, b] of different) assert.notEqual(nameKey(a), nameKey(b), `${a} / ${b}`);
});

test("a close name is found only when it is clearly close", () => {
  const find = (name, ...known) => closestNameFinder(known.map((text) => ({ key: nameKey(text), text })))(name)?.text ?? null;
  const cases = [
    ["Paracetmol 500mg", ["Paracetamol 500mg", "Paracetamol 250mg"], "Paracetamol 500mg"],
    ["Coca Cola", ["Coca-Cola", "Fanta"], "Coca-Cola"],
    ["Coking oil", ["Cooking oil"], "Cooking oil"],
    ["Cooking iol", ["Cooking oil"], null], // short words must be equal, as sizes are
    ["Mlio tin", ["Milo tin"], "Milo tin"],
    ["Fanta 350ml", ["Fanta 500ml"], null],
    ["Shirt blue L", ["Shirt blue M", "Shirt blue XL"], null],
    ["265/65R17", ["265/60R17"], null],
    ["12 inch pipe", ["1/2 inch pipe"], null],
    ["Milk", ["Milo"], null],
    ["Bread", ["Butter"], null],
    ["Biscuits A", ["Biscuits B"], null],
    ["Sardines", ["Sardine", "Sardined"], null]
  ];
  for (const [name, known, expected] of cases) assert.equal(find(name, ...known), expected, name);
});

test("items file: new, same, changed, and a name that fits two", () => {
  const shop = [item("a", "Milo"), item("b", "Rice"), item("c", "rice "), item("d", "Gari", { deletedAt: 5 }), item("e", "Pâté", { defaultPricePesewas: 0, cost_price_pesewas: null })];
  const [added, same, empty, changed, two, deleted, priced] = rowsOf("items", [
    "Bread,5,4,12,pcs,3", "MILO,10.00,8,,,5", "Mi lo,,,,,", "pate,12,,,,", "Rice,5,,,,", "Gari,3,,,,", "Sugar,,,,,"
  ], shop);
  assert.deepEqual([added.outcome, added.itemId, added.values], ["new", null, { pricePesewas: 500, costPesewas: 400, unit: "piece", quantityMilli: 12_000, lowStockAtMilli: 3000 }]);
  assert.deepEqual([same.outcome, same.itemId, same.changes, same.marks], ["same", "a", [], []]);
  assert.equal(empty.outcome, "new");
  assert.deepEqual([changed.outcome, changed.itemId, changed.changes], ["changed", "e", [{ field: "price", from: null, to: 1200 }]]);
  assert.deepEqual([two.outcome, two.usable, two.itemIds, two.values], ["fits_two", false, ["b", "c"], null]);
  assert.equal(deleted.outcome, "new", "a deleted item is not there");
  assert.deepEqual([priced.outcome, priced.values], ["new", { pricePesewas: null, costPesewas: null, unit: "piece", quantityMilli: null, lowStockAtMilli: null }]);
});

test("items file: old and new of price, cost and warning; an empty cell never erases", () => {
  const shop = [item("a", "Milo")];
  assert.deepEqual(itemsRow("milo,11,7.50,,,6", shop).changes, [
    { field: "price", from: 1000, to: 1100 }, { field: "cost", from: 800, to: 750 }, { field: "warning", from: 5000, to: 6000 }
  ]);
  assert.deepEqual([itemsRow("milo,,,,,", shop).outcome, itemsRow("milo,,,,,", shop).changes], ["same", []]);
  assert.deepEqual(itemsRow("milo,,0,,,0", shop).changes, [{ field: "cost", from: 800, to: 0 }, { field: "warning", from: 5000, to: 0 }]);
});

test("items file: what is not used, the row says", () => {
  const shop = [item("a", "Milo"), item("b", "Oil", { trackStock: false }), item("c", "Rice", { unit: "kg" })];
  assert.deepEqual(itemsRow("Milo,,,40,,", shop).notes, [{ code: "quantity_not_used", value: "40" }]);
  assert.deepEqual(itemsRow("Oil,,,,,3", shop).notes, [{ code: "warning_not_used", value: "3" }]);
  assert.deepEqual(itemsRow("Milo,,,,bag,", shop).notes, [{ code: "unit_not_used", value: "bag", unit: "piece" }]);
  const weighed = itemsRow("Rice,,,,,2.5", shop);
  assert.deepEqual([weighed.usable, weighed.changes], [true, [{ field: "warning", from: 5000, to: 2500 }]], "the warning is read in the item's own unit");
  const uncounted = itemsRow("Bread,5,,,,3", shop);
  assert.deepEqual([uncounted.usable, uncounted.notes, uncounted.values.lowStockAtMilli], [true, [{ code: "warning_not_used", value: "3" }], null]);
  assert.equal(uncounted.values.quantityMilli, null, "empty is not counted");
  assert.equal(itemsRow("Bread,5,,0,,", shop).values.quantityMilli, 0, "0 is counted, with none");
});

test("problems of an items row", () => {
  const cases = [
    [",5,,,,", ["name_missing:name"]],
    ["Bread,0,,,,", ["price_zero:price"]],
    ["Bread,-5,-4,,,", ["number_negative:price", "number_negative:cost"]],
    ["Bread,five,,,,", ["number_unclear:price"]],
    ["Bread,5.123456,,,,", ["too_many_decimals:price"]],
    ["Bread,,,2.5,bag,1.5", ["decimals_not_allowed:quantity", "decimals_not_allowed:warning"]],
    ["Bread,,,2.5,carton,", ["unit_unknown:unit"]],
    ["01-Feb,5,,,,", ["name_changed_by_excel:name"]]
  ];
  for (const [line, expected] of cases) {
    const row = itemsRow(line);
    assert.deepEqual(codes(row.problems), expected, line);
    assert.deepEqual([row.usable, row.outcome, row.values, row.changes], [false, null, null, []], line);
  }
  assert.deepEqual(itemsRow("Bread,,,2.5,bag,").problems, [{ code: "decimals_not_allowed", field: "quantity", value: "2.5", unit: "bag" }]);
  assert.equal(itemsRow("Bread,,0,2.5,kg,1.25").usable, true, "a cost of 0 and decimals of kg are fine");
});

test("the same name twice: in an items file a problem on every such row, in a stock file kept and marked", () => {
  const items = rowsOf("items", ["Café,5,,,,", "Bread,5,,,,", "CAFE,6,,,,"]);
  assert.deepEqual(items.map(({ usable }) => usable), [false, true, false]);
  assert.deepEqual(items.map(({ problems }) => problems), [
    [{ code: "name_twice", field: "name", value: "Café", rows: [4] }], [], [{ code: "name_twice", field: "name", value: "CAFE", rows: [2] }]
  ]);
  const stock = rowsOf("stock", ["Milo,5,,", "milo,6,,"], [item("a", "Milo")]);
  assert.deepEqual(stock.map(({ usable, marks }) => [usable, marks]), [[true, [{ code: "name_twice", rows: [3] }]], [true, [{ code: "name_twice", rows: [2] }]]]);
});

test("stock file: arrived, not found with the closest name, not counted, fits two", () => {
  const shop = [item("a", "Paracetamol 500mg"), item("b", "Oil", { trackStock: false }), item("c", "Rice"), item("d", "RICE"), item("e", "Beans", { unit: "kg" })];
  const arrived = stockRow("paracetamol  500MG,24,9,12", shop);
  assert.deepEqual([arrived.outcome, arrived.itemId, arrived.values], ["arrived", "a", { pricePesewas: 1200, costPesewas: 900, unit: "piece", quantityMilli: 24_000, lowStockAtMilli: null }]);
  assert.deepEqual(arrived.changes, [{ field: "price", from: 1000, to: 1200 }, { field: "cost", from: 800, to: 900 }]);
  const near = stockRow("Paracetamol 500 mg,24,,", shop);
  assert.deepEqual([near.outcome, near.usable, near.closest], ["not_found", false, { itemId: "a", name: "Paracetamol 500mg" }]);
  const far = stockRow("Soap,24,,", shop);
  assert.deepEqual([far.outcome, "closest" in far], ["not_found", false]);
  assert.deepEqual([stockRow("Oil,3,,", shop).outcome, stockRow("Oil,3,,", shop).usable], ["not_counted", false]);
  assert.deepEqual(stockRow("Rice,3,,", shop).itemIds, ["c", "d"]);
  assert.equal(stockRow("Beans,2.5,,", shop).values.quantityMilli, 2500, "decimals by the item's own unit");
});

test("stock file: a new price of 0 is no change; the quantity must be there and above 0", () => {
  const shop = [item("a", "Milo")];
  const row = stockRow("Milo,5,,0", shop);
  assert.deepEqual([row.usable, row.values.pricePesewas, row.changes], [true, null, []]);
  assert.deepEqual(codes(stockRow("Milo,,,", shop).problems), ["quantity_missing:quantity"]);
  assert.deepEqual(codes(stockRow("Milo,0,,", shop).problems), ["quantity_zero:quantity"]);
  assert.deepEqual(codes(stockRow("Milo,x,,", shop).problems), ["number_unclear:quantity"]);
  assert.deepEqual(codes(stockRow("Milo,1.5,,", shop).problems), ["decimals_not_allowed:quantity"]);
});

test("look again: price below cost, 10 times higher or lower, a very similar name", () => {
  const shop = [item("a", "Milo tin"), item("b", "Cooking oil")];
  assert.deepEqual(itemsRow("Bread,3,4,,,", shop).marks, [{ code: "price_below_cost", pricePesewas: 300, costPesewas: 400 }]);
  assert.deepEqual(itemsRow("Bread,4,4,,,", shop).marks, []);
  assert.deepEqual(itemsRow("Milo tin,7,,,,", shop).marks, [{ code: "price_below_cost", pricePesewas: 700, costPesewas: 800 }], "against the saved cost");
  assert.deepEqual(itemsRow("Milo tin,100,,,,", shop).marks, [{ code: "far_from_before", field: "price", from: 1000, to: 10_000 }]);
  assert.deepEqual(itemsRow("Milo tin,99.99,,,,", shop).marks, []);
  assert.deepEqual(itemsRow("Milo tin,,0.80,,,", shop).marks, [{ code: "far_from_before", field: "cost", from: 800, to: 80 }]);
  assert.deepEqual(itemsRow("Milo tin,,0.81,,,", shop).marks, []);
  assert.deepEqual(itemsRow("Coking oil,5,,,,", shop).marks, [{ code: "similar_name", itemId: "b", name: "Cooking oil" }]);
  assert.deepEqual(codes(stockRow("Milo tin,5,80,", shop).marks), ["price_below_cost", "far_from_before:cost"]);
  const cheap = [item("c", "Soap", { defaultPricePesewas: 500 })];
  assert.deepEqual(itemsRow("Soap,5,8,,,", cheap).marks, [], "nothing changes, so there is nothing to look at");
});
