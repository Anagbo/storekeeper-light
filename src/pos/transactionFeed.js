import { displayName } from "../lib/displayName.js";
import { formatGhs } from "../lib/money.js";
import { getDebtAdjustmentReasonLabel } from "../utils/customerDebtHistory.js";
import { posText as t } from "./startTexts.js";
import { getTransactionTimestamp } from "./money.js";
import { isUndoableCashSale, isViewableSale } from "./saleView.js";
import { addedToDebtGivenPesewas, isCountedReturn, isDebtPaymentRecord, isKnownKind, paidWhenAddedByEvent, paidWhenAddedIds } from "../utils/financials.js";

const SALE_TYPES = new Set(["sale", "cash_sale", "credit_sale", "installment_sale", "installment_addon"]);

function getAmount(transaction) {
  const amount = transaction.type === "manual_debt"
    ? transaction.creditExtendedPesewas ?? transaction.amountPesewas ?? transaction.total_amount
    : transaction.amountPesewas ?? transaction.total_amount;
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new RangeError(`Transaction ${transaction.id ?? "(unknown)"} has an invalid pesewa amount.`);
  }
  return amount;
}

function getOptionalAmount(value, fallback, description) {
  const amount = value ?? fallback;
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new RangeError(`${description} must be a non-negative integer number of pesewas.`);
  }
  return amount;
}


// The balance a correction left (stored on the event; older events give it as previous + delta).
function getAdjustmentNewBalance(transaction) {
  const stored = transaction.newBalancePesewas ??
    (Number.isSafeInteger(transaction.previousBalancePesewas) && Number.isSafeInteger(transaction.deltaPesewas)
      ? transaction.previousBalancePesewas + transaction.deltaPesewas
      : null);
  return Number.isSafeInteger(stored) && stored >= 0 ? stored : null;
}

function getPaymentMethod(transaction) {
  const method = transaction.payment_method ?? transaction.paymentType;
  return method === "momo" || method === "telecel_cash" ? "momo" : "cash";
}

// rules_global.undo_cash_sale point 7: a cash sale that was undone, for the muted row on 24. It has its own kind and
// carries no money except the sale's amount to show: every received, owed and paid part is 0, so no total made from
// rows can count it.
function undoneSaleRow(transaction) {
  return {
    id: transaction.id,
    undone: true,
    viewable: true,
    timestamp: getTransactionTimestamp(transaction),
    kind: "undone",
    isSale: true,
    isCredit: false,
    amountPesewas: getAmount(transaction),
    cashReceivedPesewas: 0,
    owedPesewas: 0,
    paymentMethod: "cash",
    cashPesewas: 0,
    momoPesewas: 0,
    customerName: "",
    supplierName: "",
    soldBy: transaction.soldBy ?? null,
    sellerId: (typeof transaction.soldBy === "string" && transaction.soldBy) || transaction.actorId || null,
    category: "",
    adjustmentDeltaPesewas: 0,
    adjustmentNewBalancePesewas: null,
    adjustmentReason: ""
  };
}

// supplierNames: a Map of supplier id to stored name, so a stock purchase on credit can say who
// is owed ("You owe Kofi wholesale"). Every reversed record is left out, except that an undone cash sale
// comes back as a row with undone: true.
// A kind the money totals do not count has no row. Money paid back for returned goods is a row of Money spent (the chip
// Refund), so the rows add up to Spent; a return that only took off a debt moved no money and has none.
const asSpending = (record) => {
  if (!isCountedReturn(record)) return [record];
  return record.paidBackPesewas > 0 ? [{ ...record, type: "expense", category: "refund", amountPesewas: record.paidBackPesewas }] : [];
};

export function createPosTransactionRows(records, supplierNames = new Map()) {
  const transactions = records.filter(isKnownKind).flatMap(asSpending);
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
  const paidWhenAdded = paidWhenAddedIds(transactions);
  const paidByEvent = paidWhenAddedByEvent(transactions, paidWhenAdded);
  const isUndoneSale = (transaction) => reversedTransactionIds.has(transaction.id) && isUndoableCashSale(transaction);
  const rows = transactions.filter((transaction) => isUndoneSale(transaction) || (
    transaction.type !== "income_reversal" &&
    !reversedTransactionIds.has(transaction.id) &&
    !reversedCollectionIds.has(transaction.collectionId)
  )).map((transaction) => {
    if (isUndoneSale(transaction)) return undoneSaleRow(transaction);
    const amountPesewas = getAmount(transaction);
    const timestamp = getTransactionTimestamp(transaction);
    const isExpense = transaction.type === "expense" || transaction.type === "supplier_payment";
    const isSale = SALE_TYPES.has(transaction.type);
    const isCreditSale = transaction.type === "credit_sale" ||
      (transaction.type === "sale" && transaction.paymentType === "credit");
    const isInstallmentSale = transaction.type === "installment_sale" || transaction.type === "installment_addon";
    // A payment row: a debt payment (Paid back) or the part paid at the time of an Add to debt (Money in).
    const isPayment = paidWhenAdded.has(transaction.id) || isDebtPaymentRecord(transaction, paidWhenAdded);
    const isAdjustment = transaction.type === "debt_adjustment";
    const isDebtAdded = transaction.type === "manual_debt";
    const paymentMethod = getPaymentMethod(transaction);
    const paidExpensePesewas = isExpense
      ? getOptionalAmount(transaction.paidAmountPesewas, amountPesewas, "Expense payment")
      : 0;
    const owedExpensePesewas = isExpense
      ? getOptionalAmount(
          transaction.owedAmountPesewas,
          Math.max(0, amountPesewas - (transaction.paidAmountPesewas ?? amountPesewas)),
          "Expense payable"
        )
      : 0;
    const legacyInstallmentPaymentPesewas = getOptionalAmount(
      transaction.installmentPaymentPesewas,
      0,
      "Installment payment"
    );
    const cashReceivedPesewas = isInstallmentSale
      ? getOptionalAmount(
          transaction.cashReceivedPesewas,
          paymentMethod === "momo" ? 0 : legacyInstallmentPaymentPesewas,
          "Installment cash payment"
        ) + getOptionalAmount(
          transaction.momoReceivedPesewas,
          paymentMethod === "momo" ? legacyInstallmentPaymentPesewas : 0,
          "Installment MoMo payment"
        )
      : isCreditSale
        ? getOptionalAmount(transaction.cashReceivedPesewas, 0, "Credit sale payment")
        : isSale || isPayment
          ? amountPesewas
          : 0;
    // A plain sale paid with Cash and MoMo is stored with both parts (payment_method "split"):
    // the chips show each part, not the whole sale as Cash.
    const storedPlainSaleParts = isSale && !isCreditSale && !isInstallmentSale &&
      Number.isSafeInteger(transaction.cashReceivedPesewas) && Number.isSafeInteger(transaction.momoReceivedPesewas) &&
      transaction.cashReceivedPesewas >= 0 && transaction.momoReceivedPesewas >= 0 &&
      transaction.cashReceivedPesewas + transaction.momoReceivedPesewas === amountPesewas
      ? { cash: transaction.cashReceivedPesewas, momo: transaction.momoReceivedPesewas }
      : null;
    const cashPesewas = storedPlainSaleParts ? storedPlainSaleParts.cash : isInstallmentSale
      ? getOptionalAmount(
          transaction.cashReceivedPesewas,
          paymentMethod === "momo" ? 0 : legacyInstallmentPaymentPesewas,
          "Installment cash payment"
        )
      : (isSale || isPayment) && paymentMethod === "cash" ? cashReceivedPesewas : 0;
    const momoPesewas = storedPlainSaleParts ? storedPlainSaleParts.momo : isInstallmentSale
      ? getOptionalAmount(
          transaction.momoReceivedPesewas,
          paymentMethod === "momo" ? legacyInstallmentPaymentPesewas : 0,
          "Installment MoMo payment"
        )
      : (isSale || isPayment) && paymentMethod === "momo" ? cashReceivedPesewas : 0;
    // Given on credit of the row: a sale's unpaid part; an Add to debt's amount minus the part paid at the time.
    const owedPesewas = isInstallmentSale || isCreditSale
      ? getOptionalAmount(transaction.creditExtendedPesewas, amountPesewas - cashReceivedPesewas, "Credit extended")
      : isDebtAdded ? addedToDebtGivenPesewas(transaction, paidByEvent) : 0;
    const customerName = (transaction.customer_name ?? transaction.customerName ?? "").trim();
    const supplierName = isExpense && transaction.supplierId ? String(supplierNames.get(transaction.supplierId) ?? "").trim() : "";

    return {
      id: transaction.id,
      // layout_v2 point 11 (V2-4): a cash sale, a merchant-confirmed MoMo sale or a Cash + MoMo split opens 30 in
      // view mode from 24 on the phone; every other row stays not a button.
      viewable: !isPayment && isViewableSale(transaction),
      timestamp,
      kind: isExpense
        ? paidExpensePesewas > 0 || owedExpensePesewas === 0 ? "spent" : "credit"
      : isPayment ? "payment" : isSale ? "sold" : isAdjustment ? "adjustment" : isDebtAdded ? "debt_added" : "other",
      isSale,
      isCredit: isDebtAdded || owedPesewas > 0 || owedExpensePesewas > 0,
      amountPesewas: isExpense
        ? paidExpensePesewas > 0 ? paidExpensePesewas : owedExpensePesewas
        : isCreditSale && cashReceivedPesewas === 0
          ? owedPesewas
          : amountPesewas,
      cashReceivedPesewas,
      owedPesewas: owedPesewas + owedExpensePesewas,
      paymentMethod,
      collectionId: transaction.collectionId,
      cashPesewas: isPayment || isSale ? cashPesewas : 0,
      momoPesewas: isPayment || isSale ? momoPesewas : 0,
      customerName,
      supplierName,
      // Who sold or took the payment on a shared phone (24 "Sold by {name}"); nothing else carries it.
      soldBy: isSale || isPayment ? transaction.soldBy ?? null : null,
      // SELLER TAG ON EVERY PHONE: the seller id, or the record's author when it has none (a phone that
      // is not shared). Only ever compared and looked up, never shown.
      sellerId: isSale || isPayment ? (typeof transaction.soldBy === "string" && transaction.soldBy) || transaction.actorId || null : null,
      category: transaction.category ?? transaction.expenseCategory ?? transaction.note ?? "",
      adjustmentDeltaPesewas: isAdjustment ? transaction.deltaPesewas : 0,
      adjustmentNewBalancePesewas: isAdjustment ? getAdjustmentNewBalance(transaction) : null,
      adjustmentReason: isAdjustment
        ? transaction.reasonNote?.trim() || getDebtAdjustmentReasonLabel(transaction.reasonCode)
        : ""
    };
  });
  const groupedRows = [];
  const collectionRows = new Map();
  for (const row of rows) {
    if (row.kind !== "payment" || !row.collectionId) {
      groupedRows.push(row);
      continue;
    }
    const existing = collectionRows.get(row.collectionId);
    if (!existing) {
      collectionRows.set(row.collectionId, row);
      groupedRows.push(row);
      continue;
    }
    existing.amountPesewas += row.amountPesewas;
    existing.cashReceivedPesewas += row.cashReceivedPesewas;
    existing.cashPesewas += row.cashPesewas;
    existing.momoPesewas += row.momoPesewas;
    if (!Number.isSafeInteger(existing.amountPesewas) || !Number.isSafeInteger(existing.cashReceivedPesewas)) {
      throw new RangeError("A collection total exceeds the safe integer range.");
    }
  }
  return groupedRows.sort((left, right) => right.timestamp - left.timestamp);
}

// 24 (redesign 11 Nov 2026): what one row shows. Money in is money actually received today, so a
// sale's amount is what was received (+); the owed part is a pink person chip. A credit-only sale
// shows its amount with no sign (nothing was received). The sum of the "+" amounts equals Money in.
//   tone: "in" (green, +), "spent" (amber-brown, −), "credit" (dark red, no sign), "neutral", "undone" (the whole
//   row muted, no sign: an undone cash sale).
//   chips: { kind: "payment" | "person" | "category" | "credit", label, owes? }
// Calmer colours (20 Nov 2026): a person chip is pink only when it says someone owes money (owes: true:
// "{Name} owes GH₵x", "{Name} owes GH₵x now", "You owe {Supplier} GH₵x"); a chip with only the name is neutral.
export function describeTransactionRow(row) {
  const name = displayName(row.customerName);
  const person = (label) => ({ kind: "person", label });
  const owing = (label) => ({ kind: "person", label, owes: true });
  const paymentChips = () => [
    ...(row.cashPesewas > 0 ? [{ kind: "payment", label: `${t("transactions.tag.cash")} ${formatGhs(row.cashPesewas)}` }] : []),
    ...(row.momoPesewas > 0 ? [{ kind: "payment", label: `${t("transactions.tag.momo")} ${formatGhs(row.momoPesewas)}` }] : [])
  ];
  if (row.kind === "undone") {
    return { title: t("transactions.row.sale"), amountPesewas: row.amountPesewas, tone: "undone", chips: [{ kind: "undone", label: t("saleUndo.undone") }] };
  }
  if (row.kind === "sold") {
    const received = row.cashReceivedPesewas;
    if (row.owedPesewas > 0 && received === 0) {
      // Wiring 24 "Credit rows look the same" (15 Nov 2026): the chip carries the amount, like Stock on credit.
      return {
        title: t("transactions.row.soldOnCredit"),
        amountPesewas: row.owedPesewas,
        tone: "credit",
        chips: [owing(t("transactions.row.owes", { name: name || t("home.unnamedCustomer"), amount: formatGhs(row.owedPesewas) }))]
      };
    }
    if (row.owedPesewas > 0) {
      return {
        title: t("transactions.row.saleOf", { amount: formatGhs(received + row.owedPesewas) }),
        amountPesewas: received,
        tone: "in",
        chips: [...paymentChips(), owing(t("transactions.row.owes", { name: name || t("home.unnamedCustomer"), amount: formatGhs(row.owedPesewas) }))]
      };
    }
    return { title: t("transactions.row.sale"), amountPesewas: received, tone: "in", chips: paymentChips() };
  }
  if (row.kind === "payment") {
    return { title: t("transactions.row.paymentCollected"), amountPesewas: row.amountPesewas, tone: "in", chips: [...paymentChips(), ...(name ? [person(name)] : [])] };
  }
  if ((row.kind === "spent" || row.kind === "credit") && row.owedPesewas > 0) {
    // Stock bought on credit (wiring 24, 11 Nov 2026; only stock can be owed to a supplier).
    // Nothing paid now: "Stock on credit", dark red, no sign. Part paid: "Stock", the amount paid
    // now with a minus. Either way a pink "You owe {Supplier} GH₵x" chip with what is still owed
    // (credit rows look the same, 15 Nov 2026).
    const supplier = displayName(row.supplierName) || t("expense.supplier");
    if (row.kind === "credit") {
      return { title: t("transactions.row.stockOnCredit"), amountPesewas: row.owedPesewas, tone: "credit", chips: [owing(t("transactions.row.youOweAmount", { name: supplier, amount: formatGhs(row.owedPesewas) }))] };
    }
    return {
      title: t("transactions.row.stock"),
      amountPesewas: row.amountPesewas,
      tone: "spent",
      chips: [owing(t("transactions.row.youOweAmount", { name: supplier, amount: formatGhs(row.owedPesewas) }))]
    };
  }
  if (row.kind === "spent" || row.kind === "credit") {
    const category = categoryLabel(row.category);
    const chips = category ? [{ kind: "category", label: category }] : [];
    return { title: t("transactions.row.spent"), amountPesewas: row.amountPesewas, tone: "spent", chips };
  }
  if (row.kind === "debt_added") {
    return { title: t("transactions.row.addedToDebt"), amountPesewas: row.amountPesewas, tone: "credit", chips: name ? [person(name)] : [] };
  }
  if (row.kind === "adjustment") {
    // Wiring 24 (14 Nov 2026): a correction only lowers a balance and moves no money, so the
    // amount it was lowered by is plain dark text with no sign. The person chip gives the new
    // balance; a grey chip gives the reason. The accessible name says "lowered by".
    const lowered = Math.abs(row.adjustmentDeltaPesewas ?? 0);
    const who = name || t("home.unnamedCustomer");
    const personLabel = row.adjustmentNewBalancePesewas === null
      ? who
      : t("transactions.row.owesNow", { name: who, amount: formatGhs(row.adjustmentNewBalancePesewas) });
    const title = t("transactions.row.balanceCorrected");
    // Pink only while money is still owed: "{Name} owes GH₵0.00 now" is a neutral chip.
    const chips = [row.adjustmentNewBalancePesewas > 0 ? owing(personLabel) : person(personLabel), ...(row.adjustmentReason ? [{ kind: "reason", label: row.adjustmentReason }] : [])];
    return {
      title,
      amountPesewas: lowered,
      tone: "neutral",
      chips,
      ariaLabel: [`${title}, ${t("transactions.row.loweredBy", { amount: formatGhs(lowered) })}`, ...chips.map(({ label }) => label)].join(". ")
    };
  }
  return { title: "", amountPesewas: row.amountPesewas, tone: "neutral", chips: [] };
}

// Wide Home small table (wiring 22 Home row 3): the rows of 24 (createPosTransactionRows), each cut to
// What, Money in, Owed and Spent, with 24's wording and colours (the tone of describeTransactionRow).
//   Money in: what was received (a sale's paid part, a collection), green with +.
//   Owed: what was given on credit (a sale's unpaid part, a debt added less its part paid then), dark red; a balance correction's
//     amount lowered, plain dark with no sign (it moves no money).
//   Spent: money spent, amber-brown with −; stock bought on credit, dark red with no sign.
// Every row shows its amount somewhere. Nothing is computed that 24 does not already show.
export function describeHomeTableRow(row) {
  const view = describeTransactionRow(row);
  const moneyInPesewas = row.kind === "sold" ? row.cashReceivedPesewas : row.kind === "payment" ? row.amountPesewas : 0;
  const isCorrection = row.kind === "adjustment";
  // An Add to debt gives on credit only the part not paid at the time (its paid part is a payment row).
  const owedPesewas = row.kind === "sold" || row.kind === "debt_added" ? row.owedPesewas : isCorrection ? view.amountPesewas : 0;
  const isSpent = row.kind === "spent" || row.kind === "credit";
  return {
    title: view.title,
    moneyInPesewas,
    owedPesewas,
    owedTone: isCorrection ? "neutral" : "credit",
    spentPesewas: isSpent ? view.amountPesewas : 0,
    spentTone: isSpent ? view.tone : "spent"
  };
}

function categoryLabel(category) {
  const text = String(category ?? "").trim();
  const key = `transactions.category.${text.toLowerCase()}`;
  return ["stock", "transport", "rent", "utilities", "refund", "other"].includes(text.toLowerCase()) ? t(key) : text;
}

// What a salesperson may see of the records: no money spent (nor paid back), stock on credit or paid to a supplier.
export function withoutMoneySpent(transactions) {
  return transactions.filter((record) => record.type !== "expense" && record.type !== "supplier_payment" && !isCountedReturn(record));
}

// 24 "Mine": the records of one person. On a shared phone only soldBy says who it was; on any other
// phone soldBy, or actorId when soldBy is empty. Every reversal is kept, whoever made it: it shows no
// row and adds to no total, it only cancels the record it reverses.
// `aliases`: the ids the same person had before a server reset (src/db/accountAliases.js), theirs too.
export function recordsOfPerson(records, personId, shared, aliases = []) {
  const ids = new Set([personId, ...aliases]);
  return records.filter((record) => record.type === "income_reversal" ||
    (Boolean(personId) && ids.has(shared ? record.soldBy : record.soldBy || record.actorId)));
}

// 24 on a shared phone: each sale or payment row gets the name its soldBy has on the stored seller
// list. An unknown id or no soldBy: no name, so no tag. `aliases` ({ userId, previous }): the earlier ids
// of one account get that account's name.
export function withSellerNames(rows, sellers, aliases = null) {
  const names = new Map(sellers.map((seller) => [seller.userId, seller.name]));
  const aliasName = aliases ? names.get(aliases.userId) : null;
  if (aliasName) for (const id of aliases.previous ?? []) if (!names.has(id)) names.set(id, aliasName);
  return rows.map((row) => (names.get(row.soldBy) ? { ...row, soldByName: names.get(row.soldBy) } : row));
}

// 24 SELLER TAG ON EVERY PHONE (12 Dec 2026), a phone that is not shared: only when the shop has more
// than one seller, a sale or payment row by someone other than the signed-in person (`myIds`: their id
// and their ids before a server reset) gets "Sold by {name}". A name this phone does not know: "Sold by
// a salesperson" on the owner's phone (soldByUnknown), no tag on a salesperson's phone. Never an id.
export function withSellerTags(rows, { myIds = [], names = new Map(), multiple = false, owner = false } = {}) {
  if (!multiple) return rows;
  const mine = new Set(myIds.filter(Boolean));
  return rows.map((row) => {
    if (!row.sellerId || mine.has(row.sellerId)) return row;
    const name = names.get(row.sellerId);
    if (typeof name === "string" && name.trim()) return { ...row, soldByName: name };
    return owner ? { ...row, soldByUnknown: true } : row;
  });
}

// "The shop has more than one seller": the kept staff list or the remembered sellers of this phone's
// sales name someone besides the signed-in person (decided 12 Dec 2026).
export function hasMoreThanOneSeller({ myIds = [], staffIds = [], saleSellerIds = [] } = {}) {
  const mine = new Set(myIds.filter(Boolean));
  return [...staffIds, ...saleSellerIds].some((id) => typeof id === "string" && id && !mine.has(id));
}

export function filterPosTransactionRows(rows, filter) {
  if (filter === "sold") return rows.filter((row) => row.isSale);
  if (filter === "spent") return rows.filter((row) => row.kind === "spent");
  // Credit (wiring 24, 14 Nov 2026): every row that changes what people owe.
  if (filter === "credit") return rows.filter((row) => row.isCredit || row.kind === "payment" || row.kind === "adjustment");
  if (filter !== "all") throw new TypeError(`Unknown transaction filter: ${filter}`);
  return rows;
}
