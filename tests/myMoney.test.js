import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCreditSale } from "../src/db/debts.js";
import { getPreference } from "../src/db/preferences.js";
import { formatGhs } from "../src/lib/money.js";
import { posText } from "../src/pos/i18n.js";
import { getLayout } from "../src/pos/layout.js";
import { backGoesHome, backRoute, createRouteState, navigateState, phoneBackState, POS_ROUTES } from "../src/pos/routes.js";
import {
  SHOW_PROFIT_PREFERENCE,
  buildMyMoneyReport,
  loadAverageWeeklyProfit,
  summarizeMyMoney
} from "../src/pos/myMoneyReport.js";
import { findButton, flushEffects, loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { waitFor } from "./helpers/waitFor.js";
import { sale } from "./helpers/builders.js";

// Brief 3.11 and wiring screen 33: a calmer My money with Money left, Money in / Money spent with
// breakdowns, an Estimated profit card (Sales − stock − other costs), two white debt tiles.
const tick = () => new Promise((resolve) => setImmediate(resolve));

// A known set: sales 35000 (cash 20000, MoMo 5000, credit 10000 with 2000 paid), a debt payment
// that is not a sale, stock 15000 paid + stock 6000 bought with 1000 paid, transport 3000, and a
// supplier payment of 2000 that pays the credit stock.
const KNOWN = [
  { id: "s1", type: "sale", amountPesewas: 20000, paymentType: "cash" },
  { id: "s2", type: "sale", amountPesewas: 5000, payment_method: "momo" },
  { id: "s3", type: "sale", amountPesewas: 10000, paymentType: "credit", cashReceivedPesewas: 2000 },
  { id: "p1", type: "debt_payment", amountPesewas: 3000, payment_method: "cash" },
  { id: "e1", type: "expense", category: "stock", amountPesewas: 15000, paidAmountPesewas: 15000 },
  { id: "e2", type: "expense", category: "stock", amountPesewas: 6000, paidAmountPesewas: 1000, owedAmountPesewas: 5000 },
  { id: "e3", type: "expense", category: "transport", amountPesewas: 3000, paidAmountPesewas: 3000 },
  { id: "sp1", type: "supplier_payment", amountPesewas: 2000 }
];

// ---- the numbers ---------------------------------------------------------------------------

test("3.11: estimated profit is Sales − stock − other costs for a known set of transactions", () => {
  const summary = summarizeMyMoney(KNOWN);
  assert.equal(summary.sales, 35000);
  assert.equal(summary.stockBought, 21000, "stock bought counts the whole purchase, paid or owed");
  assert.equal(summary.otherCosts, 3000);
  assert.equal(summary.profit, 35000 - 21000 - 3000);
  assert.equal(summary.profit, 11000);
});

test("3.11: Money in, Money spent and Money left keep the existing ledger; Stock and Other add up to Money spent", () => {
  const summary = summarizeMyMoney(KNOWN);
  assert.equal(summary.moneyIn, 30000);
  assert.equal(summary.cashIn, 25000);
  assert.equal(summary.momoIn, 5000);
  assert.equal(summary.moneySpent, 21000);
  assert.equal(summary.spentStock, 18000, "stock paid, plus the supplier payment");
  assert.equal(summary.spentOther, 3000);
  assert.equal(summary.spentStock + summary.spentOther, summary.moneySpent);
  assert.equal(summary.moneyLeft, summary.moneyIn - summary.moneySpent);
});

test("3.11: a reversed expense is not counted as a cost", () => {
  const summary = summarizeMyMoney([
    { id: "s", type: "sale", amountPesewas: 9000, paymentType: "cash" },
    { id: "e", type: "expense", category: "stock", amountPesewas: 4000, paidAmountPesewas: 4000 },
    { id: "r", type: "income_reversal", reversalOfTransactionId: "e", amountPesewas: 4000 }
  ]);
  assert.equal(summary.stockBought, 0);
  assert.equal(summary.spentStock, 0);
  assert.equal(summary.profit, 9000);
});

test("3.11: a credit sale is counted once in the profit (when it is sold), with its payment and later payments left out", async () => {
  await db.transactions.clear();
  await db.debts.clear();
  await recordCreditSale({ amountPesewas: 800, name: "Esi Profit", initialPaymentPesewas: 300, paymentMethod: "cash" });
  const sold = summarizeMyMoney(await db.transactions.toArray());
  assert.equal(sold.sales, 800);
  assert.equal(sold.profit, 800);
  assert.equal(sold.moneyIn, 300);
  // A later payment on the debt is money in, not a second sale.
  const later = summarizeMyMoney([...(await db.transactions.toArray()), { id: "later", type: "debt_payment", amountPesewas: 500, payment_method: "cash" }]);
  assert.equal(later.sales, 800);
  assert.equal(later.profit, 800);
  assert.equal(later.moneyIn, 800);
});

// ---- the 4-week average -----------------------------------------------------------------------

const at = (month, day, hour = 10) => new Date(2026, month, day, hour).getTime();
beforeEach(async () => { await db.transactions.clear(); });

// "Now" is Wednesday 11 Nov 2026; this week starts Monday 9 Nov. The four weeks before it start
// 2 Nov, 26 Oct, 19 Oct and 12 Oct.
function weekRange() {
  return { start: at(10, 9, 0), end: at(10, 16, 0) };
}
async function addWeeklySales(days) {
  await db.transactions.bulkAdd(days.map(([month, day], index) => sale({ id: `w${index}`, amountPesewas: 10000, createdAt: at(month, day) })));
}

test("3.11: the average of the last 4 weeks shows only with at least 4 weeks of data", async () => {
  // Data from 12 Oct (the start of the 4th week back) in each of the four weeks: 10000 each.
  await addWeeklySales([[9, 12], [9, 20], [9, 27], [10, 3]]);
  assert.equal(await loadAverageWeeklyProfit(weekRange()), 10000);
});

test("3.11: with fewer than 4 weeks of data there is no average", async () => {
  await addWeeklySales([[9, 20], [9, 27], [10, 3]]);
  assert.equal(await loadAverageWeeklyProfit(weekRange()), null);
  await db.transactions.clear();
  assert.equal(await loadAverageWeeklyProfit(weekRange()), null, "no data at all");
});

test("3.11: a quiet week inside the span counts as zero, and the stock and other costs are taken off", async () => {
  await db.transactions.bulkAdd([
    sale({ id: "a", amountPesewas: 20000, createdAt: at(9, 12) }),
    { id: "b", type: "expense", category: "stock", amountPesewas: 4000, paidAmountPesewas: 4000, createdAt: at(9, 13) },
    sale({ id: "c", amountPesewas: 8000, createdAt: at(10, 4) })
  ]);
  // Weeks: 12 Oct 16000, 19 Oct 0, 26 Oct 0, 2 Nov 8000 → 24000 / 4.
  assert.equal(await loadAverageWeeklyProfit(weekRange()), 6000);
});

// ---- the screen ------------------------------------------------------------------------------

function reportFor(overrides = {}) {
  return {
    summary: {
      moneyIn: 22000, cashIn: 18000, momoIn: 4000, collectedIn: 3000, givenOnCredit: 8000,
      moneySpent: 18000, spentStock: 15000, spentOther: 3000,
      spentCash: 12000, spentMomo: 4000, spentUnrecorded: 2000, cashShouldHave: 6000, momoShouldHave: 0,
      moneyLeft: 4000, sales: 30000, stockBought: 15000, otherCosts: 3000, profit: 12000
    },
    hideAmounts: false,
    showProfit: true,
    averageProfitPesewas: 9500,
    debtPesewas: 9300,
    supplierBalancePesewas: 28000,
    ...overrides
  };
}
async function mountMyMoney(report) {
  const { default: MyMoney } = await loadJsx("src/pos/MyMoney.jsx");
  setLiveQuery(() => report);
  const navigations = [];
  const view = render({ type: MyMoney, props: { onNavigate: (...args) => navigations.push(args) } });
  setLiveQuery(null);
  return { view, navigations };
}

test("3.11: the strong block says Money left (never Cash left) with the period", async () => {
  const { view } = await mountMyMoney(reportFor());
  const text = textOf(view.tree);
  // Wiring 33 (15 Nov 2026): the default period is Today.
  assert.match(text, /Money left today/);
  assert.doesNotMatch(text, /Cash left/);
  assert.match(text, new RegExp(formatGhs(4000).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(text, /Money in minus money spent/);
});

test("3.11: no 'Category breakdown unavailable' text, even when a breakdown is missing", async () => {
  const { view } = await mountMyMoney(reportFor());
  assert.doesNotMatch(textOf(view.tree), /Category breakdown unavailable|unavailable/i);
  const empty = await mountMyMoney(reportFor({ summary: { ...reportFor().summary, moneyIn: 0, cashIn: 0, momoIn: 0, moneySpent: 0, spentStock: 0, spentOther: 0 } }));
  assert.doesNotMatch(textOf(empty.view.tree), /unavailable|undefined|NaN/i);
  assert.doesNotMatch(textOf(empty.view.tree), /Cash GH₵0\.00|Stock GH₵0\.00/, "no breakdown line when there is nothing to break down");
  assert.throws(() => posText("money.spendingBreakdownUnavailable"), /Missing English POS string/);
});

test("3.11: Money in and Money spent show their breakdowns through the formatter", async () => {
  const { view } = await mountMyMoney(reportFor());
  const text = textOf(view.tree);
  // Wiring 33 (15 Nov 2026): Cash and MoMo rows, and Paid in cash / Paid by MoMo / Method not recorded.
  assert.match(text, /Money in/);
  assert.ok(text.includes(`Cash${formatGhs(18000)}`));
  assert.ok(text.includes(`MoMo${formatGhs(4000)}`));
  assert.match(text, /Money spent/);
  assert.ok(text.includes(`Paid in cash${formatGhs(12000)}`));
  assert.ok(text.includes(`Paid by MoMo${formatGhs(4000)}`));
  assert.ok(text.includes(`Method not recorded${formatGhs(2000)}`));
  assert.ok(text.includes(formatGhs(22000)));
  assert.ok(text.includes(formatGhs(18000)));
});

test("3.11: no comparison line (more than / less than) on any period", async () => {
  const { default: MyMoney } = await loadJsx("src/pos/MyMoney.jsx");
  setLiveQuery(() => reportFor({}));
  const view = render({ type: MyMoney, props: { onNavigate() {} } });
  for (const [button, label] of [["Today", "Money left today"], ["This week", "Money left this week"], ["This month", "Money left this month"]]) {
    if (button !== "Today") {
      findButton(view.tree, button).props.onClick();
      view.rerender();
    }
    const text = textOf(view.tree);
    assert.ok(text.includes(label), label);
    assert.doesNotMatch(text, /more than|less than|Same as|yesterday|last week|last month/);
  }
  setLiveQuery(null);
});

test("3.11: the Estimated profit card shows the sum and the average of the last 4 weeks", async () => {
  // The 4-week average shows only for This week (wiring 33, 15 Nov 2026).
  const { default: MyMoney } = await loadJsx("src/pos/MyMoney.jsx");
  setLiveQuery(() => reportFor());
  const view = render({ type: MyMoney, props: { onNavigate() {} } });
  assert.doesNotMatch(textOf(view.tree), /Average of last/, "not for Today");
  findButton(view.tree, "This week").props.onClick();
  view.rerender();
  setLiveQuery(null);
  const text = textOf(view.tree);
  assert.match(text, /Estimated profit/);
  assert.doesNotMatch(text, /Estimate(?!d)/, "no Estimate tag (24 Nov 2026)");
  assert.ok(text.includes(formatGhs(12000)));
  assert.ok(text.includes(`Sales ${formatGhs(30000)} − stock ${formatGhs(15000)} − other costs ${formatGhs(3000)}`));
  assert.ok(text.includes(`Average of last 4 weeks: ${formatGhs(9500)}`));
  const noAverage = textOf((await mountMyMoney(reportFor({ averageProfitPesewas: null }))).view.tree);
  assert.doesNotMatch(noAverage, /Average of last/);
});

test("3.11: with the switch off the profit card is hidden and no nudge shows (and none shows when it is on)", async () => {
  const off = textOf((await mountMyMoney(reportFor({ showProfit: false }))).view.tree);
  assert.doesNotMatch(off, /Estimated profit|Estimate|Sales .* − stock/);
  for (const text of [off, textOf((await mountMyMoney(reportFor())).view.tree)]) {
    assert.doesNotMatch(text, /Want to see your profit|Turn on estimated profit|Open Settings/);
  }
  for (const key of ["money.wantProfit", "money.profitSettingsPrompt", "money.openSettings"]) {
    assert.throws(() => posText(key), /Missing English POS string/);
  }
});

test("33 BACK FROM OWED AND SUPPLIERS: on the phone, Back after See who or See list lands on My money; other ways in are unchanged", async () => {
  const { view, navigations } = await mountMyMoney(reportFor());
  findButton(view.tree, "See who", { substring: true }).props.onClick();
  findButton(view.tree, "See list", { substring: true }).props.onClick();
  const home = createRouteState(POS_ROUTES.Home);
  const myMoney = navigateState(home, POS_ROUTES.MyMoney);
  for (const [route, params] of navigations) {
    const opened = navigateState(myMoney, route, params);
    assert.equal(phoneBackState(opened).current, "MyMoney", `${route}: the phone's Back`);
    assert.equal(backGoesHome(opened), false, `${route}: the screen's own Back is not Home`);
    assert.equal(backRoute(opened).current, "MyMoney", `${route}: one step back`);
  }
  // From Home, and from the account sheet opened over My money, Owed's Back is the start, Sell (layout_v2 point 12;
  // it was Home before).
  for (const from of [home, myMoney]) {
    assert.equal(phoneBackState(navigateState(from, POS_ROUTES.PeopleWhoOweYou)).current, "Sell");
  }
});

test("33 BACK FROM OWED AND SUPPLIERS: the rail and wide tiles navigate as before, with no return flag", async () => {
  const { default: MyMoney } = await loadJsx("src/pos/MyMoney.jsx");
  for (const width of [800, 1280]) {
    setLiveQuery(() => reportFor());
    const navigations = [];
    const view = render({ type: MyMoney, props: { layout: getLayout(width), onNavigate: (...args) => navigations.push(args) } });
    setLiveQuery(null);
    findButton(view.tree, "See who", { substring: true }).props.onClick({ stopPropagation() {} });
    findButton(view.tree, "See list", { substring: true }).props.onClick({ stopPropagation() {} });
    assert.deepEqual(navigations, [["PeopleWhoOweYou"], ["YouOweSuppliers"]], `${width}px`);
  }
});

test("3.11: the two debt tiles are white pressed buttons with a border, no coloured edge, neutral amounts, a clear link", async () => {
  const { view, navigations } = await mountMyMoney(reportFor());
  const text = textOf(view.tree);
  const stillOwed = posText("money.owedToYou");
  assert.ok(text.includes(`${stillOwed}${formatGhs(9300)}See who`) || (text.includes(stillOwed) && text.includes(formatGhs(9300)) && text.includes("See who")));
  assert.ok(text.includes("You owe suppliers") && text.includes(formatGhs(28000)) && text.includes("See list"));
  const owed = findButton(view.tree, "See who", { substring: true });
  owed.props.onClick();
  findButton(view.tree, "See list", { substring: true }).props.onClick();
  assert.deepEqual(navigations.map((entry) => entry[0]), ["PeopleWhoOweYou", "YouOweSuppliers"]);
  // Soft look run 3 (rules_global.visual_system point 2): a tappable tile is the secondary tint with no outline
  // (was white with a 2px slate-300 border); still a real pressed button, no coloured edge, neutral amounts.
  // 16b a (17 Dec 2026): the secondary look is white with the 1px #94A3B8 line (was the tint #EEF5F0).
  assert.match(owed.props.className, /border! border-edge-deep! bg-white text-primary-ink/);
  assert.doesNotMatch(owed.props.className, /border-l-/, "no coloured left edge (24 Nov 2026)");
  for (const node of [...walk(owed)].filter((child) => typeof child.props?.className === "string")) assert.doesNotMatch(node.props.className, /text-(rose|amber|status)-/, "neutral amount");
});

const isDebtTile = (node) => node.type === "button" && /rounded-\[16px\]/.test(node.props.className ?? "");

test("3.11: only Money left is a soft tile on the phone (Where your money should be is white); the other cards are white with a thin border", async () => {
  const { view } = await mountMyMoney(reportFor());
  const cards = [...walk(view.tree)].filter((node) => node.type === "section" || (node.type === "button" && /rounded-\[1[68]px\]/.test(node.props.className ?? "")));
  assert.equal(cards.filter((node) => /bg-(emerald|green)-(8|9)00|bg-primary|bg-status-/.test(node.props.className)).length, 0, "no strong colour block");
  const soft = cards.filter((node) => /bg-light-tile/.test(node.props.className));
  assert.deepEqual(soft.map((node) => node.props["data-block"] ?? node.props["data-card"]), ["money-left"]);
  // 16b b (17 Dec 2026): the Money left hero on the grey page has the 1px #E2E8F0 hairline and no other border.
  for (const node of soft) {
    assert.match(node.props.className, /(^|\s)border border-edge(\s|$)/, "the hero's hairline");
    assert.doesNotMatch(node.props.className.replace(/(^|\s)border border-edge(?=\s|$)/, " "), /(^|\s)border|text-white|text-on-primary/);
  }
  // Soft look run 3: the two debt tiles are buttons, so the secondary look; the read-only cards stay white.
  // 16b a: the secondary look is white too, told apart by its 1px #94A3B8 line.
  for (const card of cards.filter((node) => !soft.includes(node))) {
    // rules_global.strips (25 Dec 2026): a card with a list is in the tint, its rows are the white strips.
    const strips = card.props["data-strip-card"] !== undefined;
    assert.match(card.props.className, strips ? /border border-edge bg-stripe/ : isDebtTile(card) ? /border-edge-deep! bg-white/ : /bg-white/, `card is white (tile: the secondary look): ${textOf(card).slice(0, 30)}`);
    assert.doesNotMatch(card.props.className, /bg-(rose|amber|green|emerald)-\d+|bg-primary|bg-status-/);
  }
});

test("3.11: amounts come from the formatter, not typed in the screen", () => {
  const source = readFileSync(new URL("../src/pos/MyMoney.jsx", import.meta.url), "utf8");
  assert.doesNotMatch(source, /GH₵|toFixed\(|\/ 100/);
  // Every figure goes through the shared Amount / amountText (rules_global.hide_amounts), which
  // format with formatGhs; no figure bypasses the shared hidden rendering.
  assert.match(source, /<Amount |amountText\(/);
  assert.doesNotMatch(source, /formatGhs/);
  assert.match(readFileSync(new URL("../src/pos/HiddenAmount.jsx", import.meta.url), "utf8"), /formatGhs\(pesewas\)/);
});

// ---- Settings: one switch ---------------------------------------------------------------------

test("3.11: Settings has one switch that hides the profit card; it is on by default and is saved", async () => {
  const { SettingsProfitTools } = await loadJsx("src/pos/SettingsScreens.jsx");
  const view = render({ type: SettingsProfitTools, props: { shopName: "My shop", onShopNameChange() {}, onBack() {}, onOpenBackup() {}, onOpenMomoSettings() {}, onOpenPlan() {}, onOpenSubscription() {} } });
  const found = () => [...walk(view.tree)].filter((node) => node.type === "input" && node.props.role === "switch" && node.props.id === "settings-profit");
  assert.equal(found().length, 0, "not drawn before the saved value is read");
  flushEffects(view);
  await waitFor(() => { view.rerender(); return found().length > 0; }, "the profit switch");
  const switches = found();
  assert.equal(switches.length, 1, "one switch for the profit card (the other switch is Sound)");
  assert.equal(switches[0].props.checked, true, "shown by default");
  assert.match(textOf(view.tree), /Show estimated profit/);
  assert.doesNotMatch(textOf(view.tree), /Profit estimates/);
  assert.equal(await getPreference(SHOW_PROFIT_PREFERENCE, true), true);
  switches[0].props.onChange({ target: { checked: false } });
  await waitFor(async () => (await getPreference(SHOW_PROFIT_PREFERENCE, true)) === false, "the switch to be saved as off");
  switches[0].props.onChange({ target: { checked: true } });
  await waitFor(async () => (await getPreference(SHOW_PROFIT_PREFERENCE, true)) === true, "the switch to be saved as on");
});

test("3.11: the report reads the switch (hidden when saved as off)", () => {
  const base = { currentTransactions: [], previousTransactions: [], debts: [], allTransactions: [], suppliers: [] };
  assert.equal(buildMyMoneyReport({ ...base, showProfit: false }).showProfit, false);
  assert.equal(buildMyMoneyReport({ ...base, showProfit: true }).showProfit, true);
});
