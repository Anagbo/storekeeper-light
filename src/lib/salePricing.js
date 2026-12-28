import { effectiveLevelId, priceFor } from "./itemPrice.js";
import { isTooSmallToSell } from "./quantity.js";
import { normalizeSaleItems, totalSaleItemsPesewas } from "./saleItems.js";

// Price levels on Sell (price levels design, sections 2 and 8): the one place a sale line gets its price. All pure.
// book: { levels (every level record held), itemPrices (every price record), products (Map id -> item) }.

export const EMPTY_PRICE_BOOK = Object.freeze({ levels: Object.freeze([]), itemPrices: Object.freeze([]), products: new Map() });

const baseIdOf = (levels) => levels.find((level) => level.isBase === true)?.id ?? null;

// What an item costs on a line at the sale's stored level (levelId null: the base level): the tiles show this price and
// the cart takes it. unitPricePesewas null: not priced. priceLevelId and priceSource are the line's own; a phone that
// holds no base level record puts neither on a base line.
export function linePricing(product, levelId, { levels, itemPrices } = EMPTY_PRICE_BOOK) {
  const level = effectiveLevelId(levelId, levels);
  const { pricePesewas, source } = priceFor(product, level, itemPrices, baseIdOf(levels), levels);
  return { unitPricePesewas: pricePesewas, ...(level && { priceLevelId: level, priceSource: source }) };
}

// The cart at another level: every item line that was priced at a different one is priced again. A price typed by hand
// ("manual") and the typed Other amount stay; so does a line whose item has no price at that level, and one too small
// to sell at its new price (its total would round to 0, which add time refuses), each with the level it was priced at.
// Returns `lines` itself when nothing changes, or when the new total would be too large to add up.
export function repriceLines(lines, levelId, book) {
  const level = effectiveLevelId(levelId, book.levels);
  const base = baseIdOf(book.levels);
  let changed = false;
  try {
    const next = lines.map((line) => {
      if (!line.productId || line.priceSource === "manual" || (line.priceLevelId ?? base) === level) return line;
      const pricing = linePricing(book.products.get(line.productId), levelId, book);
      if (pricing.unitPricePesewas === null) return line;
      const { priceLevelId: _level, priceSource: _source, ...rest } = line;
      const priced = { ...rest, ...pricing };
      if (isTooSmallToSell(priced)) return line;
      changed = true;
      return priced;
    });
    if (!changed) return lines;
    const repriced = normalizeSaleItems(next);
    totalSaleItemsPesewas(repriced);
    return repriced;
  } catch (error) {
    console.error("The sale could not be priced at this level.", error);
    return lines;
  }
}

// Params (or a draft section) that hold a cart, with its lines priced again. amountPesewas follows only when it was the
// total of the cart. reprice(lines) -> lines. Returns `params` itself when nothing changes.
export function repriceSaleParams(params, reprice) {
  const lines = params?.saleItems;
  if (!Array.isArray(lines) || !lines.length) return params;
  const next = reprice(lines);
  if (next === lines) return params;
  const follows = params.amountPesewas === totalSaleItemsPesewas(lines);
  return { ...params, saleItems: next, ...(follows && { amountPesewas: totalSaleItemsPesewas(next) }) };
}
