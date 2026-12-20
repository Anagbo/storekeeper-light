import assert from "node:assert/strict";
import { test } from "node:test";
import { recentSales, runningOut } from "../src/utils/runOut.js";

// rules_global.stock_leftovers point 2, by hand: days left = on hand x days / sold in the last 30 days.
const DAY = 86_400_000;
const NOW = new Date(2026, 10, 30, 18).getTime();
const ago = (days, hours = 0) => NOW - days * DAY - hours * 3_600_000;

// One sale line `days` back, of `units`.
const line = (days, units, saleId = `sale-${days}`) => ({ saleId, createdAt: ago(days), quantityMilli: Math.round(units * 1000) });
const event = (days) => ({ createdAt: ago(days) });
const recent = (saleLines, { first = 60, reversed = [] } = {}) =>
  recentSales({ stockEvents: [event(first)], saleLines, reversedSaleIds: new Set(reversed), now: NOW });

// The figures of one item: on hand in units, sold in the window in units.
const item = (onHand, sold, { historyDays = 60, sellingDays = 3, unit = "piece", unitChanged = false } = {}) =>
  ({ unit, unitChanged, onHandMilli: Math.round(onHand * 1000), windowSoldMilli: Math.round(sold * 1000), sellingDays, historyDays });
function one(figures) {
  return runningOut(new Map([["a", figures]]), new Map([["a", "Rice"]]));
}
const daysOf = (figures) => one(figures).rows.map(({ daysLeft }) => daysLeft);

test("days left is on hand x days / sold, rounded down", () => {
  assert.deepEqual(daysOf(item(10, 30)), [10], "one a day");
  assert.deepEqual(daysOf(item(10, 31)), [9], "10 x 30 / 31 = 9.67");
  assert.deepEqual(daysOf(item(5, 14, { historyDays: 14 })), [5], "5 x 14 / 14");
  assert.deepEqual(daysOf(item(5, 20, { historyDays: 20 })), [5], "history under 30 days is the divisor");
  assert.deepEqual(daysOf(item(5, 60, { historyDays: 400 })), [2], "never more than 30 days: 5 x 30 / 60 = 2.5");
});

test("fractions of a kg are kept, only the days are whole", () => {
  assert.deepEqual(daysOf(item(2.5, 7.5, { unit: "kg" })), [10]);
  assert.deepEqual(daysOf(item(0.001, 90, { unit: "kg" })), [0]);
  assert.deepEqual(daysOf(item(0.7, 2.1, { unit: "kg" })), [10], "0.7 x 30 / 2.1 is exactly 10, as whole numbers");
});

test("0, 1 and 14 days are listed, 15 is not", () => {
  assert.deepEqual(daysOf(item(0.999, 30)), [0]);
  assert.deepEqual(daysOf(item(1, 30)), [1]);
  assert.deepEqual(daysOf(item(14.999, 30)), [14]);
  assert.deepEqual(one(item(15, 30)), { enoughData: true, rows: [] });
});

test("nothing on hand, or less than nothing, is not listed", () => {
  assert.deepEqual(one(item(0, 30)), { enoughData: true, rows: [] });
  assert.deepEqual(one(item(-2, 30)), { enoughData: true, rows: [] });
});

test("13 days of history and 2 selling days are not enough; 14 and 3 are", () => {
  assert.deepEqual(one(item(1, 30, { historyDays: 13 })), { enoughData: false, rows: [] });
  assert.equal(one(item(1, 30, { historyDays: 14 })).rows.length, 1);
  assert.deepEqual(one(item(1, 30, { sellingDays: 2 })), { enoughData: false, rows: [] });
  assert.equal(one(item(1, 30, { sellingDays: 3 })).rows.length, 1);
});

test("no sales, a changed unit and a removed item say nothing", () => {
  assert.deepEqual(one(item(1, 0, { sellingDays: 0 })), { enoughData: false, rows: [] });
  assert.deepEqual(one(item(1, 30, { unitChanged: true })), { enoughData: false, rows: [] });
  assert.deepEqual(runningOut(new Map([["gone", item(1, 30)]]), new Map()), { enoughData: false, rows: [] });
});

test("soonest first by the exact rate, then by name", () => {
  const items = new Map([
    ["c", item(3, 30)], ["a", item(1.9, 30)], ["b", item(1.2, 30)], ["d", item(3, 30)]
  ]);
  const names = new Map([["a", "Soap"], ["b", "Oil"], ["c", "Rice"], ["d", "Milk"]]);
  assert.deepEqual(runningOut(items, names).rows.map(({ name, daysLeft }) => [name, daysLeft]),
    [["Oil", 1], ["Soap", 1], ["Milk", 3], ["Rice", 3]]);
});

test("the window is the last 30 x 24 hours and the days are calendar days", () => {
  const atEdge = { saleId: "edge", createdAt: ago(30), quantityMilli: 1000 };
  const before = { saleId: "old", createdAt: ago(30) - 1, quantityMilli: 1000 };
  assert.deepEqual(recent([atEdge, before, line(2, 1, "x"), line(2, 4, "y"), line(1, 0.5)]),
    { historyDays: 60, windowSoldMilli: 6500, sellingDays: 3 });
});

test("an undone sale is left out, of the quantity and of the days", () => {
  assert.deepEqual(recent([line(3, 2), line(2, 2), line(1, 2)], { reversed: ["sale-2"] }),
    { historyDays: 60, windowSoldMilli: 4000, sellingDays: 2 });
});

test("history counts whole days from the first stock event, and a sale before it is left out", () => {
  const stockEvents = [event(3), { createdAt: ago(14) }];
  assert.deepEqual(recentSales({ stockEvents, saleLines: [line(20, 5), line(5, 1)], reversedSaleIds: new Set(), now: NOW }),
    { historyDays: 14, windowSoldMilli: 1000, sellingDays: 1 });
  assert.equal(recentSales({ stockEvents: [{ createdAt: ago(14) + 1 }], saleLines: [], reversedSaleIds: new Set(), now: NOW }).historyDays, 13);
  assert.deepEqual(recentSales({ stockEvents: [], saleLines: [line(5, 1)], reversedSaleIds: new Set(), now: NOW }),
    { historyDays: null, windowSoldMilli: 0, sellingDays: 0 });
});

test("one burst changes the rate at once; a burst on 2 days says nothing", () => {
  const steady = [line(20, 1), line(10, 1), line(1, 1)];
  const figures = (lines) => ({ unit: "piece", unitChanged: false, onHandMilli: 20_000, ...recent(lines) });
  assert.deepEqual(one(figures(steady)), { enoughData: true, rows: [] }, "20 x 30 / 3 = 200 days");
  assert.deepEqual(daysOf(figures([...steady, line(1, 87, "burst")])), [6], "20 x 30 / 90 = 6.67");
  assert.deepEqual(one(figures([line(2, 50), line(1, 50)])), { enoughData: false, rows: [] });
});
