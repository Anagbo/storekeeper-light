import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { product, productIdFor, saleLine } from "./helpers/builders.js";

// Wiring 20 LESS ON THE TILE (27 Dec 2026): a tile in the sale has a pill named "Less {item}" that takes one off, by
// the cart's Less steps, and removes the line at 1 or less. A tile not in the sale has none.

globalThis.HTMLElement ??= class {};
afterEach(() => setLiveQuery(null));
after(async () => {
  db.close();
  await db.delete();
});

const BREAD = product({ id: productIdFor(1), name: "Bread", defaultPricePesewas: 200 });
const SUGAR = product({ id: productIdFor(2), name: "Sugar", defaultPricePesewas: 1000, unit: "kg" });
const COFFEE = product({ id: productIdFor(5), name: "Coffee", defaultPricePesewas: 300, trackStock: true, onHandMilli: 1000 });
const bread = (quantity) => saleLine({ productId: BREAD.id, name: "Bread", quantity, unitPricePesewas: 200 });
const sugar = (quantityMilli) => ({ productId: SUGAR.id, name: "Sugar", quantityMilli, unit: "kg", unitPricePesewas: 1000 });

const SCREENS = [["phone 20", "src/pos/SellWithItems.jsx"], ["wide D9", "src/pos/SellWithItemsWide.jsx"]];

async function show(file, products, saleItems = [], extra = {}) {
  const { default: Screen } = await loadJsx(file);
  let params = { saleItems };
  setLiveQuery(() => ({ products, error: "" }));
  const view = render({ type: Screen, props: {
    get params() { return params; }, onBack() {}, onAmount() {}, onOtherAmount() {}, onSaveSale: async () => {},
    onNavigate() {}, onUpdateParams: (next) => { params = { ...params, ...next }; }, ...extra
  } });
  const nodes = () => [...walk(view.tree)].filter((node) => node.props);
  const tile = (name) => nodes().find((node) => node.type === "button" && node.props["data-item-tile"] === name);
  const pill = (name) => nodes().find((node) => node.type === "button" && node.props["data-tile-less"] === name);
  return {
    nodes,
    tile,
    pill,
    less(name) { pill(name).props.onClick(); view.rerender(); },
    tap(name) { tile(name).props.onClick(); view.rerender(); },
    badge: (name) => { const badge = [...walk(tile(name))].find((node) => node.props?.["data-count-badge"] !== undefined); return badge ? textOf(badge) : null; },
    lines: () => (params.saleItems ?? []).map((line) => [line.name, line.quantityMilli / 1000]),
    notice: () => nodes().filter((node) => typeof node.type === "string" && node.props["data-over-stock-notice"] !== undefined).length,
    next: () => nodes().find((node) => node.type === "button" && node.props["data-look"] === "main" && /^Next/.test(textOf(node)))
  };
}

for (const [where, file] of SCREENS) {
  test(`${where}: a tile not in the sale has no pill; in the sale it has "Less Bread" right after the tile`, async () => {
    const sell = await show(file, [BREAD]);
    assert.equal(sell.pill("Bread"), undefined);
    sell.tap("Bread");
    assert.equal(sell.pill("Bread").props["aria-label"], "Less Bread");
    const buttons = sell.nodes().filter((node) => node.type === "button");
    assert.equal(buttons.indexOf(sell.pill("Bread")), buttons.indexOf(sell.tile("Bread")) + 1, "focus order: the tile, then its pill");
  });

  test(`${where}: ×2 becomes ×1, and ×1 removes the line: the tile is as before`, async () => {
    const sell = await show(file, [BREAD], [bread(2)]);
    sell.less("Bread");
    assert.deepEqual(sell.lines(), [["Bread", 1]]);
    assert.equal(sell.badge("Bread"), "×1");
    sell.less("Bread");
    assert.deepEqual(sell.lines(), []);
    assert.equal(sell.badge("Bread"), null);
    assert.equal(sell.pill("Bread"), undefined);
    assert.match(sell.tile("Bread").props["aria-label"], /^Bread, [^,]*2\.00$/);
  });

  test(`${where}: kg steps by one whole unit (2.5, 1.5, 0.5, gone); 1 kg is removed at once`, async () => {
    const sell = await show(file, [SUGAR], [sugar(2500)]);
    assert.equal(sell.badge("Sugar"), "2.5 kg");
    sell.less("Sugar");
    assert.equal(sell.badge("Sugar"), "1.5 kg");
    sell.less("Sugar");
    assert.equal(sell.badge("Sugar"), "0.5 kg");
    sell.less("Sugar");
    assert.deepEqual(sell.lines(), []);
    const one = await show(file, [SUGAR], [sugar(1000)]);
    one.less("Sugar");
    assert.deepEqual(one.lines(), []);
  });
}

test("phone 20: taking the last one off disables Next again and brings back the empty bar", async () => {
  const sell = await show("src/pos/SellWithItems.jsx", [BREAD], [bread(1)]);
  assert.equal(sell.next().props.disabled, false);
  sell.less("Bread");
  assert.equal(sell.next().props.disabled, true);
  assert.equal(sell.next().props["aria-describedby"], "items-next-why");
  assert.doesNotMatch(sell.next().props.className, /w-auto/, "full width");
});

test("phone 20: taking one off raises no stock notice, though the sale is still over what is left", async () => {
  const sell = await show("src/pos/SellWithItems.jsx", [COFFEE]);
  sell.tap("Coffee");
  sell.tap("Coffee");
  sell.tap("Coffee");
  assert.equal(sell.notice(), 1, "the tap's notice");
  sell.less("Coffee");
  assert.deepEqual(sell.lines(), [["Coffee", 2]]);
  assert.equal(sell.notice(), 0);
});
