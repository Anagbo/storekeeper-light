import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { createProduct } from "../src/db/products.js";
import { recordCashSale } from "../src/db/sales.js";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { product, productIdFor, saleLine } from "./helpers/builders.js";

// Stock while selling: tiles on 20, How many? (38), Review and pay (55). It never blocks a sale.
afterEach(() => setLiveQuery(null));
after(async () => { db.close(); await Dexie.delete(db.name); });

const counted = (onHandMilli, fields = {}) => product({ id: productIdFor(1), name: "Coffee", defaultPricePesewas: 300, trackStock: true, onHandMilli, lowStockAtMilli: 3000, ...fields });
const nodes = (view) => [...walk(view.tree)].filter((node) => node.props);
const withAttr = (view, attr) => nodes(view).filter((node) => node.props[attr] !== undefined && typeof node.type === "string");

test("tiles: the stock text for counted items, nothing for the rest, and it is in the tile's name", async () => {
  const { ItemTiles } = await loadJsx("src/pos/SellItemsParts.jsx");
  const products = [counted(3000), counted(2500, { id: productIdFor(2), name: "Sugar", unit: "kg" }), counted(-1000, { id: productIdFor(3), name: "Rice" }), product({ id: productIdFor(4), name: "Soap", defaultPricePesewas: 400 })];
  const view = render({ type: ItemTiles, props: { cart: [], products, result: { products, error: "" }, normalizedQuery: "", onChoose() {}, onNewItem() {} } });
  assert.deepEqual(withAttr(view, "data-stock-chip").map((node) => textOf(node)), ["3 left", "2.5 kg", "None left"]);
  const names = withAttr(view, "data-item-tile").map((node) => node.props["aria-label"]);
  assert.match(names[0], /^Coffee, .*, 3 left$/);
  assert.match(names[3], /^Soap, [^,]*4\.00$/);
});

async function howMany(item, onReturnTo = () => {}) {
  const { HowManyItem } = await loadJsx("src/pos/SetupScreens.jsx");
  setLiveQuery(() => [item]);
  return render({ type: HowManyItem, props: { params: { product: item, saleItems: [] }, onBack() {}, onReturnTo } });
}
const press = (view, label) => {
  nodes(view).find((node) => node.type === "button" && textOf(node).trim() === label).props.onClick();
  view.rerender();
};

test("38: what is left shows; selling exactly that many shows no notice", async () => {
  const view = await howMany(counted(3000));
  assert.equal(withAttr(view, "data-stock-chip").map((node) => textOf(node)).join(), "3 left");
  press(view, "3");
  assert.equal(withAttr(view, "data-over-stock-notice").length, 0);
});

test("38: more than is left shows the notice; Add is not disabled", async () => {
  let added = null;
  const view = await howMany(counted(3000), (route, params) => { added = params; });
  press(view, "5");
  const [notice] = withAttr(view, "data-over-stock-notice");
  assert.equal(textOf(notice), "You only have 3 Coffee left.You can still sell 5. We will note it, so you can check your count later.");
  const add = nodes(view).find((node) => node.type === "button" && /^Add 5/.test(textOf(node)));
  assert.ok(!add.props.disabled);
  add.props.onClick();
  assert.equal(added.saleItems[0].quantityMilli, 5000);
});

test("38: an item that is not counted shows nothing", async () => {
  const view = await howMany(product({ id: productIdFor(1), name: "Soap", defaultPricePesewas: 400 }));
  press(view, "9");
  assert.equal(withAttr(view, "data-stock-chip").length, 0);
  assert.equal(withAttr(view, "data-over-stock-notice").length, 0);
});

test("55: the small line under a line above stock; Done is never blocked", async () => {
  const { default: ReviewAndPay } = await loadJsx("src/pos/ReviewAndPay.jsx");
  for (const [onHandMilli, text] of [[3000, "Only 3 were in stock"], [1000, "Only 1 was in stock"], [0, "None were in stock"], [5000, ""]]) {
    const item = counted(onHandMilli);
    setLiveQuery(() => [item]);
    const saleItems = [saleLine({ productId: item.id, name: "Coffee", quantityMilli: 5000, unitPricePesewas: 300 })];
    const view = render({ type: ReviewAndPay, props: { params: { saleItems }, onBack() {}, onNavigate() {}, onUpdateParams() {}, onSaveSale: async () => {} } });
    assert.equal(withAttr(view, "data-over-stock").map((node) => textOf(node)).join(), text);
    const done = nodes(view).find((node) => node.type === "button" && /Done/.test(textOf(node)));
    assert.ok(!done.props.disabled);
  }
});

test("the sale is saved with soldBelowZero and the on-hand goes below zero (None left)", async () => {
  db.close();
  await Dexie.delete(db.name);
  await db.open();
  const item = await createProduct({ name: "Coffee", pricePesewas: 300, stock: { trackStock: true, unit: "piece", lowStockAtMilli: null, countedQuantityMilli: 3000 } });
  await recordCashSale({ amountPesewas: 1500, saleItems: [saleLine({ productId: item.id, name: "Coffee", quantityMilli: 5000, unitPricePesewas: 300 })] });
  const [saved] = await db.transactions.toArray();
  const [line] = JSON.parse(saved.items_json);
  assert.deepEqual([line.stockBeforeMilli, line.soldBelowZero], [3000, true]);
  const now = await db.products.get(item.id);
  assert.equal(now.onHandMilli, -2000);
  const { stockText } = await loadJsx("src/pos/StockChip.jsx");
  assert.equal(stockText(now), "None left");
});
