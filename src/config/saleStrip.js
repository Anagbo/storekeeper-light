// rules_global.sale_strip_placement (20 Dec 2026): where the "Sale recorded" strip sits on the phone's Sell screen.
// bottom (default): in place of the Next bar. top: a band under the header, above the inputs.
// The build picks it with VITE_SALE_STRIP; any other value, or none, is bottom.
export const FALLBACK_PLACEMENT = "bottom";
const PLACEMENTS = ["top", "bottom"];

export function resolveSaleStrip(value) {
  return PLACEMENTS.includes(value) ? value : FALLBACK_PLACEMENT;
}

export const BUILT_PLACEMENT = resolveSaleStrip(import.meta.env?.VITE_SALE_STRIP);

let current = BUILT_PLACEMENT;
export const saleStripPlacement = () => current;
// main.jsx only, before the first draw.
export function setSaleStripPlacement(value) {
  current = resolveSaleStrip(value);
}

// DEVELOPMENT ONLY (main.jsx calls it behind import.meta.env.DEV, so a production build does not have it):
// ?saleStrip=top|bottom in the address tries a placement on a real phone and is remembered on that phone.
export function devSaleStrip(win = window, built = BUILT_PLACEMENT) {
  const remembered = "dev.saleStrip";
  const asked = new URLSearchParams(win.location.search).get("saleStrip");
  // Storage can be blocked; the address still works then.
  try {
    if (asked === null) {
      const kept = win.localStorage.getItem(remembered);
      return PLACEMENTS.includes(kept) ? kept : built;
    }
    if (PLACEMENTS.includes(asked)) win.localStorage.setItem(remembered, asked);
  } catch {
    if (asked === null) return built;
  }
  return resolveSaleStrip(asked);
}
