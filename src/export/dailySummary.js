import { estimatedProfitByDay, estimatedProfitOf } from "../lib/blendedProfit.js";
import { formatWeekdayShort } from "../lib/formatDate.js";
import { getItemProfit } from "../lib/itemProfit.js";
import { salesBySeller } from "../pos/myMoneyBreakdowns.js";
import { summarizeMyMoneyChecked } from "../pos/myMoneyReport.js";
import { addDays, localDayKey, parseLocalDay } from "../pos/myMoneyPeriod.js";
import { paymentMixOf } from "../pos/salesMoney.js";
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
    { key: "spent", heading: "Money spent", type: "money", total: true },
    { key: "profit", heading: "Estimated profit", type: "money", total: true, profit: true, scale: true, note: "A good guess, not exact. The days add up to Estimated profit on My money for the same days." },
    { key: "countedOn", heading: "Profit counted on", type: "share", profit: true, flagBelow: 0.7 },
    { key: "salesCount", heading: "Number of sales", type: "count", total: true },
    { key: "currency", heading: "Currency", type: "code" }
  ].map(Object.freeze))
});

export const dailyColumns = ({ profit, day = true }) => columnsOf(DAILY_TABLE, { profit, csv: !day });

const isReversal = (record) => record.type === "income_reversal";

function daysOf({ from, to }) {
  const days = [];
  for (let date = parseLocalDay(from); date && localDayKey(date) <= to; date = addDays(date, 1)) days.push(localDayKey(date));
  return days;
}

// The records of each day (by the local date they were made), each day with the undos of its own records: an undo
// may be made on a later day, or after the period.
function recordsByDay(records) {
  const undos = new Map();
  const addUndo = (target, record) => {
    if (target) undos.set(target, [...(undos.get(target) ?? []), record]);
  };
  for (const record of records.filter(isReversal)) {
    addUndo(record.reversalOfTransactionId, record);
    addUndo(record.reversalOfCollectionId, record);
  }
  const days = new Map();
  for (const record of records) {
    if (isReversal(record)) continue;
    const day = localDayKey(new Date(record.createdAt));
    if (!days.has(day)) days.set(day, new Set());
    const group = days.get(day);
    group.add(record);
    for (const target of [record.id, record.collectionId]) for (const undo of undos.get(target) ?? []) group.add(undo);
  }
  return days;
}

const NOTHING = Object.freeze({ sales: 0, cash: 0, momo: 0, credit: 0, debtsPaid: 0, spent: 0, profit: 0, countedOn: null, salesCount: 0 });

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
    spent: summary.moneySpent,
    profit,
    // The part of the day's own sales that has a cost: a fraction, null on a day with no sales.
    countedOn: coverage === null ? null : Math.min(1, coverage),
    salesCount: salesBySeller(records).reduce((sum, seller) => sum + seller.count, 0)
  };
}

// The names as they are in the file: safe in a spreadsheet, and no two the same. The By shop sheet adds up by name
// (and does not tell capitals apart), so a second "My shop" is "My shop (2)".
function fileNames(shops) {
  const taken = new Set();
  return shops.map(({ name }) => {
    const base = safeText(name);
    let label = base;
    for (let number = 2; taken.has(label.toLowerCase()); number += 1) label = `${base} (${number})`;
    taken.add(label.toLowerCase());
    return label;
  });
}

/**
 * shops: [{ name, currency, transactions, products }], the records of the period with every undo, as
 * getFinancialTransactions gives them. period: { from, to } ("yyyy-mm-dd", the local days). profit: may the person
 * see profit (can("view_profit")); without it the rows have no profit in them.
 * leftOut: [{ name, why }], shops of the person that are not in the file, with the reason in words.
 * Returns the report { table, from, to, profit, shops: [name in the file], leftOut, rows }: every day in order, and in it
 * every shop.
 */
export function dailySummary({ shops, period, profit = false, leftOut = [] }) {
  const names = fileNames(shops);
  const days = daysOf(period);
  const perShop = shops.map(({ transactions, products = [] }) => {
    // Over the whole period first, so a record that cannot be counted is left out (and logged) once, as on the screen.
    const byDay = recordsByDay(summarizeMyMoneyChecked(transactions).countable);
    const busy = days.filter((day) => byDay.has(day));
    const money = busy.map((day) => moneyOf([...byDay.get(day)], products));
    const profits = estimatedProfitByDay(money);
    const figures = new Map(busy.map((day, index) => [day, figuresOf(money[index], profits[index])]));
    return days.map((day) => figures.get(day) ?? NOTHING);
  });
  const rows = days.flatMap((date, at) => shops.map(({ currency }, index) => {
    const { profit: estimated, countedOn, ...figures } = perShop[index][at];
    return { date, day: formatWeekdayShort(date), shop: names[index], ...figures, ...(profit && { profit: estimated, countedOn }), currency };
  }));
  return { table: DAILY_TABLE, from: period.from, to: period.to, profit, shops: names, leftOut: leftOut.map(({ name, why }) => ({ name: safeText(name), why })), rows };
}
