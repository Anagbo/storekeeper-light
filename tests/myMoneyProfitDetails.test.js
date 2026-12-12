import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { buildMyMoneyPeriod } from "../src/pos/myMoneyPeriod.js";
import { buildMyMoneyReport, loadMyMoneyReport } from "../src/pos/myMoneyReport.js";
import { buildProfitDetails } from "../src/pos/profitDetails.js";
import { product, sale, saleLine } from "./helpers/builders.js";

// M2d item 1, wiring 33 PROFIT DETAILS: the rows behind "Profit counts N of M sales lines". Profit
// counted is the card amount, the counted lines are N, all lines are M, and the money of every row is
// the Sales figure of the same period. An unknown cost is never 0.

const NOW = new Date("2026-11-18T15:00:00"); // Wednesday; this week is Mon 16 Nov to Sun 22 Nov
const CUSTOM = { from: "2026-11-09", to: "2026-11-17" };

after(async () => {
  db.close();
  await db.delete();
});
beforeEach(async () => {
  await Promise.all(["transactions", "debts", "suppliers", "settings", "payments", "syncState", "products"].map((name) => db.table(name).clear()));
});

const local = (text) => new Date(text).getTime();
const bread = product({ name: "Bread", cost_price_pesewas: 200 });
// Rice has no cost now (it was removed after the 2.5 kg sale, which keeps its own cost at sale), so the
// rice line sold with no cost stays not counted. Owner decision 12 Dec 2026: a line with no cost of its
// own takes the item's CURRENT cost when it has one (tests/profitCurrentCost.test.js); before that
// decision Rice had a cost of 3.00 here and that line still stayed not counted.
const rice = product({ name: "Rice", unit: "kg" });
const soap = product({ name: "Soap" });
const line = (item, fields) => saleLine({ productId: item.id, name: item.name, unit: item.unit, ...fields }, { saved: true });
const at = (text, fields) => sale({ createdAt: local(text), ...fields });

async function seed() {
  await db.products.bulkPut([bread, rice, soap]);
  await db.transactions.bulkPut([
    // Just before and just after midnight between Tue 17 and Wed 18 Nov.
    { ...at("2026-11-17T23:59:59.999", { amountPesewas: 1000, items: [line(bread, { quantity: 2, unitPricePesewas: 500, cost: 200 })] }), id: "before-midnight" },
    { ...at("2026-11-18T00:00:00", { amountPesewas: 1700, items: [
      line(rice, { quantityMilli: 1500, unitPricePesewas: 800, cost: null }),
      line(bread, { quantity: 1, unitPricePesewas: 500, cost: 200 })
    ] }), id: "after-midnight" },
    // A credit sale: counts whole when it is sold.
    { ...at("2026-11-17T10:00:00", { amountPesewas: 1200, paymentType: "credit", cashReceivedPesewas: 200, creditExtendedPesewas: 1000, items: [line(soap, { quantity: 3, unitPricePesewas: 400 })] }), id: "credit" },
    // A split sale (cash + MoMo) with an Other amount line: counted once; the bread had another cost then.
    { ...at("2026-11-16T09:00:00", { amountPesewas: 800, paymentType: "split", cashReceivedPesewas: 300, momoReceivedPesewas: 500, items: [
      line(bread, { quantity: 1, unitPricePesewas: 500, cost: 250 }),
      saleLine({ productId: null, name: "Other amount", unitPricePesewas: 300 }, { saved: true })
    ] }), id: "split" },
    // A keypad sale with no lines, and one with its keypad line.
    { ...at("2026-11-16T12:00:00", { amountPesewas: 700 }), id: "keypad" },
    { ...at("2026-11-09T08:00:00", { amountPesewas: 450, items: [saleLine({ name: "Keypad", totalPesewas: 450 })] }), id: "keypad-line" },
    // Rice with its cost, a decimal quantity: 2.5 kg at 8.00 is 20.00, the cost 2.5 x 3.00 is 7.50.
    { ...at("2026-11-18T12:00:00", { amountPesewas: 2000, items: [line(rice, { quantityMilli: 2500, unitPricePesewas: 800, cost: 300 })] }), id: "rice" },
    // Undone: in no row.
    { ...at("2026-11-18T11:00:00", { amountPesewas: 2000, items: [line(bread, { quantity: 4, unitPricePesewas: 500, cost: 200 })] }), id: "undone" },
    { id: "undo", type: "income_reversal", reversalOfTransactionId: "undone", amountPesewas: 2000, total_amount: 2000, createdAt: local("2026-11-18T11:05:00"), updatedAt: local("2026-11-18T11:05:00") },
    // The first moment of the month, and outside it.
    { ...at("2026-11-01T00:00:00", { amountPesewas: 500, items: [line(bread, { quantity: 1, unitPricePesewas: 500, cost: 200 })] }), id: "first" },
    { ...at("2026-10-31T23:59:59.999", { amountPesewas: 99900, items: [line(bread, { quantity: 1, unitPricePesewas: 99900, cost: 200 })] }), id: "october" }
  ]);
}

const brief = (rows) => rows.map(({ name, quantityMilli, lines, soldPesewas, costEachPesewas, profitPesewas }) =>
  ({ name, quantityMilli, lines, soldPesewas, ...(costEachPesewas !== undefined && { costEachPesewas, profitPesewas }) }));
const money = (details) => [...details.counted, ...details.notCounted].reduce((sum, row) => sum + row.soldPesewas, 0) + (details.typed?.pesewas ?? 0);
const lines = (rows) => rows.reduce((sum, row) => sum + row.lines, 0);

function assertTies(name, report) {
  const details = report.profitDetails;
  assert.equal(details.profitCountedPesewas, report.itemProfit.profitPesewas, `${name}: Profit counted is the card amount`);
  assert.equal(lines(details.counted), report.itemProfit.countedLines, `${name}: counted lines are N`);
  assert.equal(details.countedLines, report.itemProfit.countedLines);
  assert.equal(lines(details.counted) + lines(details.notCounted) + (details.typed?.lines ?? 0), report.itemProfit.totalLines, `${name}: all lines are M`);
  assert.equal(details.totalLines, report.itemProfit.totalLines);
  assert.equal(money(details), report.summary.sales, `${name}: the rows add up to Sales`);
  assert.equal(details.matches, true);
  for (const row of details.notCounted) {
    assert.equal(row.costEachPesewas, undefined, `${name}: ${row.name} has no cost, never 0`);
    assert.equal(row.profitPesewas, undefined);
  }
}

test("Profit details: This week, with sales either side of midnight, credit, split, undone, kg and a cost set after the sale", async () => {
  await seed();
  const report = await loadMyMoneyReport({ period: "week", now: NOW });
  assertTies("week", report);
  const details = report.profitDetails;
  assert.equal(report.summary.sales, 7400);
  assert.deepEqual(brief(details.counted), [
    { name: "Rice", quantityMilli: 2500, lines: 1, soldPesewas: 2000, costEachPesewas: 300, profitPesewas: 1250 },
    { name: "Bread", quantityMilli: 3000, lines: 2, soldPesewas: 1500, costEachPesewas: 200, profitPesewas: 900 },
    { name: "Bread", quantityMilli: 1000, lines: 1, soldPesewas: 500, costEachPesewas: 250, profitPesewas: 250 }
  ]);
  assert.deepEqual(brief(details.notCounted), [
    { name: "Rice", quantityMilli: 1500, lines: 1, soldPesewas: 1200 },
    { name: "Soap", quantityMilli: 3000, lines: 1, soldPesewas: 1200 }
  ]);
  assert.equal(details.notCounted[0].unit, "kg");
  assert.ok(details.notCounted.every((row) => row.canAddCost), "each item still exists: Add cost can open it");
  assert.deepEqual(details.typed, { lines: 2, pesewas: 1000 });
  assert.equal(details.profitCountedPesewas, 2400);
  assert.deepEqual([details.countedLines, details.totalLines], [4, 8]);
});

test("Profit details: This month and a custom range tie to the card and to Sales", async () => {
  await seed();
  const month = await loadMyMoneyReport({ period: "month", now: NOW });
  assertTies("month", month);
  assert.equal(month.summary.sales, 8350);
  assert.deepEqual([month.profitDetails.countedLines, month.profitDetails.totalLines], [5, 10]);
  assert.deepEqual(month.profitDetails.typed, { lines: 3, pesewas: 1450 });
  assert.equal(month.profitDetails.profitCountedPesewas, 2700);

  const custom = await loadMyMoneyReport({ period: buildMyMoneyPeriod("custom", NOW, CUSTOM), now: NOW });
  assertTies("custom", custom);
  assert.equal(custom.summary.sales, 4150);
  assert.deepEqual(brief(custom.profitDetails.counted), [
    { name: "Bread", quantityMilli: 2000, lines: 1, soldPesewas: 1000, costEachPesewas: 200, profitPesewas: 600 },
    { name: "Bread", quantityMilli: 1000, lines: 1, soldPesewas: 500, costEachPesewas: 250, profitPesewas: 250 }
  ]);
  assert.deepEqual(brief(custom.profitDetails.notCounted), [{ name: "Soap", quantityMilli: 3000, lines: 1, soldPesewas: 1200 }]);
});

test("Profit details: Today after midnight has only the sales from 00:00", async () => {
  await seed();
  const today = await loadMyMoneyReport({ period: "day", now: NOW });
  assertTies("today", today);
  assert.equal(today.summary.sales, 3700);
  assert.deepEqual([today.profitDetails.countedLines, today.profitDetails.totalLines], [2, 3]);
});

test("Profit details: nothing sold gives no rows; the Settings switch gives none at all", async () => {
  const empty = buildProfitDetails([], { sales: 0 });
  assert.deepEqual([empty.counted, empty.notCounted, empty.typed, empty.totalLines], [[], [], null, 0]);
  const hidden = buildMyMoneyReport({ currentTransactions: [], debts: [], allTransactions: [], suppliers: [], showProfit: false });
  assert.equal(hidden.profitDetails, null);
});

test("Profit details: a sale left out of Sales (its amounts do not add up) is left out of the card and the sheet", () => {
  const good = sale({ amountPesewas: 1000, items: [saleLine({ quantity: 2, unitPricePesewas: 500, cost: 200 }, { saved: true })] });
  const bad = sale({ amountPesewas: 1000, cashReceivedPesewas: 5000, items: [saleLine({ quantity: 2, unitPricePesewas: 500, cost: 100 }, { saved: true })] });
  const original = console.warn;
  console.warn = () => {};
  let report;
  try {
    report = buildMyMoneyReport({ currentTransactions: [good, bad], debts: [], allTransactions: [good, bad], suppliers: [], showProfit: true });
  } finally {
    console.warn = original;
  }
  assert.equal(report.uncounted.sales, 1);
  assert.equal(report.summary.sales, 1000);
  assert.deepEqual([report.itemProfit.profitPesewas, report.itemProfit.countedLines, report.itemProfit.totalLines], [600, 1, 1]);
  assert.deepEqual([report.profitDetails.profitCountedPesewas, report.profitDetails.totalLines, report.profitDetails.matches], [600, 1, true]);
});

test("Profit details: Corrected lowers Profit counted as it lowers the card", () => {
  const records = [sale({ amountPesewas: 1000, items: [saleLine({ quantity: 2, unitPricePesewas: 500, cost: 200 }, { saved: true })] })];
  const details = buildProfitDetails(records, { sales: 1000, corrected: 150 });
  assert.equal(details.counted[0].profitPesewas, 600);
  assert.equal(details.corrected, 150);
  assert.equal(details.profitCountedPesewas, 450);
});

test("Profit details: a deleted item keeps its sold name and has no Add cost", () => {
  const gone = product({ name: "Old soap", deletedAt: 1 });
  const records = [sale({ amountPesewas: 400, items: [saleLine({ productId: gone.id, name: "Soap bar", unitPricePesewas: 400 }, { saved: true })] })];
  const details = buildProfitDetails(records, { sales: 400, products: [gone] });
  assert.equal(details.notCounted[0].name, "Soap bar");
  assert.equal(details.notCounted[0].canAddCost, false);
});

test("Profit details: rows that do not add up to Sales are not trusted (matches is false, logged)", () => {
  const records = [sale({ amountPesewas: 900, items: [saleLine({ quantity: 2, unitPricePesewas: 500, cost: 200 }, { saved: true })] })];
  const errors = [];
  const original = console.error;
  console.error = (message) => errors.push(message);
  try {
    assert.equal(buildProfitDetails(records, { sales: 900 }).matches, false);
  } finally {
    console.error = original;
  }
  assert.equal(errors.length, 1);
});

test("Profit details sheet: a quiet 1px line between Profit counted and Not counted; the heavier line stays above Profit counted", async () => {
  const { loadJsx, render, walk } = await import("./helpers/renderJsx.js");
  const { ProfitDetailsSheet } = await loadJsx("src/pos/ProfitDetails.jsx");
  const details = {
    matches: true, corrected: 0, typed: null,
    counted: [{ key: "bread", name: "Bread", quantityMilli: 1000, unit: "piece", soldPesewas: 500, costEachPesewas: 200, profitPesewas: 300 }],
    notCounted: [{ key: "soap", name: "Soap", quantityMilli: 1000, unit: "piece", soldPesewas: 400, productId: "soap", canAddCost: false }]
  };
  const view = render({ type: ProfitDetailsSheet, props: { details, profitPesewas: 300, period: "", hidden: false, onAddCost() {}, onClose() {} } });
  const nodes = [...walk(view.tree)];
  const divider = nodes.find((node) => node.props?.["data-profit-details-divider"] !== undefined);
  assert.ok(divider, "the divider is there");
  assert.equal(divider.type, "hr");
  assert.match(divider.props.className, /(^| )border-t border-slate-200( |$)/);
  assert.doesNotMatch(divider.props.className, /border-t-\[/);
  const profitList = nodes.find((node) => node.type === "ul" && /border-t-\[3px\]/.test(node.props?.className ?? ""));
  assert.ok(profitList, "the heavier line above Profit counted stays");
  const order = nodes.filter((node) => node.props?.["data-row"] === "profit-counted" || node === divider || (node.type === "h3" && node.props?.id === "profit-details-not-counted"));
  assert.deepEqual(order.map((node) => node.props["data-row"] ?? node.props.id ?? "divider"), ["profit-counted", "divider", "profit-details-not-counted"]);
});
