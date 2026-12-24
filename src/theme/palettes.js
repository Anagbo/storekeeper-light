import { readColour, writeHex } from "./colourMath.js";

// The one place of the app's palette (20 Dec 2026). Pure data: no React and no page access.
// A palette is a set of ROLES. A role holds one or more SUB-ROLES: today's look has several shades of the same
// role, and `default` keeps each exact shade. A preset has one BASE value per role; `preset` below derives its
// other shades from that, so the order of lightness stays as in `default`.
// Each sub-role is the CSS variable --color-<name> in the @theme block of styles.css, so the classes are
// bg-primary, text-on-primary, border-edge and so on. tests/palettes.test.js keeps the two files equal.
// One more role, `stripe` (every second row of a list), has no value here: styles.css mixes it from --color-primary, so
// each palette below has its own without a line of code (rules_global.row_stripes, src/theme/rowStripe.js).
// Status, WhatsApp and chart colours are NOT palette roles: they are fixed, in their own @theme block.
export const FALLBACK_PALETTE = "default";

const DEFAULT = Object.freeze({
  // Button fill, count badge, avatar, selected tick, switch, progress; green text, icons, selected borders, focus rings.
  primary: Object.freeze({
    primary: "oklch(37.8% 0.077 168.94)",
    "primary-alt": "#03543F",
    "primary-ink": "#064E3B",
    "primary-ring": "oklch(43.2% 0.095 166.913)"
  }),
  // Text and icons on a primary fill.
  onPrimary: Object.freeze({ "on-primary": "#FFFFFF" }),
  // A primary fill under the mouse, or pressed.
  primaryPressed: Object.freeze({ "primary-pressed": "oklch(26.2% 0.051 172.552)" }),
  // Light surfaces: the selected chip, tab, tile and row, the secondary hover, avatars, and the soft grey tiles.
  light: Object.freeze({
    light: "#D1FAE5",
    "light-tab": "oklch(96.2% 0.044 156.743)",
    "light-strong": "oklch(92.5% 0.084 155.995)",
    "light-row": "oklch(98.2% 0.018 155.826)",
    "light-hover": "oklch(98.2% 0.018 155.826)",
    "light-icon": "oklch(97.9% 0.021 166.113)",
    "light-avatar": "#E3F4EA",
    "light-ring": "oklch(84.5% 0.143 164.978)",
    "light-tile": "#F1F5F9",
    "light-page": "oklch(98.4% 0.003 247.858)",
    "light-press": "oklch(96.8% 0.007 247.896)",
    "light-selection": "#D6ECDF"
  }),
  // Text on a light surface.
  onLight: Object.freeze({
    "on-light": "#064E3B",
    "on-light-alt": "#03543F",
    "on-light-tab": "oklch(37.8% 0.077 168.94)",
    "on-light-deep": "oklch(26.2% 0.051 172.552)"
  }),
  // Lines of cards, tiles, chips, dividers and secondary buttons. soft, mid and dim are the slate 200, 300 and 400 steps.
  edge: Object.freeze({
    edge: "#E2E8F0",
    "edge-strong": "#CBD5E1",
    "edge-deep": "#94A3B8",
    "edge-soft": "oklch(92.9% 0.013 255.508)",
    "edge-mid": "oklch(86.9% 0.022 252.894)",
    "edge-dim": "oklch(70.4% 0.04 256.788)"
  }),
  // The bar of the selected tab. Its word is accent-word, and accent-label the word under the Sell circle.
  accent: Object.freeze({ accent: "oklch(37.8% 0.077 168.94)", "accent-label": "#064E3B", "accent-word": "oklch(37.8% 0.077 168.94)" })
});

// THE RULE of a preset's shades. A shade keeps the hue of the role's base value and takes the place it has in
// `default`: where the default shade is lighter than the default base, it goes the same share of the way from the
// base to white (the chroma fades by that share); where it is darker, its lightness is the same fraction of the base.
// So a shade is never lighter than white and the order of `default` is kept. (Lightness: OKLCH, colourMath.js.)
function shade(value, from, to) {
  const base = readColour(value);
  const start = readColour(from).l;
  const end = readColour(to).l;
  if (end <= start) return writeHex({ ...base, l: (base.l * end) / start });
  const share = (end - start) / (1 - start);
  return writeHex({ l: base.l + (1 - base.l) * share, c: base.c * (1 - share), h: base.h });
}

// A role's shades from its base value. `same` are the shades that simply ARE the base value.
function role(name, value, anchor, same) {
  const shades = DEFAULT[name];
  return Object.freeze(Object.fromEntries(Object.keys(shades).map((key) => [key, same.includes(key) ? value : shade(value, shades[anchor], shades[key])])));
}

const PRESSED = 0.88;
const PRESSED_WHITE = 0.18;

// The pressed look: the primary 12 percent darker in OKLCH lightness, same hue and chroma. On a very dark primary
// that can not be seen (a contrast under 1.2 between the two), so there it is the primary mixed with 18 percent white
// (in OKLCH, as in `shade`: the chroma fades by the same share).
function pressed(primary, lighter) {
  const { l, c, h } = readColour(primary);
  return lighter ? writeHex({ l: l + (1 - l) * PRESSED_WHITE, c: c * (1 - PRESSED_WHITE), h }) : writeHex({ l: l * PRESSED, c, h });
}

function preset({ primary, light, onLight, edge, accent = primary, pressedLighter = false }) {
  return Object.freeze({
    // The green text shades (alt, ink) are the primary itself; only the focus ring is a little lighter, as today.
    primary: role("primary", primary, "primary", ["primary", "primary-alt", "primary-ink"]),
    // White in every preset.
    onPrimary: DEFAULT.onPrimary,
    primaryPressed: Object.freeze({ "primary-pressed": pressed(primary, pressedLighter) }),
    // The base is `light`, the selected chip and tile. Tabs, rows, tiles and the page are lighter; strong, ring and selection darker.
    light: role("light", light, "light", ["light"]),
    // The base is all text on light; only deep is darker.
    onLight: role("onLight", onLight, "on-light", ["on-light", "on-light-alt", "on-light-tab"]),
    // The base is the MIDDLE step (mid, strong). Card lines and dividers (edge, soft) are lighter; deep and dim darker.
    edge: role("edge", edge, "edge-mid", ["edge-mid", "edge-strong"]),
    // Without its own accent the bar is the primary. The words are ALWAYS the primary: charcoal's accent is too pale to read.
    accent: Object.freeze({ accent, "accent-label": primary, "accent-word": primary })
  });
}

export const PALETTES = Object.freeze({
  default: DEFAULT,
  slate: preset({ primary: "#374151", light: "#F3F4F6", onLight: "#1F2937", edge: "#D1D5DB", pressedLighter: true }),
  lightgrey: preset({ primary: "#1D4ED8", light: "#EEF1F5", onLight: "#1E293B", edge: "#CBD5E1" }),
  mint: preset({ primary: "#047857", light: "#E4F6EE", onLight: "#064E3B", edge: "#9FD8BC" }),
  teal: preset({ primary: "#115E59", light: "#E3F3F1", onLight: "#134E4A", edge: "#A5D4CF" }),
  earth: preset({ primary: "#92400E", light: "#FAF1E4", onLight: "#5B2A0A", edge: "#E2CBA8" }),
  charcoal: preset({ primary: "#18212B", light: "#EFF5F3", onLight: "#18212B", edge: "#C9D8D3", accent: "#059669", pressedLighter: true }),
  // Earth's surfaces and words with a dark moss that can be told from the brown of a notice (tests/paletteStatusDistance.test.js).
  moss: preset({ primary: "#283A12", light: "#FAF1E4", onLight: "#5B2A0A", edge: "#E2CBA8", pressedLighter: true })
});

// The palette a build asks for (VITE_PALETTE): a known key, else the fallback. It never throws and never logs the value.
export function resolvePalette(value, palettes = PALETTES, fallback = FALLBACK_PALETTE) {
  return typeof value === "string" && Object.hasOwn(palettes, value) ? value : fallback;
}

export const ACTIVE_PALETTE = resolvePalette(import.meta.env?.VITE_PALETTE);

// The CSS variables of a palette, one per sub-role: { "--color-primary": "…", … }.
export function paletteVariables(key, palettes = PALETTES) {
  return Object.fromEntries(Object.values(palettes[key]).flatMap((subRoles) => Object.entries(subRoles).map(([name, value]) => [`--color-${name}`, value])));
}
