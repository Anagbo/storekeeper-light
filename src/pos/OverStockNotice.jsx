import { formatQuantity } from "../lib/quantity.js";
import { onHandOf } from "../lib/stockLevel.js";
import { AMBER_NOTICE, AMBER_NOTICE_TEXT } from "./softTile.js";
import { posText as t } from "./startTexts.js";
import { isOverStock } from "./useStockOf.js";

// More of a counted item is being sold than there is. It never blocks. On How many? (38) while the number is typed,
// and on Sell (20) after a tap on a tile, which adds one with no How many? step. product: the item as saved now.
export default function OverStockNotice({ product, name = product?.name, sellingMilli }) {
  if (!isOverStock(product, sellingMilli)) return null;
  return (
    <div role="status" data-over-stock-notice="" className={`${AMBER_NOTICE} px-4 py-3`}>
      <p className="text-[18px] font-name text-[#0F172A]">{onHandOf(product) > 0
        ? t("stock.overTitle", { quantity: formatQuantity(onHandOf(product), product.unit), name })
        : t("stock.overTitleNone", { name })}</p>
      <p className={`text-[17px] ${AMBER_NOTICE_TEXT}`}>{t("stock.overLine", { quantity: formatQuantity(sellingMilli, product.unit) })}</p>
    </div>
  );
}
