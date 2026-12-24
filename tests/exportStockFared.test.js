import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { saleLine } from "./helpers/builders.js";
import { at, exportApp } from "./helpers/exportApp.js";
import { allTexts, headingsOf, shownIn } from "./helpers/exportSample.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// The file of Stock follows the period (rules_global.stock_page_order points 2 and 3), on the real PosApp: its first table
// is How my stock fared, one row per delivery of the period, with the figures of the cards. The sheet Stock now:
// tests/exportStockScreen.test.js. The clock stands at Saturday 19 December 2026.
const COLUMNS = ["Shop", "Item", "Arrived", "Quantity", "Unit", "Sold", "Lost", "Left", "Sales", "Profit", "Currency"];
const TODAY = { kind: "day" };
const WEEK = { kind: "week" };
let app;
let attempts = 0;
beforeEach(async () => { app = await exportApp(); });
afterEach(() => app.end());

const counted = (name) => app.m.products.createProduct({ name, pricePesewas: 500, stock: { trackStock: true, unit: "piece", countedQuantityMilli: null } });
const deliver = (now, item, units, unitCostPesewas = null) => app.m.stock.recordStockArrived({ lines: [{ productId: item.id, quantityMilli: units * 1000, unitCostPesewas }], now: at(now) });
const sell = (now, item, units) => app.m.sales.recordCashSale({
  amountPesewas: units * 500, attemptId: `export-fared-${attempts += 1}`, now: at(now),
  saleItems: [saleLine({ productId: item.id, name: item.name, unit: "piece", quantityMilli: units * 1000, unitPricePesewas: 500 }, { saved: true })]
});

// By hand, sold at 5.00 each. Rice: Monday 14/12 10 arrive at 3.00, 15/12 6 sold; today 5 arrive at 3.50 and 5 are sold, 4
// of the first delivery and 1 of the second. Soap: today 4 arrive with no cost, 1 sold and 1 damaged. Oil: last month, 3 arrive.
async function shop() {
  await app.m.shops.saveShopName("Kejetia");
  const [rice, soap, oil] = [await counted("Rice"), await counted("Soap"), await counted("Oil")];
  await deliver("2026-11-10T10:00:00", oil, 3, 100);
  await deliver("2026-12-14T10:00:00", rice, 10, 300);
  await sell("2026-12-15T10:00:00", rice, 6);
  await deliver("2026-12-19T08:00:00", rice, 5, 350);
  await deliver("2026-12-19T08:30:00", soap, 4);
  await sell("2026-12-19T09:00:00", rice, 5);
  await sell("2026-12-19T09:30:00", soap, 1);
  await app.m.stock.recordStockAdjust({ productId: soap.id, signedQuantityMilli: -1000, reason: "damaged", now: at("2026-12-19T09:45:00") });
}
const SOAP = "Kejetia,Soap,2026-12-19,4,Piece,1,1,2,5.00,,GHS";
const RICE_2 = "Kejetia,Rice,2026-12-19,5,Piece,1,0,4,5.00,1.50,GHS";
const RICE_1 = "Kejetia,Rice,2026-12-14,10,Piece,10,0,0,50.00,20.00,GHS";

const marked = (name, tree = app.tree()) => [...walk(tree)].filter((node) => typeof node.type === "string" && node.props?.[name] !== undefined);
// The cards as a row of the file has them: [item, dd/mm/yyyy, quantity, sold, lost, left, sales, profit], from their
// words. A card has no Lost when nothing was lost; the file has 0.
const cards = () => marked("data-stock-row").map((card) => {
  const words = (name) => marked(name, card).map((node) => textOf(node).replace(/\s+/g, " ").trim());
  const line = (label) => {
    const found = words("data-stock-row-line").find((text) => text.startsWith(`${label} `));
    return found ? Number(found.slice(label.length + 1).replace("−", "-").replace(/[₵,]/g, "")) : null;
  };
  return [words("data-stock-row-name")[0], words("data-stock-row-date")[0].replace("Arrived ", ""), Number(words("data-stock-row-quantity")[0]), line("Sold"), line("Lost") ?? 0, line("Left"), line("Sales"), line("Profit")];
});
const ddmmyyyy = (day) => [day.getUTCDate(), day.getUTCMonth() + 1, day.getUTCFullYear()].map((part) => String(part).padStart(2, "0")).join("/");
const fileRows = (sheet, count) => Array.from({ length: count }, (_, index) => {
  const [item, day, ...figures] = ["B", "C", "D", "F", "G", "H", "I", "J"].map((column) => shownIn(sheet.getCell(`${column}${5 + index}`)));
  return [item, day instanceof Date ? ddmmyyyy(day) : day, ...figures.map((value) => (value === "–" ? null : value))];
});
const addUp = (rows, place) => Math.round(rows.reduce((sum, row) => sum + (row[place] ?? 0), 0) * 100) / 100;

for (const [name, choice, dates, shown, wanted] of [
  ["Today", TODAY, "2026-12-19 to 2026-12-19", "19 Dec 2026", [SOAP, RICE_2]],
  ["This week", WEEK, "2026-12-14 to 2026-12-19", "14 Dec 2026 to 19 Dec 2026", [SOAP, RICE_2, RICE_1]],
  ["This month", { kind: "month" }, "2026-12-01 to 2026-12-19", "1 Dec 2026 to 19 Dec 2026", [SOAP, RICE_2, RICE_1]],
  ["Other dates", { kind: "custom", custom: { from: "2026-11-01", to: "2026-12-14" } }, "2026-11-01 to 2026-12-14", "1 Nov 2026 to 14 Dec 2026", [RICE_1, "Kejetia,Oil,2026-11-10,3,Piece,0,0,3,0.00,0.00,GHS"]]
]) {
  test(`${name}: the file has the deliveries of the period, and the totals of the cards`, async () => {
    await shop();
    await app.open("HowMyStockFared", { choice });
    const onScreen = cards();
    assert.equal(onScreen.length, wanted.length, "control: the cards of the period");
    const book = await app.book();
    const [headings, ...rows] = await app.csv();
    assert.deepEqual(app.files.map((file) => file.name), [`How my stock fared ${dates}.xlsx`, `How my stock fared ${dates}.csv`]);
    assert.equal(headings, COLUMNS.join(","));
    assert.deepEqual(rows, wanted);
    assert.deepEqual(book.worksheets.map((sheet) => sheet.name), ["How my stock fared", "Stock now", "Read me"]);
    const sheet = book.getWorksheet("How my stock fared");
    assert.deepEqual(headingsOf(sheet, 4), COLUMNS);
    assert.ok(sheet.getCell("A2").value.startsWith(shown), sheet.getCell("A2").value);
    // A real zero is drawn as a dash by the format of the money; the cell holds 0.
    assert.deepEqual(fileRows(sheet, onScreen.length), onScreen);
    const last = 4 + onScreen.length;
    const total = [...Array(last + 5).keys()].map((index) => index + 1).find((row) => sheet.getCell(`A${row}`).value === "Total");
    for (const [column, place] of [["I", 6], ["J", 7]]) {
      assert.deepEqual(sheet.getCell(`${column}${total}`).value, { formula: `SUBTOTAL(109,${column}5:${column}${last})`, result: addUp(onScreen, place) }, `the total of ${column}`);
    }
    for (const column of ["D", "E", "F", "G", "H"]) assert.equal(sheet.getCell(`${column}${total}`).value ?? null, null, `${column} has no total: the items have different units`);
    for (const [item, , quantity, sold, lost, left] of fileRows(sheet, onScreen.length)) assert.equal(sold + lost + left, quantity, `${item}: Quantity is Sold, Lost and Left`);
    assert.ok(allTexts(book).some((text) => String(text).startsWith(`Showing ${shown}.`)), "Read me names the days");
  });
}

test("more deliveries than the screen shows at once: every one is in the file", async () => {
  const item = await counted("Milk");
  for (let units = 1; units <= 12; units += 1) await deliver("2026-12-19T08:00:00", item, units, 100);
  await app.open("HowMyStockFared", { choice: TODAY });
  assert.equal(cards().length, 5, "control: 5 cards (rules_global.list_limit)");
  const [, ...rows] = await app.csv();
  assert.deepEqual(rows.map((row) => Number(row.split(",")[3])).sort((left, right) => left - right), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
});

test("a period with no deliveries: the headings alone, and Read me says so in the words of the screen", async () => {
  await shop();
  await app.open("HowMyStockFared", { choice: { kind: "yesterday" } });
  assert.match(app.text(), /No deliveries in this period\. Choose other dates to see more\./);
  const book = await app.book();
  const sheet = book.getWorksheet("How my stock fared");
  assert.deepEqual(headingsOf(sheet, 4), COLUMNS);
  assert.equal(sheet.rowCount, 4);
  assert.ok(allTexts(book).includes("Showing 18 Dec 2026. No deliveries in this period. Choose other dates to see more."));
  assert.deepEqual(await app.csv(), [COLUMNS.join(",")]);
});

test("an item whose unit was changed has its row with no figures, as its card has none", async () => {
  const item = await counted("Sugar");
  await deliver("2026-12-19T08:00:00", item, 4, 100);
  await sell("2026-12-19T09:00:00", item, 1);
  await app.m.db.products.update(item.id, { unit: "kg" });
  await app.open("HowMyStockFared", { choice: TODAY });
  assert.equal(marked("data-stock-row-reason").length, 1, "control: the card says why");
  const [, row] = await app.csv();
  assert.match(row, /,Sugar,2026-12-19,,Kg,,,,,,GHS$/);
});

for (const [why, without, showProfit] of [["without view_profit", ["view_profit"], true], ["with Show estimated profit switched off", [], false]]) {
  test(`${why}: the word profit is nowhere in the files, their sheets or their names`, async () => {
    await shop();
    await app.m.preferences.setPreference("showEstimatedProfit", showProfit);
    await app.open("HowMyStockFared", { choice: WEEK, without });
    const book = await app.book();
    const csv = await app.csv();
    assert.deepEqual(headingsOf(book.getWorksheet("How my stock fared"), 4), COLUMNS.filter((heading) => heading !== "Profit"));
    assert.equal(csv[1], "Kejetia,Soap,2026-12-19,4,Piece,1,1,2,5.00,GHS");
    assert.doesNotMatch([...allTexts(book), ...csv, ...book.worksheets.map((sheet) => sheet.name), ...app.files.map((file) => file.name)].join("\n"), /cost|profit/i);
  });
}
