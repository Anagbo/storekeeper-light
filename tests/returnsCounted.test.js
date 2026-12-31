import assert from "node:assert/strict";
import { test } from "node:test";
import { returnRecord, returnUndoRecord } from "../src/pos/returns/returnRecord.js";
import { summarizeMyMoney } from "../src/pos/myMoneyReport.js";
import { createPosTransactionRows } from "../src/pos/transactionFeed.js";
import { deriveBalances } from "../src/utils/derivedBalances.js";
import { deriveOnHand } from "../src/utils/derivedStock.js";
import { owedAtPesewas, splitCountableTransactions, summarizeFinancialTransactions } from "../src/utils/financials.js";
import { countedReturns, liveReturnsBySale } from "../src/utils/returnsCounted.js";
import { payment, productIdFor, sale, saleLine, saleReversal, stockEvent } from "./helpers/builders.js";

// Returns (2.5.0): what a return does to stock and debt, and that a return as it is stored changes no money figure: only
// one the period loader has read with its sale counts (tests/returnsFigures.test.js).
const BREAD = productIdFor(1);
const NOON = 1_796_000_000_000;

// Six pieces of bread at 12.00: 72.00.
const sixBreads = (overrides = {}) => sale({
  amountPesewas: 7200, createdAt: NOON, items: [saleLine({ quantity: 6, unitPricePesewas: 1200 }, { saved: true })], ...overrides
});
const onCredit = (overrides = {}) => sixBreads({
  paymentType: "credit", customerId: "ama", debtId: "debt", creditExtendedPesewas: 7200, signedAmountPesewas: 7200, ...overrides
});
let made = 0;
function giveBack(sold, { quantity = 2, destination = "shelf", offDebt = 0, at = 1, ...line } = {}) {
  const refundPesewas = quantity * 1200;
  made += 1;
  return {
    id: `return-${String(made).padStart(4, "0")}`,
    ...returnRecord({
      sale: sold, offDebtPesewas: offDebt, paidBackPesewas: refundPesewas - offDebt, paidBackMethod: "cash", now: NOON + at,
      lines: [{ lineIndex: 0, productId: BREAD, quantityMilli: quantity * 1000, refundPesewas, destination, ...line }]
    })
  };
}
const undoOf = (returned) => ({ id: `undo-${returned.id}`, ...returnUndoRecord({ returned, now: returned.createdAt + 1 }) });
const breadLeft = (...transactions) => deriveOnHand({ productIds: [BREAD], stockEvents: [stockEvent({ quantity: 10 })], transactions }).get(BREAD);
const owed = (...transactions) => deriveBalances({ transactions });

test("stock: the shelf gives the goods back, damaged changes nothing, an undone return counts for nothing", () => {
  const sold = sixBreads();
  assert.equal(breadLeft(sold), 4000);
  const shelf = giveBack(sold);
  assert.equal(breadLeft(sold, shelf), 6000);
  assert.equal(breadLeft(shelf, sold), 6000, "whatever order they are read in");
  assert.equal(breadLeft(sold, giveBack(sold, { destination: "damaged" })), 4000);
  assert.equal(breadLeft(sold, shelf, undoOf(shelf)), 4000);
});

test("stock: a line without an item changes nothing; a return of a sale that is undone or not here gives nothing back", () => {
  const other = sale({ createdAt: NOON, items: [saleLine({ quantity: 1 }, { saved: true }), { name: "Other amount", productId: null, quantityMilli: 1000, unit: "piece", total_amount: 1200 }] });
  assert.equal(breadLeft(other, giveBack(other, { quantity: 1, lineIndex: 1, productId: null })), 9000);
  const sold = sixBreads();
  const returned = giveBack(sold);
  assert.equal(breadLeft(sold, returned, saleReversal(sold)), 10_000, "never twice");
  assert.equal(breadLeft(returned), 10_000);
});

test("two phones returned the same pieces: only what is left to return counts, in time order then id", () => {
  const sold = onCredit();
  const first = giveBack(sold, { quantity: 4, offDebt: 4800, at: 1 });
  const second = giveBack(sold, { quantity: 4, offDebt: 4800, at: 2 });
  const third = giveBack(sold, { quantity: 1, offDebt: 1200, at: 3 });
  for (const order of [[first, second, third], [third, second, first]]) {
    assert.equal(breadLeft(sold, ...order), 10_000, "six pieces, never nine");
    assert.equal(owed(sold, ...order).totalPesewas, 0);
    assert.deepEqual(countedReturns([sold, ...order]).map(({ record, refundPesewas, offDebtPesewas }) => [record.id, refundPesewas, offDebtPesewas]),
      [[first.id, 4800, 4800], [second.id, 2400, 2400], [third.id, 0, 0]]);
  }
  const twin = { ...second, id: "a", createdAt: first.createdAt };
  assert.equal(countedReturns([sold, first, twin])[0].record.id, "a", "the same moment: the smaller id first");
  assert.equal(breadLeft(sold, first, undoOf(first), second), 8000, "an undone one leaves its pieces to the next");
});

test("two phones: the money that was paid back stays reachable, all of it", () => {
  const sold = sixBreads();
  const first = giveBack(sold, { quantity: 6, at: 1 });
  const second = giveBack(sold, { quantity: 6, at: 2 });
  const live = liveReturnsBySale([sold, first, second]).get(sold.id);
  assert.equal(live.reduce((sum, { paidBackPesewas }) => sum + paidBackPesewas, 0), 14_400);
  assert.deepEqual(countedReturns([sold, first, second]).map(({ record, refundPesewas }) => [record.paidBackPesewas, refundPesewas]), [[7200, 7200], [7200, 0]]);
});

test("a refused return is left out of stock, debt and money paid back; a refused undo leaves the return standing", () => {
  const sold = onCredit();
  const returned = giveBack(sold, { offDebt: 2400 });
  const refused = { ...returned, refused: true };
  assert.equal(breadLeft(sold, refused), 4000);
  assert.equal(owed(sold, refused).totalPesewas, 7200);
  assert.equal(owedAtPesewas({ transactions: [sold, refused] }, NOON + 10), 7200);
  assert.equal(liveReturnsBySale([sold, refused]).size, 0);
  assert.equal(breadLeft(sold, returned, { ...undoOf(returned), refused: true }), 6000);
});

test("debt: a return comes off its debt, and is cut to what is owed", () => {
  const sold = onCredit();
  const returned = giveBack(sold, { offDebt: 2400 });
  const balance = owed(sold, returned);
  assert.deepEqual([balance.totalPesewas, balance.byDebt.get("debt"), balance.paidByDebt.size], [4800, 4800, 0], "not a payment");
  assert.equal(owed(sold, returned, undoOf(returned)).totalPesewas, 7200);
  // Another phone took 60.00 meanwhile: 12.00 was left, so 24.00 off it is 12.00 here.
  const paid = payment({ customerId: "ama", debtId: "debt", amountPesewas: 6000, signedAmountPesewas: -6000, createdAt: NOON + 5 });
  const cut = deriveBalances({ transactions: [sold, returned], payments: [paid] });
  assert.deepEqual([cut.totalPesewas, cut.byDebt.get("debt")], [0, 0]);
  assert.equal(owedAtPesewas({ transactions: [sold, returned], payments: [paid] }, NOON + 10), 0);
  assert.equal(owedAtPesewas({ transactions: [sold, returned], payments: [paid] }, NOON + 3), 4800, "before the payment");
  assert.deepEqual([...owed(returned).byDebt], [], "its sale is not here yet");
});

test("money, profit and the rows of today: a kind this app does not count is passed over without a word", (t) => {
  const warned = t.mock.method(console, "warn", () => {});
  const sold = sixBreads({ items: [saleLine({ quantity: 6, unitPricePesewas: 1200, cost: 900 }, { saved: true })] });
  const returned = giveBack(sold);
  const later = [returned, undoOf(returned), { id: "x", type: "a_kind_of_2030", createdAt: NOON + 9 }, { id: "y", type: "a_kind_of_2031", amountPesewas: -5, createdAt: NOON + 9 }];
  assert.deepEqual(summarizeFinancialTransactions([sold, ...later]), summarizeFinancialTransactions([sold]));
  assert.deepEqual(splitCountableTransactions([sold, ...later]), { countable: [sold], skipped: [] });
  assert.deepEqual(summarizeMyMoney([sold, ...later]), summarizeMyMoney([sold]));
  assert.deepEqual(createPosTransactionRows([sold, ...later]).map(({ id }) => id), [sold.id]);
  assert.equal(breadLeft(sold, ...later.slice(2)), 4000);
  assert.equal(owed(onCredit(), ...later.slice(2)).totalPesewas, 7200);
  assert.equal(warned.mock.callCount(), 0);
});
