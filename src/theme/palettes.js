// The one place of the app's palette (20 Dec 2026). Pure data: no React and no page access.
// A palette is a set of ROLES. A role holds one or more SUB-ROLES: today's look has several shades of the same
// role, and `default` keeps each exact shade. A preset gives every sub-role of a role the same one value.
// Each sub-role is the CSS variable --color-<name> in the @theme block of styles.css, so the classes are
// bg-primary, text-on-primary, border-edge and so on. tests/palettes.test.js keeps the two files equal.
// Status, WhatsApp and chart colours are NOT palette roles: they are fixed, in their own @theme block.
export const FALLBACK_PALETTE = "default";

export const PALETTES = Object.freeze({
  default: Object.freeze({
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
    // The bar of the selected tab and its word; accent-label is the word under the Sell circle.
    accent: Object.freeze({ accent: "oklch(37.8% 0.077 168.94)", "accent-label": "#064E3B" })
  })
});

// The palette a build asks for (VITE_PALETTE): a known key, else the fallback. It never throws and never logs the value.
export function resolvePalette(value, palettes = PALETTES) {
  return typeof value === "string" && Object.hasOwn(palettes, value) ? value : FALLBACK_PALETTE;
}

export const ACTIVE_PALETTE = resolvePalette(import.meta.env?.VITE_PALETTE);

// The CSS variables of a palette, one per sub-role: { "--color-primary": "…", … }.
export function paletteVariables(key, palettes = PALETTES) {
  return Object.fromEntries(Object.values(palettes[key]).flatMap((subRoles) => Object.entries(subRoles).map(([name, value]) => [`--color-${name}`, value])));
}
