import { estimatedProfitByDay, estimatedProfitOf, noProfitYet } from "../lib/blendedProfit.js";
import { formatWeekdayShort } from "../lib/formatDate.js";
import { getItemProfit } from "../lib/itemProfit.js";
import { isSaleRecord } from "../lib/money.js";
import { salesBySeller } from "../pos/myMoneyBreakdowns.js";
import { summarizeMyMoneyChecked } from "../pos/myMoneyReport.js";
import { addDays, localDayKey, parseLocalDay } from "../pos/myMoneyPeriod.js";
import { paymentMixOf } from "../pos/salesMoney.js";
import { fileNames, isReversal, undosIn } from "./records.js";
import { safeText } from "./safeText.js";
import { columnsOf } from "./tableSheet.js";

// The Daily summary report (docs/handoff/export-standard.md): one row per shop per day of a period. Pure: no
// database, no clock, no can(). Every figure comes from the functions the screens use, given one day's records:
// Sales, Cash, MoMo and Given on credit as What sells (paymentMixOf), Debts paid, Money spent and Profit counted on
// as My money. Estimated profit is the one of the shop's whole period, divided over the days (estimatedProfitByDay):
// they add up to My money's. Amounts are whole pesewas.

// The table as tableSheet.js draws it; the note of a column is for Read me.
export const DAILY_TABLE = Object.freeze({
  name: "Daily summary",
  rowsAre: "one row per shop per day",
  about: "One row per shop per day.",
  frozen: 3,
  columns: Object.freeze([
    { key: "date", heading: "Date", type: "date" },
    { key: "day", heading: "Day", type: "day", csv: false },
    { key: "shop", heading: "Shop", type: "shop" },
    { key: "sales", heading: "Sales", type: "money", total: true, sumOf: ["cash", "momo", "credit"], note: "Cash + MoMo + Given on credit." },
    { key: "cash", heading: "Cash", type: "money", total: true },
    { key: "momo", heading: "MoMo", type: "money", total: true },
    { key: "credit", heading: "Given on credit", type: "money", total: true },
    { key: "debtsPaid", heading: "Debts paid", type: "money", total: true, note: "Money collected from customers that day for older debts. Not part of Sales." },
    { key: "returned", heading: "Returned", type: "money", total: true },
    { key: "spent", heading: "Money spent", type: "money", total: true },
    { key: "profit", heading: "Estimated profit", type: "money", total: true, profit: true, scale: true, emptyCell: true, note: "A good guess, not exact. The days add up to Estimated profit on My money for the same days." },
    { key: "countedOn", heading: "Profit counted on", type: "share", profit: true, flagBelow: 0.7 },
    { key: "salesCount", heading: "Number of sales", type: "count", total: true },
    { key: "currency", heading: "Currency", type: "code" }
  ].map(Object.freeze))
});

export const dailyColumns = ({ profit, day = true }) => columnsOf(DAILY_TABLE, { profit, csv: !day });

function daysOf({ from, to }) {
  const days = [];
  for (let date = parseLocalDay(from); date && localDayKey(date) <= to; date = addDays(date, 1)) days.push(localDayKey(date));
  return days;
}

// The records of each day (by the local date they were made), each day with the undos of its own records.
function recordsByDay(records) {
  const undosOf = undosIn(records);
  const days = new Map();
  for (const record of records) {
    if (isReversal(record)) continue;
    const day = localDayKey(new Date(record.createdAt));
    if (!days.has(day)) days.set(day, new Set());
    const group = days.get(day);
    group.add(record);
    for (const undo of undosOf(record)) group.add(undo);
  }
  return days;
}

const NOTHING = Object.freeze({ sales: 0, cash: 0, momo: 0, credit: 0, debtsPaid: 0, returned: 0, spent: 0, profit: 0, countedOn: null, salesCount: 0 });
// The rows of a shop with No profit yet over the period (noProfitYet in blendedProfit.js, as its card on My money): the
// Estimated profit is empty (emptyCell: not even the dash), and the total passes over it.
const NO_PROFIT = Object.freeze({ profit: null });

function moneyOf(records, products) {
  const { summary } = summarizeMyMoneyChecked(records);
  return { records, summary, itemProfit: getItemProfit(records, products) };
}

// profit: the day's part of the period's Estimated profit (estimatedProfitByDay).
function figuresOf({ records, summary, itemProfit }, profit) {
  const mix = paymentMixOf(records);
  const { coverage } = estimatedProfitOf(summary, itemProfit);
  return {
    sales: summary.sales,
    cash: mix.cash,
    momo: mix.momo,
    credit: mix.owe,
    debtsPaid: summary.collectedIn,
    returned: summary.returned,
    spent: summary.moneySpent,
    profit,
    // The part of the day's own sales that has a cost: a fraction, null on a day with no sales.
    countedOn: coverage === null ? null : Math.min(1, coverage),
    salesCount: salesBySeller(records).reduce((sum, seller) => sum + seller.count, 0)
  };
}

/**
 * shops: [{ name, currency, transactions, products }], the records of the period with every undo, as
 * getFinancialTransactions gives them. period: { from, to } ("yyyy-mm-dd", the local days). profit: may the person
 * see profit (can("view_profit")); without it the rows have no profit in them.
 * A shop's stockBefore (readStockBefore): with it a shop with No profit yet has empty profit cells.
 * leftOut: [{ name, why }], shops of the person that are not in the file, with the reason in words.
 * Returns the report { table, from, to, profit, shops: [name in the file], leftOut, uncounted, rows }: every day in
 * order, and in it every shop. uncounted: { sales, other }, how many records are left out because their amounts do not match.
 */
export function dailySummary({ shops, period, profit = false, leftOut = [] }) {
  const names = fileNames(shops);
  const days = daysOf(period);
  const uncounted = { sales: 0, other: 0 };
  const perShop = shops.map(({ transactions, products = [], stockBefore }) => {
    // Over the whole period first, so a record that cannot be counted is left out (and logged) once, as on the screen.
    const { summary, countable, skipped } = summarizeMyMoneyChecked(transactions);
    for (const record of skipped) uncounted[isSaleRecord(record) ? "sales" : "other"] += 1;
    const { countedLines } = getItemProfit(countable, products);
    const without = profit && noProfitYet({ ...summary, countedLines, stockBefore }) ? NO_PROFIT : null;
    const byDay = recordsByDay(countable);
    const busy = days.filter((day) => byDay.has(day));
    const money = busy.map((day) => moneyOf([...byDay.get(day)], products));
    const profits = estimatedProfitByDay(money);
    const figures = new Map(busy.map((day, index) => [day, figuresOf(money[index], profits[index])]));
    return days.map((day) => ({ ...(figures.get(day) ?? NOTHING), ...without }));
  });
  const rows = days.flatMap((date, at) => shops.map(({ currency }, index) => {
    const { profit: estimated, countedOn, ...figures } = perShop[index][at];
    return { date, day: formatWeekdayShort(date), shop: names[index], ...figures, ...(profit && { profit: estimated, countedOn }), currency };
  }));
  return { table: DAILY_TABLE, from: period.from, to: period.to, profit, shops: names, leftOut: leftOut.map(({ name, why }) => ({ name: safeText(name), why })), uncounted, rows };
}
