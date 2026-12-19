import { splitCountableTransactions, summarizePosMoney } from "../lib/money.js";
import { posText as t } from "./i18n.js";
import { biggestFirst, spentByCategory } from "./myMoneyBreakdowns.js";

const SPENDING_TYPES = ["expense", "supplier_payment"];

// One period's records: Money spent as My money works it out, the same by category, and how many spending
// records were left out because their amounts do not match. warn: false, so no amount is logged.
function sideOf(records) {
  const { countable, skipped } = splitCountableTransactions(records, { warn: false });
  return {
    total: summarizePosMoney(countable).moneySpent,
    byCategory: new Map(spentByCategory(countable).map((row) => [row.category, row.pesewas])),
    uncounted: skipped.filter(({ type }) => SPENDING_TYPES.includes(type)).length
  };
}

/**
 * rules_global.group_c point 2: Money spent of a period beside that of the period before, by category.
 * `shownRecords` and `beforeRecords` are what getFinancialTransactions gives for each range. A row for every
 * category with spending on either side, the other side 0, biggest of this period first, ties by name.
 * Whole pesewas.
 */
export function spendingAgainst(shownRecords, beforeRecords) {
  const shown = sideOf(shownRecords);
  const before = sideOf(beforeRecords);
  const categories = new Set([...shown.byCategory.keys(), ...before.byCategory.keys()]);
  const rows = biggestFirst([...categories].map((category) => ({
    category,
    name: t(`expense.category.${category}`),
    pesewas: shown.byCategory.get(category) ?? 0,
    beforePesewas: before.byCategory.get(category) ?? 0
  })));
  return {
    rows: rows.map(({ category, name, pesewas, beforePesewas }) => ({ category, label: name, shownPesewas: pesewas, beforePesewas })),
    shownTotal: shown.total,
    beforeTotal: before.total,
    uncounted: shown.uncounted + before.uncounted
  };
}
