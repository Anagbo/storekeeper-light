// M2a (wiring 33 MY MONEY 2): breakdowns of figures already on My money. Each one is worked out from
// the same counted records as the figure it splits, through the same summary (summarizePosMoney), so a
// reversal, a split sale or a part payment counts in a row exactly as it counts in the figure. The rows
// must add up to that figure; if they ever do not, the screen shows the figure and the problem is logged
// (tieToFigure), never a wrong Total.
import { isCountedReturn, isSaleRecord, summarizePosMoney } from "../lib/money.js";
import { SUPPLIER_CATEGORIES } from "../utils/suppliers.js";
import { localDayKey, parseLocalDay } from "./myMoneyPeriod.js";

const isReversal = (record) => record.type === "income_reversal";

// The Money spent category of a record: the real list from the code (SUPPLIER_CATEGORIES). A supplier
// payment pays for stock, so it is Stock; spending with no category, or one not on the list, is Other.
// Refunds (REFUNDS) is what was paid back for returned goods; the category Refund is what the owner wrote down as spent.
export const REFUNDS = "refunds";
export const isSpending = (record) => record.type === "expense" || record.type === "supplier_payment" || isCountedReturn(record);
export function spentCategoryOf(record) {
  if (isCountedReturn(record)) return REFUNDS;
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
    if (!isSpending(record)) continue;
    const category = spentCategoryOf(record);
    if (!groups.has(category)) groups.set(category, []);
    groups.get(category).push(record);
  }
  return [...SUPPLIER_CATEGORIES, REFUNDS]
    .filter((category) => groups.has(category))
    .map((category) => ({ category, pesewas: summarizePosMoney([...groups.get(category), ...reversals]).moneySpent }))
    .filter((row) => row.pesewas > 0);
}

// Who sold a sale: the shared phone's seller (soldBy), else the account that saved it (a staff account
// or the owner, actorId), else nobody recorded (an old sale): null.
export function sellerIdOf(record) {
  return record.soldBy || record.actorId || null;
}

// Sales per seller (wiring 33 SALES BY SELLER): the Sales figure of each seller's own sale records with
// every reversal (a credit sale counts whole, when it is sold; a split sale once), and how many sales.
export function salesBySeller(transactions) {
  const reversals = transactions.filter(isReversal);
  const groups = new Map();
  for (const record of transactions) {
    if (!isSaleRecord(record)) continue;
    const sellerId = sellerIdOf(record);
    if (!groups.has(sellerId)) groups.set(sellerId, []);
    groups.get(sellerId).push(record);
  }
  return [...groups].map(([sellerId, records]) => ({
    sellerId,
    pesewas: summarizePosMoney([...records, ...reversals]).sales,
    count: records.filter((record) => summarizePosMoney([record, ...reversals]).sales > 0).length
  })).filter((row) => row.pesewas > 0);
}

// Sales per local day (wiring 33 SOLD EACH DAY): one entry {day: "yyyy-mm-dd", pesewas} for every day
// of the period, a day with no sales at 0. Each day's figure is the Sales figure of that day's own sale
// records (by the local date of createdAt) with every reversal, so a credit sale counts whole on the
// day it is sold and a split sale once. The days add up to the Sales figure of the period.
export function salesByDay(transactions, period) {
  const reversals = transactions.filter(isReversal);
  const groups = new Map();
  for (const record of transactions) {
    if (!isSaleRecord(record)) continue;
    const day = localDayKey(new Date(record.createdAt));
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day).push(record);
  }
  const days = [];
  for (let date = parseLocalDay(period.from); date && localDayKey(date) <= period.to; date.setDate(date.getDate() + 1)) {
    const day = localDayKey(date);
    days.push({ day, pesewas: groups.has(day) ? summarizePosMoney([...groups.get(day), ...reversals]).sales : 0 });
  }
  return days;
}

// The one rule for the name of a seller id: the owner (`you`), the name `names` has for them, an id whose name this phone
// does not have (`anotherPerson`), and nobody recorded (`notRecorded`). group: null for the first two.
export function sellerNameOf(sellerId, { ownerId = null, names = new Map(), you, anotherPerson, notRecorded }) {
  if (!sellerId) return { name: notRecorded, group: "not-recorded" };
  const name = sellerId === ownerId ? you : String(names.get(sellerId) ?? "").trim();
  return name ? { name, group: null } : { name: anotherPerson, group: "another-person" };
}

/**
 * The rows the screen shows: the owner's own sales as You (`you`), each other seller under the name
 * `names` has for them, biggest first, ties by name; then sales with a seller id whose name this phone
 * does not have on a row `anotherPerson`; last, sales with no seller at all (old sales) on a row
 * `notRecorded`. Those two rows only when above zero. The Total is the Sales figure (tieToFigure).
 * `nameCount` is how many names have sales (Another person counts; Name not recorded never does), so
 * the section is drawn only when it is 2 or more.
 */
export function sellerBreakdown(raw, { ownerId = null, names = new Map(), sales, you, anotherPerson, notRecorded }) {
  const named = [];
  const another = { sellerId: null, group: "another-person", name: anotherPerson, pesewas: 0, count: 0 };
  const unrecorded = { sellerId: null, group: "not-recorded", name: notRecorded, pesewas: 0, count: 0, notRecorded: true };
  for (const row of raw) {
    const { name, group } = sellerNameOf(row.sellerId, { ownerId, names, you, anotherPerson, notRecorded });
    if (!group) {
      named.push({ ...row, name });
      continue;
    }
    const into = row.sellerId ? another : unrecorded;
    into.pesewas += row.pesewas;
    into.count += row.count;
    // Only the rows of Customers and sellers have these (sellerView.js).
    for (const key of ["undoneSales", "undonePayments"]) if (row[key]) into[key] = (into[key] ?? 0) + row[key];
  }
  const rows = [...biggestFirst(named), ...[another, unrecorded].filter((row) => row.pesewas > 0 || row.undoneSales || row.undonePayments)];
  return { rows, nameCount: rows.filter((row) => !row.notRecorded).length, ...tieToFigure(rows, sales, "Sales by seller") };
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
