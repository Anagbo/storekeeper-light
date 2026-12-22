import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { buildMyMoneyPeriod } from "../src/pos/myMoneyPeriod.js";
import { at, exportApp, NOW } from "./helpers/exportApp.js";

// A shop with more sales than one Excel file takes (MAX_SALE_ROWS): no file at all, never a part of one, and one line
// that says what to do. The CSV has no limit. That the library is not fetched then: tests/exportScreensEdge.test.js.
const PERIOD = buildMyMoneyPeriod("custom", new Date(NOW), { from: "2026-12-17", to: "2026-12-18" });
const WORDS = "Too many sales for one file. Choose a shorter period.";
let app;
beforeEach(async () => { app = await exportApp(); });
afterEach(() => app.end());

// Keypad sales: one row of Sales and one of Sale lines each.
const sales = (count, day) => app.m.db.transactions.bulkPut(Array.from({ length: count }, (_, index) => ({
  id: `0190aaaa-0000-7000-8${day}0-${String(index).padStart(12, "0")}`, shopId: app.shopId, type: "sale", amountPesewas: 100, total_amount: 100, paymentType: "cash",
  cashReceivedPesewas: 100, momoReceivedPesewas: 0, items_json: "[]", createdAt: at(`2026-12-${day}T09:00:00`) + index, updatedAt: 1
})));
const make = (more) => app.m.exporting.exportScreen({ screen: "whatSells", format: "xlsx", look: "plain", period: PERIOD, ...more });

test("the limit counts the rows of Sales and Sale lines together: as many as it is a file, one more none; the CSV and the other screens have none", async () => {
  await sales(3, 17);
  await assert.rejects(make({ maxRows: 5 }), { name: "TooManyRowsError" });
  assert.deepEqual(app.files, [], "nothing is handed over");
  await make({ maxRows: 6 });
  await make({ maxRows: 5, format: "csv" });
  await make({ maxRows: 0, screen: "customers" });
  await make({ maxRows: 0, screen: "stock" });
  assert.deepEqual(app.files.map(({ name }) => name.split(" ")[0]), ["Daily", "Daily", "Money", "Stock"]);
  assert.equal(app.m.exporting.MAX_SALE_ROWS, 14_000);
});

test("on What sells: the words under the buttons and no file; another period takes them away and gives its file", async () => {
  await sales(7_001, 17);
  await sales(1, 18);
  await app.open("WhatSells");
  await app.save("xlsx");
  assert.deepEqual(app.files, []);
  assert.ok(app.text().includes(WORDS));
  assert.doesNotMatch(app.text(), /Could not load this/);
  assert.equal(app.button("xlsx").props.disabled, false);
  await app.save("csv");
  assert.equal(app.files.length, 1, "the CSV is made");
  assert.ok(!app.text().includes(WORDS));
  await app.open("WhatSells", { choice: { kind: "custom", custom: { from: "2026-12-18", to: "2026-12-18" } } });
  assert.ok(!app.text().includes(WORDS));
  await app.save("xlsx");
  assert.equal(app.files.length, 2);
});
