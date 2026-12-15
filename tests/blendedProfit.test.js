import assert from "node:assert/strict";
import test from "node:test";
import { blendedProfit, estimatedProfitOf, roundHalfUpDiv } from "../src/lib/blendedProfit.js";
import { getItemProfit } from "../src/lib/itemProfit.js";
import { summarizeMyMoneyChecked } from "../src/pos/myMoneyReport.js";
import { productIdFor, saleLine } from "./helpers/builders.js";

// rules_global.blended_profit: the one pure rule behind Estimated profit (My money and All shops).
const run = (fields) => blendedProfit({ otherCosts: 0, stockBought: 0, corrected: 0, ...fields });

test("the contract's worked example: S 1,000.00, Sc 900.00, Pc 225.00 gives 250.00 before Other and Corrected", () => {
  const result = run({ sales: 100000, countedSales: 90000, countedProfit: 22500, stockBought: 70000 });
  assert.equal(result.method, "blended");
  assert.equal(result.amount, 25000);
  assert.equal(result.coverage, 0.9);
});

test("coverage exactly one half uses the blended figure; just below uses cash", () => {
  assert.deepEqual(run({ sales: 1000, countedSales: 500, countedProfit: 100, stockBought: 600 }), { amount: 200, method: "blended", coverage: 0.5 });
  const below = run({ sales: 1000, countedSales: 499, countedProfit: 100, stockBought: 600 });
  assert.equal(below.method, "cash");
  assert.equal(below.amount, 1000 - 600);
  // Odd sales: 2 × Sc >= S decides, with no rounding of the half.
  assert.equal(run({ sales: 1001, countedSales: 500, countedProfit: 100, stockBought: 0 }).method, "cash");
  assert.equal(run({ sales: 1001, countedSales: 501, countedProfit: 100, stockBought: 0 }).method, "blended");
});

test("Sc 0 and S 0 use the cash-based figure", () => {
  assert.deepEqual(run({ sales: 5000, countedSales: 0, countedProfit: 0, stockBought: 3000, otherCosts: 500, corrected: 200 }), { amount: 1300, method: "cash", coverage: 0 });
  assert.deepEqual(run({ sales: 0, countedSales: 0, countedProfit: 0, stockBought: 3000, otherCosts: 500 }), { amount: -3500, method: "cash", coverage: null });
});

test("Other and Corrected are taken off once, after the scaling; stock bought is not used by the blended figure", () => {
  const result = run({ sales: 100000, countedSales: 90000, countedProfit: 22500, otherCosts: 4000, corrected: 1000, stockBought: 99999 });
  assert.deepEqual([result.method, result.amount], ["blended", 25000 - 4000 - 1000]);
  const cash = run({ sales: 100000, countedSales: 10000, countedProfit: 2500, otherCosts: 4000, corrected: 1000, stockBought: 60000 });
  assert.deepEqual([cash.method, cash.amount], ["cash", 100000 - 60000 - 4000 - 1000]);
});

test("a negative counted profit is scaled like a positive one", () => {
  assert.equal(run({ sales: 100000, countedSales: 80000, countedProfit: -8000 }).amount, -10000);
});

test("rounding is half up toward plus infinity, both signs, exact ties and non-ties (build decision 4)", () => {
  const cases = [[5n, 2n, 3n], [-5n, 2n, -2n], [-7n, 2n, -3n], [7n, 2n, 4n], [-3n, 2n, -1n], [7n, 4n, 2n], [-7n, 4n, -2n], [5n, 4n, 1n], [-5n, 4n, -1n], [6n, 3n, 2n], [-6n, 3n, -2n], [0n, 3n, 0n]];
  for (const [a, b, expected] of cases) assert.equal(roundHalfUpDiv(a, b), expected, `${a}/${b}`);
  // Through the rule: Pc × S / Sc = 2.5, −2.5, 1.75, −1.75.
  assert.equal(run({ sales: 5, countedSales: 4, countedProfit: 2 }).amount, 3);
  assert.equal(run({ sales: 5, countedSales: 4, countedProfit: -2 }).amount, -2);
  assert.equal(run({ sales: 7, countedSales: 4, countedProfit: 1 }).amount, 2);
  assert.equal(run({ sales: 7, countedSales: 4, countedProfit: -1 }).amount, -2);
});

test("rounded once: the margin is never rounded on its own", () => {
  // 10001 × 100000 / 60000 = 16668.33 → 16668 (a margin rounded first, 0.1667, would give 16670).
  assert.equal(run({ sales: 100000, countedSales: 60000, countedProfit: 10001 }).amount, 16668);
});

test("large values: BigInt maths past the Number range of Pc × S", () => {
  const result = run({ sales: 4_000_000_000_000_000, countedSales: 3_000_000_000_000_000, countedProfit: 1_000_000_000_000_001 });
  // 1,000,000,000,000,001 × 4 / 3 = 1,333,333,333,333,334.67
  assert.equal(result.amount, 1_333_333_333_333_335);
  assert.throws(() => run({ sales: 9_000_000_000_000_000, countedSales: 5_000_000_000_000_000, countedProfit: 9_000_000_000_000_000 }), RangeError);
  assert.throws(() => run({ sales: 1.5, countedSales: 1, countedProfit: 1 }), RangeError);
});

test("Sc above S (data that does not tie) scales by 1, never down (build decision 5)", () => {
  assert.deepEqual(run({ sales: 1000, countedSales: 1200, countedProfit: 300, otherCosts: 50 }), { amount: 250, method: "blended", coverage: 1.2 });
});

// From the records: S and Sc follow one reversal rule; a credit sale is in both; an Other amount line and a
// keypad-only sale are in S only.
const line = (n, price, quantity, cost) => saleLine({ productId: productIdFor(n), name: `Item ${n}`, quantity, unitPricePesewas: price, cost }, { saved: true });
const sale = (id, lines, extra = {}) => {
  const amount = lines.reduce((sum, item) => sum + item.total_amount, 0);
  return { id, type: "sale", paymentType: "cash", amountPesewas: amount, items_json: JSON.stringify(lines), createdAt: 1, ...extra };
};
const figures = (records) => {
  const { summary, countable } = summarizeMyMoneyChecked(records);
  const items = getItemProfit(countable, []);
  return { summary, items, estimated: estimatedProfitOf(summary, items) };
};

test("a reversed sale is left out of S and of Sc in the same way", () => {
  const { summary, items, estimated } = figures([
    sale("a", [line(1, 1000, 1, 600)]),
    sale("gone", [line(1, 5000, 1, 100)]),
    { id: "r", type: "income_reversal", reversalOfTransactionId: "gone", amountPesewas: 5000, createdAt: 2 }
  ]);
  assert.deepEqual([summary.sales, items.countedSalesPesewas, items.profitPesewas], [1000, 1000, 400]);
  assert.deepEqual([estimated.method, estimated.amount], ["blended", 400]);
});

test("a credit sale is in S and in Sc", () => {
  const credit = sale("c", [line(1, 2000, 1, 1500)], { paymentType: "credit", cashReceivedPesewas: 500, creditExtendedPesewas: 1500 });
  const { summary, items, estimated } = figures([credit]);
  assert.deepEqual([summary.sales, items.countedSalesPesewas], [2000, 2000]);
  assert.equal(estimated.amount, 500);
});

test("an Other amount line and a keypad-only sale count in S but not in Sc", () => {
  const other = saleLine({ productId: null, name: "Other amount", unitPricePesewas: 300, cost: null }, { saved: true });
  const { summary, items, estimated } = figures([
    sale("a", [line(1, 1000, 1, 800), other]),
    { id: "k", type: "sale", paymentType: "cash", amountPesewas: 200, createdAt: 1 }
  ]);
  assert.deepEqual([summary.sales, items.countedSalesPesewas, items.profitPesewas], [1500, 1000, 200]);
  // 200 × 1500 / 1000 = 300.
  assert.deepEqual([estimated.method, estimated.amount], ["blended", 300]);
});
