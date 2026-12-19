import { isSaleRecord, splitCountableTransactions, summarizePosMoney } from "../lib/money.js";
import { biggestFirst } from "./myMoneyBreakdowns.js";

/**
 * rules_global.group_c point 4: the customers who paid the most in the period. `records` is what
 * getFinancialTransactions gives for it; `names` is a Map of customer id to name, for the customers on this
 * phone. A customer is found by id only, so two with one name are two rows.
 * pesewas is Money in (the shared summary) of the customer's own records: the cash and MoMo parts of their
 * credit sales and their payments, less what was undone. The part not paid is not in it, and spending (a refund)
 * never lowers it. lastVisitAt is the latest of those sales and payments, so it is within the period.
 * Nobody with nothing paid is listed, and no customer who is not on this phone. A row has no phone number.
 * Records of customers whose amounts do not match are left out and counted.
 */
export function bestCustomers(records, names) {
  const ofCustomers = records.filter((record) => record.customerId || record.type === "income_reversal");
  const { countable, skipped } = splitCountableTransactions(ofCustomers, { warn: false });
  const reversals = countable.filter((record) => record.type === "income_reversal");
  const undone = new Set(reversals.map((record) => record.reversalOfTransactionId).filter(Boolean));
  const undoneCollections = new Set(reversals.map((record) => record.reversalOfCollectionId).filter(Boolean));

  const groups = new Map();
  for (const record of countable) {
    if (record.type === "income_reversal" || undone.has(record.id) || undoneCollections.has(record.collectionId)) continue;
    if (!names.has(record.customerId)) continue;
    if (!groups.has(record.customerId)) groups.set(record.customerId, []);
    groups.get(record.customerId).push(record);
  }

  const rows = [];
  for (const [customerId, own] of groups) {
    const pesewas = summarizePosMoney(own).moneyIn;
    if (pesewas <= 0) continue;
    const lastVisitAt = own.reduce((latest, record) => (isSaleRecord(record) || isPayment(record) ? Math.max(latest, record.createdAt) : latest), 0);
    rows.push({ customerId, name: names.get(customerId), pesewas, lastVisitAt });
  }
  return {
    rows: biggestFirst(rows),
    uncountedSales: skipped.filter((record) => isSaleRecord(record)).length,
    uncountedRecords: skipped.filter((record) => isPayment(record)).length
  };
}

// debt_payment: the kind older records have.
function isPayment(record) {
  return record.type === "income" || record.type === "debt_payment";
}
