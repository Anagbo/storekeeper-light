import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { DAILY_TABLE } from "../src/export/dailySummary.js";
import { RECORD_COLUMNS } from "../src/export/records.js";
import { formatGhs, formatMoney, SHARED_MONEY } from "../src/lib/formatGhs.js";
import { buildInvoice, invoiceDetails } from "../src/pos/invoice/buildInvoice.js";
import { invoiceFonts, keepSample, readPdf } from "./helpers/readPdf.js";

// rules_global.invoice: the invoice of one credit sale from the stored sale, the approved words, the
// figures of the sale day, and nothing private.

const shared = (pesewas) => formatGhs(pesewas, SHARED_MONEY);
const deflate = async (bytes) => new Uint8Array(deflateSync(bytes));
const SHOP = { name: "Ama’s Provision Store", address: "12 Market Road, Kumasi", phone: "024 000 0000", momoReceivingNumber: "0240000001", momoReceivingNetwork: "MTN" };
const CREATED = new Date(2026, 11, 22, 14, 35).getTime();

// Private values that no other figure of the sale contains.
const PRIVATE = { cost: 77123, stock: 88456, phone: "0559998877", card: "GHA-712345678-9", reason: "PRIVATE-REASON", note: "PRIVATE-NOTE" };
const line = (name, quantity, unitPricePesewas, extra = {}) => ({
  productId: `p-${name}`, name, quantityMilli: quantity * 1000, unit: "piece", unitPricePesewas, total_amount: quantity * unitPricePesewas,
  cost_at_sale_pesewas: PRIVATE.cost, stockBeforeMilli: PRIVATE.stock, soldBelowZero: true, ...extra
});
function saleOf(lines, extra = {}) {
  const total = lines.reduce((sum, { total_amount }) => sum + total_amount, 0);
  return {
    id: "sale-1", customerId: "c-1", debtId: "d-1", type: "installment_sale", paymentType: "credit", amountPesewas: total, total_amount: total,
    cashReceivedPesewas: 0, momoReceivedPesewas: 0, creditExtendedPesewas: total, customer_name: "Kofi Mensah", customerName: "Kofi Mensah",
    customer_phone: PRIVATE.phone, phone: PRIVATE.phone, ghanaCardNumber: PRIVATE.card, creditReason: PRIVATE.reason, note: PRIVATE.note,
    items_json: JSON.stringify(lines), itemDescription: "Sale", dueDate: "2027-01-08", createdAt: CREATED,
    receipt_no: "K7M2-A-0009", invoice_no: "INV-K7M2-A-0001", ...extra
  };
}
const MOCK_LINES = [line("Rice, 5 kg bag", 2, 8500), line("Cooking oil, 1 litre", 3, 2800), line("Sugar, 1 kg", 4, 1450), line("Tomato paste, tin", 6, 550)];
const MOCK_SALE = saleOf(MOCK_LINES, { cashReceivedPesewas: 6000, momoReceivedPesewas: 4000, creditExtendedPesewas: 24500 });

async function invoice(sale, { shop = SHOP, ...extra } = {}) {
  const pdf = buildInvoice({ sale, shop, formatMoney: shared, fonts: invoiceFonts(), ...extra });
  const bytes = await pdf.save(deflate);
  const file = readPdf(bytes);
  return { ...file, bytes, missing: pdf.missingCharacters, all: file.pages.map(({ text }) => text).join("\n") };
}
const count = (text, part) => text.split(part).length - 1;
const allOnPage = (pages) => {
  for (const { texts } of pages) for (const { x, y } of texts) assert.ok(x >= 48 && x < 547 && y > 36 && y < 794, `${x}, ${y}`);
};

test("every approved word, the sale's figures and the shop's own details, one A4 page", async () => {
  const file = await invoice(MOCK_SALE);
  keepSample("invoice-simple-sale.pdf", file.bytes);
  assert.equal(file.pages.length, 1);
  assert.match(file.pages[0].dictionary, /\/MediaBox \[0 0 595 842\]/);
  const written = file.pages[0].texts.map(({ text }) => text);
  for (const text of [
    "Ama’s Provision Store", "12 Market Road, Kumasi", "024 000 0000", "Invoice", "Invoice no. INV-K7M2-A-0001",
    "For", "Kofi Mensah", "Sale on credit", "Issued on", "22/12/2026, 14:35", "Pay by", "08/01/2027",
    "Item", "Qty", "Price", "Amount", "Rice, 5 kg bag", "2", "GH₵85.00", "GH₵170.00", "Tomato paste, tin", "GH₵33.00",
    "This sale", "GH₵345.00", "Paid today", "GH₵100.00", "Balance owed", "GH₵245.00",
    "How to pay", "Cash at the shop, or Mobile Money to", "MTN 024 000 0001 (Ama’s Provision Store)",
    "Send your payment reference:", "INV-K7M2-A-0001", "Thank you!",
    "This invoice stays open until the balance is GH₵0.00. Each payment you make gets its own receipt.",
    "Ama’s Provision Store · invoice made with StoreKeeper"
  ]) assert.ok(written.includes(text), `${text}\nin\n${written.join("\n")}`);
  assert.equal(count(file.all, "22/12/2026"), 1, "the sale date once, under Issued on");
  assert.doesNotMatch(file.all, /Page \d|MOCK/);
  assert.equal(file.missing, 0);
  assert.equal(file.title, "INV-K7M2-A-0001");
  assert.ok(file.bytes.length < 100_000, `${file.bytes.length} bytes`);
  allOnPage(file.pages);
});

// Owner, 26 Dec 2026: only the invoice says Issued on.
test("the sale date stands under Issued on, never Date; the exported lists still say Date", async () => {
  const { all } = await invoice(MOCK_SALE);
  assert.match(all, /^Issued on\n22\/12\/2026, 14:35$/m);
  assert.doesNotMatch(all, /^Date$/m);
  assert.equal(RECORD_COLUMNS[0].heading, "Date");
  assert.equal(DAILY_TABLE.columns[0].heading, "Date");
});

test("cost, stock, the customer's phone, Ghana Card number, reason and notes are nowhere in the file", async () => {
  const file = await invoice(MOCK_SALE);
  const everything = [file.raw, file.all, ...file.objects.map(({ stream }) => stream?.toString("latin1") ?? "")].join("\n");
  for (const secret of [PRIVATE.phone, "055 999 8877", PRIVATE.card, PRIVATE.reason, PRIVATE.note, String(PRIVATE.cost), "771.23", String(PRIVATE.stock), "88.456"]) {
    assert.equal(everything.includes(secret), false, secret);
  }
  // Nor in what the page is written from, under any name.
  const details = JSON.stringify(invoiceDetails({ sale: MOCK_SALE, shop: SHOP }));
  assert.doesNotMatch(details, /cost|stock|soldBelowZero|ghana|77123|88456|0559998877|PRIVATE/i);
});

test("a sale by amount only: one line with the sale's own name and total, no quantity and no price", async () => {
  const stored = [{ name: "Sale", quantityMilli: 1000, unit: "piece", total_amount: 5000 }];
  for (const sale of [saleOf(stored), saleOf(stored, { items_json: "[]" })]) {
    const { pages } = await invoice(sale);
    const written = pages[0].texts.map(({ text }) => text);
    const row = written.slice(written.indexOf("Amount") + 1, written.indexOf("This sale"));
    assert.deepEqual(row, ["Sale", "GH₵50.00"]);
  }
});

test("a sale of 60 lines continues on more pages, the heading repeated and the pages numbered", async () => {
  const lines = Array.from({ length: 60 }, (_, index) => line(`Item number ${index + 1}`, 1, 100 + index));
  const file = await invoice(saleOf(lines));
  assert.ok(file.pages.length >= 3);
  file.pages.forEach(({ texts }, index) => {
    const written = texts.map(({ text }) => text);
    for (const heading of ["Item", "Qty", "Price", "Amount"]) assert.equal(written.filter((text) => text === heading).length, 1, `page ${index + 1}: ${heading}`);
    assert.ok(written.includes(`Page ${index + 1} of ${file.pages.length}`));
    assert.ok(written.some((text) => text.startsWith("Item number")), "never a heading with no row");
  });
  const names = file.pages.flatMap(({ texts }) => texts.map(({ text }) => text)).filter((text) => text.startsWith("Item number"));
  assert.deepEqual(names, lines.map(({ name }) => name), "every line once, in order");
  assert.equal(count(file.all, "Balance owed"), 1);
  assert.equal(count(file.all, "Sale on credit"), 1);
  allOnPage(file.pages);
});

test("no length of a sale leaves a page without a row or writes past the footer", async () => {
  for (let length = 1; length <= 45; length += 1) {
    const file = await invoice(saleOf(Array.from({ length }, (_, index) => line(`Item number ${index + 1}`, 1, 100))));
    allOnPage(file.pages);
    for (const { texts } of file.pages) {
      assert.ok(texts.some(({ text }) => text.startsWith("Item number")), `${length} lines`);
      assert.ok(texts.every(({ y, size }) => size === 8 || y > 842 - 780), `${length} lines: clear of the footer`);
    }
    assert.equal(count(file.all, "Thank you!"), 1);
  }
});

test("the figures are the sale's, whatever happened to the debt since", async () => {
  const debtNow = { amountPesewas: 99, status: "paid", nextDueDate: "2028-02-02" };
  const { all } = await invoice({ ...MOCK_SALE, debt: debtNow, totalDebtPesewas: 99 }, { payBy: debtNow.nextDueDate });
  assert.match(all, /GH₵245\.00/);
  assert.match(all, /Pay by\n08\/01\/2027/, "the sale's own due date wins");
  assert.doesNotMatch(all, /0\.99|2028/);
});

test("Pay by: the plan's date for a sale without its own; no date, no Pay by", async () => {
  const planSale = { ...MOCK_SALE, dueDate: undefined };
  assert.match((await invoice(planSale, { payBy: "2027-01-15" })).all, /Pay by\n15\/01\/2027/);
  assert.doesNotMatch((await invoice(planSale)).all, /Pay by/);
});

test("no month name and no weekday in the written text, in any month and on any weekday", async () => {
  const names = /\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?|(sun|mon|tues?|wed(nes)?|thu(rs)?|fri|sat(ur)?)(day)?)\b/i;
  for (let month = 0; month < 12; month += 1) {
    const day = month + 1; // the sale days and the Pay by days together cover every weekday
    const two = (number) => String(number).padStart(2, "0");
    const { all } = await invoice({ ...MOCK_SALE, createdAt: new Date(2026, month, day, 9, 5).getTime(), dueDate: `2027-${two(month + 1)}-${two(day)}` });
    assert.doesNotMatch(all, names);
    assert.ok(all.includes(`${two(day)}/${two(month + 1)}/2026, 09:05`), all);
    assert.ok(all.includes(`Pay by\n${two(day)}/${two(month + 1)}/2027`), all);
  }
});

test("a shop with no Mobile Money number: the cash half only, no other word", async () => {
  for (const shop of [{ name: "Ama’s Provision Store" }, { ...SHOP, momoReceivingNumber: "" }]) {
    const { pages } = await invoice(MOCK_SALE, { shop });
    const written = pages[0].texts.map(({ text }) => text);
    assert.ok(written.includes("Cash at the shop"));
    assert.equal(written.some((text) => /Mobile Money|MTN/.test(text)), false);
    assert.ok(written.includes("Send your payment reference:"));
  }
});

test("amounts are in the shop's currency, the closing line's zero too: no currency is written by hand", async () => {
  const other = { currency: "XYZ", currencyExponent: 0 };
  const { all } = await invoice(MOCK_SALE, { formatMoney: (amount) => formatMoney(amount, other) });
  assert.match(all, /XYZ 24,500/);
  assert.match(all, /balance is XYZ 0\./);
  assert.doesNotMatch(all, /₵|GH/);
});

test("long names, a long address and very large amounts stay in their places", async () => {
  const long = "Extra long grain perfumed jasmine rice from the northern farms, family size ".repeat(3).trim();
  const big = line(long, 1, 98_765_432_100);
  const file = await invoice(saleOf([big, line("Unbreakablewordwithoutanyspaces".repeat(3), 1, 100)], { customer_name: `${long}\n\tsecond line` }), {
    shop: { ...SHOP, name: long, address: "Plot 12, Block C, Old Market Road, behind the lorry station, Kumasi, Ashanti Region" }
  });
  assert.equal(file.pages.length, 1);
  assert.match(file.all, /…/);
  assert.match(file.all, /GH₵987,654,321\.00/);
  assert.equal(file.missing, 0, "a line break is a space, not an empty box");
  allOnPage(file.pages);

  // The same in an ordinary shop: a name on two lines, and one cut with the ellipsis after three.
  const ordinary = await invoice(saleOf([line("Extra long grain perfumed jasmine rice, family size 25 kg", 1, 42000), line("Sugar, 1 kg", 4, 1450), line(long, 2, 9900)]));
  keepSample("invoice-long-item-name.pdf", ordinary.bytes);
  const written = ordinary.pages[0].texts.filter(({ x, size }) => x === 60 && size === 10).map(({ text }) => text);
  assert.equal(written.length, 1 + 2 + 1 + 3, written.join("\n"));
  assert.match(written.at(-1), /…$/);
  allOnPage(ordinary.pages);
});

test("a sale without a number, or with figures that do not add up, makes no invoice", () => {
  const build = (sale) => () => buildInvoice({ sale, shop: SHOP, formatMoney: shared, fonts: invoiceFonts() });
  assert.throws(build({ ...MOCK_SALE, invoice_no: undefined }), TypeError);
  assert.throws(build({ ...MOCK_SALE, creditExtendedPesewas: undefined }), TypeError);
  assert.throws(build({ ...MOCK_SALE, creditExtendedPesewas: 24400 }), RangeError);
  assert.throws(build({ ...MOCK_SALE, items_json: JSON.stringify(MOCK_LINES.slice(1)) }), RangeError);
});
