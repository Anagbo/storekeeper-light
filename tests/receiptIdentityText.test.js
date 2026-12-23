import assert from "node:assert/strict";
import { test } from "node:test";
import { updateShopState } from "../src/db/shopState.js";
import { buildCustomerBalanceReceipt, buildDebtAddedReceipt, buildPaymentReceipt } from "../src/pos/paymentReceipts.js";
import { buildCreditSaleReceipt, buildSaleReceiptFromTransaction } from "../src/pos/receiptTemplates.js";

// rules_global.receipt_identity: “Receipt from {shop}”, the address (when filled), the phone (when filled),
// “Receipt no. {code}-{letter}-{number}” (sales with a number only), then the date and time and the rest
// as ITEM 37. Example: Receipt from Test Shop / Madina Market, Accra / 024 000 0000 / Receipt no.
// K7M2-A-0042 / 15/12/2026, 04:48.

const AT = new Date(2026, 11, 15, 4, 48).getTime();
const BOTH = { address: "Madina Market, Accra", phone: "024 000 0000" };
const sale = (extra = {}) => ({
  id: "t1", type: "sale", amountPesewas: 1200, total_amount: 1200, payment_method: "cash", paymentType: "cash",
  cashReceivedPesewas: 1200, momoReceivedPesewas: 0, items_json: "[]", createdAt: AT, updatedAt: AT, ...extra
});
const head = (text, count) => text.split("\n").slice(0, count);

test("a sale: all lines in the contract's order (the example)", () => {
  const text = buildSaleReceiptFromTransaction(sale({ receipt_no: "K7M2-A-0042" }), "Test Shop", { shopDetails: BOTH });
  assert.deepEqual(head(text, 5), ["Receipt from Test Shop", "Madina Market, Accra", "024 000 0000", "Receipt no. K7M2-A-0042", "15/12/2026, 04:48"]);
  assert.match(text, /Total: GH₵12\.00\nPaid: Cash GH₵12\.00\nThank you!$/);
});

test("a sale without the address, without the phone, without either", () => {
  const withNumber = sale({ receipt_no: "K7M2-AB-10000" });
  assert.deepEqual(head(buildSaleReceiptFromTransaction(withNumber, "Test Shop", { shopDetails: { phone: "024 000 0000" } }), 4),
    ["Receipt from Test Shop", "024 000 0000", "Receipt no. K7M2-AB-10000", "15/12/2026, 04:48"]);
  assert.deepEqual(head(buildSaleReceiptFromTransaction(withNumber, "Test Shop", { shopDetails: { address: "Madina", phone: "  " } }), 4),
    ["Receipt from Test Shop", "Madina", "Receipt no. K7M2-AB-10000", "15/12/2026, 04:48"]);
  assert.deepEqual(head(buildSaleReceiptFromTransaction(withNumber, "Test Shop", { shopDetails: {} }), 3),
    ["Receipt from Test Shop", "Receipt no. K7M2-AB-10000", "15/12/2026, 04:48"]);
});

test("an old sale (no number) leaves the Receipt no. line out, never an invented one", () => {
  const text = buildSaleReceiptFromTransaction(sale(), "Test Shop", { shopDetails: BOTH });
  assert.deepEqual(head(text, 4), ["Receipt from Test Shop", "Madina Market, Accra", "024 000 0000", "15/12/2026, 04:48"]);
  assert.doesNotMatch(text, /Receipt no\./);
  assert.doesNotMatch(buildSaleReceiptFromTransaction(sale({ receipt_no: "bad number" }), "Test Shop", { shopDetails: {} }), /Receipt no\./, "a value the server would refuse is never printed");
});

test("the address and phone come from the open shop when the caller gives none", () => {
  updateShopState(BOTH);
  try {
    assert.deepEqual(head(buildSaleReceiptFromTransaction(sale({ receipt_no: "K7M2-A-0001" }), "Test Shop"), 4),
      ["Receipt from Test Shop", "Madina Market, Accra", "024 000 0000", "Receipt no. K7M2-A-0001"]);
  } finally {
    updateShopState({ address: "", phone: "" });
  }
});

test("the credit sale receipt of 31 has the number of its sale", () => {
  const transaction = sale({ paymentType: "credit", creditExtendedPesewas: 1200, cashReceivedPesewas: 0, receipt_no: "K7M2-B-0007" });
  const text = buildCreditSaleReceipt({
    saleTransaction: transaction, amountPesewas: 1200, initialPaymentParts: [], initialPaymentPesewas: 0, totalDebtPesewas: 1200, debtAfter: null
  }, "Test Shop", { shopDetails: BOTH });
  assert.deepEqual(head(text, 5), ["Receipt from Test Shop", "Madina Market, Accra", "024 000 0000", "Receipt no. K7M2-B-0007", "15/12/2026, 04:48"]);
});

test("payment received, balance and debt added get the address and phone, never a receipt number", () => {
  const texts = [
    buildPaymentReceipt({ shopName: "Test Shop", customerName: "Ama", timestamp: AT, cashPesewas: 500, remainingPesewas: 700, shopDetails: BOTH }),
    buildCustomerBalanceReceipt({ shopName: "Test Shop", customerName: "Ama", timestamp: AT, balancePesewas: 700, shopDetails: BOTH }),
    buildDebtAddedReceipt({ shopName: "Test Shop", customerName: "Ama", timestamp: AT, addedPesewas: 700, balancePesewas: 700, shopDetails: BOTH })
  ];
  for (const text of texts) {
    assert.deepEqual(head(text, 3), ["Receipt from Test Shop", "Madina Market, Accra", "024 000 0000"]);
    assert.doesNotMatch(text, /Receipt no\./);
  }
});
