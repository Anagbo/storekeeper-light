// M2a (wiring 33 MY MONEY 2): breakdowns of figures already on My money. Each one is worked out from
// the same counted records as the figure it splits, through the same summary (summarizePosMoney), so a
// reversal, a split sale or a part payment counts in a row exactly as it counts in the figure. The rows
// must add up to that figure; if they ever do not, the screen shows the figure and the problem is logged
// (tieToFigure), never a wrong Total.
import { summarizePosMoney } from "../lib/money.js";
import { SUPPLIER_CATEGORIES } from "../utils/suppliers.js";

const isReversal = (record) => record.type === "income_reversal";

// The Money spent category of a record: the real list from the code (SUPPLIER_CATEGORIES). A supplier
// payment pays for stock, so it is Stock; spending with no category, or one not on the list, is Other.
export function spentCategoryOf(record) {
  if (record.type === "supplier_payment") return "stock";
  const category = String(record.category ?? "").trim().toLowerCase();
  return SUPPLIER_CATEGORIES.includes(category) ? category : "other";
}

// Money spent per category, for the categories with spending (above zero). Each category's amount is
// Money spent of its own records with every reversal, so an undone payment is taken off where it was.
export function spentByCategory(transactions) {
  const reversals = transactions.filter(isReversal);
  const groups = new Map();
  for (const record of transactions) {
    if (record.type !== "expense" && record.type !== "supplier_payment") continue;
    const category = spentCategoryOf(record);
    if (!groups.has(category)) groups.set(category, []);
    groups.get(category).push(record);
  }
  return SUPPLIER_CATEGORIES
    .filter((category) => groups.has(category))
    .map((category) => ({ category, pesewas: summarizePosMoney([...groups.get(category), ...reversals]).moneySpent }))
    .filter((row) => row.pesewas > 0);
}

// Biggest first, ties by name (rows have `name` and `pesewas`).
export function biggestFirst(rows) {
  return [...rows].sort((a, b) => b.pesewas - a.pesewas || a.name.localeCompare(b.name));
}

// The Total of a breakdown is the figure it splits. When the rows do not add up to it, the problem is
// logged and the figure is still the Total; `matches` says whether they did.
export function tieToFigure(rows, figure, what) {
  const sum = rows.reduce((total, row) => total + row.pesewas, 0);
  const matches = sum === figure;
  if (!matches) console.error(`My money: the ${what} rows add up to ${sum} pesewas, not ${figure}. The ${what} figure is shown as the Total.`);
  return { total: figure, matches };
}
