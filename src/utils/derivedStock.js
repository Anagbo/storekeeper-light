import { isRecordId } from "../lib/ids.js";
import { countSaleReturns, jsonLines, liveReturnsBySale } from "./returnsCounted.js";

// Data model 1F (target-data-model.md section 12): what a tracked item has on hand is derived from
// events, like a person's balance (section 5). Every stock event carries signedQuantityMilli: plus
// adds to what is on hand, minus takes away. A sale line of the item takes its quantityMilli away.
// A mistake is fixed by a reversal (the opposite sign, `reversalOf` pointing at the original); both
// stay, so the plain sum is right.
//
// Kinds:
// - "in": stock arrived (optional supplierId and unitCostPesewas). signedQuantityMilli > 0.
// - "count": the owner counted countedQuantityMilli. signedQuantityMilli is counted minus the on-hand
//   at that moment, so the sum stays valid when other events arrive later.
// - "adjust": damaged, lost, expired, own use (`own_use`), a correction or other (`reason`). Any
//   non-zero sign.
export const STOCK_EVENT_KINDS = Object.freeze(["in", "count", "adjust"]);
export const STOCK_ADJUST_REASONS = Object.freeze(["damaged", "lost", "expired", "own_use", "correction", "other"]);

// The transaction types whose item lines take stock away.
const SALE_TYPES = Object.freeze(["sale", "cash_sale", "credit_sale", "installment_sale", "installment_addon"]);
export const STOCK_SALE_TYPES = SALE_TYPES;

// arrivedAt is never before 1 Jan 2020 (UTC).
const ARRIVED_AT_FLOOR = Date.UTC(2020, 0, 1);

function isQuantity(value, { positive = false } = {}) {
  return Number.isSafeInteger(value) && (positive ? value > 0 : value >= 0);
}

// The reason a stock event is not valid, or "" when it is. A reversal carries the kind of the event
// it reverses and the opposite sign; it needs no reason or count of its own.
export function stockEventProblem(record) {
  if (!record || typeof record !== "object") return "not a record";
  if (!isRecordId(record.productId)) return "no productId";
  if (!STOCK_EVENT_KINDS.includes(record.kind)) return "unknown kind";
  if (!Number.isSafeInteger(record.signedQuantityMilli)) return "invalid signedQuantityMilli";
  if (record.supplierId !== undefined && record.supplierId !== null && !isRecordId(record.supplierId)) return "invalid supplierId";
  if (record.unitCostPesewas !== undefined && record.unitCostPesewas !== null && !isQuantity(record.unitCostPesewas)) return "invalid unitCostPesewas";
  // Stock batches (all optional): the delivery a line came with, opening stock, and the day it arrived.
  if (record.deliveryId !== undefined && (typeof record.deliveryId !== "string" || !record.deliveryId)) return "invalid deliveryId";
  if (record.opening !== undefined && record.opening !== true) return "invalid opening";
  if (record.arrivedAt !== undefined) {
    if (!Number.isSafeInteger(record.arrivedAt) || record.arrivedAt < ARRIVED_AT_FLOOR) return "invalid arrivedAt";
    if (Number.isFinite(record.createdAt) && record.arrivedAt > record.createdAt) return "invalid arrivedAt";
  }
  if (record.reversalOf !== undefined && record.reversalOf !== null) {
    if (!isRecordId(record.reversalOf)) return "invalid reversalOf";
    return "";
  }
  if (record.kind === "in" && !isQuantity(record.signedQuantityMilli, { positive: true })) return "stock in must be more than zero";
  if (record.kind === "count" && !isQuantity(record.countedQuantityMilli)) return "invalid countedQuantityMilli";
  // A count may say why it was lower, in the same field as an adjustment's reason.
  if (record.kind === "count" && record.reason !== undefined && !STOCK_ADJUST_REASONS.includes(record.reason)) return "unknown reason";
  if (record.kind === "adjust") {
    if (!STOCK_ADJUST_REASONS.includes(record.reason)) return "unknown reason";
    if (record.signedQuantityMilli === 0) return "an adjustment cannot be zero";
  }
  return "";
}

function add(total, amount) {
  const sum = total + amount;
  if (!Number.isSafeInteger(sum)) throw new RangeError("The stock quantity is too large.");
  return sum;
}

// What came back to the shelf of a sale, by line: it was not sold after all. A damaged piece stays sold, so it
// moves nothing (no stock event is written for either).
function shelfMilliByLine(sale, returns) {
  const back = new Map();
  for (const { lines } of countSaleReturns(sale, returns)) {
    for (const { lineIndex, quantityMilli, destination } of lines) {
      if (destination === "shelf") back.set(lineIndex, (back.get(lineIndex) ?? 0) + quantityMilli);
    }
  }
  return back;
}

export function collectSaleReversals(transactions, reversed = new Set()) {
  for (const { reversalOf, reversalOfTransactionId } of transactions) {
    if (reversalOf) reversed.add(reversalOf);
    if (reversalOfTransactionId) reversed.add(reversalOfTransactionId);
  }
  return reversed;
}

// returnsBySale: the returns that stand (liveReturnsBySale), for what is on hand. Without it a sale counts as it was
// sold (the best sellers).
export function addSoldMilliByProduct(sold, transactions, wanted, reversed, returnsBySale = null) {
  for (const transaction of transactions) {
    if (!SALE_TYPES.includes(transaction.type) || reversed.has(transaction.id)) continue;
    const returns = returnsBySale?.get(transaction.id);
    const back = returns && shelfMilliByLine(transaction, returns);
    for (const [index, line] of jsonLines(transaction.items_json).entries()) {
      if (!isRecordId(line?.productId) || (wanted && !wanted.has(line.productId))) continue;
      if (!isQuantity(line.quantityMilli)) continue;
      sold.set(line.productId, add(sold.get(line.productId) ?? 0, line.quantityMilli - (back?.get(index) ?? 0)));
    }
  }
  return sold;
}

// What each sale took away, per productId: the sum of quantityMilli of the item lines over sales that
// were not reversed, less what came back to the shelf.
export function soldMilliByProduct(transactions = [], productIds = null) {
  const wanted = productIds ? new Set(productIds) : null;
  return addSoldMilliByProduct(new Map(), transactions, wanted, collectSaleReversals(transactions), liveReturnsBySale(transactions));
}

// On hand per productId = the sum of signedQuantityMilli of its stock events minus what its sales
// took away. Every listed product gets a value (0 when nothing happened). The result is the full sum:
// no baseline from a count, so it is right whatever order events arrive in (a restore, a sync).
export function deriveOnHand({ productIds, stockEvents = [], transactions = [], soldByProduct }) {
  const onHand = new Map(productIds.map((id) => [id, 0]));
  for (const event of stockEvents) {
    if (!onHand.has(event.productId) || !Number.isSafeInteger(event.signedQuantityMilli)) continue;
    onHand.set(event.productId, add(onHand.get(event.productId), event.signedQuantityMilli));
  }
  for (const [productId, soldMilli] of soldByProduct ?? soldMilliByProduct(transactions, productIds)) {
    onHand.set(productId, add(onHand.get(productId), -soldMilli));
  }
  return onHand;
}
