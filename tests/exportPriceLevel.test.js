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
