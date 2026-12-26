import { displayName } from "../lib/displayName.js";
import { formatDate, formatTime } from "../lib/formatDate.js";
import { buildCollectionReceiptMessage } from "./collectionReceipt.js";
import { receiptDueLines } from "./receiptDueLine.js";
import { amount, formatDateTime, isReceiptTemplatesEnabled, paymentParts, receiptHead, requireName } from "./receiptTemplates.js";

// The receipts of the screens that open from Owed: a payment, a balance and a debt written down. Loaded with them
// (lazyScreens.jsx); the receipts of a sale, and the parts every receipt shares, are in receiptTemplates.js.

// The collection receipt (wiring 28 and 29/43 "Collection receipt", decided 15 Nov 2026), the one text
// for 28, 29/43 and Copy receipt:
//   Receipt from {Shop}
//   dd/mm/yyyy HH:mm                      (no comma)
//   Received from {Name}: GH₵x (Cash|MoMo)
//   Balance owed now: GH₵y                ("Nothing owed now" when zero)
//   Next payment: GH₵x on dd/mm/yyyy      (only with a payment plan and something still owed)
//   or Due on dd/mm/yyyy                  (a one-time debt with a due date, something still owed)
//   Thank you!
// A payment split between Cash and MoMo names both parts: (Cash GH₵a, MoMo GH₵b).
// `plan` is the person's open debt as it stands now (a plan or a one-time debt); x is the plan card's
// Still needed, never more than what is owed (receiptDueLines).
export function buildPaymentReceipt({
  shopName,
  customerName,
  timestamp,
  cashPesewas = 0,
  momoPesewas = 0,
  remainingPesewas,
  personOwedPesewas = remainingPesewas,
  plan = null,
  shopDetails
}) {
  const shop = requireName(shopName, "A shop name is required for the receipt.");
  const customer = displayName(requireName(customerName, "A customer name is required for the receipt."));
  amount(cashPesewas);
  amount(momoPesewas); // both are checked as whole, non-negative pesewas
  const paidPesewas = cashPesewas + momoPesewas;
  if (paidPesewas <= 0) throw new RangeError("The collection has no payment to show.");
  const when = new Date(timestamp);
  if (!Number.isFinite(timestamp) || !Number.isFinite(when.getTime())) throw new RangeError("The receipt time is invalid.");
  const method = cashPesewas > 0 && momoPesewas > 0
    ? paymentParts(cashPesewas, momoPesewas).join(", ")
    : cashPesewas > 0 ? "Cash" : "MoMo";

  return [
    ...receiptHead(shop, { shopDetails }),
    `${formatDate(when)} ${formatTime(when)}`,
    `Received from ${customer}: ${amount(paidPesewas)} (${method})`,
    personOwedPesewas === 0 ? "Nothing owed now" : `Balance owed now: ${amount(personOwedPesewas)}`,
    ...receiptDueLines(plan, remainingPesewas),
    "Thank you!"
  ].join("\n");
}

// paidThisPeriodPesewas is the money already paid toward the installment now due (the debt's
// installmentPaymentCarryPesewas); dueDate is a one-time debt's date when there is no plan.
export function buildCustomerBalanceReceipt({
  shopName,
  customerName,
  timestamp = Date.now(),
  balancePesewas,
  installmentPesewas = 0,
  nextDueDate = "",
  paidThisPeriodPesewas = 0,
  dueDate = "",
  shopDetails
}) {
  const shop = requireName(shopName, "A shop name is required for the receipt.");
  const customer = displayName(requireName(customerName, "A customer name is required for the receipt."));
  if (!Number.isSafeInteger(balancePesewas) || balancePesewas < 0) {
    throw new RangeError("The customer balance is invalid.");
  }
  const debt = installmentPesewas > 0
    ? { isInstallmentPlan: true, installmentAmount: installmentPesewas, nextDueDate, installmentPaymentCarryPesewas: paidThisPeriodPesewas }
    : { isInstallmentPlan: false, dueDate };

  return [
    ...receiptHead(shop, { shopDetails }),
    formatDateTime(timestamp),
    `For: ${customer}`,
    `Balance owed as of ${formatDateTime(timestamp)}: ${amount(balancePesewas)}`,
    ...receiptDueLines(debt, balancePesewas),
    "Thank you!"
  ].join("\n");
}

// Add debt (a debt written down without a sale): who, how much was added, what they owe now.
export function buildDebtAddedReceipt({ shopName, customerName, timestamp = Date.now(), addedPesewas, paidPesewas = 0, balancePesewas, reason = "", shopDetails }) {
  const shop = requireName(shopName, "A shop name is required for the receipt.");
  const customer = displayName(requireName(customerName, "A customer name is required for the receipt."));
  const note = typeof reason === "string" ? reason.trim() : "";
  return [
    ...receiptHead(shop, { shopDetails }),
    formatDateTime(timestamp),
    `For: ${customer}`,
    `Debt added: ${amount(addedPesewas)}${note ? ` (${note})` : ""}`,
    ...(paidPesewas > 0 ? [`Paid today: ${amount(paidPesewas)}`] : []),
    `Balance owed as of ${formatDateTime(timestamp)}: ${amount(balancePesewas)}`,
    "Thank you!"
  ].join("\n");
}

// The ONE place that gathers the figures of a payment's receipt (28), for the text (buildPaymentReceipt) and for
// the PDF (invoice/buildReceipt.js, rules_global.pdf_receipt).
export function paymentReceiptFields(result, shopName) {
  const sumFor = (method) => (result?.parts ?? [])
    .filter((part) => part.paymentMethod === method)
    .reduce((sum, part) => sum + part.amountPesewas, 0);
  const cashPesewas = sumFor("cash");
  const momoPesewas = sumFor("momo");
  if (cashPesewas + momoPesewas !== result?.amountPesewas) {
    throw new TypeError("The receipt payment parts do not match the recorded collection total.");
  }
  return {
    shopName,
    customerName: result.customerName,
    timestamp: result.createdAt,
    cashPesewas,
    momoPesewas,
    remainingPesewas: result.remainingPesewas,
    personOwedPesewas: Number.isSafeInteger(result.personOwedPesewas) ? result.personOwedPesewas : result.remainingPesewas,
    plan: result.debtAfter ?? null
  };
}

export function buildPaymentReceiptFromCollection(result, shopName) {
  return buildPaymentReceipt(paymentReceiptFields(result, shopName));
}

// 29/43 (wiring "Collection receipt"): the receipt covers the person's latest payment only, with the
// balance owed now. `payment` is a history row: { timestamp, amountPesewas, method } or a grouped
// collection with collectionParts [{ method, amountPesewas }]. Null when the person never paid.
export function buildLatestPaymentReceipt({ shopName, customerName, payment, balancePesewas, plan = null }) {
  if (!payment) return null;
  const parts = Array.isArray(payment.collectionParts) && payment.collectionParts.length
    ? payment.collectionParts
    : [{ method: payment.method, amountPesewas: payment.amountPesewas }];
  const sumFor = (method) => parts.filter((part) => part.method === method).reduce((sum, part) => sum + part.amountPesewas, 0);
  const timestamp = payment.timestamp instanceof Date ? payment.timestamp.getTime() : typeof payment.timestamp === "string" ? Date.parse(payment.timestamp) : payment.timestamp;
  return buildPaymentReceipt({
    shopName,
    customerName,
    timestamp,
    cashPesewas: sumFor("Cash"),
    momoPesewas: sumFor("MoMo"),
    remainingPesewas: balancePesewas,
    plan
  });
}

export function getCollectionReceiptText(result, shopName, enabled = isReceiptTemplatesEnabled()) {
  return enabled
    ? buildPaymentReceiptFromCollection(result, shopName)
    : buildCollectionReceiptMessage(result, shopName);
}
