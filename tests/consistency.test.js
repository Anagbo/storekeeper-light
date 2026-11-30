import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { checkLedgerConsistency } from "../src/utils/consistency.js";
import { debt, openingCredit, payment, person, sale } from "./helpers/builders.js";

// Data model 1D: every cache (a person's total, a debt's balance and status) is compared with the sum
// of the signed records it is derived from.

const tables = [db.transactions, db.debts, db.payments, db.customers, db.suppliers, db.signatures];

before(async () => {
  await db.open();
});

beforeEach(async () => {
  await Promise.all(tables.map((table) => table.clear()));
});

after(async () => {
  db.close();
  await db.delete();
});

const codes = (report) => report.issues.map((issue) => issue.code).sort();

test("consistency checker reports a clean ledger without changing records", async () => {
  await db.customers.add(person({ id: "customer-1", name: "Ama", totalDebtPesewas: 3000 }));
  const owed = debt({ id: "debt-1", customerId: "customer-1", customerName: "Ama", status: "unpaid", amountPesewas: 3000 });
  await db.debts.add(owed);
  await db.transactions.bulkAdd([
    openingCredit(owed),
    sale({ id: "sale-1", amountPesewas: 5000 })
  ]);
  const before = {
    customers: await db.customers.toArray(),
    debts: await db.debts.toArray(),
    transactions: await db.transactions.toArray()
  };

  const report = await checkLedgerConsistency();
  assert.equal(report.ok, true);
  assert.deepEqual(report.issues, []);
  assert.deepEqual(await db.customers.toArray(), before.customers);
  assert.deepEqual(await db.debts.toArray(), before.debts);
  assert.deepEqual(await db.transactions.toArray(), before.transactions);
});

test("consistency checker reports broken references and balances without auto-fixing", async () => {
  await db.customers.add(person({ id: "customer-1", name: "Ama", totalDebtPesewas: 1000 }));
  await db.debts.add(debt({ id: "debt-1", customerId: "missing-customer", customerName: "Ama", status: "unpaid", amountPesewas: 2000 }));
  // Parts that do not add up: GH₵9.00 cash + GH₵2.00 MoMo for a GH₵10.00 sale.
  await db.transactions.add(sale({ id: "bad-sale", amountPesewas: 1000, customerId: "missing-customer", debtId: "debt-1", cashReceivedPesewas: 900, momoReceivedPesewas: 200 }));

  const before = await db.debts.toArray();
  const report = await checkLedgerConsistency();
  assert.equal(report.ok, false);
  assert.ok(report.issues.some((issue) => issue.code === "missing_reference"));
  assert.ok(report.issues.some((issue) => issue.code === "customer_balance_mismatch"), "GH₵10.00 cached, no events");
  assert.ok(report.issues.some((issue) => issue.code === "split_payment_mismatch"));
  assert.ok(report.issues.some((issue) => issue.code === "debt_balance_mismatch"), "GH₵20.00 cached, no events");
  assert.deepEqual(await db.debts.toArray(), before);
});

test("a credit, a payment and a correction: the caches equal credit minus payment plus the delta", async () => {
  await db.customers.add(person({ id: "customer-1", name: "Ama", totalDebtPesewas: 1000 }));
  await db.debts.add(debt({ id: "debt-1", customerId: "customer-1", customerName: "Ama", status: "unpaid", amountPesewas: 1000 }));
  await db.transactions.bulkAdd([
    { id: "sale-1", type: "credit_sale", paymentType: "credit", amountPesewas: 2000, creditExtendedPesewas: 2000, signedAmountPesewas: 2000, debtId: "debt-1", customerId: "customer-1" },
    { id: "adjustment-1", type: "debt_adjustment", amountPesewas: 0, deltaPesewas: -500, signedAmountPesewas: -500, intendedBalancePesewas: 1000, debtId: "debt-1", customerId: "customer-1" }
  ]);
  await db.payments.add(payment({ id: "payment-1", debtId: "debt-1", customerId: "customer-1", amountPesewas: 500, signedAmountPesewas: -500 }));

  const report = await checkLedgerConsistency();
  assert.deepEqual(report.issues, []);
  assert.equal(report.ok, true);
});

test("money paid at a credit sale is part of the sale: its payment row carries no signed amount", async () => {
  await db.customers.add(person({ id: "customer-1", name: "Ama", totalDebtPesewas: 3000 }));
  await db.debts.add(debt({ id: "debt-1", customerId: "customer-1", customerName: "Ama", status: "unpaid", amountPesewas: 3000 }));
  await db.transactions.add({
    id: "sale-1",
    type: "installment_sale",
    paymentType: "credit",
    amountPesewas: 10000,
    creditSaleGrossPesewas: 10000,
    creditExtendedPesewas: 3000,
    signedAmountPesewas: 3000,
    installmentPaymentPesewas: 7000,
    debtId: "debt-1",
    customerId: "customer-1",
    cashReceivedPesewas: 7000,
    momoReceivedPesewas: 0
  });
  await db.payments.add(payment({ id: "initial-payment", debtId: "debt-1", customerId: "customer-1", amountPesewas: 7000, transactionId: "sale-1" }));

  const report = await checkLedgerConsistency();
  assert.deepEqual(report.issues, []);
});

test("two debts of one person: each debt is its own sum; the person is the sum of both", async () => {
  await db.customers.add(person({ id: "customer-1", name: "Ama", totalDebtPesewas: 9000 }));
  await db.debts.bulkAdd([
    debt({ id: "debt-1", customerId: "customer-1", customerName: "Ama", amountPesewas: 6000 }),
    debt({ id: "debt-2", customerId: "customer-1", customerName: "Ama", amountPesewas: 3000 })
  ]);
  await db.transactions.bulkAdd([
    { id: "sale-1", type: "credit_sale", paymentType: "credit", amountPesewas: 8000, creditExtendedPesewas: 8000, signedAmountPesewas: 8000, debtId: "debt-1", customerId: "customer-1" },
    { id: "sale-2", type: "credit_sale", paymentType: "credit", amountPesewas: 3000, creditExtendedPesewas: 3000, signedAmountPesewas: 3000, debtId: "debt-2", customerId: "customer-1" }
  ]);
  await db.payments.add(payment({ id: "payment-1", debtId: "debt-1", customerId: "customer-1", amountPesewas: 2000, signedAmountPesewas: -2000, collectionId: "c1" }));

  assert.deepEqual((await checkLedgerConsistency()).issues, []);

  // The person's total right, one debt wrong by the same amount the other is wrong the other way.
  await db.debts.update("debt-1", { amountPesewas: 5000 });
  await db.debts.update("debt-2", { amountPesewas: 4000 });
  const report = await checkLedgerConsistency();
  assert.deepEqual(codes(report), ["debt_balance_mismatch", "debt_balance_mismatch"]);
});

test("a debt paid down to zero must read paid; a record about a person without a signed amount is reported", async () => {
  await db.customers.add(person({ id: "customer-1", name: "Ama", totalDebtPesewas: 0 }));
  await db.debts.add(debt({ id: "debt-1", customerId: "customer-1", customerName: "Ama", status: "unpaid", amountPesewas: 0 }));
  await db.transactions.add({ id: "manual-1", type: "manual_debt", amountPesewas: 0, creditExtendedPesewas: 1000, signedAmountPesewas: 1000, debtId: "debt-1", customerId: "customer-1" });
  await db.payments.add(payment({ id: "payment-1", debtId: "debt-1", customerId: "customer-1", amountPesewas: 1000, signedAmountPesewas: -1000, collectionId: "c1" }));
  assert.deepEqual(codes(await checkLedgerConsistency()), ["debt_status_mismatch"]);

  await db.debts.update("debt-1", { status: "paid" });
  await db.payments.add(payment({ id: "payment-2", debtId: "debt-1", customerId: "customer-1", amountPesewas: 100, collectionId: "c2" }));
  assert.deepEqual(codes(await checkLedgerConsistency()), ["missing_signed_amount"]);
});

test("1H-1: a record that still carries a removed field is reported, a clean one is not", async () => {
  await db.customers.add(person({ id: "customer-1", name: "Ama", totalDebtPesewas: 3000 }));
  const owed = debt({ id: "debt-1", customerId: "customer-1", customerName: "Ama", status: "unpaid", amountPesewas: 3000 });
  await db.debts.add(owed);
  await db.transactions.bulkAdd([openingCredit(owed), sale({ id: "sale-1", amountPesewas: 5000 })]);
  assert.deepEqual((await checkLedgerConsistency()).issues, []);

  await db.debts.update("debt-1", { total_owed: 3000, last_reminder_date: null });
  await db.transactions.update("sale-1", { timestamp: 1 });
  await db.transactions.add(sale({ id: "sale-2", amountPesewas: 100, debtAfter: { amountPesewas: 0, created_at: 1 } }));
  const report = await checkLedgerConsistency();
  assert.deepEqual(codes(report), ["removed_field", "removed_field", "removed_field"]);
  assert.deepEqual(report.issues.map((issue) => issue.recordId).sort(), ["debt-1", "sale-1", "sale-2"]);
  assert.ok(report.issues.some((issue) => issue.message.includes("debtAfter.created_at")));
});