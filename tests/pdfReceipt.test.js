import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, mock, test } from "node:test";
import { flushEffects, loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

// rules_global.pdf_receipt: the button PDF receipt on 30, its Details view, 31 and 28, exactly where Send receipt is,
// and the Receipt sheet (busy, done, failed, closed without sharing). The sell strip: tests/saleStripV24.test.js. The
// sizes and the wide grid: tests/wideButtonGridEdge.test.js. The page itself: tests/receiptPdfBuild.test.js.
const FAILED = "Could not share this receipt. Try again.";
const CREATED = new Date(2026, 11, 22, 14, 35).getTime();
const SALE = {
  id: "sale-1", type: "sale", paymentType: "cash", payment_method: "cash", amountPesewas: 5000, total_amount: 5000,
  cashReceivedPesewas: 5000, momoReceivedPesewas: 0, items_json: "[]", createdAt: CREATED, receipt_no: "K7M2-A-0042"
};
const CREDIT = { ...SALE, type: "installment_sale", paymentType: "credit", cashReceivedPesewas: 2000, creditExtendedPesewas: 3000, customer_name: "Ama", invoice_no: "INV-K7M2-A-0001" };
const PAYMENT = {
  collectionId: "col-1", debtId: "d1", customerId: "c1", customerName: "Ama", phone: "0241234567", amountPesewas: 1250, remainingPesewas: 875,
  createdAt: CREATED, undoExpiresAt: 0, parts: [{ paymentMethod: "cash", amountPesewas: 1250 }], debtAfter: { isInstallmentPlan: false }
};

globalThis.window ??= { addEventListener() {}, removeEventListener() {}, setInterval: () => 0, clearInterval() {} };
let on;
let off;
let shareError;
let shared;
before(async () => {
  on = await loadJsx("tests/helpers/invoiceEntry.js", { VITE_ENABLE_POS_RECEIPTS: "true" });
  off = await loadJsx("tests/helpers/invoiceEntry.js", {});
  Object.defineProperty(navigator, "canShare", { configurable: true, value: () => true });
  Object.defineProperty(navigator, "share", { configurable: true, value: async ({ files, title }) => { if (shareError) throw shareError; shared.push([files[0].name, files[0].type, title]); } });
});
after(() => { for (const m of [on, off]) { m?.db.close(); m?.appDb.close(); } });
beforeEach(() => {
  shareError = null;
  shared = [];
  setLiveQuery(() => null);
  mock.method(console, "error", () => {});
  // A refused share saves the file instead (shareInvoice.js): here that fails too.
  mock.method(URL, "createObjectURL", () => { throw new Error("test: not saved"); });
});
afterEach(() => { mock.restoreAll(); setLiveQuery(null); });

const screens = (m) => ({
  "30": { type: m.SaleRecorded, props: { transaction: SALE, shopName: "Shop", onDone() {}, onNewSale() {} } },
  "30, a part owed": { type: m.SaleRecorded, props: { transaction: CREDIT, creditResult: { totalDebtPesewas: 3000 }, shopName: "Shop", onDone() {}, onNewSale() {} } },
  "Details": { type: m.SaleRecorded, props: { viewMode: true, transaction: SALE, shopName: "Shop", onDone() {} } },
  "31": { type: m.CreditScreens, props: { route: "CreditSaved", shopName: "Shop", onHome() {}, onNavigate() {}, onSaveCustomerContact() {}, params: {
    customer: { id: "c1", name: "Ama", phone: "0241234567" },
    creditResult: { customerId: "c1", customerName: "Ama", phone: "0241234567", debtId: "d1", amountPesewas: 5000, addedDebtPesewas: 3000, previousDebtPesewas: 0, totalDebtPesewas: 3000,
      initialPaymentPesewas: 2000, initialPaymentParts: [{ paymentMethod: "cash", amountPesewas: 2000 }], debtAfter: { isInstallmentPlan: false }, saleTransaction: CREDIT }
  } } },
  "28": { type: m.PaymentReceived, props: { params: PAYMENT, onHome() {}, onNavigate() {}, onSaveCustomerContact() {}, shopName: "Shop" } }
});
const buttonsOf = (element) => [...walk(render(element).tree)].filter((node) => node.type === "button");
const labels = (element) => buttonsOf(element).map((node) => textOf(node).trim());

test("PDF receipt stands directly after Copy receipt on 30, Details, 31 and 28, before Invoice; full width, 56px, the other look", () => {
  for (const [screen, element] of Object.entries(screens(on))) {
    const names = labels(element);
    const at = names.indexOf("PDF receipt");
    assert.ok(at > 0, `${screen}: ${names.join(", ")}`);
    assert.equal(names[at - 1], "Copy receipt", screen);
    assert.equal(names.filter((name) => name === "PDF receipt").length, 1, screen);
    if (names.includes("Invoice")) assert.equal(names[at + 1], "Invoice", screen);
    const button = buttonsOf(element)[at];
    assert.equal(button.props["data-look"], "other", screen);
    assert.match(button.props.className, /(^|\s)h-14(\s|$)/, screen);
    assert.match(button.props.className, /(^|\s)w-full(\s|$)/, screen);
  }
});

test("without the receipts flag there is no PDF receipt anywhere", () => {
  for (const [screen, element] of Object.entries(screens(off))) {
    assert.equal(labels(element).some((name) => /PDF|Send receipt/.test(name)), false, screen);
  }
});

test("28: held back while Undo is open, with the countdown, as Send receipt is", () => {
  const element = screens(on)["28"];
  element.props.params = { ...PAYMENT, undoExpiresAt: Date.now() + 9_500 };
  const button = buttonsOf(element).find((node) => node.props["data-pdf-receipt"] !== undefined);
  assert.equal(button.props.disabled, true);
  assert.match(textOf(button), /^PDF receipt · \d+s$/);
  assert.equal(button.props["aria-label"], "PDF receipt");
});

async function until(check, what) {
  for (let tries = 0; tries < 400; tries += 1) {
    const found = check();
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return assert.fail(what);
}
const failure = (name) => Object.assign(new Error(`test: ${name}`), { name });
const saleProps = () => ({ sale: on.saleReceiptFields(CREDIT, "Shop", { nowOwesPesewas: 3000 }) });

async function openSheet(props = saleProps()) {
  const view = render({ type: on.ReceiptSheet, props: { ...props, onClose() {} } });
  flushEffects(view, { tracked: true });
  const button = () => [...walk(view.rerender().tree)].find((node) => node.type === "button" && node.props["data-receipt-share"] !== undefined).props;
  assert.equal(button().disabled, true, "no Share before the file is made");
  await until(() => !button().disabled, "Share can be tapped");
  return {
    button,
    alert: () => textOf([...walk(view.rerender().tree)].filter((node) => node.props?.role === "alert")),
    all: () => textOf(view.rerender().tree),
    tap: () => button().onClick(),
    settled: () => until(() => button()["data-file-phase"] !== "busy", "the tap has ended")
  };
}

test("the sheet: Receipt, the figures, and Share goes from busy to done with the file named after the number", async () => {
  const sheet = await openSheet();
  assert.match(sheet.all(), /^Receipt/);
  assert.match(sheet.all(), /Receipt no\.K7M2-A-0042/);
  assert.match(sheet.all(), /Total₵50\.00/);
  assert.match(sheet.all(), /Owed₵30\.00/);
  sheet.tap();
  assert.deepEqual([sheet.button()["data-file-phase"], sheet.button().disabled, sheet.button()["aria-busy"]], ["busy", true, true]);
  await sheet.settled();
  assert.deepEqual([sheet.button()["data-file-phase"], sheet.alert(), shared], ["done", "", [["K7M2-A-0042.pdf", "application/pdf", "K7M2-A-0042"]]]);
});

test("the sheet of a payment: Received and the balance, no number, the file named after the date and the time", async () => {
  const sheet = await openSheet({ payment: on.paymentReceiptFields(PAYMENT, "Shop") });
  assert.match(sheet.all(), /Received₵12\.50/);
  assert.match(sheet.all(), /Balance owed now₵8\.75/);
  assert.doesNotMatch(sheet.all(), /Receipt no\./);
  sheet.tap();
  await sheet.settled();
  assert.deepEqual(shared.map(([name]) => name), ["Receipt 22-12-2026 14-35.pdf"]);
});

test("a failed share: the line, no tick, and the next tap takes the line away", async () => {
  const sheet = await openSheet();
  assert.equal(sheet.alert(), "");
  shareError = failure("NotAllowedError");
  sheet.tap();
  await sheet.settled();
  assert.deepEqual([sheet.alert(), sheet.button()["data-file-phase"], sheet.button().disabled], [FAILED, "idle", false]);
  shareError = null;
  sheet.tap();
  assert.deepEqual([sheet.button()["data-file-phase"], sheet.alert()], ["busy", ""]);
  await sheet.settled();
  assert.deepEqual([sheet.button()["data-file-phase"], shared.length], ["done", 1]);
});

test("a share sheet closed without sharing (AbortError) shows nothing and gives no tick", async () => {
  const sheet = await openSheet();
  shareError = failure("AbortError");
  sheet.tap();
  await sheet.settled();
  assert.deepEqual([sheet.button()["data-file-phase"], sheet.alert(), shared], ["idle", "", []]);
});

test("a file that could not be made: the same line, and the next tap makes it and shares it", async () => {
  const noFonts = mock.method(globalThis, "fetch", async () => { throw new TypeError("test: no fonts"); });
  const sheet = await openSheet();
  assert.equal(sheet.alert(), FAILED);
  noFonts.mock.restore();
  sheet.tap();
  await sheet.settled();
  assert.deepEqual([sheet.alert(), shared.length], ["", 1]);
});
