import { createContext, useContext } from "react";
import { db } from "../db/db.js";
import { effectiveLevelId } from "../lib/itemPrice.js";
import { EMPTY_PRICE_BOOK, lineLevelId, linePricing } from "../lib/salePricing.js";
import { saleCustomerOf, saleLineLevelsOf, useSaleDraft } from "./saleDraft.js";

// The levels and prices Sell needs, read once for the whole app (PosApp) and handed down.
export const PriceBookContext = createContext(null);

// A shop that never made a second level reads nothing but its levels.
export async function loadPriceBook(database = db) {
  const levels = await database.priceLevels.toArray();
  if (!levels.some((level) => level.isBase !== true)) return { ...EMPTY_PRICE_BOOK, levels };
  const [itemPrices, products] = await Promise.all([database.itemPrices.toArray(), database.products.toArray()]);
  return { levels, itemPrices, products: new Map(products.map((product) => [product.id, product])) };
}

// The level a sale saved now is made at: the draft's, as the tiles read it. undefined: the base level on a phone that
// holds no record of it, so nothing is stored.
export async function saleLevelForSave(database = db) {
  return effectiveLevelId(saleCustomerOf().priceLevelId, await database.priceLevels.toArray()) ?? undefined;
}

// product -> its line price: at the level of the sale in progress, or, for an item in the cart (inCart) whose line has a
// level of its own, at that one.
export function useLinePricing() {
  const book = useContext(PriceBookContext) ?? EMPTY_PRICE_BOOK;
  const draft = useSaleDraft();
  const { priceLevelId } = saleCustomerOf(draft);
  const own = saleLineLevelsOf(draft);
  return (product, inCart = false) => linePricing(product, lineLevelId(inCart ? product.id : null, priceLevelId, book.levels, own), book);
}
