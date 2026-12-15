import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { buildSaleReceiptFromTransaction } from "../src/pos/receiptTemplates.js";
import { formatQuantity } from "../src/lib/quantity.js";
import { findButton, flushEffects, loadJsx, render } from "./helpers/renderJsx.js";

// ITEM 37 (owner, 15 Dec 2026, from a WhatsApp mock): the text receipt of Sale recorded (30) lists every sale
// line between two empty lines, and “Now owes: {amount}” directly under Owed (the person’s balance after the
// sale, Sale recorded’s Now owes). The first two lines, Total, Paid, Owed and Thank you! are unchanged; a
// keypad-only sale has no item block and no extra empty line. Pure tests of the text, then Send and Copy on 30.

const AT = new Date(2026, 11, 15, 4, 48).getTime();
const line = (name, totalPesewas, { productId = `p-${name}`, quantityMilli = 1000, unit = "piece" } = {}) =>
  ({ productId, name, quantityMilli, unit, unitPricePesewas: Math.round(totalPesewas * 1000 / quantityMilli), total_amount: totalPesewas });

const OWNER_LINES = [
  line("Motorbike tyre 130/70-12", 4500),
  line("Bread", 200),
  line("Maize", 300),
  line("Sugar", 600, { unit: "kg" })
];

// Cash GH₵20.00 + MoMo GH₵35.00 + GH₵1.00 owed (a split on 16 with an Owe part, shown on 30).
const OWNER_SALE = {
  id: "sale-37", type: "installment_sale", paymentType: "credit", payment_method: "split",
  amountPesewas: 5600, total_amount: 5600, cashReceivedPesewas: 2000, momoReceivedPesewas: 3500, creditExtendedPesewas: 100,
  customer_name: "Ben", createdAt: AT, items_json: JSON.stringify(OWNER_LINES)
};

const OWNER_TEXT = [
  "Receipt from Test Shop",
  "15/12/2026, 04:48",
  "",
  "Motorbike tyre 130/70-12 × 1: GH₵45.00",
  "Bread × 1: GH₵2.00",
  "Maize × 1: GH₵3.00",
  "Sugar × 1 kg: GH₵6.00",
  "",
  "Total: GH₵56.00",
  "Paid: Cash GH₵20.00, MoMo GH₵35.00",
  "Owed: GH₵1.00",
  "Now owes: GH₵4.00",
  "Thank you!"
].join("\n");

const cashSale = (lines, extra = {}) => ({
  id: "sale-cash", type: "sale", paymentType: "cash", payment_method: "cash",
  amountPesewas: lines.reduce((sum, l) => sum + l.total_amount, 0) || extra.amountPesewas,
  cashReceivedPesewas: lines.reduce((sum, l) => sum + l.total_amount, 0) || extra.amountPesewas, momoReceivedPesewas: 0,
  createdAt: AT, items_json: JSON.stringify(lines), ...extra
});

test("the owner’s confirmed text: items, split payment, Owed and Now owes", () => {
  assert.equal(buildSaleReceiptFromTransaction(OWNER_SALE, "Test Shop", { nowOwesPesewas: 400 }), OWNER_TEXT);
});

test("items only (cash): the item block between two empty lines, no Owed, no Now owes", () => {
  const text = buildSaleReceiptFromTransaction(cashSale([line("Bread", 200), line("Maize", 300)]), "Test Shop", { nowOwesPesewas: 400 });
  assert.equal(text, ["Receipt from Test Shop", "15/12/2026, 04:48", "", "Bread × 1: GH₵2.00", "Maize × 1: GH₵3.00", "", "Total: GH₵5.00", "Paid: Cash GH₵5.00", "Thank you!"].join("\n"));
});

test("split payment with nothing owed: Paid names both parts; neither Owed nor Now owes", () => {
  const sale = { ...cashSale([line("Bread", 500)]), payment_method: "split", paymentType: "split", cashReceivedPesewas: 200, momoReceivedPesewas: 300 };
  const text = buildSaleReceiptFromTransaction(sale, "Test Shop", { nowOwesPesewas: 900 });
  assert.match(text, /\nPaid: Cash GH₵2\.00, MoMo GH₵3\.00\nThank you!$/);
  assert.doesNotMatch(text, /Owed|Now owes/);
});

test("a keypad-only cash sale: exactly as before (no item block, no empty line)", () => {
  const text = buildSaleReceiptFromTransaction(cashSale([], { amountPesewas: 700 }), "Test Shop");
  assert.equal(text, ["Receipt from Test Shop", "15/12/2026, 04:48", "Total: GH₵7.00", "Paid: Cash GH₵7.00", "Thank you!"].join("\n"));
});

test("a keypad-only sale with a part owed: its saved description line is not listed; Owed then Now owes", () => {
  // recordCreditSale saves a keypad credit sale with one description line and no productId.
  const sale = { ...OWNER_SALE, items_json: JSON.stringify([{ name: "Sale", quantityMilli: 1000, unit: "piece", total_amount: 5600 }]) };
  const text = buildSaleReceiptFromTransaction(sale, "Test Shop", { nowOwesPesewas: 100 });
  assert.equal(text, ["Receipt from Test Shop", "15/12/2026, 04:48", "Total: GH₵56.00", "Paid: Cash GH₵20.00, MoMo GH₵35.00", "Owed: GH₵1.00", "Now owes: GH₵1.00", "Thank you!"].join("\n"));
});

test("Owed without a known balance after the sale: no Now owes line (never a guessed figure)", () => {
  const text = buildSaleReceiptFromTransaction(OWNER_SALE, "Test Shop");
  assert.match(text, /\nOwed: GH₵1\.00\nThank you!$/);
  assert.doesNotMatch(text, /Now owes/);
});

test("a decimal quantity reads with its unit, as on Sale recorded", () => {
  const sugar = line("Sugar", 750, { unit: "kg", quantityMilli: 1500 });
  const text = buildSaleReceiptFromTransaction(cashSale([sugar]), "Test Shop");
  assert.ok(text.includes(`\nSugar × ${formatQuantity(1500, "kg")}: GH₵7.50\n`), text);
  assert.match(text, /\nSugar × 1\.5 kg: GH₵7\.50\n/);
});

test("a long item name is written in full", () => {
  const name = "Super long imported motorbike inner tube with valve, size 130/70-12, red box";
  const text = buildSaleReceiptFromTransaction(cashSale([line(name, 1234)]), "Test Shop");
  assert.ok(text.includes(`\n${name} × 1: GH₵12.34\n`));
});

test("30 items: every line is listed, nothing cut", () => {
  const lines = Array.from({ length: 30 }, (_, index) => line(`Item number ${index + 1} with a longer name`, 1000 + index));
  const text = buildSaleReceiptFromTransaction(cashSale(lines), "Test Shop");
  for (const l of lines) assert.ok(text.includes(`\n${l.name} × 1: `), l.name);
  assert.equal(text.split("\n").filter((row) => / × 1: GH₵/.test(row)).length, 30);
  assert.match(text, /\nThank you!$/);
});

test("the Other amount line is listed with the word Sale recorded shows", () => {
  const other = line("Other amount", 200, { productId: null });
  const text = buildSaleReceiptFromTransaction(cashSale([line("Bread", 500), other]), "Test Shop");
  assert.match(text, /\nBread × 1: GH₵5\.00\nOther amount × 1: GH₵2\.00\n\nTotal: GH₵7\.00\n/);
});

// Send receipt and Copy receipt on 30 give the same text: the owner’s text, with Now owes from the
// sale’s credit result (the figure 30 shows).
const realNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
const realWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
afterEach(() => {
  Object.defineProperty(globalThis, "navigator", realNavigator);
  if (realWindow) Object.defineProperty(globalThis, "window", realWindow);
  else delete globalThis.window;
});

test("30: Send receipt and Copy receipt give the same text", async () => {
  const calls = { share: [], copy: [] };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: {
    onLine: true, userAgent: "Mozilla/5.0 (Linux; Android 13; Phone) Mobile",
    share: async (data) => { calls.share.push(data.text); },
    clipboard: { writeText: async (text) => { calls.copy.push(text); } }
  } });
  const win = new EventTarget();
  win.open = () => {};
  Object.defineProperty(globalThis, "window", { value: win, configurable: true });
  const { default: SaleRecorded } = await loadJsx("src/pos/SaleRecorded.jsx", { VITE_ENABLE_POS_RECEIPTS: "true" });
  const view = render({ type: SaleRecorded, props: {
    transaction: OWNER_SALE, creditResult: { totalDebtPesewas: 400, previousDebtPesewas: 300 }, shopName: "Test Shop", onDone() {}, onNewSale() {}
  } });
  flushEffects(view);
  await findButton(view.tree, "Send receipt").props.onClick();
  await findButton(view.tree, "Copy receipt").props.onClick();
  assert.deepEqual(calls.share, [OWNER_TEXT]);
  assert.deepEqual(calls.copy, [OWNER_TEXT]);
});
