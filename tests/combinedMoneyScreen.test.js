import assert from "node:assert/strict";
import { test } from "node:test";
import { formatGhs } from "../src/lib/money.js";
import { combineShopMoney, NO_COMBINED } from "../src/pos/combinedMoney.js";
import { buildMyMoneyReport } from "../src/pos/myMoneyReport.js";
import { getLayout } from "../src/pos/layout.js";
import { findButton, flushEffects, loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { sale, saleLine } from "./helpers/builders.js";

// rules_global.combined_money parts 1 to 5 and 10 on My money (33): the selector and the rows, for an
// owner with 2 or more shops only. The figures come from combinedMoney.js (tested in combinedMoney.test.js).

const tick = () => new Promise((resolve) => setImmediate(resolve));
const NOW = Date.now();

const ownReport = (fields = {}) => ({
  period: null,
  ...buildMyMoneyReport({ currentTransactions: [sale({ id: "own", amountPesewas: 4200 })], debts: [], allTransactions: [], suppliers: [], showProfit: true }),
  hideAmounts: false,
  ownerId: null,
  sellerNames: [],
  ...fields
});

const read = (transactions, sync = { lastPullAt: NOW - 60_000, pullPending: false }, currency = "GHS") => ({ found: true, currency, transactions, products: [], sync, record: {} });
const costed = (id, amountPesewas, cost) => sale({ id, amountPesewas, items_json: JSON.stringify([saleLine({ unitPricePesewas: amountPesewas, cost }, { saved: true })]) });

function combinedFor(period, { itemCosts = true, hideAmounts = false } = {}) {
  return {
    period,
    ...combineShopMoney([
      { id: "shop-a", name: "Accra Main", open: true, read: read([costed("a1", 1000, itemCosts ? 600 : null), sale({ id: "a2", amountPesewas: 500 })]) },
      { id: "shop-b", name: "Kumasi", read: read([sale({ id: "b1", amountPesewas: 2000 })], { lastPullAt: NOW - 120_000, pullPending: true }) },
      { id: "shop-c", name: "Lagos", read: read([sale({ id: "c1", amountPesewas: 9000 })], undefined, "NGN") },
      { id: "shop-d", name: "Old local", parked: true, read: null },
      { id: "shop-e", name: "Takoradi", read: null },
      { id: "shop-f", name: "Tema", read: read([], { lastPullAt: null, pullPending: false }) }
    ], { openCurrency: "GHS" }),
    hideAmounts,
    showProfit: true
  };
}

const TWO_SHOPS = { combine: true, openId: "shop-a", shops: [{ id: "shop-a", name: "Accra Main" }, { id: "shop-b", name: "Kumasi" }], listedIds: ["shop-a", "shop-b"], sessionShops: [] };

async function mount({ shops = TWO_SHOPS, width = 393, report = ownReport(), combined = combinedFor } = {}) {
  const { default: MyMoney } = await loadJsx("src/pos/MyMoney.jsx");
  const calls = { combined: [], switched: [] };
  setLiveQuery(() => report);
  const view = render({
    type: MyMoney,
    props: {
      onNavigate() {},
      layout: getLayout(width),
      loadStaffNames: async () => new Map(),
      loadShops: async () => shops,
      loadCombined: async (input) => { calls.combined.push(input); return combined(input.period); },
      switchTo: async (...args) => { calls.switched.push(args); return true; }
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
  return { view, calls, settle };
}

const selector = (tree) => [...walk(tree)].find((node) => node?.props?.["data-shop-selector"] !== undefined);
const segment = (tree, value) => [...walk(tree)].find((node) => node?.props?.["data-segment"] === value);
const shopRow = (tree, id) => [...walk(tree)].find((node) => node?.props?.["data-shop-row"] === id);

test("one shop: no selector, no All shops read, the screen as before (part 10)", async () => {
  const { view, calls } = await mount({ shops: NO_COMBINED });
  assert.equal(selector(view.tree), undefined);
  assert.equal(calls.combined.length, 0, "nothing extra is read");
  assert.doesNotMatch(textOf(view.tree), /All shops/);
  assert.match(textOf(view.tree), /See who/);
  setLiveQuery(null);
});

test("2 or more shops: All shops | the open shop, the open shop selected by default; All shops shows the total, a row per shop and only the cards of part 2", async () => {
  const { view, calls, settle } = await mount();
  assert.ok(selector(view.tree), "the selector is shown");
  assert.equal(segment(view.tree, "shop").props["aria-checked"], true, "default: the open shop");
  assert.equal(segment(view.tree, "all").props["aria-checked"], false);
  assert.match(textOf(segment(view.tree, "all")), /^All shops$/);
  assert.equal(calls.combined.length, 0, "nothing is read for All shops until it is chosen");

  segment(view.tree, "all").props.onClick();
  await settle();
  assert.equal(calls.combined.length, 1);
  assert.equal(segment(view.tree, "all").props["aria-checked"], true);
  assert.match(segment(view.tree, "all").props.className, /border-\[#03543F\] bg-\[#D1FAE5\]/, "selected: dark-green border and mint");
  const text = textOf(view.tree);
  assert.match(text, /Money left today/);
  assert.ok(text.includes(formatGhs(1000 + 500 + 2000)), "the hero: Accra and Kumasi only");
  assert.match(text, /Shows what each shop last sent\. Sales still on other phones are not in yet\./);
  assert.match(text, /Profit from items \(counted\)/);
  assert.match(text, /Estimated profit/);
  assert.match(text, /Profit counts 1 of 3 sales lines/);
  assert.match(text, /A good guess, not exact/);
  assert.doesNotMatch(text, /Average of last 4 weeks/);
  for (const absent of [/See who/, /See list/, /owed to you/i, /Sold each day/, /Where the money went/, /Sales by seller/, /Add costs to the rest/]) assert.doesNotMatch(text, absent);
  assert.equal([...walk(view.tree)].some((node) => node?.props?.["data-profit-counts"] !== undefined && node.type === "button"), false, "the counts line is not tappable here");
  assert.match(text, /Money in/);
  assert.match(text, /Money spent/);
  assert.match(text, /Where your money should be/);

  // {time}: HH:mm today (with the date before it just after midnight).
  assert.match(textOf(shopRow(view.tree, "shop-a")), /Accra Main.*Updated (\d\d\/\d\d\/\d{4}, )?\d\d:\d\d$/);
  assert.match(textOf(shopRow(view.tree, "shop-b")), /Kumasi.*Partly updated (\d\d\/\d\d\/\d{4}, )?\d\d:\d\d$/);
  assert.match(textOf(shopRow(view.tree, "shop-c")), /^LagosDifferent currency$/);
  assert.match(textOf(shopRow(view.tree, "shop-d")), /^Old localOnly on this phone$/);
  assert.match(textOf(shopRow(view.tree, "shop-e")), /^TakoradiNot on this phone$/);
  assert.match(textOf(shopRow(view.tree, "shop-f")), /Not updated yet$/);
  setLiveQuery(null);
});

test("All shops: tapping a row selects that shop; another shop opens on My money with the same period; a shop not on this phone is not a button", async () => {
  const { view, calls, settle } = await mount({ width: 1280 });
  segment(view.tree, "all").props.onClick();
  await settle();
  findButton(view.tree, "This week").props.onClick();
  await settle();
  const kumasi = [...walk(shopRow(view.tree, "shop-b"))].find((node) => node?.type === "button");
  kumasi.props.onClick();
  await tick();
  assert.deepEqual(calls.switched, [["shop-b", { startRoute: { route: "MyMoney", params: { moneyChoice: { kind: "week" } } } }]]);
  assert.equal([...walk(shopRow(view.tree, "shop-e"))].some((node) => node?.type === "button"), false);
  [...walk(shopRow(view.tree, "shop-a"))].find((node) => node?.type === "button").props.onClick();
  await settle();
  assert.equal(segment(view.tree, "shop").props["aria-checked"], true, "the open shop's row selects the second segment");
  assert.match(textOf(view.tree), /See who/);
  setLiveQuery(null);
});

test("All shops: Hide amounts hides every amount; no item-cost card when no line is counted", async () => {
  const { view, settle } = await mount({ report: ownReport({ hideAmounts: true }), combined: (period) => combinedFor(period, { itemCosts: false, hideAmounts: true }) });
  segment(view.tree, "all").props.onClick();
  await settle();
  const text = textOf(view.tree);
  assert.doesNotMatch(text, /\d\.\d\d/, "no amount shows");
  assert.doesNotMatch(text, /Profit from items/, "never 0.00 when nothing is counted");
  assert.match(text, /Estimated profit/);
  setLiveQuery(null);
});

test("My money opened by a shop switch from All shops keeps the period handed over in the route parameters", async () => {
  const { default: MyMoney } = await loadJsx("src/pos/MyMoney.jsx");
  setLiveQuery(() => ownReport());
  const view = render({ type: MyMoney, props: { onNavigate() {}, params: { moneyChoice: { kind: "week" } }, loadShops: async () => TWO_SHOPS, loadCombined: async () => null, loadStaffNames: async () => new Map() } });
  assert.match(textOf(view.tree), /Money left this week/);
  setLiveQuery(null);
});
