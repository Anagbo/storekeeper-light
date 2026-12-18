import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { posText } from "../src/pos/i18n.js";
import { createPosTransactionRows } from "../src/pos/transactionFeed.js";
import { screenMoney } from "./helpers/money.js";
import { getLayout } from "../src/pos/layout.js";
import { getOutstandingDebtPesewas } from "../src/lib/money.js";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { freshShop, goTo, openAs } from "./helpers/roleApp.js";

// Money 2 of 3 (money_rules.names): one name for each figure, the same "Still owed to you now" on Home,
// Owed (32) and My money (33) with more than one page of open debts, and the wide Given on credit column.

const first = (tree, match) => [...walk(tree)].find((node) => node.props && match(node));
const STILL_OWED = posText("owed.stillOwedNow");

test("the new names are the keys' words", () => {
  assert.equal(posText("home.owedToYou"), "Still owed to you now");
  assert.equal(posText("money.owedToYou"), STILL_OWED);
  assert.equal(posText("owed.stillOwedNow"), STILL_OWED);
  assert.equal(posText("money.onCredit"), "Given on credit");
  assert.equal(posText("transactions.tableOnCredit"), "Given on credit");
  assert.equal(posText("money.debtsPaid"), "Paid back");
});

test("Owed rows: Due in 14 days, Due today, Due tomorrow, Late by 3 days", async () => {
  const { dueTag } = await loadJsx("src/pos/PartyCard.jsx");
  const today = "2026-12-10";
  assert.equal(dueTag("2026-12-24", { today }).label, "Due in 14 days");
  assert.equal(dueTag("2026-12-10", { today }).label, "Due today");
  assert.equal(dueTag("2026-12-11", { today }).label, "Due tomorrow");
  assert.equal(dueTag("2026-12-07", { today }).label, "Late by 3 days");
});

test("wide Given on credit column: a sale shows the part not paid at the time, a correction shows 0", async () => {
  const { describeWideRow, sumWideRows } = await loadJsx("src/pos/TransactionTable.jsx");
  const at = Date.now();
  const rows = createPosTransactionRows([
    { id: "credit-sale", type: "installment_sale", paymentType: "credit", amountPesewas: 1000, total_amount: 1000, payment_method: "cash", cashReceivedPesewas: 300, momoReceivedPesewas: 0, creditExtendedPesewas: 700, createdAt: at, customer_name: "Ama" },
    { id: "fix", type: "debt_adjustment", amountPesewas: 400, total_amount: 400, deltaPesewas: -400, previousBalancePesewas: 700, newBalancePesewas: 300, reasonCode: "mistake", payment_method: null, createdAt: at + 1, customer_name: "Ama" }
  ], new Map());
  const cells = Object.fromEntries(rows.map((row) => [row.id, describeWideRow(row)]));
  assert.equal(cells["credit-sale"].owedPesewas, 700, "the part not paid at the time, not the lowered balance");
  assert.equal(cells.fix.owedPesewas, 0, "a correction's lowered amount is not shown as owed");
  assert.equal(sumWideRows(rows).onCredit, 700);
});

let m;
let shopId;
let app;
beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  await m.preferences.saveHideAmounts(false);
  // 30 people owe ₵10.00 to ₵39.00: more than the 25 the Owed list loads at first.
  for (let n = 0; n < 30; n += 1) await m.debts.recordCreditSale({ name: `Person ${String(n).padStart(2, "0")}`, amountPesewas: 1000 + n * 100 });
});
afterEach(() => {
  app?.restoreConsole();
  app = null;
});

const TOTAL = Array.from({ length: 30 }, (_, n) => 1000 + n * 100).reduce((sum, amount) => sum + amount, 0);

for (const width of [undefined, 1280]) {
  const where = width ? "wide" : "phone";

  test(`Home, Owed and My money show the same Still owed to you now with 30 open debts (${where})`, async () => {
    app = await openAs(m, shopId, "owner", { width });
    await app.settle();
    // The app opens on Sell (layout_v2 point 2); Home's content is the Home slot (the sidebar's Home on wide).
    await app.toHome();
    const homeCard = first(app.view.tree, (node) => node.props["data-owed-card"] !== undefined);
    assert.ok(homeCard, "Home has the owed card");
    assert.ok(textOf(homeCard).includes(STILL_OWED), "Home label");
    assert.equal(textOf(first(homeCard, (node) => node.props["data-owed-total"] !== undefined)), screenMoney(TOTAL), "Home total");

    await goTo(app, "PeopleWhoOweYou");
    await app.settle();
    const owedTotal = first(app.view.tree, (node) => node.props["data-owed-total"] !== undefined);
    assert.ok(app.text().includes(STILL_OWED), "Owed label");
    assert.equal(textOf(owedTotal), screenMoney(TOTAL), "Owed total is all pages, not the 25 loaded");

    // My money takes the same figure (myMoneyReport: getOutstandingDebtPesewas over every unpaid debt).
    const debtPesewas = getOutstandingDebtPesewas(await m.db.debts.where("status").equals("unpaid").toArray());
    assert.equal(debtPesewas, TOTAL);
    const { default: MyMoney } = await loadJsx("src/pos/MyMoney.jsx");
    setLiveQuery(() => ({
      summary: { moneyIn: 0, cashIn: 0, momoIn: 0, collectedIn: 0, givenOnCredit: 0, corrected: 0, moneySpent: 0, spentStock: 0, spentOther: 0, spentCash: 0, spentMomo: 0, spentUnrecorded: 0, cashShouldHave: 0, momoShouldHave: 0, moneyLeft: 0, sales: 0, stockBought: 0, otherCosts: 0, profit: 0 },
      uncounted: { sales: 0, other: 0 }, hideAmounts: false, showProfit: true, averageProfitPesewas: null, debtPesewas, supplierBalancePesewas: 0
    }));
    let myMoneyText;
    try {
      myMoneyText = textOf(render({ type: MyMoney, props: { onNavigate() {}, ...(width && { layout: getLayout(width) }) } }).tree);
    } finally {
      setLiveQuery(null);
    }
    assert.ok(myMoneyText.includes(STILL_OWED), "My money label");
    assert.ok(myMoneyText.includes(screenMoney(TOTAL)), "My money total");
  });
}

test("Today’s transactions: the Corrected line shows for the owner, not for a salesperson (phone)", async () => {
  const sale = await m.debts.recordCreditSale({ name: "Ama Mensah", amountPesewas: 800 });
  const debt = await m.db.debts.get(sale.debtId);
  await m.debtLedger.correctDebtBalance({ debtId: sale.debtId, expectedUpdatedAt: debt.updatedAt, newBalancePesewas: 200, reasonCode: "wrong_amount" });
  app = await openAs(m, shopId, "owner");
  await goTo(app, "TodaysTransactions");
  assert.ok(first(app.view.tree, (node) => node.props["data-summary-corrected"] !== undefined), "owner sees Corrected");
  app.restoreConsole();
  app = await openAs(m, shopId, "salesperson");
  await goTo(app, "TodaysTransactions");
  assert.equal(first(app.view.tree, (node) => node.props["data-summary-corrected"] !== undefined), undefined, "salesperson does not");
});
