import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCreditSale, recordDebtCollection, undoDebtCollection } from "../src/db/debts.js";
import { correctDebtBalance, recomputeDebtCache, recordManualDebt } from "../src/db/debtLedger.js";
import { buildBackup, importDatabaseFromJson } from "../src/utils/backup.js";
import { checkLedgerConsistency } from "../src/utils/consistency.js";
import { deriveBalances } from "../src/utils/derivedBalances.js";

// Data model 1D, step 1 (target-data-model.md section 5): what a person owes is the sum of the
// signedAmountPesewas on their records. customers.totalDebtPesewas and each debt's balance, status and
// plan counts are caches, written only by recomputeDebtCache, and never move updatedAt.

const file = (backup) => ({ text: async () => JSON.stringify(backup) });
const plan = (balance, each) => ({ isInstallmentPlan: true, installmentAmount: each, frequency: "weekly", nextDueDate: "2099-01-05", installmentsRemaining: Math.ceil(balance / each) });

beforeEach(async () => {
  await Promise.all(["debts", "customers", "transactions", "payments", "settings", "signatures"].map((name) => db.table(name).clear()));
});
after(async () => {
  db.close();
  await db.delete();
});

// The derived sums for one person, straight from their records.
async function derivedFor(customerId) {
  return deriveBalances({
    transactions: await db.transactions.where("customerId").equals(customerId).toArray(),
    payments: await db.payments.where("customerId").equals(customerId).toArray()
  });
}

// Every cache of this person equals the derived sum, and the consistency check agrees.
async function assertCachesMatch(customerId, expectedTotal) {
  const derived = await derivedFor(customerId);
  const customer = await db.customers.get(customerId);
  assert.equal(derived.totalPesewas, expectedTotal, "derived total");
  assert.equal(customer.totalDebtPesewas, expectedTotal, "the person's cache");
  for (const debt of await db.debts.where("customerId").equals(customerId).toArray()) {
    const balance = derived.byDebt.get(debt.id) ?? 0;
    assert.equal(debt.amountPesewas, balance, `debt ${debt.id} balance`);
    assert.equal(debt.total_owed, balance);
    assert.equal(debt.status, balance > 0 ? "unpaid" : "paid");
  }
  const report = await checkLedgerConsistency();
  assert.deepEqual(report.issues.filter((issue) => /balance|status|signed/.test(issue.code)), []);
}

const envelope = async (customerId) => ({
  customer: (await db.customers.get(customerId)).updatedAt,
  debts: (await db.debts.where("customerId").equals(customerId).toArray()).map((debt) => [debt.id, debt.updatedAt]).sort()
});

test("every record that changes what a person owes carries signedAmountPesewas", async () => {
  const sale = await recordCreditSale({ name: "Ama", amountPesewas: 8000, initialPaymentPesewas: 3000, now: 1000 });
  const records = await db.transactions.toArray();
  const credit = records.find((record) => record.id === sale.transactionId);
  assert.equal(credit.signedAmountPesewas, 5000, "the Owe part only");
  const saleTimeRows = (await db.payments.toArray()).filter((row) => row.transactionId === sale.transactionId);
  assert.ok(saleTimeRows.length > 0);
  for (const row of saleTimeRows) assert.equal(row.signedAmountPesewas, undefined, "money paid at the sale is part of the sale");

  const collection = await recordDebtCollection({ debtId: sale.debtId, parts: [{ paymentMethod: "cash", amountPesewas: 1000 }], now: 2000 });
  const [paymentRow] = (await db.payments.toArray()).filter((row) => row.collectionId === collection.collectionId);
  assert.equal(paymentRow.signedAmountPesewas, -1000);

  await undoDebtCollection({ collectionId: collection.collectionId, now: 3000 });
  const reversal = (await db.transactions.toArray()).find((record) => record.type === "income_reversal");
  assert.equal(reversal.signedAmountPesewas, 1000, "the opposite sign");
  assert.equal(reversal.reversalOf, paymentRow.id);
  assert.ok(await db.payments.get(paymentRow.id), "nothing is deleted");

  const current = await db.debts.get(sale.debtId);
  const { adjustment } = await correctDebtBalance({ debtId: sale.debtId, expectedUpdatedAt: current.updatedAt, newBalancePesewas: 4200, reasonCode: "wrong_amount", now: 4000 });
  assert.deepEqual([adjustment.signedAmountPesewas, adjustment.intendedBalancePesewas], [-800, 4200]);

  const { event } = await recordManualDebt({ customerId: sale.customerId, name: "Ama", amountPesewas: 700, now: 5000 });
  assert.equal(event.signedAmountPesewas, 700);
  await assertCachesMatch(sale.customerId, 4900);
});

test("after a sale, a collection, an undo and a correction the caches equal the derived sum; updatedAt stays on cache-only writes", async () => {
  const sale = await recordCreditSale({ name: "Ama", amountPesewas: 10000, installmentPlan: plan(10000, 2500), now: 1000 });
  await assertCachesMatch(sale.customerId, 10000);
  const start = await envelope(sale.customerId);

  const collection = await recordDebtCollection({ debtId: sale.debtId, parts: [{ paymentMethod: "cash", amountPesewas: 3000 }], now: 2000 });
  await assertCachesMatch(sale.customerId, 7000);
  const planDebt = await db.debts.get(sale.debtId);
  assert.deepEqual([planDebt.installmentsRemaining, planDebt.totalInstallments], [3, 4], "7000 ÷ 2500 up; 3000 paid ÷ 2500 down + 3");
  assert.deepEqual(await envelope(sale.customerId), start, "a collection is a cache write");

  await undoDebtCollection({ collectionId: collection.collectionId, now: 3000 });
  await assertCachesMatch(sale.customerId, 10000);
  assert.deepEqual(await envelope(sale.customerId), start, "an undo is a cache write");

  const current = await db.debts.get(sale.debtId);
  await correctDebtBalance({ debtId: sale.debtId, expectedUpdatedAt: current.updatedAt, newBalancePesewas: 6000, reasonCode: "returned_goods", now: 4000 });
  await assertCachesMatch(sale.customerId, 6000);
  assert.equal((await db.customers.get(sale.customerId)).updatedAt, start.customer, "a correction edits the debt, not the person");
  assert.equal((await db.debts.get(sale.debtId)).updatedAt, 4000, "a correction is an edit of the debt");

  // Recomputing again changes nothing (no write, no updatedAt).
  const before = await db.debts.get(sale.debtId);
  await recomputeDebtCache(sale.customerId);
  assert.deepEqual(await db.debts.get(sale.debtId), before);
});

test("a correction to zero and a payment in full both settle the debt from the sum", async () => {
  const one = await recordManualDebt({ name: "Ama", amountPesewas: 5000, now: 1000 });
  await correctDebtBalance({ debtId: one.debt.id, expectedUpdatedAt: one.debt.updatedAt, newBalancePesewas: 0, reasonCode: "debt_forgiven", now: 2000 });
  await assertCachesMatch(one.customer.id, 0);
  const two = await recordManualDebt({ name: "Kofi", amountPesewas: 5000, now: 1000 });
  await recordDebtCollection({ debtId: two.debt.id, parts: [{ paymentMethod: "momo", amountPesewas: 5000 }], now: 2000 });
  await assertCachesMatch(two.customer.id, 0);
  assert.equal((await db.debts.get(two.debt.id)).status, "paid");
});

test("two people stay independent, even with the same name", async () => {
  const ama = await recordCreditSale({ name: "Ama", amountPesewas: 6000, now: 1000 });
  const otherAma = await recordCreditSale({ name: "Ama", amountPesewas: 2000, now: 1100 });
  assert.notEqual(ama.customerId, otherAma.customerId);
  const otherBefore = await envelope(otherAma.customerId);
  await recordDebtCollection({ debtId: ama.debtId, parts: [{ paymentMethod: "cash", amountPesewas: 2500 }], now: 2000 });
  await recordManualDebt({ customerId: ama.customerId, name: "Ama", amountPesewas: 400, now: 3000 });
  await assertCachesMatch(ama.customerId, 3900);
  await assertCachesMatch(otherAma.customerId, 2000);
  assert.deepEqual(await envelope(otherAma.customerId), otherBefore, "the other person was never written");
});

test("restore works the caches out from the events, never from the file, and keeps updatedAt", async () => {
  const sale = await recordCreditSale({ name: "Ama", amountPesewas: 9000, now: 1000 });
  await recordDebtCollection({ debtId: sale.debtId, parts: [{ paymentMethod: "cash", amountPesewas: 4000 }], now: 2000 });
  const backup = await buildBackup();
  const start = await envelope(sale.customerId);
  // The file's caches are wrong: they are ignored.
  backup.data.customers[0].totalDebtPesewas = 123;
  backup.data.debts[0] = { ...backup.data.debts[0], amountPesewas: 1, total_owed: 1, status: "paid" };
  await Promise.all(["debts", "customers", "transactions", "payments"].map((name) => db.table(name).clear()));
  await importDatabaseFromJson(file(backup));
  await assertCachesMatch(sale.customerId, 5000);
  assert.deepEqual(await envelope(sale.customerId), start, "a restore is a cache write");
});

test("records are never edited: the sale, the payment and the reversal stay as written", async () => {
  const sale = await recordCreditSale({ name: "Ama", amountPesewas: 5000, now: 1000 });
  const saleRecord = await db.transactions.get(sale.transactionId);
  const collection = await recordDebtCollection({ debtId: sale.debtId, parts: [{ paymentMethod: "cash", amountPesewas: 1000 }], now: 2000 });
  const rows = await db.payments.toArray();
  await undoDebtCollection({ collectionId: collection.collectionId, now: 3000 });
  assert.deepEqual(await db.transactions.get(sale.transactionId), saleRecord);
  assert.deepEqual(await db.payments.toArray(), rows);
});
