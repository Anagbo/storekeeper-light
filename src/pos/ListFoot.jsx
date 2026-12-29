// The pinned foot under a list on rail and wide: Items (rules_global.items_page point 4) and Sell
// (rules_global.sell_tiles_four point 13), both 29 Dec 2026. Rows of 48px buttons of one width; one alone takes its row.

export const FOOT_BUTTON = "h-12 min-h-12! w-full whitespace-nowrap px-1! text-[17px]!";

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
