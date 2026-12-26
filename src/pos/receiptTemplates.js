import { FEATURE_FLAGS } from "../config/features.js";
import { buildSaleReceiptMessage, getSaleReceiptDetails, readSaleItems } from "./saleReceipt.js";
import { formatDate, formatTime } from "../lib/formatDate.js";
import { formatGhs, SHARED_MONEY } from "../lib/formatGhs.js";
import { formatQuantity } from "../lib/quantity.js";
import { receiptDueLines } from "./receiptDueLine.js";
import { getShopState } from "../db/shopState.js";
import { isReceiptNo } from "../lib/receiptNo.js";

// Receipts are built only from these fields. Customer phone and Ghana Card numbers are never read.
// A receipt leaves the app (WhatsApp, Copy receipt): amounts in the full form, GH₵.
// Here: the receipts of a sale, and the parts every receipt shares; those of a payment and a debt: paymentReceipts.js.

export function amount(pesewas) {
  if (!Number.isSafeInteger(pesewas) || pesewas < 0) {
    throw new TypeError("Receipt amounts must be non-negative integer pesewas.");
  }
  return formatGhs(pesewas, SHARED_MONEY);
}

export function formatDateTime(timestamp) {
  const when = new Date(timestamp);
  if (!Number.isFinite(timestamp) || !Number.isFinite(when.getTime())) {
    throw new RangeError("The receipt time is invalid.");
  }
  return `${formatDate(when)}, ${formatTime(when)}`;
}

function formatDueDate(dateString) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateString ?? "");
  if (!match) throw new TypeError("The due date is invalid.");
  const [, year, month, day] = match;
  const date = new Date(Number(year), Number(month) - 1, Number(day));
  if (date.getFullYear() !== Number(year) || date.getMonth() !== Number(month) - 1 || date.getDate() !== Number(day)) {
    throw new TypeError("The due date is invalid.");
  }
  return formatDate(dateString);
}

// The shop's own lines on a receipt, as text and as a PDF (rules_global.pdf_receipt): empty when not filled.
export function receiptShop(name, shopDetails) {
  const details = shopDetails ?? getShopState();
  const text = (value) => (typeof value === "string" ? value.trim() : "");
  return { name: text(name), address: text(details?.address), phone: text(details?.phone) };
}

// rules_global.receipt_identity: every receipt that starts “Receipt from” carries, in this order, the shop
// name, the address (only when filled), the phone (only when filled) and, on a sale with a number only,
// “Receipt no. {code}-{letter}-{number}”; then the date and time. The address and phone are the open
// shop's (src/db/shopState.js) unless the caller gives shopDetails.
export function receiptHead(shop, { receiptNo, shopDetails } = {}) {
  const { address, phone } = receiptShop(shop, shopDetails);
  return [
    `Receipt from ${shop}`,
    ...(address ? [address] : []),
    ...(phone ? [phone] : []),
    // A sale saved before this change, or on a phone with no letter or shop code yet, has none.
    ...(isReceiptNo(receiptNo) ? [`Receipt no. ${receiptNo}`] : [])
  ];
}

export function requireName(name, message) {
  const trimmed = typeof name === "string" ? name.trim() : "";
  if (!trimmed) throw new TypeError(message);
  return trimmed;
}

export function paymentParts(cashPesewas, momoPesewas, money = amount) {
  return [
    ...(cashPesewas > 0 ? [`Cash ${money(cashPesewas)}`] : []),
    ...(momoPesewas > 0 ? [`MoMo ${money(momoPesewas)}`] : [])
  ];
}

// The lines of Saved as credit (31) under its items, each as [label, figure], for the text ("label: figure") and for
// the two columns of its PDF. The due line (receiptDueLines) follows them.
export function creditSaleSummary(sale, money = amount) {
  const paidPesewas = sale.cashPesewas + sale.momoPesewas;
  return [
    ["This sale", money(sale.totalPesewas)],
    ...(paidPesewas > 0 ? [["Paid today", `${money(paidPesewas)} (${paymentParts(sale.cashPesewas, sale.momoPesewas, money).join(", ")})`]] : []),
    [`Balance owed as of ${formatDateTime(sale.timestamp)}`, money(sale.nowOwesPesewas)]
  ];
}

export function buildSaleReceipt({
  shopName,
  timestamp,
  items = [],
  totalPesewas,
  cashPesewas = 0,
  momoPesewas = 0,
  owedPesewas = 0,
  dueDate = "",
  nowOwesPesewas,
  receiptNo,
  shopDetails
}) {
  const shop = requireName(shopName, "A shop name is required for the receipt.");
  if (!Number.isSafeInteger(totalPesewas) || totalPesewas <= 0) {
    throw new RangeError("The recorded sale has an invalid amount.");
  }
  if (cashPesewas + momoPesewas + owedPesewas !== totalPesewas) {
    throw new RangeError("The receipt payment parts do not match the sale total.");
  }
  const itemTotal = items.reduce((sum, item) => sum + item.amountPesewas, 0);
  if (items.length && itemTotal !== totalPesewas) {
    throw new RangeError("Sale items do not match the recorded sale total.");
  }

  const paid = paymentParts(cashPesewas, momoPesewas);
  // ITEM 37 (owner, 15 Dec 2026): one line per sale line, every line, between two empty lines; a sale with no
  // lines (keypad amount only) has no block and no extra empty line.
  const itemLines = itemBlockLines(items);
  // “Now owes” only under Owed: the person’s balance after this sale, the figure Sale recorded shows.
  const nowOwes = owedPesewas > 0 && nowOwesPesewas !== undefined && nowOwesPesewas !== null ? [`Now owes: ${amount(nowOwesPesewas)}`] : [];
  return [
    ...receiptHead(shop, { receiptNo, shopDetails }),
    formatDateTime(timestamp),
    ...itemBlock(itemLines),
    `Total: ${amount(totalPesewas)}`,
    ...(paid.length ? [`Paid: ${paid.join(", ")}`] : []),
    ...(owedPesewas > 0
      ? [`Owed: ${amount(owedPesewas)}${dueDate ? `, pay by ${formatDueDate(dueDate)}` : ""}`]
      : []),
    ...nowOwes,
    "Thank you!"
  ].join("\n");
}

// The lines of a sale with a part owed: its cart lines (items, and the Other amount line, which carry a
// productId, null for Other amount). A keypad-only credit sale is saved with one description line and no
// productId (debts.js recordCreditSale): it is not a line of the sale, so the receipt has no item block.
function itemBlockLines(items) {
  return items.map(({ name, quantityMilli, unit, amountPesewas }) => `${name} × ${formatQuantity(quantityMilli, unit)}: ${amount(amountPesewas)}`);
}

// The item block: one empty line, the lines, one empty line; nothing when there are no lines.
function itemBlock(itemLines) {
  return itemLines.length ? ["", ...itemLines, ""] : [];
}

function owedSaleLines(transaction) {
  const raw = typeof transaction.items_json === "string" ? JSON.parse(transaction.items_json) : transaction.items_json ?? [];
  if (!Array.isArray(raw) || !raw.some((line) => line && Object.hasOwn(line, "productId"))) return [];
  return readSaleItems(transaction, transaction.amountPesewas);
}

// The lines of a receipt, field by field (a stored line also holds its cost). The unit price is for the PDF's
// Price column only; readSaleItems keeps the order of the stored lines.
function receiptItems(items, transaction) {
  const stored = typeof transaction.items_json === "string" ? JSON.parse(transaction.items_json) : transaction.items_json ?? [];
  return items.map(({ name, quantityMilli, unit, total_amount, amountPesewas }, index) => ({
    name,
    quantityMilli,
    unit,
    unitPricePesewas: stored[index]?.unitPricePesewas,
    amountPesewas: amountPesewas ?? total_amount
  }));
}

// The ONE place that gathers the figures of a sale's receipt, for the text (buildSaleReceipt) and for the PDF
// (invoice/buildReceipt.js, rules_global.pdf_receipt): a cash/MoMo sale, or a sale partly on credit. Item lines
// appear only when the sale has lines.
// nowOwesPesewas: the person’s balance after this sale (Sale recorded’s Now owes), for a sale with a part owed.
export function saleReceiptFields(transaction, shopName, { items, dueDate = "", nowOwesPesewas, shopDetails } = {}) {
  const owedPesewas = transaction.creditExtendedPesewas ?? 0;
  // The number saved with the sale, exactly as saved (a receipt sent again shows the same one).
  const receiptNo = transaction.receipt_no;
  if (transaction.paymentType !== "credit" && owedPesewas === 0) {
    const details = getSaleReceiptDetails(transaction);
    return {
      shopName,
      receiptNo,
      shopDetails,
      timestamp: details.timestamp,
      items: receiptItems(items ?? details.items, transaction),
      totalPesewas: details.amountPesewas,
      cashPesewas: details.cashReceivedPesewas,
      momoPesewas: details.momoReceivedPesewas
    };
  }
  return {
    shopName,
    receiptNo,
    shopDetails,
    timestamp: transaction.createdAt,
    // ITEM 37: every line of the sale, the lines Sale recorded shows, also when part of it is owed.
    items: receiptItems(items ?? owedSaleLines(transaction), transaction),
    totalPesewas: transaction.amountPesewas,
    cashPesewas: transaction.cashReceivedPesewas ?? 0,
    momoPesewas: transaction.momoReceivedPesewas ?? 0,
    owedPesewas,
    dueDate: dueDate || transaction.dueDate || "",
    nowOwesPesewas
  };
}

export function buildSaleReceiptFromTransaction(transaction, shopName, options = {}) {
  return buildSaleReceipt(saleReceiptFields(transaction, shopName, options));
}

// The same for the credit sale of Saved as credit (31), whose text has its own words (buildCreditSaleReceipt).
export function creditSaleReceiptFields(result, shopName, { shopDetails } = {}) {
  const transaction = result?.saleTransaction;
  const shop = requireName(shopName, "A shop name is required for the receipt.");
  if (!transaction || !Number.isSafeInteger(result.amountPesewas) || result.amountPesewas <= 0) {
    throw new TypeError("The credit sale details are invalid.");
  }
  const parts = Array.isArray(result.initialPaymentParts) ? result.initialPaymentParts : [];
  const cashPesewas = parts
    .filter((part) => part.paymentMethod === "cash")
    .reduce((sum, part) => sum + part.amountPesewas, 0);
  const momoPesewas = parts
    .filter((part) => part.paymentMethod === "momo")
    .reduce((sum, part) => sum + part.amountPesewas, 0);
  const paidPesewas = cashPesewas + momoPesewas;
  if (paidPesewas !== (result.initialPaymentPesewas ?? 0)) {
    throw new RangeError("The credit sale payment parts do not match the recorded payment.");
  }
  if (!Number.isSafeInteger(result.totalDebtPesewas) || result.totalDebtPesewas < 0) {
    throw new RangeError("The remaining credit balance is invalid.");
  }

  if (result.debtAfter === undefined) {
    throw new TypeError("The reconciled credit balance is required for the receipt.");
  }
  // The plan as it stands after the sale (debtAfter); without a plan, the sale's own due date.
  const debt = result.debtAfter?.isInstallmentPlan
    ? result.debtAfter
    : { isInstallmentPlan: false, dueDate: result.installmentPlan ? "" : result.dueDate ?? "" };
  return {
    shopName: shop,
    shopDetails,
    receiptNo: transaction.receipt_no,
    timestamp: transaction.createdAt,
    items: receiptItems(owedSaleLines(transaction), transaction),
    totalPesewas: result.amountPesewas,
    cashPesewas,
    momoPesewas,
    owedPesewas: result.amountPesewas - paidPesewas,
    dueDate: debt.isInstallmentPlan ? "" : debt.dueDate,
    nowOwesPesewas: result.totalDebtPesewas,
    debt,
    // Its PDF takes the words of its text (creditSaleSummary), not those of a sale on 30.
    savedAsCredit: true
  };
}

export function buildCreditSaleReceipt(result, shopName, options = {}) {
  const sale = creditSaleReceiptFields(result, shopName, options);
  return [
    ...receiptHead(sale.shopName, sale),
    formatDateTime(sale.timestamp),
    ...itemBlock(itemBlockLines(sale.items)),
    ...creditSaleSummary(sale).map(([label, figure]) => `${label}: ${figure}`),
    ...receiptDueLines(sale.debt, sale.nowOwesPesewas),
    "Thank you!"
  ].join("\n");
}

export function isReceiptTemplatesEnabled() {
  return FEATURE_FLAGS.SHOW_POS_RECEIPTS === true;
}

// With the flag off, the receipts that shipped before the templates keep working unchanged.
export function getSaleReceiptText(transaction, shopName, options = {}, enabled = isReceiptTemplatesEnabled()) {
  return enabled
    ? buildSaleReceiptFromTransaction(transaction, shopName, options)
    : buildSaleReceiptMessage(transaction, shopName);
}
