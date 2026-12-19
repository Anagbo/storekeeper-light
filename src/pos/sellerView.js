import { isSaleRecord, splitCountableTransactions, summarizePosMoney } from "../lib/money.js";
import { salesBySeller, sellerBreakdown, sellerIdOf } from "./myMoneyBreakdowns.js";

/**
 * rules_global.group_c point 3: Sales by seller with what was undone. `records` is what getFinancialTransactions
 * gives for the period. Sales count and amount are salesBySeller's. An undone sale is counted to the SALE's
 * seller, an undone payment to the original income record's seller, once for each collectionId: the reversal
 * stores who undid it, which is never counted. Both are of the sales and payments made in the period.
 * The names and rows are My money's (sellerBreakdown); a seller with nothing left but something undone keeps
 * a row. Records whose amounts do not match are left out and counted.
 */
export function sellerView(records, { ownerId = null, names = new Map(), you, anotherPerson, notRecorded }) {
  const { countable, skipped } = splitCountableTransactions(records, { warn: false });
  const reversed = new Set(countable.filter((record) => record.type === "income_reversal").map((record) => record.reversalOfTransactionId));

  const raw = new Map(salesBySeller(countable).map((row) => [row.sellerId, { ...row, undoneSales: 0, undonePayments: 0 }]));
  const rowOf = (record) => {
    const sellerId = sellerIdOf(record);
    if (!raw.has(sellerId)) raw.set(sellerId, { sellerId, pesewas: 0, count: 0, undoneSales: 0, undonePayments: 0 });
    return raw.get(sellerId);
  };
  const collections = new Set();
  for (const record of countable) {
    if (!reversed.has(record.id)) continue;
    if (isSaleRecord(record)) rowOf(record).undoneSales += 1;
    else if (record.type === "income") {
      const collection = record.collectionId ?? record.id;
      if (collections.has(collection)) continue;
      collections.add(collection);
      rowOf(record).undonePayments += 1;
    }
  }

  const { rows, nameCount } = sellerBreakdown([...raw.values()], {
    ownerId, names, you, anotherPerson, notRecorded, sales: summarizePosMoney(countable).sales
  });
  return {
    rows,
    nameCount,
    uncountedSales: skipped.filter((record) => isSaleRecord(record)).length,
    uncountedRecords: skipped.filter((record) => record.type === "income").length
  };
}
