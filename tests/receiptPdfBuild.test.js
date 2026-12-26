import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { formatGhs, formatMoney, SHARED_MONEY } from "../src/lib/formatGhs.js";
import { buildReceipt, receiptDetails, receiptFileName } from "../src/pos/invoice/buildReceipt.js";
import { buildPaymentReceiptFromCollection, paymentReceiptFields } from "../src/pos/paymentReceipts.js";
import { buildCreditSaleReceipt, buildSaleReceiptFromTransaction, creditSaleReceiptFields, saleReceiptFields } from "../src/pos/receiptTemplates.js";
import { invoiceFonts, keepSample, readPdf } from "./helpers/readPdf.js";

// rules_global.pdf_receipt: the PDF receipt says what the text receipt of that moment says, from the same fields,
// and nothing private.

const shared = (pesewas) => formatGhs(pesewas, SHARED_MONEY);
const deflate = async (bytes) => new Uint8Array(deflateSync(bytes));
const SHOP = "Ama’s Provision Store";
const shopDetails = { address: "12 Market Road, Kumasi", phone: "024 000 0000" };
const CREATED = new Date(2026, 11, 22, 14, 35).getTime();
const WHEN = "22/12/2026, 14:35";

// Private values that no other figure of the sale contains.
const PRIVATE = { cost: 77123, stock: 88456, phone: "0559998877", card: "GHA-712345678-9", reason: "PRIVATE-REASON" };
const line = (name, quantity, unitPricePesewas) => ({
  productId: `p-${name}`, name, quantityMilli: quantity * 1000, unit: "piece", unitPricePesewas, total_amount: quantity * unitPricePesewas,
  cost_at_sale_pesewas: PRIVATE.cost, stockBeforeMilli: PRIVATE.stock
});
const LINES = [line("Rice, 5 kg bag", 2, 8500), line("Sugar, 1 kg", 4, 1450)]; // GH₵228.00
const totalOf = (lines) => lines.reduce((sum, { total_amount }) => sum + total_amount, 0);
function saleOf(extra = {}, lines = LINES) {
  const total = totalOf(lines);
  return {
    id: "sale-1", type: "sale", paymentType: "cash", payment_method: "cash", amountPesewas: total, total_amount: total,
    cashReceivedPesewas: total, momoReceivedPesewas: 0, creditExtendedPesewas: 0, createdAt: CREATED, receipt_no: "K7M2-A-0042",
    customer_name: "Kofi Mensah", customer_phone: PRIVATE.phone, phone: PRIVATE.phone, ghanaCardNumber: PRIVATE.card, creditReason: PRIVATE.reason,
    items_json: JSON.stringify(lines), ...extra
  };
}
const CREDIT = saleOf({ type: "installment_sale", paymentType: "credit", payment_method: "split", cashReceivedPesewas: 6000, momoReceivedPesewas: 4000, creditExtendedPesewas: 12800, dueDate: "2027-01-08" });
const collection = (extra = {}) => ({
  collectionId: "c-1", customerId: "k-1", customerName: "Kofi Mensah", phone: PRIVATE.phone, ghanaCardNumber: PRIVATE.card, createdAt: CREATED,
  amountPesewas: 5000, parts: [{ paymentMethod: "cash", amountPesewas: 5000 }], remainingPesewas: 7800, personOwedPesewas: 9800,
  debtAfter: { id: "d-1", isInstallmentPlan: false, dueDate: "2027-01-08", phone: PRIVATE.phone, ghanaCardNumber: PRIVATE.card }, ...extra
});
const PLAN = { isInstallmentPlan: true, installmentAmount: 2000, nextDueDate: "2026-12-29", installmentPaymentCarryPesewas: 500, frequency: "weekly", ghanaCardNumber: PRIVATE.card };

async function pdfOf(input, extra = {}) {
  const pdf = buildReceipt({ ...input, formatMoney: shared, fonts: invoiceFonts(), ...extra });
  const bytes = await pdf.save(deflate);
  const file = readPdf(bytes);
  return { ...file, bytes, missing: pdf.missingCharacters, written: file.pages.flatMap(({ texts }) => texts.map(({ text }) => text)), all: file.pages.map(({ text }) => text).join("\n") };
}
const amounts = (text) => [...new Set(text.match(/GH₵[\d,]+\.\d\d/g))].sort();
function has(file, parts) {
  for (const part of parts) assert.ok(file.written.includes(part), `${part}\nin\n${file.written.join("\n")}`);
}
const allOnPage = (pages) => {
  for (const { texts } of pages) for (const { x, y } of texts) assert.ok(x >= 32 && x < 388 && y > 30 && y < 570, `${x}, ${y}`);
};
// The text receipt and the PDF of one sale. The unit price is the PDF's own column; every other figure is in both.
async function bothOfSale(transaction, options = {}) {
  const sale = saleReceiptFields(transaction, SHOP, { shopDetails, ...options });
  const text = buildSaleReceiptFromTransaction(transaction, SHOP, { shopDetails, ...options });
  const file = await pdfOf({ sale });
  const prices = JSON.parse(transaction.items_json).map(({ unitPricePesewas }) => shared(unitPricePesewas));
  assert.deepEqual(amounts(file.all), [...new Set([...amounts(text), ...prices])].sort(), "the same figures as the text receipt");
  return { text, file };
}

test("a cash sale: the text receipt's figures and words, the item table, one A5 page", async () => {
  const { text, file } = await bothOfSale(saleOf());
  keepSample("receipt-cash-sale.pdf", file.bytes);
  assert.match(text, /^Paid: Cash GH₵228\.00$/m);
  assert.equal(file.pages.length, 1);
  assert.match(file.pages[0].dictionary, /\/MediaBox \[0 0 420 595\]/);
  has(file, [
    SHOP, "12 Market Road, Kumasi", "024 000 0000", "Receipt", "Receipt no. K7M2-A-0042", "Date", WHEN,
    "Item", "Qty", "Price", "Amount", "Rice, 5 kg bag", "2", "GH₵85.00", "GH₵170.00", "Sugar, 1 kg", "4", "GH₵14.50", "GH₵58.00",
    "Total", "GH₵228.00", "Paid", "Cash GH₵228.00", "Thank you!", "Ama’s Provision Store · Powered by StoreKeeper"
  ]);
  assert.doesNotMatch(file.all, /Owed|owes|MoMo|Received|Kofi|Page \d|MOCK/);
  assert.equal(file.missing, 0);
  assert.equal(file.title, "K7M2-A-0042");
  assert.ok(file.bytes.length < 100_000, `${file.bytes.length} bytes`);
  allOnPage(file.pages);
});

test("a MoMo sale and a split sale: each paid part as the text names it", async () => {
  const momo = await bothOfSale(saleOf({ paymentType: "momo", payment_method: "momo", cashReceivedPesewas: 0, momoReceivedPesewas: 22800 }));
  assert.match(momo.text, /^Paid: MoMo GH₵228\.00$/m);
  has(momo.file, ["Paid", "MoMo GH₵228.00"]);
  assert.doesNotMatch(momo.file.all, /Cash/);
  const split = await bothOfSale(saleOf({ paymentType: "split", payment_method: "split", cashReceivedPesewas: 10000, momoReceivedPesewas: 12800 }));
  assert.match(split.text, /^Paid: Cash GH₵100\.00, MoMo GH₵128\.00$/m);
  has(split.file, ["Cash GH₵100.00", "MoMo GH₵128.00"]);
});

test("a sale with a part owed (30): Owed and Now owes as the text has them", async () => {
  const { text, file } = await bothOfSale(CREDIT, { nowOwesPesewas: 15500 });
  keepSample("receipt-credit-sale.pdf", file.bytes);
  assert.match(text, /^Owed: GH₵128\.00, pay by 08\/01\/2027\nNow owes: GH₵155\.00$/m);
  has(file, ["Cash GH₵60.00", "MoMo GH₵40.00", "Owed", "GH₵128.00, pay by 08/01/2027", "Now owes", "GH₵155.00"]);
  assert.doesNotMatch(file.all, /Kofi/, "the text receipt of a sale does not carry the name");
  allOnPage(file.pages);
});

test("Saved as credit (31): the figures of its text receipt, with the Owed and Now owes lines", async () => {
  const result = { saleTransaction: CREDIT, amountPesewas: 22800, initialPaymentPesewas: 10000, totalDebtPesewas: 15500, dueDate: "2027-01-08", debtAfter: { isInstallmentPlan: false },
    initialPaymentParts: [{ paymentMethod: "cash", amountPesewas: 6000 }, { paymentMethod: "momo", amountPesewas: 4000 }] };
  const text = buildCreditSaleReceipt(result, SHOP, { shopDetails });
  const file = await pdfOf({ sale: creditSaleReceiptFields(result, SHOP, { shopDetails }) });
  for (const figure of ["GH₵228.00", "GH₵60.00", "GH₵40.00", "GH₵155.00", "GH₵170.00", "GH₵58.00"]) {
    assert.ok(text.includes(figure) && file.all.includes(figure), figure);
  }
  has(file, ["Receipt no. K7M2-A-0042", "Total", "GH₵228.00", "Owed", "GH₵128.00, pay by 08/01/2027", "Now owes", "GH₵155.00"]);
  // With a plan the text names no date to pay by.
  const plan = await pdfOf({ sale: creditSaleReceiptFields({ ...result, installmentPlan: PLAN, debtAfter: PLAN }, SHOP, { shopDetails }) });
  has(plan, ["Owed", "GH₵128.00"]);
  assert.doesNotMatch(plan.all, /pay by/);
});

test("a payment (28): Received above the amount, the balance, and never a Receipt no.", async () => {
  const text = buildPaymentReceiptFromCollection(collection(), SHOP);
  const file = await pdfOf({ payment: { ...paymentReceiptFields(collection(), SHOP), shopDetails } });
  keepSample("receipt-payment.pdf", file.bytes);
  assert.deepEqual(amounts(file.all), amounts(text));
  has(file, [SHOP, "Receipt", "Received from", "Kofi Mensah", "Date", WHEN, "Received", "GH₵50.00", "Paid", "Cash GH₵50.00", "Balance owed now", "GH₵98.00", "Thank you!", "Ama’s Provision Store · Powered by StoreKeeper"]);
  assert.match(file.all, /^Received\nGH₵50\.00$/m, "the amount stands under Received");
  assert.doesNotMatch(file.all, /Receipt no\.|Item|Total|Next payment/);
  assert.match(file.title, /^Receipt 22-12-2026 14-35$/);
  allOnPage(file.pages);

  // A number handed in by mistake is not printed either.
  const numbered = await pdfOf({ payment: { ...paymentReceiptFields(collection(), SHOP), shopDetails, receiptNo: "K7M2-A-0042", receipt_no: "K7M2-A-0042" } });
  assert.doesNotMatch(numbered.all, /Receipt no\.|K7M2/);
});

test("a payment: Next payment only with a plan, two parts, and nothing owed", async () => {
  const planned = collection({ debtAfter: PLAN, amountPesewas: 5000, parts: [{ paymentMethod: "cash", amountPesewas: 2000 }, { paymentMethod: "momo", amountPesewas: 3000 }] });
  const text = buildPaymentReceiptFromCollection(planned, SHOP);
  const next = /^Next payment: .+$/m.exec(text)[0];
  assert.equal(next, "Next payment: GH₵15.00 on 29/12/2026");
  const file = await pdfOf({ payment: paymentReceiptFields(planned, SHOP) });
  has(file, [next, "Cash GH₵20.00", "MoMo GH₵30.00", "GH₵50.00"]);
  assert.deepEqual(amounts(file.all), amounts(text));

  const paidOff = collection({ remainingPesewas: 0, personOwedPesewas: 0 });
  assert.match(buildPaymentReceiptFromCollection(paidOff, SHOP), /^Nothing owed now$/m);
  const settled = await pdfOf({ payment: paymentReceiptFields(paidOff, SHOP) });
  has(settled, ["Nothing owed now"]);
  assert.doesNotMatch(settled.all, /Balance owed/);
});

test("a sale without a number, a shop with no address or phone, a sale by amount only: the lines are left out", async () => {
  const bare = saleOf({ receipt_no: undefined, items_json: "[]" });
  const file = await pdfOf({ sale: saleReceiptFields(bare, SHOP, { shopDetails: {} }) });
  assert.deepEqual(file.written, ["Receipt", SHOP, "Date", WHEN, "Total", "GH₵228.00", "Paid", "Cash GH₵228.00", "Thank you!", `${SHOP} · Powered by StoreKeeper`]);
});

test("the file name: the number, or the word Receipt with the date and the time", () => {
  assert.equal(receiptFileName({ sale: saleReceiptFields(saleOf(), SHOP) }), "K7M2-A-0042.pdf");
  assert.equal(receiptFileName({ sale: saleReceiptFields(saleOf({ receipt_no: undefined }), SHOP) }), "Receipt 22-12-2026 14-35.pdf");
  assert.equal(receiptFileName({ payment: paymentReceiptFields(collection(), SHOP) }), "Receipt 22-12-2026 14-35.pdf");
});

test("cost, stock, the customer's phone, Ghana Card number and reason are nowhere in the file", async () => {
  const everything = (file) => [file.raw, file.all, ...file.objects.map(({ stream }) => stream?.toString("latin1") ?? "")].join("\n");
  const secrets = [PRIVATE.phone, "055 999 8877", PRIVATE.card, PRIVATE.reason, String(PRIVATE.cost), "771.23", String(PRIVATE.stock), "88.456"];
  const fields = saleReceiptFields(CREDIT, SHOP, { shopDetails, nowOwesPesewas: 15500 });
  assert.doesNotMatch(JSON.stringify(fields), /cost|stock|ghana|77123|88456|0559998877|PRIVATE/i, "the shared fields hold none of it");
  const inputs = [
    { sale: fields },
    // The builder alone: whole records mixed into its fields, and still only named fields are read.
    { sale: { ...CREDIT, ...fields, items: fields.items.map((item, index) => ({ ...LINES[index], ...item })) } },
    { payment: { ...collection(), ...paymentReceiptFields(collection({ debtAfter: PLAN }), SHOP) } }
  ];
  for (const input of inputs) {
    const file = await pdfOf(input);
    for (const secret of secrets) assert.equal(everything(file).includes(secret), false, secret);
    assert.doesNotMatch(file.all, /cost|profit|margin/i);
    assert.doesNotMatch(JSON.stringify(receiptDetails(input)), /cost|stock|ghana|77123|88456|0559998877|PRIVATE/i);
  }
});

test("60 lines continue on more pages: the heading repeated, the pages numbered, every line once", async () => {
  const lines = Array.from({ length: 60 }, (_, index) => line(`Item number ${index + 1}`, 1, 100 + index));
  const file = await pdfOf({ sale: saleReceiptFields(saleOf({}, lines), SHOP, { shopDetails }) });
  assert.ok(file.pages.length >= 3);
  file.pages.forEach(({ texts }, index) => {
    const written = texts.map(({ text }) => text);
    for (const heading of ["Item", "Qty", "Price", "Amount"]) assert.equal(written.filter((text) => text === heading).length, 1, `page ${index + 1}: ${heading}`);
    assert.ok(written.includes(`Page ${index + 1} of ${file.pages.length}`));
  });
  assert.deepEqual(file.written.filter((text) => text.startsWith("Item number")), lines.map(({ name }) => name));
  assert.equal(file.written.filter((text) => text === "Total").length, 1);
  allOnPage(file.pages);
});

test("no length of a sale leaves a page without a row or writes past the footer", async () => {
  for (let length = 1; length <= 45; length += 1) {
    const lines = Array.from({ length }, (_, index) => line(`Item number ${index + 1}`, 1, 200));
    const total = totalOf(lines);
    const credit = saleOf({ paymentType: "credit", payment_method: "split", cashReceivedPesewas: 50, momoReceivedPesewas: 50, creditExtendedPesewas: total - 100 }, lines);
    const file = await pdfOf({ sale: saleReceiptFields(credit, SHOP, { shopDetails, nowOwesPesewas: total }) });
    allOnPage(file.pages);
    for (const { texts } of file.pages) {
      assert.ok(texts.some(({ text }) => text.startsWith("Item number")), `${length} lines`);
      assert.ok(texts.every(({ y, size }) => size === 8 || y > 595 - 545), `${length} lines: clear of the footer`);
    }
    assert.equal(file.written.filter((text) => text === "Thank you!").length, 1);
  }
});

test("long names and very large amounts stay on the page; the currency is the shop's", async () => {
  const long = "Extra long grain perfumed jasmine rice from the northern farms, family size ".repeat(3).trim();
  const details = { address: `${long} ${long}`, phone: "024 000 0000" };
  const sale = saleReceiptFields(saleOf({}, [line(long, 1, 98_765_432_100), line("Sugar", 1, 100)]), long, { shopDetails: details });
  const file = await pdfOf({ sale });
  assert.equal(file.pages.length, 1);
  assert.match(file.all, /…/);
  assert.equal(file.missing, 0);
  allOnPage(file.pages);
  const payment = await pdfOf({ payment: { ...paymentReceiptFields(collection({ customerName: long, amountPesewas: 98_765_432_100, parts: [{ paymentMethod: "cash", amountPesewas: 98_765_432_100 }] }), long), shopDetails: details } });
  allOnPage(payment.pages);

  const other = { currency: "XYZ", currencyExponent: 0 };
  const { all } = await pdfOf({ sale: saleReceiptFields(saleOf(), SHOP) }, { formatMoney: (pesewas) => formatMoney(pesewas, other) });
  assert.match(all, /XYZ 22,800/);
  assert.doesNotMatch(all, /₵|GH/);
});

test("figures that do not add up, or a balance that is missing, make no receipt", () => {
  const build = (input) => () => buildReceipt({ ...input, formatMoney: shared, fonts: invoiceFonts() });
  const sale = saleReceiptFields(saleOf(), SHOP);
  assert.throws(build({ sale: { ...sale, cashPesewas: 1 } }), RangeError);
  assert.throws(build({ sale: { ...sale, items: sale.items.slice(1) } }), RangeError);
  assert.throws(build({ sale: { ...sale, timestamp: undefined } }), RangeError);
  const payment = paymentReceiptFields(collection(), SHOP);
  assert.throws(build({ payment: { ...payment, personOwedPesewas: undefined } }), TypeError);
  assert.throws(build({ payment: { ...payment, cashPesewas: 0 } }), TypeError);
});
