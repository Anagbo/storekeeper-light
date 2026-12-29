import assert from "node:assert/strict";
import test from "node:test";
import { readUpload } from "../src/upload/readUpload.js";

// Upload: a file of five kinds of shop, as Excel saves it in three ways. The files are made here from one
// table, byte for byte: comma UTF-8 (1,250.50), semicolon Windows-1252 (1.250,50) and tab (1250.50).

const HEAD = ["Item name", "Selling price", "Cost", "Quantity", "Unit", "Low stock warning"];
// name, price in pesewas, cost, quantity in thousandths, unit as typed, warning, unit code
const SHOPS = {
  provisions: [
    ["Milo tin 400g", 6550, 5800, 24_000, "pcs", 6000, "piece"],
    ["Rice, long grain", 125_050, 110_000, 12_500, "Kg", 2500, "kg"],
    ["Groundnut oil", 4500, 3825, 7250, "Litres", null, "litre"],
    ["Nestlé Cerelac", 7000, null, 0, "packs", 1000, "pack"]
  ],
  medicine: [
    ["Paracetamol 500mg", 500, 320, 1_200_000, "packets", 50_000, "pack"],
    ["Paracetamol 250mg", 450, 0, 30_000, "PACK", 5000, "pack"],
    ["Cough syrup 100ml", 2575, 1990, 48_000, "btl", 12_000, "bottle"]
  ],
  "building materials": [
    ['1/2" pipe', 3500, 2800, 100_000, "piece", 10_000, "piece"],
    ["Cement; 50 kg", 9800, 9150, 1_500_000, "bags", 100_000, "bag"],
    ["Nails 3-in-1", 1850, 1200, 45_750, "kilos", 5500, "kg"]
  ],
  tyres: [
    ["265/65R17", 185_000, 150_000, 8000, "pcs", 2000, "piece"],
    ["195/65R15", 78_050, 65_000, 16_000, "", 4000, "piece"],
    ["007", 1_250_000, 1_000_000, 1000, "other", null, "other"]
  ],
  "clothing with sizes": [
    ["Shirt blue M", 8500, 6000, 10_000, "pc", 2000, "piece"],
    ["Shirt blue L", 8500, 6000, 12_000, "pc", 2000, "piece"],
    ["Ama’s socks", null, null, 6000, "dozen", 1000, "dozen"]
  ]
};

const grouped = (digits, sign) => digits.replace(/\B(?=(\d{3})+$)/g, sign);
function number(value, digits, { thousands, decimal }) {
  if (value === null) return "";
  const text = String(value).padStart(digits + 1, "0");
  const fraction = text.slice(-digits);
  const shown = digits === 3 ? fraction.replace(/0+$/, "") : fraction;
  return grouped(text.slice(0, -digits), thousands) + (shown ? decimal + shown : "");
}
const quoted = (cell, separator) => (cell.includes(separator) || /["\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell);
const WINDOWS = { "’": 0x92 };
const windows1252 = (text) => Uint8Array.from(text, (char) => WINDOWS[char] ?? (char.charCodeAt(0) < 256 ? char.charCodeAt(0) : 0x3f));
const utf8 = (text) => new TextEncoder().encode(text);

const FORMATS = {
  "comma UTF-8": { separator: ",", thousands: ",", decimal: ".", bytes: (text) => utf8(`\ufeff${text}`) },
  "semicolon Windows-1252": { separator: ";", thousands: ".", decimal: ",", bytes: windows1252 },
  tab: { separator: "\t", thousands: "", decimal: ".", bytes: utf8 }
};

function shopFile(rows, format) {
  const lines = [HEAD, ...rows.map(([name, price, cost, quantity, unit, warning]) => [
    // The cedi sign becomes a ? in Windows-1252, as in Excel.
    name, price === null ? "" : `₵${number(price, 2, format)}`, number(cost, 2, format), number(quantity, 3, format), unit, number(warning, 3, format)
  ])];
  const bytes = format.bytes(lines.map((cells) => cells.map((cell) => quoted(cell, format.separator)).join(format.separator) + "\r\n").join(""));
  return { name: "Items.CSV", type: "application/vnd.ms-excel", size: bytes.length, arrayBuffer: async () => bytes.slice().buffer };
}

for (const [shop, rows] of Object.entries(SHOPS)) {
  test(`${shop}: the three files give the same rows and the same fingerprint`, async () => {
    const expected = rows.map(([name, price, cost, quantity, , warning, unit], index) => ({
      row: index + 2, name, values: { pricePesewas: price, costPesewas: cost, unit, quantityMilli: quantity, lowStockAtMilli: warning }
    }));
    const fingerprints = new Set();
    for (const [what, format] of Object.entries(FORMATS)) {
      const result = await readUpload(shopFile(rows, format), { kind: "items", items: [] });
      assert.equal(result.ok, true, what);
      assert.deepEqual(result.rows.map(({ row, name, values }) => ({ row, name, values })), expected, what);
      assert.ok(result.rows.every(({ usable, outcome, problems, notes }) => usable && outcome === "new" && !problems.length && !notes.length), what);
      fingerprints.add(result.fingerprint);
    }
    assert.equal(fingerprints.size, 1);
  });
}

test("a file refused by its bytes or name never reaches the rows", async () => {
  const file = shopFile(SHOPS.tyres, FORMATS.tab);
  assert.deepEqual(await readUpload({ ...file, name: "Items.xlsx" }, { kind: "items" }), { ok: false, problem: { code: "not_csv", name: "Items.xlsx" } });
});
