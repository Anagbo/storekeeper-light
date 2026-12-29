import { countStockLevels, onHandOf, stockLevel } from "../lib/stockLevel.js";
import { posText as t } from "./i18n.js";
import { CardTitle } from "./ScreenHeader.jsx";
import StockChip from "./StockChip.jsx";
import { AlertTriangle } from "lucide-react";
import { AMBER_NOTICE, AMBER_NOTICE_TEXT } from "./softTile.js";

// The slim banner's frame: the amber notice with a 1px border.
const AMBER_SLIM = "rounded-[16px] border border-status-amber bg-status-amber-soft";

const ROWS_SHOWN = 3;

// rules_global.small_fixes_221 point 5, wide only: the items side by side, each in its own white box. At most three
// equal columns, fewer when a box would go under 240px (the rest wrap), and a box is never wider than 320px, so
// one or two items do not stretch across the card. A long name takes two lines there, then an ellipsis.
const WIDE_ROWS = "grid min-w-0 flex-1 grid-cols-[repeat(auto-fill,minmax(max(min(240px,100%),calc((100%_-_1rem)/3)),1fr))] gap-2";
const WIDE_BOX = "min-h-12 max-w-[320px] rounded-[12px] bg-white px-3 py-1";
const WIDE_NAME = "line-clamp-2 leading-snug [overflow-wrap:anywhere]";

// What Home needs to know about stock (rules_global.needs_attention_list): how many items are low, finished and both
// together, and the rows of the card: finished first by name, then low by quantity divided by the warning level
// (smallest first), then by name; at most 3.
export function stockAttention(products = []) {
  const { low, none } = countStockLevels(products);
  const byName = (left, right) => left.name.localeCompare(right.name);
  const share = (product) => onHandOf(product) / product.lowStockAtMilli;
  const at = (level) => products.filter((product) => stockLevel(product) === level);
  const ordered = [...at("none").sort(byName), ...at("low").sort((left, right) => share(left) - share(right) || byName(left, right))];
  return { low, none, total: low + none, rows: ordered.slice(0, ROWS_SHOWN) };
}

// Wiring 22: the amber Needs attention card, below Money spent. Same look as the Connect my shop notice, which is last on Home.
// The title and the total sit across the card; under them one row per item (name, then its stock chip), not buttons,
// and See low stock under the rows. On wide the rows are boxes side by side, See low stock at the end of them.
// slim (rules_global.home_layout point 3, Home on the phone and wide): a slim banner with a warning icon beside the
// title and a 1px border instead of 2px.
export default function StockNotice({ attention, onNavigate, wide = false, slim = false }) {
  if (!attention || attention.total === 0) return null;
  // A finished item: None left, so the rows at the top of the card are on the screen that opens.
  const itemsFilter = attention.none > 0 ? "none" : "low";
  const look = slim ? `${AMBER_SLIM} ${wide ? "px-4 py-3" : "px-3.5 py-3"}` : `${AMBER_NOTICE} p-4`;
  return (
    <section data-stock-notice="" data-slim={slim ? "" : undefined} aria-labelledby="stock-notice-title" className={`flex flex-col ${slim ? "gap-2" : "gap-3"} ${look}`}>
      <div className="flex min-w-0 items-center gap-2.5">
        {slim && <AlertTriangle data-stock-notice-icon="" size={22} strokeWidth={2.2} aria-hidden="true" className={`shrink-0 ${AMBER_NOTICE_TEXT}`} />}
        <CardTitle as="h2" id="stock-notice-title" className="flex-1">{t("stock.attention")}</CardTitle>
        <span data-stock-total="" className={`shrink-0 text-[18px] font-amount tabular-nums ${AMBER_NOTICE_TEXT}`}>{attention.total}</span>
      </div>
      <div className={`flex min-w-0 ${wide ? "flex-row items-center justify-between gap-4" : "flex-col gap-2.5"}`}>
        <ul className={wide ? WIDE_ROWS : "flex min-w-0 flex-1 flex-col gap-1"}>
          {attention.rows.map((product) => (
            <li key={product.id} data-stock-row="" className={`flex min-w-0 items-center justify-between gap-2${wide ? ` ${WIDE_BOX}` : ""}`}>
              <span data-stock-name="" className={`min-w-0 ${wide ? WIDE_NAME : "truncate"} text-[17px] font-name ${AMBER_NOTICE_TEXT}`}>{product.name}</span>
              <StockChip product={product} redWhenNone />
            </li>
          ))}
        </ul>
        <button
          type="button"
          data-look="other"
          onClick={() => onNavigate("MyItems", { itemsFilter })}
          className={`flex min-h-12 shrink-0 items-center justify-center rounded-[14px] border-2 border-status-brown bg-white px-4 text-[18px] font-button text-status-brown focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring ${wide ? "min-w-[200px] max-w-60" : "w-full"}`}
        >
          {t("stock.seeLow")}
        </button>
      </div>
    </section>
  );
}
