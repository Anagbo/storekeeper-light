import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { appDb } from "../src/db/appDb.js";
import { recordCreditSale } from "../src/db/debts.js";
import { setPreference } from "../src/db/preferences.js";
import { formatGhs } from "../src/lib/money.js";
import { moneyPieces } from "./helpers/hiddenAmountScan.js";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { sale } from "./helpers/builders.js";

// rules_global.home_layout (20 Dec 2026), the phone: the Today card, the actions row (Sell and Money spent), the
// slim Needs attention banner only when needed, the Still owed card; Today’s transactions as the last row of the
// Today card (row) or as a card of the last three under the actions row (latest); no separate button. Roles, the
// Lock and the sizes in a real browser: homeLayoutEdge.test.js.

globalThis.HTMLElement ??= class {};
const tick = () => new Promise((resolve) => setTimeout(resolve, 2));
let liveResults = new Map();

after(async () => {
  setLiveQuery(null);
  db.close();
  await db.delete();
});

beforeEach(async () => {
  liveResults = new Map();
  setLiveQuery((deps, query) => {
    const key = `${String(query)}|${JSON.stringify(deps)}`;
    if (!liveResults.has(key)) {
      liveResults.set(key, undefined);
      Promise.resolve().then(query).then((value) => liveResults.set(key, value), () => liveResults.set(key, null));
    }
    return liveResults.get(key);
  });
  await Promise.all([db.debts, db.customers, db.transactions, db.payments, db.settings, db.products].map((table) => table.clear()));
  await appDb.settings.clear();
  await setPreference("posSetupCompleted", true);
});

const DAY = 86_400_000;
const nodes = (tree) => [...walk(tree)];
const marked = (tree, name) => nodes(tree).filter((node) => node.props?.[name] !== undefined);
const one = (tree, name) => marked(tree, name)[0];
const hasMark = (node, name) => node?.props?.[name] !== undefined;

async function seed({ sales = 5, lowStock = false, hidden = false } = {}) {
  for (let index = 0; index < sales; index += 1) await db.transactions.add(sale({ amountPesewas: 1000 + index * 111, createdAt: Date.now() - (sales - index) * 60_000 }));
  await recordCreditSale({ name: "Ama Owes", amountPesewas: 7700, now: Date.now() - 3 * DAY });
  if (lowStock) await db.products.add({ id: "yam", name: "Yam", active: true, trackStock: true, unit: "piece", onHandMilli: 1000, lowStockAtMilli: 5000, defaultPricePesewas: 500, createdAt: 1, updatedAt: 1 });
  if (hidden) await setPreference("hideAmounts", true);
}

async function openHome(transactionsPlacement) {
  const { default: Home } = await loadJsx("src/pos/Home.jsx");
  const went = [];
  const view = render({ type: Home, props: { onNavigate: (route, params) => went.push([route, params]), transactionsPlacement } });
  for (let index = 0; index < 300 && !one(view.tree, "data-owed-card"); index += 1) {
    await tick();
    view.rerender();
  }
  assert.ok(one(view.tree, "data-owed-card"), "Home loaded");
  return { view, went };
}

// The order of Home's parts on the page (the marks of the parts that are drawn, in tree order).
const PARTS = { "data-block": "today", "data-home-actions": "actions", "data-home-latest": "latest", "data-stock-notice": "attention", "data-owed-card": "owed" };
const order = (tree) => nodes(tree).flatMap((node) => Object.entries(PARTS).filter(([name]) => hasMark(node, name)).map(([, part]) => part));

test("row: the Today card (with Today’s transactions as its last row), the actions, Needs attention, Still owed", async () => {
  await seed({ lowStock: true });
  const { view, went } = await openHome("row");
  assert.deepEqual(order(view.tree), ["today", "actions", "attention", "owed"]);
  const card = one(view.tree, "data-block");
  const row = one(card, "data-home-transactions-row");
  assert.ok(row, "the row is inside the Today card");
  assert.equal(textOf(row), "Today’s transactions");
  assert.match(row.props.className, /min-h-\[52px\]/, "52px or taller");
  const footer = one(card, "data-home-today-footer");
  assert.match(footer.props.className, /border-t/, "under a thin line");
  const children = [card.props.children].flat(Infinity).filter((child) => child && typeof child === "object");
  assert.equal(children.at(-1), footer, "the last row of the card");
  assert.equal(one(view.tree, "data-home-latest"), undefined, "no Latest card");
  // No separate Today’s transactions button: the row is the only control with that name on Home.
  const named = nodes(view.tree).filter((node) => node.type === "button" && (textOf(node) === "Today’s transactions" || node.props["aria-label"] === "Today’s transactions"));
  assert.deepEqual(named, [row]);
  row.props.onClick();
  assert.deepEqual(went.at(-1), ["TodaysTransactions", undefined]);
});

test("latest: the card of the last three of today sits under the actions row; See all opens the list", async () => {
  await seed({ lowStock: true });
  const { view, went } = await openHome("latest");
  for (let index = 0; index < 300 && !nodes(view.tree).some((node) => node.props?.role === "listitem"); index += 1) { await tick(); view.rerender(); }
  assert.deepEqual(order(view.tree), ["today", "actions", "latest", "attention", "owed"]);
  assert.equal(one(view.tree, "data-home-transactions-row"), undefined, "no row in the Today card");
  const card = one(view.tree, "data-home-latest");
  const rows = nodes(card).filter((node) => node.props?.role === "listitem");
  assert.equal(rows.length, 3, "the last three");
  // Newest first, with the list's wording, time and amount.
  const amounts = rows.map((node) => textOf(one(node, "data-row-amount")));
  assert.deepEqual(amounts, [1444, 1333, 1222].map((pesewas) => `+${formatGhs(pesewas)}`));
  assert.ok(rows.every((node) => /Sale/.test(textOf(node)) && nodes(node).some((child) => child.type === "time")));
  const head = one(card, "data-home-latest-head");
  assert.equal(head.props["aria-label"], "Today’s transactions");
  assert.equal(textOf(one(head, "data-home-latest-see-all")), "See all");
  head.props.onClick();
  assert.deepEqual(went.at(-1), ["TodaysTransactions", undefined]);
});

test("latest with no transaction today: no card is drawn", async () => {
  await seed({ sales: 0 });
  const { view } = await openHome("latest");
  for (let index = 0; index < 50; index += 1) { await tick(); view.rerender(); }
  assert.equal(one(view.tree, "data-home-latest"), undefined);
  assert.deepEqual(order(view.tree), ["today", "actions", "owed"]);
});

test("latest with Hide amounts on: no amount in the card, in text or in an accessible name", async () => {
  await seed({ hidden: true });
  const { view } = await openHome("latest");
  for (let index = 0; index < 300 && !nodes(view.tree).some((node) => node.props?.role === "listitem"); index += 1) { await tick(); view.rerender(); }
  const card = one(view.tree, "data-home-latest");
  assert.equal(nodes(card).filter((node) => node.props?.role === "listitem").length, 3);
  assert.deepEqual(moneyPieces(card), []);
  // Each row: its amount and the amount in its Cash chip.
  assert.equal(marked(card, "data-hidden-amount").length, 6, "every amount of the rows is the masked form");
  for (const row of nodes(card).filter((node) => node.props?.role === "listitem")) assert.ok(one(one(row, "data-row-amount"), "data-hidden-amount"), "the row's amount is masked");
  assert.deepEqual(moneyPieces(view.tree), [], "nothing on Home");
});

test("Needs attention is drawn only when something needs attention, as the slim banner with See low stock", async () => {
  for (const placement of ["row", "latest"]) {
    await Promise.all([db.debts, db.customers, db.transactions, db.products].map((table) => table.clear()));
    liveResults = new Map();
    await seed();
    const calm = await openHome(placement);
    assert.equal(one(calm.view.tree, "data-stock-notice"), undefined, `${placement}: nothing low, no banner`);
    await db.products.add({ id: "yam", name: "Yam", active: true, trackStock: true, unit: "piece", onHandMilli: 1000, lowStockAtMilli: 5000, defaultPricePesewas: 500, createdAt: 1, updatedAt: 1 });
    liveResults = new Map();
    const { view, went } = await openHome(placement);
    const banner = one(view.tree, "data-stock-notice");
    assert.ok(hasMark(banner, "data-slim"), `${placement}: slim`);
    assert.match(banner.props.className, /(^|\s)border(\s|$)/, `${placement}: a 1px border`);
    assert.doesNotMatch(banner.props.className, /border-2/);
    assert.ok(one(banner, "data-stock-notice-icon"), `${placement}: the warning icon`);
    assert.equal(textOf(banner), "Needs attention\u00a01Yam1 leftSee low stock", `${placement}: the title, the total, the row`);
    const button = nodes(banner).find((node) => node.type === "button");
    assert.equal(textOf(button), "See low stock");
    button.props.onClick();
    assert.deepEqual(went.at(-1), ["MyItems", { itemsFilter: "low" }]);
  }
});

test("Sell and Money spent share one 56px row, Sell the wider; they open Sell and Money spent", async () => {
  await seed();
  const { view, went } = await openHome("row");
  const actions = one(view.tree, "data-home-actions");
  const sell = one(actions, "data-home-sell");
  const spent = one(actions, "data-home-spent");
  assert.ok(sell && spent, "both in the actions row");
  assert.match(actions.props.className, /grid-cols-\[minmax\(0,6fr\)_minmax\(0,5fr\)\]/, "Sell a little wider");
  for (const button of [sell, spent]) assert.match(button.props.className, /\bh-14\b/, "56px");
  assert.equal(marked(view.tree, "data-home-sell").length, 1, "one Sell");
  sell.props.onClick();
  assert.deepEqual(went.at(-1), ["Sell", undefined]);
  spent.props.onClick();
  assert.deepEqual(went.at(-1), ["SpentMoney", undefined]);
});
