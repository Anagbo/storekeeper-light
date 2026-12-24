import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { buildSaleReceiptMessage, getSaleReceiptDetails } from "../src/pos/saleReceipt.js";
import { saleLine } from "./helpers/builders.js";

const transaction = {
  amountPesewas: 1300,
  payment_method: "cash",
  createdAt: Date.parse("2026-11-02T09:30:00"),
  items_json: JSON.stringify([
    saleLine({ name: "Bread", quantity: 2, totalPesewas: 1000 }),
    saleLine({ name: "Water", totalPesewas: 300 })
  ])
};

test("sale receipt details preserve item quantities, totals, payment method and timestamp", () => {
  assert.deepEqual(getSaleReceiptDetails(transaction), {
    amountPesewas: 1300,
    timestamp: transaction.createdAt,
    paymentMethod: "cash",
    cashReceivedPesewas: 1300,
    momoReceivedPesewas: 0,
    items: [
      { name: "Bread", quantityMilli: 2000, unit: "piece", amountPesewas: 1000 },
      { name: "Water", quantityMilli: 1000, unit: "piece", amountPesewas: 300 }
    ]
  });
  const message = buildSaleReceiptMessage(transaction, "Ama's Shop");
  assert.match(message, /^Sale recorded by Ama's Shop\n/);
  assert.match(message, /Bread × 2: .+10\.00/);
  assert.match(message, /Water × 1: .+3\.00/);
  assert.match(message, /Payment: Cash/);
});

test("sale receipts reject invalid sale details instead of showing an inaccurate total", () => {
  assert.throws(() => getSaleReceiptDetails({ ...transaction, amountPesewas: 1301 }), /do not match/);
  assert.throws(() => getSaleReceiptDetails({ ...transaction, payment_method: "credit" }), /payment method/);
  assert.throws(() => getSaleReceiptDetails({ ...transaction, items_json: "not json" }), /valid JSON/);
});

test("credit split sale receipts reconcile paid Cash and MoMo against the owed remainder", () => {
  const creditSplit = {
    ...transaction,
    amountPesewas: 10000,
    payment_method: "split",
    cashReceivedPesewas: 2000,
    momoReceivedPesewas: 3000,
    creditExtendedPesewas: 5000,
    items_json: JSON.stringify([saleLine({ name: "Sale", totalPesewas: 10000 })])
  };

  assert.deepEqual(getSaleReceiptDetails(creditSplit), {
    amountPesewas: 10000,
    timestamp: transaction.createdAt,
    paymentMethod: "split",
    cashReceivedPesewas: 2000,
    momoReceivedPesewas: 3000,
    items: [{ name: "Sale", quantityMilli: 1000, unit: "piece", amountPesewas: 10000 }]
  });
  assert.throws(() => getSaleReceiptDetails({ ...creditSplit, creditExtendedPesewas: 4000 }), /payment method/);
});

test("sell result renders split entries like the collection result", () => {
  const source = readFileSync(new URL("../src/pos/SaleRecorded.jsx", import.meta.url), "utf8");
  assert.match(source, /t\("saleRecorded\.method\.cash"\)/);
  assert.match(source, /t\("saleRecorded\.method\.momo"\)/);
  // Owe line on 30 (17 Nov 2026): a label-value row, "{Name} owes" over "from this sale".
  // sweep_30b point 42 (24 Dec 2026): the whole name, not its first 10 characters.
  assert.match(source, /t\("saleRecorded\.owesLabel", \{ name: displayName\(customerName\) \}\)/);
  assert.match(source, /t\("saleRecorded\.fromThisSale"\)/);
  assert.match(source, /border-t-2 border-dashed border-edge-dim/);
});
