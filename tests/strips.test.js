import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { PALETTES, paletteVariables } from "../src/theme/palettes.js";
import { contrast } from "./helpers/colourContrast.js";
import { loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";
import { stripeOf } from "./helpers/rowStripe.js";
import { THEME_COLOURS } from "./helpers/themeColours.js";

// rules_global.strips: the one module that draws the read-only lists (src/pos/Strips.jsx), and that nothing else does.
// Its sizes and colours on a real page are in tests/stripsEdge.test.js.

const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
const MODULE = "pos/Strips.jsx";
const strips = () => loadJsx(`src/${MODULE}`);
const draw = async (name, props) => {
  const { [name]: type } = await strips();
  return (await render({ type, props })).tree;
};
const nodes = (tree, type) => [...walk(tree)].filter((node) => node.type === type);
const classes = (node) => ` ${node.props.className} `;

const COLUMNS = [{ id: "name", head: "Seller" }, { id: "count", head: "Sales" }, { id: "money", head: "Amount" }];
const row = (key, more = {}) => ({ key, cells: { name: key, count: 3, money: "₵5.00" }, ...more });

test("the heading row and every strip come from the one list of columns, in its order", async () => {
  const tree = await draw("StripTable", { columns: COLUMNS, rows: [row("Ama"), row("Kofi")] });
  assert.equal(nodes(tree, "table").length, 1);
  const heads = nodes(tree, "thead").flatMap((head) => nodes(head, "th"));
  assert.deepEqual(heads.map((head) => [textOf(head), head.props.scope]), [["Seller", "col"], ["Sales", "col"], ["Amount", "col"]], "real column headers");
  assert.deepEqual(heads.map((head) => /text-right/.test(classes(head))), [false, true, true]);
  for (const head of heads) assert.doesNotMatch(classes(head), /\bbg-|\bborder/, "no tint, no line, no strip");
  const rows = nodes(nodes(tree, "tbody")[0], "tr");
  assert.deepEqual(rows.map((strip) => [...nodes(strip, "th"), ...nodes(strip, "td")].map(textOf)), [["Ama", "3", "₵5.00"], ["Kofi", "3", "₵5.00"]]);
  // The other order of the columns gives the other order of both.
  const turned = await draw("StripTable", { columns: [COLUMNS[0], COLUMNS[2], COLUMNS[1]], rows: [row("Ama")] });
  assert.equal(textOf(turned), "SellerAmountSalesAma₵5.003");
});

test("a table whose columns have no word has no heading row", async () => {
  const tree = await draw("StripTable", { columns: [{ id: "name" }, { id: "money" }], rows: [row("Rice")] });
  assert.equal(nodes(tree, "thead").length, 0);
  assert.equal(textOf(tree), "Rice₵5.00");
});

test("a read-only strip: 44px, white, strip text, no button and no arrow; its amounts are bold, its words are not", async () => {
  const [strip] = nodes(nodes(await draw("StripTable", { columns: [COLUMNS[0], { ...COLUMNS[1], words: true }, COLUMNS[2]], rows: [row("Ama", { "data-seller-row": "s-1" })] }), "tbody")[0], "tr");
  assert.match(classes(strip), / h-11 /);
  assert.deepEqual([strip.props["data-seller-row"], strip.props["data-strip"], strip.props.tabIndex], ["s-1", "read", -1], "its mark, and the focus after Show more");
  assert.equal(nodes(strip, "button").length + nodes(strip, "svg").length, 0);
  const cells = [...nodes(strip, "th"), ...nodes(strip, "td")];
  for (const cell of cells) for (const wanted of ["bg-white", "border-strip-edge", "first:rounded-l-strip", "last:rounded-r-strip"]) assert.ok(classes(cell).includes(` ${wanted} `), `${textOf(cell)}: ${wanted}`);
  assert.deepEqual(cells.map((cell) => classes(cell).match(/ font-(\w+) /)[1]), ["name", "body", "amount"]);
});

test("a strip that opens something: 56px, one button over all of it, and an arrow; the others of its table are the same", async () => {
  let opened = 0;
  const tree = await draw("StripTable", { columns: COLUMNS, rows: [row("Rice", { open: { "data-stock-row": "b-1", onClick: () => { opened += 1; } } })] });
  const [strip] = nodes(nodes(tree, "tbody")[0], "tr");
  assert.match(classes(strip), / h-14 /);
  assert.deepEqual([strip.props["data-strip"], strip.props.tabIndex], ["open", undefined]);
  const [button, ...others] = nodes(strip, "button");
  assert.equal(others.length, 0);
  assert.match(classes(button), / after:absolute after:inset-0 /);
  assert.deepEqual([textOf(button), button.props["data-stock-row"]], ["Rice", "b-1"]);
  button.props.onClick();
  assert.equal(opened, 1);
  // The arrow has a cell in every strip and one, with nothing in it, in the heading row.
  assert.equal(nodes(strip, "td").length, 3);
  assert.equal(nodes(nodes(tree, "thead")[0], "td").length, 1);
});

test("a helper line, a bar, a plain name, a reason, and a column before the names", async () => {
  const [helped] = nodes(await draw("StripTable", { columns: COLUMNS, rows: [row("Ama", { helper: "Owing since 01/12/2026", plain: true })] }), "tr").slice(1);
  const [name] = nodes(helped, "th");
  assert.match(classes(name), / font-body/);
  const helper = nodes(name, "span").find((node) => node.props["data-strip-helper"] !== undefined);
  assert.match(classes(helper), / text-helper .*text-\[#475569\]/);

  const barOf = async (value) => [...walk(await draw("StripTable", { columns: COLUMNS, rows: [row("Cash", { bar: { value, biggest: 900, colour: "bg-chart-main" } })] }))].find((node) => node.props?.["data-bar"] !== undefined);
  assert.deepEqual(nodes(await barOf(300), "span").slice(1).map((part) => part.props.style.flexGrow), [300, 600]);
  assert.deepEqual(nodes(await barOf(0), "span").slice(1).map((part) => part.props.style.flexGrow), [900], "nothing for 0");

  const [reason] = nodes(nodes(await draw("StripTable", { columns: COLUMNS, rows: [row("Rope", { reason: "The unit changed." })] }), "tbody")[0], "tr");
  assert.equal(textOf(reason), "Rope3The unit changed.");
  assert.equal(nodes(reason, "td").at(-1).props.colSpan, 1);

  const led = await draw("StripTable", { columns: [{ id: "long", head: "How long" }, { id: "name", head: "Name", main: true }, { id: "money", head: "Amount" }], rows: [{ key: "1", cells: { long: "7 days or less", name: "Ama", money: "₵5.00" }, helper: "since" }] });
  assert.deepEqual(nodes(nodes(led, "thead")[0], "th").map((head) => /text-left/.test(classes(head))), [true, true, false]);
  assert.equal(textOf(nodes(nodes(led, "tbody")[0], "th")[0]), "Amasince", "the helper is under the name");
});

test("the card is tinted and has its title; a summary row is a line on the tint, no strip", async () => {
  const card = await draw("StripCard", { title: "Sales by seller", "data-card": "x", children: "in it" });
  const [section] = nodes(card, "section");
  assert.match(classes(section), / rounded-\[22px\] .* bg-stripe /);
  assert.equal(section.props["data-card"], "x");
  assert.equal(textOf(nodes(card, "h2")[0]), "Sales by seller");
  assert.equal(nodes(await draw("StripCard", { children: "in it" }), "h2").length, 0);
  const total = nodes(await draw("StripTotal", { label: "Total", children: "₵9.00" }), "p")[0];
  assert.match(classes(total), / text-\[17px\] .* border-t /);
  assert.doesNotMatch(classes(total), /bg-|text-strip/);
  const second = nodes(await draw("StripTotal", { label: "On credit", line: false, tone: "text-[#475569]", children: "₵1.00" }), "p")[0];
  assert.doesNotMatch(classes(second), /border-t/, "one line above them all");
  assert.match(classes(second), / text-\[#475569\] /);
});

test("the roles: 15px text, a 14px corner, and a line that is white until S is 0", () => {
  assert.match(css, /--text-strip: 15px;\s*--radius-strip: 14px;/);
  assert.equal(THEME_COLOURS["--color-strip-edge"], "color-mix(in srgb, white min(100%, var(--row-stripe) * 100), var(--color-edge))");
});

// The words that stand on the strips and on the tint: the neutral texts and the status colours.
const WORDS = ["#0F172A", "#334155", "#475569", "#03543F", "#92400E", "#B91C1C"];

for (const key of Object.keys(PALETTES)) {
  test(`${key}: at S=7 the card can be told from the strips; at S=15 the words on both have 4.5:1`, (context) => {
    // Only told, not asked: at 7 the card of slate, charcoal and moss is a little darker than their light tint.
    const light = paletteVariables(key)["--color-light"];
    const [tint, strongest] = [stripeOf(key, 7), stripeOf(key, 15)];
    const least = Math.min(...WORDS.flatMap((word) => [contrast(word, strongest), contrast(word, "#FFFFFF")]));
    context.diagnostic(`${key}: ${tint} ${contrast(tint, "#FFFFFF").toFixed(3)}, light ${contrast(light, "#FFFFFF").toFixed(3)}, words at 15 ${least.toFixed(2)}`);
    assert.ok(contrast(tint, "#FFFFFF") >= 1.05, "it is not white");
    assert.ok(least >= 4.5, `words ${least.toFixed(2)}`);
  });
}

const root = new URL("../src/", import.meta.url);
const sources = readdirSync(root, { recursive: true })
  .map((entry) => String(entry).replaceAll("\\", "/"))
  .filter((file) => /\.(jsx?|css)$/.test(file))
  .map((file) => [file, readFileSync(new URL(file, root), "utf8")]);

// A white box with the corner of a strip that is no field and no button: these are none of a list.
const BOXES = {
  "pos/Home.jsx": 2, // the Money in and Spent tiles in the hero
  "pos/StockArrived.jsx": 1 // a line of the delivery: a card with its fields (picture stock-0-stock-arrived)
};

test("no other file draws a strip: the corner, the text, the tint and the line are used in the module only", () => {
  const own = /(?<![\w-])rounded-(?:[lrtbse]{1,2}-)?strip(?![\w-])|(?<![\w-])text-strip(?![\w-])|bg-stripe|strip-edge|--(?:radius|text)-strip|--color-stripe/;
  const hits = sources.filter(([file]) => file !== "styles.css" && file !== MODULE).flatMap(([file, code]) => code.split("\n").flatMap((line, index) => (own.test(line) && !/^\s*\/\//.test(line) ? [`${file}:${index + 1}`] : [])));
  assert.deepEqual(hits, []);
  const boxes = {};
  for (const [file, code] of sources.filter(([file]) => file.endsWith(".jsx") && file !== MODULE)) {
    for (const line of code.split("\n")) {
      if (!/<(?:div|li|tr|td|th|dl|dd|span)\b/.test(line) || !/rounded-(?:[a-z]+-)?\[14px\]/.test(line) || !/(?<![\w:-])bg-white/.test(line)) continue;
      if (/<button|border-slate-500|border-status-|role="listbox"/.test(line)) continue;
      boxes[file] = (boxes[file] ?? 0) + 1;
    }
  }
  assert.deepEqual(boxes, BOXES, "draw it with StripTable");
});
