import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../db/db.js";
import { onHandOf, stockLevel } from "../lib/stockLevel.js";
import { formatQuantity } from "../lib/quantity.js";
import { posText as t } from "./startTexts.js";

// The items with these ids as saved now (for what they have left); [] while loading or when the read
// fails, because selling never waits for stock.
export function useStockOf(productIds) {
  const ids = productIds.filter(Boolean);
  const rows = useLiveQuery(async () => {
    try {
      return (await db.products.bulkGet(ids)).filter(Boolean);
    } catch (error) {
      console.error("Could not read the stock of these items.", error);
      return [];
    }
  }, [ids.join(",")], undefined);
  return Array.isArray(rows) ? rows : [];
}

// true when more of a counted item is being sold than there is.
export function isOverStock(product, quantityMilli) {
  return stockLevel(product) !== "uncounted" && quantityMilli > Math.max(0, onHandOf(product));
}

// The small amber line of a sale line: "Only 3 were in stock"; "" when there is enough.
export function overStockLine(product, quantityMilli) {
  if (!isOverStock(product, quantityMilli)) return "";
  const onHandMilli = onHandOf(product);
  if (onHandMilli <= 0) return t("stock.noneWere");
  return t(onHandMilli === 1000 ? "stock.onlyWas" : "stock.onlyWere", { quantity: formatQuantity(onHandMilli, product.unit) });
}
