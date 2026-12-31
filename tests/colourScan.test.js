import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

// Palette run 3 (master item 4c): a colour is written in ONE place. In src, a hex or rgb()/oklch() value and a
// Tailwind colour class are allowed only in src/theme/palettes.js, in the --color-* variables of styles.css (the
// palette roles and the fixed status, WhatsApp and chart colours), or with an entry below that says why.
const SHADES = "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose";
const CLASS = new RegExp(`(?<![\\w-])(?:bg|text|border(?:-[trblxyse])?|ring(?:-offset)?|outline|divide|fill|stroke|from|via|to|shadow|accent|caret|decoration|placeholder)-(?:(?:${SHADES})-\\d{2,3}|white|black|ink|leaf(?:-dark)?|cream|gold|\\[(?:#[0-9A-Fa-f]{3,8}|(?:rgba?|hsla?|oklch)\\([^\\]]*)\\])(?:\\/\\d+)?!?(?![\\w-])`, "g");
const VALUE = /#(?:[0-9A-Fa-f]{8}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{3,4})(?![\w-])|(?<![\w-])(?:rgba?|hsla?|oklch)\([^)]*\)/g;

// token is matched whole; files (paths under src) narrows an entry to where that colour belongs. None of these
// follows a palette (run 3, decision 4): neutral greys, white, dark fills, disabled grey and print or canvas ink.
const ALLOWED = [
  { token: /^bg-white$/, reason: "the page and card white" },
  { token: /^text-(\[#(0F172A|334155|475569)\]|slate-(500|600|700|800|900|950))$/, reason: "neutral dark and grey text" },
  { token: /^text-(\[#(64748B|94A3B8)\]|slate-400)$/, reason: "disabled and muted grey text or icon" },
  { token: /^border-slate-500$/, reason: "the field border (neutral), also the selector that paints a field white" },
  { token: /^(border|ring|outline)-\[#0F172A\]$/, reason: "the dark neutral outline and keyboard ring (decision 6: stays fixed)" },
  { token: /^border-slate-(700|900|950)$/, reason: "dark neutral outline of close, cancel and dialog buttons" },
  { token: /^bg-(\[#0F172A\]|slate-500|slate-900\/5|slate-950\/(50|60))$/, reason: "dark neutral fill: PIN dot, handle, pressed look, scrim" },
  { token: /^rgba\(15, 23, 42, 0\.(35|55)\)$/, reason: "dark scrim behind a sheet or dialog, and the sheet's shadow" },
  { token: /^(border-white(\/35)?|ring-white)$/, files: ["pos/KeyValueRows.jsx", "pos/PosComponents.jsx", "pos/SellItemsParts.jsx"], reason: "a white line on a filled block or count badge" },
  { token: /^text-white$/, files: ["pos/DebtCollection.jsx", "pos/SaleRecorded.jsx", "pos/SavedCreditSummary.jsx", "pos/returns/ReturnScreens.jsx"], reason: "the white tick on a status-green circle" },
  { token: /^(text-white|border-white|outline-white)$/, files: ["pos/SaleStrip.jsx"], reason: "white text, tick and outlines on the solid status-green strip (sale_strip_placement 1)" },
  { token: /^#fff$/, files: ["pos/DebtCollection.jsx", "pos/PartyCard.jsx", "pos/ReceiptActions.jsx"], reason: "the white handset inside the WhatsApp icon" },
  { token: /^bg-\[#E2E8F0\]$/, files: ["pos/CustomerSignature.jsx", "pos/DebtCollection.jsx", "pos/SaleRecorded.jsx", "pos/SettingsScreens.jsx", "pos/softTile.js", "pos/StockChip.jsx", "pos/Strips.jsx", "pos/TransactionTable.jsx", "pos/ViewerHome.jsx"], reason: "the disabled grey, and the neutral grey chip (no stock, undone, the pale price level tag)" },
  { token: /^text-white$/, files: ["pos/Strips.jsx"], reason: "white text on the dark price level tag (price levels design, section 10)" },
  { token: /^bg-\[#CBD5E1\]$/, files: ["pos/TransactionTable.jsx"], reason: "the grey payment and reason chips (wiring soft_tiles)" },
  { token: /^bg-slate-100$/, files: ["pos/PinField.jsx"], reason: "disabled grey of a PIN box" },
  { token: /^bg-slate-200$/, files: ["pos/ItemScreens.jsx", "pos/OwedScreens.jsx", "pos/TodaysTransactions.jsx"], reason: "loading skeleton bars and the neutral Added tag" },
  { token: /^bg-slate-(300|400)$/, files: ["pos/MoMoSettings.jsx", "pos/SwitchRow.jsx"], reason: "the track of a switch that is off" },
  { token: /^#94A3B8$/, files: ["pos/PosComponents.jsx"], reason: "the grey square of On this device (a status shape)" },
  { token: /^#(ffffff|0f172a|334155|64748b)$/, files: ["pos/theme.js", "pos/theme.css"], reason: "page shell tokens, measured by pageContrast.test.js" },
  { token: /^#(fff|64748B|0F172A)$/, files: ["styles.css"], reason: "white fields, example text and the neutral focus ring" },
  { token: /^#(17221d|f5f7f2)$/, files: ["styles.css"], reason: "the :root text and background before the app shell paints" },
  { token: /^#0F172A$/, files: ["pos/SignatureBox.jsx"], reason: "the pen ink drawn on the signature canvas" },
  { token: /^#(064E3B|D1FAE5|0F172A|475569|CBD5E1|F8FAFC|FFFFFF)$/, files: ["pos/invoice/buildInvoice.js"], reason: "the approved look of the invoice, a PDF: it has no CSS variables and does not follow the shop's palette" }
];

// The colours a source file writes: comments and the colour variables themselves are not uses.
export function coloursIn(source) {
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "))
    .replace(/(^|\s)\/\/.*$/gm, "$1")
    .replace(/^[ \t]*--color-[a-z0-9-]+:.*$/gm, "");
  return code.split("\n").flatMap((line, index) => {
    const classes = line.match(CLASS) ?? [];
    const values = line.replace(CLASS, " ").match(VALUE) ?? [];
    return [...classes, ...values].map((token) => ({ token: token.replace(/!$/, ""), line: index + 1 }));
  });
}

const allows = (entry, file, token) => entry.token.test(token) && (!entry.files || entry.files.includes(file));

const root = new URL("../src/", import.meta.url);
const uses = readdirSync(root, { recursive: true })
  .map((entry) => String(entry).replaceAll("\\", "/"))
  .filter((file) => /\.(jsx?|css)$/.test(file) && file !== "theme/palettes.js")
  .flatMap((file) => coloursIn(readFileSync(new URL(file, root), "utf8")).map((use) => ({ ...use, file })));

test("no colour is written outside the palette and the fixed variables, unless allow-listed with a reason", () => {
  const hits = uses.filter(({ file, token }) => !ALLOWED.some((entry) => allows(entry, file, token)));
  assert.deepEqual(hits.map(({ file, line, token }) => `${file}:${line} ${token}`), []);
});

test("every allow-list entry has a reason and is still used", () => {
  for (const entry of ALLOWED) {
    assert.ok(entry.reason?.length > 10, `${entry.token}: a reason`);
    assert.ok(uses.some(({ file, token }) => allows(entry, file, token)), `${entry.token} ${entry.files ?? ""}: no longer used, remove it`);
  }
});

test("the scan sees a class and a value, and not a comment or a variable", () => {
  const found = (source) => coloursIn(source).map((use) => use.token);
  assert.deepEqual(found(`<p className="hover:bg-emerald-900 border-t-2 border-[#E2E8F0]! text-primary">`), ["bg-emerald-900", "border-[#E2E8F0]"]);
  assert.deepEqual(found(`const grey = { color: "#94A3B8", boxShadow: "0 0 0 1px rgba(0, 0, 0, 0.2)" };`), ["#94A3B8", "rgba(0, 0, 0, 0.2)"]);
  assert.deepEqual(found(`// #E2E8F0 bg-slate-100\n/* #fff */\n  --color-edge: #E2E8F0;`), []);
});
