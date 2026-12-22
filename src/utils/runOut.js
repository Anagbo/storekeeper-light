import { bestSellerSince, BEST_SELLER_DAYS } from "../pos/bestSellers.js";

// rules_global.stock_leftovers point 2: how long what an item has on hand will last at the rate it sold lately.
// Pure: no database, no clock (the caller gives `now`). Quantities are thousandths; the days are worked out in
// BigInt and rounded DOWN. No money anywhere.

export const RUN_OUT_WITHIN_DAYS = 14;
const LEAST_HISTORY_DAYS = 14;
const LEAST_SELLING_DAYS = 3;
const DAY_MS = 86_400_000;

// What the loader adds to one item's figures, from the records it has read anyway.
// historyDays: whole days of 24 hours since the item's first stock event, null with no event.
// windowSoldMilli and sellingDays: the sales of the last 30 x 24 hours (the Best sellers window) that were not
// undone, and on how many calendar days there was one. A sale older than the first stock event is not part of
// the history the quantity is divided by, so it is left out.
export function recentSales({ stockEvents, saleLines, reversedSaleIds, now }) {
  let first = null;
  for (const { createdAt } of stockEvents) {
    if (Number.isFinite(createdAt) && (first === null || createdAt < first)) first = createdAt;
  }
  if (first === null) return { historyDays: null, windowSoldMilli: 0, sellingDays: 0 };

  const since = Math.max(bestSellerSince(now), first);
  const days = new Set();
  let windowSoldMilli = 0;
  for (const { saleId, createdAt, quantityMilli } of saleLines) {
    if (reversedSaleIds.has(saleId) || !(createdAt >= since)) continue;
    windowSoldMilli += quantityMilli;
    days.add(new Date(createdAt).setHours(0, 0, 0, 0));
  }
  return { historyDays: Math.max(0, Math.floor((now - first) / DAY_MS)), windowSoldMilli, sellingDays: days.size };
}

// Enough history and sales to say anything about this item. A unit changed after it was sold mixes two measures.
function hasEnoughData({ unitChanged, historyDays, windowSoldMilli, sellingDays }) {
  return !unitChanged && historyDays >= LEAST_HISTORY_DAYS && sellingDays >= LEAST_SELLING_DAYS &&
    Number.isSafeInteger(windowSoldMilli) && windowSoldMilli > 0;
}

// days left = left / sold, both as whole numbers, so that two items can be compared without rounding. null when nothing
// is on hand.
function rateOf({ onHandMilli, historyDays, windowSoldMilli }) {
  if (!(onHandMilli > 0)) return null;
  const left = BigInt(onHandMilli) * BigInt(Math.min(historyDays, BEST_SELLER_DAYS));
  const sold = BigInt(windowSoldMilli);
  return { left, sold, daysLeft: left / sold };
}

// How many days what one item has on hand will last, however long that is; null when there is no telling.
export function daysLeftOf(figures) {
  const rate = hasEnoughData(figures) ? rateOf(figures) : null;
  return rate && Number(rate.daysLeft);
}

const compare = (left, right) => (left < right ? -1 : left > right ? 1 : 0);

// items: Map(itemId -> the loader's figures), counted items only. names: Map(itemId -> name) of the items that
// are not removed. { enoughData, rows }: enoughData is false when no item can be judged at all; rows are the
// items with something on hand and 14 days or less left, soonest first: { id, name, unit, onHandMilli, daysLeft }.
export function runningOut(items, names) {
  let enoughData = false;
  const found = [];
  for (const [id, figures] of items) {
    if (!names.has(id) || !hasEnoughData(figures)) continue;
    enoughData = true;
    const { unit, onHandMilli } = figures;
    const rate = rateOf(figures);
    if (!rate || rate.daysLeft > BigInt(RUN_OUT_WITHIN_DAYS)) continue;
    const { left, sold, daysLeft } = rate;
    found.push({ row: { id, name: names.get(id), unit, onHandMilli, daysLeft: Number(daysLeft) }, left, sold });
  }
  found.sort((a, b) => compare(a.left * b.sold, b.left * a.sold) || compare(a.row.name, b.row.name) || compare(a.row.id, b.row.id));
  return { enoughData, rows: found.map(({ row }) => row) };
}
