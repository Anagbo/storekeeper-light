import { db as defaultDb } from "../db/db.js";
import { summarizeFinancialTransactions, summarizePosMoney } from "./financials.js";
import { getSupplierBalances } from "./suppliers.js";
import { deriveBalances, hasSignedAmount } from "./derivedBalances.js";
import { isCreditEvent } from "../lib/creditReason.js";
import { findSignature, signaturesByTarget } from "../lib/signature.js";
import { deriveOnHand, stockEventProblem } from "./derivedStock.js";
import { removedFieldOf } from "../db/removedFields.js";
import { isPlanActive } from "./installments.js";
import { isReturnRecord, jsonLines, RETURN, RETURN_UNDO } from "./returnsCounted.js";

// Data model 1F: every stock event is valid and names an item on this phone; a tracked item's
// onHandMilli cache equals the sum of its events minus its sales; an item that is not tracked has
// no on-hand at all.
function checkStock(issues, products, stockEvents, transactions) {
  const productIds = new Set(products.map((record) => record.id));
  const eventIds = new Set(stockEvents.map((record) => record.id));
  for (const event of stockEvents) {
    const problem = stockEventProblem(event);
    if (problem) addIssue(issues, "invalid_stock_event", `Stock event ${event.id ?? "(unknown)"} is not valid (${problem}).`, event.id);
    checkReference(issues, productIds, event, "productId", "Product");
    checkReference(issues, eventIds, event, "reversalOf", "Stock event");
  }
  const tracked = products.filter((record) => record.trackStock === true);
  let derived;
  try {
    derived = deriveOnHand({ productIds: tracked.map((record) => record.id), stockEvents, transactions });
  } catch (error) {
    addIssue(issues, "stock_on_hand_mismatch", error.message);
    return;
  }
  for (const product of tracked) {
    const expected = derived.get(product.id);
    if (product.onHandMilli !== expected) {
      addIssue(issues, "stock_on_hand_mismatch", `Product ${product.id} on hand ${product.onHandMilli} does not equal the sum of its stock events and sales (${expected}).`, product.id);
    }
  }
  for (const product of products) {
    if (product.trackStock !== true && product.onHandMilli !== undefined) {
      addIssue(issues, "untracked_stock", `Product ${product.id} does not track stock but has an on-hand value.`, product.id);
    }
  }
}

function isPesewaAmount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function amountOf(record) {
  return record.amountPesewas ?? record.total_amount;
}

function addIssue(issues, code, message, recordId = "") {
  issues.push({ code, message, recordId });
}

function checkReference(issues, records, record, field, targetName) {
  if (record[field] && !records.has(record[field])) {
    addIssue(issues, "missing_reference", `${targetName} ${record[field]} referenced by ${record.id ?? "(unknown)"} does not exist.`, record.id);
  }
}

// Returns (2.5.0): both name their sale, an undo its return (it has no amount at all), and what comes off the debt
// and what is paid back add up to the refunds of the lines.
function checkReturn(issues, record, transactionIds) {
  checkReference(issues, transactionIds, record, "saleId", "Sale");
  checkReference(issues, transactionIds, record, "returnId", "Return");
  if (record.type !== RETURN) return;
  const { offDebtPesewas: offDebt, paidBackPesewas: paidBack } = record;
  const refunds = jsonLines(record.lines_json).reduce((sum, line) => sum + line.refundPesewas, 0);
  if (!isPesewaAmount(offDebt) || !isPesewaAmount(paidBack) || offDebt + paidBack !== refunds || record.signedAmountPesewas + offDebt !== 0) {
    addIssue(issues, "invalid_amount", `Return ${record.id} has amounts that do not add up.`, record.id);
  }
}

function checkInstallment(issues, debt) {
  const balance = debt.amountPesewas;
  // Delta fix 11: isInstallmentPlan is a cache: plan terms and a balance above zero (isPlanActive).
  if (Boolean(debt.isInstallmentPlan) !== isPlanActive(debt, balance)) {
    addIssue(issues, "installment_flag_mismatch", `Debt ${debt.id} plan flag does not match its plan terms and balance.`, debt.id);
  }
  if (!debt.isInstallmentPlan) {
    if ((debt.installmentsRemaining ?? 0) !== 0 || (debt.totalInstallments ?? 0) !== 0) {
      addIssue(issues, "installment_schedule_mismatch", `Debt ${debt.id} has installment counts without an active plan.`, debt.id);
    }
    return;
  }
  if (!isPesewaAmount(balance) || !Number.isSafeInteger(debt.installmentAmount) || debt.installmentAmount <= 0) {
    addIssue(issues, "installment_schedule_mismatch", `Debt ${debt.id} has an invalid installment amount or balance.`, debt.id);
    return;
  }
  // The stored totalInstallments is not checked (owner rule, 11 Nov 2026): screens count from
  // money (getPlanProgress). The field stays on the record and in backups.
  const expectedRemaining = Math.ceil(balance / debt.installmentAmount);
  if (debt.installmentsRemaining !== expectedRemaining) {
    addIssue(issues, "installment_schedule_mismatch", `Debt ${debt.id} installment counts do not match its balance.`, debt.id);
  }
}

function checkSplitPayment(issues, record) {
  const hasSplit = record.cashReceivedPesewas !== undefined ||
    record.momoReceivedPesewas !== undefined ||
    record.creditExtendedPesewas !== undefined;
  if (!hasSplit || !["sale", "cash_sale", "credit_sale", "installment_sale", "installment_addon"].includes(record.type)) return;
  const amount = amountOf(record);
  const cash = record.cashReceivedPesewas ?? 0;
  const momo = record.momoReceivedPesewas ?? 0;
  const credit = record.creditExtendedPesewas ?? 0;
  if (!isPesewaAmount(amount) || !isPesewaAmount(cash) || !isPesewaAmount(momo) || !isPesewaAmount(credit) ||
    cash + momo + credit !== amount) {
    addIssue(issues, "split_payment_mismatch", `Transaction ${record.id} payment parts do not add up to its sale amount.`, record.id);
  }
}

// Data model 1D: the records that change what a person owes must carry signedAmountPesewas. A payment
// row of money paid at a credit sale is part of the sale and carries none.
const LEDGER_TRANSACTION_TYPES = new Set(["manual_debt", "debt_adjustment", "income_reversal"]);

function needsSignedAmount(tableName, record, transactionsById) {
  if (tableName === "payments") {
    const parent = transactionsById.get(record.transactionId);
    return !(parent && isCreditEvent(parent) && parent.type !== "manual_debt");
  }
  if (record.type === "income_reversal") return Boolean(record.debtId);
  return LEDGER_TRANSACTION_TYPES.has(record.type) || isCreditEvent(record);
}

function groupByCustomer(records) {
  const groups = new Map();
  for (const record of records) {
    if (!record.customerId) continue;
    if (!groups.has(record.customerId)) groups.set(record.customerId, []);
    groups.get(record.customerId).push(record);
  }
  return groups;
}

/**
 * Inspect ledger invariants without changing any database record.
 * The returned report is suitable for diagnostics and migration/sync checks.
 */
export async function checkLedgerConsistency(database = defaultDb) {
  const [transactions, debts, payments, customers, suppliers, signatureRecords, products, stockEvents] = await Promise.all([
    database.transactions.toArray(),
    database.debts.toArray(),
    database.payments.toArray(),
    database.customers.toArray(),
    database.suppliers.toArray(),
    database.signatures.toArray(),
    database.products.toArray(),
    database.stockEvents.toArray()
  ]);
  const issues = [];
  const transactionIds = new Set(transactions.map((record) => record.id));
  const debtIds = new Set(debts.map((record) => record.id));
  const customerIds = new Set(customers.map((record) => record.id));
  const supplierIds = new Set(suppliers.map((record) => record.id));

  for (const record of transactions) {
    if (isReturnRecord(record)) checkReturn(issues, record, transactionIds);
    else if (!isPesewaAmount(amountOf(record))) {
      addIssue(issues, "invalid_amount", `Transaction ${record.id ?? "(unknown)"} has an invalid amount.`, record.id);
    }
    checkReference(issues, customerIds, record, "customerId", "Customer");
    checkReference(issues, debtIds, record, "debtId", "Debt");
    checkReference(issues, supplierIds, record, "supplierId", "Supplier");
    if ((record.cashReceivedPesewas !== undefined || record.momoReceivedPesewas !== undefined) &&
      (!isPesewaAmount(record.cashReceivedPesewas ?? 0) || !isPesewaAmount(record.momoReceivedPesewas ?? 0))) {
      addIssue(issues, "split_payment_mismatch", `Transaction ${record.id} has an invalid split payment.`, record.id);
    }
    checkSplitPayment(issues, record);
  }

  for (const payment of payments) {
    if (!isPesewaAmount(payment.amountPesewas) || payment.amountPesewas === 0) {
      addIssue(issues, "invalid_amount", `Payment ${payment.id ?? "(unknown)"} has an invalid amount.`, payment.id);
    }
    checkReference(issues, debtIds, payment, "debtId", "Debt");
    checkReference(issues, customerIds, payment, "customerId", "Customer");
    checkReference(issues, transactionIds, payment, "transactionId", "Transaction");
  }

  // Data model 1D: every cache equals the sum of the person's signed records.
  const transactionsById = new Map(transactions.map((record) => [record.id, record]));
  for (const [tableName, records] of [["transactions", transactions], ["payments", payments]]) {
    for (const record of records) {
      if (needsSignedAmount(tableName, record, transactionsById) && !hasSignedAmount(record)) {
        addIssue(issues, "missing_signed_amount", `${tableName} record ${record.id ?? "(unknown)"} changes what a person owes but has no signed amount.`, record.id);
      }
      if (record.type === "debt_adjustment" && !Number.isSafeInteger(record.deltaPesewas)) {
        addIssue(issues, "invalid_adjustment", `Debt adjustment ${record.id} has an invalid delta.`, record.id);
      }
    }
  }
  // The undo of a return names no person: it counts with the return it undoes.
  const transactionsByCustomer = groupByCustomer(transactions.map((record) => (record.type === RETURN_UNDO
    ? { ...record, customerId: transactionsById.get(record.returnId)?.customerId }
    : record)));
  const paymentsByCustomer = groupByCustomer(payments);
  const derivedByCustomer = new Map();
  const derivedFor = (customerId) => {
    if (!derivedByCustomer.has(customerId)) {
      let derived = null;
      try {
        derived = deriveBalances({ transactions: transactionsByCustomer.get(customerId) ?? [], payments: paymentsByCustomer.get(customerId) ?? [] });
      } catch (error) {
        addIssue(issues, "customer_balance_mismatch", error.message, customerId);
      }
      derivedByCustomer.set(customerId, derived);
    }
    return derivedByCustomer.get(customerId);
  };

  for (const debt of debts) {
    const balance = debt.amountPesewas;
    if (!isPesewaAmount(balance)) {
      addIssue(issues, "negative_or_invalid_balance", `Debt ${debt.id} has an invalid balance.`, debt.id);
    }
    checkReference(issues, customerIds, debt, "customerId", "Customer");
    if (!debt.customerId) addIssue(issues, "missing_reference", `Debt ${debt.id} has no customer.`, debt.id);
    checkInstallment(issues, debt);
    const derived = debt.customerId ? derivedFor(debt.customerId) : null;
    if (derived) {
      const expected = derived.byDebt.get(debt.id) ?? 0;
      if (balance !== expected) {
        addIssue(issues, "debt_balance_mismatch", `Debt ${debt.id} balance ${balance} does not equal the sum of its events (${expected}).`, debt.id);
      }
      if (debt.status !== (expected > 0 ? "unpaid" : "paid")) {
        addIssue(issues, "debt_status_mismatch", `Debt ${debt.id} status does not follow its balance from events.`, debt.id);
      }
    }
  }

  for (const customer of customers) {
    const derived = derivedFor(customer.id);
    if (!derived) continue;
    if (!isPesewaAmount(customer.totalDebtPesewas) || customer.totalDebtPesewas !== derived.totalPesewas) {
      addIssue(issues, "customer_balance_mismatch", `Customer ${customer.id} total debt does not equal the sum of their events (${derived.totalPesewas}).`, customer.id);
    }
  }

  checkStock(issues, products, stockEvents, transactions);

  // Data model 1H-1: one source of truth per field; no record still carries a removed one.
  for (const [tableName, records] of [["debts", debts], ["transactions", transactions]]) {
    for (const record of records) {
      const field = removedFieldOf(tableName, record);
      if (field) addIssue(issues, "removed_field", `${tableName} record ${record.id ?? "(unknown)"} still has the removed field ${field}.`, record.id);
    }
  }

  let financialTotals = null;
  let posTotals = null;
  try {
    financialTotals = summarizeFinancialTransactions(transactions);
    posTotals = summarizePosMoney(transactions);
  } catch (error) {
    addIssue(issues, "financial_totals_invalid", error.message);
  }
  if (financialTotals && posTotals && (
    posTotals.moneyIn !== financialTotals.cashInflow ||
    posTotals.moneySpent !== financialTotals.expenses ||
    posTotals.sales !== financialTotals.totalSales ||
    posTotals.cashLeft !== financialTotals.realCashProfit
  )) {
    addIssue(issues, "summary_mismatch", "POS money totals do not match the financial ledger totals.");
  }

  let supplierBalances = [];
  try {
    supplierBalances = getSupplierBalances(transactions, suppliers);
  } catch (error) {
    addIssue(issues, "supplier_balance_invalid", error.message);
  }

  // Data model 1D: a credit that needed a signature when it was saved (signatureRequired) and has no
  // signatures record. Not an error in the data (Skip for now is always allowed), so it is a flag and
  // never changes `ok`. A credit below the threshold is never flagged, whatever the threshold is now.
  const signatures = signaturesByTarget(signatureRecords);
  const flags = [];
  for (const record of transactions) {
    if (isCreditEvent(record) && record.signatureRequired === true && !findSignature(signatures, "transaction", record.id)) {
      flags.push({ code: "signature_missing", message: `Credit ${record.id} on debt ${record.debtId ?? "(none)"} needed a signature and has none.`, recordId: record.id, debtId: record.debtId ?? "" });
    }
  }

  return {
    ok: issues.length === 0,
    issues,
    flags,
    checked: {
      transactions: transactions.length,
      debts: debts.length,
      payments: payments.length,
      customers: customers.length,
      suppliers: suppliers.length,
      stockEvents: stockEvents.length
    },
    totals: financialTotals ? {
      financial: financialTotals,
      pos: posTotals,
      supplierBalances
    } : null
  };
}
