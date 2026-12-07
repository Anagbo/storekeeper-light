// An item's price for Sell, or null when it is not priced yet. New items store "not priced yet" as
// null (blank on the item form, every starter item); older data stored it as 0. Both read as "not
// priced yet": the owner types the price, so nothing is ever sold at ₵0 by mistake.
export function itemPricePesewas(product) {
  const price = product?.defaultPricePesewas;
  return Number.isSafeInteger(price) && price > 0 ? price : null;
}
