import { ACTIVE_PALETTE, FALLBACK_PALETTE, resolvePalette } from "./palettes.js";

// DEVELOPMENT ONLY (main.jsx calls it behind import.meta.env.DEV, so a production build does not have it):
// ?palette=<key> in the address picks a palette on a real phone and is remembered on that phone.
// ?palette=default forgets it and shows the current look. An unknown key shows the current look and changes nothing.
const REMEMBERED = "dev.palette";

export function devPalette(win = window, built = ACTIVE_PALETTE) {
  const asked = new URLSearchParams(win.location.search).get("palette");
  // Storage can be blocked; the address still works then.
  try {
    if (asked === null) {
      const kept = win.localStorage.getItem(REMEMBERED);
      return kept !== null && resolvePalette(kept) === kept ? kept : built;
    }
    if (asked === FALLBACK_PALETTE) win.localStorage.removeItem(REMEMBERED);
    else if (resolvePalette(asked) === asked) win.localStorage.setItem(REMEMBERED, asked);
  } catch {
    if (asked === null) return built;
  }
  return resolvePalette(asked);
}
