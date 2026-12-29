import assert from "node:assert/strict";
import { test } from "node:test";
import { loadJsx } from "./helpers/renderJsx.js";
import { product } from "./helpers/builders.js";

// rules_global.needs_attention_list points 2, 4 and 5: which rows Home's card shows, in which order, and the total.
const item = (name, onHandMilli, lowStockAtMilli) => product({ name, trackStock: true, onHandMilli, lowStockAtMilli });
const attentionOf = async (products) => (await loadJsx("src/pos/StockNotice.jsx")).stockAttention(products);
const names = (attention) => attention.rows.map((row) => row.name);

test("finished items come first, by name; the total counts finished and low", async () => {
  const attention = await attentionOf([
    item("Apple", 100, 10000),
    item("Soap", 0, 3000),
    item("Cement", -1000, null),
    item("Nail", 9000, 3000),
    product({ name: "Uncounted", onHandMilli: 0 })
  ]);
  assert.deepEqual(names(attention), ["Cement", "Soap", "Apple"]);
  assert.equal(attention.total, 3);
});

test("low items by quantity divided by the warning level, smallest first, then by name", async () => {
  // Zinc has more left than Nail (3 against 0.9) but the smaller share of its level (0.1 against 0.9).
  const attention = await attentionOf([item("Nail", 900, 1000), item("Yam", 2000, 4000), item("Zinc", 3000, 30000)]);
  assert.deepEqual(names(attention), ["Zinc", "Yam", "Nail"]);
  const tied = await attentionOf([item("Yam", 2000, 4000), item("Apple", 5000, 10000)]);
  assert.deepEqual(names(tied), ["Apple", "Yam"]);
});

test("at most 3 rows; the total counts them all", async () => {
  const attention = await attentionOf(["E", "D", "C", "B", "A"].map((name) => item(name, 0, 3000)));
  assert.deepEqual(names(attention), ["A", "B", "C"]);
  assert.equal(attention.total, 5);
  assert.deepEqual(await attentionOf([]), { low: 0, none: 0, total: 0, rows: [] });
});
