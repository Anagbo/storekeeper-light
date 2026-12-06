import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCreditSale, recordDebtCollection, undoDebtCollection } from "../src/db/debts.js";
import { correctDebtBalance, recordManualDebt } from "../src/db/debtLedger.js";
import {
  getFinancialTransactions,
  getOutstandingDebtPesewas,
  getOwedOverPeriod,
  summarizeFinancialTransactions
} from "../src/lib/money.js";
import { getMoneyPeriodRange } from "../src/pos/money.js";
import { loadMyMoneyReport, summarizeMyMoney } from "../src/pos/myMoneyReport.js";
import { createPosTransactionRows, describeHomeTableRow } from "../src/pos/transactionFeed.js";
import { PAID_WHEN_ADDED, isDebtPaymentRecord } from "../src/utils/financials.js";

// money_rules (journey-wiring.json, approved 6 Dec 2026): one rule for Given on credit (the part NOT paid
// at the time, for a sale and an Add to debt), Paid back by record kind, Corrected lowers the profit of
// the period it is made in, and owed at start + given on credit = paid back + corrected + owed at end.

const tables = [db.debts, db.customers, db.transactions, db.payments];
before(async () => { await db.open(); });
beforeEach(async () => { await Promise.all(tables.map((table) => table.clear())); });
after(async () => { db.close(); await db.delete(); });

// Wednesday 9 Dec 2026, 15:00. The week starts Monday 7 Dec; the month on 1 Dec.
const NOW = new Date(2026, 11, 9, 15, 0);
const at = (day, hour = 10, month = 11, minute = 0, second = 0) => new Date(2026, month, day, hour, minute, second).getTime();
const cash = (amountPesewas) => [{ paymentMethod: "cash", amountPesewas }];

async function figures(period, now = NOW) {
  const range = getMoneyPeriodRange(period, now);
  const totals = summarizeFinancialTransactions(await getFinancialTransactions(range));
  return { ...totals, ...(await getOwedOverPeriod(range)) };
}

function assertIdentity(f, label) {
  assert.equal(f.owedAtStart + f.creditGiven, f.paidBack + f.corrected + f.owedAtEnd,
    `${label}: owed at start ${f.owedAtStart} + given ${f.creditGiven} = paid back ${f.paidBack} + corrected ${f.corrected} + owed at end ${f.owedAtEnd}`);
}

async function correct(debtId, newBalancePesewas, now) {
  const debt = await db.debts.get(debtId);
  return correctDebtBalance({ debtId, expectedUpdatedAt: debt.updatedAt, newBalancePesewas, reasonCode: "wrong_amount", now });
}

const owedNow = async () => getOutstandingDebtPesewas(await db.debts.where("status").equals("unpaid").toArray());

function installmentPlan(balancePesewas, installmentAmount) {
  const count = Math.ceil(balancePesewas / installmentAmount);
  return { isInstallmentPlan: true, installmentAmount, frequency: "weekly", nextDueDate: "2026-12-14", installmentsRemaining: count, totalInstallments: count };
}

// ---- the examples of the report, with their numbers ---------------------------------------------------------

test("Example A: a ₵8.00 sale on credit, ₵4.00 paid back, ₵2.00 corrected, ₵2.00 still owed (one day)", async () => {
  const sale = await recordCreditSale({ name: "Ama Mensah", amountPesewas: 800, now: at(9, 9) });
  await recordDebtCollection({ debtId: sale.debtId, parts: cash(400), now: at(9, 10) });
  await correct(sale.debtId, 200, at(9, 11));
  const day = await figures("day");
  assert.deepEqual(
    { start: day.owedAtStart, given: day.creditGiven, paidBack: day.paidBack, corrected: day.corrected, end: day.owedAtEnd, moneyIn: day.cashInflow },
    { start: 0, given: 800, paidBack: 400, corrected: 200, end: 200, moneyIn: 400 }
  );
  assertIdentity(day, "day");
  assert.equal(day.owedAtEnd, await owedNow(), "owed at the end of today = still owed now");
  // Estimated profit: the sale ₵8.00 minus Corrected ₵2.00.
  assert.equal(summarizeMyMoney(await getFinancialTransactions(getMoneyPeriodRange("day", NOW))).profit, 600);
});

test("Example B: an installment sale of ₵9.00, ₵2.00 paid at the sale, then two weekly payments of ₵2.00", async () => {
  const sale = await recordCreditSale({ name: "Kofi Boateng", amountPesewas: 900, initialPaymentPesewas: 200, initialPaymentParts: cash(200), installmentPlan: installmentPlan(700, 200), now: at(9, 9) });
  await recordDebtCollection({ debtId: sale.debtId, parts: cash(200), now: at(14, 9) });
  await recordDebtCollection({ debtId: sale.debtId, parts: cash(200), now: at(21, 9) });

  const week1 = await figures("week");
  assert.deepEqual([week1.owedAtStart, week1.creditGiven, week1.paidBack, week1.corrected, week1.owedAtEnd], [0, 700, 0, 0, 700]);
  assert.equal(week1.cashInflow, 200, "the first installment payment is Money in, not Paid back");
  assert.equal(week1.totalSales, 900);
  const week2 = await figures("week", new Date(2026, 11, 16));
  assert.deepEqual([week2.owedAtStart, week2.creditGiven, week2.paidBack, week2.owedAtEnd], [700, 0, 200, 500]);
  const week3 = await figures("week", new Date(2026, 11, 23));
  assert.deepEqual([week3.owedAtStart, week3.creditGiven, week3.paidBack, week3.owedAtEnd], [500, 0, 200, 300]);
  for (const [label, f] of [["week 1", week1], ["week 2", week2], ["week 3", week3], ["month", await figures("month")]]) assertIdentity(f, label);
  assert.equal((await figures("month")).owedAtEnd, await owedNow());
});

test("Example C: a debt paid back in a later period than its sale", async () => {
  const sale = await recordCreditSale({ name: "Efua Owusu", amountPesewas: 500, now: at(30, 10, 10) });
  await recordDebtCollection({ debtId: sale.debtId, parts: cash(500), now: at(9, 12) });
  const november = await figures("month", new Date(2026, 10, 30));
  assert.deepEqual([november.owedAtStart, november.creditGiven, november.paidBack, november.owedAtEnd], [0, 500, 0, 500]);
  assert.equal(november.totalSales, 500);
  const december = await figures("month");
  assert.deepEqual([december.owedAtStart, december.creditGiven, december.paidBack, december.owedAtEnd], [500, 0, 500, 0]);
  assert.equal(december.cashInflow, 500, "the payment is Money in when it is paid");
  assert.equal(december.totalSales, 0, "the sale stays in November");
  assertIdentity(november, "November");
  assertIdentity(december, "December");
  assertIdentity(await figures("day"), "the day of the payment");
});

test("Example D: Add to debt ₵10.00 with ₵4.00 paid at the time: ₵6.00 given on credit, ₵4.00 Money in, nothing Paid back", async () => {
  await recordManualDebt({ name: "Yaw Asante", amountPesewas: 1000, initialPaymentPesewas: 400, paymentMethod: "cash", now: at(9, 9) });
  const day = await figures("day");
  assert.deepEqual(
    { given: day.creditGiven, added: day.manualDebtAdded, paidWhenAdded: day.paidWhenAdded, paidBack: day.paidBack, moneyIn: day.cashInflow, end: day.owedAtEnd },
    { given: 600, added: 1000, paidWhenAdded: 400, paidBack: 0, moneyIn: 400, end: 600 }
  );
  assertIdentity(day, "day");
  assert.equal(day.owedAtEnd, await owedNow());
  assert.equal(day.totalSales, 0, "an Add to debt is not a sale");
});

test("Example E: a payment undone (Undo) is neither Paid back nor Money in, and is not a correction", async () => {
  const sale = await recordCreditSale({ name: "Abena Darko", amountPesewas: 600, now: at(9, 9) });
  const collection = await recordDebtCollection({ debtId: sale.debtId, parts: cash(300), now: at(9, 10) });
  await undoDebtCollection({ collectionId: collection.collectionId, now: at(9, 10, 11, 0, 5) });
  const day = await figures("day");
  assert.deepEqual([day.creditGiven, day.paidBack, day.corrected, day.cashInflow, day.owedAtEnd], [600, 0, 0, 0, 600]);
  assertIdentity(day, "day");
  assert.equal(day.owedAtEnd, await owedNow());
});

// ---- the identity for today, this week and this month ----------------------------------------------------

test("period identity: today, this week, this month and last month, with every kind of record together", async () => {
  // Last month: a credit sale, paid back this month (example C) and corrected this week.
  const old = await recordCreditSale({ name: "Efua Owusu", amountPesewas: 1500, now: at(20, 10, 10) });
  await recordDebtCollection({ debtId: old.debtId, parts: cash(500), now: at(2, 10) });
  await correct(old.debtId, 600, at(8, 10));
  // This week: an installment sale (example B), an Add to debt with a payment (D), an add-on to the same person.
  const plan = await recordCreditSale({ name: "Kofi Boateng", amountPesewas: 900, initialPaymentPesewas: 200, initialPaymentParts: cash(200), installmentPlan: installmentPlan(700, 200), now: at(7, 9) });
  await recordManualDebt({ name: "Yaw Asante", amountPesewas: 1000, initialPaymentPesewas: 400, paymentMethod: "cash", now: at(8, 9) });
  // Today: example A, an Undo (E), a payment on the installment sale.
  const today = await recordCreditSale({ name: "Ama Mensah", amountPesewas: 800, now: at(9, 9) });
  await recordDebtCollection({ debtId: today.debtId, parts: cash(400), now: at(9, 10) });
  await correct(today.debtId, 200, at(9, 11));
  const undone = await recordDebtCollection({ debtId: plan.debtId, parts: cash(200), now: at(9, 12) });
  await undoDebtCollection({ collectionId: undone.collectionId, now: at(9, 12, 11, 0, 4) });
  await recordDebtCollection({ debtId: plan.debtId, parts: cash(200), now: at(9, 13) });

  const day = await figures("day");
  const week = await figures("week");
  const month = await figures("month");
  const lastMonth = await figures("month", new Date(2026, 10, 15));
  for (const [label, f] of [["today", day], ["this week", week], ["this month", month], ["last month", lastMonth]]) assertIdentity(f, label);
  assert.deepEqual([day.creditGiven, day.paidBack, day.corrected], [800, 600, 200]);
  assert.deepEqual([week.creditGiven, week.paidBack, week.corrected], [800 + 700 + 600, 600, 200 + 400]);
  assert.deepEqual([month.owedAtStart, month.paidBack], [1500, 1100]);
  assert.equal(month.owedAtEnd, await owedNow(), "owed at the end of this month = still owed now");
  // My money exposes the same two figures.
  const report = await loadMyMoneyReport({ period: "week", now: NOW });
  assert.deepEqual([report.owedAtStart, report.owedAtEnd], [week.owedAtStart, week.owedAtEnd]);
  assert.equal(report.owedAtStart + report.summary.givenOnCredit, report.summary.collectedIn + report.summary.corrected + report.owedAtEnd);
});

test("period identity: an Undo just after midnight of a payment made just before it", async () => {
  const sale = await recordCreditSale({ name: "Ama Mensah", amountPesewas: 1000, now: at(8, 9) });
  const collection = await recordDebtCollection({ debtId: sale.debtId, parts: cash(300), now: at(8, 23, 11, 59, 58) });
  await undoDebtCollection({ collectionId: collection.collectionId, now: at(9, 0, 11, 0, 3) });
  const yesterday = await figures("day", new Date(2026, 11, 8, 12));
  const day = await figures("day");
  assertIdentity(yesterday, "yesterday");
  assertIdentity(day, "today");
  assert.equal(yesterday.paidBack, 0, "an undone payment counts as never made");
  assert.equal(day.owedAtStart, 1000);
});

// ---- item 1: one rule; old records keep their balances ------------------------------------------------------

test("Given on credit: the part not paid at the time, for a sale, an installment sale, an add-on and an Add to debt", async () => {
  const plain = await recordCreditSale({ name: "Ama Mensah", amountPesewas: 800, initialPaymentPesewas: 300, initialPaymentParts: cash(300), now: at(9, 9) });
  const plan = await recordCreditSale({ name: "Kofi Boateng", amountPesewas: 900, initialPaymentPesewas: 200, initialPaymentParts: cash(200), installmentPlan: installmentPlan(700, 200), now: at(9, 9, 11, 5) });
  await recordCreditSale({ customerId: plan.customerId, name: "Kofi Boateng", amountPesewas: 400, initialPaymentPesewas: 100, initialPaymentParts: cash(100), now: at(9, 9, 11, 10) });
  await recordManualDebt({ customerId: plain.customerId, name: "Ama Mensah", amountPesewas: 1000, initialPaymentPesewas: 250, paymentMethod: "cash", now: at(9, 10) });
  const rows = await getFinancialTransactions(getMoneyPeriodRange("day", NOW));
  const totals = summarizeFinancialTransactions(rows);
  assert.equal(totals.creditGiven, 500 + 700 + 300 + 750);
  assert.equal(totals.cashInflow, 300 + 200 + 100 + 250, "every paid part is Money in");
  assert.equal(totals.paidBack, 0, "no paid part is Paid back");
  // 24's rows and the wide On credit column follow the same rule.
  const feed = createPosTransactionRows(rows);
  const owedColumn = feed.reduce((sum, row) => sum + (row.kind === "adjustment" ? 0 : describeHomeTableRow(row).owedPesewas), 0);
  assert.equal(owedColumn, totals.creditGiven);
  assert.equal(feed.find((row) => row.kind === "debt_added").amountPesewas, 1000, "the Added to debt row still shows the amount added");
});

test("old records: an Add to debt payment saved before paymentKind gives the same figures and the same balances", async () => {
  await recordManualDebt({ name: "Yaw Asante", amountPesewas: 1000, initialPaymentPesewas: 400, paymentMethod: "momo", now: at(9, 9) });
  const records = await db.transactions.toArray();
  const income = records.find((record) => record.type === "income");
  assert.equal(income.paymentKind, PAID_WHEN_ADDED, "new records store the kind");
  const balanceBefore = await owedNow();
  const ownersNow = summarizeFinancialTransactions(records);
  const { paymentKind: _kind, ...legacyIncome } = income;
  await db.transactions.put(legacyIncome);
  const legacy = summarizeFinancialTransactions(await db.transactions.toArray());
  assert.deepEqual(legacy, ownersNow);
  assert.deepEqual([legacy.creditGiven, legacy.paidBack, legacy.momoReceived], [600, 0, 400]);
  assert.equal((await figures("day")).owedAtEnd, balanceBefore, "the owed balance does not change");
});

test("a payment larger than the amount added: the extra pays older debt and is Paid back", async () => {
  const first = await recordCreditSale({ name: "Ama Mensah", amountPesewas: 500, now: at(8, 9) });
  await recordManualDebt({ customerId: first.customerId, name: "Ama Mensah", amountPesewas: 300, initialPaymentPesewas: 700, paymentMethod: "cash", now: at(9, 9) });
  const day = await figures("day");
  assert.deepEqual([day.creditGiven, day.paidWhenAdded, day.paidBack, day.cashInflow, day.owedAtStart, day.owedAtEnd], [0, 300, 400, 700, 500, 100]);
  assertIdentity(day, "day");
});

// ---- item 2: Corrected -------------------------------------------------------------------------------------

test("a correction lowers Estimated profit in the period it is made, not in the period of the sale", async () => {
  const sale = await recordCreditSale({ name: "Efua Owusu", amountPesewas: 500, now: at(30, 10, 10) });
  await correct(sale.debtId, 300, at(9, 11));
  const profitOf = async (period, now) => summarizeMyMoney(await getFinancialTransactions(getMoneyPeriodRange(period, now)));
  assert.equal((await profitOf("month", new Date(2026, 10, 15))).profit, 500, "November keeps the sale");
  const today = await profitOf("day", NOW);
  assert.deepEqual([today.corrected, today.profit, today.moneyIn], [200, -200, 0]);
  // To zero, for any reason: the whole balance is Corrected.
  await correct(sale.debtId, 0, at(9, 12));
  assert.equal((await profitOf("day", NOW)).corrected, 500);
});

test("a correction never raises a balance, so there is no upward Corrected", async () => {
  const sale = await recordCreditSale({ name: "Ama Mensah", amountPesewas: 500, now: at(9, 9) });
  await assert.rejects(correct(sale.debtId, 900, at(9, 10)), /cannot increase/);
});

// ---- item 3: Paid back by record kind ----------------------------------------------------------------------

test("Paid back is recognised by the record kind, never by the note; only old records fall back to the note", () => {
  const income = (fields) => ({ id: fields.id, type: "income", amountPesewas: 100, payment_method: "cash", createdAt: 1, ...fields });
  const collection = income({ id: "c", collectionId: "k", collectionType: "debt_collection", note: "Sika a wɔde tua ɛka" });
  const addedPart = income({ id: "a", debtId: "d", paymentKind: PAID_WHEN_ADDED, note: "Debt payment from Ama" });
  const legacy = income({ id: "l", note: "Debt payment from Ama" });
  const otherKind = income({ id: "o", collectionType: "something_else", note: "Debt payment from Ama" });
  assert.equal(isDebtPaymentRecord(collection), true, "a stored collection type, whatever the note says");
  assert.equal(isDebtPaymentRecord({ id: "p", type: "debt_payment", amountPesewas: 100 }), true);
  assert.equal(isDebtPaymentRecord(addedPart), false, "the part paid at an Add to debt");
  assert.equal(isDebtPaymentRecord(legacy), true, "a record from before the stored type");
  assert.equal(isDebtPaymentRecord(otherKind), false, "a stored type that is not a collection: the note is not read");
  const totals = summarizeFinancialTransactions([collection, addedPart, legacy, otherKind]);
  assert.equal(totals.paidBack, 200);
  assert.equal(createPosTransactionRows([collection]).at(0).kind, "payment");
});
