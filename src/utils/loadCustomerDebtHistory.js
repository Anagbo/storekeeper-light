import { db } from "../db/db.js";
import { isValidDateString, localDateString } from "./installments.js";
import { matchSaleTimePayments } from "./debtLedgerMath.js";
import { getCreditReason } from "../lib/creditReason.js";
import { findSignature, signaturesByTarget } from "../lib/signature.js";
import { countedReturns } from "./returnsCounted.js";
import {
  getDebtAdjustmentReasonLabel,
  getHistoryCreditAmount,
  getHistoryTimestampValue,
  summarizeCustomerHistory
} from "./customerDebtHistory.js";

// rules_global.customer_proof: every credit row knows its event, what it was for ("" = no reason
// written), whether it needed a signature when it was saved, and whether the customer signed it (its
// signatures record, data model 1D).
function creditSignedFields(transaction, signatures) {
  const signature = findSignature(signatures, "transaction", transaction.id);
  return {
    transactionId: transaction.id,
    reason: getCreditReason(transaction),
    signatureRequired: transaction.signatureRequired === true,
    signed: Boolean(signature),
    // rules_global.invoice: only a credit sale that took a number.
    ...(transaction.invoice_no && { invoiceNo: transaction.invoice_no }),
    ...(signature && { signature })
  };
}

function getTransactionTimestamp(transaction) {
  return transaction.createdAt ?? 0;
}

// One person's history, by id only (data model 1C): their records and the records of their debts.
// The name on a record is a display copy; another person with the same name is never included.
export async function loadCustomerHistory(customerId) {
  if (!customerId) return summarizeCustomerHistory([], 0);
  const [indexedDebts, indexedPayments, indexedTransactions, allPayments, allTransactions, signatureRecords] = await Promise.all([
    db.debts.where("customerId").equals(customerId).toArray(),
    db.payments.where("customerId").equals(customerId).toArray(),
    db.transactions.where("customerId").equals(customerId).toArray(),
    db.payments.toArray(),
    db.transactions.toArray(),
    db.signatures.where("customerId").equals(customerId).toArray()
  ]);
  const signatures = signaturesByTarget(signatureRecords);

  const debts = new Map(indexedDebts.map((debt) => [debt.id, debt]));
  const debtIds = new Set(debts.keys());
  const payments = new Map(indexedPayments.map((payment) => [payment.id, payment]));
  for (const payment of allPayments) {
    if (debtIds.has(payment.debtId)) payments.set(payment.id, payment);
  }
  const transactions = new Map(indexedTransactions.map((transaction) => [transaction.id, transaction]));
  const referencedTransactionIds = new Set([
    ...[...debts.values()].map((debt) => debt.transactionId),
    ...[...payments.values()].flatMap((payment) => [payment.transactionId, payment.id])
  ].filter(Boolean));
  const paymentIds = new Set([...payments.values()].map((payment) => payment.id));
  for (const transaction of allTransactions) {
    if (
      transaction.customerId === customerId ||
      referencedTransactionIds.has(transaction.id) ||
      paymentIds.has(transaction.paymentId)
    ) {
      transactions.set(transaction.id, transaction);
    }
  }

  const events = [];
  const reversedTransactionIds = new Set(
    [...transactions.values()]
      .filter((transaction) => transaction.type === "income_reversal")
      .map((transaction) => transaction.reversalOfTransactionId)
      .filter(Boolean)
  );
  // Money paid at a credit sale is part of the sale, not a debt payment (shared rule).
  const saleTimePayments = matchSaleTimePayments([...transactions.values()], [...payments.values()]);
  const paymentTransactionIds = new Set();
  for (const payment of payments.values()) {
    if (payment.transactionId) paymentTransactionIds.add(payment.transactionId);
    const paymentTransaction = payment.transactionId ? transactions.get(payment.transactionId) : null;
    if (payment.transactionId && reversedTransactionIds.has(payment.transactionId)) continue;
    if (saleTimePayments.paymentIds.has(payment.id)) continue;
    const paymentMethod = payment.paymentMethod === "momo" || paymentTransaction?.payment_method === "momo" ? "MoMo" : "Cash";
    events.push({
      id: `payment-${payment.id}`,
      type: "payment",
      timestamp: payment.createdAt ?? 0,
      amountPesewas: payment.amountPesewas,
      method: paymentMethod,
      collectionId: payment.collectionId,
      detail: `${paymentMethod}${payment.note?.trim() ? ` · ${payment.note.trim()}` : paymentTransaction?.note ? ` · ${paymentTransaction.note}` : ""}`
    });
  }

  for (const transaction of transactions.values()) {
    if (transaction.type === "income_reversal" || reversedTransactionIds.has(transaction.id)) continue;
    const timestamp = getTransactionTimestamp(transaction);
    if (transaction.type === "manual_debt") {
      const creditAmount = getHistoryCreditAmount(transaction, saleTimePayments);
      if (creditAmount > 0) {
        // A debt entered with an earlier Taken on date (53) sits at that date, shown with no
        // time because only the day is known.
        const backdated = isValidDateString(transaction.takenOn ?? "") &&
          transaction.takenOn < localDateString(new Date(timestamp));
        events.push({
          id: `manual-debt-${transaction.id}`,
          type: "manual_debt",
          timestamp: backdated ? new Date(`${transaction.takenOn}T00:00:00`).getTime() : timestamp,
          ...(backdated && { dateOnly: true, takenOn: transaction.takenOn }),
          amountPesewas: creditAmount,
          detail: "Added to debt",
          note: transaction.note?.trim() || "",
          ...creditSignedFields(transaction, signatures)
        });
      }
      continue;
    }
    if (transaction.type === "debt_adjustment") {
      const deltaPesewas = transaction.deltaPesewas;
      if (Number.isSafeInteger(deltaPesewas) && deltaPesewas !== 0) {
        events.push({
          id: `adjustment-${transaction.id}`,
          type: "adjustment",
          timestamp,
          amountPesewas: Math.abs(deltaPesewas),
          deltaPesewas,
          previousBalancePesewas: transaction.previousBalancePesewas,
          newBalancePesewas: transaction.newBalancePesewas,
          reasonCode: transaction.reasonCode,
          reasonNote: transaction.reasonNote?.trim() || "",
          reasonLabel: getDebtAdjustmentReasonLabel(transaction.reasonCode),
          detail: transaction.reasonNote?.trim() || getDebtAdjustmentReasonLabel(transaction.reasonCode)
        });
      }
      continue;
    }
    if (transaction.type === "installment_sale" || transaction.type === "installment_addon") {
      const creditAmount = getHistoryCreditAmount(transaction, saleTimePayments);
      if (creditAmount > 0) {
        events.push({
          id: `credit-${transaction.id}`,
          type: transaction.type === "installment_addon" ? "addon" : "credit",
          timestamp,
          amountPesewas: creditAmount,
          detail: transaction.itemDescription?.trim() ||
            transaction.note?.split(" · ")[0]?.trim() ||
            (transaction.type === "installment_addon" ? "Debt add-on" : "Credit extended"),
          ...creditSignedFields(transaction, signatures)
        });
      }

      const depositAmount = transaction.installmentPaymentPesewas ?? 0;
      const depositRecorded = [...payments.values()].some((payment) => (
        payment.transactionId === transaction.id ||
        (payment.amountPesewas === depositAmount &&
          getHistoryTimestampValue(payment.createdAt) === getHistoryTimestampValue(timestamp))
      ));
      if (depositAmount > 0 && !depositRecorded) {
        events.push({
          id: `deposit-${transaction.id}`,
          type: "payment",
          timestamp,
          amountPesewas: depositAmount,
          method: transaction.payment_method === "momo" ? "MoMo" : "Cash",
          detail: transaction.payment_method === "momo" ? "MoMo initial installment" : "Cash initial installment"
        });
      }
      continue;
    }

    if (["sale", "credit_sale"].includes(transaction.type) && transaction.paymentType === "credit") {
      const creditAmount = getHistoryCreditAmount(transaction, saleTimePayments);
      if (creditAmount > 0) {
        events.push({
          id: `credit-${transaction.id}`,
          type: "credit",
          timestamp,
          amountPesewas: creditAmount,
          detail: transaction.itemDescription?.trim() || transaction.note?.split(" · ")[0]?.trim() || "Credit extended",
          ...creditSignedFields(transaction, signatures)
        });
      }
      continue;
    }

    if (["income", "debt_payment"].includes(transaction.type) && !paymentTransactionIds.has(transaction.id)) {
      const amount = transaction.amountPesewas ?? transaction.total_amount ?? 0;
      const duplicatePayment = [...payments.values()].some((payment) => (
        payment.amountPesewas === amount &&
        getHistoryTimestampValue(payment.createdAt) === getHistoryTimestampValue(timestamp)
      ));
      if (Number.isSafeInteger(amount) && amount > 0 && !duplicatePayment) {
        events.push({
          id: `legacy-payment-${transaction.id}`,
          type: "payment",
          timestamp,
          amountPesewas: amount,
          method: transaction.payment_method === "momo" ? "MoMo" : "Cash",
          detail: `${transaction.payment_method === "momo" ? "MoMo" : "Cash"}${transaction.note ? ` · ${transaction.note}` : ""}`
        });
      }
    }
  }

  // Returns (2.5.0): what each return that stands took off their debt; one that was all paid back in money has no row.
  for (const { record, offDebtPesewas } of countedReturns(allTransactions)) {
    if (record.customerId !== customerId || !offDebtPesewas) continue;
    events.push({ id: `returned-${record.id}`, type: "returned", timestamp: getTransactionTimestamp(record), amountPesewas: offDebtPesewas });
  }

  const currentBalancePesewas = [...debts.values()].reduce((sum, debt) => (
    debt.status === "unpaid" ? sum + (debt.amountPesewas ?? 0) : sum
  ), 0);
  return summarizeCustomerHistory(events, currentBalancePesewas);
}
