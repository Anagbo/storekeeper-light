import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { createProduct } from "../src/db/products.js";
import { recordStockCounts } from "../src/db/stock.js";
import { STOCK_ADJUST_REASONS } from "../src/utils/derivedStock.js";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { product, productIdFor } from "./helpers/builders.js";

// Count stock (81).
beforeEach(async () => {
  db.close();
  await Dexie.delete(db.name);
  await db.open();
});
afterEach(() => setLiveQuery(null));
after(() => db.close());

const on = (countedQuantityMilli) => ({ trackStock: true, unit: "piece", lowStockAtMilli: null, countedQuantityMilli });

test("save: one count event per changed item, the reason on that event, nothing for the same number", async () => {
  const [bread, coffee, rice] = [await createProduct({ name: "Bread", stock: on(20000) }), await createProduct({ name: "Coffee", stock: on(3000) }), await createProduct({ name: "Rice", stock: on(null) })];
  const before = await db.stockEvents.count();
  const saved = await recordStockCounts({ counts: [
    { productId: bread.id, countedQuantityMilli: 20000 },
    { productId: coffee.id, countedQuantityMilli: 1000, reason: "lost" },
    { productId: rice.id, countedQuantityMilli: 4000 }
  ] });
  assert.equal(await db.stockEvents.count() - before, 2);
  assert.deepEqual(saved.map((event) => [event.kind, event.signedQuantityMilli, event.reason]), [["count", -2000, "lost"], ["count", 4000, undefined]]);
  assert.deepEqual((await db.products.bulkGet([bread.id, coffee.id, rice.id])).map((item) => item.onHandMilli), [20000, 1000, 4000]);
});

test("save: one bad count and nothing is saved", async () => {
  const coffee = await createProduct({ name: "Coffee", stock: on(3000) });
  await assert.rejects(recordStockCounts({ counts: [{ productId: coffee.id, countedQuantityMilli: 1000, reason: "lost" }, { productId: coffee.id, countedQuantityMilli: -1 }] }), TypeError);
  assert.equal((await db.products.get(coffee.id)).onHandMilli, 3000);
});

const ITEMS = [
  product({ id: productIdFor(1), name: "Coffee", trackStock: true, onHandMilli: 3000 }),
  product({ id: productIdFor(2), name: "Soap" }),
  product({ id: productIdFor(3), name: "Sugar", unit: "kg", trackStock: true, onHandMilli: 2500 })
];

async function show() {
  const { default: CountStock } = await loadJsx("src/pos/CountStock.jsx");
  setLiveQuery(() => ({ products: ITEMS, error: "" }));
  const view = render({ type: CountStock, props: { onBack() {}, onSaved() {} } });
  const nodes = () => [...walk(view.tree)].filter((node) => node.props);
  return {
    view,
    attr:(name) => nodes().filter((node) => typeof node.type === "string" && node.props[name] !== undefined),
    type(name, value) {
      nodes().find((node) => node.type === "input" && node.props["aria-label"] === `Counted ${name}`).props.onChange({ target: { value } });
      view.rerender();
    },
    async press(pattern) {
      await nodes().find((node) => node.type === "button" && pattern.test(textOf(node))).props.onClick();
      view.rerender();
    },
    save: () => nodes().find((node) => node.type === "button" && /^Save count/.test(textOf(node))),
    alert: () => textOf(nodes().find((node) => node.props.role === "alert") ?? { props: {} }),
    field: (name) => nodes().find((node) => node.type === "input" && node.props["aria-label"] === `Counted ${name}`).props.value,
    text: () => textOf(view.tree)
  };
}

test("screen: counted items only; Save waits for a number that differs; the amber chips", async () => {
  const screen = await show();
  assert.deepEqual(screen.attr("data-count-row").map((node) => node.props["data-count-row"]), ["Coffee", "Sugar"]);
  assert.match(screen.text(), /We have 3/);
  assert.match(screen.text(), /We have 2\.5 kg/);
  assert.equal(screen.save().props.disabled, true);
  screen.type("Coffee", "3");
  assert.equal(screen.save().props.disabled, true, "the same number is no change");
  screen.type("Coffee", "5");
  assert.equal(textOf(screen.attr("data-difference")[0]), "2 more");
  assert.equal(screen.attr("data-reason").length, 0, "higher needs no reason");
  assert.equal(textOf(screen.save()), "Save count · 1 change");
  for (const chip of screen.attr("data-difference")) assert.doesNotMatch(chip.props.className, /rose|red/);
});

test("screen: only a number that is not valid says why Save count is off", async () => {
  const screen = await show();
  const hints = () => [...walk(screen.view.tree)].filter((node) => node.type?.name === "FieldHint").map((node) => textOf(node));
  assert.deepEqual(hints(), [], "empty boxes show themselves");
  screen.type("Sugar", "2.");
  assert.equal(screen.save().props.disabled, true);
  assert.deepEqual(hints(), ["Enter a valid number."]);
  screen.type("Coffee", "3");
  assert.deepEqual(hints(), ["Enter a valid number."], "invalid plus equal: only the invalid hint");
  screen.type("Sugar", "2.");
  screen.type("Coffee", "5");
  assert.equal(screen.save().props.disabled, false, "Save can be pressed, and says it then");
  assert.deepEqual(hints(), []);
});

test("screen: typed numbers that all match say why Save count is off", async () => {
  const screen = await show();
  const hints = () => [...walk(screen.view.tree)].filter((node) => node.type?.name === "FieldHint").map((node) => textOf(node));
  screen.type("Coffee", "3");
  assert.deepEqual(hints(), ["These numbers match what you have."]);
  screen.type("Sugar", "2.5");
  assert.deepEqual(hints(), ["These numbers match what you have."]);
  assert.equal(screen.save().props.disabled, true);
  screen.type("Sugar", "4");
  assert.deepEqual(hints(), [], "one differs");
  assert.equal(screen.save().props.disabled, false);
});

test("screen: a lower number needs a reason, none is chosen at the start", async () => {
  const screen = await show();
  screen.type("Coffee", "1");
  assert.equal(textOf(screen.attr("data-difference")[0]), "2 less");
  const reasons = screen.attr("data-reason");
  assert.deepEqual(reasons.map((node) => textOf(node)), ["Damaged", "Lost", "Expired", "Own use", "Other"]);
  assert.ok(reasons.every((node) => node.props["aria-pressed"] === false));
  assert.ok(reasons.every((node) => STOCK_ADJUST_REASONS.includes(node.props["data-reason"])));
  await screen.press(/^Save count/);
  assert.equal(screen.alert(), "Choose why Coffee is less.");
  await screen.press(/^Lost$/);
  assert.equal(screen.alert(), "", "gone once a reason is chosen");
});

test("screen: the boxes are empty with the unit shown, no example number; other quantity fields keep theirs", async () => {
  const { fieldPlaceholder } = await import("../src/pos/fieldPlaceholder.js");
  const screen = await show();
  const boxes = screen.attr("data-field-type").filter((node) => node.props["data-field-type"] === "quantity");
  assert.deepEqual(boxes.map((node) => [node.props.value, node.props.placeholder]), [["", ""], ["", ""]]);
  assert.deepEqual(screen.attr("data-count-unit").map((node) => textOf(node)), ["pieces", "kg"]);
  assert.equal(fieldPlaceholder("quantity", { exception: "stockCount" }), "");
  assert.equal(fieldPlaceholder("quantity"), "1");
});

test("screen: decimals only for kg and litre", async () => {
  const screen = await show();
  screen.type("Coffee", "1.5");
  assert.equal(screen.field("Coffee"), "15");
  screen.type("Sugar", "1.5");
  assert.equal(textOf(screen.attr("data-difference").at(-1)), "1 kg less");
});
