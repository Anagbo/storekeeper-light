// Stock on the screens: what a counted item has left, from its onHandMilli cache (src/db/stock.js).
// "uncounted" = the owner does not count this item; "none" = 0 or less; "low" = at or below the
// item's own warning level (lowStockAtMilli, null = no warning); "ok" = the rest.
export function onHandOf(product) {
  return Number.isSafeInteger(product?.onHandMilli) ? product.onHandMilli : 0;
}

export function stockLevel(product) {
  if (product?.trackStock !== true) return "uncounted";
  const onHandMilli = onHandOf(product);
  if (onHandMilli <= 0) return "none";
  const lowAt = product.lowStockAtMilli;
  return Number.isSafeInteger(lowAt) && onHandMilli <= lowAt ? "low" : "ok";
}

// How many items are at each level.
export function countStockLevels(products = []) {
  const counts = { uncounted: 0, none: 0, low: 0, ok: 0 };
  for (const product of products) counts[stockLevel(product)] += 1;
  return counts;
}
