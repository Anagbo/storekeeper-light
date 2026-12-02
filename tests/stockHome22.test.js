import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";
import { product } from "./helpers/builders.js";

// Home (22): the amber Needs attention card. Its place above the sync notice is in stockScreensEdge.test.js.
const item = (name, onHandMilli) => product({ name, trackStock: true, onHandMilli, lowStockAtMilli: 3000 });

async function show(products) {
  const { default: StockNotice, stockAttention } = await loadJsx("src/pos/StockNotice.jsx");
  const opened = [];
  const view = render({ type: StockNotice, props: { attention: stockAttention(products), onNavigate: (...args) => opened.push(args) } });
  const nodes = [...walk(view.tree)].filter((node) => node.props);
  return { text: textOf(view.tree), opened, button: nodes.find((node) => node.type === "button") };
}

test("one low item: shown, and See low stock opens 39 on Low stock", async () => {
  const card = await show([item("Coffee", 3000), item("Bread", 20000), product({ name: "Soap" })]);
  assert.match(card.text, /Needs attention1 item is running low: Coffee\./);
  card.button.props.onClick();
  assert.deepEqual(card.opened, [["MyItems", { itemsFilter: "low" }]]);
});

test("hidden when nothing needs attention or no item is counted", async () => {
  for (const products of [[], [product({ name: "Soap" })], [item("Bread", 20000)]]) {
    const card = await show(products);
    assert.equal(card.text, "");
    assert.equal(card.button, undefined);
  }
});

test("low and finished together; a long list of names is cut short", async () => {
  const card = await show([item("Coffee", 1000), item("Sugar", 2000), item("Rice", 0)]);
  assert.match(card.text, /2 items are running low and 1 is finished: Coffee, Sugar, Rice\./);
  const many = await show(["A", "B", "C", "D", "E", "F"].map((name) => item(name, 1000)));
  assert.match(many.text, /6 items are running low: A, B, C, D and 2 more\./);
});

test("only finished items: the button opens None left, so the list is not empty", async () => {
  const card = await show([item("Rice", -1000)]);
  assert.match(card.text, /1 item is finished: Rice\./);
  card.button.props.onClick();
  assert.deepEqual(card.opened, [["MyItems", { itemsFilter: "none" }]]);
});
