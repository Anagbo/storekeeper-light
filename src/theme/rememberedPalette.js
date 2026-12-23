import { ACTIVE_PALETTE, resolvePalette } from "./palettes.js";

// sweep_30b point 26: the key of the palette the open shop was last drawn in, kept on the phone and painted at the start,
// before the shop is open, so the page does not start in the build's colours and then change. Only the palette's name:
// not a secret. The shop's own palette still wins when it is read (ShopPalette.jsx). Sign out forgets it (sync/auth.js).
// Storage can be blocked: then nothing is remembered and the start is as before.
const REMEMBERED = "shop.palette";

export function rememberPalette(key) {
  try { globalThis.localStorage?.setItem(REMEMBERED, key); } catch { /* not remembered */ }
}

export function forgetPalette() {
  try { globalThis.localStorage?.removeItem(REMEMBERED); } catch { /* nothing kept */ }
}

// The palette to start in: the remembered one, or the build's when there is none or this build does not know it.
export function startPalette(built = ACTIVE_PALETTE) {
  try {
    const kept = globalThis.localStorage?.getItem(REMEMBERED);
    return kept && resolvePalette(kept) === kept ? kept : built;
  } catch {
    return built;
  }
}
