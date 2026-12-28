// An item's price for Sell, or null when it is not priced yet. New items store "not priced yet" as
// null (blank on the item form, every starter item); older data stored it as 0. Both read as "not
// priced yet": the owner types the price, so nothing is ever sold at ₵0 by mistake.
export function itemPricePesewas(product) {
  return pricedPesewas(product?.defaultPricePesewas);
}

// Whole pesewas above 0, else null: the one "not priced yet" rule, also for a level's price.
function pricedPesewas(price) {
  return Number.isSafeInteger(price) && price > 0 ? price : null;
}

const newer = (left, right) => (left.updatedAt ?? 0) - (right.updatedAt ?? 0) || String(left.id).localeCompare(String(right.id));

// The price of an item at a price level: { pricePesewas, source }. Pure.
// - the base level (or no level): the item's own price, source "level";
// - a level with a price for the item: that price, source "level";
// - a level without one (never given, or removed): the item's own price, source "fallback".
// pricePesewas is null when the price that applies is not priced yet (0, as for the item's own).
// `levels` (every level record held, archived ones too) is optional: with it, a level that is not among
// them (a record that came before its level) counts as the base level. An archived level keeps its prices.
// Should two records hold a price for one item and level, the one changed last counts.
export function priceFor(item, levelId, itemPrices, baseLevelId, levels) {
  const isBase = !levelId || levelId === baseLevelId || Boolean(levels) && !levels.some((level) => level.id === levelId);
  if (!isBase) {
    const [record] = (itemPrices ?? [])
      .filter((price) => price.productId === item?.id && price.priceLevelId === levelId &&
        (price.deletedAt === undefined || price.deletedAt === null))
      .sort((left, right) => newer(right, left));
    if (record) return { pricePesewas: pricedPesewas(record.pricePesewas), source: "level" };
  }
  return { pricePesewas: itemPricePesewas(item), source: isBase ? "level" : "fallback" };
}
