import { readColour, writeHex } from "../../src/theme/colourMath.js";
import { paletteVariables } from "../../src/theme/palettes.js";

// The stripe the browser should draw (rules_global.row_stripes 2): the primary over white at `percent`, channel by
// channel as color-mix(in srgb) does. rowStripesEdge.test.js holds the real page against this.
export function stripeOf(palette, percent) {
  const primary = paletteVariables(palette)["--color-primary"];
  const hex = primary.startsWith("#") ? primary : writeHex(readColour(primary));
  return `#${[1, 3, 5].map((i) => Math.round(255 + ((parseInt(hex.slice(i, i + 2), 16) - 255) * percent) / 100).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}
