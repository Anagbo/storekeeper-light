import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, mock, test } from "node:test";
import { findButton, flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// rules_global.invoice, FAILED SHARE LINE (owner, 26 Dec 2026): what the Invoice sheet says when its file could not be
// made, shared or saved. The real sheet, builder and shareInvoice; the share sheet and the download are fakes.
const FAILED = "Could not share this invoice. Try again.";
const OLD = "This screen could not load.";
const SALE = {
  id: "sale-1", type: "installment_sale", paymentType: "credit", payment_method: "cash", amountPesewas: 5000, total_amount: 5000,
  cashReceivedPesewas: 2000, momoReceivedPesewas: 0, creditExtendedPesewas: 3000, customer_name: "Kofi", items_json: "[]",
  itemDescription: "Sale", dueDate: "2027-01-08", createdAt: new Date(2026, 11, 22, 14, 35).getTime(), invoice_no: "INV-K7M2-A-0001"
};

globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
let m;
let shareError;
let shared;
before(async () => {
  m = await loadJsx("tests/helpers/invoiceEntry.js");
  await m.startShops();
  await m.db.transactions.put(SALE);
  Object.defineProperty(navigator, "canShare", { configurable: true, value: () => true });
  Object.defineProperty(navigator, "share", { configurable: true, value: async ({ files }) => { if (shareError) throw shareError; shared.push(files[0].name); } });
});
after(() => { m?.db.close(); m?.appDb.close(); });
beforeEach(() => {
  shareError = null;
  shared = [];
  mock.method(console, "error", () => {});
  // A refused share saves the file instead (shareInvoice.js): here that fails too.
  mock.method(URL, "createObjectURL", () => { throw new Error("test: not saved"); });
});
afterEach(() => mock.restoreAll());

async function until(check, what) {
  for (let tries = 0; tries < 400; tries += 1) {
    const found = check();
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return assert.fail(what);
}

async function openSheet() {
  const view = render({ type: m.InvoiceSheet, props: { saleId: "sale-1", invoiceNo: SALE.invoice_no, onClose() {} } });
  flushEffects(view, { tracked: true });
  const button = () => [...walk(view.rerender().tree)].find((node) => node.type === "button" && node.props["data-invoice-share"] !== undefined).props;
  await until(() => !button().disabled, "Share can be tapped");
  return {
    button,
    alert: () => textOf([...walk(view.rerender().tree)].filter((node) => node.props?.role === "alert")),
    all: () => textOf(view.rerender().tree),
    tap: () => button().onClick(),
    settled: () => until(() => button()["data-file-phase"] !== "busy", "the tap has ended")
  };
}
const failure = (name) => Object.assign(new Error(`test: ${name}`), { name });

test("a failed share: the new line, no tick, and Share can be tapped again; the next tap takes the line away", async () => {
  const sheet = await openSheet();
  assert.equal(sheet.alert(), "");
  shareError = failure("NotAllowedError");
  sheet.tap();
  await sheet.settled();
  assert.equal(sheet.alert(), FAILED);
  assert.equal(sheet.all().includes(OLD), false);
  assert.deepEqual([sheet.button()["data-file-phase"], sheet.button().disabled], ["idle", false]);

  shareError = null;
  sheet.tap();
  assert.deepEqual([sheet.button()["data-file-phase"], sheet.alert()], ["busy", ""], "gone at the tap");
  await sheet.settled();
  assert.deepEqual([sheet.button()["data-file-phase"], sheet.alert(), shared], ["done", "", ["INV-K7M2-A-0001.pdf"]]);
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
  sheet.tap();
  await sheet.settled();
  assert.deepEqual([sheet.alert(), sheet.button().disabled], [FAILED, false], "still not made");

  noFonts.mock.restore();
  sheet.tap();
  await sheet.settled();
  assert.deepEqual([sheet.alert(), shared], ["", ["INV-K7M2-A-0001.pdf"]]);
  assert.match(sheet.all(), /Balance owed₵30\.00/, "the figures are there now");
});

test("a sale that cannot be read is not a failed share: the screen's own line, and no Share", async () => {
  const view = render({ type: m.InvoiceSheet, props: { saleId: "no-such-sale", invoiceNo: SALE.invoice_no, onClose() {} } });
  flushEffects(view, { tracked: true });
  await until(() => textOf(view.rerender().tree).includes(OLD), "the old line");
  assert.equal(textOf(view.tree).includes(FAILED), false);
  assert.equal(findButton(view.tree, "Share").props.disabled, true);
});
