import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";
import { product } from "./helpers/builders.js";

// Edit item (40) and New item (41): the stock fields and what they send to the save.
const STOCK_FIELDS = "src/pos/ItemStockFields.jsx";
const nodes = (view) => [...walk(view.tree)].filter((node) => node.props);

async function show(item) {
  const { default: ItemStockFields, itemStockValues } = await loadJsx(STOCK_FIELDS);
  let values = itemStockValues(item);
  const element = { type: ItemStockFields, props: { values, onChange: (next) => { values = next; element.props = { ...element.props, values: next }; view.rerender(); } } };
  const view = render(element);
  const get = (attr) => nodes(view).find((node) => node.type === "input" && node.props[attr] !== undefined);
  return {
    view, get,
    get values() { return values; },
    turn: (checked) => nodes(view).find((node) => node.props.role === "switch").props.onChange({ target: { checked } }),
    tap: (label) => nodes(view).find((node) => node.type === "button" && textOf(node) === label).props.onClick() ?? view.rerender(),
    type: (attr, value) => get(attr).props.onChange({ target: { value } })
  };
}

test("off: only the switch; nothing is sent", async () => {
  const { itemStockInput, itemStockProblems, itemStockValues } = await loadJsx(STOCK_FIELDS);
  const form = await show(undefined);
  assert.match(textOf(form.view.tree), /Count how many I have.*We take away each sale for you\./);
  assert.equal(form.get("data-stock-count"), undefined);
  assert.equal(itemStockInput(form.values, itemStockValues(undefined)), undefined);
  assert.deepEqual(itemStockProblems(form.values).map(([, message]) => message), ["", ""]);
});

test("on: the fields, the units with More, and the save input", async () => {
  const { itemStockInput, itemStockValues } = await loadJsx(STOCK_FIELDS);
  const form = await show(undefined);
  form.turn(true);
  const units = () => nodes(form.view).filter((node) => node.type === "button" && node.props["data-unit"]).map((node) => textOf(node));
  assert.deepEqual(units(), ["Piece", "Kg", "Litre", "Pack", "Bag"]);
  form.tap("More");
  assert.deepEqual(units(), ["Piece", "Kg", "Litre", "Pack", "Bag", "Dozen", "Bottle", "Other"]);
  form.tap("Kg");
  const lowLabel = nodes(form.view).find((node) => node.type === "label" && /this many or fewer/.test(textOf(node)));
  assert.match(textOf(lowLabel), /^Tell me when I have this many or fewer \(optional\)kg$/, "the unit is on the field");
  form.type("data-stock-count", "2.5");
  form.type("data-stock-low", "3");
  assert.deepEqual(itemStockInput(form.values, itemStockValues(undefined)), { trackStock: true, unit: "kg", lowStockAtMilli: 3000, countedQuantityMilli: 2500 });
});

test("whole numbers for a piece; a decimal left from kg is a problem the owner is told about", async () => {
  const { itemStockProblems } = await loadJsx(STOCK_FIELDS);
  const form = await show(undefined);
  form.turn(true);
  form.type("data-stock-count", "2.5");
  assert.equal(form.values.count, "25", "a piece takes no point");
  form.tap("Kg");
  form.type("data-stock-count", "2.5");
  assert.equal(itemStockProblems(form.values)[0][1], "");
  form.tap("Piece");
  assert.equal(itemStockProblems(form.values)[0][1], "Use a whole number for this unit.");
});

// rules_global.small_fixes_221 point 1: a bare 1 in the empty warning field reads like a saved value.
test("the empty warning field shows For example 5 as its hint, on a new item and on edit", async () => {
  for (const item of [undefined, product({ trackStock: true, onHandMilli: 3000 })]) {
    const form = await show(item);
    if (!item) form.turn(true);
    const low = form.get("data-stock-low");
    assert.equal(low.props.value, "");
    assert.equal(low.props.placeholder, "For example 5", item ? "edit" : "new");
  }
});

// rules_global.small_fixes_221 point 6: the same for How many I have now.
test("the empty How many I have now field shows For example 10 as its hint, on a new item and on edit", async () => {
  for (const item of [undefined, product({ trackStock: true, onHandMilli: 3000 })]) {
    const form = await show(item);
    if (item) form.type("data-stock-count", "");
    else form.turn(true);
    const count = form.get("data-stock-count");
    assert.equal(count.props.value, "", item ? "edit" : "new");
    assert.equal(count.props.placeholder, "For example 10", item ? "edit" : "new");
  }
});

test("edit: the saved number shows; unchanged it is not sent, changed it is; off sends off only", async () => {
  const { itemStockInput, itemStockValues } = await loadJsx(STOCK_FIELDS);
  const item = product({ trackStock: true, onHandMilli: 3000, lowStockAtMilli: 5000 });
  const baseline = itemStockValues(item);
  const form = await show(item);
  assert.equal(form.get("data-stock-count").props.value, "3");
  assert.equal(form.get("data-stock-low").props.value, "5");
  assert.equal(itemStockInput(form.values, baseline).countedQuantityMilli, null);
  form.type("data-stock-count", "8");
  assert.equal(itemStockInput(form.values, baseline).countedQuantityMilli, 8000);
  form.turn(false);
  assert.deepEqual(itemStockInput(form.values, baseline), { trackStock: false });
});
