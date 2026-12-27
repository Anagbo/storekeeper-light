import { formatGhs } from "../lib/money.js";
import { PosPinnedBar, PosPrimaryButton } from "./PosComponents.jsx";

// layout_v2 point 7 THE BAR (V2-2): on the Sell tab roots (20 and the phone 15) the bar replaces the Next bar. It is
// in the page column (PosPinnedBar), directly above the tab bar: 88px high in every state (wiring 20 NEXT BAR FULL
// WIDTH WHEN EMPTY; wiring 15 SAME NEXT BAR AS ITEMS), white with the top hairline, the 56px main button
// Next · {total} 8px from its foot with today's label, handler and disabled state. No Back: a tab root has none.
// `full` (15 always; 20 with no sale): `left` is the reason line, above a main button of the full width. Otherwise
// (20 with a sale): `left` is the summary that opens the sale sheet, beside the button.
// `children` are drawn inside the bar (20's sale sheet rises from it).
// hidden: the keyboard rule (layout_v2 point 7): while a text field on Sell has focus the bar is not shown.
export const SELL_BAR_PX = 88;

// sweep_30b point 11: a large total (1,000.00 and up) stands under Next ·, so at 340px the words of the summary
// beside it stay whole. The bar keeps its height and the button its words.
const LARGEST_ON_ONE_LINE = 99_999; // pesewas
function NextWords({ label }) {
  const at = label.lastIndexOf(" ");
  if (label.length - at - 1 <= formatGhs(LARGEST_ON_ONE_LINE).length) return label;
  return (
    <span data-next-two-lines="" className="text-center leading-tight">
      <span className="block">{label.slice(0, at)}</span>{" "}
      <span className="block">{label.slice(at + 1)}</span>
    </span>
  );
}

// nextRef: the main button (focus comes back to it when the Review and pay sheet closes).
// strip (rules_global.sale_strip_placement 1, the bottom placement): the strip after a sale (SaleStrip) takes the
// bar's place in the pinned row, so it sticks above the tab bar and hides while the keyboard rule hides the bar. The
// bar is back as soon as the strip ends. The top placement passes no strip here: the screen draws it under the header.
export default function SellBar({ barRef, nextRef, hidden = false, left = null, nextLabel, nextDisabled, nextDescribedBy, onNext, strip = null, full = false, children }) {
  // Both shapes put Next 8px from the foot, so it does not move when the shape or the tab changes.
  const shape = full ? "flex-col justify-end gap-1" : "items-end gap-2";
  if (strip) {
    return (
      <PosPinnedBar ref={barRef} aboveTabBar data-sell-stack="" className={`${hidden ? "hidden" : "flex"} flex-col border-t-0! py-0! pb-0!`}>
        {children}
        {strip}
      </PosPinnedBar>
    );
  }
  return (
    <PosPinnedBar
      ref={barRef}
      aboveTabBar
      data-next-bar=""
      data-sell-bar=""
      className={`${hidden ? "hidden" : "flex"} box-border h-[88px] border-t border-edge pt-0! pb-2! ${shape}`}
    >
      {children}
      <div data-sell-bar-left="" className={full ? "flex min-w-0 justify-center text-center" : "flex h-14 min-w-0 flex-1 items-center"}>{left}</div>
      <PosPrimaryButton ref={nextRef} type="button" disabled={nextDisabled} aria-describedby={nextDescribedBy} onClick={onNext} className={`h-14 min-h-14 shrink-0 whitespace-nowrap ${full ? "" : "w-auto!"}`}>
        {/* A full-width button holds any total on one line. */}
        {full ? nextLabel : <NextWords label={nextLabel} />}
      </PosPrimaryButton>
    </PosPinnedBar>
  );
}
