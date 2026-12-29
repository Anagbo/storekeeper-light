import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";
import { product } from "./helpers/builders.js";

// Home (22): the amber Needs attention card (rules_global.needs_attention_list). Its place above the sync notice is in
// stockScreensEdge.test.js; the order and the 3 rows are in needsAttentionList.test.js.
const item = (name, onHandMilli, more = {}) => product({ name, trackStock: true, onHandMilli, lowStockAtMilli: 3000, ...more });

async function show(products) {
  const { default: StockNotice, stockAttention } = await loadJsx("src/pos/StockNotice.jsx");
  const opened = [];
  const view = render({ type: StockNotice, props: { attention: stockAttention(products), onNavigate: (...args) => opened.push(args) } });
  const nodes = [...walk(view.tree)].filter((node) => node.props);
  const marked = (mark) => nodes.filter((node) => node.props[mark] !== undefined);
  return {
    text: textOf(view.tree),
    opened,
    buttons: nodes.filter((node) => node.type === "button"),
    total: textOf(marked("data-stock-total")[0]),
    rows: marked("data-stock-row").map((row) => [...walk(row)].filter((node) => node.props?.["data-stock-name"] !== undefined || node.props?.["data-stock-chip"] !== undefined).map(textOf))
  };
}

test("one row per item: the name and its tag, the total, and one button (the rows are not buttons)", async () => {
  const card = await show([item("Coffee", 3000), item("Rice", 2500, { unit: "kg" }), item("Sugar", 0), item("Bread", 20000), product({ name: "Soap" })]);
  assert.deepEqual(card.rows, [["Sugar", "None left"], ["Rice", "2.5 kg left"], ["Coffee", "3 left"]]);
  assert.equal(card.total, "3");
  assert.equal(card.buttons.length, 1);
  assert.equal(textOf(card.buttons[0]), "See low stock");
  assert.match(card.text, /^Needs attention\u00a03/);
});

test("low items only: See low stock opens 39 on Low stock", async () => {
  const card = await show([item("Coffee", 3000), item("Bread", 20000)]);
  assert.deepEqual(card.rows, [["Coffee", "3 left"]]);
  card.buttons[0].props.onClick();
  assert.deepEqual(card.opened, [["MyItems", { itemsFilter: "low" }]]);
});

test("hidden when nothing needs attention or no item is counted", async () => {
  for (const products of [[], [product({ name: "Soap" })], [item("Bread", 20000)]]) {
    const card = await show(products);
    assert.equal(card.text, "");
    assert.equal(card.buttons.length, 0);
  }
});

test("more than three: three rows, the total counts all, no line about the others", async () => {
  const card = await show(["A", "B", "C", "D", "E", "F"].map((name) => item(name, 1000)));
  assert.deepEqual(card.rows.map(([name]) => name), ["A", "B", "C"]);
  assert.equal(card.total, "6");
  assert.doesNotMatch(card.text, /more/);
});

test("only finished items: the button opens None left, so the list is not empty", async () => {
  const card = await show([item("Rice", -1000)]);
  assert.deepEqual(card.rows, [["Rice", "None left"]]);
  card.buttons[0].props.onClick();
  assert.deepEqual(card.opened, [["MyItems", { itemsFilter: "none" }]]);
});

test("finished and low together: the button opens None left", async () => {
  const card = await show([item("Coffee", 1000), item("Rice", 0)]);
  card.buttons[0].props.onClick();
  assert.deepEqual(card.opened, [["MyItems", { itemsFilter: "none" }]]);
});
