import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { addEvent, addThing } from "../src/db/envelope.js";
import { recordCreditSale, recordDebtCollection, undoDebtCollection } from "../src/db/debts.js";
import { correctDebtBalance, recordManualDebt, updateCustomerProfile } from "../src/db/debtLedger.js";
import { recordCashSale } from "../src/db/sales.js";
import { recordReminderSent } from "../src/db/reminders.js";
import { groupUnpaidDebts, loadAllUnpaidDebts, loadUnpaidDebtPage, matchesOwedSearch } from "../src/pos/owed.js";
import { getUrgentCustomerDebts, summarizeOwedPeople } from "../src/pos/money.js";
import { loadKnownCustomers } from "../src/pos/duplicatePerson.js";
import { loadCustomerHistory } from "../src/utils/loadCustomerDebtHistory.js";
import { checkLedgerConsistency } from "../src/utils/consistency.js";

// Data model 1C: a person is found by id only. Two people may share a name: separate ids, debts and
// balances; nothing ever merges them by name. Names on records are display copies.

after(async () => { db.close(); await db.delete(); });
beforeEach(async () => {
  await Promise.all(["transactions", "payments", "debts", "customers", "reminders"].map((name) => db.table(name).clear()));
});

const DAY = 86_400_000;
const T0 = Date.now() - 10 * DAY;

// Two people both called Ama: each made by a sale for a new person (no customerId).
async function twoAmas() {
  const first = await recordCreditSale({ name: "Ama", phone: "0241111111", amountPesewas: 5000, now: T0 });
  const second = await recordCreditSale({ name: "Ama", phone: "0242222222", amountPesewas: 3000, now: T0 + 1 });
  return { first, second };
}

async function stateOf(customerId) {
  const customer = await db.customers.get(customerId);
  const debts = await db.debts.where("customerId").equals(customerId).toArray();
  const transactions = await db.transactions.where("customerId").equals(customerId).toArray();
  const payments = await db.payments.where("customerId").equals(customerId).toArray();
  return { customer, debts, transactions, payments };
}

test("two people named Ama are two people: separate ids, debts and balances", async () => {
  const { first, second } = await twoAmas();
  assert.notEqual(first.customerId, second.customerId);
  assert.notEqual(first.debtId, second.debtId);
  assert.equal(await db.customers.count(), 2);
  assert.equal((await db.customers.get(first.customerId)).totalDebtPesewas, 5000);
  assert.equal((await db.customers.get(second.customerId)).totalDebtPesewas, 3000);
  assert.equal((await checkLedgerConsistency()).ok, true);
});

test("a credit sale, a collection, a correction and an undo on one Ama never change the other", async () => {
  const { first, second } = await twoAmas();
  const untouched = await stateOf(second.customerId);

  // A second sale to the first Ama (picked by id) adds to her debt only.
  await recordCreditSale({ customerId: first.customerId, name: "Ama", amountPesewas: 2000, now: T0 + 2 * DAY });
  assert.equal((await db.debts.get(first.debtId)).amountPesewas, 7000);

  const collection = await recordDebtCollection({ debtId: first.debtId, parts: [{ paymentMethod: "cash", amountPesewas: 1000 }], now: Date.now() });
  assert.equal((await db.customers.get(first.customerId)).totalDebtPesewas, 6000);
  await undoDebtCollection({ collectionId: collection.collectionId, now: Date.now() + 1000 });
  assert.equal((await db.customers.get(first.customerId)).totalDebtPesewas, 7000);

  const saved = await db.debts.get(first.debtId);
  await correctDebtBalance({ debtId: first.debtId, expectedUpdatedAt: saved.updatedAt, newBalancePesewas: 4000, reasonCode: "wrong_amount", now: Date.now() + 2000 });
  assert.equal((await db.customers.get(first.customerId)).totalDebtPesewas, 4000);

  // Add to debt (53) for the first Ama by id: still her debt.
  await recordManualDebt({ customerId: first.customerId, name: "Ama", amountPesewas: 500, now: Date.now() + 3000 });
  assert.equal((await db.customers.get(first.customerId)).totalDebtPesewas, 4500);

  assert.deepEqual(await stateOf(second.customerId), untouched, "the other Ama is exactly as she was");
  const history = await loadCustomerHistory(second.customerId);
  assert.equal(history.currentBalancePesewas, 3000);
  assert.equal(history.events.length, 1, "only her own sale is in her history");
  assert.equal((await checkLedgerConsistency()).ok, true);
});

test("the Owed list, Home, search and 17's people show both Amas with the right amounts", async () => {
  const { first, second } = await twoAmas();
  const customers = await db.customers.toArray();

  const page = await loadUnpaidDebtPage();
  const rows = groupUnpaidDebts(page.debts, customers);
  assert.deepEqual(rows.map((row) => [row.customerId, row.customerName, row.balancePesewas]), [
    [first.customerId, "Ama", 5000],
    [second.customerId, "Ama", 3000]
  ]);
  assert.deepEqual(rows.map((row) => row.phone), ["0241111111", "0242222222"]);

  const found = groupUnpaidDebts(await loadAllUnpaidDebts(), customers).filter((row) => matchesOwedSearch(row, "ama"));
  assert.equal(found.length, 2, "search finds both");

  const debts = await db.debts.toArray();
  assert.deepEqual(summarizeOwedPeople(debts), { people: 2, late: 0 });
  assert.deepEqual(getUrgentCustomerDebts(debts).map((item) => [item.customerId, item.amountPesewas]).sort((a, b) => b[1] - a[1]), [
    [first.customerId, 5000],
    [second.customerId, 3000]
  ]);

  const known = await loadKnownCustomers();
  assert.deepEqual(known.map((p) => [p.id, p.totalDebtPesewas]).sort((a, b) => b[1] - a[1]), [
    [first.customerId, 5000],
    [second.customerId, 3000]
  ]);
});

test("a debt, a payment, a reminder or a transaction about a person without customerId throws", async () => {
  await assert.rejects(addThing(db.debts, { id: "d1", customerName: "Ama", status: "unpaid", amountPesewas: 100 }), /customerId/);
  await assert.rejects(addEvent(db.payments, { debtId: "d1", amountPesewas: 100, paymentMethod: "cash" }), /customerId/);
  for (const record of [
    { type: "manual_debt", debtId: "d1" },
    { type: "debt_adjustment", debtId: "d1" },
    { type: "income_reversal", debtId: "d1" },
    { type: "installment_sale", debtId: "d1" },
    { type: "sale", paymentType: "credit" },
    { type: "income", debtId: "d1" }
  ]) {
    await assert.rejects(addEvent(db.transactions, { ...record, amountPesewas: 100 }), /customerId/, record.type);
  }
  await assert.rejects(recordReminderSent({ customerName: "Ama" }), /person/);
  await assert.rejects(updateCustomerProfile({ name: "Ama" }), /customer is required/);
  assert.equal(await db.debts.count() + await db.payments.count() + await db.transactions.count() + await db.reminders.count(), 0);

  // A sale with nobody behind it needs no customerId, and nor does its reversal (no debtId).
  const cashSale = await recordCashSale({ amountPesewas: 500 });
  assert.equal(await db.transactions.count(), 1);
  await addEvent(db.transactions, { type: "income_reversal", reversalOfTransactionId: cashSale.id, reversalOf: cashSale.id, amountPesewas: 500 });
  assert.equal(await db.transactions.count(), 2);
});

test("a customerId that is not saved is an error, never a lookup by name", async () => {
  await recordCreditSale({ name: "Ama", amountPesewas: 1000, now: T0 });
  await assert.rejects(recordCreditSale({ customerId: "not-saved", name: "Ama", amountPesewas: 500 }), /could not be found/);
  await assert.rejects(recordManualDebt({ customerId: "not-saved", name: "Ama", amountPesewas: 500 }), /could not be found/);
  assert.equal(await db.customers.count(), 1);
  assert.equal((await db.debts.toArray())[0].amountPesewas, 1000);
});

test("a name edit changes the display copy on new records only; old records keep the name they had", async () => {
  const sale = await recordCreditSale({ name: "Ama", amountPesewas: 5000, now: T0 });
  await recordDebtCollection({ debtId: sale.debtId, parts: [{ paymentMethod: "cash", amountPesewas: 1000 }], now: T0 + DAY });
  const oldTransactionIds = new Set((await db.transactions.toArray()).map((row) => row.id));
  const oldPaymentIds = new Set((await db.payments.toArray()).map((row) => row.id));

  await updateCustomerProfile({ customerId: sale.customerId, name: "Ama Serwaa", now: T0 + 2 * DAY });
  await recordCreditSale({ customerId: sale.customerId, name: "Ama Serwaa", amountPesewas: 1000, now: T0 + 3 * DAY });
  await recordDebtCollection({ debtId: sale.debtId, parts: [{ paymentMethod: "cash", amountPesewas: 500 }], now: T0 + 4 * DAY });

  const transactions = await db.transactions.toArray();
  const payments = await db.payments.toArray();
  const nameOf = (row) => row.customer_name ?? row.customerName;
  assert.deepEqual([...new Set(transactions.filter((row) => oldTransactionIds.has(row.id)).map(nameOf))], ["Ama"], "old transactions keep Ama");
  assert.deepEqual([...new Set(payments.filter((row) => oldPaymentIds.has(row.id)).map(nameOf))], ["Ama"], "old payments keep Ama");
  assert.deepEqual([...new Set(transactions.filter((row) => !oldTransactionIds.has(row.id)).map(nameOf))], ["Ama Serwaa"], "new transactions use the new name");
  assert.deepEqual([...new Set(payments.filter((row) => !oldPaymentIds.has(row.id)).map(nameOf))], ["Ama Serwaa"], "new payments use the new name");
  // Every record is still hers, by id, whatever name it shows.
  assert.equal(transactions.every((row) => row.customerId === sale.customerId), true);
  assert.equal(await db.customers.count(), 1);
});
