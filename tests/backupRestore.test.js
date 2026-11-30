import "fake-indexeddb/auto";
import { TEST_SHOP, useTestShop } from "./helpers/backupShop.js";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { appDb } from "../src/db/appDb.js";
import { readFileSync } from "node:fs";
import * as backupModule from "../src/utils/backup.js";
import { debt as debtRow, openingCredit, payment as paymentRow, person, sale as saleRow } from "./helpers/builders.js";

const { importDatabaseFromJson, validateBackupData } = backupModule;

after(async () => {
  db.close();
  await db.delete();
});

beforeEach(async () => {
  await useTestShop();
  await Promise.all(["transactions", "payments", "debts", "customers", "products", "suppliers", "settings"].map((name) => db.table(name).clear()));
});

const sale = saleRow({ id: "sale-1", amountPesewas: 1000, createdAt: 100 });
const debt = debtRow({ id: "debt-1", amountPesewas: 5000, createdAt: 100, updatedAt: 100 }, { id: "customer-1", name: "Ama" });
const payment = paymentRow({ id: "payment-1", amountPesewas: 2000, createdAt: 100, updatedAt: 100 }, debt);

function backupWith(data) {
  return {
    app: "StoreKeeper Light",
    formatVersion: backupModule.BACKUP_FORMAT_VERSION,
    shop: TEST_SHOP,
    exportedAt: "2026-11-09T00:00:00.000Z",
    data: { transactions: [], customers: [{ id: "customer-1" }], debts: [debt], products: [], payments: [], suppliers: [], ...data }
  };
}
function file(backup) {
  return { text: async () => JSON.stringify(backup) };
}

test("D4: restore never overwrites an existing sale, even with a newer updatedAt", async () => {
  await db.transactions.add(sale);
  await importDatabaseFromJson(file(backupWith({ transactions: [{ ...sale, amountPesewas: 99900, total_amount: 99900, cashReceivedPesewas: 99900, updatedAt: 999 }] })));
  assert.equal((await db.transactions.get("sale-1")).amountPesewas, 1000);
});

test("D4: restore never overwrites an existing payment row", async () => {
  await db.customers.add(person({ id: "customer-1" }));
  await db.debts.add(debt);
  await db.payments.add(payment);
  await importDatabaseFromJson(file(backupWith({ payments: [{ ...payment, amountPesewas: 4900, updatedAt: 999 }] })));
  assert.equal((await db.payments.get("payment-1")).amountPesewas, 2000);
});

test("D4: restore still adds ledger rows the device does not have", async () => {
  await importDatabaseFromJson(file(backupWith({ transactions: [sale], payments: [payment] })));
  assert.equal((await db.transactions.get("sale-1")).amountPesewas, 1000);
  assert.equal((await db.payments.get("payment-1")).amountPesewas, 2000);
});

test("D4: restore rejects invalid amounts and writes nothing", async () => {
  for (const bad of [10.5, -100, "1000", Number.MAX_SAFE_INTEGER + 2]) {
    await assert.rejects(
      importDatabaseFromJson(file(backupWith({ transactions: [{ ...sale, id: `bad-${String(bad)}`, amountPesewas: bad }] }))),
      /invalid amount/
    );
  }
  await assert.rejects(importDatabaseFromJson(file(backupWith({ payments: [{ ...payment, amountPesewas: 0 }] }))), /invalid amount/);
  await assert.rejects(importDatabaseFromJson(file(backupWith({ debts: [{ ...debt, amountPesewas: -1 }] }))), /invalid amount/);
  assert.equal(await db.transactions.count(), 0);
  assert.equal(await db.debts.count(), 0);
});

test("D4: restore rejects unknown transaction types, payment methods and debt statuses", () => {
  assert.throws(() => validateBackupData(backupWith({ transactions: [{ ...sale, type: "free_money" }] })), /unknown transaction type/);
  assert.throws(() => validateBackupData(backupWith({ payments: [{ ...payment, paymentMethod: "cheque" }] })), /unknown payment method/);
  assert.throws(() => validateBackupData(backupWith({ debts: [{ ...debt, status: "forgiven" }] })), /unknown debt status/);
});

test("D4: restore accepts every stored transaction type the app writes", () => {
  const types = ["sale", "cash_sale", "credit_sale", "installment_sale", "installment_addon", "income", "income_reversal", "debt_payment", "expense", "supplier_payment", "manual_debt", "debt_adjustment"];
  const transactions = types.map((type, index) => ({ id: `t-${index}`, type, amountPesewas: 0 }));
  assert.equal(validateBackupData(backupWith({ transactions })).transactions.length, types.length);
});

test("D4: restore records a local log entry with what was added and skipped", async () => {
  await appDb.settings.delete("backupRestoreLog"); // a device setting (1G-1): not cleared with the shop
  await db.transactions.add(sale);
  const result = await importDatabaseFromJson(file(backupWith({ transactions: [{ ...sale, updatedAt: 999 }, { ...sale, id: "sale-2" }] })));
  const log = JSON.parse((await appDb.settings.get("backupRestoreLog")).value);
  assert.equal(log.length, 1);
  assert.equal(log[0].skippedLedgerRows, 1);
  assert.equal(log[0].added.transactions, 1);
  assert.ok(Number.isFinite(Date.parse(log[0].restoredAt)));
  assert.equal(result.transactions, 2, "the returned counts keep their meaning: records in the backup");
});

test("D4 follow-up: restore returns how many saved rows were kept, and the message tells the merchant", async () => {
  assert.equal(typeof backupModule.describeRestoreResult, "function", "backup.js must export describeRestoreResult");
  await db.transactions.add(sale);
  await db.customers.add(person({ id: "customer-1" }));
  await db.debts.add(debt);
  await db.payments.add(payment);
  const result = await importDatabaseFromJson(file(backupWith({
    transactions: [{ ...sale, updatedAt: 999 }, { ...sale, id: "sale-2" }],
    payments: [payment]
  })));
  // sale-1, payment-1 and (Batch 6b) debt-1 were already on the phone.
  assert.equal(result.skippedLedgerRows, 3);
  // 2 transactions + 1 customer + 1 debt + 1 payment in the file.
  assert.equal(
    backupModule.describeRestoreResult(result),
    "Backup restored and merged (5 records). 3 saved sales, payments or debts were already on this phone and were kept as they are."
  );
  assert.equal(
    backupModule.describeRestoreResult({ ...result, skippedLedgerRows: 1 }),
    "Backup restored and merged (5 records). 1 saved sale, payment or debt was already on this phone and was kept as it is."
  );
  assert.equal(backupModule.describeRestoreResult({ ...result, skippedLedgerRows: 0 }), "Backup restored and merged (5 records).");
});

test("6b: restore never changes a stored debt balance, even with a newer updatedAt", async () => {
  await db.customers.add(person({ id: "customer-1", name: "Ama", nameLower: "ama", totalDebtPesewas: 5000 }));
  await db.debts.add(debt);
  // Data model 1D: the phone's balance comes from its events, never from the file's debt record.
  await db.transactions.add(openingCredit(debt));
  await importDatabaseFromJson(file(backupWith({
    debts: [{ ...debt, amountPesewas: 100, total_owed: 100, status: "paid", updatedAt: 999 }]
  })));
  const stored = await db.debts.get("debt-1");
  assert.equal(stored.amountPesewas, 5000);
  assert.equal(stored.status, "unpaid");
});

test("6b: restore still adds debts the phone does not have", async () => {
  const added = { ...debt, id: "debt-new", amountPesewas: 1200, total_owed: 1200 };
  await importDatabaseFromJson(file(backupWith({ debts: [added], transactions: [openingCredit(added)] })));
  assert.equal((await db.debts.get("debt-new")).amountPesewas, 1200);
});

test("6b: a customer's total owed is recalculated from debts, not taken from the backup; contact details still merge", async () => {
  await db.customers.add(person({ id: "customer-1", name: "Ama", nameLower: "ama", phone: "", totalDebtPesewas: 5000, updatedAt: 100 }));
  await db.debts.add(debt);
  await db.transactions.add(openingCredit(debt));
  await importDatabaseFromJson(file(backupWith({
    customers: [{ id: "customer-1", name: "Ama", nameLower: "ama", phone: "0241234567", totalDebtPesewas: 0, updatedAt: 999 }]
  })));
  const customer = await db.customers.get("customer-1");
  assert.equal(customer.totalDebtPesewas, 5000);
  assert.equal(customer.phone, "0241234567");
});

test("6b: a customer with no name in the backup does not break the restore", async () => {
  await importDatabaseFromJson(file(backupWith({
    customers: [{ id: "customer-1", totalDebtPesewas: 999999 }],
    debts: [{ ...debt, id: "debt-nameless", amountPesewas: 700, total_owed: 700 }],
    transactions: [openingCredit({ ...debt, id: "debt-nameless", amountPesewas: 700 })]
  })));
  assert.equal((await db.customers.get("customer-1")).totalDebtPesewas, 700);
});
