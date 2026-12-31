import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { currentShopDatabase } from "../src/db/db.js";
import { recordManualDebt } from "../src/db/debtLedger.js";
import { recordCreditSale, recordDebtCollection } from "../src/db/debts.js";
import { addEvent, soldByAllowed } from "../src/db/envelope.js";
import { recordCashSale } from "../src/db/sales.js";
import { closeShop, currentShopId, startShops } from "../src/db/shops.js";
import { resetSellerListMemory, writeStoredSellers } from "../src/sync/sellerList.js";
import { chooseSeller, resetSellingAs } from "../src/sync/sellingAs.js";
import { fromWire, sameEventContent, toWire } from "../src/sync/wire.js";

// Shared phone, item 5: soldBy is stamped next to actorId on sale, installment_sale, installment_addon,
// income and payment records made while a person is chosen on a shared phone; never on other records
// and never on a phone that is not shared. The wire carries it (shared-phone-sale fixture).
const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/contract/${name}.json`, import.meta.url), "utf8"));
const KOFI = { userId: "c3", name: "Kofi", pinSet: true, salt: "AQIDBAUGBwgJCgsMDQ4PEA==", hash: "Lxzb3W3RugthZCLfRdjrGHqveXcdTKUHQLmbZARY/+A=", pinVersion: 1, iterations: 20000 };
let shopId;

beforeEach(async () => {
  await closeShop();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  await startShops();
  shopId = currentShopId();
  resetSellerListMemory();
  resetSellingAs();
});
afterEach(() => resetSellingAs());

async function sharedWithKofiChosen() {
  await writeStoredSellers(currentShopDatabase(), { shared: true, sellers: [KOFI] });
  chooseSeller(KOFI, shopId);
}

test("the seven kinds, and only those, may carry soldBy (contract allowedOn)", () => {
  const allowed = fixture("shared-phone").soldBy.allowedOn;
  assert.deepEqual(allowed, ["event/transaction/sale", "event/transaction/installment_sale", "event/transaction/installment_addon", "event/transaction/income", "event/transaction/return", "event/transaction/return_undo", "event/payment"]);
  for (const type of ["sale", "installment_sale", "installment_addon", "income", "return", "return_undo"]) assert.equal(soldByAllowed("transactions", { type }), true, type);
  assert.equal(soldByAllowed("payments", {}), true);
  for (const type of ["expense", "manual_debt", "debt_adjustment", "income_reversal", "supplier_payment", "credit_sale"]) assert.equal(soldByAllowed("transactions", { type }), false, type);
  for (const table of ["reminders", "signatures", "stockEvents", "products", "customers"]) assert.equal(soldByAllowed(table, { type: "sale" }), false, table);
});

test("a shared phone with a person chosen: a sale carries soldBy, actorId is unchanged", async () => {
  const before = await recordCashSale({ amountPesewas: 1200, cashReceivedPesewas: 1200 });
  await sharedWithKofiChosen();
  const sale = await recordCashSale({ amountPesewas: 1200, cashReceivedPesewas: 1200 });
  assert.equal(sale.soldBy, "c3");
  assert.equal((await currentShopDatabase().transactions.get(sale.id)).soldBy, "c3");
  assert.equal(sale.actorId, before.actorId, "actorId stays the account's");
  const [wire] = toWire("transactions", sale);
  assert.equal(wire.soldBy, "c3");
  assert.equal("soldBy" in wire.payload, false, "an envelope field, not in the payload");
});

test("payment and income carry it; an expense, a reminder or a stock event never does", async () => {
  await sharedWithKofiChosen();
  const database = currentShopDatabase();
  const payment = { customerId: "cust-1", debtId: "debt-1", amountPesewas: 500, paymentMethod: "cash" };
  await addEvent(database.payments, payment);
  const income = { type: "income", customerId: "cust-1", debtId: "debt-1", amountPesewas: 500 };
  await addEvent(database.transactions, income);
  const expense = { type: "expense", amountPesewas: 300 };
  await addEvent(database.transactions, expense);
  const reminder = { customerId: "cust-1", customerName: "Ama" };
  await addEvent(database.reminders, reminder);
  const stock = { productId: "p-1", kind: "in", quantityMilli: 1000 };
  await addEvent(database.stockEvents, stock);
  assert.deepEqual([payment, income, expense, reminder, stock].map((record) => record.soldBy), ["c3", "c3", undefined, undefined, undefined]);
});

test("Owe (recordCreditSale): all three kinds it writes carry soldBy, with their payments and income", async () => {
  await sharedWithKofiChosen();
  const database = currentShopDatabase();
  const owed = await recordCreditSale({ amountPesewas: 1000, name: "Ama" });
  assert.deepEqual([owed.saleTransaction.type, owed.saleTransaction.paymentType], ["sale", "credit"]);
  const part = await recordCreditSale({ amountPesewas: 1000, name: "Yaw", initialPaymentPesewas: 400 });
  assert.deepEqual([part.saleTransaction.type, part.saleTransaction.paymentType], ["installment_sale", "credit"]);
  // More on Ama's open debt, with money above this sale: the add-on, plus a payment on the older debt.
  const addon = await recordCreditSale({ amountPesewas: 500, customerId: owed.customerId, name: "Ama", initialPaymentPesewas: 700 });
  const more = await recordCreditSale({ amountPesewas: 500, customerId: owed.customerId, name: "Ama" });
  assert.deepEqual([more.saleTransaction.type, more.saleTransaction.paymentType], ["installment_addon", "credit"]);
  const transactions = await database.transactions.toArray();
  const payments = await database.payments.toArray();
  assert.ok(transactions.some((record) => record.type === "income"), `an income entry was written (${addon.saleTransaction.type})`);
  assert.ok(payments.length > 0);
  for (const record of [...transactions, ...payments]) assert.equal(record.soldBy, "c3", record.type ?? "payment");
});

test("a debt payment and a debt added by hand with money today: income and payment carry soldBy", async () => {
  const owed = await recordCreditSale({ amountPesewas: 1000, name: "Ama" });
  await sharedWithKofiChosen();
  const database = currentShopDatabase();
  const collected = await recordDebtCollection({ debtId: owed.debtId, parts: [{ paymentMethod: "momo", amountPesewas: 300 }] });
  await recordManualDebt({ name: "Yaw", amountPesewas: 800, initialPaymentPesewas: 200 });
  const written = [...await database.transactions.toArray(), ...await database.payments.toArray()]
    .filter((record) => record.id !== owed.transactionId);
  assert.ok(collected.transactionIds.length === 1);
  for (const record of written) assert.equal(record.soldBy, record.type === "manual_debt" ? undefined : "c3", record.type ?? "payment");
  assert.equal(written.filter((record) => record.type === "income").length, 2);
});

test("a phone that is not shared, or nobody chosen: no soldBy, the sale is as before", async () => {
  chooseSeller(KOFI, shopId);
  const notShared = await recordCashSale({ amountPesewas: 900, cashReceivedPesewas: 900 });
  assert.equal("soldBy" in notShared, false);
  assert.equal("soldBy" in toWire("transactions", notShared)[0], false);
  await writeStoredSellers(currentShopDatabase(), { shared: true, sellers: [KOFI] });
  resetSellingAs();
  const nobody = await recordCashSale({ amountPesewas: 900, cashReceivedPesewas: 900 });
  assert.equal("soldBy" in nobody, false);
});

test("wire: the shared-phone-sale events round-trip with soldBy; a pull's soldBy null equals none", () => {
  const batch = fixture("batches/shared-phone-sale");
  for (const event of batch.events) {
    const { table, record } = fromWire(event);
    assert.equal(record.soldBy, event.soldBy);
    assert.deepEqual(toWire(table, record), [event]);
  }
  const [event] = batch.events;
  const { soldBy: _soldBy, ...without } = event;
  const { record } = fromWire({ ...without, soldBy: null });
  assert.equal("soldBy" in record, false);
  assert.equal(sameEventContent("transactions", record, { ...without, soldBy: null, seq: 4, receivedAt: 1 }), true);
  assert.equal(sameEventContent("transactions", fromWire(event).record, { ...event, seq: 5 }), true);
});
