import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { deflateSync } from "node:zlib";
import { db } from "../src/db/db.js";
import { recordManualDebt } from "../src/db/debtLedger.js";
import { recordCreditSale, recordDebtCollection } from "../src/db/debts.js";
import { keepReceiptIdentity } from "../src/db/receiptNumber.js";
import { formatGhs, SHARED_MONEY } from "../src/lib/formatGhs.js";
import { buildInvoice } from "../src/pos/invoice/buildInvoice.js";
import { invoicePayBy } from "../src/pos/invoice/payBy.js";
import { eventToWire } from "../src/sync/wire.js";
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
// older: a sale saved before 25 Dec 2026, without firstDueDate.
async function invoiceNow(saleId, { older = false } = {}) {
  const sale = await db.transactions.get(saleId);
  if (older) delete sale.firstDueDate;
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

test("a plan changed on the same debt after the sale, by a later sale or by Add to debt: the sale keeps its Pay by", async () => {
  const first = await sell({ installmentPlan: plan(40000, "2027-01-08") });
  const made = await invoiceNow(first.transactionId);
  const second = await sell({ customerId: first.customerId, installmentPlan: plan(80000, "2027-02-05"), now: SOLD + DAY });
  assert.equal(second.debtId, first.debtId, "one open debt");
  assert.deepEqual((await invoiceNow(first.transactionId)).bytes, made.bytes);
  await recordManualDebt({ customerId: first.customerId, debtId: first.debtId, name: "Kofi Mensah", amountPesewas: 20000, installmentPlan: plan(100000, "2027-03-05"), now: SOLD + 2 * DAY });
  const again = await invoiceNow(first.transactionId);
  assert.equal(again.debt.planStartDueDate, "2027-03-05", "the debt has the new plan");
  assert.deepEqual(again.bytes, made.bytes);
  assert.match((await invoiceNow(second.transactionId)).text, /Pay by\nFri 5 Feb 2027/);
});

test("a sale from before firstDueDate: its own due date, else its plan's first date on the debt, never another plan's", async () => {
  const single = await sell({ name: "Ama", dueDate: "2027-01-22" });
  assert.match((await invoiceNow(single.transactionId, { older: true })).text, /Pay by\nFri 22 Jan 2027/);
  const first = await sell({ installmentPlan: plan(40000, "2027-01-08") });
  await pay(first.debtId, 10000, SOLD + DAY);
  assert.match((await invoiceNow(first.transactionId, { older: true })).text, /Pay by\nFri 8 Jan 2027/);
  await sell({ customerId: first.customerId, installmentPlan: plan(70000, "2027-02-05"), now: SOLD + 2 * DAY });
  assert.doesNotMatch((await invoiceNow(first.transactionId, { older: true })).text, /Pay by|2027/);
});

test("firstDueDate is on the sale and in its first push, for a plan and for one due date; absent without a date; a payment never changes it", async () => {
  const pushed = async (id) => {
    assert.equal(await db.outbox.filter((row) => row.table === "transactions" && row.recordId === id).count(), 1, "one push");
    return eventToWire("transactions", await db.transactions.get(id)).payload;
  };
  const planned = await sell({ installmentPlan: plan(40000, "2027-01-08") });
  const single = await sell({ name: "Ama", dueDate: "2027-01-22" });
  const none = await sell({ name: "Esi" });
  const before = await pushed(planned.transactionId);
  assert.equal(before.firstDueDate, "2027-01-08");
  assert.equal("dueDate" in before, false, "a plan sale has no dueDate, as before");
  const { firstDueDate, dueDate } = await pushed(single.transactionId);
  assert.deepEqual([firstDueDate, dueDate], ["2027-01-22", "2027-01-22"], "the same format");
  assert.equal("firstDueDate" in await pushed(none.transactionId), false);
  assert.doesNotMatch((await invoiceNow(none.transactionId)).text, /Pay by/);

  await pay(planned.debtId, 10000, SOLD + DAY);
  assert.deepEqual(await pushed(planned.transactionId), before);
});
