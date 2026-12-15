import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { loadMyMoneyReport } from "../src/pos/myMoneyReport.js";
import { buildProfitDetails } from "../src/pos/profitDetails.js";
import { getItemProfit, lineCostPesewas, currentCosts } from "../src/lib/itemProfit.js";
import { product, sale, saleLine } from "./helpers/builders.js";

// Owner decision 12 Dec 2026 (phone test 1; wiring 33 PROFIT DETAILS 8 and PROFIT VIEW): a cost added to
// an item later counts the earlier sale lines that had no cost of their own, at the item's CURRENT cost.
// A line with its own cost_at_sale keeps it (frozen). Worked out when read: the sale records never change.
// An unknown cost is never zero. The card, "Profit counts N of M" and Profit details use one rule.

const NOW = new Date("2026-11-18T15:00:00"); // Wednesday; this week is Mon 16 Nov to Sun 22 Nov
const local = (text) => new Date(text).getTime();

after(async () => {
  db.close();
  await db.delete();
});
beforeEach(async () => {
  await Promise.all(["transactions", "debts", "suppliers", "settings", "payments", "syncState", "products"].map((name) => db.table(name).clear()));
});

const sugar = product({ name: "Sugar", cost_price_pesewas: 500 });
const bread = product({ name: "Bread" });
const line = (item, fields) => saleLine({ productId: item.id, name: item.name, unit: item.unit, ...fields }, { saved: true });
const at = (text, fields) => sale({ createdAt: local(text), ...fields });

// The owner's Today: Sugar with a cost (profit 0.50), Bread with none (5.00), and 7 typed lines (17.00).
async function ownersToday() {
  await db.products.bulkPut([sugar, bread]);
  await db.transactions.bulkPut([
    { ...at("2026-11-18T09:00:00", { amountPesewas: 550, items: [line(sugar, { unitPricePesewas: 550, cost: 500 })] }), id: "sugar" },
    { ...at("2026-11-18T10:00:00", { amountPesewas: 500, items: [line(bread, { unitPricePesewas: 500, cost: null })] }), id: "bread" },
    ...[200, 200, 200, 200, 200, 200, 500].map((amountPesewas, index) => ({ ...at(`2026-11-18T11:0${index}:00`, { amountPesewas }), id: `typed-${index}` }))
  ]);
}

const setBreadCost = (cost) => db.products.update(bread.id, { cost_price_pesewas: cost });
const money = (details) => [...details.counted, ...details.notCounted].reduce((sum, row) => sum + row.soldPesewas, 0) + (details.typed?.pesewas ?? 0);
const lines = (rows) => rows.reduce((sum, row) => sum + row.lines, 0);

function assertTies(report, name) {
  const details = report.profitDetails;
  assert.equal(details.profitCountedPesewas, report.itemProfit.profitPesewas, `${name}: Profit counted equals the card to the pesewa`);
  assert.equal(details.countedLines, report.itemProfit.countedLines, `${name}: N`);
  assert.equal(details.totalLines, report.itemProfit.totalLines, `${name}: M`);
  assert.equal(lines(details.counted) + lines(details.notCounted) + (details.typed?.lines ?? 0), report.itemProfit.totalLines, `${name}: counted plus not counted lines are M`);
  assert.equal(money(details), report.summary.sales, `${name}: the rows add up to Sales`);
  assert.equal(details.matches, true);
}

const day = () => loadMyMoneyReport({ period: "day", now: NOW });

test("(a) the owner's path: Bread gets a cost of 4.00, the card goes 0.50 to 1.50 and 1 of 9 to 2 of 9", async () => {
  await ownersToday();
  const before = await day();
  assertTies(before, "before");
  assert.deepEqual([before.itemProfit.profitPesewas, before.itemProfit.countedLines, before.itemProfit.totalLines], [50, 1, 9]);
  assert.deepEqual(before.profitDetails.notCounted.map((row) => row.name), ["Bread"]);
  assert.deepEqual(before.profitDetails.typed, { lines: 7, pesewas: 1700 });

  await setBreadCost(400);
  const after = await day();
  assertTies(after, "after");
  assert.deepEqual([after.itemProfit.profitPesewas, after.itemProfit.countedLines, after.itemProfit.totalLines], [150, 2, 9]);
  assert.deepEqual(after.profitDetails.counted.map(({ name, soldPesewas, costEachPesewas, profitPesewas }) => ({ name, soldPesewas, costEachPesewas, profitPesewas })), [
    { name: "Sugar", soldPesewas: 550, costEachPesewas: 500, profitPesewas: 50 },
    { name: "Bread", soldPesewas: 500, costEachPesewas: 400, profitPesewas: 100 }
  ]);
  assert.deepEqual(after.profitDetails.notCounted, []);
  assert.equal(after.profitDetails.profitCountedPesewas, 150);
  // Nothing was written to the sale record.
  assert.equal(JSON.parse((await db.transactions.get("bread")).items_json)[0].cost_at_sale_pesewas, null);
});

test("(b) a line with its own cost at sale does not move when the item's cost changes", async () => {
  await ownersToday();
  await db.products.update(sugar.id, { cost_price_pesewas: 100 });
  const report = await day();
  assertTies(report, "sugar changed");
  assert.equal(report.profitDetails.counted.find((row) => row.name === "Sugar").costEachPesewas, 500);
  assert.equal(report.itemProfit.profitPesewas, 50);
});

test("(c) changing the cost again moves only the lines that never had their own cost", async () => {
  await ownersToday();
  await setBreadCost(400);
  await db.transactions.put({ ...at("2026-11-18T12:00:00", { amountPesewas: 500, items: [line(bread, { unitPricePesewas: 500, cost: 300 })] }), id: "bread-costed" });
  await setBreadCost(450);
  const report = await day();
  assertTies(report, "again");
  const breadRows = report.profitDetails.counted.filter((row) => row.name === "Bread").map((row) => [row.costEachPesewas, row.lines, row.profitPesewas]);
  assert.deepEqual(breadRows.sort(), [[300, 1, 200], [450, 1, 50]]);
  assert.equal(report.itemProfit.profitPesewas, 50 + 200 + 50);
});

test("(d) removing the cost makes those lines not counted again, never zero", async () => {
  await ownersToday();
  await setBreadCost(400);
  await setBreadCost(null);
  const report = await day();
  assertTies(report, "removed");
  assert.deepEqual([report.itemProfit.profitPesewas, report.itemProfit.countedLines], [50, 1]);
  const row = report.profitDetails.notCounted.find((item) => item.name === "Bread");
  assert.equal(row.costEachPesewas, undefined);
  assert.equal(row.profitPesewas, undefined);
  assert.equal(lineCostPesewas({ productId: bread.id, cost_at_sale_pesewas: null }, currentCosts([{ ...bread, cost_price_pesewas: null }])), null);
});

test("(e) an item sold at two costs gets one counted row per cost", async () => {
  await ownersToday();
  await db.transactions.put({ ...at("2026-11-18T12:00:00", { amountPesewas: 1000, items: [line(bread, { quantity: 2, unitPricePesewas: 500, cost: 300 })] }), id: "bread-300" });
  await setBreadCost(400);
  const report = await day();
  assertTies(report, "two costs");
  const breadRows = report.profitDetails.counted.filter((row) => row.name === "Bread");
  assert.equal(breadRows.length, 2);
  assert.deepEqual(breadRows.map((row) => row.costEachPesewas).sort(), [300, 400]);
});

test("(f) Corrected lowers Profit counted as before, and the card with it", () => {
  const item = product({ name: "Bread", cost_price_pesewas: 200 });
  const records = [sale({ amountPesewas: 1000, items: [saleLine({ productId: item.id, quantity: 2, unitPricePesewas: 500, cost: null }, { saved: true })] })];
  const details = buildProfitDetails(records, { sales: 1000, corrected: 150, products: [item] });
  assert.equal(details.counted[0].profitPesewas, 600);
  assert.equal(details.profitCountedPesewas, 450);
  assert.equal(getItemProfit(records, [item]).profitPesewas, 600);
});

test("(f) Hide amounts: the sheet shows no amount for a row counted at the current cost", async () => {
  const { loadJsx, render, textOf } = await import("./helpers/renderJsx.js");
  const { ProfitDetailsSheet } = await loadJsx("src/pos/ProfitDetails.jsx");
  await ownersToday();
  await setBreadCost(400);
  const { profitDetails } = await day();
  const props = { details: profitDetails, profitPesewas: 150, period: "", onAddCost() {}, onClose() {} };
  const shown = textOf(render({ type: ProfitDetailsSheet, props: { ...props, hidden: false } }).tree);
  assert.match(shown, /Bread/);
  assert.match(shown, /1\.50/);
  const hidden = textOf(render({ type: ProfitDetailsSheet, props: { ...props, hidden: true } }).tree);
  assert.match(hidden, /Bread/, "the rows are still listed");
  assert.doesNotMatch(hidden, /1\.50|4\.00|5\.00/);
});

test("(g) day, week and month all count the line at the current cost", async () => {
  await db.products.bulkPut([sugar, bread]);
  await db.transactions.bulkPut([
    { ...at("2026-11-18T10:00:00", { amountPesewas: 500, items: [line(bread, { unitPricePesewas: 500, cost: null })] }), id: "today" },
    { ...at("2026-11-16T10:00:00", { amountPesewas: 500, items: [line(bread, { unitPricePesewas: 500 })] }), id: "monday" },
    { ...at("2026-11-02T10:00:00", { amountPesewas: 500, items: [line(bread, { unitPricePesewas: 500, cost: null })] }), id: "earlier" }
  ]);
  await setBreadCost(400);
  for (const [period, counted, profit] of [["day", 1, 100], ["week", 2, 200], ["month", 3, 300]]) {
    const report = await loadMyMoneyReport({ period, now: NOW });
    assertTies(report, period);
    assert.deepEqual([report.itemProfit.countedLines, report.itemProfit.totalLines, report.itemProfit.profitPesewas], [counted, counted, profit], period);
  }
});

// rules_global.blended_profit (15 Dec 2026) supersedes the replacement: Estimated profit always shows; the
// counted card is added beside it once N is at least 1, and the estimate turns blended with the coverage.
test("(h) once a sold item has a cost the counted card shows beside Estimated profit, which turns blended; both go back when it is removed", async () => {
  await db.products.bulkPut([bread]);
  await db.transactions.put({ ...at("2026-11-18T10:00:00", { amountPesewas: 500, items: [line(bread, { unitPricePesewas: 500, cost: null })] }), id: "bread" });
  const before = await day();
  assert.equal(before.itemProfit.countedLines, 0, "no cost: Estimated profit alone");
  assert.deepEqual([before.estimatedProfit.method, before.estimatedProfit.amount], ["cash", before.summary.profit]);
  await setBreadCost(400);
  const counted = await day();
  assert.equal(counted.itemProfit.countedLines, 1, "a current cost: the counted card as well");
  assert.deepEqual([counted.estimatedProfit.method, counted.estimatedProfit.amount], ["blended", 100], "all the sales money counted: the counted profit");
  await setBreadCost(null);
  const removed = await day();
  assert.equal(removed.itemProfit.countedLines, 0, "the cost removed: Estimated profit alone again");
  assert.equal(removed.estimatedProfit.method, "cash");
});
