import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { saleLine } from "./helpers/builders.js";
import { textOf, walk } from "./helpers/renderJsx.js";
import { becomeRole, freshShop, goTo, openAs, reloadQueries } from "./helpers/roleApp.js";

// How my stock fared (rules_global.analysis_screens points 3 and 4) on the real PosApp: one row per delivery that
// arrived in the period, newest first, with its figures as of now. Records are made by the app's own saves.
const ALL = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;

let m;
let shopId;
let app;
let attempts = 0;

beforeEach(async () => {
  ({ m, shopId } = await freshShop());
});
afterEach(() => close());
function close() {
  app?.unmount();
  app?.restoreConsole();
  app = null;
}

async function open({ width, role = "owner", without = [] } = {}) {
  app = await openAs(m, shopId, role, { width });
  if (without.length) {
    await m.rememberShopAccounts([shopId], { userId: "u-1", role, capabilities: ALL.filter((name) => !without.includes(name)), limits: {}, planId: "test" }, { replace: true });
    await app.settle();
  }
}

const at = (day, hour = 10) => new Date(2026, 10, day, hour).getTime();
const counted = (name) => m.products.createProduct({ name, pricePesewas: 500, stock: { trackStock: true, unit: "piece", countedQuantityMilli: null } });
const deliver = (now, item, units, unitCostPesewas = null) =>
  m.stock.recordStockArrived({ lines: [{ productId: item.id, quantityMilli: units * 1000, unitCostPesewas }], now });
async function sell(now, item, units) {
  attempts += 1;
  await m.sales.recordCashSale({
    amountPesewas: units * 500, attemptId: `stock-fared-${attempts}`, now,
    saleItems: [saleLine({ productId: item.id, name: item.name, unit: "piece", quantityMilli: units * 1000, unitPricePesewas: 500 }, { saved: true })]
  });
}

// By hand, sold at 5.00 each. Week 1 (01/11 to 07/11) and week 2 (08/11 to 14/11).
// Rice: 02/11 10 arrive at 3.00; 03/11 6 sold; 09/11 5 arrive at 3.50; 10/11 6 sold, 4 from the first delivery
// (now sold out, 8 days after it came) and 2 from the second. Soap: 04/11 a salesperson records 6, so no cost;
// 05/11 1 sold. Oil: 11/11 8 arrive at 6.00; 12/11 3 damaged and 1 sold. Not deliveries: 5 Sugar counted on
// 03/11. Removed: Old soap, 3 arrived on 04/11.
async function shop() {
  const rice = await counted("Rice");
  const soap = await counted("Soap");
  const oil = await counted("Oil");
  const sugar = await counted("Sugar");
  const old = await counted("Old soap");
  await deliver(at(2), rice, 10, 300);
  await sell(at(3), rice, 6);
  await m.stock.recordStockCount({ productId: sugar.id, countedQuantityMilli: 5000, now: at(3) });
  await deliver(at(4), old, 3, 100);
  await becomeRole(m, shopId, "salesperson");
  await deliver(at(4), soap, 6);
  await becomeRole(m, shopId, "owner");
  await sell(at(5), soap, 1);
  await deliver(at(9), rice, 5, 350);
  await sell(at(10), rice, 6);
  await deliver(at(11), oil, 8, 600);
  await m.stock.recordStockAdjust({ productId: oil.id, signedQuantityMilli: -3000, reason: "damaged", now: at(12) });
  await sell(at(12, 11), oil, 1);
  await m.products.removeProduct(old.id);
  return { rice, soap, oil };
}
const WEEK_1 = { kind: "custom", custom: { from: "2026-11-01", to: "2026-11-07" } };
const WEEK_2 = { kind: "custom", custom: { from: "2026-11-08", to: "2026-11-14" } };
const SOAP = ["Soap", "Arrived 04/11/2026", "6", "Sold 1", "Left 5", "Sales ₵5.00"];
const RICE_1 = ["Rice", "Arrived 02/11/2026", "10", "Sold 10", "Left 0", "Sales ₵50.00", "Profit ₵20.00", "Days to sell out 8"];
const OIL = ["Oil", "Arrived 11/11/2026", "8", "Sold 1", "Lost 3", "Left 4", "Sales ₵5.00", "Profit −₵1.00"];
const RICE_2 = ["Rice", "Arrived 09/11/2026", "5", "Sold 2", "Left 3", "Sales ₵10.00", "Profit ₵3.00"];

const marked = (name, tree = app.view.tree) => [...walk(tree)].filter((node) => typeof node.type === "string" && node.props?.[name] !== undefined);
const rowButtons = () => marked("data-stock-row");
const PARTS = ["data-stock-row-name", "data-stock-row-date", "data-stock-row-quantity", "data-stock-row-reason", "data-stock-row-line"];
const cards = () => rowButtons().map((row) => PARTS.flatMap((name) => marked(name, row)).map((node) => textOf(node).trim()));
// From 1024px one table (rules_global.column_headings point 7): each value with the word of its heading before it, as a
// card says it, so the same lists below are right for both.
const tables = () => marked("data-stock-table");
const heads = () => [...walk(marked("data-column-heads", tables()[0])[0])].filter((node) => node.type === "th").map((node) => textOf(node).trim());
function tableRows() {
  const [, , , ...words] = heads();
  return [...walk(tables()[0])].filter((node) => node.type === "tr" && marked("data-row-name", node).length).map((row) => {
    const text = (name) => marked(name, row).map((node) => textOf(node).trim());
    const [arrived, quantity, ...figures] = text("data-row-fact");
    if (quantity === undefined) return [...text("data-row-name"), `Arrived ${arrived}`, ...text("data-row-reason")];
    return [...text("data-row-name"), `Arrived ${arrived}`, quantity, ...figures.flatMap((value, index) => (value ? [`${words[index]} ${value}`] : []))];
  });
}
const rows = () => (tables().length ? tableRows() : cards());
// The table has no column for the days to sell out; the item's Deliveries say it.
const shownAt = (width, list) => (width === 1280 ? list.map((row) => row.filter((text) => !text.startsWith("Days to sell out"))) : list);
async function openStock(moneyChoice, options) {
  await open(options);
  await goTo(app, "HowMyStockFared", { moneyChoice });
  assert.equal(app.route, "HowMyStockFared");
}

for (const width of [undefined, 800, 1280]) {
  const where = width ?? "phone";
  test(`rows, ${where}: the deliveries of each period worked out by hand, newest first, figures as of now`, async () => {
    await shop();
    await openStock(WEEK_1, { width });
    assert.equal(tables().length, width === 1280 ? 1 : 0, "a table from 1024px, cards below");
    assert.deepEqual(rows(), shownAt(width, [SOAP, RICE_1]));
    if (width === 1280) assert.deepEqual(heads(), ["Item", "Arrived", "Quantity", "Sold", "Left", "Sales", "Profit"], "nothing was lost: no Lost");
    assert.match(app.text(), /Oldest stock is counted as sold first\./);
    close();
    await openStock(WEEK_2, { width });
    assert.deepEqual(rows(), [OIL, RICE_2]);
    if (width === 1280) assert.deepEqual(heads(), ["Item", "Arrived", "Quantity", "Sold", "Lost", "Left", "Sales", "Profit"]);
  });

  test(`a row, ${where}: opens its item's Deliveries; Back returns to the same period`, async () => {
    await shop();
    await openStock(WEEK_2, { width });
    rowButtons()[1].props.onClick();
    await app.settle();
    assert.equal(app.route, "ItemDeliveries");
    assert.equal(marked("data-deliveries-item").map(textOf).join(), "Rice");
    assert.equal(marked("data-delivery").length, 2, "every delivery of the item, not of the period");
    await app.tap("Back");
    assert.equal(app.route, "HowMyStockFared");
    assert.deepEqual(rows(), [OIL, RICE_2]);
  });
}

// Times around now, for the picker itself: noon today and noon yesterday.
const noon = (daysBack) => {
  const date = new Date();
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - daysBack, 12).getTime();
};

test("period: opens on Today; Other dates and the X change the rows, as on My money", async () => {
  const rice = await counted("Rice");
  const milk = await counted("Milk");
  await deliver(noon(1), milk, 3, 300);
  await deliver(noon(0), rice, 4, 300);
  await open();
  await goTo(app, "HowMyStockFared");
  const names = () => rows().map(([name]) => name);
  const selected = () => [...walk(marked("data-periods")[0])].filter((node) => node.type === "button" && node.props["aria-pressed"] === true).map((node) => textOf(node).trim());
  assert.deepEqual(names(), ["Rice"]);
  assert.deepEqual(selected(), ["Today"]);
  await app.tap("Other dates");
  await app.tap("Yesterday");
  assert.deepEqual(names(), ["Milk"]);
  assert.deepEqual(selected(), []);
  const [clear] = marked("data-clear-range");
  clear.props.onClick();
  await app.settle();
  assert.deepEqual(names(), ["Rice"]);
  assert.deepEqual(selected(), ["Today"]);
});

test("period: a delivery counts on the day it arrived, from the first moment of the period to the last", async () => {
  const rice = await counted("Rice");
  await deliver(new Date(2026, 10, 7, 23, 59, 59, 999).getTime(), rice, 1, 300);
  await deliver(new Date(2026, 10, 8, 0, 0, 0, 0).getTime(), rice, 2, 300);
  // Recorded in week 2, arrived in week 1.
  await m.stock.recordStockArrived({ lines: [{ productId: rice.id, quantityMilli: 3000, unitCostPesewas: 300 }], arrivedAt: new Date(2026, 10, 6).getTime(), now: at(10) });
  await openStock(WEEK_1);
  assert.deepEqual(rows().map(([, date, quantity]) => [date, quantity]), [["Arrived 07/11/2026", "1"], ["Arrived 06/11/2026", "3"]]);
  close();
  await openStock(WEEK_2);
  assert.deepEqual(rows().map(([, date, quantity]) => [date, quantity]), [["Arrived 08/11/2026", "2"]]);
});

test("no cost or no right to see it: no cost and no Profit anywhere", async () => {
  await shop();
  const noProfit = (list) => list.map((row) => row.filter((text) => !/^Profit/.test(text)));
  await openStock(WEEK_2, { without: ["view_profit"] });
  assert.deepEqual(rows(), noProfit([OIL, RICE_2]));
  assert.doesNotMatch(app.text(), /cost|paid|profit/i);
  close();
  await m.preferences.setPreference("showEstimatedProfit", false);
  await openStock(WEEK_1);
  assert.deepEqual(rows(), noProfit([SOAP, RICE_1]));
  assert.doesNotMatch(app.text(), /cost|paid|profit/i);
});

test("a delivery with no cost, seen by the owner: no cost and no Profit anywhere in the page, not even as an attribute", async () => {
  const soap = await counted("Soap");
  await deliver(at(4), soap, 6);
  await sell(at(5), soap, 1);
  await openStock(WEEK_1);
  assert.deepEqual(rows(), [SOAP]);
  const [row] = rowButtons();
  for (const node of walk(row)) {
    if (typeof node?.type !== "string") continue;
    for (const [name, value] of Object.entries(node.props ?? {})) if (typeof value === "string") assert.doesNotMatch(value, /cost|profit/i, name);
  }
  assert.doesNotMatch(textOf(row), /cost|paid|profit/i);
  // The card Money on your shelf says that an item has no cost; nothing else on the page speaks of one.
  const noCostLine = "1 item with no cost is not counted.";
  assert.ok(app.text().includes(noCostLine));
  assert.doesNotMatch(app.text().replace(noCostLine, ""), /cost|paid for|profit/i);
});

test("the right to see profit taken away while the screen is open takes Profit away", async () => {
  await shop();
  await openStock(WEEK_2);
  assert.match(app.text(), /Profit/);
  await m.rememberShopAccounts([shopId], { userId: "u-1", role: "owner", capabilities: ALL.filter((name) => name !== "view_profit"), limits: {}, planId: "test" }, { replace: true });
  await app.settle();
  assert.equal(rows().length, 2);
  assert.doesNotMatch(app.text(), /profit/i);
});

test("Hide amounts: Sales and Profit are hidden, a loss has no minus; quantities and dates stay", async () => {
  await shop();
  await m.preferences.saveHideAmounts(true);
  await openStock(WEEK_2);
  assert.deepEqual(rows(), [OIL, RICE_2].map((row) => row.map((text) => text.replace(/−?₵[\d.]+$/, "₵ ••••"))));
});

test("a removed item is not listed, also when it is removed while the screen is open", async () => {
  const { rice } = await shop();
  await openStock(WEEK_1);
  assert.doesNotMatch(app.text(), /Old soap/);
  await m.products.removeProduct(rice.id);
  reloadQueries();
  await app.settle();
  assert.deepEqual(rows(), [SOAP]);
});

test("an item whose unit changed after it was sold: its delivery says why and has no figures", async () => {
  const { rice } = await shop();
  await m.products.updateProduct(rice.id, { name: "Rice", price: "5", stock: { trackStock: true, unit: "kg", lowStockAtMilli: null, countedQuantityMilli: null } });
  await openStock(WEEK_1);
  assert.deepEqual(rows(), [SOAP, ["Rice", "Arrived 02/11/2026", "You changed the unit of this item, so we cannot show its deliveries."]]);
});

test("the table, 1280: no right to profit has no Profit column, Hide amounts has dots, a changed unit says why", async () => {
  const { rice } = await shop();
  await openStock(WEEK_2, { width: 1280, without: ["view_profit"] });
  assert.deepEqual(heads(), ["Item", "Arrived", "Quantity", "Sold", "Lost", "Left", "Sales"]);
  assert.doesNotMatch(app.text(), /cost|paid|profit/i);
  close();
  await m.preferences.saveHideAmounts(true);
  await openStock(WEEK_2, { width: 1280 });
  assert.deepEqual(rows(), [OIL, RICE_2].map((row) => row.map((text) => text.replace(/−?₵[\d.]+$/, "₵ ••••"))));
  close();
  await m.preferences.saveHideAmounts(false);
  await m.products.updateProduct(rice.id, { name: "Rice", price: "5", stock: { trackStock: true, unit: "kg", lowStockAtMilli: null, countedQuantityMilli: null } });
  await openStock(WEEK_1, { width: 1280 });
  assert.deepEqual(rows(), [SOAP, ["Rice", "Arrived 02/11/2026", "You changed the unit of this item, so we cannot show its deliveries."]]);
  // Only Soap has figures here, and no cost: no Profit column at all.
  assert.deepEqual(heads(), ["Item", "Arrived", "Quantity", "Sold", "Left", "Sales"]);
});

const LOADING = /Loading this screen…/;
const EMPTY = /No deliveries in this period\. Choose other dates to see more\./;
const FAILED = /Items could not be loaded\. Try again\./;

test("states: a period with no delivery says what to do next; opening and found stock are no deliveries", async () => {
  await openStock(WEEK_1);
  assert.deepEqual(rows(), []);
  assert.match(app.text(), EMPTY);
  close();
  const sugar = await counted("Sugar");
  await m.stock.recordStockCount({ productId: sugar.id, countedQuantityMilli: 5000, now: at(3) });
  // The first count of its form, saved now: the stock at the start, in today's period.
  await m.products.createProduct({ name: "Salt", pricePesewas: 500, stock: { trackStock: true, unit: "piece", countedQuantityMilli: 4000 } });
  for (const choice of [WEEK_1, { kind: "day" }]) {
    await openStock(choice);
    assert.deepEqual(rows(), []);
    assert.match(app.text(), EMPTY);
    assert.doesNotMatch(app.text(), LOADING);
    close();
  }
});

test("states: while the stock is read it says so, the period can be chosen and Back works; nothing says empty", async () => {
  await shop();
  await open();
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const transaction = m.db.transaction;
  m.db.transaction = (...args) => held.then(() => transaction(...args));
  try {
    await goTo(app, "MoreDetails");
    await app.tap("Stock");
    assert.match(app.text(), LOADING);
    assert.doesNotMatch(app.text(), EMPTY);
    assert.deepEqual(rows(), []);
    await app.tap("This week");
    assert.match(app.text(), LOADING);
    await app.tap("Back");
    assert.equal(app.route, "MoreDetails");
    await goTo(app, "HowMyStockFared", { moneyChoice: WEEK_1 });
    assert.match(app.text(), LOADING);
    release();
    await app.settle();
    assert.deepEqual(rows(), [SOAP, RICE_1]);
    assert.doesNotMatch(app.text(), LOADING);
  } finally {
    release();
    m.db.transaction = transaction;
  }
});

test("states: a read that fails says so, not empty, and Back works", async () => {
  await shop();
  await open();
  await goTo(app, "MoreDetails");
  const transaction = m.db.transaction;
  m.db.transaction = () => Promise.reject(new Error("test: the read failed"));
  try {
    await app.tap("Stock");
    assert.match(app.text(), FAILED);
    assert.doesNotMatch(app.text(), LOADING);
    assert.doesNotMatch(app.text(), EMPTY);
    assert.deepEqual(rows(), []);
    await app.tap("Back");
    assert.equal(app.route, "MoreDetails");
  } finally {
    m.db.transaction = transaction;
  }
});

test("the whole shop is read once, and another period reads nothing again", async () => {
  await shop();
  await open();
  let reads = 0;
  const transaction = m.db.transaction;
  // The loader is the one read of the stock records together with the sales.
  m.db.transaction = (mode, ...rest) => {
    const tables = rest.flat().map((table) => table?.name);
    if (mode === "r" && tables.includes("stockEvents") && tables.includes("transactions")) reads += 1;
    return transaction(mode, ...rest);
  };
  try {
    await goTo(app, "HowMyStockFared", { moneyChoice: WEEK_1 });
    assert.equal(rows().length, 2);
    const first = reads;
    assert.equal(first, 1);
    await app.tap("This month");
    assert.equal(reads, first);
  } finally {
    m.db.transaction = transaction;
  }
});
