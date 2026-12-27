import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { PALETTES, paletteVariables } from "../src/theme/palettes.js";
import { contrast } from "./helpers/colourContrast.js";
import { THEME_COLOURS } from "./helpers/themeColours.js";

// rules_global.wide_v2 HELPER LINE SIZE (owner, 23 Dec 2026): every grey helper line is the 13px class text-helper.
// At 13px the grey must be at least 4.5:1 on every fill a helper line can stand on, in every palette.
const GREYS = {
  "text-[#475569]": "#475569",
  "text-[#334155]": "#334155",
  // Wide My money only: the line under the hero amount is the dark text colour, as before.
  "text-[#0F172A]": "#0F172A",
  // Tailwind 4's slate steps.
  "text-slate-600": "oklch(44.6% 0.043 257.281)",
  "text-slate-700": "oklch(37.2% 0.044 257.287)",
  "text-slate-800": "oklch(27.9% 0.041 260.031)"
};
const FILLS = ["light-tile", "light-page", "light-press", "light-row", "light-hover", "light", "light-tab", "light-selection"];
const MIN = 4.5;
// The one 13px text that is not a grey helper line: the summary button of 20, dark green on the selected tile's fill
// (wiring 20 SUMMARY BUTTON ABOVE NEXT).
const SUMMARY_BUTTON = "${SELECTED_TILE_COLOURS} text-helper font-button leading-tight text-primary ";

const SRC = new URL("../src/", import.meta.url);
const files = readdirSync(SRC, { recursive: true }).map((file) => file.replaceAll("\\", "/")).filter((file) => /\.jsx?$/.test(file));
const code = (file) => readFileSync(new URL(file, SRC), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");

test("a helper line has only a helper grey", () => {
  const wrong = [];
  let lines = 0, buttons = 0;
  for (const file of files) {
    for (const [, , classes] of code(file).matchAll(/(["`])((?:(?!\1)[^\n])*(?<![\w-])text-helper(?![\w-])(?:(?!\1)[^\n])*)\1/g)) {
      if (file === "pos/SellWithItems.jsx" && classes.includes(SUMMARY_BUTTON)) { buttons += 1; continue; }
      lines += 1;
      const colours = classes.match(/(?<![\w:-])text-(?:\[#[0-9A-Fa-f]{6}\]|(?:slate|gray|status|primary|on|accent)-[\w-]+)/g) ?? [];
      if (!colours.length || colours.some((colour) => !(colour in GREYS))) wrong.push(`${file}: ${classes}`);
    }
  }
  assert.ok(lines >= 100, `the helper lines were found (${lines})`);
  assert.deepEqual(wrong, []);
  assert.equal(buttons, 1, "the summary button of 20");
});

test("the summary button's dark green is 4.5:1 or more on the selected fill, in every palette", () => {
  for (const palette of Object.keys(PALETTES)) {
    const own = palette === "default" ? {} : paletteVariables(palette);
    const [text, fill] = ["--color-primary", "--color-light-tab"].map((name) => own[name] ?? THEME_COLOURS[name]);
    const ratio = contrast(text, fill);
    assert.ok(ratio >= MIN, `${palette}: ${text} on ${fill} is ${ratio.toFixed(2)}:1`);
  }
});

test("every helper grey is 4.5:1 or more on white and on every light fill, in every palette", (t) => {
  const worst = {};
  for (const palette of Object.keys(PALETTES)) {
    const own = palette === "default" ? {} : paletteVariables(palette);
    const fills = { white: "#FFFFFF", ...Object.fromEntries(FILLS.map((name) => [name, own[`--color-${name}`] ?? THEME_COLOURS[`--color-${name}`]])) };
    for (const [grey, value] of Object.entries(GREYS)) {
      for (const [name, fill] of Object.entries(fills)) {
        const ratio = contrast(value, fill);
        assert.ok(ratio >= MIN, `${palette}: ${grey} on ${name} (${fill}) is ${ratio.toFixed(2)}:1`);
        if (palette === "default" && grey === "text-[#475569]") t.diagnostic(`#475569 on ${name}: ${ratio.toFixed(2)}:1`);
        if (!(worst[grey]?.ratio < ratio)) worst[grey] = { ratio, at: `${palette} ${name}` };
      }
    }
  }
  for (const [grey, { ratio, at }] of Object.entries(worst)) t.diagnostic(`${grey}: lowest ${ratio.toFixed(2)}:1 (${at})`);
});
