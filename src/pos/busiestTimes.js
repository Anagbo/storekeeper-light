import { getFinancialTransactions, isSaleRecord, splitCountableTransactions } from "../lib/money.js";
import { collectSaleReversals } from "../utils/derivedStock.js";
import { addDays, startOfDay } from "./myMoneyPeriod.js";

// rules_global.busiest_times points 2 and 3: how many sales a shop makes on each day of the week and in each
// hour, over the last 8 whole weeks before this one. All on the device's local calendar and clock.
const MAX_WEEKS = 8;
const MIN_WEEKS = 4;
const MIN_SALES = 50;
const WEEK_MS = 7 * 86_400_000;

const mondayOf = (date) => addDays(startOfDay(date), -((date.getDay() + 6) % 7));

// The sales that count: not undone, and their amounts add up (as My money). The number of sales, so a credit
// sale is one, when it is sold, and a payment made later is none.
function countedSales(records, options) {
  const sales = records.filter((record) => isSaleRecord(record) || record.type === "income_reversal");
  const undone = collectSaleReversals(sales.filter((record) => !isSaleRecord(record)));
  return splitCountableTransactions(sales, options).countable.filter((record) => isSaleRecord(record) && !undone.has(record.id));
}

// The longest the window can be: 8 Mondays to Sundays, ending where this week starts (end exclusive).
export function busiestWindow(now) {
  const end = mondayOf(new Date(now));
  return { start: addDays(end, -7 * MAX_WEEKS).getTime(), end: end.getTime() };
}

/**
 * transactions: the records of busiestWindow(now), with every income_reversal. soldBefore: whether the shop made
 * a sale before that window; when not, the window starts with the first whole week since its first sale, so every
 * weekday is in it the same number of times. Returns { weeks, sales, weekdays (7, Monday first), hours (24, from
 * 00:00), enough }; enough is false under 4 whole weeks or 50 sales. A day with no sale counts 0.
 */
export function busiestTimesOf({ transactions, soldBefore, now }) {
  const { start, end } = busiestWindow(now);
  const inWindow = countedSales(transactions).filter(({ createdAt }) => createdAt >= start && createdAt < end);
  let from = new Date(start);
  if (!soldBefore) {
    const first = new Date(inWindow.reduce((earliest, { createdAt }) => Math.min(earliest, createdAt), end));
    // A week whose Monday came before the first sale's day is not a whole week of selling.
    from = first.getDay() === 1 ? startOfDay(first) : addDays(mondayOf(first), 7);
  }
  const weekdays = Array(7).fill(0);
  const hours = Array(24).fill(0);
  let sales = 0;
  for (const { createdAt } of inWindow) {
    if (createdAt < from.getTime()) continue;
    const time = new Date(createdAt);
    weekdays[(time.getDay() + 6) % 7] += 1;
    hours[time.getHours()] += 1;
    sales += 1;
  }
  // Rounded: a week with a clock change is an hour longer or shorter.
  const weeks = Math.round((end - from.getTime()) / WEEK_MS);
  return { weeks, sales, weekdays, hours, enough: weeks >= MIN_WEEKS && sales >= MIN_SALES };
}

// Reads what busiestTimesOf needs: the window, and whether there is one sale before it (the newest is looked at
// first, so this stops at once in an older shop).
export async function loadBusiestTimes(database, now) {
  const window = busiestWindow(now);
  const transactions = await getFinancialTransactions(window, database);
  const reversals = transactions.filter((record) => record.type === "income_reversal");
  const before = await database.transactions.where("createdAt").below(window.start).reverse()
    .filter((record) => isSaleRecord(record) && countedSales([record, ...reversals], { warn: false }).length > 0)
    .first();
  return busiestTimesOf({ transactions, soldBefore: Boolean(before), now });
}
