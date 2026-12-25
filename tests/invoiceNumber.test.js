import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, beforeEach, test } from "node:test";
import { appDb } from "../src/db/appDb.js";
import { db } from "../src/db/db.js";
import { recordCreditSale } from "../src/db/debts.js";
import { createProduct } from "../src/db/products.js";
import {
  INVOICE_COUNTER_KEY, RECEIPT_COUNTER_KEY, RECEIPT_IDENTITY_KEY, formatInvoiceNo, isReceiptNo, keepReceiptIdentity
} from "../src/db/receiptNumber.js";
import { recordCashSale } from "../src/db/sales.js";
import { eventFromWire, eventToWire } from "../src/sync/wire.js";
import { buildBackup, importDatabaseFromJson } from "../src/utils/backup.js";
import { TEST_SHOP, useTestShop } from "./helpers/backupShop.js";
import { saleLine } from "./helpers/builders.js";

// rules_global.invoice: `INV-{code}-{letter}-{number}`, taken with every credit sale in the sale's own
// transaction, its own counter, on the sale as invoice_no before the first push.

const contract = JSON.parse(readFileSync(new URL("./fixtures/contract/events/transaction-credit-sale.json", import.meta.url), "utf8"));

after(async () => {
  db.close();
  await db.delete();
});
beforeEach(async () => {
  await useTestShop();
  await Promise.all([db.transactions, db.payments, db.debts, db.customers, db.products, db.stockEvents, db.settings].map((table) => table.clear()));
  await db.meta.bulkDelete([RECEIPT_COUNTER_KEY, INVOICE_COUNTER_KEY]);
  await appDb.meta.delete(RECEIPT_IDENTITY_KEY);
});

const identify = (phoneLetter, shopCode = "K7M2") => keepReceiptIdentity([{ id: TEST_SHOP.shopId, name: "Test Shop", role: "owner", phoneLetter, shopCode }]);
const creditSale = async (extra = {}) => (await recordCreditSale({ name: "Ama", amountPesewas: 1200, ...extra })).saleTransaction;
const counters = async () => (await db.meta.get(INVOICE_COUNTER_KEY))?.counters;

test("the shape: INV, code, letter, at least four digits, never over 24 characters", () => {
  assert.equal(formatInvoiceNo("K7M2-A", 1), "INV-K7M2-A-0001");
  assert.equal(formatInvoiceNo("K7M2-A", 10000), "INV-K7M2-A-10000");
  assert.equal(formatInvoiceNo("K7M2-ZZ", 999_999_999_999).length, 24);
  assert.equal(formatInvoiceNo("K7M2-ZZ", 9_999_999_999_999), null, "25 characters");
  for (const bad of [0, -1, 1.5, NaN]) assert.equal(formatInvoiceNo("K7M2-A", bad), null);
  assert.equal(formatInvoiceNo(null, 1), null);
});

test("every credit sale takes one, part-paid and split too; a cash sale never", async () => {
  await identify("A");
  assert.equal((await creditSale()).invoice_no, "INV-K7M2-A-0001");
  assert.equal("invoice_no" in await recordCashSale({ amountPesewas: 500 }), false);
  const partPaid = await creditSale({ initialPaymentPesewas: 200 });
  assert.equal(partPaid.invoice_no, "INV-K7M2-A-0002");
  const split = await creditSale({ initialPaymentPesewas: 500, initialPaymentParts: [{ paymentMethod: "cash", amountPesewas: 200 }, { paymentMethod: "momo", amountPesewas: 300 }] });
  assert.equal(split.invoice_no, "INV-K7M2-A-0003");
  assert.equal(split.receipt_no, "K7M2-A-0004", "the receipt number has its own counter");
  assert.equal((await db.transactions.get(split.id)).invoice_no, "INV-K7M2-A-0003", "kept with the sale");
  assert.equal((await db.transactions.toArray()).filter((sale) => sale.invoice_no).length, 3);
});

test("the same save attempt again keeps its number and takes no new one", async () => {
  await identify("A");
  const first = await creditSale({ attemptId: "try-1" });
  assert.equal((await creditSale({ attemptId: "try-1" })).invoice_no, first.invoice_no);
  assert.deepEqual(await counters(), { "K7M2-A": 1 });
});

test("one counter per code and letter", async () => {
  await identify("A");
  await creditSale();
  await identify("B");
  assert.equal((await creditSale()).invoice_no, "INV-K7M2-B-0001");
  await identify("A");
  assert.equal((await creditSale()).invoice_no, "INV-K7M2-A-0002");
  assert.deepEqual(await counters(), { "K7M2-A": 2, "K7M2-B": 1 });
});

test("no letter or no shop code: the sale saves without an invoice number", async () => {
  assert.equal("invoice_no" in await creditSale(), false);
  await keepReceiptIdentity([{ id: TEST_SHOP.shopId, phoneLetter: "A" }]);
  assert.equal("invoice_no" in await creditSale(), false);
  assert.equal(await db.transactions.count(), 2);
  assert.equal(await counters(), undefined);
});

test("the sale and its number are one transaction: a sale that fails uses no number", async () => {
  await identify("A");
  await creditSale();
  const failSale = () => { throw new Error("sale not saved"); };
  db.transactions.hook("creating", failSale);
  try {
    await assert.rejects(creditSale());
  } finally {
    db.transactions.hook("creating").unsubscribe(failSale);
  }
  assert.deepEqual(await counters(), { "K7M2-A": 1 });
  assert.equal((await creditSale()).invoice_no, "INV-K7M2-A-0002");
});

test("the sale and its number are one transaction: a number that cannot be kept saves no sale", async () => {
  await identify("A");
  const failCounter = (key) => { if (key === INVOICE_COUNTER_KEY) throw new Error("counter not saved"); };
  db.meta.hook("creating", failCounter);
  try {
    await assert.rejects(creditSale());
  } finally {
    db.meta.hook("creating").unsubscribe(failCounter);
  }
  assert.equal(await db.transactions.count(), 0);
  assert.equal(await db.debts.count(), 0);
  assert.equal(await db.meta.get(RECEIPT_COUNTER_KEY), undefined, "nor a receipt number");
});

test("restore from a backup continues after the highest invoice number restored, never back", async () => {
  await identify("A");
  for (let index = 0; index < 3; index += 1) await creditSale();
  const backup = await buildBackup();
  backup.data.transactions = backup.data.transactions.map((sale, index) => ({ ...sale, invoice_no: `INV-K7M2-A-${String(40 + index).padStart(4, "0")}` }));
  await Promise.all([db.transactions, db.payments, db.debts, db.customers].map((table) => table.clear()));
  await db.meta.bulkDelete([RECEIPT_COUNTER_KEY, INVOICE_COUNTER_KEY]);
  await importDatabaseFromJson({ text: async () => JSON.stringify(backup) });
  assert.deepEqual(await counters(), { "K7M2-A": 42 });
  assert.equal((await db.transactions.toArray()).filter((sale) => sale.invoice_no).length, 3, "restored with the sales");
  assert.equal((await creditSale()).invoice_no, "INV-K7M2-A-0043");
  await importDatabaseFromJson({ text: async () => JSON.stringify(backup) });
  assert.equal((await creditSale()).invoice_no, "INV-K7M2-A-0044");
});

test("sync: invoice_no is in the push payload under the contract's name, and comes back as sent", async () => {
  await identify("A");
  const milo = await createProduct({ name: "Milo 400g", pricePesewas: 1200, costPricePesewas: 900 });
  const sale = await creditSale({ amountPesewas: 2400, phone: "0241234567", dueDate: "2026-12-14", saleItems: [saleLine({ productId: milo.id, name: "Milo 400g", quantity: 2, unitPricePesewas: 1200 })] });
  const wire = eventToWire("transactions", await db.transactions.get(sale.id));
  assert.equal(wire.payload.invoice_no, "INV-K7M2-A-0001");
  assert.equal(eventFromWire(wire).record.invoice_no, "INV-K7M2-A-0001");
  // The contract's example: each of its field names is one the app sends, at the same level.
  const missing = (example, sent) => Object.keys(example).filter((name) => !(name in sent));
  assert.deepEqual(missing(contract, wire), []);
  assert.deepEqual(missing(contract.payload, wire.payload), []);
  assert.deepEqual(missing(JSON.parse(contract.payload.items_json)[0], JSON.parse(wire.payload.items_json)[0]), []);
  assert.ok(isReceiptNo(contract.payload.invoice_no));
  assert.equal(eventFromWire(contract).record.invoice_no, contract.payload.invoice_no);
});
