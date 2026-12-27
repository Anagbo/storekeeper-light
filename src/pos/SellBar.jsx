import { formatGhs } from "../lib/money.js";
import { PosPinnedBar, PosPrimaryButton } from "./PosComponents.jsx";

// layout_v2 point 7 THE BAR (V2-2): on the Sell tab roots (20 and the phone 15) the bar replaces the Next bar. It is
// in the page column (PosPinnedBar), directly above the tab bar: ONE row of 72px (8px, the 56px main button, 8px),
// white with the top hairline. Left: `left` (20: the summary that opens the sale sheet; 15: the reason line while
// Next is off), right: the main button Next · {total} with today's label, handler and disabled state. No Back: a
// tab root has none. `children` are drawn inside the bar (20's sale sheet rises from it).
// hidden: the keyboard rule (layout_v2 point 7): while a text field on Sell has focus the bar is not shown.
export const SELL_BAR_PX = 72;
// 20's bar (wiring 20 NEXT BAR FULL WIDTH WHEN EMPTY, `tall`): 88px with or without a sale, so it never changes
// height. With no sale (`full`) the reason line stands above a main button of the full width.
export const SELL_BAR_TALL_PX = 88;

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
export default function SellBar({ barRef, nextRef, hidden = false, left = null, nextLabel, nextDisabled, nextDescribedBy, onNext, strip = null, tall = false, full = false, children }) {
  // tall keeps Next where the 72px bar has it: 8px from the foot.
  const shape = full ? "h-[88px] flex-col justify-end gap-1 pt-0! pb-2!" : tall ? "h-[88px] items-end gap-2 pt-0! pb-2!" : "h-[72px] items-center gap-2 py-2!";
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
      className={`${hidden ? "hidden" : "flex"} box-border border-t border-edge ${shape}`}
    >
      {children}
      <div data-sell-bar-left="" className={full ? "flex min-w-0 justify-center text-center" : `flex ${tall ? "h-14" : "h-full"} min-w-0 flex-1 items-center`}>{left}</div>
      <PosPrimaryButton ref={nextRef} type="button" disabled={nextDisabled} aria-describedby={nextDescribedBy} onClick={onNext} className={`h-14 min-h-14 shrink-0 whitespace-nowrap ${full ? "" : "w-auto!"}`}>
        <NextWords label={nextLabel} />
      </PosPrimaryButton>
    </PosPinnedBar>
  );
}
