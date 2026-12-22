import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { db } from "../src/db/db.js";
import { recordExpense } from "../src/db/suppliers.js";
import { dailySummary } from "../src/export/dailySummary.js";
import { MONEY_SPENT_TABLE, moneySpentReport } from "../src/export/moneySpentTable.js";
import { getFinancialTransactions } from "../src/lib/money.js";
import { buildMyMoneyPeriod } from "../src/pos/myMoneyPeriod.js";
import { sale } from "./helpers/builders.js";
import { randomBelow } from "./helpers/stockSteps.js";

// The table Money spent (docs/handoff/export-standard.md): the same money as Money spent in the Daily summary.
const WEEK = buildMyMoneyPeriod("custom", new Date(2026, 11, 22, 12), { from: "2026-12-08", to: "2026-12-14" });
const at = (day, hour = 9, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
const total = (rows, key) => rows.reduce((sum, row) => sum + (row[key] ?? 0), 0);
const SELLERS = { ownerId: "owner", names: new Map([["kofi", "Kofi Boateng"]]) };
const shop = (transactions, more = {}) => ({ name: "My shop", currency: "GHS", transactions, products: [], suppliers: new Map(), sellers: SELLERS, ...more });
const reportOf = (transactions, more) => moneySpentReport({ shops: [shop(transactions, more)], period: WEEK });
let next = 0;
const spending = (more = {}) => ({ id: `spent-${(next += 1)}`, type: "expense", category: "transport", amountPesewas: 1_000, paidWith: "cash", actorId: "owner", note: "", createdAt: at(8), ...more });
const undo = (record, createdAt) => ({ id: `undo-${record.id}`, type: "income_reversal", reversalOfTransactionId: record.id, reversalOf: record.id, amountPesewas: record.amountPesewas, createdAt });

test("one row per record, oldest first: category, supplier, note, how it was paid, who entered it", () => {
  const paid = { id: "paid", type: "supplier_payment", supplierId: "s1", amountPesewas: 2_000, paidWith: "momo", actorId: "kofi", note: "Payment to Yaw", createdAt: at(9, 16, 30) };
  const undone = spending({ createdAt: at(10) });
  const { rows } = reportOf([paid, spending({ note: " Taxi " }), undone, undo(undone, at(20)), spending({ category: "stock", amountPesewas: 5_000, paidAmountPesewas: 0, supplierId: "s1" })], { suppliers: new Map([["s1", "yaw wholesale"]]) });
  const start = { shop: "My shop", currency: "GHS" };
  assert.deepEqual(rows, [
    { ...start, date: "2026-12-08", day: "Tue", time: "09:00", category: "Transport", supplier: null, note: "Taxi", cash: 1_000, momo: 0, spent: 1_000, enteredBy: "You" },
    { ...start, date: "2026-12-09", day: "Wed", time: "16:30", category: "Stock", supplier: "Yaw Wholesale", note: "Payment to Yaw", cash: 0, momo: 2_000, spent: 2_000, enteredBy: "Kofi Boateng" }
  ]);
});

test("only the part that was paid is money spent", () => {
  const { rows } = reportOf([spending({ category: "stock", amountPesewas: 5_000, paidAmountPesewas: 1_200, supplierId: "s1" })], { suppliers: new Map([["s1", "Yaw"]]) });
  assert.deepEqual(rows.map(({ cash, spent, supplier }) => [cash, spent, supplier]), [[1_200, 1_200, "Yaw"]]);
});

test("a record that does not say Cash or MoMo: both empty, Money spent whole", () => {
  const { rows } = reportOf([spending({ paidWith: undefined, payment_method: "cash" })]);
  assert.deepEqual(rows.map(({ cash, momo, spent }) => [cash, momo, spent]), [[null, null, 1_000]]);
});

test("records the app saved, and what is not spending", async () => {
  await recordExpense({ category: "rent", amountPesewas: 900, paidAmountPesewas: 900, paidWith: "momo", now: at(12) });
  const records = await getFinancialTransactions({ start: WEEK.start, end: WEEK.end });
  const { rows } = reportOf([...records, sale({ createdAt: at(8) })]);
  assert.deepEqual(rows.map(({ category, momo, spent }) => [category, momo, spent]), [["Rent", 900, 900]]);
  await db.transactions.clear();
});

test("random shops: the rows add up to Money spent in the Daily summary", () => {
  for (let seed = 1; seed <= 100; seed += 1) {
    const random = randomBelow(seed);
    const records = [];
    for (let number = 0; number < 40; number += 1) {
      const amountPesewas = 1 + random(9_000);
      const createdAt = at(8 + random(7), random(24), random(60));
      const paidWith = [undefined, "cash", "momo"][random(3)];
      const record = random(4) === 0
        ? spending({ type: "supplier_payment", category: undefined, amountPesewas, paidWith, createdAt })
        : spending({ category: ["stock", "rent", "other", "unknown"][random(4)], amountPesewas, ...(random(3) === 0 && { paidAmountPesewas: random(amountPesewas + 1) }), paidWith, createdAt });
      records.push(record);
      if (random(6) === 0) records.push(undo(record, at(8 + random(14))));
    }
    const { rows } = reportOf(records);
    assert.equal(total(rows, "spent"), total(dailySummary({ shops: [shop(records)], period: WEEK }).rows, "spent"), `shop ${seed}`);
    for (const { cash, momo, spent } of rows) assert.ok(cash === null ? momo === null : cash + momo === spent, `shop ${seed}: ${cash} ${momo} ${spent}`);
    const moments = rows.map(({ date, time }) => `${date} ${time}`);
    assert.deepEqual(moments, [...moments].sort());
  }
});

test("a record whose amounts do not match is left out and counted; two shops: each its own rows and currency", () => {
  const report = moneySpentReport({
    shops: [shop([spending({ amountPesewas: -5 }), spending({ createdAt: at(9) })]), shop([spending({ createdAt: at(8) })], { name: "my shop", currency: "NGN" })],
    period: WEEK
  });
  assert.deepEqual(report.uncounted, { sales: 0, other: 1 });
  assert.deepEqual(report.rows.map((row) => [row.shop, row.currency, row.date]), [["my shop (2)", "NGN", "2026-12-08"], ["My shop", "GHS", "2026-12-09"]]);
});

test("the columns and their totals; a note and a supplier a spreadsheet would take for a formula are text", () => {
  assert.deepEqual(MONEY_SPENT_TABLE.columns.map(({ heading }) => heading), ["Date", "Day", "Time", "Shop", "Category", "Supplier", "Note", "Cash", "MoMo", "Money spent", "Entered by", "Currency"]);
  assert.deepEqual(MONEY_SPENT_TABLE.columns.filter(({ total: added }) => added).map(({ heading }) => heading), ["Cash", "MoMo", "Money spent"]);
  for (const sign of ["=", "+", "-", "@"]) {
    const { rows } = reportOf([spending({ note: `${sign}1+1`, supplierId: "s" })], { suppliers: new Map([["s", `${sign}2+2`]]) });
    assert.deepEqual([rows[0].note, rows[0].supplier], [`'${sign}1+1`, `'${sign}2+2`]);
  }
});
