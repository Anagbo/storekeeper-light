import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { saleLine } from "./helpers/builders.js";
import { textOf, walk } from "./helpers/renderJsx.js";
import { freshShop, goTo, openAs, reloadQueries } from "./helpers/roleApp.js";

// What sells (rules_global.what_sells) on the real PosApp. Records are made by the app's own saves, at times
// counted back from now, because the slow list is always about the last 30 days. Who may open it, and that it
// closes for another seller: tests/moreDetails.test.js.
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

const noon = (daysBack) => {
  const date = new Date();
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - daysBack, 12).getTime();
};
const pad = (number) => String(number).padStart(2, "0");
const key = (daysBack) => {
  const date = new Date(noon(daysBack));
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};
const shownDate = (daysBack) => key(daysBack).split("-").reverse().join("/");
// The picked dates from one day back to another.
const days = (from, to = from) => ({ kind: "custom", custom: { from: key(from), to: key(to) } });

const counted = (name, unit = "piece") => m.products.createProduct({ name, pricePesewas: 500, stock: { trackStock: true, unit, countedQuantityMilli: null } });
const plain = (name) => m.products.createProduct({ name, pricePesewas: 500 });
const deliver = (daysBack, item, units, unitCostPesewas = 300) =>
  m.stock.recordStockArrived({ lines: [{ productId: item.id, quantityMilli: units * 1000, unitCostPesewas }], now: noon(daysBack) });
// lines: [item, units, price]; `other`: an Other amount line. No lines: a keypad sale of `keypad` pesewas.
async function sell(daysBack, lines, { keypad = 0, other = 0 } = {}) {
  attempts += 1;
  const saleItems = lines.map(([item, units, price = 500]) =>
    saleLine({ productId: item.id, name: item.name, unit: item.unit ?? "piece", quantityMilli: units * 1000, unitPricePesewas: price }, { saved: true }));
  if (other) saleItems.push({ productId: null, name: "Other amount", subtitle: "From Sell", unit: "piece", quantityMilli: 1000, unitPricePesewas: other, total_amount: other });
  const amountPesewas = saleItems.reduce((total, line) => total + line.total_amount, keypad);
  return m.sales.recordCashSale({ amountPesewas, saleItems, attemptId: `what-sells-${attempts}`, now: noon(daysBack) });
}

// By hand. 3 days ago: 20 Soap at 1.00 and 2 Rice at 50.00, with 2.50 Other amount; a keypad sale of 7.00.
// 4 days ago: 1 Oil at 30.00 and 3 Old soap (removed later) at 5.00. 45 days ago: 1 Milk at 5.00. Never sold: Tea.
// Stock: 30 Soap, 9 Rice and 5 Milk came 60 days ago, 4 Tea 50 days ago, 6 Salt yesterday. Oil is not counted.
async function shop() {
  const soap = await counted("Soap");
  const rice = await counted("Rice");
  const milk = await counted("Milk", "bottle");
  const tea = await counted("Tea");
  const salt = await counted("Salt");
  const oil = await plain("Oil");
  const old = await counted("Old soap");
  for (const [back, item, units] of [[60, soap, 30], [60, rice, 9], [60, milk, 5], [60, old, 9], [50, tea, 4], [1, salt, 6]]) await deliver(back, item, units);
  await sell(45, [[milk, 1]]);
  await sell(4, [[oil, 1, 3_000], [old, 3]]);
  await sell(3, [[soap, 20, 100], [rice, 2, 5_000]], { other: 250 });
  await sell(3, [], { keypad: 700 });
  await m.products.removeProduct(old.id);
  return { soap, rice, milk, tea, salt, oil };
}
const RECENT = days(5, 2);
// Under the headings Item, Sold and Sales (rules_global.column_headings): the rows have the values only.
const BEST = [["Rice", "2", "₵100.00"], ["Oil", "1", "₵30.00"], ["Soap", "20", "₵20.00"], ["Sales with no item", "", "₵9.50"]];
// Under Item, Left and Last sold (point 9).
const SLOW = () => [["Tea", "4", "Never sold"], ["Milk", "4 bottles", shownDate(45)]];
const heads = (name) => [...walk(card(name))].filter((node) => node.type === "th" && node.props.scope === "col").map(clean);

const marked = (name, tree = app.view.tree) => [...walk(tree)].filter((node) => typeof node.type === "string" && node.props?.[name] !== undefined);
const card = (name) => marked("data-what-sells-list").find((node) => node.props["data-what-sells-list"] === name);
const clean = (node) => textOf(node).replace(/\s+/g, " ").trim();
const rows = (name) => marked("data-what-sells-row", card(name)).map((row) => [...marked("data-row-name", row), ...marked("data-row-fact", row)].map(clean));
const says = (name) => clean(card(name));

const LOADING = /Loading this screen…/;
const FAILED = /Items could not be loaded\. Try again\./;
const NO_SALES = "No sales in this period. Choose other dates to see more.";
const NONE_SLOW = "No item in stock has gone 30 days without a sale.";
const COUNT = "Count your stock to see items that are not selling.";

async function open(moneyChoice, options) {
  app = await openAs(m, shopId, "owner", options);
  await goTo(app, "WhatSells", moneyChoice && { moneyChoice });
  assert.equal(app.route, "WhatSells");
}

for (const width of [340, 800, 1280]) {
  test(`both lists, ${width}px: worked out by hand`, async () => {
    await shop();
    await open(RECENT, { width });
    assert.deepEqual(rows("best"), BEST);
    assert.deepEqual(rows("slow"), SLOW());
    assert.deepEqual([heads("best"), heads("slow")], [["Item", "Sold", "Sales"], ["Item", "Left", "Last sold"]]);
    assert.match(says("best"), /^Best sellers ?Biggest first/);
    assert.match(says("slow"), /^Not sold in 30 days/);
    assert.doesNotMatch(app.text(), LOADING);
  });
}

test("opens from More details; Back returns to it", async () => {
  app = await openAs(m, shopId, "owner");
  await goTo(app, "MoreDetails");
  await app.tap("What sells");
  assert.equal(app.route, "WhatSells");
  assert.equal(clean([...walk(app.view.tree)].find((node) => node.type === "h1")), "What sells");
  await app.tap("Back");
  assert.equal(app.route, "MoreDetails");
});

test("no cost and no profit anywhere, not even as an attribute", async () => {
  await shop();
  await open(RECENT);
  const main = [...walk(app.view.tree)].find((node) => node.type === "main");
  // "paid" is in the heading of one money card only (rules_global.analysis_5_6), never beside an item.
  assert.doesNotMatch(textOf(main).replace("How sales were paid", ""), /cost|profit|paid/i);
  for (const node of walk(main)) {
    if (typeof node?.type !== "string") continue;
    for (const [name, value] of Object.entries(node.props ?? {})) if (typeof value === "string") assert.doesNotMatch(value, /cost|profit/i, name);
  }
});

test("period: opens on Today; another period changes Best sellers only; it is kept when the screen is left and Back returns", async () => {
  const { soap, rice } = await shop();
  await sell(0, [[soap, 1, 100]]);
  await sell(1, [[rice, 1, 700]]);
  await open();
  const selected = () => marked("data-periods").flatMap((node) => [...walk(node)]).filter((node) => node.type === "button" && node.props["aria-pressed"] === true).map(clean);
  assert.deepEqual(rows("best"), [["Soap", "1", "₵1.00"]]);
  assert.deepEqual(selected(), ["Today"]);
  assert.deepEqual(rows("slow"), SLOW());
  await app.tap("Other dates");
  await app.tap("Yesterday");
  assert.deepEqual(rows("best"), [["Rice", "1", "₵7.00"]]);
  assert.deepEqual(rows("slow"), SLOW());
  await app.openMenu();
  marked("data-account-row").find((node) => node.props["data-account-row"] === "SettingsProfitTools").props.onClick();
  await app.settle();
  assert.equal(app.route, "SettingsProfitTools");
  await app.tap("Back");
  assert.equal(app.route, "WhatSells");
  assert.deepEqual(selected(), []);
  assert.deepEqual(rows("best"), [["Rice", "1", "₵7.00"]]);
});

test("an undone sale counts in neither list, also when the undo is after the period", async () => {
  const { soap, milk } = await shop();
  const sale = await sell(6, [[milk, 1], [soap, 1, 100]]);
  // The undo as the app writes it, dated a day later than the sale and the period.
  const { updatedAt, ...envelope } = sale;
  await m.db.transactions.add({ ...envelope, id: "undo-1", type: "income_reversal", reversalOf: sale.id, reversalOfTransactionId: sale.id, items_json: "[]", createdAt: noon(5), updatedAt: noon(5) });
  await open(days(6));
  assert.deepEqual(rows("best"), []);
  assert.ok(says("best").endsWith(NO_SALES));
  assert.deepEqual(rows("slow").map(([name, , last]) => [name, last]), SLOW().map(([name, , last]) => [name, last]));
});

test("mixed unit: the item keeps its Sales and has no quantity", async () => {
  const { rice } = await shop();
  await m.products.updateProduct(rice.id, { name: "Rice", price: "5", stock: { trackStock: true, unit: "kg", lowStockAtMilli: null, countedQuantityMilli: null } });
  await open(RECENT);
  assert.deepEqual(rows("best"), [["Rice", "", "₵100.00"], ...BEST.slice(1)]);
});

test("Hide amounts: every amount is hidden and it says so; names, order, quantities and dates stay", async () => {
  await shop();
  await m.preferences.saveHideAmounts(true);
  await open(RECENT);
  assert.deepEqual(rows("best"), BEST.map((row) => row.map((text) => text.replace(/₵[\d.]+$/, "₵ ••••"))));
  assert.deepEqual(rows("slow"), SLOW());
  assert.match(says("best"), /Amounts are hidden/);
  assert.doesNotMatch(app.text(), /₵\d/);
});

test("an item removed while the screen is open leaves both lists", async () => {
  const { rice, tea } = await shop();
  await open(RECENT);
  await m.products.removeProduct(rice.id);
  await m.products.removeProduct(tea.id);
  reloadQueries();
  await app.settle();
  assert.deepEqual(rows("best"), BEST.slice(1));
  assert.deepEqual(rows("slow"), SLOW().slice(1));
});

test("empty: no item counts stock; only sales with no item are still sales", async () => {
  await plain("Oil");
  await open();
  assert.ok(says("best").endsWith(NO_SALES));
  assert.ok(says("slow").endsWith(COUNT));
  assert.doesNotMatch(app.text(), /Biggest first/);
  close();
  await sell(0, [], { keypad: 700 });
  await open();
  assert.deepEqual(rows("best"), [["Sales with no item", "", "₵7.00"]]);
});

// The one empty line is true in all three: nothing in stock, only new stock, everything sold recently.
for (const [name, seed] of [
  ["nothing in stock", async () => {
    const rice = await counted("Rice");
    await deliver(40, rice, 5);
    await sell(35, [[rice, 5]]);
  }],
  ["only new stock", async () => deliver(3, await counted("Rice"), 5)],
  ["everything sold recently", async () => {
    const rice = await counted("Rice");
    await deliver(40, rice, 5);
    await sell(2, [[rice, 1]]);
  }]
]) {
  test(`empty slow list: ${name}`, async () => {
    await seed();
    await open();
    assert.ok(says("slow").endsWith(NONE_SLOW), says("slow"));
    assert.deepEqual(rows("slow"), []);
  });
}

// Five rows at first. Item 01 sells for the most, so both lists are in number order.
const numbered = (count, from = 1) => Array.from({ length: count }, (_, index) => `Item ${pad(from + index)}`);
const counts = (count) => Array.from({ length: count }, (_, index) => `Slow ${pad(index + 1)}`);
async function sellNumbered(daysBack, count, options) {
  const lines = [];
  for (const [index, name] of numbered(count).entries()) lines.push([await plain(name), 1, (count - index) * 100]);
  await sell(daysBack, lines, options);
}
async function neverSold(count) {
  for (const name of counts(count)) await deliver(40, await counted(name), 5);
}
const names = (list) => rows(list).map(([name]) => name);
const moreButtons = (list) => marked("data-show-more", card(list)).filter((node) => node.type === "button" || node.type?.name === "PosSecondaryButton");
async function showMore(list) {
  const [button] = moreButtons(list);
  assert.equal(clean(button), "Show more");
  button.props.onClick();
  await app.settle();
}

test("12 rows: 5, 10, then all 12 and no button, each list on its own; the row with no item comes last, with the last rows", async () => {
  await sellNumbered(0, 12, { other: 150 });
  await neverSold(12);
  await open();
  assert.deepEqual(names("best"), numbered(5));
  assert.deepEqual(names("slow"), counts(5));
  await showMore("best");
  assert.deepEqual(names("best"), numbered(10));
  assert.deepEqual(names("slow"), counts(5));
  await showMore("best");
  assert.deepEqual(names("best"), [...numbered(12), "Sales with no item"]);
  assert.deepEqual(moreButtons("best"), []);
  await showMore("slow");
  assert.deepEqual(names("slow"), counts(10));
  await showMore("slow");
  assert.deepEqual(names("slow"), counts(12));
  assert.deepEqual(moreButtons("slow"), []);
});

test("5 rows: no button, and the row with no item is there", async () => {
  await sellNumbered(0, 5, { other: 150 });
  await neverSold(5);
  await open();
  assert.deepEqual(names("best"), [...numbered(5), "Sales with no item"]);
  assert.deepEqual(names("slow"), counts(5));
  assert.deepEqual(marked("data-show-more"), []);
});

test("another period starts Best sellers at 5 again; Not sold in 30 days keeps what it shows", async () => {
  await neverSold(12);
  const items = [];
  for (const name of numbered(12, 21)) items.push([await plain(name), 1]);
  await sell(1, items);
  await sell(0, items);
  await open();
  for (const list of ["best", "slow", "best", "slow"]) await showMore(list);
  assert.equal(names("best").length, 12);
  await app.tap("Other dates");
  await app.tap("Yesterday");
  assert.equal(names("best").length, 5);
  assert.equal(moreButtons("best").length, 1);
  assert.deepEqual(names("slow"), counts(12));
  await showMore("best");
  await showMore("best");
  assert.equal(names("best").length, 12);
  await app.tap("Today");
  assert.equal(names("best").length, 5);
});

// Holds or breaks one of the two reads: the stock is the read transaction of three tables, the sales of the
// period are read by their date.
function withReads({ stock, sales }) {
  const transaction = m.db.transaction;
  const where = m.db.transactions.where;
  if (stock) m.db.transaction = (...args) => stock(() => transaction(...args));
  if (sales) {
    m.db.transactions.where = (index) => {
      const clause = where.call(m.db.transactions, index);
      if (index !== "createdAt") return clause;
      return { between: (...range) => ({ toArray: () => sales(() => clause.between(...range).toArray()) }) };
    };
  }
  return () => {
    m.db.transaction = transaction;
    m.db.transactions.where = where;
  };
}

test("loading: while the stock is read, Best sellers is there and its period can be changed", async () => {
  await shop();
  app = await openAs(m, shopId, "owner");
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const restore = withReads({ stock: (read) => held.then(read) });
  try {
    await goTo(app, "WhatSells", { moneyChoice: RECENT });
    assert.deepEqual(rows("best"), BEST);
    assert.match(says("slow"), LOADING);
    assert.doesNotMatch(says("slow"), /No item in stock|Count your stock/);
    await app.tap("Today");
    assert.ok(says("best").endsWith(NO_SALES));
    assert.match(says("slow"), LOADING);
    release();
    await app.settle();
    assert.deepEqual(rows("slow"), SLOW());
  } finally {
    release();
    restore();
  }
});

test("loading: while the sales are read, Not sold in 30 days is there; nothing says empty; Back works", async () => {
  await shop();
  app = await openAs(m, shopId, "owner");
  await goTo(app, "MoreDetails");
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const restore = withReads({ sales: (read) => held.then(read) });
  try {
    await app.tap("What sells");
    assert.deepEqual(rows("slow"), SLOW());
    assert.match(says("best"), LOADING);
    assert.doesNotMatch(says("best"), /No sales/);
    await app.tap("Back");
    assert.equal(app.route, "MoreDetails");
  } finally {
    release();
    restore();
  }
});

test("a read that fails says so in its own list only", async () => {
  await shop();
  const broken = () => Promise.reject(new Error("test: the read failed"));
  for (const [reads, failed, fine] of [[{ stock: broken }, "slow", "best"], [{ sales: broken }, "best", "slow"]]) {
    app = await openAs(m, shopId, "owner");
    const restore = withReads(reads);
    try {
      await goTo(app, "WhatSells", { moneyChoice: RECENT });
      assert.match(says(failed), FAILED);
      assert.doesNotMatch(says(failed), LOADING);
      assert.deepEqual(rows(failed), []);
      assert.deepEqual(rows(fine), fine === "best" ? BEST : SLOW());
    } finally {
      restore();
    }
    close();
  }
});
