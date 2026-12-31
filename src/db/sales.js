import { createId } from "../lib/ids.js";
import { saleLines } from "../lib/itemProfit.js";
import { normalizeSaleItems, totalSaleItemsPesewas, withPriceLevel } from "../lib/saleItems.js";
import { isInUndoWindow, UNDO_WINDOW_MS } from "../lib/undoWindow.js";
import { getMomoConfirmedPesewas, getMomoDetails, getMomoVerification, MOMO_VERIFICATION } from "../pos/momoMapping.js";
import { isUndoableCashSale } from "../pos/saleView.js";
import { getFinancialDateRange } from "../utils/financials.js";
import { hasLiveReturn, RETURN, RETURN_UNDO } from "../utils/returnsCounted.js";
import { runIdempotentSave } from "./saveAttempts.js";
import { db } from "./db.js";
import { addEvent, isOtherSellerChosen } from "./envelope.js";
import { assertCan, OwnerOnlyError } from "./ownerOnly.js";
import { takeReceiptNo } from "./receiptNumber.js";
import { withCostAtSale } from "./products.js";
import { runTransactionWithTimeout } from "./runTransactionWithTimeout.js";
import { isCountedSince, productIdsOfLines, recomputeOnHand, withStockAtSale, writeStockAfterSale } from "./onHand.js";

// From the strip, or the wide Sale recorded: undoExpiresAt = the sale’s save time + this.
export const CASH_SALE_UNDO_WINDOW_MS = UNDO_WINDOW_MS;

// Why a cash sale was not undone. Nothing was written. `code` is one of UNDO_SALE_ERROR; a person who may
// not undo gets OwnerOnlyError, whose code is notAllowed.
export const UNDO_SALE_ERROR = Object.freeze({
  notFound: "notFound",
  notCash: "notCash",
  alreadyUndone: "alreadyUndone",
  expired: "expired",
  otherDay: "otherDay",
  countedSince: "countedSince",
  returned: "returned",
  notAllowed: "notAllowed"
});

export class UndoSaleError extends Error {
  constructor(code) {
    super(`The sale was not undone: ${code}.`);
    this.name = "UndoSaleError";
    this.code = code;
  }
}

export async function recordCashSale({
  amountPesewas,
  cashReceivedPesewas = amountPesewas,
  momoReceivedPesewas = 0,
  saleItems = [],
  parts = null,
  priceLevelId,
  attemptId,
  now = Date.now()
}) {
  assertCan("sell");
  const items = withPriceLevel(normalizeSaleItems(saleItems), priceLevelId);
  if (!Number.isSafeInteger(amountPesewas) || amountPesewas <= 0) {
    throw new TypeError("Sale amount must be a positive whole-pesewa amount.");
  }
  if (!Number.isSafeInteger(cashReceivedPesewas) || cashReceivedPesewas < 0 ||
    !Number.isSafeInteger(momoReceivedPesewas) || momoReceivedPesewas < 0 ||
    cashReceivedPesewas + momoReceivedPesewas !== amountPesewas) {
    throw new TypeError("Cash and MoMo payments must add up to the sale amount.");
  }
  if (items.length && totalSaleItemsPesewas(items) !== amountPesewas) {
    throw new TypeError("Item totals must match the sale amount.");
  }
  const paymentMethod = cashReceivedPesewas > 0 && momoReceivedPesewas > 0
    ? "split"
    : momoReceivedPesewas > 0 ? "momo" : "cash";
  const momoVerification = momoReceivedPesewas > 0
    ? getMomoVerification(parts) || MOMO_VERIFICATION.merchantConfirmed
    : "";
  // What 62 confirmed for the MoMo part, next to what is saved (refuses a part saved for more).
  const momoConfirmedPesewas = momoReceivedPesewas > 0 ? getMomoConfirmedPesewas(parts, momoReceivedPesewas) : undefined;
  const transaction = {
    id: createId(),
    type: "sale",
    amountPesewas,
    total_amount: amountPesewas,
    payment_method: paymentMethod,
    paymentType: paymentMethod,
    cashReceivedPesewas,
    momoReceivedPesewas,
    ...(momoVerification && getMomoDetails(momoVerification, momoConfirmedPesewas)),
    customer_name: "",
    customer_phone: "",
    items_json: JSON.stringify(items),
    ...(priceLevelId && { priceLevelId }),
    note: "",
    createdAt: now,
    updatedAt: now
  };
  // D11: the same attemptId with the same sale returns the first save; nothing is added twice.
  return runIdempotentSave({
    db,
    tables: [db.transactions, db.products, db.stockEvents, db.meta],
    attemptId,
    content: { amountPesewas, cashReceivedPesewas, momoReceivedPesewas, saleItems: items, momoVerification, momoConfirmedPesewas, ...(priceLevelId && { priceLevelId }) },
    now
  }, async () => {
    // Each line keeps the item's cost at the time of sale and, for a tracked item, the stock it saw
    // (read in this same transaction). Stock never blocks or changes the sale.
    const savedItems = await withStockAtSale(await withCostAtSale(items));
    transaction.items_json = JSON.stringify(savedItems);
    // rules_global.receipt_identity: this phone's next number, taken with the sale (none without a
    // letter or a shop code yet).
    const receiptNo = await takeReceiptNo(db);
    if (receiptNo) transaction.receipt_no = receiptNo;
    await addEvent(db.transactions, transaction);
    await writeStockAfterSale(savedItems);
    return transaction;
  });
}

function findSaleReversal(saleId) {
  return db.transactions.where("type").equals("income_reversal")
    .filter((record) => record.reversalOfTransactionId === saleId).first();
}

// Why Details may not undo this sale now: another local day, counted since, or null when it may.
async function detailsRefusal(sale, productIds, now) {
  const day = getFinancialDateRange("day", "", "", new Date(sale.createdAt));
  if (now < day.start || now >= day.end) return UNDO_SALE_ERROR.otherDay;
  return await isCountedSince(db, sale.createdAt, productIds) ? UNDO_SALE_ERROR.countedSince : null;
}

// What a screen that shows a cash sale asks: was it undone, and why Details may not undo it now. Reads only;
// undoCashSale checks both again.
export async function saleUndoState(sale, now = Date.now()) {
  if (await findSaleReversal(sale.id)) return { undone: true, refusal: null };
  if (await isReturned(sale.id)) return { undone: false, returned: true, refusal: null };
  return { undone: false, refusal: await detailsRefusal(sale, productIdsOfLines(saleLines(sale)), now) };
}

// A return of the sale that stands: it is undone first (returns-design.md R10).
async function isReturned(saleId) {
  return hasLiveReturn(saleId, { transactions: await db.transactions.where("type").anyOf(RETURN, RETURN_UNDO).toArray() });
}

// rules_global.undo_cash_sale points 1 to 4 and 9: the owner undoes a cash sale. One new record, an
// income_reversal that names the sale and is dated now, and the on-hand of its items worked out again.
// The sale stays as it is, its receipt number and the receipt counter too. No stock event: on hand leaves
// a reversed sale out, so an event would give the goods back twice.
// from: "strip" (within 10 seconds of the save) or "details" (on the sale’s own local day, and only while
// none of its items was counted or adjusted after it).
export async function undoCashSale(saleId, { from, now = Date.now() } = {}) {
  if (from !== "strip" && from !== "details") throw new TypeError("Undo of a sale needs to know where it was asked: strip or details.");
  assertCan("correct_debts");
  if (await isOtherSellerChosen(db)) throw new OwnerOnlyError();

  return runTransactionWithTimeout(db, [db.transactions, db.products, db.stockEvents], async () => {
    const sale = saleId ? await db.transactions.get(saleId) : undefined;
    if (!sale) throw new UndoSaleError(UNDO_SALE_ERROR.notFound);
    if (!isUndoableCashSale(sale)) throw new UndoSaleError(UNDO_SALE_ERROR.notCash);
    if (await findSaleReversal(sale.id)) throw new UndoSaleError(UNDO_SALE_ERROR.alreadyUndone);
    if (await isReturned(sale.id)) throw new UndoSaleError(UNDO_SALE_ERROR.returned);

    const productIds = productIdsOfLines(saleLines(sale));
    if (from === "strip") {
      if (!isInUndoWindow(sale.createdAt, now)) throw new UndoSaleError(UNDO_SALE_ERROR.expired);
    } else {
      const refusal = await detailsRefusal(sale, productIds, now);
      if (refusal) throw new UndoSaleError(refusal);
    }

    const reversalId = createId();
    await addEvent(db.transactions, {
      id: reversalId,
      type: "income_reversal",
      reversalOfTransactionId: sale.id,
      reversalOf: sale.id,
      amountPesewas: sale.amountPesewas,
      total_amount: sale.total_amount,
      payment_method: "cash",
      items_json: "[]",
      note: "",
      createdAt: now,
      updatedAt: now
    });
    await recomputeOnHand(productIds);
    return { saleId: sale.id, reversalId, amountPesewas: sale.amountPesewas };
  });
}
