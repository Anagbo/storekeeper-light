import { db as defaultDb } from "./db.js";
import { isDeleted, isOtherSellerChosen, updateThing, writeCache } from "./envelope.js";
import { assertCan, OwnerOnlyError } from "./ownerOnly.js";
import { arrivedAtInLimits } from "../lib/arrivedOn.js";
import { runTransactionWithTimeout } from "./runTransactionWithTimeout.js";
import { updateProduct } from "./products.js";
import { createId, isRecordId } from "../lib/ids.js";
import { isInUndoWindow } from "../lib/undoWindow.js";
import { newestDelivery } from "../utils/stockBatches.js";
import {
  addStockCount,
  isCountedSince,
  isTracked,
  itemCostForEvent,
  optionalText,
  recomputeOnHand,
  saveStockEvent,
  soldMilliFor,
  STOCK_PROBLEM,
  trackedProduct
} from "./onHand.js";

// What the stock screens write. The on-hand itself, and what a sale does to it, is in onHand.js, which is in the
// first load; this file is not.
export { addStockCount, isCountedSince, ON_HAND_RECOUNT_KEY, productIdsOfLines, recomputeOnHand, recountOnHandOnce, visitSaleBatches, withStockAtSale, writeStockAfterSale } from "./onHand.js";

function stockTables(database) {
  return [database.products, database.stockEvents, database.transactions];
}

// Stock arrived: adds quantityMilli. Optional supplierId and what was paid for one (unitCostPesewas).
export async function recordStockIn({ productId, quantityMilli, supplierId = null, unitCostPesewas = null, note = "", now = Date.now() }, database = defaultDb) {
  assertCan("receive_stock");
  if (unitCostPesewas !== null) assertCan("set_costs");
  return runTransactionWithTimeout(database, stockTables(database), async () => {
    await trackedProduct(productId, database);
    return saveStockEvent({
      productId,
      kind: "in",
      signedQuantityMilli: quantityMilli,
      ...(supplierId !== null && { supplierId }),
      ...(unitCostPesewas !== null && { unitCostPesewas }),
      note: optionalText(note),
      createdAt: now
    }, database);
  });
}

// The owner counted the item: the event keeps the count and, as its signed quantity, the count minus
// the on-hand at this moment (so the sum gives the count now and stays valid as events arrive later).
// A count that is lower may carry why (`reason`, one of STOCK_ADJUST_REASONS) on the same event; there
// is never a second event for it.
export async function recordStockCount({ productId, countedQuantityMilli, reason = null, note = "", now = Date.now() }, database = defaultDb) {
  assertCan("count_stock");
  return runTransactionWithTimeout(database, stockTables(database), () =>
    addStockCount({ productId, countedQuantityMilli, reason, note, now }, database));
}

// The delivery date is enforced in Save as well as in the date input: a day that is today, later or more
// than 60 days back writes no arrivedAt (treated as today, silently).
// Stock arrived (80): one "in" event per line, all saved together or not at all. A line with a cost
// (unitCostPesewas) also makes it the item's current cost; a line without one leaves the cost alone.
// arrivedAt (optional, the start of the chosen day, only when it is not today) goes on every line; createdAt stays the save time.
// Returns the saved events. The array also carries `undo`, what undoStockArrivedSave needs, read in this same
// transaction and never stored: { deliveryId, lines: [{ stockEventId, productId, itemBefore, itemSet }] }.
// itemBefore: the item's cost and selling price before its line (a cost this phone may not see is null);
// itemSet: only the ones of the two that the line changed, as it set them.
export async function recordStockArrived({ lines, now = Date.now(), arrivedAt: askedAt = null }, database = defaultDb) {
  assertCan("receive_stock");
  const arrivedAt = arrivedAtInLimits(askedAt, now);
  if (!Array.isArray(lines) || !lines.length) throw new TypeError(STOCK_PROBLEM);
  // A salesperson records what arrived, never what was paid for it.
  if (lines.some(({ unitCostPesewas = null }) => unitCostPesewas !== null)) assertCan("set_costs");
  // A new selling price is an item edit (cost_price_check rule 1): it needs edit_items and a cost on the line.
  if (lines.some(({ newPricePesewas = null }) => newPricePesewas !== null)) assertCan("edit_items", "set_costs");
  // One id per Save: it groups the lines of one delivery.
  const deliveryId = createId();
  return runTransactionWithTimeout(database, stockTables(database), async () => {
    // rules_global.stock_saves_one_pass: every sale is read and parsed once for the whole Save, never per line.
    const soldMilli = await soldMilliFor(lines.map(({ productId }) => productId), database);
    const saved = [];
    const undoLines = [];
    for (const { productId, quantityMilli, unitCostPesewas = null, newPricePesewas = null } of lines) {
      const product = await trackedProduct(productId, database);
      // A blank "Paid for one" means the price did not change: the delivery cost is the item's cost.
      const eventCost = unitCostPesewas ?? itemCostForEvent(product);
      const itemBefore = { cost_price_pesewas: itemCostForEvent(product), defaultPricePesewas: product.defaultPricePesewas ?? null };
      const itemSet = {};
      const event = await saveStockEvent({
        productId,
        kind: "in",
        signedQuantityMilli: quantityMilli,
        deliveryId,
        ...(arrivedAt !== null && { arrivedAt }),
        ...(eventCost !== null && { unitCostPesewas: eventCost }),
        note: "",
        createdAt: now
      }, database, soldMilli);
      if (unitCostPesewas !== null && product.cost_price_pesewas !== unitCostPesewas) {
        await updateThing(database.products, productId, { cost_price_pesewas: unitCostPesewas });
        itemSet.cost_price_pesewas = unitCostPesewas;
      }
      // Empty or 0 keeps the price. A typed price goes through updateProduct, the code Edit item (40)
      // saves with, inside this same transaction (a failure here undoes the events too).
      if (newPricePesewas !== null && newPricePesewas !== 0) {
        if (unitCostPesewas === null) throw new TypeError(STOCK_PROBLEM);
        await updateProduct(productId, { name: product.name, pricePesewas: newPricePesewas });
        if (newPricePesewas !== product.defaultPricePesewas) itemSet.defaultPricePesewas = newPricePesewas;
      }
      saved.push(event);
      undoLines.push({ stockEventId: event.id, productId, itemBefore, itemSet });
    }
    return Object.assign(saved, { undo: { deliveryId, lines: undoLines } });
  });
}

// Count stock (81): one "count" event per item whose number differs, all saved together or not at all.
export async function recordStockCounts({ counts, now = Date.now() }, database = defaultDb) {
  assertCan("count_stock");
  if (!Array.isArray(counts) || !counts.length) throw new TypeError(STOCK_PROBLEM);
  return runTransactionWithTimeout(database, stockTables(database), async () => {
    // One read of the sales for the whole Save, as in recordStockArrived.
    const soldMilli = await soldMilliFor(counts.map(({ productId }) => productId), database);
    const saved = [];
    for (const { productId, countedQuantityMilli, reason = null } of counts) {
      const event = await addStockCount({ productId, countedQuantityMilli, reason, now, skipSame: true, soldMilli }, database);
      if (event) saved.push(event);
    }
    return saved;
  });
}

// Damaged, lost, expired, own use, a correction or other: plus or minus signedQuantityMilli, never zero.
export async function recordStockAdjust({ productId, signedQuantityMilli, reason, note = "", now = Date.now() }, database = defaultDb) {
  assertCan("count_stock");
  return runTransactionWithTimeout(database, stockTables(database), async () => {
    await trackedProduct(productId, database);
    return saveStockEvent({
      productId,
      kind: "adjust",
      signedQuantityMilli,
      reason,
      note: optionalText(note),
      createdAt: now
    }, database);
  });
}

function isReversed(stockEventId, database) {
  return database.stockEvents.where("reversalOf").equals(stockEventId).count().then(Boolean);
}

// A mistake: a new event with the opposite sign and reversalOf. The original stays as it was. An
// event is reversed once; a reversal is never reversed.
export async function reverseStockEvent({ stockEventId, note = "", now = Date.now() }, database = defaultDb) {
  assertCan("correct_debts");
  return runTransactionWithTimeout(database, stockTables(database), () =>
    addStockReversal({ stockEventId, note, now }, database));
}

// reverseStockEvent inside a transaction that is already open (products, stockEvents, transactions).
// soldMilli: the sales already read by a save of many lines; without it they are read here.
async function addStockReversal({ stockEventId, note = "", now, soldMilli = null }, database) {
  assertCan("correct_debts");
  const original = isRecordId(stockEventId) ? await database.stockEvents.get(stockEventId) : null;
  if (!original) throw new TypeError("This stock change no longer exists.");
  if (original.reversalOf || await isReversed(original.id, database)) {
    throw new TypeError("This stock change was already undone.");
  }
  await trackedProduct(original.productId, database);
  return saveStockEvent({
    productId: original.productId,
    kind: original.kind,
    signedQuantityMilli: -original.signedQuantityMilli,
    reversalOf: original.id,
    note: optionalText(note),
    createdAt: now
  }, database, soldMilli);
}

// Why a delivery line was not corrected, or a Save not undone (rules_global.delivery_correction). Nothing
// was written. A person who may not do it gets OwnerOnlyError, whose code is notAllowed. expired: only the
// Undo of a Save, after its ten seconds.
export const DELIVERY_ERROR = Object.freeze({
  notFound: "notFound",
  alreadyCorrected: "alreadyCorrected",
  countedSince: "countedSince",
  notAllowed: "notAllowed",
  expired: "expired"
});

export class DeliveryError extends Error {
  constructor(code) {
    super(`The delivery was not changed: ${code}.`);
    this.name = "DeliveryError";
    this.code = code;
  }
}

// The owner, and on a shared phone nobody else chosen on 87 (can() follows the signed-in account).
async function assertMayCorrect(database, ...names) {
  assertCan("correct_debts", ...names);
  if (await isOtherSellerChosen(database)) throw new OwnerOnlyError();
}

// A delivery line that still stands, with its item, read in the running transaction.
async function standingDeliveryLine(stockEventId, database) {
  const event = isRecordId(stockEventId) ? await database.stockEvents.get(stockEventId) : null;
  if (!event || event.kind !== "in" || event.reversalOf) throw new DeliveryError(DELIVERY_ERROR.notFound);
  const product = await database.products.get(event.productId);
  if (!product || isDeleted(product) || !isTracked(product)) throw new DeliveryError(DELIVERY_ERROR.notFound);
  if (await isReversed(event.id, database)) throw new DeliveryError(DELIVERY_ERROR.alreadyCorrected);
  return { event, product };
}

// rules_global.delivery_correction points 1 to 3: one line of a delivery was typed wrong. Never an edit: in
// one transaction, a reversal of the old event and a new one with the right quantity and cost, in the same
// delivery and at the same place in the batch order (arrivedAt, and correctionOf for src/utils/stockBatches.js).
// quantityMilli 0 removes the line: the reversal alone. unitCostPesewas null is a blank cost: the item's own
// cost, as in recordStockArrived. The item's cost follows only when this is its newest delivery and the cost
// was changed. On hand may go below zero. Returns { reversal, event }; event is null for a removed line.
export async function correctDeliveryLine({ stockEventId, quantityMilli, unitCostPesewas = null, now = Date.now() }, database = defaultDb) {
  const typedCost = quantityMilli === 0 ? null : unitCostPesewas;
  const needed = typedCost === null ? [] : ["set_costs"];
  await assertMayCorrect(database, ...needed);
  if (!Number.isSafeInteger(quantityMilli) || quantityMilli < 0) throw new TypeError(STOCK_PROBLEM);
  return runTransactionWithTimeout(database, stockTables(database), async () => {
    assertCan("correct_debts", ...needed);
    const { event: old, product } = await standingDeliveryLine(stockEventId, database);
    const { productId } = old;
    if (await isCountedSince(database, old.createdAt, [productId])) throw new DeliveryError(DELIVERY_ERROR.countedSince);

    // Both are read before anything is written: the sales once for the two events, and which delivery is newest.
    const soldMilli = await soldMilliFor([productId], database);
    const newest = newestDelivery(productId, await database.stockEvents.where("productId").equals(productId).toArray());
    const reversal = await addStockReversal({ stockEventId: old.id, now, soldMilli }, database);
    if (quantityMilli === 0) return { reversal, event: null };

    const eventCost = typedCost ?? itemCostForEvent(product);
    const event = await saveStockEvent({
      productId,
      kind: "in",
      signedQuantityMilli: quantityMilli,
      ...(old.deliveryId !== undefined && { deliveryId: old.deliveryId }),
      ...(old.supplierId != null && { supplierId: old.supplierId }),
      arrivedAt: old.arrivedAt ?? old.createdAt,
      correctionOf: old.id,
      ...(eventCost !== null && { unitCostPesewas: eventCost }),
      note: "",
      createdAt: now
    }, database, soldMilli);
    const costChanged = typedCost !== null && typedCost !== (old.unitCostPesewas ?? null);
    if (costChanged && newest?.id === old.id && product.cost_price_pesewas !== typedCost) {
      await updateThing(database.products, productId, { cost_price_pesewas: typedCost });
    }
    return { reversal, event };
  });
}

// rules_global.delivery_correction point 4: the Undo of a whole Stock arrived Save, for ten seconds. `undo` is
// what recordStockArrived gave back; it lives in memory only, so it is always this phone and this session.
// One transaction: every line is reversed and no new event is written. The item's cost and selling price go
// back to what they were, each one only while the item still holds exactly what the Save set. Returns the
// reversals.
export async function undoStockArrivedSave(undo, { now = Date.now() } = {}, database = defaultDb) {
  await assertMayCorrect(database);
  const lines = undo?.lines ?? [];
  if (!lines.length) throw new DeliveryError(DELIVERY_ERROR.notFound);
  return runTransactionWithTimeout(database, stockTables(database), async () => {
    for (const { stockEventId } of lines) {
      const { event } = await standingDeliveryLine(stockEventId, database);
      if (event.deliveryId !== undo.deliveryId) throw new DeliveryError(DELIVERY_ERROR.notFound);
      if (!isInUndoWindow(event.createdAt, now)) throw new DeliveryError(DELIVERY_ERROR.expired);
      if (await isCountedSince(database, event.createdAt, [event.productId])) throw new DeliveryError(DELIVERY_ERROR.countedSince);
    }
    const soldMilli = await soldMilliFor(lines.map(({ productId }) => productId), database);
    const reversals = [];
    // The last line first: an item that was in the Save twice goes back step by step.
    for (const { stockEventId, productId, itemBefore, itemSet } of [...lines].reverse()) {
      reversals.push(await addStockReversal({ stockEventId, now, soldMilli }, database));
      const product = await database.products.get(productId);
      const restored = Object.keys(itemSet).filter((field) => product[field] === itemSet[field]);
      if (restored.length) {
        await updateThing(database.products, productId, Object.fromEntries(restored.map((field) => [field, itemBefore[field]])));
      }
    }
    return reversals;
  });
}

// Turns stock on or off for an item (an edit to the item, so updatedAt moves). On: the on-hand is
// worked out from the events. Off: the cache is removed; the events stay and count again when stock
// is turned back on.
export async function setTrackStock(productId, trackStock, database = defaultDb) {
  assertCan("edit_items");
  if (typeof trackStock !== "boolean") throw new TypeError("Choose whether to track stock for this item.");
  return runTransactionWithTimeout(database, stockTables(database), async () => {
    if (!isRecordId(productId)) throw new TypeError("Choose a valid item.");
    const product = await database.products.get(productId);
    if (!product || isDeleted(product)) throw new TypeError("This item is no longer available.");
    if (product.trackStock !== trackStock) {
      await updateThing(database.products, productId, { trackStock });
    }
    if (trackStock) await recomputeOnHand([productId], database);
    else if (product.onHandMilli !== undefined) await writeCache(database.products, productId, { onHandMilli: undefined });
    return database.products.get(productId);
  });
}
