import { countStockLevels, onHandOf, stockLevel } from "../lib/stockLevel.js";
import { posText as t } from "./startTexts.js";
import { CardTitle } from "./ScreenHeader.jsx";
import StockChip from "./StockChip.jsx";
import { AlertTriangle } from "lucide-react";
import { AMBER_NOTICE, AMBER_NOTICE_TEXT } from "./softTile.js";

// The slim banner's frame: the amber notice with a 1px border.
const AMBER_SLIM = "rounded-[16px] border border-status-amber bg-status-amber-soft";

const ROWS_SHOWN = 3;

// rules_global.small_fixes_221 point 5, wide only: the items in their own white boxes, three equal columns across
// the card when each gets 230px (706px with the two gaps), otherwise one per line, never two and one. The column's
// smallest width follows the list's own width, not the window's: a third (a little under, so rounding cannot drop
// the third box), or all of it below 706px. One or two items keep a column's width. A long name takes two lines,
// then an ellipsis.
const WIDE_ROWS = "grid min-w-0 grid-cols-[repeat(auto-fill,minmax(clamp(calc((100%_-_1.5rem)/3),calc((706px_-_100%)*999),100%),1fr))] gap-2";
const WIDE_BOX = "min-h-12 rounded-[12px] bg-white px-3 py-1";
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
// The title with the total right after it; under them one row per item (name, then its stock chip), not buttons,
// and See low stock under the rows. On wide See low stock is in the title row and the rows are boxes below it.
// slim (rules_global.home_layout point 3, Home on the phone and wide): a slim banner with a warning icon beside the
// title and a 1px border instead of 2px.
export default function StockNotice({ attention, onNavigate, wide = false, slim = false }) {
  if (!attention || attention.total === 0) return null;
  // A finished item: None left, so the rows at the top of the card are on the screen that opens.
  const itemsFilter = attention.none > 0 ? "none" : "low";
  const look = slim ? `${AMBER_SLIM} ${wide ? "px-4 py-3" : "px-3.5 py-3"}` : `${AMBER_NOTICE} p-4`;
  // Phone: under the rows, full width. Wide: at the right of the title row, after the total.
  const seeLow = (
    <button
      type="button"
      data-look="other"
      onClick={() => onNavigate("MyItems", { itemsFilter })}
      className={`flex min-h-12 shrink-0 items-center justify-center rounded-[14px] border-2 border-status-brown bg-white px-4 text-[18px] font-button text-status-brown focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring ${wide ? "min-w-[200px] max-w-60" : "w-full"}`}
    >
      {t("stock.seeLow")}
    </button>
  );
  return (
    <section data-stock-notice="" data-slim={slim ? "" : undefined} aria-labelledby="stock-notice-title" className={`flex flex-col ${slim ? "gap-2" : "gap-3"} ${look}`}>
      <div className="flex min-w-0 items-center gap-2.5">
        {slim && <AlertTriangle data-stock-notice-icon="" size={22} strokeWidth={2.2} aria-hidden="true" className={`shrink-0 ${AMBER_NOTICE_TEXT}`} />}
        {/* The total follows the title's last word: a title that wraps takes its number with it. */}
        <div className="min-w-0 flex-1">
          <CardTitle as="h2" id="stock-notice-title" className="inline">{t("stock.attention")}</CardTitle>
          {"\u00a0"}
          <span data-stock-total="" className={`ml-1 text-[18px] font-amount tabular-nums ${AMBER_NOTICE_TEXT}`}>{attention.total}</span>
        </div>
        {wide && seeLow}
      </div>
      <div className="flex min-w-0 flex-col gap-2.5">
        <ul className={wide ? WIDE_ROWS : "flex min-w-0 flex-1 flex-col gap-1"}>
          {attention.rows.map((product) => (
            <li key={product.id} data-stock-row="" className={`flex min-w-0 items-center justify-between gap-2${wide ? ` ${WIDE_BOX}` : ""}`}>
              <span data-stock-name="" className={`min-w-0 ${wide ? WIDE_NAME : "truncate"} text-[17px] font-name ${AMBER_NOTICE_TEXT}`}>{product.name}</span>
              <StockChip product={product} redWhenNone />
            </li>
          ))}
        </ul>
        {!wide && seeLow}
      </div>
    </section>
  );
}
