import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { buildMyMoneyPeriod } from "../src/pos/myMoneyPeriod.js";
import { at, exportApp, NOW } from "./helpers/exportApp.js";
import { readBook } from "./helpers/exportSample.js";

// The price level column of the sales export, from the phone's own records to the file.
const PERIOD = buildMyMoneyPeriod("custom", new Date(NOW), { from: "2026-12-17", to: "2026-12-18" });
const WHOLE = "0193a8c0-0000-7000-8000-000000000e01";
let app;
beforeEach(async () => { app = await exportApp(); });
afterEach(() => app.end());

const sale = (index, priceLevelId) => ({
  id: `0190aaaa-0000-7000-8000-00000000000${index}`, shopId: app.shopId, type: "sale", amountPesewas: 100, total_amount: 100, paymentType: "cash",
  cashReceivedPesewas: 100, momoReceivedPesewas: 0, items_json: "[]", createdAt: at("2026-12-17T09:00:00") + index, updatedAt: 1, ...(priceLevelId && { priceLevelId })
});

test("the Sales sheet ends with the level of each sale", async () => {
  await app.m.db.priceLevels.add({ id: WHOLE, name: "Wholesale", isBase: false, sort: 1, archivedAt: 5, createdAt: 1, updatedAt: 1, shopId: app.shopId });
  await app.m.db.transactions.bulkPut([sale(1), sale(2, WHOLE)]);
  await app.m.exporting.exportScreen({ screen: "whatSells", format: "xlsx", look: "plain", period: PERIOD });
  const sheet = (await readBook(await app.files[0].blob.arrayBuffer())).getWorksheet("Sales");
  const cells = [];
  sheet.eachRow((row) => cells.push(row.values.slice(1)));
  const headings = cells.findIndex((values) => values.includes("Price level"));
  const column = cells[headings].indexOf("Price level");
  assert.equal(column, cells[headings].length - 1, "the last column");
  assert.deepEqual(cells.slice(headings + 1, headings + 3).map((values) => values[column]), ["Retail", "Wholesale (archived)"]);
});

const DIST = "0193a8c0-0000-7000-8000-000000000e02";
const line = (name, priceLevelId) => ({ productId: `0190bbbb-0000-7000-8000-0000000000${name}`, name, quantityMilli: 1000, unit: "piece", unitPricePesewas: 100, total_amount: 100, ...(priceLevelId && { priceLevelId }) });
const sheetCells = async (book, name) => {
  const rows = [];
  book.getWorksheet(name).eachRow((row) => rows.push(row.values.slice(1)));
  const headings = rows.findIndex((values) => values.includes("Price level"));
  const column = rows[headings].indexOf("Price level");
  assert.equal(column, rows[headings].length - 1, `${name}: the last column`);
  return rows.slice(headings + 1).map((values) => values[column]);
};

test("a mixed sale: each line names its level; the sale names them all, the base first then by order", async () => {
  const base = "0193a8c0-0000-7000-8000-000000000e00";
  await app.m.db.priceLevels.bulkAdd([
    { id: base, name: null, isBase: true, sort: 0, archivedAt: null, createdAt: 1, updatedAt: 1, shopId: app.shopId },
    { id: WHOLE, name: "Wholesale", isBase: false, sort: 1, archivedAt: null, createdAt: 1, updatedAt: 1, shopId: app.shopId },
    { id: DIST, name: "Distributor", isBase: false, sort: 2, archivedAt: 5, createdAt: 1, updatedAt: 1, shopId: app.shopId }
  ]);
  const mixed = { ...sale(1, WHOLE), amountPesewas: 400, total_amount: 400, cashReceivedPesewas: 400, items_json: JSON.stringify([line("a1", DIST), line("a2", WHOLE), line("a3", base), line("a4", WHOLE)]) };
  // A sale from before levels: its lines have none and read as the base.
  const old = { ...sale(2), items_json: JSON.stringify([line("a5")]) };
  await app.m.db.transactions.bulkPut([mixed, old]);
  await app.m.exporting.exportScreen({ screen: "whatSells", format: "xlsx", look: "plain", period: PERIOD });
  const book = await readBook(await app.files[0].blob.arrayBuffer());
  assert.deepEqual((await sheetCells(book, "Sales")).slice(0, 2), ["Retail, Wholesale, Distributor (archived)", "Retail"]);
  assert.deepEqual((await sheetCells(book, "Sale lines")).slice(0, 5), ["Distributor (archived)", "Wholesale", "Retail", "Wholesale", "Retail"]);
});
