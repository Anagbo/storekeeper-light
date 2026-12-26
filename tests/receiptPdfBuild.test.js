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

// The credit sale of Saved as credit (31): one-time, with a due date; or with a payment plan.
const RESULT = { saleTransaction: CREDIT, amountPesewas: 22800, initialPaymentPesewas: 10000, totalDebtPesewas: 15500, dueDate: "2027-01-08", debtAfter: { isInstallmentPlan: false },
  initialPaymentParts: [{ paymentMethod: "cash", amountPesewas: 6000 }, { paymentMethod: "momo", amountPesewas: 4000 }] };
const RESULT_PLAN = { ...RESULT, installmentPlan: PLAN, debtAfter: PLAN };
const BALANCE_AS_OF = `Balance owed as of ${WHEN}`;

// A sample of 31 or 28 for the owner (INVOICE_PDF_DIR only), its lines printed as the eye reads them: the strings
// of one height, left to right.
function sample(name, file) {
  keepSample(name, file.bytes);
  if (!process.env.INVOICE_PDF_DIR) return;
  const lines = file.pages.flatMap(({ texts }) => [...new Set(texts.map(({ y }) => y))].sort((a, b) => b - a)
    .map((height) => texts.filter(({ y }) => y === height).sort((a, b) => a.x - b.x).map(({ text }) => text).join("  |  ")));
  console.log([`--- ${name}`, ...lines].join("\n"));
}

test("Saved as credit (31): the words and figures of its own text receipt, not those of 30", async () => {
  const file = await pdfOf({ sale: creditSaleReceiptFields(RESULT, SHOP, { shopDetails }) });
  sample("receipt-saved-credit-due.pdf", file);
  has(file, ["Receipt no. K7M2-A-0042", "This sale", "GH₵228.00", "Paid today", "GH₵100.00 (Cash GH₵60.00, MoMo GH₵40.00)", BALANCE_AS_OF, "GH₵155.00", "Due on", "08/01/2027", "Thank you!"]);
  assert.doesNotMatch(file.all, /^(Total|Paid|Owed|Now owes)$|pay by|Kofi/m);
  const plan = await pdfOf({ sale: creditSaleReceiptFields(RESULT_PLAN, SHOP, { shopDetails }) });
  sample("receipt-saved-credit-plan.pdf", plan);
  has(plan, ["This sale", "Paid today", BALANCE_AS_OF, "Next payment", "GH₵15.00 on 29/12/2026"]);
  assert.doesNotMatch(plan.all, /Due on|pay by/);
});

// Nothing paid: no Paid today line, as in the text. Paid parts too wide for the line go under it, at the same size.
test("Saved as credit: nothing paid has no Paid today; very long paid parts take a second line", async () => {
  const none = { ...RESULT, initialPaymentPesewas: 0, initialPaymentParts: [], saleTransaction: { ...CREDIT, cashReceivedPesewas: 0, momoReceivedPesewas: 0, creditExtendedPesewas: 22800 } };
  assert.doesNotMatch((await pdfOf({ sale: creditSaleReceiptFields(none, SHOP, { shopDetails }) })).all, /Paid/);
  const lines = [line("Generator", 1, 200_000_000)];
  const big = { ...RESULT, amountPesewas: 200_000_000, initialPaymentPesewas: 101_234_567, totalDebtPesewas: 98_765_433,
    initialPaymentParts: [{ paymentMethod: "cash", amountPesewas: 51_234_567 }, { paymentMethod: "momo", amountPesewas: 50_000_000 }],
    saleTransaction: saleOf({ ...CREDIT, items_json: JSON.stringify(lines), amountPesewas: 200_000_000, total_amount: 200_000_000 }, lines) };
  const file = await pdfOf({ sale: creditSaleReceiptFields(big, SHOP, { shopDetails }) });
  has(file, ["Paid today", "GH₵1,012,345.67", "(Cash GH₵512,345.67, MoMo GH₵500,000.00)"]);
  const written = file.pages[0].texts;
  const at = (text) => written.find((part) => part.text === text);
  assert.equal(at("Paid today").y - at("(Cash GH₵512,345.67, MoMo GH₵500,000.00)").y, 18);
  assert.equal(at("(Cash GH₵512,345.67, MoMo GH₵500,000.00)").size, 10.5);
  assert.equal(at("Paid today").y - at(BALANCE_AS_OF).y, 36);
  allOnPage(file.pages);
});

// What the PDF writes for one line of a text receipt: runs of strings that stand one after the other. The label of a
// line and its figure are two columns; the parts paid are one line each.
function writtenFor(line) {
  const shop = /^Receipt from (.+)$/.exec(line);
  if (shop) return [["Receipt"], [shop[1]]];
  const item = /^(.+) × (.+?): (.+)$/.exec(line);
  if (item) return [[item[1]], [item[2]], [item[3]]];
  const received = /^Received from (.+): (\S+) \((.+)\)$/.exec(line);
  if (received) {
    const [, name, total, how] = received;
    const parts = how.includes("GH") ? how.split(", ") : [`${how} ${total}`];
    return [["Received from", name], ["Received", total], ...parts.map((part) => [part])];
  }
  const paid = /^Paid: (.+)$/.exec(line);
  if (paid) return paid[1].split(", ").map((part) => ["Paid", part]);
  const when = /^(\d\d\/\d\d\/\d{4}),? (\d\d:\d\d)$/.exec(line);
  if (when) return [["Date", `${when[1]}, ${when[2]}`]];
  const due = /^(Due on) (.+)$/.exec(line) ?? /^(.*): (.+)$/.exec(line);
  return due ? [[due[1], due[2]]] : [[line]];
}
function hasEveryLine(file, text) {
  const written = file.written;
  for (const textLine of text.split("\n").filter(Boolean)) {
    for (const run of writtenFor(textLine)) {
      const found = written.some((_, start) => run.every((part, index) => written[start + index] === part));
      assert.ok(found, `${textLine}: ${run.join(" | ")}\nin\n${written.join("\n")}`);
    }
  }
}

test("30: every line of the text receipt is on the PDF with the same words and figures", async () => {
  for (const [transaction, options] of [[saleOf(), {}], [CREDIT, { nowOwesPesewas: 15500 }]]) {
    const file = await pdfOf({ sale: saleReceiptFields(transaction, SHOP, { shopDetails, ...options }) });
    hasEveryLine(file, buildSaleReceiptFromTransaction(transaction, SHOP, { shopDetails, ...options }));
  }
});

test("31: every line of the text receipt is on the PDF, with a due date and with a payment plan", async () => {
  for (const [result, last] of [[RESULT, "Due on 08/01/2027"], [RESULT_PLAN, "Next payment: GH₵15.00 on 29/12/2026"]]) {
    const text = buildCreditSaleReceipt(result, SHOP, { shopDetails });
    assert.ok(text.split("\n").includes(last), text);
    hasEveryLine(await pdfOf({ sale: creditSaleReceiptFields(result, SHOP, { shopDetails }) }), text);
  }
});

test("28: every line of the text receipt is on the PDF, with Due on, with a plan, split and paid off", async () => {
  const cases = [
    [collection(), /^Due on 08\/01\/2027$/m],
    [collection({ debtAfter: PLAN }), /^Next payment: GH₵15\.00 on 29\/12\/2026$/m],
    [collection({ parts: [{ paymentMethod: "cash", amountPesewas: 2000 }, { paymentMethod: "momo", amountPesewas: 3000 }] }), /\(Cash GH₵20\.00, MoMo GH₵30\.00\)/],
    [collection({ remainingPesewas: 0, personOwedPesewas: 0 }), /^Nothing owed now$/m]
  ];
  for (const [result, has28] of cases) {
    const text = buildPaymentReceiptFromCollection(result, SHOP);
    assert.match(text, has28);
    hasEveryLine(await pdfOf({ payment: paymentReceiptFields(result, SHOP) }), text);
  }
});

test("28: the samples of a payment with a plan and of one with a date to pay by, with the shop’s address and phone", async () => {
  const cases = [["receipt-payment-plan.pdf", collection({ debtAfter: PLAN }), ["Next payment", "GH₵15.00 on 29/12/2026"]], ["receipt-payment-due.pdf", collection(), ["Due on", "08/01/2027"]]];
  for (const [name, result, due] of cases) {
    const file = await pdfOf({ payment: { ...paymentReceiptFields(result, SHOP), shopDetails } });
    sample(name, file);
    has(file, [SHOP, "12 Market Road, Kumasi", "024 000 0000", ...due]);
  }
});

// DESIGN LOCK (owner, 26 Dec 2026): the look of the three approved samples. A change of size, colour or place fails.
const COLOURS = { "0.024 0.306 0.231": "green", "0.059 0.09 0.165": "ink", "0.278 0.333 0.412": "grey", "1 1 1": "white" };
const MINT = "0.82 0.98 0.898 rg";
const HAIR = "0.796 0.835 0.882 RG 1 w";
function looks(file) {
  const { content, texts } = file.pages[0];
  const colours = [...content.matchAll(/ Tf (\S+ \S+ \S+) rg /g)].map(([, colour]) => COLOURS[colour] ?? colour);
  return (text) => {
    const index = texts.findIndex((part) => part.text === text);
    assert.ok(index >= 0, text);
    const { size, font } = texts[index];
    return `${size} ${font.replace("StoreKeeperInvoice-", "")} ${colours[index]}`;
  };
}
function looksLike(file, expected) {
  const look = looks(file);
  for (const [text, style] of expected) assert.equal(look(text), style, text);
  const { dictionary, content, texts } = file.pages[0];
  assert.match(dictionary, /\/MediaBox \[0 0 420 595\]/);
  const footer = texts.at(-1);
  assert.deepEqual([footer.text, footer.x, footer.y], [`${SHOP} · Powered by StoreKeeper`, 32, 33], "the footer, 8pt, 32 from the left");
  assert.ok(content.includes(`${HAIR} 32 47 m 388 47 l S`), "the hairline above the footer");
  const title = texts.find((part) => part.text === "Receipt");
  assert.ok(Math.abs(title.x - 310) < 1.5, `Receipt ends at the right margin (${title.x})`);
}
const HEAD = [[SHOP, "15 Bold green"], ["Receipt", "21 Bold green"], ["12 Market Road, Kumasi", "9 Regular grey"], ["024 000 0000", "9 Regular grey"],
  ["Date", "8.5 Regular grey"], [WHEN, "10.5 Bold ink"], ["Thank you!", "11 Bold green"], [`${SHOP} · Powered by StoreKeeper`, "8 Regular grey"]];
const TABLE = [["Item", "9 Bold white"], ["Qty", "9 Bold white"], ["Price", "9 Bold white"], ["Amount", "9 Bold white"], ["Rice, 5 kg bag", "9 Regular ink"], ["GH₵85.00", "9 Regular ink"]];

test("design lock: page size, type, colours and places of the sale, Saved as credit and payment receipts", async () => {
  const sale = await pdfOf({ sale: saleReceiptFields(CREDIT, SHOP, { shopDetails, nowOwesPesewas: 15500 }) });
  looksLike(sale, [...HEAD, ...TABLE, ["Receipt no. K7M2-A-0042", "9 Bold ink"], ["Total", "12.5 Bold green"], ["GH₵228.00", "14 Bold green"],
    ["Paid", "10.5 Regular ink"], ["Owed", "10.5 Regular ink"], ["Now owes", "10.5 Bold ink"], ["GH₵155.00", "10.5 Bold ink"]]);
  const credit = await pdfOf({ sale: creditSaleReceiptFields(RESULT_PLAN, SHOP, { shopDetails }) });
  looksLike(credit, [...HEAD, ...TABLE, ["This sale", "12.5 Bold green"], ["GH₵228.00", "14 Bold green"], ["Paid today", "10.5 Regular ink"],
    [BALANCE_AS_OF, "10.5 Bold ink"], ["GH₵155.00", "10.5 Bold ink"], ["Next payment", "10.5 Regular ink"], ["GH₵15.00 on 29/12/2026", "10.5 Regular ink"]]);
  const payment = await pdfOf({ payment: { ...paymentReceiptFields(collection(), SHOP), shopDetails } });
  looksLike(payment, [...HEAD, ["Received from", "8.5 Regular grey"], ["Kofi Mensah", "12 Bold ink"], ["Received", "10.5 Regular grey"],
    ["GH₵50.00", "26 Bold green"], ["Paid", "10.5 Regular ink"], ["Balance owed now", "10.5 Bold ink"], ["Due on", "10.5 Regular ink"], ["08/01/2027", "10.5 Regular ink"]]);
  // The mint card and bar, the table's stripes, the hairlines; labels 42 from the left, lines 18 apart.
  assert.deepEqual([sale, credit, payment].map(({ pages }) => pages[0].content.split(MINT).length - 1), [2, 2, 1]);
  for (const { pages } of [sale, credit]) assert.ok(pages[0].content.includes("0.973 0.98 0.988 rg") && /0\.024 0\.306 0\.231 rg 37 [\d.]+ m/.test(pages[0].content), "stripes and the green heading, its corners 5");
  assert.equal(payment.pages[0].content.split(HAIR).length - 1, 2, "under the amount and above the footer");
  const place = (file, text) => file.pages[0].texts.find((part) => part.text === text);
  assert.equal(place(sale, "Total").x, 42);
  assert.equal(place(credit, "This sale").x, 42);
  assert.equal(place(credit, "Paid today").y - place(credit, BALANCE_AS_OF).y, 18);
  assert.equal(place(credit, BALANCE_AS_OF).y - place(credit, "Next payment").y, 18);
  assert.equal(place(payment, "Balance owed now").y - place(payment, "Due on").y, 18);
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
  has(file, ["Next payment", "GH₵15.00 on 29/12/2026", "Cash GH₵20.00", "MoMo GH₵30.00", "GH₵50.00"]);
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
