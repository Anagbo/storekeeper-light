import assert from "node:assert/strict";
import { test } from "node:test";
import { owedByAge } from "../src/pos/owedByAge.js";
import { returnRecord, returnUndoRecord } from "../src/pos/returns/returnRecord.js";
import {
  canUndoReturn, hasLiveReturn, lineRefund, owedOnSale, planReturn, RETURN_REFUSAL, returnedBefore, undoReturnRefusal
} from "../src/pos/returns/returnRules.js";
import { payment, product, productIdFor, sale, saleLine, saleReversal } from "./helpers/builders.js";

// Returns (2.5.0): the rules of a new return and its undo (docs/handoff/returns-design.md R3 to R5, S1).
const BREAD = productIdFor(1);
const RICE = productIdFor(2);
const DAY = 86_400_000;
const NOON = new Date(2026, 11, 10, 12).getTime();
const OWNER = { owner: true, mayReturn: true, mayUndo: true };
const KOFI = { owner: false, mayReturn: true, mayUndo: false };
const SETTINGS = { returnsSalespersonsAllowed: true, returnsDays: 14 };
const products = [product({ id: BREAD }), product({ id: RICE, name: "Rice", deletedAt: null })];

const sixBreads = (overrides = {}) => sale({
  amountPesewas: 7200, createdAt: NOON, items: [saleLine({ quantity: 6, unitPricePesewas: 1200 }, { saved: true })], ...overrides
});
const onCredit = (overrides = {}) => {
  const amount = overrides.owed ?? 7200;
  const { owed: _owed, ...rest } = overrides;
  return sixBreads({ paymentType: "credit", customerId: "ama", debtId: "debt", creditExtendedPesewas: amount, signedAmountPesewas: amount, ...rest });
};
const paid = (amountPesewas, at = NOON + 1) => payment({ customerId: "ama", debtId: "debt", amountPesewas, signedAmountPesewas: -amountPesewas, createdAt: at });
const two = [{ lineIndex: 0, quantityMilli: 2000, destination: "shelf" }];
const plan = (sold, { transactions = [], payments = [], ...rest } = {}) => planReturn({
  sale: sold, lines: two, method: "cash", now: NOON + DAY, who: OWNER, settings: SETTINGS, products,
  records: { transactions: [sold, ...transactions], payments }, ...rest
});
let made = 0;
const saved = (sold, planned, at = NOON + 2) => ({ id: `return-${String(made += 1).padStart(4, "0")}`, ...returnRecord({ sale: sold, ...planned, now: at }) });
const undoOf = (returned) => ({ id: `undo-${returned.id}`, ...returnUndoRecord({ returned, now: returned.createdAt + 1 }) });

test("refund: the parts of a line add up to exactly what was paid for it", () => {
  const rice = { unitPricePesewas: 333, quantityMilli: 1500, total_amount: 500 };
  const parts = [0, 500, 1000].map((before) => lineRefund(rice, before, 500));
  assert.deepEqual(parts, [167, 166, 167]);
  assert.equal(parts.reduce((sum, part) => sum + part), 500);
  assert.equal(lineRefund({ unitPricePesewas: 1200, quantityMilli: 6000, total_amount: 7200 }, 0, 2000), 2400);
  assert.equal(lineRefund({ unitPricePesewas: 1200, quantityMilli: 6000 }, 0, 6000), 7200, "a line saved without its total");
  assert.equal(lineRefund({ total_amount: 900 }, 0, 1000), 900, "a line without a quantity is one piece");
  const large = { quantityMilli: 1_000_000_000, total_amount: 900_000_000_000_000 };
  assert.equal(lineRefund(large, 1, 999_999_998) + lineRefund(large, 0, 1) + lineRefund(large, 999_999_999, 1), large.total_amount, "no float");
});

test("returned before: by line, without what was undone or refused", () => {
  const sold = sixBreads();
  const first = saved(sold, plan(sold));
  const second = saved(sold, plan(sold, { transactions: [first] }));
  const of = (...records) => returnedBefore(sold, { transactions: [sold, ...records] }).get(0) ?? 0;
  assert.equal(of(first, second), 4000);
  assert.equal(of(first, second, undoOf(first)), 2000);
  assert.equal(of(first, { ...second, refused: true }), 2000);
});

test("owed on a sale: payments clear the oldest sale of the debt first; corrections and forgiven amounts too", () => {
  const old = onCredit({ createdAt: NOON - 5 * DAY });
  const recent = onCredit();
  const owedOn = (transactions, payments) => [old, recent].map((one) => owedOnSale(one, { transactions: [old, recent, ...transactions], payments }));
  assert.deepEqual(owedOn([], []), [7200, 7200]);
  assert.deepEqual(owedOn([], [paid(5000)]), [2200, 7200]);
  assert.deepEqual(owedOn([], [paid(9000)]), [0, 5400]);
  const forgiven = { id: "f", type: "debt_adjustment", customerId: "ama", debtId: "debt", signedAmountPesewas: -3000, deltaPesewas: -3000, createdAt: NOON + 3 };
  assert.deepEqual(owedOn([forgiven], [paid(5000)]), [0, 6400]);
  // Taken on an earlier day than it was saved: older, as on Who owes you.
  const before = onCredit({ createdAt: NOON + 9, takenOn: "2026-11-01" });
  assert.equal(owedOnSale(before, { transactions: [old, before], payments: [paid(7200)] }), 0);
  assert.equal(owedOnSale(sixBreads(), { transactions: [], payments: [] }), 0, "a cash sale owes nothing");
  assert.equal(owedOnSale(recent, { transactions: [recent, onCredit({ debtId: "another", createdAt: NOON - DAY })], payments: [paid(1000)] }), 6200, "another debt is another list");
});

test("owed on a sale: a return comes off its own sale, and the sales add up to the debt as Who owes you has it", () => {
  const old = onCredit({ createdAt: NOON - 5 * DAY });
  const recent = onCredit();
  const sales = [old, recent];
  const payments = [paid(5000)];
  const back = saved(recent, planReturn({ sale: recent, lines: two, now: NOON, who: OWNER, settings: SETTINGS, products, records: { transactions: sales, payments } }));
  assert.equal(back.offDebtPesewas, 2400);
  const records = { transactions: [...sales, back], payments };
  assert.deepEqual(sales.map((one) => owedOnSale(one, records)), [2200, 4800]);
  const { bands } = owedByAge([{ id: "debt", customerId: "ama", name: "Ama", pesewas: 7000 }], sales, NOON);
  assert.equal(bands.reduce((sum, { pesewas }) => sum + pesewas, 0), 7000);
});

test("plan: the debt first, only the rest is paid back", () => {
  const sold = onCredit({ owed: 1700, cashReceivedPesewas: 5500 });
  assert.deepEqual(plan(sold), {
    ok: true, refundPesewas: 2400, offDebtPesewas: 1700, paidBackPesewas: 700, paidBackMethod: "cash",
    lines: [{ lineIndex: 0, productId: BREAD, quantityMilli: 2000, refundPesewas: 2400, destination: "shelf" }]
  });
  assert.deepEqual(returnRecord({ sale: sold, ...plan(sold) }).signedAmountPesewas, -1700);
  const all = plan(onCredit(), { method: null });
  assert.deepEqual([all.offDebtPesewas, all.paidBackPesewas, all.paidBackMethod], [2400, 0, null], "nothing to pay back, no method asked");
  assert.deepEqual([plan(sixBreads()).offDebtPesewas, plan(sixBreads(), { method: "momo" }).paidBackMethod], [0, "momo"]);
});

test("plan: never more than was sold less what came back; an undone return gives its pieces back", () => {
  const sold = sixBreads();
  const four = saved(sold, plan(sold, { lines: [{ ...two[0], quantityMilli: 4000 }] }));
  const three = [{ ...two[0], quantityMilli: 3000 }];
  assert.deepEqual(plan(sold, { transactions: [four], lines: three }), { ok: false, reason: RETURN_REFUSAL.tooMany, lineIndex: 0 });
  assert.equal(plan(sold, { transactions: [four] }).ok, true);
  assert.equal(plan(sold, { transactions: [four, undoOf(four)], lines: three }).ok, true);
  assert.equal(plan(sold, { lines: [two[0], { ...two[0], quantityMilli: 5000 }] }).reason, RETURN_REFUSAL.tooMany, "the same line twice counts together");
  const all = saved(sold, plan(sold, { lines: [{ ...two[0], quantityMilli: 6000 }] }));
  assert.equal(plan(sold, { transactions: [all] }).reason, RETURN_REFUSAL.allReturned);
});

test("plan: what cannot be returned, and why", () => {
  const sold = sixBreads();
  assert.equal(plan(sold, { transactions: [saleReversal(sold)] }).reason, RETURN_REFUSAL.saleUndone);
  assert.equal(plan(sale({ items: [] })).reason, RETURN_REFUSAL.noLines, "typed on the keypad only");
  assert.equal(plan({ ...sold, type: "expense" }).reason, RETURN_REFUSAL.notASale);
  assert.deepEqual(plan(sold, { products: [product({ id: BREAD, deletedAt: NOON })] }), { ok: false, reason: RETURN_REFUSAL.itemDeleted, lineIndex: 0 });
  assert.equal(plan(sold, { lines: [] }).reason, RETURN_REFUSAL.nothingChosen);
  assert.equal(plan(sold, { lines: [{ ...two[0], quantityMilli: 0 }] }).reason, RETURN_REFUSAL.nothingChosen);
  assert.equal(plan(sold, { lines: [{ ...two[0], lineIndex: 4 }] }).reason, RETURN_REFUSAL.nothingChosen);
  assert.equal(plan(sold, { lines: [{ ...two[0], destination: "bin" }] }).reason, RETURN_REFUSAL.noDestination);
  assert.equal(plan(sold, { method: null }).reason, RETURN_REFUSAL.noMethod);
});

test("plan: a line without an item is money only", () => {
  const sold = sale({ amountPesewas: 900, items: [{ name: "Other amount", productId: null, quantityMilli: 1000, unit: "piece", total_amount: 900 }] });
  const planned = plan(sold, { lines: [{ lineIndex: 0, quantityMilli: 1000 }], products: [] });
  assert.deepEqual(planned.lines, [{ lineIndex: 0, productId: null, quantityMilli: 1000, refundPesewas: 900 }]);
});

test("plan: a salesperson only while the shop allows it, and only so many days; the owner always", () => {
  const sold = sixBreads();
  const off = { ...SETTINGS, returnsSalespersonsAllowed: false };
  assert.equal(plan(sold, { who: KOFI }).ok, true);
  assert.equal(plan(sold, { who: KOFI, settings: off }).reason, RETURN_REFUSAL.notAllowed);
  assert.equal(plan(sold, { settings: off }).ok, true);
  assert.equal(plan(sold, { who: { ...KOFI, mayReturn: false } }).reason, RETURN_REFUSAL.notAllowed);
  assert.equal(plan(sold, { who: KOFI, now: NOON + 14 * DAY }).ok, true, "to the last moment of the 14th day");
  assert.equal(plan(sold, { who: KOFI, now: NOON + 14 * DAY + 1 }).reason, RETURN_REFUSAL.tooOld);
  assert.equal(plan(sold, { now: NOON + 400 * DAY }).ok, true);
});

test("undo of a return: the owner, and the newest one that stands", () => {
  const sold = sixBreads();
  const first = saved(sold, plan(sold), NOON + 2);
  const second = saved(sold, plan(sold, { transactions: [first] }), NOON + 4);
  const can = (returned, who, ...transactions) => canUndoReturn({ returned, who, records: { transactions: [sold, ...transactions] } });
  assert.equal(can(first, OWNER, first), true);
  assert.equal(can(first, KOFI, first), false);
  assert.equal(can(first, OWNER, first, second), false);
  assert.equal(undoReturnRefusal({ returned: first, who: OWNER, records: { transactions: [sold, first, second] } }), RETURN_REFUSAL.notNewest);
  assert.equal(can(second, OWNER, first, second), true);
  assert.equal(can(first, OWNER, first, second, undoOf(second)), true, "the later one was undone");
  assert.equal(can(first, OWNER, first, undoOf(first)), false, "not twice");
});

test("undo of the sale: not while a return of it stands", () => {
  const sold = sixBreads();
  const returned = saved(sold, plan(sold));
  assert.equal(hasLiveReturn(sold.id, { transactions: [sold] }), false);
  assert.equal(hasLiveReturn(sold.id, { transactions: [sold, returned] }), true);
  assert.equal(hasLiveReturn(sold.id, { transactions: [sold, returned, undoOf(returned)] }), false);
  assert.equal(hasLiveReturn(sold.id, { transactions: [sold, { ...returned, refused: true }] }), false);
});
