import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCreditSale, recordDebtCollection } from "../src/db/debts.js";
import { createProduct, removeProduct } from "../src/db/products.js";
import { recordCashSale, undoCashSale } from "../src/db/sales.js";
import { recordExpense } from "../src/db/suppliers.js";
import { dailyColumns, dailySummary } from "../src/export/dailySummary.js";
import { safeText } from "../src/export/safeText.js";
import { getItemProfit } from "../src/lib/itemProfit.js";
import { estimatedProfitOf } from "../src/lib/blendedProfit.js";
import { getFinancialTransactions } from "../src/lib/money.js";
import { buildMyMoneyPeriod } from "../src/pos/myMoneyPeriod.js";
import { summarizeMyMoneyChecked } from "../src/pos/myMoneyReport.js";
import { salesMoneyOf } from "../src/pos/salesMoney.js";
import { productIdFor, sale, saleLine, saleReversal } from "./helpers/builders.js";
import { randomBelow } from "./helpers/stockSteps.js";

// The Daily summary report (docs/handoff/export-standard.md): the same money as What sells and My money, one row per
// shop per day.
const NOW = new Date(2026, 11, 22, 12);
const custom = (from, to) => buildMyMoneyPeriod("custom", NOW, { from, to });
const WEEK = custom("2026-12-08", "2026-12-14");
const at = (day, hour = 9, minute = 0, second = 0, ms = 0) => new Date(2026, 11, day, hour, minute, second, ms).getTime();
const shop = (transactions, more = {}) => ({ name: "My shop", currency: "GHS", transactions, products: [], ...more });
const total = (rows, key) => rows.reduce((sum, row) => sum + row[key], 0);

beforeEach(async () => {
  for (const table of [db.transactions, db.payments, db.debts, db.customers, db.products, db.suppliers]) await table.clear();
});

const item = (product, quantity, price) => saleLine({ productId: product.id, name: product.name, quantity, unitPricePesewas: price });

test("records the app saved: the days add up to the figures of What sells, and each row is worked out by hand", async () => {
  const rice = await createProduct({ name: "Rice", pricePesewas: 1_000, costPricePesewas: 700 });
  const soap = await createProduct({ name: "Soap", pricePesewas: 500 });
  await recordCashSale({ amountPesewas: 3_000, saleItems: [item(rice, 3, 1_000)], attemptId: "a", now: at(8) });
  await recordCashSale({ amountPesewas: 1_000, saleItems: [item(soap, 2, 500)], cashReceivedPesewas: 400, momoReceivedPesewas: 600, attemptId: "b", now: at(8, 10) });
  const undone = await recordCashSale({ amountPesewas: 9_000, attemptId: "c", now: at(9) });
  await undoCashSale(undone.id, { from: "strip", now: at(9) + 1_000 });
  const { debtId } = await recordCreditSale({ name: "Ama", amountPesewas: 5_000, initialPaymentPesewas: 2_000, attemptId: "d", now: at(10) });
  await recordDebtCollection({ debtId, parts: [{ paymentMethod: "momo", amountPesewas: 1_100 }], attemptId: "e", now: at(12) });
  await recordExpense({ category: "transport", amountPesewas: 250, paidAmountPesewas: 250, paidWith: "cash", now: at(12, 11) });
  const transactions = await getFinancialTransactions({ start: WEEK.start, end: WEEK.end });
  const { rows } = dailySummary({ shops: [shop(transactions, { products: await db.products.toArray() })], period: WEEK, profit: true });

  assert.deepEqual(rows.map(({ date, day }) => [date, day]), [["2026-12-08", "Tue"], ["2026-12-09", "Wed"], ["2026-12-10", "Thu"], ["2026-12-11", "Fri"], ["2026-12-12", "Sat"], ["2026-12-13", "Sun"], ["2026-12-14", "Mon"]]);
  const zero = { shop: "My shop", sales: 0, cash: 0, momo: 0, credit: 0, debtsPaid: 0, spent: 0, salesCount: 0, profit: 0, countedOn: null, currency: "GHS" };
  // 8 Dec: 30.00 of Rice at a profit of 9.00 is 75% of the sales, so 9.00 × 40.00 / 30.00.
  assert.deepEqual(rows[0], { ...zero, date: "2026-12-08", day: "Tue", sales: 4_000, cash: 3_400, momo: 600, salesCount: 2, profit: 1_200, countedOn: 0.75 });
  assert.deepEqual(rows[1], { ...zero, date: "2026-12-09", day: "Wed" }, "the undone sale is nowhere");
  assert.deepEqual([rows[2].sales, rows[2].cash, rows[2].credit, rows[2].salesCount, rows[2].countedOn], [5_000, 2_000, 3_000, 1, 0]);
  assert.deepEqual(rows[4], { ...zero, date: "2026-12-12", day: "Sat", debtsPaid: 1_100, spent: 250, profit: -250 });

  const money = salesMoneyOf(transactions);
  assert.deepEqual([total(rows, "sales"), total(rows, "cash"), total(rows, "momo"), total(rows, "credit")], [money.sales, money.mix.cash, money.mix.momo, money.mix.owe]);
  const { summary } = summarizeMyMoneyChecked(transactions);
  assert.deepEqual([total(rows, "debtsPaid"), total(rows, "spent")], [summary.collectedIn, summary.moneySpent]);
});

test("a period of one day: Estimated profit is the figure of My money for that day", () => {
  const products = [{ id: productIdFor(1), cost_price_pesewas: 300 }];
  const records = [
    sale({ amountPesewas: 2_500, items: [saleLine({ quantity: 3 }, { saved: true }), saleLine({ productId: null, name: "Other amount", unitPricePesewas: 1_000 }, { saved: true })], createdAt: at(8) }),
    { id: "spent", type: "expense", category: "transport", amountPesewas: 120, paidWith: "cash", createdAt: at(8, 12) }
  ];
  const { summary, countable } = summarizeMyMoneyChecked(records);
  const expected = estimatedProfitOf(summary, getItemProfit(countable, products));
  const [row] = dailySummary({ shops: [shop(records, { products })], period: custom("2026-12-08", "2026-12-08"), profit: true }).rows;
  assert.deepEqual([row.profit, row.countedOn], [expected.amount, expected.coverage]);
  assert.equal(expected.method, "blended");
});

test("random shops: Sales = Cash + MoMo + Given on credit in every row, and the days add up to the screen's figures", () => {
  for (let seed = 1; seed <= 20; seed += 1) {
    const random = randomBelow(seed);
    const records = [];
    for (let number = 0; number < 80; number += 1) {
      const [cash, momo, owe] = [random(5_000), random(5_000), 1 + random(5_000)];
      const createdAt = at(8 + random(7), random(24), random(60));
      const record = random(3)
        ? sale({ type: "installment_sale", amountPesewas: cash + momo + owe, paymentType: "credit", cashReceivedPesewas: cash, momoReceivedPesewas: momo, creditExtendedPesewas: owe, createdAt })
        : sale({ amountPesewas: owe, createdAt });
      records.push(record);
      if (random(6) === 0) records.push(saleReversal(record, { createdAt: at(8 + random(14)) }));
    }
    const { rows } = dailySummary({ shops: [shop(records)], period: WEEK });
    for (const row of rows) assert.equal(row.sales, row.cash + row.momo + row.credit, `${seed} ${row.date}`);
    const undone = new Set(records.map((record) => record.reversalOfTransactionId).filter(Boolean));
    assert.equal(total(rows, "sales"), salesMoneyOf(records).sales, `shop ${seed}`);
    assert.equal(total(rows, "salesCount"), records.filter((record) => record.type !== "income_reversal" && !undone.has(record.id)).length, `shop ${seed}: how many`);
  }
});

test("without profit: no profit in the rows or the columns", () => {
  const report = dailySummary({ shops: [shop([sale({ createdAt: at(8) })])], period: WEEK });
  for (const row of report.rows) assert.deepEqual(Object.keys(row).filter((key) => /profit|counted/i.test(key)), []);
  assert.deepEqual(dailyColumns(report).map(({ heading }) => heading), ["Date", "Day", "Shop", "Sales", "Cash", "MoMo", "Given on credit", "Debts paid", "Money spent", "Number of sales", "Currency"]);
  assert.deepEqual(dailyColumns({ profit: true, day: false }).map(({ heading }) => heading), ["Date", "Shop", "Sales", "Cash", "MoMo", "Given on credit", "Debts paid", "Money spent", "Estimated profit", "Profit counted on", "Number of sales", "Currency"]);
});

test("an item that was removed since: its sales stay in Sales, as on the screen", async () => {
  const old = await createProduct({ name: "Old soap", pricePesewas: 500, costPricePesewas: 300 });
  await recordCashSale({ amountPesewas: 1_000, saleItems: [item(old, 2, 500)], attemptId: "old", now: at(8) });
  await removeProduct(old.id);
  const transactions = await getFinancialTransactions({ start: WEEK.start, end: WEEK.end });
  const { rows } = dailySummary({ shops: [shop(transactions, { products: await db.products.toArray() })], period: WEEK, profit: true });
  assert.deepEqual([rows[0].sales, rows[0].profit], [1_000, 400]);
  assert.equal(total(rows, "sales"), salesMoneyOf(transactions).sales);
});

test("the edges of the period: the first and the last moment count, the ones around them do not", async () => {
  const period = custom("2026-12-08", "2026-12-09");
  for (const [id, now] of [["before", at(7, 23, 59, 59, 999)], ["first", at(8, 0)], ["last", at(9, 23, 59, 59, 999)], ["after", at(10, 0)]]) await recordCashSale({ amountPesewas: 1_000, attemptId: id, now });
  const { rows } = dailySummary({ shops: [shop(await getFinancialTransactions({ start: period.start, end: period.end }))], period });
  assert.deepEqual(rows.map(({ date, sales, salesCount }) => [date, sales, salesCount]), [["2026-12-08", 1_000, 1], ["2026-12-09", 1_000, 1]]);
});

test("a sale that does not add up is left out, as on the screen, and logged once", (context) => {
  const warned = context.mock.method(console, "warn", () => {});
  const bad = sale({ amountPesewas: 900, cashReceivedPesewas: 100, momoReceivedPesewas: 100, createdAt: at(8) });
  const { rows } = dailySummary({ shops: [shop([bad, sale({ amountPesewas: 250, createdAt: at(8, 10) })])], period: WEEK, profit: true });
  assert.deepEqual([rows[0].sales, rows[0].salesCount], [250, 1]);
  assert.equal(warned.mock.callCount(), 1);
});

test("shops: a row each in every day, their own currency, names that cannot be formulas and are never the same", () => {
  const names = ["=1+1", "+233", "-5", "@SUM(A1)", " =1", "Ama's Shop", "my shop", "My shop", ""];
  const report = dailySummary({ shops: names.map((name, index) => shop([], { name, currency: index ? "GHS" : "NGN" })), period: custom("2026-12-08", "2026-12-09") });
  assert.deepEqual(report.shops, ["'=1+1", "'+233", "'-5", "'@SUM(A1)", "' =1", "Ama's Shop", "my shop", "My shop (2)", ""]);
  assert.deepEqual(report.rows.map((row) => row.shop), [...report.shops, ...report.shops]);
  assert.deepEqual([report.rows[0].currency, report.rows[1].currency], ["NGN", "GHS"]);
  assert.deepEqual([safeText("Rice - 5kg"), safeText("a=b"), safeText(null)], ["Rice - 5kg", "a=b", ""]);
});

test("many shops over 366 days: a few seconds at most", () => {
  const period = custom("2025-12-22", "2026-12-22");
  const products = Array.from({ length: 200 }, (_, index) => ({ id: productIdFor(index + 1), cost_price_pesewas: 300 }));
  const shops = Array.from({ length: 10 }, (_, index) => {
    const records = [];
    for (let time = period.start + 9 * 3_600_000; time < period.end; time += 6 * 3_600_000) {
      const record = sale({ amountPesewas: 1_000, items: [saleLine({ quantity: 2, productId: products[records.length % 200].id }, { saved: true })], createdAt: time });
      records.push(record);
      if (records.length % 40 === 0) records.push(saleReversal(record));
    }
    return shop(records, { name: `Shop ${index + 1}`, products });
  });
  const started = performance.now();
  const { rows } = dailySummary({ shops, period, profit: true });
  const took = performance.now() - started;
  assert.equal(rows.length, 10 * 366);
  assert.equal(total(rows, "sales"), shops.reduce((sum, { transactions }) => sum + salesMoneyOf(transactions).sales, 0));
  assert.ok(took < 5_000, `${Math.round(took)} ms`);
});
