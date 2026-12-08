import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { getMoneyPeriodRange } from "../src/pos/money.js";
import { buildMyMoneyPeriod, customRangeProblem, daysInRange } from "../src/pos/myMoneyPeriod.js";
import { loadMyMoneyReport } from "../src/pos/myMoneyReport.js";
import { sale, supplier } from "./helpers/builders.js";

// M2a item 1: one period object {from, to, start, end} on the local date for every figure on 33.
const DAY = 86400000;

const EDGE_DATES = [
  "2026-11-01T12:00:00", // Sunday: the week began in October
  "2026-11-02T00:00:05", // the first Monday of November
  "2026-12-08T09:00:00",
  "2026-12-31T23:59:00",
  "2027-01-01T00:30:00", // year start: last week and last month are in the old year
  "2027-03-01T12:00:00",
  "2028-02-29T12:00:00", // a leap day
  "2026-03-29T12:00:00", // clocks change (Europe)
  "2026-10-25T12:00:00"
];

test("Today, This week and This month give exactly the range they gave before", () => {
  for (const iso of EDGE_DATES) {
    const now = new Date(iso);
    for (const kind of ["day", "week", "month"]) {
      const { start, end } = buildMyMoneyPeriod(kind, now);
      assert.deepEqual({ start, end }, getMoneyPeriodRange(kind, now), `${kind} ${iso}`);
    }
  }
});

test("Yesterday, Last week and Last month are the period just before, from start of From to end of To", () => {
  const now = new Date("2027-01-01T00:30:00"); // a Friday
  assert.deepEqual(pick(buildMyMoneyPeriod("yesterday", now)), { from: "2026-12-31", to: "2026-12-31" });
  assert.deepEqual(pick(buildMyMoneyPeriod("lastWeek", now)), { from: "2026-12-21", to: "2026-12-27" });
  assert.deepEqual(pick(buildMyMoneyPeriod("lastMonth", now)), { from: "2026-12-01", to: "2026-12-31" });
  for (const iso of EDGE_DATES) {
    const at = new Date(iso);
    for (const [previous, current] of [["yesterday", "day"], ["lastWeek", "week"], ["lastMonth", "month"]]) {
      const before = buildMyMoneyPeriod(previous, at);
      assert.equal(before.end, buildMyMoneyPeriod(current, at).start, `${previous} ends where ${current} starts (${iso})`);
      assert.equal(new Date(before.start).getHours(), 0);
      assert.equal(new Date(before.end).getHours(), 0);
    }
  }
});

test("a picked range runs from the start of From to the end of To, local time", () => {
  const now = new Date("2026-12-08T09:00:00");
  const period = buildMyMoneyPeriod("custom", now, { from: "2026-11-30", to: "2026-12-02" });
  assert.equal(period.start, new Date("2026-11-30T00:00:00").getTime());
  assert.equal(period.end, new Date("2026-12-03T00:00:00").getTime());
  assert.equal(daysInRange("2026-11-30", "2026-12-02"), 3);
});

test("a picked range: max today, From before or on To, 366 days at most", () => {
  const now = new Date("2026-12-08T09:00:00");
  assert.equal(customRangeProblem("2026-12-08", "2026-12-08", now), null);
  assert.equal(customRangeProblem("2026-12-01", "2026-12-09", now), "future");
  assert.equal(customRangeProblem("2026-12-05", "2026-12-01", now), "order");
  assert.equal(customRangeProblem("2025-12-08", "2026-12-08", now), null); // 366 days
  assert.equal(customRangeProblem("2025-12-07", "2026-12-08", now), "tooLong");
  assert.equal(customRangeProblem("", "2026-12-08", now), "missing");
  assert.equal(customRangeProblem("2026-02-30", "2026-12-08", now), "missing");
  assert.throws(() => buildMyMoneyPeriod("custom", now, { from: "2026-12-05", to: "2026-12-01" }), RangeError);
});

function pick({ from, to }) {
  return { from, to };
}

beforeEach(async () => {
  await db.transactions.clear();
  await db.suppliers.clear();
  await db.debts.clear();
  await db.payments.clear();
  await db.settings.clear();
});

async function seed(now) {
  const week = buildMyMoneyPeriod("week", now);
  const at = (days) => week.start + days * DAY;
  await db.suppliers.put(supplier({ id: "sup1", name: "Yaw Wholesale", createdAt: at(-30), updatedAt: at(-30) }));
  const rows = [
    sale({ id: "first", amountPesewas: 5000, createdAt: week.start }), // first moment of the week
    sale({ id: "last", amountPesewas: 700, paymentType: "momo", createdAt: week.end - 1 }), // last moment
    sale({ id: "credit", amountPesewas: 8000, paymentType: "credit", cashReceivedPesewas: 2000, creditExtendedPesewas: 6000, createdAt: at(1) }),
    { id: "stock", type: "expense", category: "stock", amountPesewas: 6000, paidAmountPesewas: 1000, owedAmountPesewas: 5000, supplierId: "sup1", payBy: "", createdAt: at(2) },
    { id: "bus", type: "expense", category: "transport", amountPesewas: 1500, paidAmountPesewas: 1500, payMethod: "cash", createdAt: at(3) },
    { id: "pay", type: "supplier_payment", supplierId: "sup1", amountPesewas: 2000, createdAt: at(4) },
    sale({ id: "before", amountPesewas: 4000, createdAt: week.start - 1 }), // the last moment of last week
    sale({ id: "after", amountPesewas: 9000, createdAt: week.end }) // next week
  ];
  await db.transactions.bulkPut(rows.map((row) => ({ ...row, total_amount: row.amountPesewas, updatedAt: row.createdAt, items_json: "[]" })));
}

test("period identity: a picked range equal to This week gives the This week numbers for every figure", async () => {
  // Sundays, so This week ends today and can be picked (To may not be after today). The last one is
  // the day the clocks change in Europe.
  for (const iso of ["2026-12-13T20:00:00", "2026-11-01T12:00:00", "2026-03-29T12:00:00"]) {
    const now = new Date(iso);
    await db.transactions.clear();
    await seed(now);
    const week = buildMyMoneyPeriod("week", now);
    const custom = buildMyMoneyPeriod("custom", now, { from: week.from, to: week.to });
    assert.deepEqual([custom.start, custom.end], [week.start, week.end]);
    const viaButton = await loadMyMoneyReport({ period: "week", now });
    const viaRange = await loadMyMoneyReport({ period: custom, now });
    assert.deepEqual(strip(viaRange), strip(viaButton), `every figure (${iso})`);
    assert.equal(viaRange.averageProfitPesewas, null, "no four-week average for a range");
    // first (50.00) + last (7.00) + credit (80.00); "before" and "after" are outside the week.
    assert.equal(viaRange.summary.sales, 5000 + 700 + 8000);
  }
});

test("period identity: a full past week picked as a range equals Last week, and the boundary seconds count once", async () => {
  const now = new Date("2026-12-14T12:00:00"); // Monday: last week is 07/12 to 13/12
  await seed(new Date("2026-12-10T12:00:00"));
  const lastWeek = buildMyMoneyPeriod("lastWeek", now);
  const custom = buildMyMoneyPeriod("custom", now, { from: lastWeek.from, to: lastWeek.to });
  assert.deepEqual([custom.start, custom.end], [lastWeek.start, lastWeek.end]);
  const viaButton = await loadMyMoneyReport({ period: "lastWeek", now });
  const viaRange = await loadMyMoneyReport({ period: custom, now });
  assert.deepEqual(strip(viaRange), strip(viaButton));
  // first (50.00 cash) + last (7.00 MoMo) + credit (80.00): "before" and "after" are outside.
  assert.equal(viaRange.summary.sales, 5000 + 700 + 8000);
});

test("the four-week average stays on This week and on nothing else", async () => {
  const now = new Date("2026-12-10T12:00:00");
  await db.transactions.put({ ...sale({ id: "old", amountPesewas: 100, createdAt: now.getTime() - 60 * DAY }), updatedAt: 1 });
  assert.notEqual((await loadMyMoneyReport({ period: "week", now })).averageProfitPesewas, null);
  for (const kind of ["day", "month", "yesterday", "lastWeek", "lastMonth"]) {
    assert.equal((await loadMyMoneyReport({ period: kind, now })).averageProfitPesewas, null, kind);
  }
});

// Everything but the period itself and the four-week average (This week only, by rule).
function strip({ period, averageProfitPesewas, ...rest }) {
  return rest;
}
