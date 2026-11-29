import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { writeCache } from "../src/db/envelope.js";
import { recordCreditSale, recordDebtCollection, undoDebtCollection } from "../src/db/debts.js";
import { correctDebtBalance, recomputeDebtCache } from "../src/db/debtLedger.js";
import { BACKUP_FORMAT_VERSION, importDatabaseFromJson } from "../src/utils/backup.js";
import { TEST_SHOP, useTestShop } from "./helpers/backupShop.js";
import { debt, openingCredit, person } from "./helpers/builders.js";

// Data model 1C step 4 (target-data-model.md section 5): a write that only works a cache out again
// (customers.totalDebtPesewas, a debt's balance and status after a collection, an undo or a restore)
// never changes updatedAt. A real edit (a correction, a credit added) does.

after(async () => { db.close(); await db.delete(); });
beforeEach(async () => {
  await useTestShop();
  await Promise.all(["transactions", "payments", "debts", "customers", "products", "suppliers", "settings", "reminders"].map((name) => db.table(name).clear()));
});

const file = (data) => ({ text: async () => JSON.stringify({
  app: "StoreKeeper Light",
  formatVersion: BACKUP_FORMAT_VERSION,
  shop: TEST_SHOP,
  exportedAt: "2026-11-29T00:00:00.000Z",
  data: { transactions: [], customers: [], debts: [], products: [], payments: [], suppliers: [], ...data }
}) });

test("a restore leaves every customer's updatedAt as in the file (the total owed is still worked out again)", async () => {
  const ama = person({ name: "Ama", totalDebtPesewas: 999_999, createdAt: 100, updatedAt: 111 });
  const kofi = person({ name: "Kofi", totalDebtPesewas: 0, createdAt: 100, updatedAt: 222 });
  const esi = person({ name: "Esi", totalDebtPesewas: 0, createdAt: 100, updatedAt: 333 });
  const debts = [debt({ amountPesewas: 3000, updatedAt: 50 }, ama), debt({ amountPesewas: 1200, updatedAt: 60 }, kofi)];
  await importDatabaseFromJson(file({
    customers: [ama, kofi, esi],
    debts,
    transactions: debts.map((item) => openingCredit(item))
  }));
  const stored = Object.fromEntries((await db.customers.toArray()).map((row) => [row.name, row]));
  assert.deepEqual(
    Object.fromEntries(Object.entries(stored).map(([name, row]) => [name, [row.totalDebtPesewas, row.updatedAt]])),
    { Ama: [3000, 111], Kofi: [1200, 222], Esi: [0, 333] }
  );
  assert.deepEqual((await db.debts.toArray()).map((row) => row.updatedAt).sort(), [50, 60]);
});

test("a collection changes the customer's cache but not its updatedAt, nor the debt's", async () => {
  const sale = await recordCreditSale({ name: "Ama", amountPesewas: 5000, now: 1_000 });
  const before = await db.customers.get(sale.customerId);
  const debtBefore = await db.debts.get(sale.debtId);
  assert.equal(before.totalDebtPesewas, 5000);

  const collection = await recordDebtCollection({ debtId: sale.debtId, parts: [{ paymentMethod: "cash", amountPesewas: 2000 }], now: 2_000 });
  const afterCollect = await db.customers.get(sale.customerId);
  assert.equal(afterCollect.totalDebtPesewas, 3000, "the cache follows the payment");
  assert.equal(afterCollect.updatedAt, before.updatedAt, "the person was not edited");
  const debtAfter = await db.debts.get(sale.debtId);
  assert.equal(debtAfter.amountPesewas, 3000);
  assert.equal(debtAfter.updatedAt, debtBefore.updatedAt, "a payment is not an edit of the debt");

  await undoDebtCollection({ collectionId: collection.collectionId, now: 2_500 });
  assert.equal((await db.customers.get(sale.customerId)).totalDebtPesewas, 5000);
  assert.equal((await db.customers.get(sale.customerId)).updatedAt, before.updatedAt, "undo is a cache write too");
  assert.equal((await db.debts.get(sale.debtId)).updatedAt, debtBefore.updatedAt);
});

test("a correction is an edit of the debt: its updatedAt moves; the person's stays", async () => {
  const sale = await recordCreditSale({ name: "Ama", amountPesewas: 5000, now: 1_000 });
  const before = await db.customers.get(sale.customerId);
  const saved = await db.debts.get(sale.debtId);
  await correctDebtBalance({ debtId: saved.id, expectedUpdatedAt: saved.updatedAt, newBalancePesewas: 4000, reasonCode: "wrong_amount", now: 3_000 });
  assert.equal((await db.debts.get(saved.id)).updatedAt, 3_000);
  const customer = await db.customers.get(sale.customerId);
  assert.equal(customer.totalDebtPesewas, 4000);
  assert.equal(customer.updatedAt, before.updatedAt);
});

test("a credit added to an open debt is an edit: the debt's updatedAt moves", async () => {
  const first = await recordCreditSale({ name: "Ama", amountPesewas: 5000, now: 1_000 });
  await recordCreditSale({ customerId: first.customerId, name: "Ama", amountPesewas: 1000, now: 4_000 });
  const saved = await db.debts.get(first.debtId);
  assert.equal(saved.amountPesewas, 6000);
  assert.equal(saved.updatedAt, 4_000);
});

test("recalculating a person's total is a cache write; writeCache refuses envelope fields", async () => {
  const ama = person({ name: "Ama", totalDebtPesewas: 1, updatedAt: 77 });
  await db.customers.add(ama);
  const owed = debt({ amountPesewas: 2500 }, ama);
  await db.debts.add(owed);
  await db.transactions.add(openingCredit(owed));
  const result = await recomputeDebtCache(ama.id);
  assert.equal(result.customer.totalDebtPesewas, 2500);
  assert.deepEqual([(await db.customers.get(ama.id)).totalDebtPesewas, (await db.customers.get(ama.id)).updatedAt], [2500, 77]);
  assert.throws(() => writeCache(db.customers, ama.id, { totalDebtPesewas: 1, updatedAt: 99 }), /cannot change updatedAt/);
  assert.throws(() => writeCache(db.debts, "x", { status: "paid", deletedAt: 1 }), /cannot change deletedAt/);
});
