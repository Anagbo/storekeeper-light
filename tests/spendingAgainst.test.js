import assert from "node:assert/strict";
import { test } from "node:test";
import { summarizeMyMoneyChecked, spendingBreakdown } from "../src/pos/myMoneyReport.js";
import { spendingAgainst } from "../src/pos/spendingAgainst.js";

// rules_global.group_c point 2, worked out by hand. Plain records: no database.
let ids = 0;
const record = (type, amountPesewas, more = {}) => {
  ids += 1;
  return { id: `r-${ids}`, type, createdAt: ids, amountPesewas, total_amount: amountPesewas, payment_method: "cash", ...more };
};
const spent = (amountPesewas, category, more = {}) => record("expense", amountPesewas, { category, ...more });
const supplier = (amountPesewas) => record("supplier_payment", amountPesewas);
const undo = (of) => ({ id: `undo-${of.id}`, type: "income_reversal", reversalOfTransactionId: of.id, amountPesewas: of.amountPesewas });
const short = ({ rows }) => rows.map(({ category, shownPesewas, beforePesewas }) => [category, shownPesewas, beforePesewas]);

test("a row for a category on either side, ordered by this period, the other side 0; a category only before", () => {
  const result = spendingAgainst(
    [spent(500, "transport"), spent(2_000, "rent"), spent(100, "transport")],
    [spent(900, "utilities"), spent(1_500, "rent")]
  );
  assert.deepEqual(short(result), [["rent", 2_000, 1_500], ["transport", 600, 0], ["utilities", 0, 900]]);
  assert.deepEqual([result.shownTotal, result.beforeTotal, result.uncounted], [2_600, 2_400, 0]);
});

test("rows with the same amount this period go by name", () => {
  const result = spendingAgainst([spent(100, "utilities"), spent(100, "rent")], [spent(5, "transport"), spent(7, "other")]);
  assert.deepEqual(short(result).map(([category]) => category), ["rent", "utilities", "other", "transport"]);
});

test("a refund is its own category; a supplier payment is Stock; an unknown or missing category is Other", () => {
  const result = spendingAgainst(
    [spent(300, "refund"), supplier(700), spent(200, "stock"), spent(40, "lunch"), spent(5, undefined), spent(1, "other")],
    [supplier(50)]
  );
  assert.deepEqual(short(result), [["stock", 900, 50], ["refund", 300, 0], ["other", 46, 0]]);
  assert.equal(result.shownTotal, 1_246);
});

test("stock bought on credit counts only what was paid", () => {
  const result = spendingAgainst([spent(1_000, "stock", { paidAmountPesewas: 400, owedAmountPesewas: 600 })], []);
  assert.deepEqual(short(result), [["stock", 400, 0]]);
});

test("empty periods, and sales and payments of debts that are not spending", () => {
  assert.deepEqual(spendingAgainst([], []), { rows: [], shownTotal: 0, beforeTotal: 0, uncounted: 0 });
  const result = spendingAgainst([record("sale", 900), record("income", 500, { collectionType: "debt_collection" })], [spent(10, "rent")]);
  assert.deepEqual(short(result), [["rent", 0, 10]]);
  assert.equal(result.shownTotal, 0);
});

test("an undone record is taken off, on the side it is on; a category left with nothing has no row", () => {
  const gone = spent(800, "transport");
  const kept = spent(100, "rent");
  const goneBefore = supplier(60);
  // getFinancialTransactions gives every reversal to both reads.
  const reversals = [undo(gone), undo(goneBefore)];
  const result = spendingAgainst([gone, kept, ...reversals], [goneBefore, ...reversals]);
  assert.deepEqual(short(result), [["rent", 100, 0]]);
  assert.deepEqual([result.shownTotal, result.beforeTotal], [100, 0]);
});

test("a record that does not add up is left out and counted; a bad sale is not told here", () => {
  const warn = console.warn;
  console.warn = () => assert.fail("nothing is logged");
  try {
    const result = spendingAgainst(
      [spent(-900, "transport"), spent(100, "rent"), record("sale", 900, { cashReceivedPesewas: 100 })],
      [record("supplier_payment", -5), spent(20, "rent")]
    );
    assert.deepEqual(short(result), [["rent", 100, 20]]);
    assert.deepEqual([result.shownTotal, result.beforeTotal, result.uncounted], [100, 20, 2]);
  } finally {
    console.warn = warn;
  }
});

test("random shops: each side's Total is Money spent of My money, and the rows add up to it", () => {
  let seed = 7;
  const random = (n) => { seed = (seed * 48_271) % 2_147_483_647; return seed % n; };
  const categories = ["stock", "transport", "rent", "utilities", "refund", "other", "lunch", undefined];
  const shop = () => {
    const records = Array.from({ length: 5 + random(60) }, () => {
      const amount = 1 + random(1_000_000);
      const kind = random(10);
      if (kind === 0) return record("sale", amount);
      if (kind === 1) return supplier(amount);
      if (kind === 2) return spent(amount, "stock", { paidAmountPesewas: random(amount + 1) });
      return spent(amount, categories[random(categories.length)], random(2) ? { payment_method: "momo" } : {});
    });
    return [...records, ...records.filter(() => random(8) === 0).map(undo)];
  };
  for (let run = 0; run < 200; run += 1) {
    const sides = [shop(), shop()];
    const result = spendingAgainst(...sides);
    for (const [index, total, key] of [[0, result.shownTotal, "shownPesewas"], [1, result.beforeTotal, "beforePesewas"]]) {
      const { summary, countable } = summarizeMyMoneyChecked(sides[index]);
      assert.equal(total, summary.moneySpent, `run ${run}`);
      assert.equal(result.rows.reduce((sum, row) => sum + row[key], 0), summary.moneySpent, `run ${run}`);
      const mine = spendingBreakdown(countable, summary.moneySpent);
      assert.deepEqual(result.rows.filter((row) => row[key] > 0).map((row) => [row.category, row[key]]).sort(), mine.rows.map((row) => [row.category, row.pesewas]).sort(), `run ${run}`);
    }
  }
});
