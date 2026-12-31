import Dexie from "dexie";
import { db as defaultDb } from "./db.js";
import { addEvent, isDeleted, writeCache } from "./envelope.js";
import { assertCan } from "./ownerOnly.js";
import { accountCan } from "../sync/role.js";
import { isRecordId } from "../lib/ids.js";
import { addSoldMilliByProduct, collectSaleReversals, deriveOnHand, STOCK_SALE_TYPES, stockEventProblem } from "../utils/derivedStock.js";
import { liveReturnsBySale, RETURN, RETURN_UNDO } from "../utils/returnsCounted.js";

// The part of stock that the first load needs: the derived on-hand (a start, a pull), what a sale does to it, and the
// count an item's save writes (products.js). What only the stock screens write (Stock arrived, Count stock, a corrected
// delivery) is in stock.js, which is not in the first load: nothing the first load imports may import stock.js
// (npm run weight).
//
// Data model 1F: stock events and the derived on-hand (target-data-model.md section 12). Only items
// with trackStock true have stock: an item that is not tracked is never touched here, has no
// onHandMilli and its sale lines carry no stock fields. Selling is never blocked by stock.

export const STOCK_PROBLEM = "This stock change could not be saved. Check the item and the quantity.";
const NOT_TRACKED = "Turn on stock for this item first.";
const SALE_SCAN_BATCH_SIZE = 128;

export function isTracked(product) {
  return Boolean(product && product.trackStock === true);
}

// Bulk reads by primary key put each batch's decoding and line parsing in a separate browser task.
// Use the last key to continue, even when transactions have the same timestamp.
export async function visitSaleBatches(database, visit) {
  let after;
  for (;;) {
    const range = after === undefined ? database.transactions.toCollection() : database.transactions.where(":id").above(after);
    const records = await range.limit(SALE_SCAN_BATCH_SIZE).toArray();
    visit(records.filter((record) => STOCK_SALE_TYPES.includes(record.type)));
    if (records.length < SALE_SCAN_BATCH_SIZE) return;
    after = records.at(-1).id;
  }
}

// A sale that an income_reversal names takes no stock away. The reversals are read first, by the type
// index (a reversal may come after its sale in id order), so the sales are read once. The returns and their undos
// the same way: what came back to the shelf was not sold.
export async function soldMilliFor(productIds, database) {
  const wanted = new Set(productIds);
  const later = await database.transactions.where("type").anyOf("income_reversal", RETURN, RETURN_UNDO).toArray();
  const reversed = collectSaleReversals(later);
  const returnsBySale = liveReturnsBySale(later);
  const sold = new Map();
  await visitSaleBatches(database, (sales) => addSoldMilliByProduct(sold, sales, wanted, reversed, returnsBySale));
  return sold;
}

// soldMilli: what soldMilliFor gave for these items (and maybe more) earlier in the same transaction. A
// stock save writes no sale, so it stays right until that transaction ends. Without it the sales are read here.
async function derivedOnHandFor(productIds, database, soldMilli = null) {
  const [stockEvents, soldByProduct] = await Promise.all([
    database.stockEvents.where("productId").anyOf(productIds).toArray(),
    soldMilli ? new Map(productIds.filter((id) => soldMilli.has(id)).map((id) => [id, soldMilli.get(id)])) : soldMilliFor(productIds, database)
  ]);
  return deriveOnHand({ productIds, stockEvents, soldByProduct });
}

// Rebuild the cache for each tracked item in productIds (all tracked items when
// productIds is null), the sum of its stock events minus what its sales took away, written to the
// onHandMilli cache through writeCache (so updatedAt never moves). Stock changes, pulls and backup
// restores use this full calculation. Runs in the caller's transaction when
// it has products, stockEvents and transactions; otherwise in its own. Returns { productId: onHandMilli }.
// soldMilli: see derivedOnHandFor; only inside the transaction that read it.
export async function recomputeOnHand(productIds = null, database = defaultDb, soldMilli = null) {
  return database.transaction("rw", database.products, database.stockEvents, database.transactions, async () => {
    const products = productIds === null
      ? await database.products.filter(isTracked).toArray()
      : (await database.products.bulkGet([...new Set(productIds.filter(isRecordId))])).filter(isTracked);
    if (!products.length) return {};
    const derived = await derivedOnHandFor(products.map((product) => product.id), database, soldMilli);
    const result = {};
    for (const product of products) {
      const onHandMilli = derived.get(product.id);
      result[product.id] = onHandMilli;
      if (product.onHandMilli !== onHandMilli) await writeCache(database.products, product.id, { onHandMilli });
    }
    return result;
  });
}

// Recounts before V2-6 ignored a reversal of a sale, so a phone may hold a cached on-hand that is too low.
// The first time this version opens a shop (openShop, src/db/shops.js) every tracked item is worked out
// again, once. The flag is in the shop's local meta table and is written in the same transaction, after
// the recount: one that is interrupted leaves no flag and runs again at the next start. Returns true when
// it ran.
export const ON_HAND_RECOUNT_KEY = "onHandRecountedForReversals";

export async function recountOnHandOnce(database) {
  if (await database.meta.get(ON_HAND_RECOUNT_KEY)) return false;
  await database.transaction("rw", database.meta, database.products, database.stockEvents, database.transactions, async () => {
    await recomputeOnHand(null, database);
    await database.meta.put({ key: ON_HAND_RECOUNT_KEY, done: true });
  });
  return true;
}

export async function trackedProduct(productId, database) {
  if (!isRecordId(productId)) throw new TypeError("Choose a valid item.");
  const product = await database.products.get(productId);
  if (!product || isDeleted(product)) throw new TypeError("This item is no longer available.");
  if (!isTracked(product)) throw new TypeError(NOT_TRACKED);
  return product;
}

// The item's own cost for a batch event: only on a phone whose account can see costs, and only a real cost
// (0 is a real cost; no cost is never turned into 0). The account's own right, not can(): a delivery saved
// while the owner lock is on keeps its cost (rules_global.owner_lock point 8: saved, never shown).
export function itemCostForEvent(product) {
  const cost = product.cost_price_pesewas;
  return accountCan("set_costs") && Number.isSafeInteger(cost) && cost >= 0 ? cost : null;
}

export function optionalText(value) {
  return typeof value === "string" ? value.trim() : "";
}

export async function saveStockEvent(record, database, soldMilli = null) {
  if (stockEventProblem(record)) throw new TypeError(STOCK_PROBLEM);
  await addEvent(database.stockEvents, record);
  await recomputeOnHand([record.productId], database, soldMilli);
  return database.stockEvents.get(record.id);
}

// recordStockCount (stock.js) inside a transaction that is already open (products, stockEvents, transactions).
// skipSame: a count equal to the on-hand writes nothing and returns null.
// markOpening (the item form's first quantity only): when the item has no stock event yet and the count
// is above zero, the event is the opening stock: opening true and, when this phone sees costs, the item cost.
// soldMilli: the sales already read by a save of many items; without it they are read here, once.
export async function addStockCount({ productId, countedQuantityMilli, reason = null, note = "", now = Date.now(), skipSame = false, markOpening = false, soldMilli = null }, database = defaultDb) {
  assertCan("count_stock");
  const product = await trackedProduct(productId, database);
  if (!Number.isSafeInteger(countedQuantityMilli) || countedQuantityMilli < 0) throw new TypeError(STOCK_PROBLEM);
  const sold = soldMilli ?? await soldMilliFor([productId], database);
  const onHandMilli = (await derivedOnHandFor([productId], database, sold)).get(productId);
  if (skipSame && countedQuantityMilli === onHandMilli) return null;
  const opening = markOpening && countedQuantityMilli > 0 && (await database.stockEvents.where("productId").equals(productId).count()) === 0;
  const openingCost = opening ? itemCostForEvent(product) : null;
  return saveStockEvent({
    productId,
    kind: "count",
    countedQuantityMilli,
    signedQuantityMilli: countedQuantityMilli - onHandMilli,
    ...(opening && { opening: true }),
    ...(openingCost !== null && { unitCostPesewas: openingCost }),
    ...(reason !== null && { reason }),
    note: optionalText(note),
    createdAt: now
  }, database, sold);
}

// Was any of these items counted or adjusted after `time`? That count already saw what was there (a sale
// gone, a delivery in): undoing the sale or correcting the delivery now would change the goods twice.
export async function isCountedSince(database, time, productIds) {
  const later = await Promise.all(productIds.map((productId) => database.stockEvents
    .where("[productId+createdAt]")
    .between([productId, time], [productId, Dexie.maxKey], false, true)
    .filter(({ kind }) => kind === "count" || kind === "adjust")
    .first()));
  return later.some(Boolean);
}

// The item ids on sale lines (item lines only; keypad and Other amount lines have none).
export function productIdsOfLines(lines = []) {
  return [...new Set(lines.map((line) => line?.productId).filter(isRecordId))];
}

// Sale lines as saved: a line of a tracked item gets stockBeforeMilli (the on-hand the device saw when
// the sale was saved) and soldBelowZero (true when that was less than the quantity sold). A second line
// of the same item in one sale sees what the first line left. A line of an item that is not tracked
// gets stockBeforeMilli: null (contract section 12) and no soldBelowZero (the contract is silent for
// those lines). Keypad and Other amount lines (no item) are returned unchanged. Readers treat a missing
// stockBeforeMilli (older lines) and null the same. Runs in the sale's own transaction (products,
// stockEvents and transactions in its table list). The sale is never refused or changed because of stock.
export async function withStockAtSale(lines, database = defaultDb) {
  const productIds = productIdsOfLines(lines);
  if (!productIds.length) return lines;
  const products = (await database.products.bulkGet(productIds)).filter(isTracked);
  const missingCache = products.filter((product) => !Number.isSafeInteger(product.onHandMilli)).map((product) => product.id);
  const recomputed = missingCache.length ? await recomputeOnHand(missingCache, database) : {};
  const onHand = new Map(products.map((product) => [product.id, recomputed[product.id] ?? product.onHandMilli]));
  return lines.map((line) => {
    if (!isRecordId(line?.productId)) return line;
    if (!onHand.has(line.productId)) return { ...line, stockBeforeMilli: null };
    const stockBeforeMilli = onHand.get(line.productId);
    onHand.set(line.productId, stockBeforeMilli - line.quantityMilli);
    return { ...line, stockBeforeMilli, soldBelowZero: stockBeforeMilli < line.quantityMilli };
  });
}

// Local sales have the starting on-hand in their saved lines. Apply the last line's remaining
// quantity for each item in the same transaction, after the sale event has been written.
export async function writeStockAfterSale(lines, database = defaultDb) {
  const remaining = new Map();
  for (const { productId, stockBeforeMilli, quantityMilli } of lines) {
    if (stockBeforeMilli == null) continue;
    remaining.set(productId, stockBeforeMilli - quantityMilli);
  }
  if (!remaining.size) return;

  // Preserve the full recalculation's safe-integer limit on total sales as well as on-hand.
  const productIds = [...remaining.keys()];
  const stockEvents = await Promise.all(productIds.map((productId) => database.stockEvents.where("productId").equals(productId).toArray()));
  const totalStock = deriveOnHand({ productIds, stockEvents: stockEvents.flat() });
  for (const [productId, onHandMilli] of remaining) {
    if (!Number.isSafeInteger(onHandMilli) || !Number.isSafeInteger(totalStock.get(productId) - onHandMilli)) {
      throw new RangeError("The stock quantity is too large.");
    }
  }
  await Promise.all(Array.from(remaining, ([productId, onHandMilli]) => writeCache(database.products, productId, { onHandMilli })));
}
