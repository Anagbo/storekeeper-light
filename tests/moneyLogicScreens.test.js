import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, test } from "node:test";
import { getLayout } from "../src/pos/layout.js";
import { posText } from "../src/pos/i18n.js";
import { screenMoney } from "./helpers/money.js";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { freshShop, goTo, has, openAs } from "./helpers/roleApp.js";

// money_rules (6 Dec 2026): the "Corrected" row on My money (33) and on Today's transactions (24), phone
// and wide; a salesperson's 24 still has no money spent and no profit; the Free plan session is unchanged.

const all = (tree, match) => [...walk(tree)].filter((node) => node.props && match(node));
const first = (tree, match) => all(tree, match)[0];

// ---- 33 ----------------------------------------------------------------------------------------------------

function report(summary = {}) {
  return {
    summary: {
      moneyIn: 6000, cashIn: 3500, momoIn: 2500, collectedIn: 1000, givenOnCredit: 4300, corrected: 700,
      moneySpent: 1800, spentStock: 0, spentOther: 1800, spentCash: 1000, spentMomo: 500, spentUnrecorded: 300,
      cashShouldHave: 2500, momoShouldHave: 2000, moneyLeft: 4200, sales: 5000, stockBought: 0, otherCosts: 1800, profit: 2500,
      ...summary
    },
    uncounted: { sales: 0, other: 0 }, hideAmounts: false, showProfit: true, averageProfitPesewas: null, debtPesewas: 9300, supplierBalancePesewas: 0
  };
}
async function myMoney(data, width) {
  const { default: MyMoney } = await loadJsx("src/pos/MyMoney.jsx");
  setLiveQuery(() => data);
  try {
    return render({ type: MyMoney, props: { onNavigate() {}, ...(width && { layout: getLayout(width) }) } }).tree;
  } finally {
    setLiveQuery(null);
  }
}

for (const width of [undefined, 1280]) {
  const where = width ? "wide" : "phone";

  test(`33 ${where}: a Corrected row after On credit, not in the Money in total; the profit line subtracts it`, async () => {
    const tree = await myMoney(report(), width);
    const moneyIn = textOf(first(tree, (node) => node.props["data-card"] === "money-in"));
    assert.ok(moneyIn.endsWith(`${posText("money.onCredit")}${screenMoney(4300)}Corrected${screenMoney(700)}`), moneyIn);
    assert.ok(moneyIn.startsWith(`Money in${screenMoney(6000)}`), "the total is unchanged");
    const row = first(tree, (node) => node.type === "p" && node.props["data-row"] === "corrected");
    assert.equal(row.props.className, first(tree, (node) => node.type === "p" && node.props["data-row"] === "on-credit").props.className, "styled as On credit");
    const profit = textOf(first(tree, (node) => node.props["data-card"] === "profit"));
    assert.ok(profit.includes(`Sales ${screenMoney(5000)} − stock ${screenMoney(0)} − other costs ${screenMoney(1800)} − corrected ${screenMoney(700)}`), profit);
  });

  test(`33 ${where}: no Corrected row and the old profit line when nothing was corrected`, async () => {
    const tree = await myMoney(report({ corrected: 0, profit: 3200 }), width);
    assert.equal(first(tree, (node) => node.props["data-row"] === "corrected"), undefined);
    assert.doesNotMatch(textOf(tree), /Corrected|corrected/);
  });
}

// ---- 24 ----------------------------------------------------------------------------------------------------

async function today(totals, width) {
  const { default: TodaysTransactions } = await loadJsx("src/pos/TodaysTransactions.jsx");
  setLiveQuery(() => ({ status: "ready", transactions: [], totals }));
  try {
    return render({ type: TodaysTransactions, props: { onBack() {}, ...(width && { layout: getLayout(width) }) } }).tree;
  } finally {
    setLiveQuery(null);
  }
}

for (const width of [undefined, 1280]) {
  const where = width ? "wide" : "phone";
  test(`24 ${where}: Corrected under Given on credit, only when a debt was lowered today, never subtracted`, async () => {
    const tile = (tree) => textOf(first(tree, (node) => node.props["data-summary"] === "given-on-credit"));
    const totals = { cashInflow: 400, expenses: 0, creditGiven: 800, corrected: 200 };
    assert.equal(tile(await today(totals, width)), `Given on credit${screenMoney(800)}Corrected${screenMoney(200)}`);
    assert.equal(tile(await today({ ...totals, corrected: 0 }, width)), `Given on credit${screenMoney(800)}`);
  });
}

// ---- the real app: salesperson and Free plan ----------------------------------------------------------------

const ALL = JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities;
const FREE = { capabilities: ALL.filter((name) => !["view_reports", "view_profit", "set_costs", "choose_palette", "choose_export_look"].includes(name)), limits: { max_salespersons: 1, max_shops: 1 }, planId: "free" };

let m;
let shopId;
let app;
beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  await m.preferences.saveHideAmounts(false);
  // The owner's day: a ₵8.00 sale on credit, ₵4.00 paid back, the rest lowered to ₵2.00, and ₵1.00 spent.
  const sale = await m.debts.recordCreditSale({ name: "Ama Mensah", amountPesewas: 800 });
  await m.debts.recordDebtCollection({ debtId: sale.debtId, parts: [{ paymentMethod: "cash", amountPesewas: 400 }] });
  const debt = await m.db.debts.get(sale.debtId);
  await m.debtLedger.correctDebtBalance({ debtId: sale.debtId, expectedUpdatedAt: debt.updatedAt, newBalancePesewas: 200, reasonCode: "wrong_amount" });
  await m.suppliers.recordExpense({ amountPesewas: 100, paidAmountPesewas: 100, category: "transport", paidWith: "cash" });
});
afterEach(() => {
  app?.restoreConsole();
  app = null;
});

const summary = (kind) => first(app.view.tree, (node) => node.props["data-summary"] === kind);

for (const width of [undefined, 1280]) {
  const where = width ? "wide" : "phone";

  test(`salesperson, ${where}: 24 still has no Spent tile and no profit; My money stays closed`, async () => {
    app = await openAs(m, shopId, "salesperson", { width });
    await goTo(app, "MyMoney");
    assert.notEqual(app.route, "MyMoney");
    await goTo(app, "TodaysTransactions");
    assert.equal(summary("spent"), undefined);
    // Corrected is a profit adjustment: no view_profit, no total line (the "Balance corrected" row stays in the list).
    assert.equal(textOf(summary("given-on-credit")), `Given on credit${screenMoney(800)}`);
    assert.ok(textOf(summary("money-in")).endsWith(screenMoney(400)));
    assert.doesNotMatch(app.text(), /profit|Spent/i);
  });

  test(`Free plan, ${where}: the owner's 24 is as before (no Corrected line without view_profit); no My money, no profit`, async () => {
    app = await openAs(m, shopId, "owner", { width });
    await m.rememberShopAccounts([shopId], { userId: "u-1", role: "owner", ...FREE }, { replace: true });
    await app.settle();
    await goTo(app, "MyMoney");
    app.expectAtStart("a Free owner has no My money: the start");
    assert.equal(has(app, /My money/), false);
    await goTo(app, "TodaysTransactions");
    assert.ok(textOf(summary("spent")).endsWith(screenMoney(100)));
    assert.equal(textOf(summary("given-on-credit")), `Given on credit${screenMoney(800)}`);
    assert.doesNotMatch(app.text(), /profit/i);
  });
}
