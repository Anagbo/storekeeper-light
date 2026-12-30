import { useLayoutEffect, useState } from "react";

// The pinned foot under a list on rail and wide: Items (rules_global.items_page point 4), Sell
// (rules_global.sell_tiles_four point 13) and Stock arrived (rules_global.stock_arrived_layout point 2), all 29 Dec 2026.
// Rows of 48px buttons of one width; one alone takes its row.

// What stays at the top of the item tiles on rail and wide (sell_tiles_four point 12; data-sell-stuck): the switch and
// Find item, on Stock arrived only Find item. White, so no tile shows through. 6px more below than the column's gap: a
// tile's Less pill takes a tap 18px above its tile.
export const STUCK_ROWS = "sticky top-0 z-[6] -mx-2 -mt-3 mb-1.5 flex flex-col gap-3 bg-white px-2 pt-3";

// The same on the phone, on Sell (SellWithItems.jsx) and on Items (items_page point 4): white from edge to edge, 8px over
// the first row, no gap under the shop bar. The screen adds when it sticks. keepTileClear (SellItemsParts.jsx) knows
// these rows by data-sell-stuck.
export const PHONE_STUCK = "top-0 z-[6] -mx-4 -mt-2 bg-white px-4 pt-2 sm:-mx-6 sm:px-6";

export const FOOT_BUTTON = "h-12 min-h-12! w-full whitespace-nowrap px-1! text-[17px]!";

// Is `box` narrower than the long words of its buttons need (px)? The width of the box decides, not the window's, and
// before the first paint, so nothing jumps. No ResizeObserver (tests): `start`.
export function useNarrowerThan(box, px, start = false) {
  const [narrow, setNarrow] = useState(start);
  useLayoutEffect(() => {
    if (!box || typeof ResizeObserver !== "function") return undefined;
    const read = () => setNarrow(box.clientWidth < px);
    read();
    const observer = new ResizeObserver(read);
    observer.observe(box);
    return () => observer.disconnect();
  }, [box, px]);
  return narrow;
}

// sticks: the list scrolls with the page (Sell), so the foot stands under it and stops at the bottom of the window. White,
// and it takes over the page's 40px at the bottom, so nothing shows beside or under it and it does not move at the
// page's end. Without it the list is a scroll box of its own above the foot (Items).
const STICKS = "sticky bottom-0 z-[6] -mx-2 -mb-10 border-t border-edge bg-white px-2 pb-3 pt-3";

// boxRef: the foot's element, for a screen that chooses its words by the width there is.
export function ListFoot({ sticks = false, boxRef, children, ...props }) {
  return <div ref={boxRef} data-list-foot="" {...props} className={`@container flex shrink-0 flex-col gap-2 ${sticks ? STICKS : ""}`}>{children}</div>;
}

// stacks: one under the other where two do not fit side by side (the item column of Sell on the narrowest rail).
export function FootRow({ stacks = false, children, ...props }) {
  return <div {...props} className={`grid gap-2 ${stacks ? "@[320px]:auto-cols-fr @[320px]:grid-flow-col" : "auto-cols-fr grid-flow-col"}`}>{children}</div>;
}
