import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { salesByDay } from "../src/pos/myMoneyBreakdowns.js";
import { buildMyMoneyPeriod } from "../src/pos/myMoneyPeriod.js";
import { loadMyMoneyReport } from "../src/pos/myMoneyReport.js";
import { sale } from "./helpers/builders.js";

// M2b item 1, wiring 33 SOLD EACH DAY: Sales per local day for any period object, from the same Sales
// figure as the profit card and Sales by seller. The days add up to that figure.

const NOW = new Date("2026-11-18T15:00:00"); // Wednesday; this week is Mon 16 Nov to Sun 22 Nov
const CUSTOM = { from: "2026-11-09", to: "2026-11-17" };

after(async () => {
  db.close();
  await db.delete();
});
beforeEach(async () => {
  await Promise.all(["transactions", "debts", "suppliers", "settings", "payments", "syncState"].map((name) => db.table(name).clear()));
});

const local = (text) => new Date(text).getTime();
const row = (id, when, fields) => ({ id, createdAt: when, updatedAt: when, total_amount: fields.amountPesewas, items_json: "[]", ...fields });

async function seed() {
  await db.transactions.bulkPut([
    // Just before and just after midnight between Tue 17 and Wed 18 Nov.
    { ...sale({ amountPesewas: 5000, createdAt: local("2026-11-17T23:59:59.999") }), id: "before-midnight" },
    { ...sale({ amountPesewas: 3000, createdAt: local("2026-11-18T00:00:00") }), id: "after-midnight" },
    // A credit sale: the whole sale counts on the day it is sold.
    row("credit", local("2026-11-17T10:00:00"), { type: "sale", paymentType: "credit", payment_method: null, amountPesewas: 8000, cashReceivedPesewas: 2000, creditExtendedPesewas: 6000 }),
    // A split sale (cash + MoMo): counted once.
    { ...sale({ amountPesewas: 3000, paymentType: "split", cashReceivedPesewas: 1000, momoReceivedPesewas: 2000, createdAt: local("2026-11-16T09:00:00") }), id: "split" },
    // Undone: counts on no day.
    { ...sale({ amountPesewas: 7000, createdAt: local("2026-11-18T11:00:00") }), id: "undone" },
    row("undo", local("2026-11-18T11:05:00"), { type: "income_reversal", reversalOfTransactionId: "undone", amountPesewas: 7000 }),
    // Not sales: a debt payment and spending.
    row("paid", local("2026-11-17T12:00:00"), { type: "income", collectionType: "debt_collection", amountPesewas: 600, payment_method: "cash", note: "Debt payment from Ama" }),
    row("bus", local("2026-11-17T13:00:00"), { type: "expense", category: "transport", amountPesewas: 300, paidAmountPesewas: 300 }),
    // Earlier in the month, and the first moment of the month.
    { ...sale({ amountPesewas: 1500, createdAt: local("2026-11-09T08:00:00") }), id: "ninth" },
    { ...sale({ amountPesewas: 400, createdAt: local("2026-11-01T00:00:00") }), id: "first" },
    // Outside the month.
    { ...sale({ amountPesewas: 99900, createdAt: local("2026-10-31T23:59:59.999") }), id: "october" }
  ]);
}

const byDay = (days) => Object.fromEntries(days.filter((day) => day.pesewas > 0).map((day) => [day.day, day.pesewas]));
const sum = (days) => days.reduce((total, day) => total + day.pesewas, 0);

test("Sold each day: the days add up to the Sales figure for This week, This month and a custom range", async () => {
  await seed();
  const cases = [
    ["week", "week", 7, { "2026-11-16": 3000, "2026-11-17": 13000, "2026-11-18": 3000 }],
    ["month", "month", 30, { "2026-11-01": 400, "2026-11-09": 1500, "2026-11-16": 3000, "2026-11-17": 13000, "2026-11-18": 3000 }],
    ["custom", buildMyMoneyPeriod("custom", NOW, CUSTOM), 9, { "2026-11-09": 1500, "2026-11-16": 3000, "2026-11-17": 13000 }]
  ];
  for (const [name, period, length, expected] of cases) {
    const report = await loadMyMoneyReport({ period, now: NOW });
    const { days, total, matches } = report.dailySales;
    assert.equal(days.length, length, `${name}: one entry per day`);
    assert.equal(days[0].day, report.period.from, `${name}: starts on From`);
    assert.equal(days.at(-1).day, report.period.to, `${name}: ends on To`);
    assert.deepEqual(byDay(days), expected, `${name}: each sale on its local day`);
    assert.equal(sum(days), report.summary.sales, `${name}: the days add up to Sales`);
    assert.equal(total, report.summary.sales);
    assert.equal(matches, true);
  }
});

test("Sold each day: a sale at 23:59:59.999 is on that day and one at 00:00 on the next; a day with no sales is 0", async () => {
  await seed();
  const report = await loadMyMoneyReport({ period: "week", now: NOW });
  const days = Object.fromEntries(report.dailySales.days.map((day) => [day.day, day.pesewas]));
  assert.equal(days["2026-11-17"], 5000 + 8000, "before midnight and the whole credit sale");
  assert.equal(days["2026-11-18"], 3000, "after midnight; the undone sale is not counted");
  assert.equal(days["2026-11-19"], 0);
  assert.equal(days["2026-11-22"], 0);
});

test("Sold each day: Today is one day equal to the Sales figure", async () => {
  await seed();
  const report = await loadMyMoneyReport({ period: "day", now: NOW });
  assert.deepEqual(report.dailySales.days, [{ day: "2026-11-18", pesewas: 3000 }]);
  assert.equal(report.dailySales.total, report.summary.sales);
});

test("Sold each day: a period of a whole year gives one entry per day", () => {
  const period = buildMyMoneyPeriod("custom", NOW, { from: "2025-11-18", to: "2026-11-18" });
  const days = salesByDay([], period);
  assert.equal(days.length, 366);
  assert.equal(new Set(days.map((day) => day.day)).size, 366, "no day twice, none skipped across clock changes");
});
