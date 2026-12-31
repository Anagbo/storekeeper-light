import { db as defaultDb } from "../db/db.js";
import { countedReturns, isReturnRecord, RETURN, RETURN_UNDO, returnsOffDebts } from "./returnsCounted.js";

function startOfDay(date) {
  const day = new Date(date);
  day.setHours(0, 0, 0, 0);
  return day;
}

/**
 * Return an inclusive-start, exclusive-end range for a reporting period.
 * The week starts on Monday and all boundaries use the device's local time.
 */
export function getFinancialDateRange(period, customStart, customEnd, now = new Date()) {
  if (period === "day") {
    const start = startOfDay(now);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    return { start: start.getTime(), end: end.getTime() };
  }

  if (period === "week") {
    const start = startOfDay(now);
    const daysSinceMonday = (start.getDay() + 6) % 7;
    start.setDate(start.getDate() - daysSinceMonday);
    const end = new Date(start);
    end.setDate(end.getDate() + 7);
    return { start: start.getTime(), end: end.getTime() };
  }

  if (period === "month") {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    return { start: start.getTime(), end: end.getTime() };
  }

  if (period !== "custom" || !customStart || !customEnd) return null;
  const startDate = new Date(`${customStart}T00:00:00`);
  const endDate = new Date(`${customEnd}T00:00:00`);
  if (!Number.isFinite(startDate.getTime()) || !Number.isFinite(endDate.getTime()) || startDate > endDate) {
    return null;
  }
  endDate.setDate(endDate.getDate() + 1);
  return { start: startDate.getTime(), end: endDate.getTime() };
}

export function getPreviousFinancialDateRange(period, now = new Date()) {
  const current = getFinancialDateRange(period, "", "", now);
  if (!current) throw new TypeError("Choose a day, week, or month reporting period.");
  if (period === "month") {
    const previousStart = new Date(current.start);
    previousStart.setMonth(previousStart.getMonth() - 1);
    return { start: previousStart.getTime(), end: current.start };
  }
  const duration = current.end - current.start;
  return { start: current.start - duration, end: current.start };
}

function amountInPesewas(transaction) {
  const amount = transaction.amountPesewas ?? transaction.total_amount;
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new RangeError(`Transaction ${transaction.id ?? "(unknown)"} has an invalid pesewa amount.`);
  }
  return amount;
}

// money_rules (6 Dec 2026). The kind stored on the income record of the part paid at the time of an
// Add to debt: Money in, but not Paid back (it is the paid part of the debt added, like a sale's paid part).
export const PAID_WHEN_ADDED = "paid_when_added";

const addedKey = (transaction) => `${transaction.debtId}|${transaction.createdAt}`;

// The income records that are the part paid at the time of an Add to debt. Stored kind first; a record
// written before the kind existed is an income with no collection, saved with the manual_debt of the same
// debt at the same time (recordManualDebt has always written them together).
export function paidWhenAddedIds(transactions) {
  const added = new Set(transactions.filter((record) => record.type === "manual_debt" && record.debtId).map(addedKey));
  return new Set(transactions.filter((record) => record.type === "income" && (
    record.paymentKind === PAID_WHEN_ADDED ||
    (!record.paymentKind && !record.collectionId && !record.collectionType && record.debtId && added.has(addedKey(record)))
  )).map((record) => record.id));
}

// Paid back (money_rules.paid_back): a debt payment, recognised by its record kind (debt_payment) or its
// stored collection type (debt_collection), never by the note. The part paid at the time of an Add to
// debt is not one. Only a record written before the stored type (an income with no collectionType and no
// paymentKind) falls back to the note it was saved with.
export function isDebtPaymentRecord(transaction, paidWhenAdded = new Set()) {
  if (transaction.type === "debt_payment") return true;
  if (transaction.type !== "income" || paidWhenAdded.has(transaction.id) || transaction.paymentKind === PAID_WHEN_ADDED) return false;
  if (transaction.collectionType === "debt_collection") return true;
  if (transaction.collectionType || transaction.paymentKind) return false;
  return Boolean(transaction.note?.startsWith("Debt payment"));
}

// Corrected (money_rules.corrected): how much a correction lowered what is owed, any reason. There is no
// upward correction (correctDebtBalance refuses one: "Use Add to debt instead"). Older events give it as
// previous − new. An Undo of a payment is not a correction.
export function correctionLoweredPesewas(transaction) {
  if (transaction.type !== "debt_adjustment") return 0;
  const delta = Number.isSafeInteger(transaction.deltaPesewas)
    ? transaction.deltaPesewas
    : Number.isSafeInteger(transaction.previousBalancePesewas) && Number.isSafeInteger(transaction.newBalancePesewas)
      ? transaction.newBalancePesewas - transaction.previousBalancePesewas
      : 0;
  return delta < 0 ? -delta : 0;
}

// For each Add to debt (by debt and time), the part paid at the time that was not undone.
export function paidWhenAddedByEvent(transactions, paidWhenAdded = paidWhenAddedIds(transactions)) {
  const reversed = new Set(transactions.filter((record) => record.type === "income_reversal").map((record) => record.reversalOfTransactionId).filter(Boolean));
  const paid = new Map();
  for (const record of transactions) {
    if (!paidWhenAdded.has(record.id) || reversed.has(record.id)) continue;
    paid.set(addedKey(record), (paid.get(addedKey(record)) ?? 0) + amountInPesewas(record));
  }
  return paid;
}

// Given on credit for one Add to debt: the amount added minus the part paid at the time.
export function addedToDebtGivenPesewas(transaction, paidByEvent) {
  const added = optionalAmount(transaction.creditExtendedPesewas, amountInPesewas(transaction), "Added to debt");
  return Math.max(0, added - (paidByEvent.get(addedKey(transaction)) ?? 0));
}

function isCreditSale(transaction) {
  return transaction.type === "credit_sale" ||
    (transaction.type === "sale" && transaction.paymentType === "credit");
}

function isDirectCashSale(transaction) {
  return transaction.type === "cash_sale" ||
    (transaction.type === "sale" && transaction.paymentType !== "credit");
}

function getPaymentMethod(transaction) {
  const method = transaction.payment_method ?? transaction.paymentType;
  return method === "momo" || method === "telecel_cash" ? "momo" : "cash";
}

// Wiring 33 "Money spent by method": the paidWith stored on 44/45/46. Spending saved before that
// existed has none and is counted as not recorded (never guessed from payment_method, which was
// always "cash" on spending). spentCash + spentMomo + spentUnrecorded = expenses.
function spentField(transaction) {
  if (transaction.paidWith === "cash") return "spentCash";
  if (transaction.paidWith === "momo") return "spentMomo";
  return "spentUnrecorded";
}

function addTotal(totals, field, amount) {
  const value = totals[field] + amount;
  if (!Number.isSafeInteger(value)) throw new RangeError(`The ${field} total exceeds the safe integer range.`);
  totals[field] = value;
}

function optionalAmount(value, fallback, description) {
  const amount = value ?? fallback;
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new RangeError(`${description} must be a non-negative integer number of pesewas.`);
  }
  return amount;
}

export function getDebtBalancePesewas(debt) {
  const amount = debt.amountPesewas;
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new RangeError(`Debt ${debt.id ?? "(unknown)"} has an invalid pesewa balance.`);
  }
  return amount;
}

export function getOutstandingDebtPesewas(debts) {
  return debts.reduce((sum, debt) => {
    if (debt.status !== "unpaid") return sum;
    const amount = getDebtBalancePesewas(debt);
    const next = sum + amount;
    if (!Number.isSafeInteger(next)) throw new RangeError("Outstanding debt total exceeds the safe integer range.");
    return next;
  }, 0);
}

const SALE_TYPES = new Set(["sale", "cash_sale", "credit_sale", "installment_sale", "installment_addon"]);

// The kinds the totals count. Any other is passed over before its amount is looked at: a kind of a later app, which must
// never make a report say it could not count a record, and a return as it is stored. What counts of a return is known only
// with its sale and the returns before it, so only one that the period loader read counts (isCountedReturn).
// An income_reversal counts only by what it names.
const MONEY_TYPES = new Set([...SALE_TYPES, "income", "debt_payment", "expense", "supplier_payment", "manual_debt", "debt_adjustment"]);
export const isCountedReturn = ({ type, counted }) => type === RETURN && Boolean(counted);
const hasMoney = (record) => MONEY_TYPES.has(record.type) || isCountedReturn(record);
export const isKnownKind = (record) => hasMoney(record) || record.type === "income_reversal";

function validateSaleParts(amount, cashReceived, creditExtended, description) {
  const total = cashReceived + creditExtended;
  if (!Number.isSafeInteger(total) || total !== amount) {
    throw new RangeError(`${description} cash and credit parts do not match the recorded sale amount.`);
  }
}

/**
 * Aggregate app transaction records into cash-based and accrued report totals.
 * All returned amounts are integer pesewas.
 * Accrued profit is modeled as cash profit plus new credit extended in-period.
 */
export function summarizeFinancialTransactions(transactions) {
  const reversedTransactionIds = new Set(
    transactions
      .filter((transaction) => transaction.type === "income_reversal")
      .map((transaction) => transaction.reversalOfTransactionId)
      .filter(Boolean)
  );
  const reversedCollectionIds = new Set(
    transactions
      .filter((transaction) => transaction.type === "income_reversal")
      .map((transaction) => transaction.reversalOfCollectionId)
      .filter(Boolean)
  );
  const totals = {
    directCashSales: 0,
    debtPaymentsCollected: 0,
    cashInflow: 0,
    cashReceived: 0,
    momoReceived: 0,
    expenses: 0,
    spentCash: 0,
    spentMomo: 0,
    spentUnrecorded: 0,
    totalSales: 0,
    realCashProfit: 0,
    newCreditExtended: 0,
    manualDebtAdded: 0,
    manualDebtGiven: 0,
    paidWhenAdded: 0,
    creditGiven: 0,
    paidBack: 0,
    corrected: 0,
    returned: 0,
    refundsCash: 0,
    refundsMomo: 0,
    accruedProfit: 0
  };
  const paidWhenAdded = paidWhenAddedIds(transactions);
  const paidByEvent = paidWhenAddedByEvent(transactions, paidWhenAdded);

  for (const transaction of transactions) {
    if (
      reversedTransactionIds.has(transaction.id) ||
      reversedCollectionIds.has(transaction.collectionId) ||
      !hasMoney(transaction)
    ) continue;
    const amount = amountInPesewas(transaction);
    if (transaction.type === RETURN) {
      // Returns (2.5.0): Sales stay as sold. Returned is what the goods that came back were sold for; only what was paid
      // back is money out (Refunds, inside Money spent). What came off a debt is not.
      const paidBack = optionalAmount(transaction.paidBackPesewas, 0, "Paid back");
      const method = transaction.paidBackMethod === "momo" ? "Momo" : "Cash";
      addTotal(totals, "returned", transaction.counted.refundPesewas);
      addTotal(totals, `refunds${method}`, paidBack);
      addTotal(totals, `spent${method}`, paidBack);
      addTotal(totals, "expenses", paidBack);
    }
    else if (transaction.type === "expense") {
      const paid = optionalAmount(transaction.paidAmountPesewas, amount, "Expense payment");
      addTotal(totals, "expenses", paid);
      addTotal(totals, spentField(transaction), paid);
    }
    else if (transaction.type === "supplier_payment") {
      addTotal(totals, "expenses", amount);
      addTotal(totals, spentField(transaction), amount);
    }
    else if (transaction.type === "debt_adjustment") {
      addTotal(totals, "corrected", correctionLoweredPesewas(transaction));
    }
    else if (transaction.type === "manual_debt") {
      // "Added to debt": credit given with no sale. Not profit, so it stays out of newCreditExtended.
      // Given on credit is only the part not paid at the time (money_rules.given_on_credit).
      addTotal(totals, "manualDebtAdded", optionalAmount(transaction.creditExtendedPesewas, amount, "Added to debt"));
      addTotal(totals, "manualDebtGiven", addedToDebtGivenPesewas(transaction, paidByEvent));
    }
    else if (paidWhenAdded.has(transaction.id)) {
      // The part paid at the time of an Add to debt: Money in like a sale's paid part, not Paid back.
      addTotal(totals, "paidWhenAdded", amount);
      addTotal(totals, getPaymentMethod(transaction) === "momo" ? "momoReceived" : "cashReceived", amount);
    }
    else if (isDebtPaymentRecord(transaction, paidWhenAdded)) {
      addTotal(totals, "debtPaymentsCollected", amount);
      addTotal(totals, getPaymentMethod(transaction) === "momo" ? "momoReceived" : "cashReceived", amount);
    }
    else if (transaction.type === "installment_sale" || transaction.type === "installment_addon") {
      const legacyPayment = optionalAmount(transaction.installmentPaymentPesewas, 0, "Installment payment");
      const legacyIsMomo = transaction.payment_method === "momo" || transaction.payment_method === "telecel_cash";
      const cashReceived = optionalAmount(
        transaction.cashReceivedPesewas,
        legacyIsMomo ? 0 : legacyPayment,
        "Installment cash payment"
      );
      const momoReceived = optionalAmount(
        transaction.momoReceivedPesewas,
        legacyIsMomo ? legacyPayment : 0,
        "Installment MoMo payment"
      );
      const salePayment = cashReceived + momoReceived;
      if (!Number.isSafeInteger(salePayment)) throw new RangeError("Installment payment exceeds the supported amount.");
      const creditExtended = optionalAmount(transaction.creditExtendedPesewas, Math.max(0, amount - salePayment), "Installment credit");
      validateSaleParts(amount, salePayment, creditExtended, "Installment");
      if (cashReceived > 0) {
        addTotal(totals, "directCashSales", cashReceived);
        addTotal(totals, "cashReceived", cashReceived);
      }
      if (momoReceived > 0) {
        addTotal(totals, "directCashSales", momoReceived);
        addTotal(totals, "momoReceived", momoReceived);
      }
      addTotal(totals, "newCreditExtended", creditExtended);
      addTotal(totals, "totalSales", amount);
    }
    else if (isCreditSale(transaction)) {
      const cashReceived = optionalAmount(transaction.cashReceivedPesewas, 0, "Credit sale payment");
      const creditExtended = optionalAmount(transaction.creditExtendedPesewas, Math.max(0, amount - cashReceived), "Credit extended");
      validateSaleParts(amount, cashReceived, creditExtended, "Credit sale");
      if (cashReceived > 0) {
        addTotal(totals, "directCashSales", cashReceived);
        addTotal(totals, getPaymentMethod(transaction) === "momo" ? "momoReceived" : "cashReceived", cashReceived);
      }
      addTotal(totals, "newCreditExtended", creditExtended);
      addTotal(totals, "totalSales", amount);
    }
    else if (isDirectCashSale(transaction)) {
      addTotal(totals, "directCashSales", amount);
      if (transaction.cashReceivedPesewas !== undefined || transaction.momoReceivedPesewas !== undefined) {
        const cashReceived = optionalAmount(transaction.cashReceivedPesewas, 0, "Sale cash payment");
        const momoReceived = optionalAmount(transaction.momoReceivedPesewas, 0, "Sale MoMo payment");
        validateSaleParts(amount, cashReceived + momoReceived, 0, "Sale");
        addTotal(totals, "cashReceived", cashReceived);
        addTotal(totals, "momoReceived", momoReceived);
      } else {
        addTotal(totals, getPaymentMethod(transaction) === "momo" ? "momoReceived" : "cashReceived", amount);
      }
      addTotal(totals, "totalSales", amount);
    }
  }

  // Given on credit (money_rules): the part of a sale or of an Add to debt NOT paid at the time. Payments,
  // corrections and stock bought on credit are not part of it.
  totals.creditGiven = totals.newCreditExtended + totals.manualDebtGiven;
  totals.paidBack = totals.debtPaymentsCollected;
  totals.cashInflow = totals.cashReceived + totals.momoReceived;
  totals.realCashProfit = totals.cashInflow - totals.expenses;
  totals.accruedProfit = totals.realCashProfit + totals.newCreditExtended;
  if (![totals.cashInflow, totals.realCashProfit, totals.accruedProfit, totals.creditGiven].every(Number.isSafeInteger)) {
    throw new RangeError("A financial report total exceeds the safe integer range.");
  }
  return totals;
}

function toPosMoney(totals) {
  return {
    moneyIn: totals.cashInflow,
    cashIn: totals.cashReceived,
    momoIn: totals.momoReceived,
    moneySpent: totals.expenses,
    cashLeft: totals.realCashProfit,
    sales: totals.totalSales,
    returned: totals.returned
  };
}

export function summarizePosMoney(transactions) {
  return toPosMoney(summarizeFinancialTransactions(transactions));
}

export function isSaleRecord(record) {
  return SALE_TYPES.has(record?.type);
}

/**
 * Reading old records. The strict summary above refuses a record whose parts do not add up (it guards
 * saving a new sale and the consistency check). A screen that only reads must not fail because of one
 * bad record that an older version of the app saved. This splits the records into the ones that can be
 * counted and the ones that cannot. Nothing is changed or reclassified: a record left out is named
 * (id, type and the message) and logged to the console with its id, so the screen can say so.
 * Problems that are not about one record (a total out of range) are still thrown.
 */
export function splitCountableTransactions(records, { warn = true } = {}) {
  // A kind the totals do not count is neither: a screen that lists what was counted would read money from it.
  const transactions = records.every(isKnownKind) ? records : records.filter(isKnownKind);
  try {
    summarizeFinancialTransactions(transactions);
    return { countable: transactions, skipped: [] };
  } catch (error) {
    const reversals = transactions.filter((record) => record.type === "income_reversal");
    const countable = [];
    const skipped = [];
    for (const record of transactions) {
      if (record.type === "income_reversal") {
        countable.push(record);
        continue;
      }
      try {
        // With the reversals, so a bad record that was reversed is not flagged.
        summarizeFinancialTransactions([record, ...reversals]);
        countable.push(record);
      } catch (recordError) {
        skipped.push({
          id: record.id,
          type: record.type,
          message: recordError.message,
          amountPesewas: record.amountPesewas ?? record.total_amount,
          cashReceivedPesewas: record.cashReceivedPesewas,
          creditExtendedPesewas: record.creditExtendedPesewas
        });
      }
    }
    if (skipped.length === 0) throw error;
    if (warn) {
      for (const record of skipped) {
        console.warn(`A record is not counted in the money totals: ${record.id} (${record.type}). ${record.message}`, {
          amountPesewas: record.amountPesewas,
          cashReceivedPesewas: record.cashReceivedPesewas,
          creditExtendedPesewas: record.creditExtendedPesewas
        });
      }
    }
    return { countable, skipped };
  }
}

export function summarizeFinancialTransactionsSafely(transactions, options) {
  const { countable, skipped } = splitCountableTransactions(transactions, options);
  return { totals: summarizeFinancialTransactions(countable), skipped };
}

export function summarizePosMoneySafely(transactions, options) {
  const { totals, skipped } = summarizeFinancialTransactionsSafely(transactions, options);
  return { totals: toPosMoney(totals), skipped };
}

export async function getFinancialTransactions(range, database = defaultDb) {
  if (!range || !Number.isFinite(range.start) || !Number.isFinite(range.end) || range.end <= range.start) {
    throw new TypeError("A valid financial reporting date range is required.");
  }
  const [periodTransactions, reversalTransactions] = await Promise.all([
    database.transactions
      .where("createdAt")
      .between(range.start, range.end, true, false)
      .toArray(),
    database.transactions.where("type").equals("income_reversal").toArray()
  ]);
  const records = [...new Map(
    [...periodTransactions, ...reversalTransactions].map((transaction) => [transaction.id, transaction])
  ).values()];
  if (!records.some(isReturnRecord)) return records;
  return [...records.filter((record) => !isReturnRecord(record)), ...await countedReturnsOf(records, reversalTransactions, database)];
}

// The returns recorded in the period (never the day of their sale), each with what counts of it (`counted`:
// countSaleReturns), so that a summary of one record knows it whole. An undone or refused one is left out, and so is one
// whose sale is undone or not on this phone. The sales, and the returns before, may be from any day.
async function countedReturnsOf(records, reversals, database) {
  const wanted = new Set(records.filter(({ type }) => type === RETURN).map(({ id }) => id));
  if (!wanted.size) return [];
  const [sales, returns] = await Promise.all([
    database.transactions.bulkGet([...new Set(records.filter(({ id }) => wanted.has(id)).map(({ saleId }) => saleId))]),
    database.transactions.where("type").anyOf(RETURN, RETURN_UNDO).toArray()
  ]);
  return countedReturns([...sales.filter(Boolean), ...reversals, ...returns])
    .filter(({ record }) => wanted.has(record.id))
    .map(({ record, ...counted }) => ({ ...record, counted }));
}

/**
 * What people owed at a moment (money_rules.period_identity), from the balances over time: the sum of
 * every record that changes what a person owes (signedAmountPesewas, data model 1D) saved before `at`.
 * A payment that was undone and its Undo count as never made, as they do in the period figures, so
 *   owed at start + given on credit = paid back + corrected + returned + owed at end
 * holds for every period (returned: what returns took off debts in it, owedOverPeriod). All amounts are integer pesewas.
 */
export const owedAtPesewas = (records, at) => owedAt(records, at).owed;

function owedAt({ transactions = [], payments = [] }, at) {
  const reversals = transactions.filter((record) => record.type === "income_reversal");
  const undoneTransactions = new Set(reversals.map((record) => record.reversalOfTransactionId).filter(Boolean));
  const undonePayments = new Set(reversals.map((record) => record.reversalOf).filter(Boolean));
  const undoneCollections = new Set(reversals.map((record) => record.reversalOfCollectionId).filter(Boolean));
  // Returns come off last, as in deriveBalances: only what counts of them, and never more than was owed.
  const returns = countedReturns(transactions).filter(({ record }) => record.createdAt < at);
  const byDebt = new Map();
  let total = 0;
  const add = (record) => {
    if (!Number.isSafeInteger(record.signedAmountPesewas) || !(record.createdAt < at)) return;
    total += record.signedAmountPesewas;
    if (!Number.isSafeInteger(total)) throw new RangeError("The owed total exceeds the safe integer range.");
    if (returns.length) byDebt.set(record.debtId, (byDebt.get(record.debtId) ?? 0) + record.signedAmountPesewas);
  };
  for (const record of transactions) {
    if (record.type === "income_reversal" || isReturnRecord(record) || undoneTransactions.has(record.id)) continue;
    add(record);
  }
  for (const record of payments) {
    if (undonePayments.has(record.id) || (record.collectionId && undoneCollections.has(record.collectionId))) continue;
    add(record);
  }
  let returned = 0;
  for (const off of returnsOffDebts(returns, byDebt).values()) returned += off;
  return { owed: total - returned, returned };
}

// returnedOffDebt: what the returns of the period took off debts, by the rule of the two balances.
export function owedOverPeriod(records, range) {
  const [start, end] = [owedAt(records, range.start), owedAt(records, range.end)];
  return { owedAtStart: start.owed, owedAtEnd: end.owed, returnedOffDebt: end.returned - start.returned };
}

export async function getOwedOverPeriod(range, database = defaultDb) {
  const [transactions, payments] = await Promise.all([database.transactions.toArray(), database.payments.toArray()]);
  return owedOverPeriod({ transactions, payments }, range);
}

/**
 * Load and summarize transactions within an inclusive-start, exclusive-end range.
 * Dexie's IndexedDB query keeps the report available offline.
 */
export async function getFinancialSummary(range, database = defaultDb) {
  const transactions = await getFinancialTransactions(range, database);
  return summarizeFinancialTransactionsSafely(transactions).totals;
}
