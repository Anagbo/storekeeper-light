import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCreditSaleReceipt } from "../src/pos/receiptTemplates.js";

// ITEM 38 (owner, 15 Dec 2026): the text receipt of 31 (Saved as credit) gets ITEM 37’s item block between the
// date line and “This sale:”. Nothing else changes; a keypad-only credit sale has no block.

const AT = new Date(2026, 11, 15, 4, 48).getTime();
const line = (name, totalPesewas, { productId = `p-${name}`, quantityMilli = 1000, unit = "piece" } = {}) =>
  ({ productId, name, quantityMilli, unit, unitPricePesewas: Math.round(totalPesewas * 1000 / quantityMilli), total_amount: totalPesewas });

const credit = (lines, extra = {}) => {
  const total = lines.reduce((sum, l) => sum + l.total_amount, 0);
  return {
    amountPesewas: total, initialPaymentPesewas: 0, initialPaymentParts: [], totalDebtPesewas: total,
    debtAfter: null, installmentPlan: null, dueDate: "",
    saleTransaction: { createdAt: AT, amountPesewas: total, items_json: JSON.stringify(lines) },
    ...extra
  };
};

test("(A) all on credit: the item block between two empty lines", () => {
  const result = credit([line("Maize", 600, { quantityMilli: 2000 }), line("Sugar", 600, { unit: "kg" })]);
  assert.equal(buildCreditSaleReceipt(result, "Shop"), [
    "Receipt from Shop", "15/12/2026, 04:48", "",
    "Maize × 2: GH₵6.00", "Sugar × 1 kg: GH₵6.00", "",
    "This sale: GH₵12.00", "Balance owed as of 15/12/2026, 04:48: GH₵12.00", "Thank you!"
  ].join("\n"));
});

test("(B) part paid with a plan: block, Paid today, Next payment", () => {
  const plan = { isInstallmentPlan: true, installmentAmount: 300, nextDueDate: "2026-12-22", installmentPaymentCarryPesewas: 0 };
  const result = credit([line("Bread", 200), line("Maize", 300)], {
    initialPaymentPesewas: 200, initialPaymentParts: [{ paymentMethod: "cash", amountPesewas: 200 }],
    totalDebtPesewas: 300, debtAfter: plan, installmentPlan: plan, dueDate: "2026-12-22"
  });
  assert.equal(buildCreditSaleReceipt(result, "Shop"), [
    "Receipt from Shop", "15/12/2026, 04:48", "",
    "Bread × 1: GH₵2.00", "Maize × 1: GH₵3.00", "",
    "This sale: GH₵5.00", "Paid today: GH₵2.00 (Cash GH₵2.00)",
    "Balance owed as of 15/12/2026, 04:48: GH₵3.00", "Next payment: GH₵3.00 on 22/12/2026", "Thank you!"
  ].join("\n"));
});

test("(C) keypad credit sale: unchanged, no block and no extra empty lines", () => {
  const keypad = { createdAt: AT, amountPesewas: 2000, items_json: JSON.stringify([{ name: "Credit sale", quantityMilli: 1000, unit: "piece", total_amount: 2000 }]) };
  const result = { ...credit([]), amountPesewas: 2000, totalDebtPesewas: 2000, saleTransaction: keypad };
  assert.equal(buildCreditSaleReceipt(result, "Shop"), [
    "Receipt from Shop", "15/12/2026, 04:48", "This sale: GH₵20.00",
    "Balance owed as of 15/12/2026, 04:48: GH₵20.00", "Thank you!"
  ].join("\n"));
});

test("a 30-item credit sale lists all 30 lines between the two empty lines", () => {
  const lines = Array.from({ length: 30 }, (_, i) => line(`Item ${i + 1}`, 100 + i));
  const rows = buildCreditSaleReceipt(credit(lines), "Shop").split("\n");
  assert.equal(rows[2], "");
  assert.equal(rows[33], "");
  assert.deepEqual(rows.slice(3, 33), lines.map((l, i) => `Item ${i + 1} × 1: GH₵${(l.total_amount / 100).toFixed(2)}`));
  assert.match(rows[34], /^This sale: /);
});

test("quantities: 2.5 kg reads “2.5 kg”, a piece shows the number only", () => {
  const text = buildCreditSaleReceipt(credit([line("Rice", 500, { quantityMilli: 2500, unit: "kg" }), line("Soap", 300, { quantityMilli: 3000 })]), "Shop");
  assert.match(text, /\nRice × 2\.5 kg: GH₵5\.00\nSoap × 3: GH₵3\.00\n/);
});

test("an Other amount line is listed", () => {
  const other = { productId: null, name: "Other amount", quantityMilli: 1000, unit: "piece", unitPricePesewas: 400, total_amount: 400 };
  const text = buildCreditSaleReceipt(credit([line("Bread", 200), other]), "Shop");
  assert.match(text, /\nBread × 1: GH₵2\.00\nOther amount × 1: GH₵4\.00\n\nThis sale: GH₵6\.00\n/);
});

test("Send and Copy give the same text (one builder call each)", () => {
  const result = credit([line("Bread", 200)]);
  assert.equal(buildCreditSaleReceipt(result, "Shop"), buildCreditSaleReceipt(result, "Shop"));
});

test("a sale with no items_json key at all gives the old text", () => {
  const result = { ...credit([]), amountPesewas: 700, totalDebtPesewas: 700, saleTransaction: { createdAt: AT } };
  assert.equal(buildCreditSaleReceipt(result, "Shop"), [
    "Receipt from Shop", "15/12/2026, 04:48", "This sale: GH₵7.00",
    "Balance owed as of 15/12/2026, 04:48: GH₵7.00", "Thank you!"
  ].join("\n"));
});
