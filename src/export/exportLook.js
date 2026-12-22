import { resolvePalette } from "../theme/palettes.js";
import { resolvePaletteKey } from "../theme/resolvePalette.js";
import { EXPORT_LOOKS, PLAIN_LOOK } from "./looks.js";

const KNOWN_KEYS = Object.freeze(Object.keys(EXPORT_LOOKS));

// The look of a shop that chose none (VITE_EXPORT_THEME): a known key, else Plain.
export const buildLook = (value) => resolvePalette(value, EXPORT_LOOKS, PLAIN_LOOK);
const BUILD_LOOK = buildLook(import.meta.env?.VITE_EXPORT_THEME);

// rules_global.looks_setting for the Excel files: as shopPaletteKey, with Plain for a key this app does not know.
// null while no shop is open or its record is not read. exportLook: undefined = not read, null = not chosen.
export function exportLookKey({ shopId, exportLook, planAllows, buildKey = BUILD_LOOK }) {
  if (!shopId || exportLook === undefined) return null;
  return resolvePaletteKey({ chosen: exportLook, planAllows, buildKey, knownKeys: KNOWN_KEYS, fallback: PLAIN_LOOK });
}
