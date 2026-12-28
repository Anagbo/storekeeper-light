import { createContext, useContext } from "react";
import { db } from "../db/db.js";
import { EMPTY_PRICE_BOOK, linePricing } from "../lib/salePricing.js";
import { saleCustomerOf, useSaleDraft } from "./saleDraft.js";

// The levels and prices Sell needs, read once for the whole app (PosApp) and handed down.
export const PriceBookContext = createContext(null);

// A shop that never made a second level reads nothing but its levels.
export async function loadPriceBook(database = db) {
  const levels = await database.priceLevels.toArray();
  if (!levels.some((level) => level.isBase !== true)) return { ...EMPTY_PRICE_BOOK, levels };
  const [itemPrices, products] = await Promise.all([database.itemPrices.toArray(), database.products.toArray()]);
  return { levels, itemPrices, products: new Map(products.map((product) => [product.id, product])) };
}

// product -> its line price at the level of the sale in progress.
export function useLinePricing() {
  const book = useContext(PriceBookContext) ?? EMPTY_PRICE_BOOK;
  const { priceLevelId } = saleCustomerOf(useSaleDraft());
  return (product) => linePricing(product, priceLevelId, book);
}
