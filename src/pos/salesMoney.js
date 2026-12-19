import { isSaleRecord, splitCountableTransactions, summarizeFinancialTransactions } from "../lib/money.js";
import { summarizeMyMoneyChecked } from "./myMoneyReport.js";

/**
 * rules_global.analysis_5_6 point 4: the sales among these records by how they were paid, from the one
 * shared summary My money reads. Only the sales (and the undos, which take a sale out) go in, so a payment
 * made later, a Collect and the part paid at an Add to debt never do: they are Money in, not sales. A split
 * sale is its cash part and its MoMo part. owe is the part not paid when it was sold. A record that does
 * not add up is left out, as in Sales. Whole pesewas; cash + momo + owe = total = Sales.
 */
export function paymentMixOf(transactions) {
  const sales = transactions.filter((record) => isSaleRecord(record) || record.type === "income_reversal");
  const { countable } = splitCountableTransactions(sales, { warn: false });
  const { cashReceived, momoReceived, newCreditExtended, totalSales } = summarizeFinancialTransactions(countable);
  return { cash: cashReceived, momo: momoReceived, owe: newCreditExtended, total: totalSales };
}

// What the two money cards of What sells need of one period's records: the Sales and Money in of My money,
// the mix, and how many sales and how many payments of debts (a Collect, or the part paid at an Add to debt) were
// left out because their amounts do not match. Spending and debts are in neither figure, so they are not told.
const PAYMENT_TYPES = ["income", "debt_payment"];
export function salesMoneyOf(transactions) {
  const { summary, countable, skipped } = summarizeMyMoneyChecked(transactions);
  return {
    sales: summary.sales,
    moneyIn: summary.moneyIn,
    mix: paymentMixOf(countable),
    uncountedSales: skipped.filter(isSaleRecord).length,
    uncountedPayments: skipped.filter(({ type }) => PAYMENT_TYPES.includes(type)).length
  };
}
