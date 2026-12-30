import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { product, productIdFor } from "./helpers/builders.js";
import { countStockLevels, stockLevel } from "../src/lib/stockLevel.js";

// Stock on My items (39): the chip on each row, the filters with counts, the two stock buttons.
afterEach(() => setLiveQuery(null));

const counted = (n, name, onHandMilli, fields = {}) => product({ id: productIdFor(n), name, trackStock: true, onHandMilli, ...fields });
const ITEMS = [
  counted(1, "Bread", 20000, { lowStockAtMilli: 5000 }),
  counted(2, "Coffee", 3000, { lowStockAtMilli: 3000 }),
  counted(3, "Rice", 0, { lowStockAtMilli: 5000 }),
  product({ id: productIdFor(4), name: "Soap" }),
  counted(5, "Sugar", 2500, { unit: "kg", lowStockAtMilli: 3000 }),
  counted(6, "Tea", -2000)
];

async function show({ params = {}, wide = false, onNavigate = () => {}, onUpdateParams = () => {} } = {}) {
  const { default: ItemScreens } = await loadJsx("src/pos/ItemScreens.jsx");
  setLiveQuery(() => ({ products: ITEMS, error: "" }));
  return render({ type: ItemScreens, props: { route: "MyItems", params, wide, layoutMode: wide ? "sidebar" : "phone", onBack() {}, onNavigate, onUpdateParams } });
}
const nodes = (view) => [...walk(view.tree)].filter((node) => node.props);
const chips = (view) => nodes(view).filter((node) => node.props["data-stock-chip"] !== undefined);
const filters = (view) => nodes(view).filter((node) => node.type === "button" && node.props["data-item-filter"] !== undefined);
const rows = (view) => nodes(view).filter((node) => node.type === "button" && /^(Bread|Coffee|Rice|Soap|Sugar|Tea)/.test(textOf(node))).map((node) => textOf(node).match(/^[A-Z][a-z]+?(?=Cost|GH|Set)/)[0]);
const press = async (view, pattern) => {
  const button = nodes(view).find((node) => node.type === "button" && pattern.test(textOf(node)));
  await button.props.onClick();
  view.rerender();
};

test("stock level: at the warning level is low, 0 or less is none, no warning level is never low", () => {
  assert.deepEqual(ITEMS.map(stockLevel), ["ok", "low", "none", "uncounted", "low", "none"]);
  assert.equal(stockLevel(counted(9, "X", 1000, { lowStockAtMilli: null })), "ok");
  assert.equal(stockLevel(counted(9, "X", 1000, { lowStockAtMilli: 0 })), "ok");
  assert.equal(stockLevel(counted(9, "X", undefined)), "none");
  assert.deepEqual(countStockLevels(ITEMS), { uncounted: 1, none: 2, low: 2, ok: 1 });
});

test("39 chips: text on every one, units, Not counted; amber only for low; never red", async () => {
  for (const wide of [false, true]) {
    const view = await show({ wide });
    // rules_global.list_limit: the sixth item is behind Show more.
    assert.equal(chips(view).length, 5);
    await press(view, /^Show more$/);
    assert.deepEqual(chips(view).map((node) => textOf(node)), ["20 left", "3 left", "None left", "Not counted", "2.5 kg left", "None left"]);
    for (const chip of chips(view)) {
      const classes = new Set(chip.props.className.split(/\s+/));
      assert.equal(classes.has("bg-status-amber-soft"), chip.props["data-stock-chip"] === "low");
      assert.doesNotMatch(chip.props.className, /rose|red/);
    }
  }
});

test("39 filters: counts, and the list they show", async () => {
  for (const wide of [false, true]) {
    let kept = null;
    const view = await show({ wide, onUpdateParams: (patch) => { if (patch.itemsFilter) kept = patch; } });
    assert.deepEqual(filters(view).map((node) => textOf(node)), ["6All", "2Low stock", "2None left"]);
    await press(view, /Low stock$/);
    assert.deepEqual(rows(view), ["Coffee", "Sugar"]);
    assert.deepEqual(kept, { itemsFilter: "low" });
    await press(view, /^2None left$/);
    assert.deepEqual(rows(view), ["Rice", "Tea"]);
  }
});

test("39 filters combine with Find item", async () => {
  const view = await show({ params: { itemsFilter: "low" } });
  assert.deepEqual(rows(view), ["Coffee", "Sugar"], "opened on Low stock");
  nodes(view).find((node) => node.type === "input").props.onChange({ target: { value: "sug" } });
  view.rerender();
  assert.deepEqual(rows(view), ["Sugar"]);
});

test("39 Stock arrived and Count stock open 80 and 81; the dashed buttons stay", async () => {
  for (const wide of [false, true]) {
    const opened = [];
    const view = await show({ wide, onNavigate: (route) => opened.push(route) });
    await press(view, /^Stock arrived$/);
    await press(view, /^Count stock$/);
    assert.deepEqual(opened, ["StockArrived", "CountStock"]);
    const text = textOf(view.tree);
    assert.match(text, /New item/);
    // The phone shows Starter list (items_page point 4, 30 Dec 2026).
    assert.match(text, wide ? /Add from starter list/ : /Starter list/);
  }
});
