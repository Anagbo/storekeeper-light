import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { product, productIdFor } from "./helpers/builders.js";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

// rules_global.sell_tiles_four on 20 and D9: four tiles (the items in the most sales of the last 30 days), Show more
// and Show less, the items in the sale always there, Find item over every item, and no tile moved under a finger.
globalThis.HTMLElement ??= class {};
const DAY = 86_400_000;
const ITEMS = ["Bread", "Coffee", "Eggs", "Milk", "Oil", "Rice", "Salt", "Sugar"].map((name, index) => product({ id: productIdFor(index + 1), name, defaultPricePesewas: 100 }));
const AZ = ITEMS.map(({ name }) => name);
const item = (name) => ITEMS.find((entry) => entry.name === name);
const line = (name, quantityMilli = 1_000) => ({ productId: item(name).id, name, quantityMilli, unit: "piece", unitPricePesewas: 100 });
let next = 0;
const sale = (...lines) => ({ id: `sale-${(next += 1)}`, type: "sale", createdAt: Date.now() - DAY, items_json: JSON.stringify(lines) });

// Sugar is in 4 sales, Salt in 3, Rice in 2, Oil in 1; Bread went out 900 at a time, but in one sale only.
const SALES = () => [
  ...Array.from({ length: 4 }, () => sale(line("Sugar"))), ...Array.from({ length: 3 }, () => sale(line("Salt"))),
  sale(line("Rice")), sale(line("Rice")), sale(line("Bread", 900_000)), sale(line("Oil", 5_000))
];
const MOST_SOLD = ["Sugar", "Salt", "Rice", "Bread"];
const BY_QUANTITY = ["Bread", "Oil", "Sugar", "Salt", "Rice", "Coffee", "Eggs", "Milk"];

let answers = new Map();
let salesReads = 0;
let holdSales = null;
// The ranking is kept in memory (sell_tiles_four point 10): each test loads the screen anew, so it starts with none.
let run = 0;
const liveQuery = (deps, query) => {
  const key = `${query}|${JSON.stringify(deps)}`;
  if (!answers.has(key)) {
    answers.set(key, undefined);
    const ofSales = String(query).includes("transactions");
    if (ofSales) salesReads += 1;
    Promise.resolve(ofSales ? holdSales : null).then(query).then((value) => answers.set(key, value));
  }
  return answers.get(key);
};
beforeEach(async () => {
  answers = new Map();
  salesReads = 0;
  holdSales = null;
  run += 1;
  setLiveQuery(liveQuery);
  await Promise.all([db.products.clear(), db.transactions.clear()]);
  await db.products.bulkAdd(ITEMS.map((entry) => ({ ...entry, active: true, trackStock: true })));
});
after(async () => {
  setLiveQuery(null);
  db.close();
  await db.delete();
});

const settle = async (view) => {
  for (let round = 0; round < 10; round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    view.rerender();
  }
};
const SCREENS = [["phone", "src/pos/SellWithItems.jsx", {}], ["wide", "src/pos/SellWithItemsWide.jsx", { layout: { mode: "wide", wide: true } }]];
async function open([, file, props], saleItems = []) {
  const { default: Screen } = await loadJsx(file, {}, run);
  const view = render({ type: Screen, props: { ...props, params: { saleItems }, onBack() {}, onNavigate() {}, onUpdateParams() {}, onOtherAmount() {}, onSaveSale() {} } });
  await settle(view);
  return view;
}
const nodes = (view, test_) => [...walk(view.tree)].filter((node) => typeof node.type === "string" && test_(node));
const tiles = (view) => nodes(view, (node) => node.props?.["data-item-tile"] !== undefined).map((node) => node.props["data-item-tile"]);
const toggle = (view) => nodes(view, (node) => node.props?.["data-sell-tiles-toggle"] !== undefined)[0];
const press = (view) => { toggle(view).props.onClick(); view.rerender(); };
const lessButton = (view) => nodes(view, (node) => node.props?.["data-sell-tiles-less"] !== undefined)[0];
const pressLess = (view) => { lessButton(view).props.onClick(); view.rerender(); };
const type = (view, value) => { nodes(view, (node) => node.type === "input")[0].props.onChange({ target: { value } }); view.rerender(); };
const grid = (view) => nodes(view, (node) => typeof node.props?.onPointerDownCapture === "function")[0];

for (const screen of SCREENS) {
  const usual = screen[0] === "phone" ? BY_QUANTITY : AZ;

  // Opened: the 4 stay where they are, the others follow in the usual order.
  const opened = [...MOST_SOLD, ...usual.filter((name) => !MOST_SOLD.includes(name))];

  test(`${screen[0]}: closed, the 4 items in the most sales; Show more adds the next in the usual order; Show less goes back`, async () => {
    await db.transactions.bulkAdd(SALES());
    const view = await open(screen);
    assert.deepEqual(tiles(view), MOST_SOLD, "sales counted, not quantities; the tie of Bread and Oil in the grid's order");
    assert.equal(textOf(toggle(view)), "Show more");
    assert.equal(lessButton(view), undefined);
    press(view);
    assert.deepEqual(tiles(view), opened);
    assert.equal(toggle(view), undefined, "every item shows: no Show more");
    assert.equal(textOf(lessButton(view)), "Show less");
    pressLess(view);
    assert.deepEqual(tiles(view), MOST_SOLD);
    assert.equal(textOf(toggle(view)), "Show more");
    assert.equal(lessButton(view), undefined);
  });

  // 22 items: the grid mounts more than 24 in batches by effects, which this renderer does not run (the Edge test
  // of the buttons covers a longer list).
  test(`${screen[0]}: 22 items: 4, then 12, 20 and all; no tile moves; a sale item from further down stays`, async () => {
    const extra = Array.from({ length: 14 }, (_, index) => product({ id: productIdFor(index + 100), name: `Tin ${String(index + 1).padStart(2, "0")}`, defaultPricePesewas: 100 }));
    await db.products.bulkAdd(extra.map((entry) => ({ ...entry, active: true, trackStock: true })));
    await db.transactions.bulkAdd(SALES());
    const far = { productId: extra[13].id, name: "Tin 14", quantityMilli: 1_000, unit: "piece", unitPricePesewas: 100 };
    await open(screen);
    for (const [saleItems, counts] of [[[], [4, 12, 20, 22]], [[far], [5, 13, 21, 22]]]) {
      const view = await open(screen, saleItems);
      let before = tiles(view);
      assert.equal(before.length, counts[0]);
      for (const count of counts.slice(1)) {
        press(view);
        assert.deepEqual(tiles(view).slice(0, before.length), before, `${count}: the tiles on screen stay`);
        before = tiles(view);
        assert.equal(before.length, count, "the next 8, the sale item counted once");
        assert.equal(new Set(before).size, count);
        assert.equal(textOf(lessButton(view)), "Show less");
      }
      assert.equal(toggle(view), undefined, "every item shows: no Show more");
      type(view, "tin 1");
      assert.deepEqual(tiles(view), ["Tin 10", "Tin 11", "Tin 12", "Tin 13", "Tin 14"]);
      assert.equal(lessButton(view), undefined, "no button while searching");
      type(view, "");
      assert.deepEqual(tiles(view), before, "the list is as far open as before");
      pressLess(view);
      assert.deepEqual(tiles(view), [...MOST_SOLD, ...saleItems.map(({ name }) => name)]);
      press(view);
      assert.equal(tiles(view).length, counts[1], "from the start again");
    }
  });

  test(`${screen[0]}: no sales at all: the first 4 A to Z`, async () => {
    const view = await open(screen);
    assert.deepEqual(tiles(view), AZ.slice(0, 4));
  });

  test(`${screen[0]}: an item in the sale outside the 4 stays visible with its badge, after the 4`, async () => {
    await db.transactions.bulkAdd(SALES());
    await open(screen);
    const view = await open(screen, [line("Milk", 2_000), line("Salt")]);
    assert.deepEqual(tiles(view), [...MOST_SOLD, "Milk"]);
    const milk = nodes(view, (node) => node.props?.["data-item-tile"] === "Milk")[0];
    assert.match(textOf(milk), /×2/);
    press(view);
    assert.deepEqual(tiles(view), [...MOST_SOLD, "Milk", ...usual.filter((name) => ![...MOST_SOLD, "Milk"].includes(name))], "opened: each item once, none moved");
  });

  test(`${screen[0]}: Find item shows every match and no button, until it is empty again`, async () => {
    await db.transactions.bulkAdd(SALES());
    const view = await open(screen);
    type(view, "i");
    assert.deepEqual(tiles(view), usual.filter((name) => /i/i.test(name)));
    type(view, "e");
    assert.deepEqual(tiles(view), usual.filter((name) => /e/i.test(name)));
    assert.equal(toggle(view), undefined);
    type(view, "a");
    assert.equal(toggle(view), undefined);
    type(view, "");
    assert.deepEqual(tiles(view), MOST_SOLD);
    assert.equal(textOf(toggle(view)), "Show more");
  });

  test(`${screen[0]}: the sales never hold the tiles back, are read once, and never move a tile that is pressed`, async () => {
    const listeners = {};
    const realWindow = globalThis.window;
    globalThis.window = { addEventListener: (name, listener) => { listeners[name] = listener; }, removeEventListener() {} };
    try {
      await db.transactions.bulkAdd(SALES());
      let release;
      holdSales = new Promise((resolve) => { release = resolve; });
      const view = await open(screen);
      assert.deepEqual(tiles(view), AZ.slice(0, 4), "before the sales are read: A to Z");
      grid(view).props.onPointerDownCapture();
      release();
      await settle(view);
      assert.deepEqual(tiles(view), AZ.slice(0, 4), "pressed: nothing moves");
      listeners.pointerup();
      await settle(view);
      assert.deepEqual(tiles(view), AZ.slice(0, 4), "just lifted: the click is still to come");
      await new Promise((resolve) => setTimeout(resolve, 450));
      view.rerender();
      assert.deepEqual(tiles(view), MOST_SOLD, "then the most sold");
      assert.equal(salesReads, 1);
    } finally {
      globalThis.window = realWindow;
    }
  });
}

// Point 10. Milk then outsells everything; the clock is the test's own.
const MILK_FIRST = ["Milk", "Sugar", "Salt", "Rice"];
async function openAgain(saleItems) {
  answers = new Map();
  return tiles(await open(SCREENS[0], saleItems));
}
async function firstReadThenMilkSells(t) {
  let clock = Date.now();
  t.mock.method(Date, "now", () => clock);
  await db.transactions.bulkAdd(SALES());
  assert.deepEqual(await openAgain(), MOST_SOLD);
  await db.transactions.bulkAdd(Array.from({ length: 9 }, () => sale(line("Milk"))));
  return (seconds) => { clock += seconds * 1000; };
}

test("a fresh sale reads the ranking again, once a minute at most", async (t) => {
  const pass = await firstReadThenMilkSells(t);
  pass(59);
  assert.deepEqual(await openAgain(), MOST_SOLD, "59 seconds: the kept ranking");
  pass(2);
  assert.deepEqual(await openAgain(), MILK_FIRST);
});

test("a sale in progress keeps its order, whatever was saved since and however long ago", async (t) => {
  const pass = await firstReadThenMilkSells(t);
  pass(3600);
  assert.deepEqual((await openAgain([line("Rice")])).slice(0, 4), MOST_SOLD);
  assert.deepEqual(await openAgain(), MILK_FIRST, "the next empty sale reads again");
});

test("4 items or fewer: every item and no button", async () => {
  await db.products.bulkDelete(ITEMS.slice(4).map(({ id }) => id));
  const view = await open(SCREENS[0]);
  assert.deepEqual(tiles(view), AZ.slice(0, 4));
  assert.equal(toggle(view), undefined);
});

test("the kept answer: a sale saved while Sell is open reads nothing again", async () => {
  await db.transactions.bulkAdd(SALES());
  let query;
  setLiveQuery((deps, asked) => {
    if (String(asked).includes("transactions")) query = asked;
    return liveQuery(deps, asked);
  });
  await open(SCREENS[0]);
  const first = await query();
  await db.transactions.bulkAdd(Array.from({ length: 9 }, () => sale(line("Milk"))));
  assert.equal(await query(), first);
});

// rules_global.stock_arrived_layout point 3 (29 Dec 2026; before, 80 showed every item).
test("Stock arrived: 4 items A to Z on the phone and every item with a line in its place; Show more, Show less, and a search over all", async () => {
  const tins = Array.from({ length: 8 }, (_, index) => product({ id: productIdFor(index + 100), name: `Tin ${index + 1}`, defaultPricePesewas: 100 }));
  await db.products.bulkAdd(tins.map((entry) => ({ ...entry, active: true, trackStock: true })));
  await db.transactions.bulkAdd(SALES());
  const { default: StockArrived } = await loadJsx("src/pos/StockArrived.jsx");
  const view = render({ type: StockArrived, props: { params: { stockLines: [{ productId: item("Salt").id, quantity: "2", cost: "" }] }, onBack() {}, onSaved() {}, onUpdateParams() {} } });
  await settle(view);
  const closed = [...AZ.slice(0, 4), "Salt"];
  const all = [...AZ, ...tins.map(({ name }) => name)];
  assert.deepEqual(tiles(view), closed);
  assert.equal(lessButton(view), undefined);
  press(view);
  assert.deepEqual(tiles(view), all.slice(0, 13), "8 more than were there, in the order of the list");
  type(view, "tin");
  assert.deepEqual(tiles(view), tins.map(({ name }) => name));
  assert.deepEqual([toggle(view), lessButton(view)], [undefined, undefined]);
  type(view, "");
  press(view);
  assert.deepEqual(tiles(view), all);
  assert.equal(toggle(view), undefined);
  pressLess(view);
  assert.deepEqual(tiles(view), closed);
});
