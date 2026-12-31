import { countedReturns, isReturnRecord, returnsOffDebts } from "./returnsCounted.js";

// Data model 1D (target-data-model.md section 5): what a person owes is derived from events. Every
// record that changes it carries signedAmountPesewas: plus increases what they owe (a credit sale's Owe
// part, Add to debt), minus decreases it (a debt payment row). A reversal is a new record with the
// opposite sign and `reversalOf`; a correction is a delta with `intendedBalancePesewas`. Records are
// never edited, so summing all of them (a reversed record and its reversal cancel out) is the balance.
//
// Which records carry it: transactions of a credit sale (sale, credit_sale, installment_sale,
// installment_addon with paymentType credit), manual_debt, debt_adjustment and income_reversal; and the
// debt payment rows in payments. Not: a cash sale, the income transaction of a payment (its payment
// rows carry the amount, one per debt), and the payment rows of money paid at a credit sale (the sale
// carries only its Owe part).

export function hasSignedAmount(record) {
  return Number.isSafeInteger(record?.signedAmountPesewas);
}

function add(total, amount) {
  const sum = total + amount;
  if (!Number.isSafeInteger(sum)) throw new RangeError("The customer debt exceeds the supported amount.");
  return sum;
}

// One person's records (their transactions and payments) → their balance, each debt's balance and the
// money paid against each debt (debt payments minus undone ones; the plan card and the plan total).
// A return (2.5.0) comes off last, only what counts of it (returnsCounted.js) and never more than is owed, so it
// never takes a balance below zero. transactions must hold the undos of the person's returns too: they name no
// person (personTransactions, src/db/debtCache.js).
export function deriveBalances({ transactions = [], payments = [] }) {
  let totalPesewas = 0;
  const byDebt = new Map();
  const paidByDebt = new Map();
  const visit = (record, fromPayments) => {
    if (!hasSignedAmount(record) || isReturnRecord(record)) return;
    const amount = record.signedAmountPesewas;
    totalPesewas = add(totalPesewas, amount);
    if (!record.debtId) return;
    byDebt.set(record.debtId, add(byDebt.get(record.debtId) ?? 0, amount));
    const paid = fromPayments ? -amount : record.type === "income_reversal" ? -amount : 0;
    if (paid !== 0) paidByDebt.set(record.debtId, add(paidByDebt.get(record.debtId) ?? 0, paid));
  };
  for (const record of transactions) visit(record, false);
  for (const record of payments) visit(record, true);
  for (const [debtId, off] of returnsOffDebts(countedReturns(transactions), byDebt)) {
    totalPesewas -= off;
    byDebt.set(debtId, (byDebt.get(debtId) ?? 0) - off);
  }
  return { totalPesewas, byDebt, paidByDebt };
}
