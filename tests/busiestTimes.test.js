import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCreditSale, recordDebtCollection } from "../src/db/debts.js";
import { recordManualDebt } from "../src/db/debtLedger.js";
import { recordCashSale, undoCashSale } from "../src/db/sales.js";
import { busiestTimesOf, busiestWindow, loadBusiestTimes } from "../src/pos/busiestTimes.js";
import { sale, saleReversal } from "./helpers/builders.js";

// rules_global.busiest_times points 2 and 3, worked out by hand. Today is Saturday 19 December 2026, so this week
// starts on Monday 14 December and the 8 whole weeks before it on Monday 19 October.
const NOW = new Date("2026-12-19T10:15:30").getTime();
const at = (text) => new Date(text).getTime();
const on = (text, more = {}) => sale({ createdAt: at(text), ...more });
const times = (count, text) => Array.from({ length: count }, () => on(text));
const count = (transactions, soldBefore = true, now = NOW) => busiestTimesOf({ transactions, soldBefore, now });
// Only the hours with sales, as { hour: count }.
const hoursOf = ({ hours }) => Object.fromEntries(hours.flatMap((sales, hour) => (sales ? [[hour, sales]] : [])));
const day = (index, sales = 1) => Array.from({ length: 7 }, (_, at) => (at === index ? sales : 0));

test("the window: the 8 whole weeks, Monday to Sunday, before this week, on any day of it", () => {
  for (const now of ["2026-12-14T00:00:00", "2026-12-19T10:15:30", "2026-12-20T23:59:59"]) {
    assert.deepEqual(busiestWindow(at(now)), { start: at("2026-10-19T00:00:00"), end: at("2026-12-14T00:00:00") }, now);
  }
  assert.equal(busiestWindow(at("2026-12-21T00:00:00")).start, at("2026-10-26T00:00:00"), "the next Monday, a week on");
});

test("weekdays and hours: sales counted by hand, whatever they were worth; Monday is first, a closed day is 0", () => {
  const result = count([
    ...times(3, "2026-12-07T09:30:00"), // Monday
    on("2026-11-30T09:05:00", { amountPesewas: 90_000_000 }), // Monday
    ...times(2, "2026-12-08T17:00:00"), // Tuesday
    on("2026-12-12T09:59:59"), // Saturday
    on("2026-10-25T08:00:00") // Sunday
  ]);
  assert.deepEqual(result.weekdays, [4, 2, 0, 0, 0, 1, 1]);
  assert.deepEqual(hoursOf(result), { 8: 1, 9: 5, 17: 2 });
  assert.equal(result.hours.length, 24);
  assert.deepEqual([result.weeks, result.sales, result.enough], [8, 8, false]);
});

test("the edges: the first and the last moment of the window count; before it and this week do not", () => {
  const result = count([on("2026-10-18T23:59:59.999"), on("2026-10-19T00:00:00"), on("2026-12-13T23:59:59.999"), on("2026-12-14T00:00:00")]);
  assert.deepEqual(result.weekdays, [1, 0, 0, 0, 0, 0, 1]);
  assert.deepEqual(hoursOf(result), { 0: 1, 23: 1 });
});

test("23:59 is the last hour of its day, 00:00 the first of the next", () => {
  const result = count([on("2026-12-09T23:59:00"), on("2026-12-10T00:00:00")]);
  assert.deepEqual(result.weekdays, [0, 0, 1, 1, 0, 0, 0]);
  assert.deepEqual(hoursOf(result), { 0: 1, 23: 1 });
});

test("the minimum: 4 whole weeks and 49 sales is below it, 50 is enough, and 50 in 3 weeks is not", () => {
  const four = (sales) => count([on("2026-11-16T08:00:00"), ...times(sales - 1, "2026-12-11T15:00:00")], false);
  assert.deepEqual([four(49).weeks, four(49).sales, four(49).enough], [4, 49, false]);
  assert.deepEqual([four(50).weeks, four(50).sales, four(50).enough], [4, 50, true]);
  const three = count([on("2026-11-23T08:00:00"), ...times(99, "2026-12-11T15:00:00")], false);
  assert.deepEqual([three.weeks, three.sales, three.enough], [3, 100, false]);
});

test("a younger shop: the week it started in counts only when its first sale was on the Monday", () => {
  // Its first sale on Tuesday 10 November: that week is out, with its sales; 4 whole weeks are left.
  const tuesday = count([on("2026-11-10T08:00:00"), ...times(60, "2026-11-13T09:00:00"), ...times(50, "2026-11-18T11:00:00")], false);
  assert.deepEqual(tuesday, { weeks: 4, sales: 50, weekdays: day(2, 50), hours: tuesday.hours, enough: true });
  assert.deepEqual(hoursOf(tuesday), { 11: 50 });
  const sunday = count([on("2026-11-15T20:00:00"), on("2026-11-16T09:00:00")], false);
  assert.deepEqual([sunday.weeks, sunday.sales], [4, 1]);
  const monday = count([on("2026-11-09T20:00:00"), on("2026-11-16T09:00:00")], false);
  assert.deepEqual([monday.weeks, monday.sales], [5, 2]);
});

test("a shop that sold before the window has all 8 weeks, also when it was closed for the first of them", () => {
  const late = [on("2026-11-18T11:00:00")];
  assert.equal(count(late, true).weeks, 8);
  assert.equal(count(late, false).weeks, 3);
});

test("a shop of 3 days, and one with no sale: below the minimum, nothing counted", () => {
  // Thursday to Saturday of this week: the window ends before it.
  const empty = { weeks: 0, sales: 0, weekdays: Array(7).fill(0), hours: Array(24).fill(0), enough: false };
  assert.deepEqual(count([...times(40, "2026-12-17T10:00:00"), ...times(40, "2026-12-19T09:00:00")], false), empty);
  assert.deepEqual(count([], false), empty);
  // Friday to Sunday of last week: in the window, but no whole week.
  assert.deepEqual(count(times(80, "2026-12-11T10:00:00"), false), empty);
});

test("what is a sale: every sale type once; a credit sale on its own day; payments, debts and spending are not", () => {
  const credit = { paymentType: "credit", creditExtendedPesewas: 1_000 };
  const records = [
    on("2026-12-07T10:00:00"),
    { id: "old-cash", type: "cash_sale", amountPesewas: 900, payment_method: "momo", createdAt: at("2026-12-07T10:00:00") },
    { id: "old-credit", type: "credit_sale", amountPesewas: 400, createdAt: at("2026-12-07T10:00:00") },
    on("2026-12-07T10:00:00", credit),
    on("2026-12-07T10:00:00", { ...credit, type: "installment_sale", cashReceivedPesewas: 300, creditExtendedPesewas: 700 }),
    on("2026-12-07T10:00:00", { ...credit, type: "installment_addon" })
  ];
  const other = ["income", "debt_payment", "manual_debt", "debt_adjustment", "expense", "supplier_payment"]
    .map((type) => ({ id: type, type, amountPesewas: 500, createdAt: at("2026-12-08T12:00:00") }));
  const result = count([...records, ...other]);
  assert.deepEqual([result.sales, result.weekdays], [6, day(0, 6)]);
  assert.deepEqual(hoursOf(result), { 10: 6 });
});

test("an undone sale is out, also when it was undone after the window; it does not make the shop older", () => {
  const undone = on("2026-11-02T10:00:00");
  const kept = on("2026-11-16T10:00:00");
  const undo = saleReversal(undone, { createdAt: at("2026-12-18T10:00:00") });
  const result = count([undone, kept, undo], false);
  assert.deepEqual([result.sales, result.weekdays, result.weeks], [1, day(0), 4]);
});

test("a record that does not add up is left out and logged; one that was undone is only left out", () => {
  const saved = console.warn;
  const warned = [];
  console.warn = (line) => warned.push(line);
  try {
    const bad = on("2026-12-07T10:00:00", { amountPesewas: 900, cashReceivedPesewas: 100 });
    const badUndone = on("2026-12-07T10:00:00", { amountPesewas: 900, cashReceivedPesewas: 100 });
    const badSpending = { id: "spent", type: "expense", amountPesewas: -5, createdAt: at("2026-12-07T10:00:00") };
    const result = count([bad, badUndone, saleReversal(badUndone), badSpending, on("2026-12-08T10:00:00")]);
    assert.deepEqual([result.sales, result.weekdays], [1, day(1)]);
    assert.deepEqual(warned.map((line) => line.includes(bad.id)), [true]);
  } finally {
    console.warn = saved;
  }
});

// London: clocks go back on Sunday 25 October 2026 at 02:00 and forward on Sunday 29 March 2026 at 01:00.
test("clock changes: the hour on the clock, and the weeks stay whole", () => {
  const saved = process.env.TZ;
  process.env.TZ = "Europe/London";
  try {
    assert.equal(new Date("2026-07-01T00:00:00").getTimezoneOffset(), -60, "the zone is in use");
    const utc = (text) => sale({ createdAt: Date.parse(text) });
    // 01:30 comes twice on the 25-hour day; 23:30 is still that Sunday.
    const back = count([utc("2026-10-25T00:30:00Z"), utc("2026-10-25T01:30:00Z"), utc("2026-10-25T23:30:00Z"), utc("2026-10-18T23:00:00Z")], false);
    assert.deepEqual([back.weekdays, hoursOf(back), back.weeks], [[1, 0, 0, 0, 0, 0, 3], { 0: 1, 1: 2, 23: 1 }, 8]);
    // Half past midnight, then half past two an hour later.
    const forward = count([utc("2026-03-29T00:30:00Z"), utc("2026-03-29T01:30:00Z")], true, at("2026-04-01T09:00:00"));
    assert.deepEqual([forward.weekdays, hoursOf(forward), forward.weeks], [day(6, 2), { 0: 1, 2: 1 }, 8]);
  } finally {
    if (saved === undefined) delete process.env.TZ; else process.env.TZ = saved;
  }
});

beforeEach(async () => {
  for (const table of [db.transactions, db.payments, db.debts, db.customers]) await table.clear();
});

test("records the app itself saved: cash, credit with a later Collect, an added debt, an undone sale", async () => {
  const friday = at("2026-12-11T14:00:00");
  await recordCashSale({ amountPesewas: 1_000, attemptId: "cash", now: friday });
  const { debtId, customerId } = await recordCreditSale({ name: "Ama", amountPesewas: 5_000, initialPaymentPesewas: 2_000, attemptId: "credit", now: friday + 3_600_000 });
  await recordCreditSale({ customerId, name: "Ama", amountPesewas: 6_000, attemptId: "more", now: friday + 3_600_000 });
  await recordDebtCollection({ debtId, parts: [{ paymentMethod: "momo", amountPesewas: 1_100 }], attemptId: "collect", now: friday + 86_400_000 });
  await recordManualDebt({ name: "Kojo", amountPesewas: 800, initialPaymentPesewas: 300, attemptId: "added", now: friday + 86_400_000 });
  const undone = await recordCashSale({ amountPesewas: 4_000, attemptId: "undone", now: friday });
  await undoCashSale(undone.id, { from: "strip", now: friday + 1_000 });
  // Before the window: a sale that was undone, so the shop is still a young one.
  const old = await recordCashSale({ amountPesewas: 700, attemptId: "old", now: at("2026-10-01T10:00:00") });
  await undoCashSale(old.id, { from: "strip", now: at("2026-10-01T10:00:01") });
  // Its first real sale, on a Monday.
  await recordCashSale({ amountPesewas: 700, attemptId: "first", now: at("2026-12-07T10:00:00") });
  const result = await loadBusiestTimes(db, NOW);
  assert.deepEqual([result.weeks, result.sales, result.weekdays], [1, 4, [1, 0, 0, 0, 3, 0, 0]]);
  assert.deepEqual(hoursOf(result), { 10: 1, 14: 1, 15: 2 });

  await recordCashSale({ amountPesewas: 700, attemptId: "older", now: at("2026-09-01T10:00:00") });
  assert.equal((await loadBusiestTimes(db, NOW)).weeks, 8);
});
