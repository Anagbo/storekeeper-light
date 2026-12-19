import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCreditSale, recordDebtCollection } from "../src/db/debts.js";
import { recordManualDebt } from "../src/db/debtLedger.js";
import { recordCashSale, undoCashSale } from "../src/db/sales.js";
import { getFinancialTransactions } from "../src/lib/money.js";
import { summarizeMyMoneyChecked } from "../src/pos/myMoneyReport.js";
import { paymentMixOf, salesMoneyOf } from "../src/pos/salesMoney.js";
import { sale, saleReversal } from "./helpers/builders.js";
import { randomBelow, shuffle } from "./helpers/stockSteps.js";

// rules_global.analysis_5_6 points 4 and 5: how the sales of a period were paid, worked out by hand.
const mix = (cash, momo, owe) => ({ cash, momo, owe, total: cash + momo + owe });
// A sale with a part owed, as recordCreditSale writes it: nothing paid is a "sale", else an installment_sale.
const credit = (amountPesewas, cash = 0, momo = 0, more = {}) => sale({
  type: cash + momo > 0 ? "installment_sale" : "sale",
  amountPesewas, paymentType: "credit",
  payment_method: cash && momo ? "split" : momo ? "momo" : cash ? "cash" : null,
  cashReceivedPesewas: cash, momoReceivedPesewas: momo, creditExtendedPesewas: amountPesewas - cash - momo,
  ...(cash + momo > 0 && { installmentPaymentPesewas: cash + momo }),
  ...more
});
const split = (cash, momo, more = {}) => sale({ amountPesewas: cash + momo, paymentType: "split", cashReceivedPesewas: cash, momoReceivedPesewas: momo, ...more });
const collect = (amountPesewas, method = "cash", more = {}) => ({ ...sale({ amountPesewas, payment_method: method }), type: "income", collectionType: "debt_collection", collectionId: "collect-1", ...more });

for (const [name, records, expected] of [
  ["no sales", [], mix(0, 0, 0)],
  ["cash", [sale({ amountPesewas: 1_200 }), sale({ amountPesewas: 300 })], mix(1_500, 0, 0)],
  ["MoMo", [sale({ amountPesewas: 700, paymentType: "momo" })], mix(0, 700, 0)],
  ["a split sale is its two parts", [split(600, 400)], mix(600, 400, 0)],
  ["credit, nothing paid", [credit(5_000)], mix(0, 0, 5_000)],
  ["credit, part paid in cash", [credit(5_000, 2_000)], mix(2_000, 0, 3_000)],
  ["credit, part paid by MoMo", [credit(5_000, 0, 1_500)], mix(0, 1_500, 3_500)],
  ["credit, part paid with both", [credit(5_000, 1_000, 500)], mix(1_000, 500, 3_500)],
  ["an installment add-on, with and without a payment", [credit(2_000, 500, 0, { type: "installment_addon" }), credit(800, 0, 0, { type: "installment_addon" })], mix(500, 0, 2_300)],
  ["old records with no amount per method", [
    { id: "old-1", type: "cash_sale", amountPesewas: 900, payment_method: "momo" },
    { id: "old-2", type: "credit_sale", amountPesewas: 400 },
    { id: "old-3", type: "installment_sale", amountPesewas: 1_000, installmentPaymentPesewas: 250, payment_method: "cash" }
  ], mix(250, 900, 1_150)]
]) {
  test(`the mix: ${name}`, () => assert.deepEqual(paymentMixOf(records), expected));
}

test("the mix: a Collect, the part paid at an Add to debt, the debt itself and spending are not sales", () => {
  const records = [
    credit(5_000, 2_000),
    collect(1_000), collect(700, "momo"),
    { id: "debt", type: "manual_debt", debtId: "d", amountPesewas: 900, createdAt: 1 },
    { id: "paid", type: "income", paymentKind: "paid_when_added", debtId: "d", amountPesewas: 300, payment_method: "cash", createdAt: 1 },
    { id: "spent", type: "expense", category: "transport", amountPesewas: 250, paidWith: "cash" }
  ];
  assert.deepEqual(paymentMixOf(records), mix(2_000, 0, 3_000));
  // Money in has them: 20.00 + 10.00 + 7.00 + 3.00.
  const money = salesMoneyOf(records);
  assert.deepEqual([money.sales, money.moneyIn], [5_000, 4_000]);
});

test("the mix: an undone sale is out of every row; an undone Collect changes nothing", () => {
  const undone = split(600, 400);
  const kept = sale({ amountPesewas: 250 });
  const undoCollect = { id: "undo-collect", type: "income_reversal", reversalOfCollectionId: "collect-1", amountPesewas: 1_000 };
  assert.deepEqual(paymentMixOf([undone, kept, saleReversal(undone), collect(1_000), undoCollect]), mix(250, 0, 0));
});

test("a sale that does not add up is left out of Sales and of the mix, and counted; one that was undone is not counted", () => {
  const saved = console.warn;
  const warned = [];
  console.warn = (line) => warned.push(line);
  try {
    const bad = split(600, 400, { amountPesewas: 1_500 });
    const badCredit = credit(5_000, 1_000, 0, { creditExtendedPesewas: 3_000 });
    const badUndone = split(10, 10, { amountPesewas: 50 });
    const badSpending = { id: "spent", type: "expense", category: "stock", amountPesewas: -5 };
    const money = salesMoneyOf([bad, badCredit, badUndone, saleReversal(badUndone), badSpending, sale({ amountPesewas: 250 }), credit(800)]);
    assert.deepEqual(money, { sales: 1_050, moneyIn: 250, mix: mix(250, 0, 800), uncountedSales: 2, uncountedPayments: 0 });
    assert.deepEqual(paymentMixOf([bad, badCredit, sale({ amountPesewas: 250 })]), mix(250, 0, 0), "also on its own");
    assert.equal(warned.length, 3, "each record is logged once");
  } finally {
    console.warn = saved;
  }
});

beforeEach(async () => {
  for (const table of [db.transactions, db.payments, db.debts, db.customers]) await table.clear();
});

test("records the app itself saved, over a day", async () => {
  const day = new Date(2026, 11, 10, 9).getTime();
  const next = (hours) => day + hours * 3_600_000;
  await recordCashSale({ amountPesewas: 1_000, attemptId: "cash", now: next(0) });
  await recordCashSale({ amountPesewas: 900, cashReceivedPesewas: 0, momoReceivedPesewas: 900, attemptId: "momo", now: next(1) });
  await recordCashSale({ amountPesewas: 700, cashReceivedPesewas: 500, momoReceivedPesewas: 200, attemptId: "split", now: next(2) });
  const undone = await recordCashSale({ amountPesewas: 4_000, attemptId: "undone", now: next(3) });
  await undoCashSale(undone.id, { from: "strip", now: next(3) + 1_000 });
  // 50.00 with 20.00 paid: 30.00 owed. Then 60.00 more on credit, nothing paid.
  const { debtId, customerId } = await recordCreditSale({ name: "Ama", amountPesewas: 5_000, initialPaymentPesewas: 2_000, attemptId: "credit", now: next(4) });
  await recordCreditSale({ customerId, name: "Ama", amountPesewas: 6_000, attemptId: "more", now: next(5) });
  await recordDebtCollection({ debtId, parts: [{ paymentMethod: "momo", amountPesewas: 1_100 }], attemptId: "collect", now: next(6) });
  await recordManualDebt({ name: "Kojo", amountPesewas: 800, initialPaymentPesewas: 300, attemptId: "added", now: next(7) });
  const records = await getFinancialTransactions({ start: day, end: next(12) });
  // Sales 10.00 + 9.00 + 7.00 + 50.00 + 60.00. Money in 10.00 + 9.00 + 7.00 + 20.00 + 11.00 + 3.00.
  assert.deepEqual(salesMoneyOf(records), { sales: 13_600, moneyIn: 6_000, mix: mix(3_500, 1_100, 9_000), uncountedSales: 0, uncountedPayments: 0 });
});

// A random shop, with the cash, MoMo and Owe its good sales add up to counted beside it.
function randomShop(seed) {
  const random = randomBelow(seed);
  const records = [];
  const expected = { cash: 0, momo: 0, owe: 0 };
  let bad = 0;
  const addSale = (record, cash, momo, owe) => {
    records.push(record);
    if (random(8) === 0) records.push(saleReversal(record));
    else {
      expected.cash += cash;
      expected.momo += momo;
      expected.owe += owe;
    }
  };
  const count = 40 + random(60);
  for (let number = 0; number < count; number += 1) {
    const [a, b, c] = [1 + random(90_000), 1 + random(90_000), 1 + random(90_000)];
    const type = random(2) ? "installment_sale" : "installment_addon";
    [
      () => addSale(sale({ amountPesewas: a }), a, 0, 0),
      () => addSale(sale({ amountPesewas: a, paymentType: "momo" }), 0, a, 0),
      () => addSale(split(a, b), a, b, 0),
      () => addSale(credit(a), 0, 0, a),
      () => addSale(credit(a + b, a, 0, { type }), a, 0, b),
      () => addSale(credit(a + b, 0, a, { type }), 0, a, b),
      () => addSale(credit(a + b + c, a, b, { type }), a, b, c),
      () => records.push(collect(a, random(2) ? "cash" : "momo", { collectionId: `collect-${number}` })),
      () => records.push({ id: `paid-${number}`, type: "income", paymentKind: "paid_when_added", debtId: `d-${number}`, amountPesewas: a, payment_method: "cash" }),
      () => records.push({ id: `spent-${number}`, type: "expense", category: "stock", amountPesewas: a, paidWith: "momo" }),
      () => { bad += 1; records.push(split(a, b, { amountPesewas: a + b + c })); }
    ][random(11)]();
  }
  return { records: shuffle(records, random), expected, bad };
}

test("30 random shops: Cash + MoMo + Owe = Total = the Sales of My money, exactly", () => {
  const saved = console.warn;
  console.warn = () => {};
  try {
    for (let seed = 1; seed <= 30; seed += 1) {
      const { records, expected, bad } = randomShop(seed);
      const money = salesMoneyOf(records);
      const { cash, momo, owe, total } = money.mix;
      assert.ok(total > 0, `shop ${seed} has sales`);
      assert.deepEqual({ cash, momo, owe }, expected, `shop ${seed}`);
      assert.equal(cash + momo + owe, total, `shop ${seed}: the rows are the total`);
      assert.equal(total, summarizeMyMoneyChecked(records).summary.sales, `shop ${seed}: the total is Sales`);
      assert.equal(money.sales, total, `shop ${seed}`);
      assert.deepEqual(paymentMixOf(records), money.mix, `shop ${seed}: from all the records too`);
      assert.equal(money.uncountedSales, bad, `shop ${seed}: what is left out`);
    }
  } finally {
    console.warn = saved;
  }
});
