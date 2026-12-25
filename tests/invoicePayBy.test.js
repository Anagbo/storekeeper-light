import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { deflateSync } from "node:zlib";
import { db } from "../src/db/db.js";
import { recordCreditSale, recordDebtCollection } from "../src/db/debts.js";
import { keepReceiptIdentity } from "../src/db/receiptNumber.js";
import { formatGhs, SHARED_MONEY } from "../src/lib/formatGhs.js";
import { buildInvoice } from "../src/pos/invoice/buildInvoice.js";
import { invoicePayBy } from "../src/pos/invoice/payBy.js";
import { createInstallmentPlan } from "../src/utils/installments.js";
import { TEST_SHOP, useTestShop } from "./helpers/backupShop.js";
import { saleLine } from "./helpers/builders.js";
import { invoiceFonts, keepSample, readPdf } from "./helpers/readPdf.js";

// Owner, 25 Dec 2026: Pay by is the first due date as fixed at the sale. An invoice made again after a payment
// is the same file.

const SHOP = { name: "Ama’s Provision Store", address: "12 Market Road, Kumasi", phone: "024 000 0000", momoReceivingNumber: "0240000001", momoReceivingNetwork: "MTN" };
const SOLD = new Date(2026, 11, 22, 14, 35).getTime();
const DAY = 86_400_000;

after(async () => {
  db.close();
  await db.delete();
});
beforeEach(async () => {
  await useTestShop();
  await Promise.all([db.transactions, db.payments, db.debts, db.customers].map((table) => table.clear()));
  await keepReceiptIdentity([{ id: TEST_SHOP.shopId, name: "Test Shop", role: "owner", phoneLetter: "A", shopCode: "K7M2" }]);
});

const plan = (owedPesewas, nextDueDate) => createInstallmentPlan({ amountPesewas: owedPesewas, installmentAmountPesewas: 10000, frequency: "weekly", nextDueDate });
const sell = (extra) => recordCreditSale({
  name: "Kofi Mensah", amountPesewas: 40000, now: SOLD,
  saleItems: [saleLine({ productId: "p-rice", name: "Rice, 5 kg bag", quantity: 4, unitPricePesewas: 10000 })], ...extra
});
const pay = (debtId, amountPesewas, now) => recordDebtCollection({ debtId, parts: [{ paymentMethod: "cash", amountPesewas }], now });

// As the sheet makes it: the sale and its debt as they are stored now.
async function invoiceNow(saleId) {
  const sale = await db.transactions.get(saleId);
  const debt = await db.debts.get(sale.debtId);
  const pdf = buildInvoice({ sale, shop: SHOP, payBy: invoicePayBy(sale, debt), formatMoney: (pesewas) => formatGhs(pesewas, SHARED_MONEY), fonts: invoiceFonts() });
  const bytes = await pdf.save(async (data) => new Uint8Array(deflateSync(data)));
  return { bytes, text: readPdf(bytes).pages.map(({ text }) => text).join("\n"), debt };
}

test("an instalment sale: Pay by is the plan's first date, the same after a payment and once all is paid", async () => {
  const { transactionId, debtId } = await sell({ installmentPlan: plan(40000, "2027-01-08") });
  const first = await invoiceNow(transactionId);
  keepSample("invoice-instalment-plan.pdf", first.bytes);
  assert.match(first.text, /Pay by\nFri 8 Jan 2027/);

  await pay(debtId, 10000, SOLD + DAY);
  const afterPayment = await invoiceNow(transactionId);
  assert.equal(afterPayment.debt.nextDueDate, "2027-01-15", "the debt's next date moved");
  assert.deepEqual(afterPayment.bytes, first.bytes, "the same file, byte for byte");

  await pay(debtId, 30000, SOLD + 2 * DAY);
  const allPaid = await invoiceNow(transactionId);
  assert.equal(allPaid.debt.status, "paid");
  assert.deepEqual(allPaid.bytes, first.bytes);
});

test("a plan set by a later sale on the same debt is not the first sale's date", async () => {
  const first = await sell({ installmentPlan: plan(40000, "2027-01-08") });
  const second = await sell({ customerId: first.customerId, installmentPlan: plan(80000, "2027-02-05"), now: SOLD + DAY });
  assert.equal(second.debtId, first.debtId, "one open debt");
  assert.match((await invoiceNow(second.transactionId)).text, /Pay by\nFri 5 Feb 2027/);
  assert.doesNotMatch((await invoiceNow(first.transactionId)).text, /Pay by|2027/);
});

test("a sale with one due date keeps its own", async () => {
  const { transactionId, debtId } = await sell({ dueDate: "2027-01-22" });
  await pay(debtId, 10000, SOLD + DAY);
  assert.match((await invoiceNow(transactionId)).text, /Pay by\nFri 22 Jan 2027/);
});
