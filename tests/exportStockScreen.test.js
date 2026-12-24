import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { at, exportApp } from "./helpers/exportApp.js";
import { allTexts, headingsOf, shownIn } from "./helpers/exportSample.js";

// Excel and CSV of Stock, on the real PosApp: the buttons, and the sheet Stock now (the second one since 24 Dec 2026,
// rules_global.stock_page_order), as the stock is at the tap. The first sheet: tests/exportStockFared.test.js. The figures
// of Stock now: tests/exportStockNow.test.js; a real download: tests/exportScreensEdge.test.js.
const WITH_COST = ["Shop", "Item", "Category", "In stock", "Unit", "Price", "Cost for one", "Value at cost", "Days left", "Last sold", "Currency"];
let app;
beforeEach(async () => { app = await exportApp(); });
afterEach(() => app.end());

async function stock() {
  const { m } = app;
  await m.shops.saveShopName("Kejetia");
  const rice = await m.products.createProduct({ name: "Rice", pricePesewas: 1_000, costPricePesewas: 600, stock: { trackStock: true, unit: "piece", countedQuantityMilli: 5_000 } });
  await m.products.createProduct({ name: "Soap", pricePesewas: 300 });
  await m.sales.recordCashSale({ amountPesewas: 2_000, saleItems: [{ productId: rice.id, name: "Rice", quantityMilli: 2_000, unit: "piece", unitPricePesewas: 1_000 }], attemptId: "a", now: at("2026-12-19T10:00:00") });
}

for (const width of [undefined, 1280]) {
  test(`${width ? "wide: the buttons are beside the title" : "phone: one download button, whose sheet has the two"}; the sheet Stock now is second, as the stock is today; nothing is written`, async () => {
    await stock();
    await app.open("HowMyStockFared", { width });
    assert.deepEqual(app.fileControls(Boolean(width)), width ? ["Excel", "CSV"] : ["Download"]);
    const before = await app.everything();
    const book = await app.book();
    await app.csv();
    assert.deepEqual(await app.everything(), before);
    assert.deepEqual(app.files.map(({ name }) => name), ["xlsx", "csv"].map((format) => `How my stock fared 2026-12-17 to 2026-12-18.${format}`));
    assert.deepEqual(book.worksheets.map(({ name }) => name), ["How my stock fared", "Stock now", "Read me"]);
    const sheet = book.getWorksheet("Stock now");
    assert.deepEqual(headingsOf(sheet, 4), WITH_COST);
    assert.equal(sheet.getCell("A2").value, "19 Dec 2026  ·  Kejetia  ·  2 items");
    assert.deepEqual(["B5", "D5", "B6", "D6", "H7"].map((cell) => shownIn(sheet.getCell(cell))), ["Rice", 3, "Soap", "–", 18]);
    const row = (number) => WITH_COST.map((_, index) => shownIn(sheet.getCell(number, index + 1)));
    assert.deepEqual(row(5), ["Kejetia", "Rice", "Other", 3, "Piece", 10, 6, 18, "–", new Date("2026-12-19T00:00:00Z"), "GHS"]);
    assert.deepEqual(row(6), ["Kejetia", "Soap", "Other", "–", "Piece", 3, "–", "–", "–", "–", "GHS"]);
  });
}

for (const [why, without, showProfit] of [["without view_profit", ["view_profit"], true], ["with Show estimated profit switched off", [], false]]) {
  test(`${why}: no cost and no value anywhere in the files, and no total row`, async () => {
    await stock();
    await app.m.preferences.setPreference("showEstimatedProfit", showProfit);
    await app.open("HowMyStockFared", { without });
    const book = await app.book();
    const csv = await app.csv();
    assert.deepEqual(headingsOf(book.getWorksheet("Stock now"), 4), WITH_COST.filter((heading) => !/cost/i.test(heading)));
    const texts = [...allTexts(book), ...csv].join("\n");
    assert.doesNotMatch(texts, /cost|profit/i);
    assert.doesNotMatch(texts, /total/i);
  });
}

test("a salesperson, and an owner without view_reports, never see the buttons", async () => {
  for (const options of [{ role: "salesperson" }, { without: ["view_reports"] }]) {
    await app.open("HowMyStockFared", options);
    assert.equal(app.button("xlsx"), undefined);
    assert.equal(app.button("csv"), undefined);
  }
});
