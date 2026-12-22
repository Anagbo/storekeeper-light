import { FALLBACK_PALETTE, PALETTES, paletteVariables } from "./palettes.js";

const EVERY_VARIABLE = [...new Set(Object.keys(PALETTES).flatMap((key) => Object.keys(paletteVariables(key))))];

// Draws the page in a palette: its variables on <html> win over the ones in styles.css. The default palette IS
// styles.css, so it sets nothing and takes away what another palette set. Called at the start, before the first
// draw (main.jsx), and again when the open shop's palette is known or changes (ShopPalette.jsx).
export function applyPalette(key, page = document.documentElement) {
  const variables = key === FALLBACK_PALETTE ? {} : paletteVariables(key);
  for (const name of EVERY_VARIABLE) if (!Object.hasOwn(variables, name)) page.style.removeProperty(name);
  for (const [name, value] of Object.entries(variables)) page.style.setProperty(name, value);
}
