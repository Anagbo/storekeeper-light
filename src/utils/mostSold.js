// rules_global.sell_tiles_four point 1: the items in the order of how many sales they appear in. The count of the
// sales that contain the item, never the quantity (units differ) and never money. Pure: no database, no clock.

// items: the items on offer, in the order the Sell grid uses today; ties and items with no sales keep it.
// saleLines: { saleId, productId } of each line sold in the last 30 days. A line with no item (keypad, Other amount)
// or of an item that is not on offer is left out; an item twice in one sale counts once. Returns every item id.
export function mostSold(items = [], saleLines = []) {
  const sales = new Map(items.map(({ id }) => [id, new Set()]));
  for (const { saleId, productId } of saleLines) sales.get(productId)?.add(saleId);
  return items.map(({ id }) => id).sort((left, right) => sales.get(right).size - sales.get(left).size);
}
