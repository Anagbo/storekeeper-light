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

// LINES AT THEIR OWN LEVEL (design section 13, point 8). own: productId -> the level id (null: the base); a line with no
// entry follows the sale. The level a line of this item is sold at: its own while that level is in use, else the sale's.
export function lineLevelId(productId, saleLevelId, levels, own = {}) {
  if (productId && Object.hasOwn(own, productId)) {
    const level = effectiveLevelId(own[productId], levels);
    if (own[productId] === null || level === own[productId]) return level;
  }
  return effectiveLevelId(saleLevelId, levels);
}

// The one price of a line already in the cart at a level: the line priced again, or null when it cannot be: the item has
// no price there, or the line would be too small to sell (its total would round to 0, which add time refuses).
export function priceLineAt(line, levelId, book) {
  const pricing = linePricing(book.products.get(line.productId), levelId, book);
  if (pricing.unitPricePesewas === null) return null;
  const { priceLevelId: _level, priceSource: _source, ...rest } = line;
  const priced = { ...rest, ...pricing };
  return isTooSmallToSell(priced) ? null : priced;
}

// The cart at another level: every item line that was priced at a different one from its own (lineLevelId) is priced
// again, so a change of the sale's level moves only the lines that follow it. A price typed by hand ("manual") and the
// typed Other amount stay; so does a line priceLineAt cannot price, with the level it was priced at.
// Returns `lines` itself when nothing changes, or when the new total would be too large to add up.
export function repriceLines(lines, levelId, book, own = {}) {
  const base = baseIdOf(book.levels);
  let changed = false;
  try {
    const next = lines.map((line) => {
      if (!line.productId || line.priceSource === "manual") return line;
      const level = lineLevelId(line.productId, levelId, book.levels, own);
      if ((line.priceLevelId ?? base) === level) return line;
      const priced = priceLineAt(line, level, book);
      if (!priced) return line;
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
