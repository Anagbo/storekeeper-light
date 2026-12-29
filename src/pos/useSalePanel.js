import { useEffect, useLayoutEffect, useRef, useState } from "react";

// The panel at the right of the item tiles on rail and wide: the sale of Sell (rules_global.sell_tiles_four point 14,
// 29 Dec 2026) and the delivery of Stock arrived (rules_global.stock_arrived_layout point 2). Only the lines scroll,
// between what is above them (Customer and This sale) and the foot (Sell: Total to the helper line; Stock arrived: Arrived
// on and Save). In a window too low for two whole lines between them the panel scrolls as a whole and only its last part,
// with the button, stays in view.

// sell_tiles_four point 11: the panel stays in view while the item list scrolls, on Sell its top level with the switch.
// Its height is that of useSalePanelFit (here only until that is known): 8px stay free under it, so it takes 32 of the
// page's 40px of padding. Only the box of the lines shrinks. Being sticky it is one layer: with a dialog of its own
// open (the customer's) it goes over the tiles and the signed-in line.
// In a window of 850px or less its parts stand closer, or at 800px two lines with their price levels would not fit.
export const SALE_PANEL = "sticky top-3 -mb-8 flex max-h-[calc(100dvh-3.25rem)] min-w-0 flex-col gap-3 overflow-y-auto rounded-[20px] border border-edge bg-white px-[17px] py-(--panel-pad) [--panel-pad:17px] *:shrink-0 has-[[aria-modal]]:z-[60] [@media(max-height:850px)]:gap-2 [@media(max-height:850px)]:[--panel-pad:11px]";
export const SALE_LINES = "space-y-2 [@media(max-height:850px)]:space-y-1";
// Point 14: the lines scroll between the top of the panel and its foot. The padding is room for the focus lines.
export const LINES_BOX = "-mx-1.5 -my-1 min-w-0 px-1.5 py-1";
// In a low window the panel scrolls as a whole, under its button, which goes down to the panel's edge. What comes into
// view (a line, the focus) stops above it (fit.pinned). The panel needs the same height both ways, or it would not
// find back: the margin over the button takes away the padding that only this way has.
const WHOLE = { panel: "scroll-pt-3", lines: "", button: "sticky -bottom-(--panel-pad) z-[1] -mx-[17px] [@media(max-height:850px)]:-mt-1 [@media(max-height:850px)]:pt-1 -mb-(--panel-pad) shadow-[0_-1px_0_var(--color-edge-soft)] bg-white px-[17px] pb-(--panel-pad)" };
const LINES_ONLY = { panel: "", lines: "shrink! overflow-y-auto", button: "[@media(max-height:850px)]:pt-0" };
// The classes of the panel, the box of the lines and the last part, for what useSalePanelFit gave.
export const panelScrolls = (fit) => (fit.whole ? WHOLE : LINES_ONLY);

const LINES_SEEN = 2;
// Free under the panel.
const PANEL_GAP = 8;
// Between a line that comes into view and the pinned button.
const LINE_GAP = 8;

// What two lines need. The two lowest: a line with its levels unfolded does not count, it scrolls with the others.
const LINE = "[data-sale-line], [data-stock-line]";
function roomForLines(box) {
  const lines = [...box.querySelectorAll(LINE)];
  if (!lines.length) return box.scrollHeight;
  const heights = lines.map((line) => line.offsetHeight).sort((a, b) => a - b).slice(0, LINES_SEEN);
  const between = lines.length > 1 ? lines[1].offsetTop - lines[0].offsetTop - lines[0].offsetHeight : 0;
  const { paddingTop, paddingBottom } = getComputedStyle(box);
  return heights.reduce((sum, height) => sum + height, (heights.length - 1) * between) + parseFloat(paddingTop) + parseFloat(paddingBottom);
}

// panelRef, linesRef: the panel, a child of the columns, and the box of the lines, a child of the panel. -> maxHeight: how
// high the panel may be where it stands before the page is scrolled, under the title, so its foot is in view from the
// start and its height does not change while the page scrolls (undefined until measured, and without ResizeObserver);
// whole: the panel scrolls as a whole; pinned: then, how much of it its button (the panel's last part) covers.
export function useSalePanelFit(panelRef, linesRef) {
  const [fit, setFit] = useState({ maxHeight: undefined, whole: false });
  const measure = useRef(null);
  measure.current = () => {
    const panel = panelRef.current, box = linesRef.current;
    const area = panel?.closest?.("[data-page-area]");
    if (!area || !box || typeof ResizeObserver !== "function") return;
    const top = panel.parentElement.getBoundingClientRect().top - area.getBoundingClientRect().top + area.scrollTop;
    const maxHeight = Math.floor(area.clientHeight - top - PANEL_GAP);
    const borders = panel.offsetHeight - panel.clientHeight;
    const rest = panel.scrollHeight - box.offsetHeight + borders;
    const whole = rest + roomForLines(box) > maxHeight;
    const pinned = whole ? panel.lastElementChild.offsetHeight + LINE_GAP : undefined;
    setFit((now) => (now.maxHeight === maxHeight && now.whole === whole && now.pinned === pinned ? now : { maxHeight, whole, pinned }));
  };
  // After every drawing (a notice in the foot comes and goes with one), and when the window or a part changes by itself.
  useLayoutEffect(() => measure.current());
  useLayoutEffect(() => {
    const panel = panelRef.current;
    const area = panel?.closest?.("[data-page-area]");
    if (!area || typeof ResizeObserver !== "function") return undefined;
    const observer = new ResizeObserver(() => measure.current());
    // The page itself: a note over the columns moves them down.
    for (const part of [area, area.firstElementChild, panel, linesRef.current]) if (part) observer.observe(part);
    return () => observer.disconnect();
  }, []);
  return fit;
}

// A line that is new, or whose quantity changed, comes into view. Asked a frame later: the panel may change how it
// scrolls with that same line. Nothing moves as Sell opens.
export function useLineInView(linesRef, cart) {
  const before = useRef(null);
  useEffect(() => {
    const last = before.current;
    before.current = new Map(cart.map((line) => [line.productId, line.quantityMilli]));
    if (!last) return;
    const changed = cart.map((line) => last.get(line.productId) !== line.quantityMilli).lastIndexOf(true);
    if (changed < 0) return;
    globalThis.requestAnimationFrame?.(() => {
      linesRef.current?.querySelectorAll?.(LINE)[changed]?.scrollIntoView?.({ block: "nearest" });
    });
  });
}
