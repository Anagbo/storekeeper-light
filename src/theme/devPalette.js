import { ACTIVE_PALETTE, FALLBACK_PALETTE, resolvePalette } from "./palettes.js";

// DEVELOPMENT ONLY (main.jsx and ShopPalette.jsx call it behind import.meta.env.DEV, so a production build does not
// have it): ?palette=<key> in the address picks a palette on a real phone and is remembered on that phone.
// ?palette=default forgets it and shows the current look. An unknown key shows the current look and changes nothing.
const REMEMBERED = "dev.palette";

// The palette picked that way, or null when there is none: it wins over the shop's palette.
export function devChoice(win = window) {
  const asked = new URLSearchParams(win.location.search).get("palette");
  // Storage can be blocked; the address still works then.
  try {
    if (asked === null) {
      const kept = win.localStorage.getItem(REMEMBERED);
      return kept !== null && resolvePalette(kept) === kept ? kept : null;
    }
    if (asked === FALLBACK_PALETTE) win.localStorage.removeItem(REMEMBERED);
    else if (resolvePalette(asked) === asked) win.localStorage.setItem(REMEMBERED, asked);
  } catch {
    if (asked === null) return null;
  }
  return resolvePalette(asked);
}

export function devPalette(win = window, built = ACTIVE_PALETTE) {
  return devChoice(win) ?? built;
}
