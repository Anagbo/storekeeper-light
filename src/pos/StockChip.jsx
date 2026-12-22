import { formatQuantity } from "../lib/quantity.js";
import { onHandOf, stockLevel } from "../lib/stockLevel.js";
import { posText as t } from "./i18n.js";

const LOOKS = {
  ok: "bg-light-tile text-[#0F172A]",
  low: "bg-status-amber-soft text-status-brown ring-2 ring-inset ring-status-amber",
  none: "bg-[#E2E8F0] text-[#0F172A]",
  uncounted: "bg-light-tile text-[#475569]"
};

// "3 left", "2.5 kg left", "None left"; "" for an item that is not counted.
export function stockText(product) {
  const level = stockLevel(product);
  if (level === "uncounted") return "";
  if (level === "none") return t("stock.noneLeft");
  return t("stock.left", { quantity: formatQuantity(onHandOf(product), product.unit) });
}

// The one stock chip. Amber = low, never red, and the text always says it too. An item that is not
// counted draws nothing, or "Not counted" where showUncounted is set (My items).
// compact (Sell tiles): a measured or packed unit drops "left" ("2.5 kg"), so it fits beside the price.
// tight (the phone Sell tiles only): no padding above and below and the tile's own line height, so the tile stays low.
export default function StockChip({ product, showUncounted = false, compact = false, tight = false, className = "" }) {
  const level = stockLevel(product);
  if (level === "uncounted" && !showUncounted) return null;
  const amount = formatQuantity(onHandOf(product), product.unit);
  const text = level === "uncounted" ? t("stock.notCounted")
    : compact && level !== "none" && /[a-z]/.test(amount) ? amount : stockText(product);
  return (
    <span data-stock-chip={level} className={`inline-block shrink-0 whitespace-nowrap rounded-[10px] px-2 ${tight ? "leading-tight" : "py-0.5 leading-snug"} text-[17px] font-button tabular-nums ${LOOKS[level]} ${className}`}>
      {text}
    </span>
  );
}
