import { PosPinnedBar, PosPrimaryButton } from "./PosComponents.jsx";

// layout_v2 point 7 THE BAR (V2-2): on the Sell tab roots (20 and the phone 15) the bar replaces the Next bar. It is
// in the page column (PosPinnedBar), directly above the tab bar: ONE row of 72px (8px, the 56px main button, 8px),
// white with the top hairline. Left: `left` (20: the summary that opens the sale sheet; 15: the reason line while
// Next is off), right: the main button Next · {total} with today's label, handler and disabled state. No Back: a
// tab root has none. `children` are drawn inside the bar (20's sale sheet rises from it).
// hidden: the keyboard rule (layout_v2 point 7): while a text field on Sell has focus the bar is not shown.
export const SELL_BAR_PX = 72;

// nextRef: the main button (focus comes back to it when the Review and pay sheet closes).
// strip (layout_v2 point 9, V2-4): the strip after a sale (SaleStrip), drawn in the same pinned row directly above
// the bar, so it sticks with it above the tab bar and hides with it while the keyboard rule hides the bar.
export default function SellBar({ barRef, nextRef, hidden = false, left = null, nextLabel, nextDisabled, nextDescribedBy, onNext, strip = null, children }) {
  if (strip) {
    return (
      <PosPinnedBar ref={barRef} aboveTabBar data-sell-stack="" className={`${hidden ? "hidden" : "flex"} flex-col border-t-0! py-0! pb-0!`}>
        {strip}
        <div data-next-bar="" data-sell-bar="" className="-mx-4 box-border flex h-[72px] items-center gap-2 border-t border-[#E2E8F0] px-4 py-2 sm:-mx-6 sm:px-6">
          {children}
          <div data-sell-bar-left="" className="flex h-full min-w-0 flex-1 items-center">{left}</div>
          <PosPrimaryButton ref={nextRef} type="button" disabled={nextDisabled} aria-describedby={nextDescribedBy} onClick={onNext} className="h-14 min-h-14 w-auto! shrink-0 whitespace-nowrap">
            {nextLabel}
          </PosPrimaryButton>
        </div>
      </PosPinnedBar>
    );
  }
  return (
    <PosPinnedBar
      ref={barRef}
      aboveTabBar
      data-next-bar=""
      data-sell-bar=""
      className={`${hidden ? "hidden" : "flex"} box-border h-[72px] items-center gap-2 border-t border-[#E2E8F0] py-2!`}
    >
      {children}
      <div data-sell-bar-left="" className="flex h-full min-w-0 flex-1 items-center">{left}</div>
      <PosPrimaryButton ref={nextRef} type="button" disabled={nextDisabled} aria-describedby={nextDescribedBy} onClick={onNext} className="h-14 min-h-14 w-auto! shrink-0 whitespace-nowrap">
        {nextLabel}
      </PosPrimaryButton>
    </PosPinnedBar>
  );
}
