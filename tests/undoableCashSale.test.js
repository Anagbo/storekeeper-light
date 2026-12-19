import assert from "node:assert/strict";
import { test } from "node:test";
import { isUndoableCashSale } from "../src/pos/saleView.js";
import { sale, saleLine } from "./helpers/builders.js";

// rules_global.undo_cash_sale point 1: only a sale paid in cash, all of it, may be undone.

test("a cash sale can be undone: typed on the keypad with or without items, with items, with a note", () => {
  assert.equal(isUndoableCashSale(sale()), true, "keypad, no items");
  assert.equal(isUndoableCashSale(sale({ items: [saleLine({ productId: null, name: "Other amount", unitPricePesewas: 1000 }, { saved: true })] })), true, "keypad amount with a line");
  assert.equal(isUndoableCashSale(sale({ items: [saleLine({ quantity: 2 }, { saved: true })] })), true, "items");
  assert.equal(isUndoableCashSale(sale({ note: "For the church" })), true, "a note");
});

test("MoMo, split and credit sales cannot", () => {
  const momoVerification = "merchant_confirmed";
  assert.equal(isUndoableCashSale(sale({ paymentType: "momo", momoVerification })), false, "MoMo");
  const split = { cashReceivedPesewas: 400, momoReceivedPesewas: 600, momoVerification };
  assert.equal(isUndoableCashSale(sale({ ...split, paymentType: "split" })), false, "split");
  assert.equal(isUndoableCashSale(sale({ ...split, payment_method: "cash", paymentType: "cash" })), false, "a MoMo part under the method cash");
  assert.equal(isUndoableCashSale(sale({ paymentType: "credit", creditExtendedPesewas: 1000 })), false, "credit");
  assert.equal(isUndoableCashSale(sale({ paymentType: "credit", payment_method: "cash", cashReceivedPesewas: 1000 })), false, "credit paid in full in cash");
  assert.equal(isUndoableCashSale(sale({ type: "installment_sale", paymentType: "credit", payment_method: "cash", cashReceivedPesewas: 300, creditExtendedPesewas: 700 })), false, "part payment");
});

test("records that are not a sale cannot", () => {
  for (const type of ["income", "income_reversal", "expense", "manual_debt", "supplier_payment"]) assert.equal(isUndoableCashSale(sale({ type })), false, type);
  assert.equal(isUndoableCashSale(undefined), false);
});
