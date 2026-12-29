// Every chip and tile that has a corner tick when it is chosen (rules_global.items_page point 13), on the page or sheet now
// open, in real Edge. One that is not chosen gets the tick it would have, for the measure only (choosing moves nothing,
// sweep_30b point 3). The +n badge of a tapped item on Stock arrived is measured as a tick. words: the boxes of the drawn
// text, cut to what an ellipsis leaves.
const TICKS = `(() => {
  const found = [];
  for (const button of document.querySelectorAll("[data-chip], [data-payment-tile], [data-look=add][aria-pressed], [data-look=add][role=radio], [role=radiogroup] [role=radio], button[aria-pressed]:has([data-mode-tick]), [data-range-chip], button:has([data-count-badge])")) {
    if (!button.getClientRects().length || button.closest("[inert]") || button.disabled) continue;
    let tick = button.querySelector("[data-chip-tick], [data-tile-tick], [data-mode-tick], [data-range-tick], [data-count-badge]");
    const own = !!tick;
    if (!tick && button.matches("[data-option-card], [role=radio]:not([data-look])")) continue;
    if (!tick) {
      tick = document.createElement("span");
      // The payment tiles of the wide sale panel have it on the corner, like the chips (sell_payment_tiles_wide).
      tick.className = "h-4 w-4 " + (!button.matches("[data-chip], [data-sale-panel] *") ? "absolute right-1 top-1" : button.classList.contains("rounded-full!") ? "absolute right-2 -top-1" : "absolute right-0 -top-1");
      button.append(tick);
    }
    const t = tick.getBoundingClientRect();
    const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
    const words = [];
    while (walker.nextNode()) {
      const parent = walker.currentNode.parentElement;
      if (!walker.currentNode.textContent.trim() || parent.closest(".sr-only") || tick.contains(parent)) continue;
      const clip = getComputedStyle(parent).overflowX === "hidden" ? parent.getBoundingClientRect() : null;
      const range = document.createRange();
      range.selectNodeContents(walker.currentNode);
      for (const r of range.getClientRects()) words.push({ left: r.left, right: clip ? Math.min(r.right, clip.right) : r.right, top: r.top, bottom: r.bottom });
    }
    const covers = words.some((r) => Math.min(r.right, t.right) - Math.max(r.left, t.left) > 0.5 && Math.min(r.bottom, t.bottom) - Math.max(r.top, t.top) > 0.5);
    const box = button.getBoundingClientRect();
    found.push({ name: button.innerText.replace(/\\s+/g, " ").trim(), own, covers, lines: new Set(words.map((r) => Math.round(r.top))).size, height: Math.round(box.height), room: Math.round(Math.min(...words.map((r) => box.right - r.right))) });
    if (!own) tick.remove();
  }
  return found;
})()`;

// own: the tick (or badge) was there; without it the place it would have was measured.
export const cornerTicks = (app) => app.evaluate(TICKS);
