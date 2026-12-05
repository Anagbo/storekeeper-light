import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { createProduct } from "../src/db/products.js";
import { recordStockArrived } from "../src/db/stock.js";
import { POS_ROUTES, backRoute, createRouteState, navigateState, withoutStockDraft } from "../src/pos/routes.js";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { product, productIdFor } from "./helpers/builders.js";

// Stock arrived (80).
beforeEach(async () => {
  db.close();
  await Dexie.delete(db.name);
  await db.open();
});
afterEach(() => setLiveQuery(null));
after(() => db.close());

const on = (countedQuantityMilli, unit = "piece") => ({ trackStock: true, unit, lowStockAtMilli: null, countedQuantityMilli });

test("save: one in event per line, on-hand updates; a cost only where one was typed", async () => {
  const bread = await createProduct({ name: "Bread", price: "5", cost: "3", stock: on(20000) });
  const sugar = await createProduct({ name: "Sugar", price: "12", cost: "9", stock: on(2500, "kg") });
  await recordStockArrived({ lines: [{ productId: bread.id, quantityMilli: 24000, unitCostPesewas: 380 }, { productId: sugar.id, quantityMilli: 1500 }] });
  const arrived = (await db.stockEvents.toArray()).filter((event) => event.kind === "in");
  assert.equal(arrived.length, 2);
  assert.equal(arrived.find((event) => event.productId === bread.id).unitCostPesewas, 380);
  assert.equal("unitCostPesewas" in arrived.find((event) => event.productId === sugar.id), false);
  const [breadNow, sugarNow] = await db.products.bulkGet([bread.id, sugar.id]);
  assert.deepEqual([breadNow.onHandMilli, breadNow.cost_price_pesewas], [44000, 380]);
  assert.deepEqual([sugarNow.onHandMilli, sugarNow.cost_price_pesewas], [4000, 900]);
});

test("save: one bad line and nothing is saved", async () => {
  const bread = await createProduct({ name: "Bread", stock: on(null) });
  const soap = await createProduct({ name: "Soap" });
  await assert.rejects(recordStockArrived({ lines: [{ productId: bread.id, quantityMilli: 1000, unitCostPesewas: 100 }, { productId: soap.id, quantityMilli: 1000 }] }), TypeError);
  assert.equal(await db.stockEvents.count(), 0);
  assert.equal((await db.products.get(bread.id)).cost_price_pesewas ?? null, null);
});

const ITEMS = [
  product({ id: productIdFor(1), name: "Bread", defaultPricePesewas: 500, trackStock: true, onHandMilli: 20000 }),
  product({ id: productIdFor(2), name: "Soap", defaultPricePesewas: 400 }),
  product({ id: productIdFor(3), name: "Sugar", unit: "kg", defaultPricePesewas: 1200, trackStock: true, onHandMilli: 2500 })
];

async function show(params = {}) {
  const { default: StockArrived } = await loadJsx("src/pos/StockArrived.jsx");
  setLiveQuery(() => ({ products: ITEMS, error: "" }));
  const element = { type: StockArrived, props: { params, onBack() {}, onSaved() {}, onUpdateParams(patch) { element.props = { ...element.props, params: { ...element.props.params, ...patch } }; view.rerender(); } } };
  const view = render(element);
  const nodes = () => [...walk(view.tree)].filter((node) => node.props);
  return {
    nodes,
    get params() { return element.props.params; },
    attr: (name) => nodes().filter((node) => typeof node.type === "string" && node.props[name] !== undefined),
    tap: (name) => nodes().find((node) => node.props["data-item-tile"] === name && typeof node.type === "string").props.onClick(),
    press: (label) => nodes().find((node) => node.type === "button" && node.props["aria-label"] === label).props.onClick(),
    type: (label, value) => nodes().find((node) => node.type === "input" && node.props["aria-label"] === label).props.onChange({ target: { value } }),
    save: () => nodes().find((node) => node.type === "button" && /^Save/.test(textOf(node)))
  };
}

test("screen: counted items only, no New item; a tap adds one; before → after; Save needs a quantity", async () => {
  const screen = await show();
  assert.deepEqual(screen.attr("data-item-tile").map((node) => node.props["data-item-tile"]), ["Bread", "Sugar"]);
  assert.equal(screen.nodes().some((node) => node.type === "button" && /New item/.test(textOf(node))), false);
  assert.equal(screen.save().props.disabled, true);
  screen.tap("Bread");
  assert.equal(textOf(screen.attr("data-before-after")[0]), "20 → 21");
  screen.type("Quantity Bread", "24");
  assert.equal(textOf(screen.attr("data-before-after")[0]), "20 → 44");
  assert.equal(textOf(screen.attr("data-count-badge")[0]), "+24");
  assert.equal(textOf(screen.save()), "Save · 1 item");
  screen.type("Quantity Bread", "");
  assert.equal(screen.save().props.disabled, true);
});

test("screen: a quantity of 0 or one that is not valid says why Save is off", async () => {
  const screen = await show();
  const hints = () => screen.nodes().filter((node) => node.type?.name === "FieldHint").map((node) => textOf(node));
  screen.tap("Sugar");
  assert.deepEqual(hints(), []);
  screen.type("Quantity Sugar", "0");
  assert.equal(screen.save().props.disabled, true);
  assert.deepEqual(hints(), ["Enter an amount above 0."]);
  screen.type("Quantity Sugar", "2.");
  assert.deepEqual(hints(), ["Enter a valid number."]);
  screen.type("Quantity Sugar", "");
  assert.deepEqual(hints(), [], "an empty box shows itself");
  screen.type("Quantity Sugar", "2");
  assert.deepEqual(hints(), []);
  assert.equal(screen.save().props.disabled, false);
});

test("screen: decimals for kg; More, Less and the bin", async () => {
  const screen = await show();
  screen.tap("Sugar");
  screen.type("Quantity Sugar", "1.5");
  assert.equal(textOf(screen.attr("data-before-after")[0]), "2.5 → 4 kg");
  assert.equal(textOf(screen.attr("data-count-badge")[0]), "+1.5 kg");
  assert.match(screen.attr("data-item-tile").find((node) => node.props["data-item-tile"] === "Sugar").props["aria-label"], /1\.5 kg arrived/);
  screen.press("More Sugar");
  assert.equal(screen.params.stockLines[0].quantity, "2.5");
  screen.press("Less Sugar");
  assert.equal(screen.params.stockLines[0].quantity, "1.5");
  screen.press("Remove Sugar");
  assert.deepEqual(screen.params.stockLines, []);
});

test("screen: signed out sees Paid for one", async () => {
  const screen = await show({ stockLines: [{ productId: ITEMS[0].id, quantity: "2", cost: "" }] });
  assert.equal(screen.attr("data-line-cost").length, 1);
});

// Who the owner is: tests/role.test.js.
test("screen: the cost field shows only with showCost", async () => {
  const { StockLine } = await loadJsx("src/pos/StockArrived.jsx");
  for (const sees of [false, true]) {
    const view = render({ type: StockLine, props: { line: { productId: ITEMS[0].id, quantity: "2", cost: "" }, product: ITEMS[0], showCost: sees, onChange() {}, onRemove() {} } });
    assert.equal([...walk(view.tree)].some((node) => node.props?.["data-line-cost"] !== undefined), sees);
  }
});

test("Back keeps the lines for the next time; a save clears them", () => {
  const stockLines = [{ productId: ITEMS[0].id, quantity: "2", cost: "" }];
  const list = navigateState(createRouteState(), POS_ROUTES.MyItems);
  const open = navigateState(list, POS_ROUTES.StockArrived);
  const back = backRoute({ ...open, params: { ...open.params, stockLines } });
  assert.equal(back.current, POS_ROUTES.MyItems);
  assert.deepEqual(navigateState(back, POS_ROUTES.StockArrived).params.stockLines, stockLines);
  assert.equal(navigateState(withoutStockDraft(back), POS_ROUTES.StockArrived).params.stockLines, undefined);
});
