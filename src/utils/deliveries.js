// The deliveries of How my stock fared, for the screen and for its file (rules_global.stock_page_order point 2): one list,
// so the rows of the file are the cards of the screen.

const compare = (left, right) => (left < right ? -1 : left > right ? 1 : 0);

// The deliveries of every item that is not removed, newest first: { itemId, name, unit, unitChanged, batch }.
// items: the Map of loadStockBatches. names: Map(itemId -> name) of the items that are not removed.
export function deliveriesOf(items, names) {
  const rows = [];
  for (const [itemId, { batches, unit, unitChanged }] of items) {
    if (!names.has(itemId)) continue;
    for (const batch of batches) {
      if (batch.source === "delivery") rows.push({ itemId, name: names.get(itemId), unit, unitChanged, batch });
    }
  }
  // Goods that came on one day: the last recorded first, then the item's name and the id, so the order never moves.
  return rows.sort((left, right) =>
    right.batch.arrivedAt - left.batch.arrivedAt || right.batch.recordedAt - left.batch.recordedAt ||
    compare(left.name, right.name) || compare(left.batch.id, right.batch.id));
}

// The ones that arrived in a period ({ start, end }).
export const arrivedIn = (deliveries, { start, end }) => deliveries.filter(({ batch }) => batch.arrivedAt >= start && batch.arrivedAt < end);
