import { useEffect, useLayoutEffect, useRef, useState } from "react";

// rules_global.sell_tiles_four point 14 (29 Dec 2026), the sale panel of rail and wide Sell: only the sale lines scroll,
// between Customer and This sale above and the foot (Total to the helper line) below. In a window too low for two whole
// lines between them the panel scrolls as a whole and only its button stays in view.

const LINES_SEEN = 2;
// Free under the panel.
const PANEL_GAP = 8;
// Between a line that comes into view and the pinned button.
const LINE_GAP = 8;

// What two lines need. The two lowest: a line with its levels unfolded does not count, it scrolls with the others.
function roomForLines(box) {
  const lines = [...box.querySelectorAll("[data-sale-line]")];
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
      linesRef.current?.querySelectorAll?.("[data-sale-line]")[changed]?.scrollIntoView?.({ block: "nearest" });
    });
  });
}
