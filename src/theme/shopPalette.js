import { ACTIVE_PALETTE, PALETTES } from "./palettes.js";
import { resolvePaletteKey } from "./resolvePalette.js";

const KNOWN_KEYS = Object.freeze(Object.keys(PALETTES));

// rules_global.looks_setting: the open shop's palette, or null while it is not known yet (no shop is open, or its
// record is not read), when what is drawn now stays. appPalette: undefined = not read, null = not chosen.
export function shopPaletteKey({ shopId, appPalette, planAllows, buildKey = ACTIVE_PALETTE }) {
  if (!shopId || appPalette === undefined) return null;
  return resolvePaletteKey({ chosen: appPalette, planAllows, buildKey, knownKeys: KNOWN_KEYS });
}
