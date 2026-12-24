import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { saleLine } from "./helpers/builders.js";
import { textOf, walk } from "./helpers/renderJsx.js";
import { becomeRole, freshShop, goTo, has, openAs, reloadQueries } from "./helpers/roleApp.js";

// The item's Deliveries (rules_global.analysis_screens points 3 and 4) on the real PosApp: the row on the item's
// details, phone and wide, and the screen it opens. Records are made by the app's own saves.
const ALL = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;
// The salesperson signed in on the shared phone (openAs "sellerWithEveryRight").
const AMA = { userId: "u-1", name: "Ama", role: "salesperson", hasOwnPin: true };
const KOFI = { userId: "u-2", name: "Kofi", role: "salesperson", hasOwnPin: true };
const ROW = "Deliveries";

let m;
let shopId;
let app;
let rice;
let soap;

beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  m.sellerList.resetSellerListMemory();
  m.sellingAs.resetSellingAs();
  rice = await m.products.createProduct({ name: "Rice", pricePesewas: 500, stock: { trackStock: true, unit: "piece", countedQuantityMilli: null } });
  soap = await m.products.createProduct({ name: "Soap", pricePesewas: 300 });
});
afterEach(() => {
  app?.unmount();
  app?.restoreConsole();
  app = null;
  m.sellingAs.resetSellingAs();
  m.sellerList.resetSellerListMemory();
});

// The owner's app; without: capabilities the plan does not have.
async function open({ width, role = "owner", without = [] } = {}) {
  app = await openAs(m, shopId, role, { width });
  if (without.length) {
    await m.rememberShopAccounts([shopId], { userId: "u-1", role, capabilities: ALL.filter((name) => !without.includes(name)), limits: {}, planId: "test" }, { replace: true });
    await app.settle();
  }
  return app;
}

// The item's details: 40 on the phone, the Items page with the item in its pane on wide.
const details = (item, width) => (width ? goTo(app, "MyItems", { itemsSelected: item.id }) : goTo(app, "EditItem", { itemId: item.id }));

for (const width of [undefined, 800, 1280]) {
  const where = width ?? "phone";

  test(`row, ${where}: opens the item's Deliveries, and Back returns to the item`, async () => {
    await open({ width });
    await details(rice, width);
    await app.tap(ROW);
    assert.equal(app.route, "ItemDeliveries");
    assert.match(app.text(), /Deliveries/);
    assert.match(app.text(), /Rice/);
    assert.match(app.text(), /Oldest stock is counted as sold first\./);
    await app.tap("Back");
    assert.equal(app.route, width ? "MyItems" : "EditItem");
    assert.equal(has(app, ROW), true, "the same item is open again");
  });

  test(`row, ${where}: not for an item that is not counted, nor without view_reports`, async () => {
    await open({ width });
    await details(soap, width);
    assert.match(app.text(), /Count how many I have/);
    assert.equal(has(app, ROW), false);
    app.unmount();
    app.restoreConsole();
    await open({ width, without: ["view_reports"] });
    await details(rice, width);
    assert.match(app.text(), /Count how many I have/);
    assert.equal(has(app, ROW), false);
  });
}

const at = (day, hour = 10) => new Date(2026, 10, day, hour).getTime();
let attempts = 0;
async function sell(day, item, units) {
  attempts += 1;
  await m.sales.recordCashSale({
    amountPesewas: units * 500, attemptId: `item-deliveries-${attempts}`, now: at(day),
    saleItems: [saleLine({ productId: item.id, name: item.name, unit: "piece", quantityMilli: units * 1000, unitPricePesewas: 500 }, { saved: true })]
  });
}
const deliver = (day, item, units, unitCostPesewas = null) =>
  m.stock.recordStockArrived({ lines: [{ productId: item.id, quantityMilli: units * 1000, unitCostPesewas }], now: at(day) });

// By hand, sold at 5.00 each. 01/11: 10 arrive at 3.00. 03/11: 7 sold. 05/11: 10 arrive at 3.50.
// 06/11: 5 sold, 3 from the first delivery (now sold out, 5 days after it came) and 2 from the second.
// 08/11: a salesperson records 6, so no cost.
async function riceShop() {
  await deliver(1, rice, 10, 300);
  await sell(3, rice, 7);
  await deliver(5, rice, 10, 350);
  await sell(6, rice, 5);
  await becomeRole(m, shopId, "salesperson");
  await deliver(8, rice, 6);
  await becomeRole(m, shopId, "owner");
}
const NO_COST = ["Arrived 08/11/2026", "6", "Cost not entered", "Sold0", "Left6", "Sales₵0.00"];
const PARTLY = ["Arrived 05/11/2026", "10", "Paid for one₵3.50", "Sold2", "Left8", "Sales₵10.00", "Profit₵3.00", "First sale06/11/2026"];
const SOLD_OUT = ["Arrived 01/11/2026", "10", "Paid for one₵3.00", "Sold10", "Left0", "Sales₵50.00", "Profit₵20.00", "First sale03/11/2026", "Sold out06/11/2026", "Days to sell out5"];

const nodes = (name, tree = app.view.tree) => [...walk(tree)].filter((node) => typeof node.type === "string" && node.props?.[name] !== undefined);
const cards = () => nodes("data-delivery").map((card) => {
  const heading = [...walk(card)].find((node) => node.type === "h2");
  return [...[...walk(heading)].filter((node) => node.type === "span").map(textOf), ...nodes("data-delivery-line", card).map(textOf)].map((text) => text.trim());
});
async function openDeliveries(item, options = {}) {
  await open(options);
  await details(item, options.width);
  await app.tap(ROW);
  assert.equal(app.route, "ItemDeliveries");
}

for (const width of [undefined, 800, 1280]) {
  test(`cards, ${width ?? "phone"}: three deliveries worked out by hand, newest first`, async () => {
    await riceShop();
    await openDeliveries(rice, { width });
    assert.deepEqual(cards(), [NO_COST, PARTLY, SOLD_OUT]);
  });
}

test("cards: without view_profit, or with profit switched off, nothing about cost or profit", async () => {
  await riceShop();
  const withoutMoney = [NO_COST, PARTLY, SOLD_OUT].map((card) => card.filter((text) => !/^(Cost|Paid|Profit)/.test(text)));
  await openDeliveries(rice, { without: ["view_profit"] });
  assert.deepEqual(cards(), withoutMoney);
  assert.doesNotMatch(app.text(), /cost|paid|profit/i);
  app.unmount();
  app.restoreConsole();
  await m.preferences.setPreference("showEstimatedProfit", false);
  await openDeliveries(rice);
  assert.deepEqual(cards(), withoutMoney);
});

test("cards: a right to see profit that is taken away while the screen is open takes the figures away", async () => {
  await riceShop();
  await openDeliveries(rice);
  assert.match(app.text(), /Profit/);
  await m.rememberShopAccounts([shopId], { userId: "u-1", role: "owner", capabilities: ALL.filter((name) => name !== "view_profit"), limits: {}, planId: "test" }, { replace: true });
  await app.settle();
  assert.equal(cards().length, 3);
  assert.doesNotMatch(app.text(), /cost|paid|profit/i);
});

test("cards: a loss has a minus; goods lost, not sold, are no Sold out; opening and found stock are not deliveries", async () => {
  const milk = await m.products.createProduct({ name: "Milk", pricePesewas: 500, stock: { trackStock: true, unit: "piece", countedQuantityMilli: null } });
  await m.stock.recordStockCount({ productId: milk.id, countedQuantityMilli: 1000, now: at(1) });
  await deliver(2, milk, 4, 600);
  await sell(3, milk, 2);
  await m.stock.recordStockAdjust({ productId: milk.id, signedQuantityMilli: -3000, reason: "damaged", now: at(4) });
  await m.stock.recordStockCount({ productId: milk.id, countedQuantityMilli: 5000, now: at(5) });
  await openDeliveries(milk);
  assert.deepEqual(cards(), [["Arrived 02/11/2026", "4", "Paid for one₵6.00", "Sold1", "Lost3", "Left0", "Sales₵5.00", "Profit−₵1.00", "First sale03/11/2026"]]);
});

const LOADING = /Loading this screen…/;
const EMPTY = /No deliveries yet\. Tap Stock arrived when you get more\./;

test("states: no delivery yet says what to do next", async () => {
  await openDeliveries(rice);
  assert.deepEqual(cards(), []);
  assert.match(app.text(), EMPTY);
  assert.doesNotMatch(app.text(), LOADING);
});

test("states: while the sales are read it says so, Back works, and nothing says empty", async () => {
  await riceShop();
  await open();
  await details(rice);
  // The loader's read transaction waits until `release`.
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const transaction = m.db.transaction;
  m.db.transaction = (...args) => held.then(() => transaction(...args));
  try {
    await app.tap(ROW);
    assert.equal(app.route, "ItemDeliveries");
    assert.match(app.text(), LOADING);
    assert.match(app.text(), /Rice/);
    assert.doesNotMatch(app.text(), EMPTY);
    assert.deepEqual(cards(), []);
    await app.tap("Back");
    assert.equal(app.route, "EditItem");
    await app.tap(ROW);
    assert.match(app.text(), LOADING);
    release();
    await app.settle();
    assert.deepEqual(cards(), [NO_COST, PARTLY, SOLD_OUT]);
    assert.doesNotMatch(app.text(), LOADING);
  } finally {
    release();
    m.db.transaction = transaction;
  }
});

test("states: a read that fails says so, and Back works", async () => {
  await riceShop();
  await open();
  await details(rice);
  const transaction = m.db.transaction;
  m.db.transaction = () => Promise.reject(new Error("test: the read failed"));
  try {
    await app.tap(ROW);
    assert.match(app.text(), /Items could not be loaded\. Try again\./);
    assert.doesNotMatch(app.text(), LOADING);
    assert.doesNotMatch(app.text(), EMPTY);
    assert.deepEqual(cards(), []);
    await app.tap("Back");
    assert.equal(app.route, "EditItem");
  } finally {
    m.db.transaction = transaction;
  }
});

test("states: an item whose unit changed after it was sold shows why, and no figures", async () => {
  await riceShop();
  await m.products.updateProduct(rice.id, { name: "Rice", price: "5", stock: { trackStock: true, unit: "kg", lowStockAtMilli: null, countedQuantityMilli: null } });
  await openDeliveries(rice);
  assert.deepEqual(cards(), []);
  assert.match(app.text(), /You changed the unit of this item, so we cannot show its deliveries\./);
  assert.doesNotMatch(app.text(), EMPTY);
});

test("a removed item has no deliveries to see", async () => {
  await riceShop();
  await openDeliveries(rice);
  await m.products.removeProduct(rice.id);
  reloadQueries();
  await app.settle();
  assert.deepEqual(cards(), []);
  assert.match(app.text(), /This item is no longer available\./);
});

test("row: typed values ask the leave question first", async () => {
  await open();
  await details(rice);
  await app.type("Selling price for one", "9");
  await app.tap(ROW);
  assert.equal(app.route, "EditItem");
  await app.tap("Leave");
  assert.equal(app.route, "ItemDeliveries");
});

test("route: a salesperson and a plan without view_reports are sent to the start", async () => {
  for (const options of [{ role: "salesperson" }, { without: ["view_reports"] }]) {
    await open(options);
    await goTo(app, "MyItems");
    assert.equal(has(app, ROW), false);
    await goTo(app, "ItemDeliveries", { itemId: rice.id });
    app.expectAtStart(JSON.stringify(options));
    app.unmount();
    app.restoreConsole();
  }
});

test("shared phone: no row, and the open screen closes, while somebody else is chosen", async () => {
  await m.sellerList.writeStoredSellers(m.db, { shared: true, sellers: [AMA, KOFI] });
  m.sellingAs.chooseSeller(AMA, shopId);
  await open({ role: "sellerWithEveryRight" });
  await details(rice);
  await app.tap(ROW);
  assert.equal(app.route, "ItemDeliveries");
  m.sellingAs.chooseSeller(KOFI, shopId);
  await app.settle();
  assert.equal(app.route, "EditItem");
  assert.equal(has(app, ROW), false);
});

const counted = (name) => m.products.createProduct({ name, pricePesewas: 500, stock: { trackStock: true, unit: "piece", countedQuantityMilli: null } });
const lose = (day, item, units, reason) => m.stock.recordStockAdjust({ productId: item.id, signedQuantityMilli: -units * 1000, reason, now: at(day) });
// The quantity of a card and of one of its lines, as numbers (a piece is the number alone); 0 with no such line.
const numberOf = (card, label) => Number(card.find((text) => text.startsWith(label))?.slice(label.length) ?? 0);

// By hand, each with one delivery of 10. Salt: 4 sold. Oil: 3 expired. Beans: 4 sold, 2 lost, then a count
// finds 1, so 3 more are lost: 5.
for (const shop of [
  { name: "sold only", sold: 4, lost: 0, left: 6, run: (item) => sell(3, item, 4) },
  { name: "lost only", sold: 0, lost: 3, left: 7, run: (item) => lose(3, item, 3, "expired") },
  {
    name: "sold and lost", sold: 4, lost: 5, left: 1,
    run: async (item) => {
      await sell(3, item, 4);
      await lose(4, item, 2, "lost");
      await m.stock.recordStockCount({ productId: item.id, countedQuantityMilli: 1000, now: at(5) });
    }
  }
]) {
  test(`lost, ${shop.name}: Sold, Lost and Left add up to the delivery; Lost only when goods were lost`, async () => {
    const item = await counted("Salt");
    await deliver(2, item, 10, 300);
    await shop.run(item);
    await openDeliveries(item);
    const [card] = cards();
    const labels = card.map((text) => text.replace(/\d.*$/, ""));
    assert.equal(numberOf(card, "Sold"), shop.sold);
    assert.equal(numberOf(card, "Lost"), shop.lost);
    assert.equal(numberOf(card, "Left"), shop.left);
    assert.equal(numberOf(card, "Sold") + numberOf(card, "Lost") + numberOf(card, "Left"), Number(card[1]));
    assert.equal(labels.includes("Lost"), shop.lost > 0);
    if (shop.lost) assert.equal(labels.indexOf("Lost"), labels.indexOf("Sold") + 1, "between Sold and Left");
    if (shop.lost) assert.equal(labels.indexOf("Left"), labels.indexOf("Lost") + 1, "between Sold and Left");
  });
}

test("recorded after a count: said on that delivery only", async () => {
  const gari = await counted("Gari");
  await deliver(2, gari, 10, 300);
  await m.stock.recordStockCount({ productId: gari.id, countedQuantityMilli: 14_000, now: at(4) });
  // Recorded on 05/11, after that count, as arrived on 03/11, before it.
  await m.stock.recordStockArrived({ lines: [{ productId: gari.id, quantityMilli: 4000, unitCostPesewas: null }], arrivedAt: at(3), now: at(5) });
  await openDeliveries(gari);
  assert.deepEqual(cards().map((card) => card[0]), ["Arrived 03/11/2026", "Arrived 02/11/2026"]);
  assert.deepEqual(nodes("data-delivery").map((card) => nodes("data-delivery-after-count", card).map(textOf)), [["Recorded after a count"], []]);
});

// Every card in the order of the screen: what it is (delivery, or the name of its group), then its texts.
const everyCard = () => [...walk(app.view.tree)]
  .filter((node) => typeof node.type === "string" && (node.props?.["data-delivery"] !== undefined || node.props?.["data-stock-group"] !== undefined))
  .map((card) => [
    card.props["data-stock-group"] ?? "delivery",
    ...[...walk([...walk(card)].find((node) => node.type === "h2"))].filter((node) => node.type === "span").map(textOf),
    ...nodes("data-delivery-line", card).map(textOf)
  ].map((text) => text.trim()));
// The first count of an item, saved by its form on that day (the form takes the time of the clock).
async function start(day, item, units) {
  const clock = Date.now;
  Date.now = () => at(day);
  try {
    await m.products.updateProduct(item.id, {
      name: item.name, pricePesewas: 500, costPricePesewas: item.cost_price_pesewas ?? null,
      stock: { trackStock: true, unit: "piece", lowStockAtMilli: null, countedQuantityMilli: units * 1000 }
    });
  } finally {
    Date.now = clock;
  }
}

// By hand, sold at 5.00 each, cost 3.00 at the start. 01/11: 2 sold before anything is recorded. 02/11: 10
// counted. 03/11: 4 sold. 04/11: 5 arrive at 3.50. 05/11: 14 counted, 11 expected: 3 found. 06/11: 8 sold, 6
// from the start and 2 from the delivery. 07/11: 9 sold: 3 from the delivery, the 3 found, and 3 too many.
async function groupsShop() {
  const milk = await m.products.createProduct({ name: "Milk", pricePesewas: 500, costPricePesewas: 300, stock: { trackStock: true, unit: "piece", countedQuantityMilli: null } });
  await sell(1, milk, 2);
  await start(2, milk, 10);
  await sell(3, milk, 4);
  await deliver(4, milk, 5, 350);
  await m.stock.recordStockCount({ productId: milk.id, countedQuantityMilli: 14_000, now: at(5) });
  await sell(6, milk, 8);
  await sell(7, milk, 9);
  return milk;
}
const GROUPS = [
  // sweep_30b point U1 (24 Dec 2026): found and opening stock say their Sales too: 3 at 5.00 and 10 at 5.00.
  ["found", "Found in a count 05/11/2026", "3", "Sold3", "Left0", "Sales₵15.00"],
  ["delivery", "Arrived 04/11/2026", "5", "Paid for one₵3.50", "Sold5", "Left0", "Sales₵25.00", "Profit₵7.50", "First sale06/11/2026", "Sold out07/11/2026", "Days to sell out3"],
  ["opening", "Stock at the start 02/11/2026", "10", "Paid for one₵3.00", "Sold10", "Left0", "Sales₵50.00", "Profit₵20.00"],
  ["soldBefore", "Sold before stock was recorded", "2", "Sales₵10.00"],
  ["soldMore", "Sold more than was recorded", "3", "Sales₵15.00"]
];

for (const width of [undefined, 1280]) {
  test(`groups, ${width ?? "phone"}: opening and found by their date, the two sales groups last, worked out by hand`, async () => {
    const milk = await groupsShop();
    await openDeliveries(milk, { width });
    assert.deepEqual(everyCard(), GROUPS);
    assert.doesNotMatch(app.text(), EMPTY);
    assert.doesNotMatch(app.text(), /Cost not entered/);
  });
}

test("groups: none for an item that has only deliveries", async () => {
  await riceShop();
  await openDeliveries(rice);
  assert.deepEqual(everyCard().map(([what]) => what), ["delivery", "delivery", "delivery"]);
});

test("groups: without view_profit nothing about cost or profit", async () => {
  const milk = await groupsShop();
  await openDeliveries(milk, { without: ["view_profit"] });
  assert.deepEqual(everyCard(), GROUPS.map((card) => card.filter((text) => !/^(Paid|Profit)/.test(text))));
  assert.doesNotMatch(app.text(), /cost|paid|profit/i);
});

test("groups: Hide amounts hides their money, not their quantities", async () => {
  const milk = await groupsShop();
  await m.preferences.saveHideAmounts(true);
  await openDeliveries(milk);
  assert.deepEqual(everyCard(), GROUPS.map((card) => card.map((text) => text.replace(/₵[\d.]+$/, "₵ ••••"))));
});

test("groups: a start with no cost says nothing about cost; goods lost from it are said; a delivery dated before it is under it", async () => {
  const oil = await counted("Oil");
  await start(4, oil, 10);
  await lose(5, oil, 3, "damaged");
  await m.stock.recordStockArrived({ lines: [{ productId: oil.id, quantityMilli: 2000, unitCostPesewas: null }], arrivedAt: new Date(2026, 10, 2).getTime(), now: at(6) });
  await openDeliveries(oil);
  assert.deepEqual(everyCard(), [
    ["opening", "Stock at the start 04/11/2026", "10", "Sold0", "Lost3", "Left7", "Sales₵0.00"],
    ["delivery", "Arrived 02/11/2026", "2", "Cost not entered", "Sold0", "Left2", "Sales₵0.00"]
  ]);
});

test("Hide amounts: Paid for one, Sales and Profit are hidden, a loss too; quantities and dates stay", async () => {
  await riceShop();
  const milk = await counted("Milk");
  await deliver(2, milk, 4, 600);
  await sell(3, milk, 2);
  await m.preferences.saveHideAmounts(true);
  const MONEY = /^(Paid for one|Sales|Profit)/;
  const check = (shown, expected) => {
    const found = cards().flat();
    const money = found.filter((text) => MONEY.test(text));
    assert.equal(money.length, shown);
    for (const text of money) assert.match(text, /^(Paid for one|Sales|Profit)\D*••••$/);
    for (const text of money) assert.doesNotMatch(text, /[0-9−]/);
    assert.deepEqual(found.filter((text) => !MONEY.test(text)), expected.flat().filter((text) => !MONEY.test(text)));
    assert.equal(nodes("data-hidden-amount").length, shown);
  };
  await openDeliveries(rice);
  check(7, [NO_COST, PARTLY, SOLD_OUT]);
  app.unmount();
  app.restoreConsole();
  await openDeliveries(milk);
  check(3, [["Arrived 02/11/2026", "4", "Sold2", "Left2", "First sale03/11/2026"]]);
});
