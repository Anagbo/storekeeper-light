import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { product, productIdFor, saleLine } from "./helpers/builders.js";

// Wiring 20 TAP ADDS ONE (25 Dec 2026): a tap on a tile of a whole-number unit adds one to the sale at once, with the
// checks and words of "Add {n}" on How many? (38). Kg and litre items still open 38 first; so does the quantity of a line.

globalThis.HTMLElement ??= class {};
afterEach(() => setLiveQuery(null));
after(async () => {
  db.close();
  await db.delete();
});

const BREAD = product({ id: productIdFor(1), name: "Bread", defaultPricePesewas: 200 });
const SUGAR = product({ id: productIdFor(2), name: "Sugar", defaultPricePesewas: 1000, unit: "kg" });
const OIL = product({ id: productIdFor(3), name: "Oil", defaultPricePesewas: 3000, unit: "litre" });
const NO_PRICE = product({ id: productIdFor(4), name: "Okra", defaultPricePesewas: null });
const counted = (onHandMilli) => product({ id: productIdFor(5), name: "Coffee", defaultPricePesewas: 300, trackStock: true, onHandMilli });

const SCREENS = [["phone 20", "src/pos/SellWithItems.jsx"], ["wide D9", "src/pos/SellWithItemsWide.jsx"]];

async function show(file, products, saleItems = []) {
  const { default: Screen } = await loadJsx(file);
  const opened = [];
  let params = { saleItems };
  setLiveQuery(() => ({ products, error: "" }));
  const view = render({ type: Screen, props: {
    get params() { return params; }, onBack() {}, onAmount() {}, onOtherAmount() {}, onSaveSale: async () => {},
    onNavigate: (route, next) => opened.push([route, next]), onUpdateParams: (next) => { params = { ...params, ...next }; }
  } });
  const nodes = () => [...walk(view.tree)].filter((node) => node.props);
  const tile = (name) => nodes().find((node) => node.type === "button" && node.props["data-item-tile"] === name);
  return {
    opened,
    nodes,
    tile,
    tap(name) { tile(name).props.onClick(); view.rerender(); },
    press(label) { nodes().find((node) => node.type === "button" && node.props["aria-label"] === label).props.onClick(); view.rerender(); },
    badge: (name) => { const badge = [...walk(tile(name))].find((node) => node.props?.["data-count-badge"] !== undefined); return badge ? textOf(badge) : null; },
    lines: () => (params.saleItems ?? []).map((line) => [line.name, line.quantityMilli / 1000]),
    notice: () => nodes().filter((node) => typeof node.type === "string" && node.props["data-over-stock-notice"] !== undefined).map(textOf).join("|"),
    alert: () => nodes().filter((node) => typeof node.type === "string" && node.props.role === "alert").map(textOf).join("|")
  };
}

for (const [where, file] of SCREENS) {
  test(`${where}: one tap adds one (badge ×1) with no How many? step; a second tap makes ×2`, async () => {
    const sell = await show(file, [BREAD]);
    assert.equal(sell.badge("Bread"), null);
    sell.tap("Bread");
    assert.deepEqual(sell.lines(), [["Bread", 1]]);
    assert.equal(sell.badge("Bread"), "×1");
    assert.match(sell.tile("Bread").props["aria-label"], /^Bread, .*2\.00, 1 in the sale$/);
    sell.tap("Bread");
    assert.deepEqual(sell.lines(), [["Bread", 2]]);
    assert.equal(sell.badge("Bread"), "×2");
    assert.deepEqual(sell.opened, [], "no other screen opened");
  });

  test(`${where}: a kg or a litre tile still opens How many? first and adds nothing by itself`, async () => {
    for (const item of [SUGAR, OIL]) {
      const sell = await show(file, [item]);
      sell.tap(item.name);
      assert.equal(sell.opened[0][0], "HowManyItem");
      assert.equal(sell.opened[0][1].product.id, item.id);
      assert.deepEqual(sell.lines(), []);
    }
  });

  test(`${where}: a tap on an item with no price adds nothing and asks for the price (37)`, async () => {
    const sell = await show(file, [NO_PRICE]);
    sell.tap("Okra");
    assert.equal(sell.opened[0][0], "HowMuchIsItem");
    assert.deepEqual(sell.lines(), []);
    assert.equal(sell.badge("Okra"), null);
  });

  test(`${where}: a tap above what is left adds it and shows the notice of How many?, in its words`, async () => {
    const sell = await show(file, [counted(1000)]);
    sell.tap("Coffee");
    assert.equal(sell.notice(), "", "one of one: no notice");
    sell.tap("Coffee");
    assert.deepEqual(sell.lines(), [["Coffee", 2]], "it never blocks");
    assert.equal(sell.notice(), "You only have 1 Coffee left.You can still sell 2. We will note it, so you can check your count later.");
    const none = await show(file, [counted(0)]);
    none.tap("Coffee");
    assert.equal(none.notice(), "You have no Coffee left.You can still sell 1. We will note it, so you can check your count later.");
  });

  test(`${where}: a tap that makes the sale too large is refused with the words of Add and adds nothing`, async () => {
    const huge = product({ id: productIdFor(6), name: "Gold", defaultPricePesewas: Number.MAX_SAFE_INTEGER - 1 });
    const sell = await show(file, [huge], [saleLine({ productId: huge.id, name: "Gold", unitPricePesewas: huge.defaultPricePesewas })]);
    sell.tap("Gold");
    const { posText } = await loadJsx("src/pos/i18n.js");
    assert.deepEqual(sell.lines(), [["Gold", 1]]);
    assert.equal(sell.alert(), posText("sellItems.totalTooLarge"));
  });

  test(`${where}: the quantity of a line still opens How many? to edit it, with the same sale`, async () => {
    const sell = await show(file, [BREAD]);
    sell.tap("Bread");
    if (file.endsWith("SellWithItems.jsx")) sell.press("Show this sale");
    sell.press("Quantity Bread");
    const [route, params] = sell.opened[0];
    assert.equal(route, "HowManyItem");
    assert.deepEqual([params.mode, params.quantityMilli, params.product.id], ["edit", 1000, BREAD.id]);
    assert.deepEqual(params.saleItems.map((line) => line.name), ["Bread"]);
  });
}
