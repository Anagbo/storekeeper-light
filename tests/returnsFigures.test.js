import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { dailySummary } from "../src/export/dailySummary.js";
import { moneySpentReport } from "../src/export/moneySpentTable.js";
import { estimatedProfitOf } from "../src/lib/blendedProfit.js";
import { costBackPesewas, getItemProfit } from "../src/lib/itemProfit.js";
import { getFinancialTransactions, owedOverPeriod, summarizePosMoneySafely } from "../src/lib/money.js";
import { shopMoneyFigures } from "../src/pos/combinedMoney.js";
import { buildMyMoneyPeriod } from "../src/pos/myMoneyPeriod.js";
import { loadMyMoneyReport, summarizeMyMoneyChecked } from "../src/pos/myMoneyReport.js";
import { returnRecord, returnUndoRecord } from "../src/pos/returns/returnRecord.js";
import { createPosTransactionRows, withoutMoneySpent } from "../src/pos/transactionFeed.js";
import { getLayout } from "../src/pos/layout.js";
import { loadCustomerHistory } from "../src/utils/loadCustomerDebtHistory.js";
import { payment, productIdFor, sale, saleLine, saleReversal } from "./helpers/builders.js";
import { screenMoney } from "./helpers/money.js";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

// Returns (2.5.0), the figures: a return counts on the day it was recorded, Sales stay as sold, and Home, My money and
// the Daily summary say the same. Bread is 12.00 and cost 9.00; six of them are 72.00.
const BREAD = productIdFor(1);
const NOW = new Date(2026, 11, 22, 12);
const at = (day, hour = 9) => new Date(2026, 11, day, hour).getTime();
const custom = (from, to) => buildMyMoneyPeriod("custom", NOW, { from, to });
const WEEK = custom("2026-12-08", "2026-12-14");
const total = (rows, key) => rows.reduce((sum, row) => sum + row[key], 0);

beforeEach(async () => {
  for (const table of [db.transactions, db.payments, db.debts, db.customers, db.products, db.suppliers]) await table.clear();
});

const sixBreads = (overrides = {}) => sale({
  amountPesewas: 7200, createdAt: at(8), items: [saleLine({ quantity: 6, unitPricePesewas: 1200, cost: 900 }, { saved: true })], ...overrides
});
const onCredit = (overrides = {}) => sixBreads({
  type: "credit_sale", paymentType: "credit", customerId: "ama", debtId: "debt", creditExtendedPesewas: 7200, signedAmountPesewas: 7200, ...overrides
});
let made = 0;
function giveBack(sold, { quantity = 1, destination = "shelf", offDebt = 0, method = "cash", when = at(10) } = {}) {
  made += 1;
  const refundPesewas = quantity * 1200;
  return {
    id: `return-${String(made).padStart(4, "0")}`,
    ...returnRecord({
      sale: sold, offDebtPesewas: offDebt, paidBackPesewas: refundPesewas - offDebt, paidBackMethod: method, now: when,
      lines: [{ lineIndex: 0, productId: BREAD, quantityMilli: quantity * 1000, refundPesewas, destination }]
    })
  };
}
const undoOf = (returned, now = returned.createdAt + 1) => ({ id: `undo-${returned.id}`, ...returnUndoRecord({ returned, now }) });
const saved = async (...records) => {
  await db.transactions.bulkPut(records);
  return getFinancialTransactions({ start: WEEK.start, end: WEEK.end }, db);
};
const figures = async (...records) => {
  const transactions = await saved(...records);
  const { summary, countable } = summarizeMyMoneyChecked(transactions);
  const items = getItemProfit(countable, []);
  return { transactions, summary, items, counted: items.profitPesewas - (items.returns?.offCounted ?? 0), estimated: estimatedProfitOf(summary, items) };
};

test("a return counts on the day it was recorded, whatever the day of its sale; Sales stay as sold", async () => {
  const old = sixBreads({ createdAt: at(5) });
  const { summary } = await figures(old, giveBack(old, { quantity: 2, when: at(10) }));
  assert.deepEqual([summary.sales, summary.returned, summary.refunds], [0, 2400, 2400], "sold before the period, returned in it");
  await db.transactions.clear();
  const sold = sixBreads();
  const later = await figures(sold, giveBack(sold, { quantity: 2, when: at(16) }));
  assert.deepEqual([later.summary.sales, later.summary.returned, later.summary.refunds], [7200, 0, 0], "sold in the period, returned after it");
});

test("money: what was paid back is spent, by cash and by MoMo; what came off a debt is not", async () => {
  const [cash, credit] = [sixBreads(), onCredit()];
  const { summary, transactions } = await figures(cash, credit,
    giveBack(cash, { quantity: 2 }), giveBack(cash, { method: "momo" }), giveBack(credit, { quantity: 3, offDebt: 3600 }));
  assert.deepEqual([summary.returned, summary.refunds, summary.refundsCash, summary.refundsMomo], [7200, 3600, 2400, 1200]);
  assert.deepEqual([summary.moneySpent, summary.spentCash, summary.spentMomo], [3600, 2400, 1200]);
  assert.equal(summary.moneyIn - summary.moneySpent, summary.moneyLeft);
  assert.deepEqual([summary.moneyIn, summary.moneyLeft, summary.cashShouldHave, summary.momoShouldHave], [7200, 3600, 4800, -1200]);
  assert.equal(summary.sales, 14_400);
  // Today’s transactions: a row of money spent for what was paid back, none for what only came off the debt.
  const spent = createPosTransactionRows(transactions).filter(({ kind }) => kind === "spent");
  assert.deepEqual(spent.map(({ amountPesewas, category }) => [amountPesewas, category]).sort(), [[1200, "refund"], [2400, "refund"]]);
  assert.equal(summarizePosMoneySafely(withoutMoneySpent(transactions)).totals.moneySpent, 0, "a salesperson sees none of it");
  const report = moneySpentReport({ shops: [{ name: "My shop", currency: "GHS", transactions }], period: WEEK });
  assert.deepEqual([total(report.rows, "spent"), report.rows.map(({ category }) => category)], [3600, ["Refunds", "Refunds"]]);
});

test("profit: the refund comes off both; the cost comes back only in the counted one, and only from the shelf", async () => {
  const sold = sixBreads();
  const shelf = await figures(sold, giveBack(sold, { quantity: 2 }));
  assert.equal(shelf.summary.profit, 7200 - 2400, "cash-based: no cost comes back");
  assert.equal(shelf.counted, 1800 - 600, "two breads less, each with a profit of 3.00");
  assert.deepEqual([shelf.estimated.method, shelf.estimated.amount], ["blended", 1200]);
  await db.transactions.clear();
  const damaged = await figures(sold, giveBack(sold, { quantity: 2, destination: "damaged" }));
  assert.equal(damaged.summary.profit, 4800);
  assert.deepEqual([damaged.counted, damaged.estimated.amount], [1800 - 2400, -600], "the cost of the damaged ones stays a cost");
});

test("the cost that comes back in parts adds up to the whole cost of the line", () => {
  const sold = { productId: BREAD, unitPricePesewas: 1000, quantityMilli: 1000, cost_at_sale_pesewas: 100 };
  const parts = [[0, 333], [333, 333], [666, 334]].map(([beforeMilli, quantityMilli]) => costBackPesewas({ sold, beforeMilli, quantityMilli, destination: "shelf" }, new Map()));
  assert.equal(parts.reduce((sum, part) => sum + part, 0), 100, parts.join(" + "));
  assert.equal(costBackPesewas({ sold: { ...sold, productId: null }, beforeMilli: 0, quantityMilli: 1000, destination: "shelf" }, new Map()), 0, "no item, no cost");
  assert.equal(costBackPesewas({ sold: { ...sold, cost_at_sale_pesewas: undefined }, beforeMilli: 0, quantityMilli: 1000, destination: "shelf" }, new Map()), null, "a cost nobody knows");
});

test("an undone return, a refused one and one of an undone sale count for nothing, whenever the undo was made", async () => {
  const [sold, gone] = [sixBreads(), sixBreads()];
  const undone = giveBack(sold);
  const { summary, transactions } = await figures(sold, gone, saleReversal(gone),
    undone, undoOf(undone, at(20)), { ...giveBack(sold), refused: true }, giveBack(gone));
  const plain = summarizeMyMoneyChecked([sold]).summary;
  assert.deepEqual(summary, plain);
  assert.deepEqual(transactions.filter(({ type }) => type === "return" || type === "return_undo"), []);
});

test("two phones returned the same six: Returned counts them once, Refunds all the money that left the till", async () => {
  const sold = sixBreads();
  const { summary } = await figures(sold, giveBack(sold, { quantity: 6, when: at(10) }), giveBack(sold, { quantity: 6, when: at(11) }));
  assert.deepEqual([summary.returned, summary.refunds, summary.moneyLeft], [7200, 14_400, -7200]);
});

test("Owed at start + given on credit = paid back + Corrected + Returned + Owed at end, also when a return is cut", async () => {
  const [old, sold] = [onCredit({ createdAt: at(5), debtId: "old" }), onCredit()];
  const paid = payment({ customerId: "ama", debtId: "debt", amountPesewas: 6000, signedAmountPesewas: -6000, createdAt: at(9) });
  for (const returns of [
    [giveBack(old, { quantity: 2, offDebt: 2400 })],
    // Another phone took 60.00 of the 72.00 meanwhile: only 12.00 of these 24.00 can come off.
    [giveBack(sold, { quantity: 2, offDebt: 2400 })],
    [giveBack(old, { offDebt: 1200, when: at(6) }), giveBack(old, { offDebt: 1200 })]
  ]) {
    const { owedAtStart, owedAtEnd, returnedOffDebt } = owedOverPeriod({ transactions: [old, sold, ...returns], payments: [paid] }, WEEK);
    assert.equal(owedAtStart + 7200, 6000 + 0 + returnedOffDebt + owedAtEnd);
    assert.ok(returnedOffDebt > 0);
  }
});

test("Home, My money, All shops and the Daily summary say the same Returned", async () => {
  const [old, cash, credit] = [sixBreads({ createdAt: at(5) }), sixBreads(), onCredit({ createdAt: at(9) })];
  const undone = giveBack(cash);
  const transactions = await saved(old, cash, credit, undone, undoOf(undone),
    giveBack(old, { quantity: 2 }), giveBack(cash, { destination: "damaged", method: "momo", when: at(11) }), giveBack(credit, { quantity: 3, offDebt: 2400, when: at(12) }), giveBack(cash, { when: at(15) }));
  const expected = 2400 + 1200 + 3600;
  assert.equal(summarizePosMoneySafely(transactions).totals.returned, expected, "Home");
  const report = await loadMyMoneyReport({ period: WEEK, now: NOW, database: db });
  assert.equal(report.summary.returned, expected, "My money");
  const shop = shopMoneyFigures(transactions, []);
  assert.equal(shop.summary.returned, expected, "All shops, and the Home of the owner who may only look");
  const { rows } = dailySummary({ shops: [{ name: "My shop", currency: "GHS", transactions }], period: WEEK, profit: true });
  assert.equal(total(rows, "returned"), expected, "Excel and CSV");
  assert.deepEqual(rows.map(({ returned }) => returned), [0, 0, 2400, 1200, 3600, 0, 0], "each on its own day");
  // The rest of the figures agree too.
  assert.equal(total(rows, "spent"), report.summary.moneySpent);
  assert.equal(total(rows, "profit"), report.estimatedProfit.amount);
  assert.equal(shop.itemProfit.profitPesewas, report.itemProfit.profitPesewas);
  assert.equal(report.profitDetails.profitCountedPesewas, report.itemProfit.profitPesewas);
  assert.deepEqual([report.spending.matches, report.spending.rows.map(({ name, pesewas }) => [name, pesewas])], [true, [["Refunds", 4800]]]);
  assert.equal(report.owedAtStart + report.summary.givenOnCredit, report.summary.collectedIn + report.summary.corrected + report.returnedOffDebt + report.owedAtEnd);
});

for (const lowered of [0, 700]) {
  test(`the sum under the profit names what was returned and adds up${lowered ? ", also with corrected" : ""}`, async () => {
    // No cost on the line, so the profit is the cash-based one, the only one with a sum under it.
    const sold = sixBreads({ items: [saleLine({ quantity: 6, unitPricePesewas: 1200 }, { saved: true })] });
    const expense = (id, category, amountPesewas) => ({ id, type: "expense", category, amountPesewas, total_amount: amountPesewas, payment_method: "cash", items_json: "[]", createdAt: at(9) });
    const records = [sold, expense("stock", "stock", 3000), expense("taxi", "transport", 500), giveBack(sold, { quantity: 2 }),
      ...(lowered ? [{ id: "lowered", type: "debt_adjustment", deltaPesewas: -lowered, amountPesewas: 0, createdAt: at(9) }] : [])];
    const transactions = await saved(...records);
    const report = await loadMyMoneyReport({ period: WEEK, now: NOW, database: db });
    const numbers = [7200, 2400, 3000, 500, lowered];
    const profit = numbers.slice(1).reduce((left, off) => left - off, numbers[0]);
    assert.deepEqual([report.estimatedProfit.method, report.estimatedProfit.amount], ["cash", profit]);
    const [sales, returned, stock, other, corrected] = numbers.map(screenMoney);
    const expected = `Sales ${sales} − returned ${returned} − stock ${stock} − other costs ${other}${lowered ? ` − corrected ${corrected}` : ""}`;

    const { default: MyMoney } = await loadJsx("src/pos/MyMoney.jsx");
    setLiveQuery(() => report);
    try {
      for (const width of [412, 1280]) {
        const { tree } = render({ type: MyMoney, props: { onNavigate() {}, layout: getLayout(width) } });
        const card = [...walk(tree)].find((node) => node.props?.["data-card"] === "profit");
        assert.ok(textOf(card).includes(screenMoney(profit)), textOf(card));
        assert.equal(textOf([...walk(card)].find((node) => node.props?.["data-profit-sum"] !== undefined)), expected);
      }
    } finally {
      setLiveQuery(null);
    }
    // The Home of the owner who may only look builds its sum from the same figures (its words: returnsProfitSumEdge).
    const shop = shopMoneyFigures(transactions, []);
    assert.deepEqual([shop.estimated.amount, shop.summary], [profit, report.summary]);
  });
}

test("a customer’s history: a row Returned with what came off the debt; none for money paid back, an undone return or someone else’s", async () => {
  const [ama, kofi] = [onCredit(), onCredit({ customerId: "kofi", debtId: "kofis" })];
  const undone = giveBack(ama, { offDebt: 1200, when: at(9) });
  await db.debts.bulkPut([{ id: "debt", customerId: "ama", status: "unpaid", amountPesewas: 4800, transactionId: ama.id }]);
  await db.transactions.bulkPut([ama, kofi, undone, undoOf(undone), giveBack(ama, { quantity: 3, offDebt: 2400, when: at(10) }),
    giveBack(ama, { when: at(11) }), giveBack(kofi, { offDebt: 1200 })]);
  const history = await loadCustomerHistory("ama");
  assert.deepEqual(history.events.map(({ type, amountPesewas, timestamp }) => [type, amountPesewas, timestamp]), [["returned", 2400, at(10)], ["credit", 7200, at(8)]]);
  assert.deepEqual([history.currentBalancePesewas, history.unaccountedCreditPesewas], [4800, 0], "the rows explain the balance");
});

test("without the right to profit: Returned and Money spent are there, and no profit or cost", async () => {
  const sold = sixBreads();
  const transactions = await saved(sold, giveBack(sold, { quantity: 2 }));
  const { rows } = dailySummary({ shops: [{ name: "My shop", currency: "GHS", transactions }], period: WEEK });
  assert.deepEqual([total(rows, "returned"), total(rows, "spent")], [2400, 2400]);
  for (const row of rows) assert.deepEqual(Object.keys(row).filter((key) => /profit|cost|counted/i.test(key)), []);
});
