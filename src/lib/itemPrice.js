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

// Every record held for one item at one level, removed ones too, the one changed last first. Pure.
export function levelPriceRecords(itemPrices, productId, levelId) {
  return (itemPrices ?? [])
    .filter((price) => price.productId === productId && price.priceLevelId === levelId)
    .sort((left, right) => newer(right, left));
}

// The record that counts: of those not removed, the one changed last (two phones may each have made one). Pure.
export function levelPriceRecord(itemPrices, productId, levelId) {
  return levelPriceRecords(itemPrices, productId, levelId)
    .find((price) => price.deletedAt === undefined || price.deletedAt === null);
}

// The price of an item at a price level: { pricePesewas, source }. Pure.
// - the base level (or no level): the item's own price, source "level";
// - a level with a price for the item: that price, source "level";
// - a level without one (never given, removed, or 0 or missing on its record): the item's own price,
//   source "fallback", so a level never sells an item for nothing by accident.
// pricePesewas is null when the price that applies is not priced yet (0, as for the item's own).
// `levels` (every level record held, archived ones too) is optional: with it, a level that is not among
// them (a record that came before its level) counts as the base level. An archived level keeps its prices.
// Should two records hold a price for one item and level, the one changed last counts.
export function priceFor(item, levelId, itemPrices, baseLevelId, levels) {
  const isBase = !levelId || levelId === baseLevelId || Boolean(levels) && !levels.some((level) => level.id === levelId);
  if (!isBase) {
    const own = pricedPesewas(levelPriceRecord(itemPrices, item?.id, levelId)?.pricePesewas);
    if (own !== null) return { pricePesewas: own, source: "level" };
  }
  return { pricePesewas: itemPricePesewas(item), source: isBase ? "level" : "fallback" };
}

// The level a stored levelId means now: the base level when it is missing, unknown (not pulled yet),
// archived or removed. A customer keeps their stored level; it is resolved here when read, never rewritten.
// null while this phone holds no base level. `levels`: every level record held. Pure.
export function effectiveLevelId(levelId, levels) {
  const usable = levels.some((level) => level.id === levelId &&
    (level.archivedAt === undefined || level.archivedAt === null) &&
    (level.deletedAt === undefined || level.deletedAt === null));
  return usable ? levelId : levels.find((level) => level.isBase === true)?.id ?? null;
}
