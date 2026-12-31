import { db as defaultDb } from "../db/db.js";
import { appDb } from "../db/appDb.js";
import { HIDE_AMOUNTS_PREFERENCE } from "../db/preferences.js";
import { getShopRecord } from "../db/shops.js";
import { getFinancialTransactions, isSaleRecord, owedOverPeriod, splitCountableTransactions, summarizeFinancialTransactions, summarizePosMoney } from "../lib/money.js";
import { getOutstandingDebtPesewas } from "./money.js";
import { toMyMoneyPeriod } from "./myMoneyPeriod.js";
import { getSupplierBalances } from "../utils/suppliers.js";
import { getItemProfit } from "../lib/itemProfit.js";
import { estimatedProfitOf, noProfitYet } from "../lib/blendedProfit.js";
import { buildProfitDetails } from "./profitDetails.js";
import { biggestFirst, salesByDay, salesBySeller, spentByCategory, tieToFigure } from "./myMoneyBreakdowns.js";
import { currentActorId } from "../db/envelope.js";
import { isViewer } from "../sync/role.js";
import { SELLERS_KEY } from "../sync/sellerList.js";
import { posText as t } from "./i18n.js";

// Brief 3.11 / wiring screen 33: the numbers behind My money. All amounts are integer pesewas.

export const SHOW_PROFIT_PREFERENCE = "showEstimatedProfit";

const AVERAGE_WEEKS = 4;

function expenseAmountPesewas(transaction) {
  const amount = transaction.amountPesewas ?? transaction.total_amount;
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new RangeError(`Expense ${transaction.id ?? "(unknown)"} has an invalid pesewa amount.`);
  }
  return amount;
}

/**
 * Money in, Money spent (split into Stock and Other), Money left and the estimated profit for the
 * transactions of one period. Stock and Other come from the Spent money categories: a supplier
 * payment pays for stock bought earlier, so it is Stock. Profit is Sales − stock bought − other
 * costs, where a credit sale counts once, when it is sold, and stock bought counts the whole
 * purchase (paid or still owed). Money spent is cash out, so on a stock purchase made on credit the
 * two differ until the supplier is paid.
 */
export function summarizeMyMoney(transactions) {
  return summarizeMyMoneyChecked(transactions).summary;
}

/**
 * The same figures, and the records that were left out because their amounts do not match (see
 * splitCountableTransactions). A bad record never throws out of the screen: it is not counted, it is
 * logged with its id, and the caller says so.
 */
export function summarizeMyMoneyChecked(allTransactions) {
  const { countable: transactions, skipped } = splitCountableTransactions(allTransactions);
  // The one shared core (22, 24 and 33 read the same rows through it).
  const core = summarizeFinancialTransactions(transactions);
  const totals = summarizePosMoney(transactions);
  const isReversal = (transaction) => transaction.type === "income_reversal";
  const stockOut = summarizePosMoney(transactions.filter((transaction) => isReversal(transaction) ||
    transaction.type === "supplier_payment" ||
    (transaction.type === "expense" && transaction.category === "stock")));
  const otherOut = summarizePosMoney(transactions.filter((transaction) => isReversal(transaction) ||
    (transaction.type === "expense" && transaction.category !== "stock")));

  const reversedIds = new Set(transactions.filter(isReversal).map((transaction) => transaction.reversalOfTransactionId).filter(Boolean));
  let stockBought = 0;
  let otherCosts = 0;
  for (const transaction of transactions) {
    if (transaction.type !== "expense" || reversedIds.has(transaction.id)) continue;
    const amount = expenseAmountPesewas(transaction);
    if (transaction.category === "stock") stockBought += amount;
    else otherCosts += amount;
  }
  // money_rules.estimated_profit: minus what was Corrected in the period (a lowered debt will not be paid).
  const corrected = core.corrected;
  // Returns (2.5.0): what was refunded comes off it too, and no cost comes back (the stock is counted when it is bought).
  const { returned, refundsCash, refundsMomo } = core;
  const profit = totals.sales - stockBought - otherCosts - corrected - returned;
  // What you should have left (wiring 33): cash in minus cash spent, MoMo in minus MoMo spent, this
  // period only. With spending whose method was not recorded: cash + MoMo − that = Money left.
  const cashShouldHave = core.cashReceived - core.spentCash;
  const momoShouldHave = core.momoReceived - core.spentMomo;
  if (![stockBought, otherCosts, profit, cashShouldHave, momoShouldHave].every(Number.isSafeInteger)) {
    throw new RangeError("A My money total exceeds the safe integer range.");
  }
  return {
    summary: {
      moneyIn: totals.moneyIn,
      cashIn: totals.cashIn,
      momoIn: totals.momoIn,
      // Money in that came from customers paying what they owed (not a sale).
      collectedIn: core.debtPaymentsCollected,
      // The owed part of sales plus Added to debt: the Given on credit figure of 24.
      givenOnCredit: core.creditGiven,
      // Downward corrections made in the period (money_rules.corrected): not money, lowers the profit.
      corrected,
      // Returned: what came back, at what was paid for it. Refunds: the part of Money spent that was paid back for it.
      returned,
      refunds: refundsCash + refundsMomo,
      refundsCash,
      refundsMomo,
      moneySpent: totals.moneySpent,
      spentCash: core.spentCash,
      spentMomo: core.spentMomo,
      spentUnrecorded: core.spentUnrecorded,
      cashShouldHave,
      momoShouldHave,
      spentStock: stockOut.moneySpent,
      spentOther: otherOut.moneySpent,
      moneyLeft: totals.cashLeft,
      sales: totals.sales,
      stockBought,
      otherCosts,
      profit
    },
    countable: transactions,
    skipped
  };
}

// Wiring 33 WHERE THE MONEY WENT: Money spent per category with spending, biggest first, ties by
// category name; the Total is Money spent itself (tieToFigure). `name` is the category's label.
export function spendingBreakdown(countable, moneySpent) {
  const rows = biggestFirst(spentByCategory(countable).map((row) => ({ ...row, name: t(`expense.category.${row.category}`) })));
  return { rows, ...tieToFigure(rows, moneySpent, "Where the money went") };
}

// Exported for All shops (src/pos/combinedMoney.js): each shop's Profit card amount, the same rule.
// What the returns of the period take off the counted lines (itemProfit.js) comes off with Corrected.
export function withCorrections(itemProfit, corrected) {
  const off = corrected + (itemProfit.returns?.offCounted ?? 0);
  return off !== 0 ? { ...itemProfit, profitPesewas: itemProfit.profitPesewas - off } : itemProfit;
}

// Wiring 33 SOLD EACH DAY: Sales per local day of the period; the days add up to the Sales figure
// (tieToFigure: if they ever do not, the problem is logged and `matches` is false).
export function dailySalesBreakdown(countable, period, sales) {
  const days = salesByDay(countable, period);
  return { days, ...tieToFigure(days, sales, "Sold each day") };
}

export function buildMyMoneyReport({ currentTransactions, debts, allTransactions, suppliers, showProfit, averageProfitPesewas = null, period = null, products = [] }) {
  const { summary, countable, skipped: skippedNow } = summarizeMyMoneyChecked(currentTransactions);
  // What is left out of the figures shown (this period only).
  const skipped = skippedNow;
  const uncounted = {
    sales: skipped.filter((record) => isSaleRecord(record)).length,
    other: skipped.filter((record) => !isSaleRecord(record)).length
  };
  // Counted profit BEFORE Corrected: blendedProfit takes Corrected off itself.
  const countedProfit = showProfit !== false ? getItemProfit(countable, products) : null;
  return {
    summary,
    spending: spendingBreakdown(countable, summary.moneySpent),
    dailySales: period ? dailySalesBreakdown(countable, period, summary.sales) : null,
    // Wiring 33 SALES BY SELLER: Sales per seller id; the screen names the rows (sellerBreakdown).
    salesBySeller: salesBySeller(countable),
    uncounted,
    showProfit: showProfit !== false,
    // Wiring 33 PROFIT VIEW: profit from the cost saved on each sale line, with N of M lines counted.
    // The profit from costs is lowered by Corrected as well, so both profit views follow the one rule.
    // It reads the counted records, the same as the Sales figure, so a sale left out of Sales (its
    // amounts do not match) is left out of the profit too.
    itemProfit: countedProfit ? withCorrections(countedProfit, summary.corrected) : null,
    // rules_global.blended_profit: the Estimated profit card's { amount, method, coverage }; blended when
    // the counted lines cover at least half of the sales money, else the cash-based summary.profit.
    estimatedProfit: countedProfit ? estimatedProfitOf(summary, countedProfit) : null,
    // Wiring 33 PROFIT DETAILS: the rows behind N of M (the Settings switch hides them with the card).
    profitDetails: showProfit !== false ? buildProfitDetails(countable, { sales: summary.sales, corrected: summary.corrected, returned: countedProfit.returns?.offCounted, products }) : null,
    averageProfitPesewas,
    debtPesewas: getOutstandingDebtPesewas(debts),
    supplierBalancePesewas: getSupplierBalances(allTransactions, suppliers)
      .reduce((sum, supplier) => sum + supplier.balancePesewas, 0)
  };
}

/**
 * The average estimated profit of the four weeks before the current week, or null while there is
 * less than four weeks of data (the oldest record must be from the Monday of the first of those four
 * weeks, or older). A quiet week inside the span counts as zero.
 */
// The seller names this phone keeps for the sellers of a shared phone, as [userId, name]. Also read by the
// card Sales by seller of Customers and sellers.
export async function keptSellerNames(database = defaultDb) {
  const kept = await (async () => database.syncState?.get(SELLERS_KEY))().catch(() => null);
  return (Array.isArray(kept?.sellers) ? kept.sellers : [])
    .filter((seller) => typeof seller?.userId === "string" && typeof seller.name === "string" && seller.name.trim())
    .map((seller) => [seller.userId, seller.name]);
}

/**
 * Everything the My money screen shows for today, a week or a month, read from the database. `now` is a
 * parameter so the first week of a month, the year start and the days the clock changes can be tested.
 */
export async function loadMyMoneyReport({ period, now = new Date(), database = defaultDb }) {
  // M2a item 1: every figure reads the one period object {from, to, start, end} (local days).
  const periodObject = toMyMoneyPeriod(period, now);
  const current = { start: periodObject.start, end: periodObject.end };
  // rules_global.hide_amounts: the setting is read with the figures, so 33 never shows them before it is known.
  const [currentTransactions, debts, allTransactions, allPayments, suppliers, profitSetting, hideSetting, ownerId, sellerNames, products] = await Promise.all([
    getFinancialTransactions(current, database),
    database.debts.where("status").equals("unpaid").toArray(),
    database.transactions.toArray(),
    database.payments.toArray(),
    database.suppliers.toArray(),
    // A shop setting (1H-2): a field of the shop record.
    getShopRecord(database).then((shop) => ({ value: shop?.[SHOW_PROFIT_PREFERENCE] })),
    // A device setting (1G-1): the same for every shop.
    appDb.settings.get(HIDE_AMOUNTS_PREFERENCE),
    // Sales by seller: the person looking (the owner: You) and the names this phone keeps for the
    // sellers of a shared phone. Neither may stop the screen.
    currentActorId(database).catch(() => null),
    keptSellerNames(database),
    // Profit details: the items' names now, and whether Add cost can open each one.
    (async () => (database.products ? database.products.toArray() : []))().catch(() => [])
  ]);
  // Not for the owner who may only look: view_profit alone decides for him (rules_global.view_only_owner point 6).
  const showProfit = isViewer() || profitSetting?.value !== false;
  // The four-week average is for This week only, never for another week or a picked range.
  const averageProfitPesewas = showProfit && periodObject.kind === "week" ? await loadAverageWeeklyProfit(current, database) : null;
  const report = buildMyMoneyReport({ currentTransactions, debts, allTransactions, suppliers, showProfit, averageProfitPesewas, period: periodObject, products });
  const { countedLines } = report.itemProfit ?? {};
  const { stockBefore } = report.itemProfit ? await readStockBefore(current.start, report.itemProfit, database) : {};
  return {
    period: periodObject,
    ...report,
    noProfitYet: noProfitYet({ ...report.summary, countedLines, stockBefore }),
    // money_rules.period_identity: owedAtStart + givenOnCredit = collectedIn (Paid back) + corrected + returnedOffDebt
    // (Returned) + owedAtEnd.
    ...owedOverPeriod({ transactions: allTransactions, payments: allPayments }, current),
    hideAmounts: hideSetting?.value === true,
    ownerId: ownerId ?? null,
    sellerNames
  };
}

// No profit yet (blendedProfit.js): the stock bought in the four weeks before the period. It is read when the period has
// sale lines and none of them has a cost, and only then; else {}.
export async function readStockBefore(start, { countedLines, totalLines }, database = defaultDb) {
  if (totalLines === 0 || countedLines > 0) return {};
  const from = new Date(start);
  from.setDate(from.getDate() - 7 * AVERAGE_WEEKS);
  return { stockBefore: summarizeMyMoney(await getFinancialTransactions({ start: from.getTime(), end: start }, database)).stockBought };
}

export async function loadAverageWeeklyProfit(currentRange, database = defaultDb) {
  const oldest = await database.transactions.orderBy("createdAt").first();
  const oldestAt = oldest?.createdAt;
  if (!Number.isFinite(oldestAt)) return null;
  const weeks = [];
  let end = currentRange.start;
  for (let index = 0; index < AVERAGE_WEEKS; index += 1) {
    const start = new Date(end);
    start.setDate(start.getDate() - 7);
    weeks.push({ start: start.getTime(), end });
    end = start.getTime();
  }
  // Four weeks of data: the oldest record is from the first day (Monday) of the earliest of the four weeks, or older.
  const firstDayEnd = new Date(weeks[weeks.length - 1].start);
  firstDayEnd.setDate(firstDayEnd.getDate() + 1);
  if (oldestAt >= firstDayEnd.getTime()) return null;
  const profits = await Promise.all(weeks.map(async (range) => summarizeMyMoney(await getFinancialTransactions(range, database)).profit));
  const total = profits.reduce((sum, profit) => sum + profit, 0);
  return Math.round(total / AVERAGE_WEEKS);
}
