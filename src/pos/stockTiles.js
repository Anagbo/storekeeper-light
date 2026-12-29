// The item tiles of Stock arrived (80, rules_global.stock_arrived_layout points 2 and 3): the first `limit` items of the
// list, which stays A to Z, and every item that has a line, each in its own place. Pure.
export const FIRST_STOCK_TILES = Object.freeze({ phone: 4, wide: 12 });

export const shownStockTiles = (products, limit, hasLine) => products.filter((product, index) => index < limit || hasLine(product));

// The limit after Show more: `step` more tiles than now, however many of the next ones show already for their line.
export function nextStockLimit(products, limit, hasLine, step) {
  let next = Math.max(limit, 0);
  for (let added = 0; next < products.length && added < step; next += 1) if (!hasLine(products[next])) added += 1;
  return next;
}
