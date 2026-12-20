import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { paletteVariables } from "../src/theme/palettes.js";
import { THEME_COLOURS } from "./helpers/themeColours.js";

// Palette run 1 (decisions 1 and 4): what a colour MEANS (money in, paid, late, a notice, WhatsApp, a chart bar) is a
// fixed variable of src/styles.css, the same in every palette. Only the palette roles may change with VITE_PALETTE.

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const FIXED = {
  "--color-status-money-in": "#03543F",
  "--color-status-green-50": "oklch(97.9% 0.021 166.113)",
  "--color-status-green-100": "oklch(95% 0.052 163.051)",
  "--color-status-green-200": "oklch(90.5% 0.093 164.15)",
  "--color-status-green-700": "oklch(50.8% 0.118 165.612)",
  "--color-status-green-800": "oklch(43.2% 0.095 166.913)",
  "--color-status-green-900": "oklch(37.8% 0.077 168.94)",
  "--color-status-green-950": "oklch(26.2% 0.051 172.552)",
  "--color-status-signed": "oklch(96.2% 0.044 156.743)",
  "--color-status-online": "#22C55E",
  "--color-status-online-halo": "rgba(34, 197, 94, 0.25)",
  "--color-status-online-text": "#14532D",
  "--color-status-error": "#B91C1C",
  "--color-status-red-50": "oklch(96.9% 0.015 12.422)",
  "--color-status-red-100": "oklch(94.1% 0.03 12.58)",
  "--color-status-red-200": "oklch(89.2% 0.058 10.001)",
  "--color-status-red-300": "oklch(81% 0.117 11.638)",
  "--color-status-red-800": "oklch(45.5% 0.188 13.697)",
  "--color-status-red-900": "oklch(41% 0.159 10.272)",
  "--color-status-red-950": "oklch(27.1% 0.105 12.094)",
  "--color-status-brown": "#92400E",
  "--color-status-amber": "#F59E0B",
  "--color-status-amber-soft": "#FEF3C7",
  "--color-status-category": "#FDE68A",
  "--color-status-amber-50": "oklch(98.7% 0.022 95.277)",
  "--color-status-amber-100": "oklch(96.2% 0.059 95.617)",
  "--color-status-amber-200": "oklch(92.4% 0.12 95.746)",
  "--color-status-amber-500": "oklch(76.9% 0.188 70.08)",
  "--color-status-amber-700": "oklch(55.5% 0.163 48.998)",
  "--color-status-amber-800": "oklch(47.3% 0.137 46.201)",
  "--color-status-amber-900": "oklch(41.4% 0.112 45.904)",
  "--color-status-amber-950": "oklch(27.9% 0.077 45.635)",
  "--color-whatsapp": "#25D366",
  "--color-chart-main": "#03543F",
  "--color-chart-spent": "#92400E",
  "--color-chart-before": "#64748B",
  "--color-chart-empty": "#94A3B8"
};

test("the fixed colours keep their exact values, and none is a palette role", () => {
  const fixed = Object.fromEntries(Object.entries(THEME_COLOURS).filter(([name]) => /^--color-(status|whatsapp|chart)/.test(name)));
  assert.deepEqual(fixed, FIXED);
  for (const name of Object.keys(paletteVariables("default"))) assert.equal(name in FIXED, false, name);
});

test("no screen writes its own red, amber, WhatsApp or online shade", () => {
  const found = [];
  for (const entry of readdirSync(new URL("../src/", import.meta.url), { recursive: true })) {
    const file = `src/${String(entry).replaceAll("\\", "/")}`;
    if (!/\.jsx?$/.test(file)) continue;
    read(file).split(/\r?\n/).forEach((line, index) => {
      // The owner's earth preset has the same brown as its primary (palette run 4); it is not a status there.
      if (file === "src/theme/palettes.js" && line.includes('earth: preset({ primary: "#92400E"')) return;
      if (/\b(rose|(?<!status-)amber)-\d{2,3}\b|#(B91C1C|92400E|F59E0B|FEF3C7|FDE68A|25D366|22C55E|14532D)\b/i.test(line)) found.push(`${file}:${index + 1}`);
    });
  }
  assert.deepEqual(found, []);
});

// A line of the source, the words that find it and the fixed colour it must use: a palette change must not recolour
// these. [what, file, the text that finds the line, the class]
const PLACES = [
  ["money in on Home", "src/pos/Home.jsx", 'data-cell="money-in" className=', "text-status-money-in"],
  ["money in on 24", "src/pos/TodaysTransactions.jsx", 'sign: "+"', "text-status-money-in"],
  ["money in in the wide table", "src/pos/TransactionTable.jsx", 'sign: "+"', "text-status-money-in"],
  ["debts paid on Money", "src/pos/MyMoney.jsx", 'data-row="debts-paid"', "text-status-green-900"],
  ["the tick of Payment received", "src/pos/DebtCollection.jsx", "data-check-circle=", "bg-status-green-900"],
  ["the tick of Sale recorded", "src/pos/SaleRecorded.jsx", "data-check-circle=", "bg-status-green-900"],
  ["the green status tag", "src/pos/PosComponents.jsx", "    green: ", "bg-status-green-100"],
  ["Saved in Settings", "src/pos/SettingsScreens.jsx", 'id="settings-shop-saved"', "text-status-green-900"],
  ["all sent on 79", "src/pos/NotSent.jsx", "data-not-sent-tick=", "text-status-green-700"],
  ["the signed tag", "src/pos/SignedTag.jsx", 'signed ? "border', "bg-status-signed"],
  ["a chart column", "src/pos/ColumnChart.jsx", "rounded-t-[4px]", "bg-chart-main"]
];

test("money in, paid, done and saved use the fixed status colours, the chart its fixed bar", () => {
  for (const [what, file, marker, cls] of PLACES) {
    const lines = read(file).split(/\r?\n/).filter((line) => line.includes(marker) && !/^\s*(\*|\/\/)/.test(line));
    assert.ok(lines.length > 0, `${what}: no line with ${marker} in ${file}`);
    for (const line of lines) assert.ok(line.split(/[\s"'`{}]+/).includes(cls), `${what}: ${cls} in ${line.trim().slice(0, 140)}`);
  }
});
