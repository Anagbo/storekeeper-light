import assert from "node:assert/strict";
import test from "node:test";
import { afterStockUpload, backRoute, POS_ROUTES } from "../src/pos/routes.js";
import { screenAllowed } from "../src/pos/ownerRoutes.js";
import { countToSave, downloadReasons, firstTicks, hasBox, rowsLeftOut, stockSteps, tickedChanges, untickedRows, uploadView, withAllChanges } from "../src/pos/uploadRows.js";
import { SAVE_WORDS } from "../src/pos/uploadWords.js";
import { checkUploadText } from "../src/upload/readUpload.js";

// Upload stock (96, rules_global.upload_stock): the check list, the one box of a row, and the stock before and after.

const HEADING = "Item name,Quantity,Cost,New selling price";
const item = (id, name, more = {}) => ({ id, name, unit: "piece", trackStock: true, defaultPricePesewas: 1000, cost_price_pesewas: 800, ...more });
const ITEMS = [
  item("bread", "Bread"), item("milo", "Milo"), item("sugar", "Sugar", { unit: "kg" }), item("tyre", "Tyre", { defaultPricePesewas: 125000, cost_price_pesewas: 98000 }),
  item("milk", "Milk (tin)"), item("airtime", "AT airtime", { trackStock: false })
];
const read = (lines) => checkUploadText([HEADING, ...lines].join("\n"), { kind: "stock", items: ITEMS });
const view = (lines, mayCost = true) => uploadView(read(lines), { mayCost });
const inFile = (rows) => [...rows].sort((a, b) => a.row - b.row);

test("the groups, the ticks at first and the lines of every kind of row", () => {
  const { rows, counts } = view([
    "Milo,24,8.50,", // 2 a new cost alone: Ready
    "Bread,40,8,12", // 3 a new price: Changed
    "Tyre,8,980,125", // 4 a price 10 times lower
    "Mlik (tin),24,7.20,", // 5 not in the items
    "AT airtime,50,,", // 6 not counted
    "Sugar,2.5,85,", // 7 a cost 10 times higher
    "Milk (tin),1,,7" // 8 below the cost
  ]);
  assert.deepEqual(rows.map(({ row, group }) => [row, group]), [[5, "leftOut"], [6, "leftOut"], [4, "lookAgain"], [7, "lookAgain"], [8, "lookAgain"], [3, "changed"], [2, "ready"]]);
  assert.deepEqual(counts, { all: 7, ready: 4, changed: 1, leftOut: 2 });
  assert.deepEqual(rows.map(hasBox), [false, false, true, true, true, true, false]);
  const first = firstTicks(rows);
  assert.deepEqual([...first].sort(), [3, 8], "not the rows with a price or a cost that is 10 times off");
  assert.equal(countToSave(rows, first), 3);
  const [milo, bread, tyre, milk, airtime, sugar, tin] = inFile(rows);
  assert.deepEqual([milo.reasons, bread.reasons, tyre.reasons], [[], ["Price was ₵10.00, now ₵12.00"], ["Price was ₵1,250.00, now ₵125.00", "Price is below cost"]]);
  assert.deepEqual([milk.reasons, airtime.reasons], [["Not in your items. Did you mean Milk (tin)?"], ["You do not count this item yet"]]);
  assert.deepEqual(sugar.reasons, ["Cost was ₵8.00, now ₵85.00", "Price is below cost"]);
  assert.deepEqual(tin.reasons, ["Price was ₵10.00, now ₵7.00", "Price is below cost"]);
  assert.deepEqual([milo.quantity, milo.cost, milo.price], ["+24", "₵8.50", ""]);
  assert.deepEqual([bread.price, sugar.quantity, milk.quantity, milk.cost], ["₵12.00", "+2.5 kg", "+24", "₵7.20"]);
});

test("one box for the whole row: what is unticked is left out, what is ticked gives its new price", () => {
  const { rows } = view(["Bread,40,8,12", "Tyre,8,980,125", "Milo,24,9,"]);
  const first = firstTicks(rows);
  assert.deepEqual([tickedChanges(rows, first), untickedRows(rows, first)], [[{ row: 2, field: "price" }], [3]]);
  assert.deepEqual([tickedChanges(rows, new Set()), untickedRows(rows, new Set()).sort()], [[], [2, 3]], "a Changed row too");
  assert.deepEqual([...downloadReasons(rowsLeftOut(rows, new Set()))], [[2, "Price was ₵10.00, now ₵12.00"], [3, "Price was ₵1,250.00, now ₵125.00. Price is below cost"]]);
  assert.deepEqual([...withAllChanges(new Set(), rows)], [2], "Tick all changes: the Changed rows only");
});

test("before and after: an item in two rows counts on, a row without a tick is not counted", () => {
  const { rows } = view(["Bread,10,,", "Milo,5,,", "Bread,3,,", "Sugar,2.5,,"]);
  const onHand = new Map([["bread", 12000], ["milo", 0], ["sugar", 6000]]);
  const all = firstTicks(rows);
  assert.deepEqual([...all].sort(), [2, 4], "the same name twice is to look at, and ticked");
  assert.deepEqual([...stockSteps(rows, all, onHand)], [[2, "12 → 22"], [3, "0 → 5"], [4, "22 → 25"], [5, "6 → 8.5 kg"]]);
  assert.deepEqual([...stockSteps(rows, new Set([4]), onHand)].slice(0, 3), [[2, "12 → 22"], [3, "0 → 5"], [4, "12 → 15"]]);
  assert.deepEqual(rows.find(({ row }) => row === 4).reasons, ["This name is in the file twice"]);
});

// The two files the owner tries by hand after the items file of Upload items.
const SHOP = [["Rice 5kg", 8500, 7000, "bag"], ["Cooking oil", 3250, 2700, "litre"], ["Sugar", 1800, 1450, "kg"], ["Eggs", 6000, 5200, "dozen"], ["Water", 300, 200, "bottle"], ["Biscuits", 500, 350, "pack"], ["Phone charger", 4500, 3000, "piece"], ["Candle", 200, 120, "piece"]]
  .map(([name, defaultPricePesewas, cost_price_pesewas, unit]) => item(name, `Test ${name}`, { defaultPricePesewas, cost_price_pesewas, unit, trackStock: name !== "Phone charger" }));
const ofShop = (lines) => uploadView(checkUploadText([HEADING, ...lines].join("\n"), { kind: "stock", items: SHOP }), { mayCost: true });

test("the owner's good file: everything can be saved, with one new price", () => {
  const { rows, counts } = ofShop(["Test Rice 5kg,10,72.00,", "Test Cooking oil,5.5,27.50,", "Test Sugar,20,15.00,", "Test Eggs,5,53.00,65.00", "Test Water,24,,", "Test Biscuits,20,3.50,", "Test Candle,50,1.20,"]);
  assert.deepEqual(counts, { all: 7, ready: 6, changed: 1, leftOut: 0 });
  assert.equal(countToSave(rows, firstTicks(rows)), 7);
  assert.deepEqual(rows.filter(({ reasons }) => reasons.length).map(({ row, reasons }) => [row, reasons]), [[5, ["Price was ₵60.00, now ₵65.00"]]]);
});

test("the owner's file with problems: each row with its reason, and 4 of 10 to save", () => {
  const { rows, counts } = ofShop(["Test Cooking oil,5.5,27.50,", "Test Rice 5kg,10,72.00,90.00", "Test Water,24,,", "Test Water,12,,", "Test Eggs,5,530.00,", "Test Candle,50,1.20,0.20", "Test Phone charger,5,30.00,", "Test Suger,20,15.00,", "Test Biscuits,many,3.50,", ",5,,"]);
  assert.deepEqual(inFile(rows).map(({ row, group, reasons }) => [row, group, reasons[0] ?? ""]), [
    [2, "ready", ""],
    [3, "changed", "Price was ₵85.00, now ₵90.00"],
    [4, "lookAgain", "This name is in the file twice"],
    [5, "lookAgain", "This name is in the file twice"],
    [6, "lookAgain", "Cost was ₵52.00, now ₵530.00"],
    [7, "lookAgain", "Price was ₵2.00, now ₵0.20"],
    [8, "leftOut", "You do not count this item yet"],
    [9, "leftOut", "Not in your items. Did you mean Test Sugar?"],
    [10, "leftOut", "Quantity is not clear"],
    [11, "leftOut", "No name"]
  ]);
  assert.deepEqual(counts, { all: 10, ready: 5, changed: 1, leftOut: 4 });
  assert.equal(countToSave(rows, firstTicks(rows)), 4);
});

test("without the right to costs nothing tells of a cost", () => {
  const { rows } = view(["Milo,24,85,", "Bread,1,,7", "Milk tinn,1,3,"], false);
  assert.deepEqual(rows.map(({ row, group, cost }) => [row, group, cost]), [[4, "leftOut", ""], [3, "changed", ""], [2, "ready", ""]]);
});

test("a date that is refused says the words of a failed save", () => {
  assert.equal(SAVE_WORDS.date_not_valid({}), "Could not save. Nothing was changed. Try again.");
});

test("Upload stock needs both rights", () => {
  const open = (...rights) => screenAllowed({ current: POS_ROUTES.UploadStock, params: {} }, (name) => rights.includes(name));
  assert.deepEqual([open("upload_stock", "receive_stock"), open("upload_stock"), open("receive_stock"), open("edit_items", "receive_stock"), open()], [true, false, false, false, false]);
});

test("Back keeps the lines typed on Stock arrived, and Done keeps them for the next time it opens", () => {
  const stockLines = [{ productId: "bread", quantity: "4", cost: "" }];
  const history = (lines) => [
    { current: POS_ROUTES.Home, params: {} },
    { current: POS_ROUTES.MyItems, params: { keptDrafts: { [POS_ROUTES.StockArrived]: { key: "old", draft: { stockLines: [{ productId: "milo" }] } } } } },
    { current: POS_ROUTES.StockArrived, params: lines }
  ];
  const state = (lines) => ({ current: POS_ROUTES.UploadStock, params: { uploadStep: "saved" }, history: history(lines) });
  const itemList = ({ history: [home, items] }) => ({ ...items, history: [home] });
  assert.deepEqual(backRoute(state({ stockLines })).params.stockLines, stockLines);
  const done = afterStockUpload(state({ stockLines }), itemList);
  assert.equal(done.current, POS_ROUTES.MyItems);
  assert.deepEqual(done.params.keptDrafts[POS_ROUTES.StockArrived].draft, { stockLines });
  assert.equal(afterStockUpload(state({}), itemList).params.keptDrafts[POS_ROUTES.StockArrived], undefined, "nor an older draft");
});
