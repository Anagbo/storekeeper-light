import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { getMeta } from "../src/db/meta.js";
import { recordCashSale } from "../src/db/sales.js";
import { recordCreditSale, recordDebtCollection, undoDebtCollection } from "../src/db/debts.js";
import { correctDebtBalance, recordManualDebt, updateCustomerProfile } from "../src/db/debtLedger.js";
import { recordExpense, recordSupplierPayment } from "../src/db/suppliers.js";
import { recordReminderSent } from "../src/db/reminders.js";
import { upsertCustomer } from "../src/db/customers.js";
import { addStarterProducts, createProduct, removeProduct, updateProduct } from "../src/db/products.js";
import { signCreditEvent } from "../src/db/signatures.js";
import { recordStockIn, setTrackStock } from "../src/db/stock.js";
import { expectEnvelope } from "./helpers/envelope.js";

const ENVELOPE = ["id", "shopId", "deviceId", "actorId", "createdAt", "v", "deletedAt"];
const STROKES = [[[100, 200], [150, 260], [220, 300]], [[400, 400], [500, 450]]];

beforeEach(async () => {
  db.close();
  await Dexie.delete(db.name);
  await db.open();
});
after(() => db.close());

async function creditSale(extra = {}) {
  return recordCreditSale({ name: "Ama", amountPesewas: 1000, ...extra });
}

// One row per write function: what it writes, the table, and how to find the new record.
const CASES = [
  { name: "cash sale", table: "transactions", kind: "event", run: () => recordCashSale({ amountPesewas: 1500 }), find: (r) => r.type === "sale" },
  { name: "credit sale", table: "transactions", kind: "event", run: () => creditSale(), find: (r) => r.paymentType === "credit" },
  { name: "instalment sale", table: "transactions", kind: "event",
    run: () => creditSale({ name: "Esi", amountPesewas: 1000, installmentPlan: { isInstallmentPlan: true, installmentAmount: 200, frequency: "weekly", nextDueDate: "2099-01-01", installmentsRemaining: 5 } }),
    find: (r) => r.paymentType === "credit" },
  { name: "credit sale with a payment today (payment)", table: "payments", kind: "event", run: () => creditSale({ name: "Efua", initialPaymentPesewas: 300 }), find: () => true },
  { name: "debt collection (income)", table: "transactions", kind: "event",
    run: async () => { const { debtId } = await creditSale(); await recordDebtCollection({ debtId, parts: [{ paymentMethod: "cash", amountPesewas: 400 }] }); },
    find: (r) => r.type === "income" },
  { name: "manual debt", table: "transactions", kind: "event", run: () => recordManualDebt({ name: "Yaw", amountPesewas: 5000 }), find: (r) => r.type === "manual_debt" },
  { name: "debt adjustment", table: "transactions", kind: "event",
    run: async () => {
      const { debt } = await recordManualDebt({ name: "Kofi", amountPesewas: 5000 });
      await correctDebtBalance({ debtId: debt.id, expectedUpdatedAt: debt.updatedAt, newBalancePesewas: 3000, reasonCode: "wrong_amount" });
    },
    find: (r) => r.type === "debt_adjustment" },
  { name: "income reversal", table: "transactions", kind: "event",
    run: async () => {
      const { debtId } = await creditSale();
      const collection = await recordDebtCollection({ debtId, parts: [{ paymentMethod: "cash", amountPesewas: 400 }] });
      await undoDebtCollection({ collectionId: collection.collectionId, now: Date.now() + 1000 });
    },
    find: (r) => r.type === "income_reversal" },
  { name: "expense", table: "transactions", kind: "event", run: () => recordExpense({ amountPesewas: 800, paidAmountPesewas: 800, category: "stock", paidWith: "cash" }), find: (r) => r.type === "expense" },
  { name: "supplier payment", table: "transactions", kind: "event",
    run: async () => {
      await recordExpense({ amountPesewas: 800, paidAmountPesewas: 0, category: "stock", newSupplier: { name: "Market" }, payBy: "2099-01-01" });
      const [supplier] = await db.suppliers.toArray();
      await recordSupplierPayment({ supplierId: supplier.id, amountPesewas: 300, paidWith: "cash" });
    },
    find: (r) => r.type === "supplier_payment" },
  { name: "payment", table: "payments", kind: "event",
    run: async () => { const { debtId } = await creditSale(); await recordDebtCollection({ debtId, parts: [{ paymentMethod: "cash", amountPesewas: 400 }] }); },
    find: () => true },
  { name: "reminder", table: "reminders", kind: "event", run: async () => { const { customerId } = await creditSale(); await recordReminderSent({ customerId, customerName: "Ama" }); }, find: () => true },
  { name: "signature", table: "signatures", kind: "event",
    run: async () => {
      const { transactionId } = await creditSale({ name: "Abena", amountPesewas: 6000 });
      await signCreditEvent({ transactionId, strokes: STROKES });
    },
    find: () => true },
  { name: "stock in", table: "stockEvents", kind: "event",
    run: async () => {
      const rice = await createProduct({ name: "Rice", price: "9" });
      await setTrackStock(rice.id, true);
      await recordStockIn({ productId: rice.id, quantityMilli: 2000 });
    },
    find: () => true },
  { name: "product", table: "products", kind: "thing", run: () => createProduct({ name: "Milo", price: "12.50" }), find: () => true },
  { name: "starter products", table: "products", kind: "thing", run: () => addStarterProducts(["Bread"]), find: () => true },
  { name: "customer", table: "customers", kind: "thing", run: () => upsertCustomer({ name: "Ama" }), find: () => true },
  { name: "debt (credit sale)", table: "debts", kind: "thing", run: () => creditSale(), find: () => true },
  { name: "debt (manual debt)", table: "debts", kind: "thing", run: () => recordManualDebt({ name: "Yaw", amountPesewas: 5000 }), find: () => true },
  { name: "supplier", table: "suppliers", kind: "thing",
    run: () => recordExpense({ amountPesewas: 800, paidAmountPesewas: 0, category: "stock", newSupplier: { name: "Market" }, payBy: "2099-01-01" }),
    find: () => true }
];

for (const { name, table, kind, run, find } of CASES) {
  test(`envelope: ${name} (${table}) is stored with every ${kind} envelope field`, async () => {
    const meta = await getMeta();
    await run();
    const records = (await db.table(table).toArray()).filter(find);
    assert.ok(records.length > 0, `${name} wrote a ${table} record`);
    for (const record of records) expectEnvelope(record, meta, kind, `${name} ${record.type ?? table}`);
  });
}

test("envelope: every record in every event and thing table is stamped after a full day of writes", async () => {
  const meta = await getMeta();
  for (const { run } of CASES) await run();
  // Data model 1C: debts are things too. Not stamped: settings, draft sales.
  for (const [table, kind] of [["transactions", "event"], ["payments", "event"], ["reminders", "event"], ["signatures", "event"], ["stockEvents", "event"], ["products", "thing"], ["customers", "thing"], ["suppliers", "thing"], ["debts", "thing"]]) {
    for (const record of await db.table(table).toArray()) expectEnvelope(record, meta, kind, `${table} ${record.id}`);
  }
});

function envelopeOf(record) {
  return Object.fromEntries(ENVELOPE.map((field) => [field, record[field]]));
}

async function nextMs(after) {
  while (Date.now() <= after) await new Promise((resolve) => setTimeout(resolve, 1));
}

test("envelope: an update to a thing changes updatedAt only (products, customers)", async () => {
  const saved = await createProduct({ name: "Milo", price: "12.50" });
  await nextMs(saved.updatedAt);
  const edited = await updateProduct(saved.id, { name: "Milo tin", price: "13" });
  assert.deepEqual(envelopeOf(edited), envelopeOf(saved));
  assert.ok(edited.updatedAt > saved.updatedAt);
  await nextMs(edited.updatedAt);
  await removeProduct(saved.id);
  const removed = await db.products.get(saved.id);
  // 1H-1: removing sets the tombstone (deletedAt); the rest of the envelope stays.
  assert.deepEqual({ ...envelopeOf(removed), deletedAt: null }, envelopeOf(saved));
  assert.ok(Number.isSafeInteger(removed.deletedAt));
  assert.ok(removed.updatedAt > edited.updatedAt);

  const ama = await upsertCustomer({ name: "Ama", now: 100 });
  await upsertCustomer({ customerId: ama.id, phone: "0241234567", now: 200 });
  const updated = await db.customers.get(ama.id);
  assert.deepEqual(envelopeOf(updated), envelopeOf(ama));
  assert.equal(updated.updatedAt, 200);
  await updateCustomerProfile({ customerId: ama.id, name: "Ama Mensah", now: 300 });
  const renamed = await db.customers.get(ama.id);
  assert.deepEqual(envelopeOf(renamed), envelopeOf(ama));
  assert.equal(renamed.updatedAt, 300);
});

test("envelope: a signature is an event record of its own; the credit event is not changed", async () => {
  const meta = await getMeta();
  await creditSale({ amountPesewas: 6000 });
  const credit = (await db.transactions.toArray()).find((r) => r.paymentType === "credit");
  await signCreditEvent({ transactionId: credit.id, strokes: STROKES });
  assert.deepEqual(await db.transactions.get(credit.id), credit);
  const [signature] = await db.signatures.toArray();
  expectEnvelope(signature, meta, "event", "signature");
  assert.equal(signature.customerId, credit.customerId);
});

test("envelope: a value already set is never overwritten (a given actor on a correction)", async () => {
  const { debt } = await recordManualDebt({ name: "Kofi", amountPesewas: 5000 });
  const { adjustment } = await correctDebtBalance({ debtId: debt.id, expectedUpdatedAt: debt.updatedAt, newBalancePesewas: 3000, reasonCode: "wrong_amount", actorId: "user-1" });
  assert.equal((await db.transactions.get(adjustment.id)).actorId, "user-1");
  const meta = await getMeta();
  const sale = await recordCashSale({ amountPesewas: 1500, now: 777 });
  const stored = await db.transactions.get(sale.id);
  assert.equal(stored.createdAt, 777);
  assert.equal(stored.id, sale.id);
  assert.equal(stored.shopId, meta.shopId);
});
