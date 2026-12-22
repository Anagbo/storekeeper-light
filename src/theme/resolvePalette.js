import { FALLBACK_PALETTE } from "./palettes.js";

// rules_global.looks_setting: the palette to draw. Not chosen, or not in the shop's plan: the build's palette.
// A key this app does not know (a newer phone chose it): the default palette. The choice itself is never
// changed here, so it is back when the plan allows it again.
export function resolvePaletteKey({ chosen, planAllows, buildKey, knownKeys }) {
  if (!chosen || !planAllows) return buildKey;
  return knownKeys.includes(chosen) ? chosen : FALLBACK_PALETTE;
}
