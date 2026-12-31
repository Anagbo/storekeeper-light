import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildWorkbook } from "../src/export/buildWorkbook.js";
import { EXPORT_LOOKS } from "../src/export/looks.js";
import { allTexts, columnOf, fillOf, headingsOf, hexOf, inkOf, readBook, sampleReport } from "./helpers/exportSample.js";

// How the file is drawn in each look, read back from the built file. The colours are written out again here from
// docs/handoff/export-looks.md, so a change in src/export/looks.js shows. The numbers: tests/exportFiles.test.js.
const RED = ["FECACA", "991B1B"];
const EXPECTED = {
  green: { title: "03543F", subtitle: ["ECFDF5", "065F46"], header: "059669", shops: [["D1FAE5", "065F46"], ["DBEAFE", "1E40AF"], ["FEF3C7", "92400E"]], weekend: ["E9D5FF", "6B21A8"], debts: "047857", spent: "B91C1C", scale: ["FCA5A5", "FDE68A", "6EE7B7"], flag: RED },
  ocean: { title: "0C4A6E", subtitle: ["F0F9FF", "075985"], header: "0284C7", shops: [["BAE6FD", "075985"], ["C7D2FE", "3730A3"], ["A7F3D0", "047857"]], weekend: ["FDE68A", "92400E"], debts: "047857", spent: "B91C1C", scale: ["BAE6FD", "7DD3FC", "0284C7"], flag: RED },
  sunset: { title: "7C2D12", subtitle: ["FFF7ED", "9A3412"], header: "EA580C", shops: [["FED7AA", "9A3412"], ["FBCFE8", "9D174D"], ["FEF08A", "854D0E"]], weekend: ["E9D5FF", "6B21A8"], debts: "047857", spent: "B91C1C", scale: ["FEF3C7", "FDBA74", "F97316"], flag: RED },
  berry: { title: "4A044E", subtitle: ["FDF4FF", "86198F"], header: "A21CAF", shops: [["F5D0FE", "86198F"], ["DDD6FE", "5B21B6"], ["FECDD3", "9F1239"]], weekend: ["FEF08A", "854D0E"], debts: "047857", spent: "B91C1C", scale: ["FBCFE8", "E9D5FF", "A855F7"], flag: RED },
  slate: { title: "1E293B", subtitle: ["F8FAFC", "334155"], header: "475569", shops: [["FFFFFF", "1E3A5F"], ["FFFFFF", "0F766E"], ["FFFFFF", "92400E"]], weekend: ["E2E8F0", "334155"], debts: "047857", spent: "B91C1C", scale: ["F8FAFC", "E2E8F0", "94A3B8"], flag: RED },
  sand: { title: "44403C", subtitle: ["FAFAF9", "57534E"], header: "78716C", shops: [["FFFFFF", "92400E"], ["FFFFFF", "3F6212"], ["FFFFFF", "1E3A5F"]], weekend: ["E7E5E4", "44403C"], debts: "047857", spent: "B91C1C", scale: ["FAFAF9", "E7E5E4", "A8A29E"], flag: RED },
  charcoal: { title: "111827", subtitle: ["F3F4F6", "374151"], header: "1F2937", shops: [["FFFFFF", "111827"], ["FFFFFF", "6B7280"], ["FFFFFF", "059669"]], weekend: ["D1D5DB", "111827"], debts: "059669", spent: "374151", scale: ["F9FAFB", "A7F3D0", "10B981"], flag: ["111827", "FFFFFF"] },
  plain: null
};
const LOOKS = Object.keys(EXPECTED);
const FIRST = 5;
const DAYS = 14;
const LAST = FIRST + 3 * DAYS - 1;
// The Saturday, the fifth day of the sample; Tuesday is its first.
const SATURDAY = FIRST + 4 * 3;

const cellsOf = (sheet) => {
  const cells = [];
  sheet.eachRow((row) => row.eachCell((cell) => cells.push(cell)));
  return cells;
};
const open = async (look, options) => readBook(await buildWorkbook(sampleReport(options), look));
const headerRowOf = (sheet, look) => (sheet.name === "By shop" && look !== "plain" ? 3 : 4);
const edge = (side) => side && [side.style, hexOf(side.color)];

test("the looks of the app are the ones checked here", () => {
  assert.deepEqual(Object.keys(EXPORT_LOOKS), LOOKS);
});

for (const look of LOOKS) {
  const plain = look === "plain";

  test(`${look}: the sheets, the frozen part, the filter, the total, the headings and the page`, async () => {
    const book = await open(look, { names: ["=Kejetia", "Ama’s Shop", "Kofi’s Shop"] });
    assert.deepEqual(book.worksheets.map(({ name }) => name), ["Daily summary", "By shop", "Read me"]);
    assert.deepEqual((await open(look, { names: ["Adum shop"] })).worksheets.map(({ name }) => name), ["Daily summary", "Read me"]);
    const [daily, byShop] = book.worksheets;

    const [view] = daily.views;
    assert.deepEqual([view.state, view.xSplit, view.ySplit, view.topLeftCell], ["frozen", 3, 4, "D5"]);
    assert.equal(daily.autoFilter, `A4:N${LAST}`);
    assert.deepEqual(headingsOf(daily, 4), ["Date", "Day", "Shop", "Sales", "Cash", "MoMo", "Given on credit", "Debts paid", "Returned", "Money spent", "Estimated profit", "Profit counted on", "Number of sales", "Currency"]);
    assert.equal(headingsOf(byShop, headerRowOf(byShop, look)).includes("Share of sales"), plain);

    const totalRow = plain ? LAST + 1 : LAST + 2;
    for (const heading of ["Sales", "Cash", "MoMo", "Given on credit", "Debts paid", "Returned", "Money spent", "Estimated profit", "Number of sales"]) {
      const cell = daily.getCell(totalRow, columnOf(daily, 4, heading));
      const letter = cell.address.replace(/\d+/, "");
      assert.equal(cell.formula, `SUBTOTAL(109,${letter}${FIRST}:${letter}${LAST})`, heading);
    }
    assert.match(daily.getCell(totalRow + (plain ? 2 : 1), 1).value, /^The total follows the filter: /);
    for (const row of [0, 1, 2]) assert.match(byShop.getCell(headerRowOf(byShop, look) + 1 + row, 2).formula, /^SUMIFS\('Daily summary'!/);
    assert.match(byShop.getCell(headerRowOf(byShop, look) + 1, columnOf(byShop, headerRowOf(byShop, look), "Best day (sales)")).formula, /^_xlfn\.MAXIFS\(/);

    for (const sheet of [daily, byShop]) {
      const number = headerRowOf(sheet, look);
      assert.equal(sheet.getRow(number).height, plain ? 26 : 30);
      headingsOf(sheet, number).forEach((heading, index) => {
        const cell = sheet.getCell(number, index + 1);
        assert.ok(!cell.alignment.wrapText && !heading.includes("\n"), `${heading}: on one line`);
        assert.equal(cell.alignment.vertical, "middle");
        const money = sheet.getCell(number + 1, index + 1).numFmt?.startsWith("#,##0.00");
        if (money) assert.deepEqual([cell.alignment.horizontal, cell.alignment.indent], ["right", 2], heading);
        const { width } = sheet.getColumn(index + 1);
        assert.ok(width >= heading.length * 1.15 + 5.5, `${sheet.name}, ${heading}: ${width} is too narrow`);
      });
    }
    for (const sheet of book.worksheets) {
      assert.equal(sheet.views[0].showGridLines, false, sheet.name);
      assert.deepEqual([sheet.pageSetup.orientation, sheet.pageSetup.fitToPage, sheet.pageSetup.fitToWidth, sheet.pageSetup.fitToHeight], ["landscape", true, 1, 0], sheet.name);
      for (const cell of cellsOf(sheet)) if (cell.value !== null) assert.equal(cell.font.name, "Arial", `${sheet.name} ${cell.address}`);
    }
    assert.equal(daily.pageSetup.printTitlesRow, "4:4");
    assert.deepEqual([daily.getCell("A5").numFmt, daily.getCell(FIRST, columnOf(daily, 4, "Profit counted on")).numFmt], ["dd/mm/yyyy", "0%"]);
    assert.deepEqual([5, 8, 17, 20, 23].map((row) => daily.getCell(row, 2).value), ["Tue", "Wed", "Sat", "Sun", "Mon"]);
    for (const row of [4, 5]) assert.deepEqual([1, 2].map((column) => daily.getCell(row, column).alignment.horizontal), ["left", "left"]);
    assert.deepEqual([1, 2].map((column) => daily.getColumn(column).width), [14, 9.1]);

    // A name that a spreadsheet could take for a formula is text, with a quote before it.
    assert.equal(daily.getCell(FIRST, columnOf(daily, 4, "Shop")).value, "'=Kejetia");
    assert.equal(byShop.getCell(headerRowOf(byShop, look) + 1, 1).value, "'=Kejetia");
  });

  test(`${look}: the rules that colour cells: no data bar, and the flag never on a dash`, async () => {
    const book = await open(look);
    const [daily, ...others] = book.worksheets;
    const rules = daily.conditionalFormattings.flatMap(({ ref, rules: list }) => list.map((rule) => ({ ref, ...rule })));
    assert.deepEqual(rules.map(({ type }) => type), plain ? ["expression"] : ["colorScale", "expression"]);
    for (const sheet of others) assert.deepEqual(sheet.conditionalFormattings, [], sheet.name);
    const letter = (heading) => daily.getCell(4, columnOf(daily, 4, heading)).address.replace(/\d+/, "");
    const flag = rules.at(-1);
    const counted = letter("Profit counted on");
    assert.equal(flag.ref, `${counted}${FIRST}:${counted}${LAST}`);
    assert.equal(counted, "L");
    assert.deepEqual(flag.formulae, [`AND(ISNUMBER(${counted}5),ROUND(${counted}5,2)<0.7)`]);
    assert.deepEqual([hexOf(flag.style.fill.bgColor), hexOf(flag.style.font.color), flag.style.font.bold], [...(EXPECTED[look]?.flag ?? ["D9D9D9", "262626"]), true]);
    if (plain) return;
    const [scale] = rules;
    assert.equal(scale.ref, `${letter("Estimated profit")}${FIRST}:${letter("Estimated profit")}${LAST}`);
    assert.deepEqual(scale.color.map(hexOf), EXPECTED[look].scale);
    assert.deepEqual(scale.cfvo.map(({ type, value }) => [type, value]), [["min", undefined], ["percentile", 50], ["max", undefined]]);
  });
}

// What the flag's own formula says of a cell, with or without ROUND in it, so the test is of the formula in the file.
function flagged(formula, value) {
  const [, cell, asked, below] = /^AND\(ISNUMBER\(([A-Z]+5)\),(.+)<(0\.\d+)\)$/.exec(formula);
  assert.ok([cell, `ROUND(${cell},2)`].includes(asked), `a formula this test does not know: ${formula}`);
  const twoPlaces = (number) => Math.round(Number((number * 100).toPrecision(12))) / 100;
  return typeof value === "number" && (asked === cell ? value : twoPlaces(value)) < Number(below);
}

for (const look of ["green", "plain"]) {
  test(`${look}: the flag goes by the percentage the reader sees: 69.5% is 70%, no flag; 69.4% is 69%, a flag`, async () => {
    const report = sampleReport();
    const values = [0.695, 0.694, 0.7, 0.69, 0, null, 1];
    values.forEach((countedOn, index) => { report.rows[index].countedOn = countedOn; });
    const sheet = (await readBook(await buildWorkbook(report, look))).getWorksheet("Daily summary");
    const column = columnOf(sheet, 4, "Profit counted on");
    const [formula] = sheet.conditionalFormattings.flatMap(({ rules }) => rules).find(({ type }) => type === "expression").formulae;
    const seen = values.map((_, index) => sheet.getCell(FIRST + index, column));
    assert.deepEqual(seen.map(({ value }) => value), values.map((value) => value ?? "–"), "the exact part is in the cell; none is a dash");
    assert.ok(seen.every(({ numFmt }) => numFmt === "0%"), "shown with no decimals");
    assert.deepEqual(seen.map(({ value }) => flagged(formula, value)), [false, true, false, true, true, false, false]);
  });
}

for (const look of LOOKS.filter((name) => name !== "plain")) {
  test(`${look}: its colours, as export-looks.md has them`, async () => {
    const { title, subtitle, header, shops, weekend, debts, spent } = EXPECTED[look];
    const [daily, byShop, readMe] = (await open(look)).worksheets;
    const colours = (cell) => [fillOf(cell), inkOf(cell), Boolean(cell.font.bold)];
    for (const sheet of [daily, byShop, readMe]) assert.deepEqual(colours(sheet.getCell("A1")), [title, "FFFFFF", true], sheet.name);
    assert.deepEqual(colours(daily.getCell("A2")).slice(0, 2), subtitle);
    for (const sheet of [daily, byShop]) {
      const number = headerRowOf(sheet, look);
      const last = sheet === daily ? LAST + 2 : number + 4;
      headingsOf(sheet, number).forEach((heading, index) => {
        assert.deepEqual(colours(sheet.getCell(number, index + 1)), [header, "FFFFFF", true], heading);
        assert.deepEqual(colours(sheet.getCell(last, index + 1)), [title, "FFFFFF", true], `total ${heading}`);
      });
    }
    const special = (name) => ({ Shop: [name, true], Sales: ["1F2937", true], "Debts paid": [debts, true], "Money spent": [spent, false] });
    for (let row = FIRST; row <= LAST; row += 1) {
      const [fill, name] = shops[(row - FIRST) % 3];
      const isWeekend = [SATURDAY, SATURDAY + 3, SATURDAY + 21, SATURDAY + 24].some((start) => row >= start && row < start + 3);
      headingsOf(daily, 4).forEach((heading, index) => {
        const expected = heading === "Day" && isWeekend ? [...weekend, true] : [fill, ...(special(name)[heading] ?? ["1F2937", false])];
        assert.deepEqual(colours(daily.getCell(row, index + 1)), expected, `row ${row} ${heading}`);
      });
    }
    shops.forEach(([fill, name], index) => assert.deepEqual(colours(byShop.getCell(4 + index, 1)), [fill, name, true]));
  });
}

test("more shops than colour pairs: the fourth starts again at the first", async () => {
  const sheet = (await open("green", { names: ["A", "B", "C", "D"] })).getWorksheet("By shop");
  assert.deepEqual([4, 5, 6, 7].map((row) => fillOf(sheet.getCell(row, 1))), ["D1FAE5", "DBEAFE", "FEF3C7", "D1FAE5"]);
});

test("plain: only its greys, its lines, and the date in grey on the later rows of a day", async () => {
  const book = await open("plain");
  const [daily, byShop] = book.worksheets;
  for (const sheet of book.worksheets) {
    for (const cell of cellsOf(sheet)) {
      assert.ok([undefined, "F2F2F2"].includes(fillOf(cell)), `${sheet.name} ${cell.address}: ${fillOf(cell)}`);
      if (cell.value !== null) assert.ok(["262626", "595959", "A6A6A6"].includes(inkOf(cell)), `${sheet.name} ${cell.address}: ${inkOf(cell)}`);
    }
    assert.deepEqual(sheet.model.merges, [], `${sheet.name}: no merged cells`);
  }
  headingsOf(daily, 4).forEach((heading, index) => {
    const at = (row) => daily.getCell(row, index + 1);
    assert.deepEqual([fillOf(at(4)), edge(at(4).border.bottom)], ["F2F2F2", ["medium", "262626"]], heading);
    assert.deepEqual([5, 6, 7].map((row) => edge(at(row).border.bottom)), [["thin", "E7E7E7"], ["thin", "E7E7E7"], ["thin", "7F7F7F"]], heading);
    assert.deepEqual([fillOf(at(LAST + 1)), edge(at(LAST + 1).border.top), edge(at(LAST + 1).border.bottom)], ["F2F2F2", ["thin", "262626"], ["double", "262626"]], heading);
    assert.equal(Boolean(at(5).font.bold), ["Shop", "Sales", "Estimated profit"].includes(heading), heading);
  });
  for (const column of [1, 2]) assert.deepEqual([5, 6, 7, 8].map((row) => inkOf(daily.getCell(row, column))), ["262626", "A6A6A6", "A6A6A6", "262626"], `column ${column}`);
  assert.equal(daily.getCell(LAST + 1, 1).value, "Total");
  assert.equal(byShop.getCell("C5").numFmt, "0.0%");
});

test("plain: every formula names the column it is about, with and without profit", async () => {
  for (const [profit, last, sums] of [
    [true, "N", { B: "D", D: "G", E: "H", F: "I", G: "J", H: "K" }],
    [false, "L", { B: "D", D: "G", E: "H", F: "I", G: "J" }]
  ]) {
    const [daily, byShop] = (await open("plain", { profit })).worksheets;
    assert.equal(daily.autoFilter, `A4:${last}${LAST}`);
    assert.equal(daily.getCell("D5").formula, "E5+F5+G5");
    const totals = headingsOf(daily, 4).map((_, index) => daily.getCell(LAST + 1, index + 1)).filter(({ formula }) => formula).map(({ address }) => address.replace(/\d+/, ""));
    assert.deepEqual(totals, profit ? ["D", "E", "F", "G", "H", "I", "J", "K", "M"] : ["D", "E", "F", "G", "H", "I", "J", "K"]);
    const range = (letter) => `'Daily summary'!$${letter}$5:$${letter}$${LAST}`;
    for (const [column, source] of Object.entries(sums)) {
      assert.equal(byShop.getCell(`${column}5`).formula, `SUMIFS(${range(source)},${range("C")},$A5)`, column);
      assert.equal(byShop.getCell(`${column}4`).value, daily.getCell(`${source}4`).value, `${column}: the same heading as ${source}`);
    }
    const best = columnOf(byShop, 4, "Best day (sales)");
    assert.equal(byShop.getCell(5, best).formula, `_xlfn.MAXIFS(${range("D")},${range("C")},$A5)`);
  }
});

test("the words: the short name, and none of the mock's own", async () => {
  for (const look of LOOKS) {
    const book = await open(look);
    const words = allTexts(book).join("\n");
    assert.doesNotMatch(words, /mock|green bar|% of sales\)/i, look);
    const readMe = book.getWorksheet("Read me");
    const names = [];
    const texts = {};
    readMe.eachRow((row, number) => { if (number > 1) names.push(row.getCell(1).value); texts[row.getCell(1).value] = row.getCell(2).value; });
    assert.equal(texts["Estimated profit"], "A good guess, not exact. The days add up to Estimated profit on My money for the same days.", look);
    const byShop = book.getWorksheet("By shop");
    assert.equal(byShop.getCell(headerRowOf(byShop, look) + 3 + 1 + 2, 1).value, "Profit counted on is the part of the sales that has a cost.", look);
    assert.doesNotMatch(words, /only (on )?goods/i, `${look}: the words before`);
    assert.deepEqual(names, ["Daily summary", "By shop", "Sales", "Debts paid", "Estimated profit", look === "plain" ? "Colour" : "Colours", "CSV"], look);
  }
});
