import { summarizeFinancialTransactions } from "../lib/money.js";
import { posText as t } from "../pos/i18n.js";
import { spentCategoryOf } from "../pos/myMoneyBreakdowns.js";
import { CURRENCY_COLUMN, fileNames, nameCell, personOf, RECORD_COLUMNS, recordRows, textCell } from "./records.js";

// The table Money spent (Customers and sellers, and My money with All shops): one row per spending or payment to a
// supplier. The money is Money spent and its Cash and MoMo of the shared summary, given one record at a time, so the
// rows add up to Money spent in the Daily summary. What is still owed to a supplier is not money spent.

export const MONEY_SPENT_TABLE = Object.freeze({
  name: "Money spent",
  rowsAre: "one row per spending",
  about: "One row per spending or payment to a supplier, oldest first. Stock you have not paid for yet is not in it.",
  frozen: 4,
  columns: Object.freeze([
    ...RECORD_COLUMNS,
    { key: "category", heading: "Category", type: "text" },
    { key: "supplier", heading: "Supplier", type: "text" },
    { key: "note", heading: "Note", type: "text" },
    { key: "cash", heading: "Cash", type: "money", total: true, note: "Cash and MoMo are both empty when the record does not say how it was paid." },
    { key: "momo", heading: "MoMo", type: "money", total: true },
    { key: "spent", heading: "Money spent", type: "money", total: true, note: "What was paid. It adds up to Money spent on My money for the same days." },
    { key: "enteredBy", heading: "Entered by", type: "text" },
    CURRENCY_COLUMN
  ])
});

const isSpending = ({ type }) => type === "expense" || type === "supplier_payment";

// shops: see records.js. period: { from, to }. Returns the report. uncounted: records left out because their amounts do
// not match.
export function moneySpentReport({ shops, period }) {
  const { rows, skipped } = recordRows({
    shops,
    period,
    wanted: isSpending,
    rowsOf(record, { undos, shop, start }) {
      const { expenses, spentCash, spentMomo, spentUnrecorded } = summarizeFinancialTransactions([record, ...undos]);
      // An undone one, or stock taken on credit with nothing paid.
      if (expenses <= 0) return [];
      const recorded = spentUnrecorded === 0;
      return [{
        ...start,
        category: t(`expense.category.${spentCategoryOf(record)}`),
        supplier: nameCell(shop.suppliers?.get(record.supplierId)),
        note: textCell(record.note),
        cash: recorded ? spentCash : null,
        momo: recorded ? spentMomo : null,
        spent: expenses,
        enteredBy: personOf(record, shop.sellers)
      }];
    }
  });
  return { table: MONEY_SPENT_TABLE, from: period.from, to: period.to, profit: false, shops: fileNames(shops), leftOut: [], uncounted: { sales: 0, other: skipped.length }, rows };
}
