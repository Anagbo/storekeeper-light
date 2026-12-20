import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { PALETTES } from "../src/theme/palettes.js";

// Palette run 1 item 3: the dark-green FILL (main button, count badge, avatar, tick, switch, progress) is the primary
// role, the text on it is on-primary and its hover or pressed look is primary-pressed.

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const SCREENS = readdirSync(new URL("../src/pos/", import.meta.url)).filter((file) => /\.jsx?$/.test(file)).map((file) => `src/pos/${file}`);

test("the default palette keeps today's shades for the fill, the text on it and the pressed look", () => {
  const { primary, onPrimary, primaryPressed } = PALETTES.default;
  assert.deepEqual({ ...primary, ...onPrimary, ...primaryPressed }, {
    "primary": "oklch(37.8% 0.077 168.94)",
    "primary-alt": "#03543F",
    "primary-ink": "#064E3B",
    "primary-ring": "oklch(43.2% 0.095 166.913)",
    "on-primary": "#FFFFFF",
    "primary-pressed": "oklch(26.2% 0.051 172.552)"
  });
});

test("no screen writes its own dark-green fill, and a primary fill has no plain white text", () => {
  const found = [];
  for (const file of SCREENS) {
    read(file).split(/\r?\n/).forEach((line, index) => {
      for (const [text] of line.matchAll(/"[^"]*"|`[^`]*`/g)) {
        if (/\bbg-(emerald-(800|900|950)|\[#(03543F|064E3B)\])/i.test(text)) found.push(`${file}:${index + 1} a raw green fill`);
        if (/(^|[\s"`])bg-primary(-alt|-ink)?[\s"`]/.test(text) && /\btext-white\b/.test(text)) found.push(`${file}:${index + 1} text-white on the primary fill`);
      }
    });
  }
  assert.deepEqual(found, []);
});

// [what, file, the text that finds the line, the classes it must have]
const PLACES = [
  ["the main button", "src/pos/PosComponents.jsx", 'data-look="main"', ["bg-primary", "text-on-primary"]],
  ["the round Sell button", "src/pos/PosComponents.jsx", "border-[3px] border-white", ["bg-primary-ink", "text-on-primary"]],
  ["the selected tick", "src/pos/PosComponents.jsx", "grid h-4 w-4", ["bg-primary-alt", "text-on-primary"]],
  ["Sell on Home", "src/pos/Home.jsx", 'data-home-sell=""', ["bg-primary", "text-on-primary"]],
  ["the count badge", "src/pos/SellItemsParts.jsx", 'data-count-badge=""', ["bg-primary", "text-on-primary"]],
  ["the switch", "src/pos/SwitchRow.jsx", "h-8 w-14 rounded-full", ["peer-checked:bg-primary"]],
  ["the plan progress", "src/pos/ManualDebtScreens.jsx", "cycleProgress}%", ["bg-primary"]],
  ["Next on 15, on hover", "src/pos/Sell.jsx", "enabled:hover:bg-", ["enabled:hover:bg-primary-pressed"]]
];

test("the main button, badges, ticks, the switch and progress use the primary roles", () => {
  for (const [what, file, marker, wanted] of PLACES) {
    const lines = read(file).split(/\r?\n/).filter((line) => line.includes(marker));
    assert.ok(lines.length > 0, `${what}: no line with ${marker} in ${file}`);
    for (const line of lines) for (const cls of wanted) assert.ok(line.split(/[\s"'`{}]+/).includes(cls), `${what}: ${cls}`);
  }
});
