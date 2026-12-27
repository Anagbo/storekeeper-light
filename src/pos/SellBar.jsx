import { PosPinnedBar, PosPrimaryButton } from "./PosComponents.jsx";

// layout_v2 point 7 THE BAR (V2-2): on the Sell tab roots (20 and the phone 15) the bar replaces the Next bar. It is
// in the page column (PosPinnedBar), directly above the tab bar: 100px high in every state, white with the top
// hairline, a 30px slot above the full-width 56px main button Next · {total} 4px from its foot, with today's label,
// handler and disabled state (wiring 20 SUMMARY BUTTON ABOVE NEXT; wiring 15 SAME NEXT BAR AS ITEMS). The same shape
// in every state and on both tabs, so Next never moves and its label never wraps. No Back: a tab root has none.
// `line`, in the slot: the reason Next is off (15 and 20), or on 20 the summary button, which opens the sale sheet.
// The 4px under Next keeps the summary's 48px tap area within 9px above the bar.
// `children` are drawn inside the bar (20's sale sheet rises from it).
// hidden: the keyboard rule (layout_v2 point 7): while a text field on Sell has focus the bar is not shown.
export const SELL_BAR_PX = 100;

// nextRef: the main button (focus comes back to it when the Review and pay sheet closes).
// strip (rules_global.sale_strip_placement 1, the bottom placement): the strip after a sale (SaleStrip) takes the
// bar's place in the pinned row, so it sticks above the tab bar and hides while the keyboard rule hides the bar. The
// bar is back as soon as the strip ends. The top placement passes no strip here: the screen draws it under the header.
export default function SellBar({ barRef, nextRef, hidden = false, line = null, nextLabel, nextDisabled, nextDescribedBy, onNext, strip = null, children }) {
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
      className={`${hidden ? "hidden" : "flex"} box-border h-[100px] flex-col justify-end gap-1 border-t border-edge pt-0! pb-1!`}
    >
      {children}
      <div data-sell-bar-line="" className="flex h-[30px] min-w-0 shrink-0 items-center justify-center text-center">{line}</div>
      {/* A full-width button holds any total on one line. */}
      <PosPrimaryButton ref={nextRef} type="button" disabled={nextDisabled} aria-describedby={nextDescribedBy} onClick={onNext} className="h-14 min-h-14 shrink-0 whitespace-nowrap">
        {nextLabel}
      </PosPrimaryButton>
    </PosPinnedBar>
  );
}
