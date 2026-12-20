import { saleLines } from "../lib/itemProfit.js";
import { addSoldMilliByProduct, collectSaleReversals, STOCK_SALE_TYPES } from "../utils/derivedStock.js";

// layout_v2 point 7 BEST SELLERS (V2-2): the item grid of Sell is ordered by the quantity sold over the last
// 30 days; ties and items with no sales A to Z. Nothing is stored: it is worked out on the phone from the sales
// it holds (a salesperson phone holds every phone's sales and does the same).
// - Reversed sales are left out: a sale whose id is named by an income_reversal (reversalOfTransactionId) or a
//   reversalOf. A reversal is always later than its sale, so the 30 days of records hold both.
// - Other amount and keypad lines have no productId and are ignored (addSoldMilliByProduct skips them).
// - Quantities are compared in each item's own unit: the sum of its lines' quantityMilli.
export const BEST_SELLER_DAYS = 30;
const DAY_MS = 86_400_000;

// The first createdAt inside the window: the last 30 days, counted back from `now` (30 x 24 hours).
export function bestSellerSince(now = Date.now()) {
  return now - BEST_SELLER_DAYS * DAY_MS;
}

// What each item sold in the window, per productId (quantityMilli). `transactions` may be any records; only the
// sale types inside the window count. On a sum too large to hold, nothing is ordered (A to Z).
export function soldInWindow(transactions = [], now = Date.now()) {
  const since = bestSellerSince(now);
  const inWindow = transactions.filter((record) => Number.isFinite(record?.createdAt) && record.createdAt >= since);
  try {
    return addSoldMilliByProduct(new Map(), inWindow, null, collectSaleReversals(inWindow));
  } catch (error) {
    if (error instanceof RangeError) return new Map();
    throw error;
  }
}

// rules_global.sell_tiles_four point 1: every line sold in the window as { saleId, productId }, for mostSold. The same
// sales as above (undone ones left out); ids only, no quantity and no money.
export function soldLinesInWindow(transactions = [], now = Date.now()) {
  const since = bestSellerSince(now);
  const reversed = collectSaleReversals(transactions);
  return transactions
    .filter((record) => record?.createdAt >= since && STOCK_SALE_TYPES.includes(record.type) && !reversed.has(record.id))
    .flatMap((sale) => saleLines(sale).map((line) => ({ saleId: sale.id, productId: line?.productId ?? null })));
}

const byName =(left, right) => left.name.localeCompare(right.name);

// A new array: most sold first, then A to Z. Products with no sales keep A to Z after the ones that sold.
export function orderByBestSellers(products = [], sold = new Map()) {
  if (!(sold instanceof Map) || !sold.size) return [...products].sort(byName);
  return [...products].sort((left, right) => (sold.get(right.id) ?? 0) - (sold.get(left.id) ?? 0) || byName(left, right));
}
