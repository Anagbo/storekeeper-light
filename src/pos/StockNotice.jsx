import { countStockLevels, stockLevel } from "../lib/stockLevel.js";
import { posText as t } from "./i18n.js";
import { CardTitle } from "./ScreenHeader.jsx";
import { AlertTriangle } from "lucide-react";
import { AMBER_NOTICE, AMBER_NOTICE_TEXT } from "./softTile.js";

// The slim banner's frame: the amber notice with a 1px border.
const AMBER_SLIM = "rounded-[16px] border border-status-amber bg-status-amber-soft";

const NAMES_SHOWN = 4;

// What Home needs to know about stock: how many items are low, how many are finished, and their names.
export function stockAttention(products = []) {
  const { low, none } = countStockLevels(products);
  const byName = (left, right) => left.name.localeCompare(right.name);
  const named = ["low", "none"].flatMap((level) => products.filter((product) => stockLevel(product) === level).sort(byName));
  return { low, none, names: named.map((product) => product.name) };
}

function attentionText({ low, none, names }) {
  const parts = [];
  if (low > 0) parts.push(t(low === 1 ? "stock.lowOne" : "stock.lowMany", { count: low }));
  if (none > 0) parts.push(t(low > 0
    ? (none === 1 ? "stock.andFinishedOne" : "stock.andFinishedMany")
    : (none === 1 ? "stock.finishedOne" : "stock.finishedMany"), { count: none }));
  const more = names.length - NAMES_SHOWN;
  const list = names.slice(0, NAMES_SHOWN).join(", ") + (more > 0 ? ` ${t("stock.andMore", { count: more })}` : "");
  return `${parts.join(" ")}: ${list}.`;
}

// Wiring 22: the amber Needs attention card, below Money spent. Same look as the Connect my shop notice, which is last on Home.
// slim (rules_global.home_layout point 3, Home on the phone and wide): a slim banner with a warning icon beside the
// title and the line, a 1px border instead of 2px, and the same See low stock button under it (beside it on wide).
export default function StockNotice({ attention, onNavigate, wide = false, slim = false }) {
  if (!attention || attention.low + attention.none === 0) return null;
  // Only finished items: None left, so the list that opens is never empty.
  const itemsFilter = attention.low > 0 ? "low" : "none";
  const look = slim ? `${AMBER_SLIM} ${wide ? "px-4 py-3" : "px-3.5 py-3"}` : `${AMBER_NOTICE} p-4`;
  return (
    <section data-stock-notice="" data-slim={slim ? "" : undefined} aria-labelledby="stock-notice-title" className={`flex ${slim ? "gap-2.5" : "gap-3"} ${look} ${wide ? "flex-row items-center justify-between" : "flex-col"}`}>
      <div className={`min-w-0 ${slim ? "flex items-start gap-2.5" : ""}`}>
        {slim && <AlertTriangle data-stock-notice-icon="" size={22} strokeWidth={2.2} aria-hidden="true" className={`mt-0.5 shrink-0 ${AMBER_NOTICE_TEXT}`} />}
        <div className="min-w-0">
          <CardTitle as="h2" id="stock-notice-title">{t("stock.attention")}</CardTitle>
          <p className={`text-[17px] [overflow-wrap:anywhere] ${AMBER_NOTICE_TEXT}`}>{attentionText(attention)}</p>
        </div>
      </div>
      <button
        type="button"
        data-look="other"
        onClick={() => onNavigate("MyItems", { itemsFilter })}
        className={`flex min-h-12 shrink-0 items-center justify-center rounded-[14px] border-2 border-status-brown bg-white px-4 text-[18px] font-button text-status-brown focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring ${wide ? "min-w-[200px] max-w-60" : "w-full"}`}
      >
        {t("stock.seeLow")}
      </button>
    </section>
  );
}
