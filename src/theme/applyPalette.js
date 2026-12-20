import { FALLBACK_PALETTE, paletteVariables } from "./palettes.js";

// Draws the page in a palette: its variables on <html> win over the ones in styles.css. The default palette IS
// styles.css, so it sets nothing. Called once at the start, before the first draw (main.jsx).
export function applyPalette(key, page = document.documentElement) {
  if (key === FALLBACK_PALETTE) return;
  for (const [name, value] of Object.entries(paletteVariables(key))) page.style.setProperty(name, value);
}
