import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCreditSale, recordDebtCollection } from "../src/db/debts.js";
import { buildCollectionReceiptMessage } from "../src/pos/collectionReceipt.js";

after(async () => {
  db.close();
  await db.delete();
});

test("the collection receipt’s Still owed is the person’s total across their open debts", async () => {
  const first = await recordCreditSale({ name: "Kofi Mensah", phone: "0241234567", amountPesewas: 5000, now: Date.now() - 2 * 86_400_000 });
  // A second open debt for the same person (as older or synced data can hold): a debt row and its signed record.
  const firstDebt = await db.debts.get(first.debtId);
  await db.debts.add({ ...firstDebt, id: "second-debt", amountPesewas: 3000, createdAt: Date.now() - 86_400_000 });
  await db.transactions.add({ id: "second-debt-record", customerId: first.customerId, debtId: "second-debt", type: "manual_debt", signedAmountPesewas: 3000, amountPesewas: 3000, createdAt: Date.now() - 86_400_000, updatedAt: Date.now() - 86_400_000 });
  const openBefore = (await db.debts.toArray()).filter((debt) => debt.status === "unpaid");
  assert.equal(openBefore.length, 2);
  const result = await recordDebtCollection({ debtId: first.debtId, parts: [{ paymentMethod: "cash", amountPesewas: 1000 }] });
  const customer = await db.customers.get(result.customerId);
  assert.equal(result.personOwedPesewas, customer.totalDebtPesewas);
  assert.equal(result.personOwedPesewas, 7000, "5000 + 3000 − 1000");
  assert.equal(result.remainingPesewas, 4000, "the paid debt’s own balance");
  const message = buildCollectionReceiptMessage(result, "Ama’s Store");
  assert.match(message, /\nStill owed: GH₵70\.00\n/);
});

test("with one open debt the person’s total is that debt’s balance", async () => {
  const { debtId } = await recordCreditSale({ name: "Esi Boateng", amountPesewas: 5000, now: Date.now() - 86_400_000 });
  const result = await recordDebtCollection({ debtId, parts: [{ paymentMethod: "cash", amountPesewas: 2000 }] });
  assert.equal(result.personOwedPesewas, 3000);
  assert.equal(result.remainingPesewas, 3000);
});
