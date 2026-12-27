import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { posText } from "../src/pos/i18n.js";
import { pressAmountKey, QUANTITY_KEYPAD } from "../src/pos/amountKeypad.js";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { product, productIdFor, saleLine } from "./helpers/builders.js";

// Selling by weight: How many? (38), the tiles and the cart lines (20) for kg and litre items.
afterEach(() => setLiveQuery(null));
after(async () => { db.close(); await Dexie.delete(db.name); });

const ID = productIdFor(1);
const sugar = (fields = {}) => product({ id: ID, name: "Sugar", unit: "kg", defaultPricePesewas: 1045, ...fields });
const sugarLine = (quantityMilli, fields = {}) => saleLine({ productId: ID, name: "Sugar", quantityMilli, unit: "kg", unitPricePesewas: 1045, ...fields });
const buttons = (view) => [...walk(view.tree)].filter((node) => node.type === "button" && node.props);
const labelled = (view, label) => buttons(view).find((node) => node.props["aria-label"] === label);

async function howMany(params) {
  const { HowManyItem } = await loadJsx("src/pos/SetupScreens.jsx");
  setLiveQuery(() => []);
  const added = [];
  const view = render({ type: HowManyItem, props: { params: { saleItems: [], ...params }, onBack() {}, onReturnTo: (...args) => added.push(args) } });
  const press = (...keys) => keys.forEach((key) => {
    const name = key === "Delete" ? posText("pad.delete") : key;
    buttons(view).find((node) => node.props["aria-label"] === name || textOf(node).trim() === name).props.onClick();
    view.rerender();
  });
  return {
    view, added, press,
    big: () => textOf([...walk(view.tree)].find((node) => node.type === "output")),
    add: () => buttons(view).find((node) => /^Add /.test(textOf(node))),
    tapAdd() { this.add().props.onClick(); view.rerender(); },
    alert: () => textOf([...walk(view.tree)].find((node) => node.props?.role === "alert") ?? { props: {} })
  };
}

test("pad: up to 3 decimals, a fourth is ignored, '.' first is '0.', no leading zeros", () => {
  const type = (...keys) => keys.reduce((text, key) => pressAmountKey(text, key, QUANTITY_KEYPAD), "");
  assert.equal(type("2", ".", "5", "0", "7", "9"), "2.507");
  assert.equal(type("."), "0.");
  assert.equal(type("0", "0", "5"), "5");
  assert.equal(type("1", ".", "2", ".", "3"), "1.23");
  assert.equal(type("1", ".", "00", "5"), "1.5");
});

test("38 for kg: the wording, the live point, and 2.5 kg goes in the sale", async () => {
  const screen = await howMany({ product: sugar() });
  assert.match(textOf(screen.view.tree), /How much Sugar\?.*10\.45 for 1 kg.*Amount of Sugar/);
  assert.equal(screen.big(), "1 kg");
  assert.equal(labelled(screen.view, ".")?.props.disabled ?? buttons(screen.view).find((node) => textOf(node) === ".").props.disabled, false);
  screen.press("2", ".", "5");
  assert.equal(screen.big(), "2.5 kg");
  assert.equal(textOf(screen.add()), "Add 2.5 kg");
  screen.tapAdd();
  const [, params] = screen.added[0];
  assert.deepEqual(params.saleItems.map((line) => [line.quantityMilli, line.unit]), [[2500, "kg"]]);
  assert.equal(params.amountPesewas, 2613);
});

test("38 for kg: '.' replaces the starting number; 0 cannot be added", async () => {
  const screen = await howMany({ product: sugar() });
  screen.press(".");
  assert.equal(screen.big(), "0. kg");
  screen.tapAdd();
  assert.equal(screen.added.length, 0);
  assert.equal(screen.alert(), "Enter an amount above 0.");
  screen.press("5");
  screen.tapAdd();
  assert.equal(screen.added[0][1].saleItems[0].quantityMilli, 500);
});

test("38: litres read 1 litre and 1.5 litres; a piece keeps its wording and a disabled '.'", async () => {
  const oil = await howMany({ product: sugar({ name: "Oil", unit: "litre" }) });
  assert.equal(textOf(oil.add()), "Add 1 litre");
  oil.press("1", ".", "5");
  assert.equal(textOf(oil.add()), "Add 1.5 litres");
  const bread = await howMany({ product: sugar({ name: "Bread", unit: "piece" }) });
  assert.match(textOf(bread.view.tree), /How many Bread\?.*10\.45 each.*Number of Bread/);
  assert.equal(bread.big(), "1");
  assert.equal(buttons(bread.view).find((node) => textOf(node) === ".").props.disabled, true);
});

test("38: a line that rounds to nothing is blocked with its message", async () => {
  const screen = await howMany({ product: sugar({ defaultPricePesewas: 1 }) });
  screen.press(".", "4", "9", "9");
  screen.tapAdd();
  assert.equal(screen.alert(), "This amount is too small to sell.");
  assert.equal(screen.added.length, 0);
  screen.press("Delete", "Delete", "Delete", "5");
  assert.equal(screen.alert(), "", "gone when the number changes");
  screen.tapAdd();
  assert.equal(screen.added.length, 1);
});

async function sell(saleItems) {
  const { default: SellWithItems } = await loadJsx("src/pos/SellWithItems.jsx");
  setLiveQuery(() => ({ products: [sugar()], error: "" }));
  const opened = [];
  const updates = [];
  // The lines live in the sale sheet on the phone (wiring 20 SALE SHEET): it starts open here.
  const view = render({ type: SellWithItems, props: { params: { saleItems, saleSheetOpen: true }, onBack() {}, onNavigate: (...args) => opened.push(args), onUpdateParams: (next) => updates.push(next) } });
  return { view, opened, updates };
}

// The tile's pill is also "Less {item}" (27 Dec 2026): a line's own control is read in the sheet.
const inSheet = (view, label) => [...walk([...walk(view.tree)].find((node) => node.props?.["data-sale-sheet"] === ""))].find((node) => node.props?.["aria-label"] === label);

test("20: 2.5 is never cut down: the badge, the tile's name, and opening the line again", async () => {
  const { view, opened } = await sell([sugarLine(2500)]);
  const badge = [...walk(view.tree)].find((node) => node.props?.["data-count-badge"] !== undefined);
  assert.equal(textOf(badge), "2.5 kg");
  assert.ok(buttons(view).some((node) => /2\.5 kg in the sale/.test(node.props["aria-label"] ?? "")));
  labelled(view, "Quantity Sugar").props.onClick();
  const [route, params] = opened[0];
  assert.equal(route, "HowManyItem");
  const again = await howMany(params);
  assert.equal(again.big(), "2.5 kg");
  again.tapAdd();
  assert.equal(again.added[0][1].saleItems[0].quantityMilli, 2500, "Add without typing keeps 2.5");
});

test("20: half a kg still marks its tile", async () => {
  const { view } = await sell([sugarLine(500)]);
  assert.equal(textOf([...walk(view.tree)].find((node) => node.props?.["data-count-badge"] !== undefined)), "0.5 kg");
});

test("20: − and + step by one whole unit; − is off at 1 or less", async () => {
  const { view, updates } = await sell([sugarLine(1500)]);
  inSheet(view, "Less Sugar").props.onClick();
  labelled(view, "More Sugar").props.onClick();
  assert.deepEqual(updates.map((next) => next.saleItems[0].quantityMilli), [500, 2500]);
  for (const quantityMilli of [1000, 500]) assert.equal(inSheet((await sell([sugarLine(quantityMilli)])).view, "Less Sugar").props.disabled, true, quantityMilli);
});

test("20: − to a line worth nothing is blocked with the message", async () => {
  const { view, updates } = await sell([sugarLine(1400, { unitPricePesewas: 1 })]);
  inSheet(view, "Less Sugar").props.onClick();
  view.rerender();
  assert.equal(updates.length, 0);
  assert.match(textOf(view.tree), /This amount is too small to sell\./);
});
