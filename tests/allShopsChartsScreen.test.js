import assert from "node:assert/strict";
import { test } from "node:test";
import { formatGhs } from "../src/lib/money.js";
import { combineShopMoney, NO_COMBINED } from "../src/pos/combinedMoney.js";
import { getLayout } from "../src/pos/layout.js";
import { buildMyMoneyPeriod } from "../src/pos/myMoneyPeriod.js";
import { buildMyMoneyReport } from "../src/pos/myMoneyReport.js";
import { screenAllowed, screenCapability } from "../src/pos/ownerRoutes.js";
import { POS_ROUTES } from "../src/pos/routes.js";
import { findButton, flushEffects, loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { sale } from "./helpers/builders.js";
import { chooseShop, shopDropdown } from "./helpers/shopDropdown.js";

// rules_global.all_shops_charts on My money (33) while All shops is chosen: Sold each day summed over the
// included shops and Sales by shop, after the profit cards. The figures are tested in allShopsCharts.test.js.

const tick = () => new Promise((resolve) => setImmediate(resolve));
const noon = new Date(new Date().setHours(12, 0, 0, 0)).getTime();
const sold = (id, amountPesewas) => sale({ id, amountPesewas, createdAt: noon });
const read = (transactions, currency = "GHS") => ({ found: true, currency, transactions, products: [], sync: { lastPullAt: noon, pullPending: false }, record: {} });

// Accra 15.00, Kumasi 60.00, Tema nothing: 75.00. Lagos (NGN), a parked shop and Takoradi are not included.
const LONG = "Adum Central Market Provisions and Cosmetics shop";
const ENTRIES = [
  { id: "accra", name: "Accra Main", open: true, read: read([sold("a1", 1000), sold("a2", 500)]) },
  { id: "kumasi", name: LONG, read: read([sold("k1", 6000)]) },
  { id: "tema", name: "", read: read([]) },
  { id: "lagos", name: "Lagos", read: read([sold("l1", 900000)], "NGN") },
  { id: "old", name: "Old local", parked: true, read: null },
  { id: "takoradi", name: "Takoradi", read: null }
];
const INFO = { combine: true, openId: "accra", shops: ENTRIES.slice(0, 5).map(({ id, name }) => ({ id, name })), listedIds: ENTRIES.slice(0, 5).map(({ id }) => id), sessionShops: [] };

const ownReport = (period, hideAmounts) => ({
  period,
  ...buildMyMoneyReport({ currentTransactions: [sold("a1", 1000), sold("a2", 500)], debts: [], allTransactions: [], suppliers: [], showProfit: true, period }),
  hideAmounts, ownerId: null, sellerNames: []
});

async function mount({ width = 340, shops = INFO, entries = ENTRIES, openCurrency = "GHS", hideAmounts = false, showProfit = true, kind = "week", load, choose = true } = {}) {
  const { default: MyMoney } = await loadJsx("src/pos/MyMoney.jsx");
  const period = buildMyMoneyPeriod(kind, new Date());
  setLiveQuery(() => ownReport(period, hideAmounts));
  const calls = [];
  const combined = async (input) => ({ period: input.period, ...combineShopMoney(entries, { openCurrency, period: input.period }), hideAmounts, showProfit });
  const view = render({
    type: MyMoney,
    props: {
      onNavigate() {},
      layout: getLayout(width),
      params: { moneyChoice: { kind } },
      loadStaffNames: async () => new Map(),
      loadShops: async () => shops,
      loadCombined: (input) => { calls.push(input); return (load ?? combined)(input); },
      startRefresh: () => ({ stop() {}, done: Promise.resolve() })
    }
  });
  const settle = async () => {
    for (let round = 0; round < 3; round += 1) {
      flushEffects(view, { tracked: true });
      await tick();
      view.rerender();
    }
  };
  await settle();
  if (choose) {
    chooseShop(view, "all");
    await settle();
  }
  setLiveQuery(null);
  return { view, settle, calls };
}

// A host element by a data attribute.
const all = (tree, name, value) => [...walk(tree)].filter((node) => typeof node?.type === "string" && node.props?.[name] !== undefined && (value === undefined || node.props[name] === value));
const marked = (tree, name, value) => all(tree, name, value)[0];
const card = (tree, name) => marked(tree, "data-card", name);
const shopRows = (tree) => all(card(tree, "sales-by-shop"), "data-shop-sales-row");
const grow = (row) => [...walk(marked(row, "data-bar"))].filter((node) => node?.props?.style).map((node) => node.props.style.flexGrow);
const order = (tree) => all(tree, "data-card").map((node) => node.props["data-card"]);

for (const width of [340, 1280]) {
  test(`${width}: the two cards stand last, after the profit cards; Sold each day is the sum of the shops' days`, async () => {
    const { view } = await mount({ width });
    assert.deepEqual(order(view.tree).slice(-3), ["profit-estimated", "sold-each-day", "sales-by-shop"]);
    const daily = card(view.tree, "sold-each-day");
    assert.match(textOf(daily), /^Sold each dayMoney in plus given on credit/);
    const days = all(daily, "data-day-row");
    assert.equal(days.length, 7);
    const amounts = days.map((row) => textOf(row)).filter((text) => !text.endsWith(formatGhs(0)));
    assert.equal(amounts.length, 1, "every sale is of today");
    assert.ok(amounts[0].endsWith(formatGhs(7500)), amounts[0]);
  });
}

test("Sales by shop: the included shops only, biggest first, then Total; the bars against the biggest, one colour", async () => {
  const { view } = await mount();
  const byShop = card(view.tree, "sales-by-shop");
  assert.match(textOf(byShop), /^Sales by shopBiggest first/);
  const rows = shopRows(view.tree);
  assert.deepEqual(rows.map((row) => row.props["data-shop-sales-row"]), ["kumasi", "accra", "tema"]);
  assert.deepEqual(rows.map((row) => textOf(row)), [`${LONG}${formatGhs(6000)}`, `Accra Main${formatGhs(1500)}`, `My shop${formatGhs(0)}`]);
  assert.equal(textOf(marked(byShop, "data-row", "shops-total")), `Total${formatGhs(7500)}`);
  // Parts of the line: the bar, then the rest; a shop with no sales has no bar.
  assert.deepEqual(rows.map(grow), [[6000, 0], [1500, 4500], [6000]]);
  const colours = [...walk(byShop)].map((node) => node?.props?.className).filter((name) => /\bh-2\b.*rounded-full/.test(name ?? ""));
  assert.equal(colours.length, 2);
  for (const name of colours) assert.match(name, /(^|\s)bg-chart-main(\s|$)/);
  // The shops left out keep their rows with the reason, under the hero; five rows first (rules_global.list_limit).
  for (const button of all(view.tree, "data-show-more").filter((node) => node.type === "button")) button.props.onClick();
  view.rerender();
  assert.deepEqual(["lagos", "old", "takoradi"].map((id) => textOf(marked(view.tree, "data-shop-row", id))), ["LagosDifferent currency", "Old localOnly on this phone", "TakoradiNot on this phone"]);
});

test("Total of Sales by shop = the sum of its rows = the days of Sold each day = the Sales of the profit card", async () => {
  const { view } = await mount();
  const combined = combineShopMoney(ENTRIES, { openCurrency: "GHS", period: buildMyMoneyPeriod("week", new Date()) });
  const add = (rows) => rows.reduce((sum, row) => sum + row.pesewas, 0);
  assert.equal(combined.summary.sales, 7500);
  assert.equal(add(combined.salesByShop.rows), 7500);
  assert.equal(add(combined.dailySales.days), 7500);
  assert.deepEqual([combined.salesByShop.total, combined.salesByShop.matches, combined.dailySales.matches], [7500, true, true]);
  assert.ok(textOf(card(view.tree, "profit-estimated")).includes(`Sales ${formatGhs(7500)}`), textOf(card(view.tree, "profit-estimated")));
  // Nothing spent and nothing owed here, so the hero is the same figure.
  assert.ok(textOf(marked(view.tree, "data-block", "money-left")).includes(formatGhs(7500)));
});

test("Hide amounts: no chart, no list and no bars; the names stay, every amount is dots", async () => {
  const { view } = await mount({ hideAmounts: true });
  const daily = card(view.tree, "sold-each-day");
  const byShop = card(view.tree, "sales-by-shop");
  for (const part of [daily, byShop]) {
    assert.match(textOf(part), /Amounts are hidden/);
    assert.doesNotMatch(textOf(part), /\d\.\d\d/);
    assert.equal(all(part, "data-bar").length, 0);
    assert.equal([...walk(part)].some((node) => node?.props?.style?.flexGrow !== undefined), false, "no size that shows an amount");
  }
  assert.equal(all(daily, "data-day-row").length, 0);
  assert.equal(shopRows(view.tree).length, 3);
  assert.match(textOf(byShop), /Accra Main/);
});

test("with the profit cards off, the two cards are still there", async () => {
  const { view } = await mount({ showProfit: false });
  assert.deepEqual(order(view.tree).slice(-2), ["sold-each-day", "sales-by-shop"]);
  assert.equal(card(view.tree, "profit-estimated"), undefined);
});

test("no shop included (the open shop's currency is not known): neither card", async () => {
  const { view } = await mount({ openCurrency: null });
  assert.ok(marked(view.tree, "data-all-shops-rows"), "All shops is shown");
  assert.deepEqual([card(view.tree, "sold-each-day"), card(view.tree, "sales-by-shop")], [undefined, undefined]);
});

test("the open shop's own page has no Sales by shop, and its Sold each day is its own", async () => {
  const { view } = await mount({ choose: false });
  assert.equal(card(view.tree, "sales-by-shop"), undefined);
  const daily = textOf(card(view.tree, "sold-each-day"));
  assert.ok(daily.includes(formatGhs(1500)) && !daily.includes(formatGhs(7500)));
});

test("one shop only: no All shops, nothing of it is read, no Sales by shop", async () => {
  const { view, calls } = await mount({ shops: NO_COMBINED, choose: false });
  assert.equal(shopDropdown(view.tree), undefined);
  assert.equal(calls.length, 0);
  assert.equal(card(view.tree, "sales-by-shop"), undefined);
  assert.ok(card(view.tree, "sold-each-day"));
});

// That a salesperson gets no list of shops either is in combinedMoney.test.js (who sees All shops).
test("a salesperson does not reach the screen: My money needs view_reports, as before", () => {
  const route = { current: POS_ROUTES.MyMoney, params: {} };
  assert.equal(screenCapability(route), "view_reports");
  assert.equal(screenAllowed(route, (name) => name !== "view_reports"), false);
  assert.equal(screenAllowed(route, () => true), true);
});

test("while All shops loads, and when it cannot be read: the loading line as before and neither card", async (t) => {
  const waiting = await mount({ load: () => new Promise(() => {}) });
  t.mock.method(console, "warn", () => {});
  const failed = await mount({ load: async () => { throw new Error("no read"); } });
  for (const { view } of [waiting, failed]) {
    assert.match(textOf(view.tree), /Loading/);
    assert.deepEqual(order(view.tree), []);
  }
});

test("another period: its own days, and the day that was picked is let go", async () => {
  const { view, settle } = await mount();
  const chart = () => marked(card(view.tree, "sold-each-day"), "data-chart");
  chart().props.onKeyDown({ key: "ArrowRight", preventDefault() {} });
  view.rerender();
  assert.doesNotMatch(textOf(marked(view.tree, "data-day-readout")), /Tap a bar/);
  setLiveQuery(() => ownReport(buildMyMoneyPeriod("month", new Date()), false));
  findButton(view.tree, "This month").props.onClick();
  await settle();
  setLiveQuery(null);
  assert.ok(all(card(view.tree, "sold-each-day"), "data-day-row").length >= 28);
  assert.match(textOf(marked(view.tree, "data-day-readout")), /Tap a bar to see a day/);
});
