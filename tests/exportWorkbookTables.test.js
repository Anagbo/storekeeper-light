import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCsv } from "../src/export/buildCsv.js";
import { buildWorkbook } from "../src/export/buildWorkbook.js";
import { EXPORT_LOOKS } from "../src/export/looks.js";
import { allTexts, calculate, columnOf, fillOf, headingsOf, hexOf, inkOf, readBook, shownIn } from "./helpers/exportSample.js";
import { FRESHNESS, NO_SALES_ON, PRIVATE, screenReports } from "./helpers/exportScreens.js";

// The files of the four screens, read back in each look: Sales, Sale lines, Stock now and Money spent beside the Daily
// summary. How the Daily summary itself is drawn: tests/exportWorkbook.test.js. The figures: the exportSaleTables,
// exportMoneySpent and exportStockNow tests.
const LOOKS = Object.keys(EXPORT_LOOKS);
const SHEETS = {
  whatSells: ["Daily summary", "Sales", "Sale lines", "Read me"],
  stock: ["How my stock fared", "Stock now", "Read me"],
  customers: ["Money spent", "Read me"],
  allShops: ["Daily summary", "By shop", "Money spent", "Stock now", "Read me"]
};
const TABLES = {
  Sales: { frozen: [4, "E5"], totals: ["Sales", "Cash", "MoMo", "Given on credit"], headings: ["Date", "Day", "Time", "Shop", "Customer", "Sold by", "Items", "Sales", "Cash", "MoMo", "Given on credit", "Currency", "Price level"] },
  "Sale lines": { frozen: [4, "E5"], totals: ["Sales", "Profit"], headings: ["Date", "Day", "Time", "Shop", "Item", "Category", "Quantity", "Unit", "Price", "Sales", "Cost for one", "Profit", "Sold by", "Currency", "Price level"] },
  "Money spent": { frozen: [4, "E5"], totals: ["Cash", "MoMo", "Money spent"], headings: ["Date", "Day", "Time", "Shop", "Category", "Supplier", "Note", "Cash", "MoMo", "Money spent", "Entered by", "Currency"] },
  "How my stock fared": { frozen: [2, "C5"], totals: ["Sales", "Profit"], headings: ["Shop", "Item", "Arrived", "Quantity", "Unit", "Sold", "Lost", "Left", "Sales", "Profit", "Currency"] },
  "Stock now": { frozen: [2, "C5"], totals: ["Value at cost"], headings: ["Shop", "Item", "Category", "In stock", "Unit", "Price", "Cost for one", "Value at cost", "Days left", "Last sold", "Currency"] }
};
const FIRST = 5;
const REPORTS = screenReports();
const near = (actual, expected, what) => assert.ok(Math.abs(actual - expected) < 1e-6, `${what}: ${actual}, not ${expected}`);
const edge = (side) => side && [side.style, hexOf(side.color)];
const booksOf = async (look, reports = REPORTS) => Object.fromEntries(await Promise.all(Object.entries(reports).map(async ([screen, list]) => [screen, await readBook(await buildWorkbook(list, look))])));
// Every new table in the files, with the report it was made of.
const tablesIn = (books, reports = REPORTS) => Object.entries(books).flatMap(([screen, book]) => reports[screen]
  .filter(({ table }) => table.name !== "Daily summary")
  .map((report) => ({ screen, book, report, sheet: book.getWorksheet(report.table.name), last: FIRST + report.rows.length - 1 })));

for (const look of LOOKS) {
  const plain = look === "plain";
  const colours = EXPORT_LOOKS[look];

  test(`${look}: the sheets in order; each new table: headings, frozen part, filter, widths, page, totals and their stored results`, async () => {
    const books = await booksOf(look);
    for (const [screen, names] of Object.entries(SHEETS)) assert.deepEqual(books[screen].worksheets.map(({ name }) => name), names, screen);
    for (const { screen, book, report, sheet, last } of tablesIn(books)) {
      const { name } = sheet;
      const { headings, frozen, totals } = TABLES[name];
      const what = `${screen}, ${name}`;
      assert.deepEqual(headingsOf(sheet, 4), headings, what);
      const [view] = sheet.views;
      assert.deepEqual([view.state, view.xSplit, view.ySplit, view.topLeftCell, view.showGridLines], ["frozen", frozen[0], 4, frozen[1], false], what);
      assert.equal(sheet.autoFilter, `A4:${String.fromCharCode(64 + headings.length)}${last}`, what);
      assert.deepEqual([sheet.pageSetup.orientation, sheet.pageSetup.fitToWidth, sheet.pageSetup.fitToHeight, sheet.pageSetup.printTitlesRow], ["landscape", 1, 0, "4:4"], what);
      assert.deepEqual(sheet.conditionalFormattings, [], `${what}: no colour scale and no flag`);
      headings.forEach((heading, index) => {
        const cell = sheet.getCell(4, index + 1);
        const { width } = sheet.getColumn(index + 1);
        assert.ok(!cell.alignment.wrapText && width >= heading.length * 1.15 + 5.5, `${what}, ${heading}: ${width}`);
        for (let row = FIRST; row <= last; row += 1) {
          const { value } = sheet.getCell(row, index + 1);
          if (typeof value === "string") assert.ok(width >= value.length, `${what}, ${heading}: ${width} for "${value}"`);
        }
      });
      const totalRow = last + (plain ? 1 : 2);
      assert.equal(sheet.getCell(totalRow, 1).value, report.shops.length > 1 && !plain ? "Total, all shops" : "Total", what);
      headings.forEach((heading, index) => {
        const cell = sheet.getCell(totalRow, index + 1);
        const letter = cell.address.replace(/\d+/, "");
        assert.equal(cell.formula, totals.includes(heading) ? `SUBTOTAL(109,${letter}5:${letter}${last})` : undefined, `${what}: total of ${heading}`);
      });
      sheet.eachRow((row) => row.eachCell((cell) => {
        if (cell.value !== null) assert.equal(cell.font.name, "Arial", `${what} ${cell.address}`);
        if (cell.formula) near(calculate(book, sheet, cell.formula), cell.result, `${what} ${cell.address}`);
      }));
    }
  });

  test(`${look}: in every sheet a left-aligned column directly after a right-aligned one has indent 1, heading and cells, and room for it; no other has`, async () => {
    const indented = {};
    for (const [screen, book] of Object.entries(await booksOf(look))) {
      for (const sheet of book.worksheets.filter(({ name }) => name !== "Read me")) {
        const header = [3, 4].find((row) => ["Date", "Shop"].includes(sheet.getCell(row, 1).value));
        const headings = headingsOf(sheet, header);
        const sideOf = (row, column) => sheet.getCell(row, column).alignment?.horizontal;
        headings.forEach((heading, index) => {
          const at = `${screen}, ${sheet.name}, ${heading}`;
          if (sideOf(header, index + 1) !== "left") return;
          const after = index > 0 && sideOf(header, index) === "right";
          if (after) (indented[sheet.name] ??= new Set()).add(heading);
          const { width } = sheet.getColumn(index + 1);
          let longest = 0;
          for (let row = header; row <= sheet.rowCount; row += 1) {
            const cell = sheet.getCell(row, index + 1);
            // Below the table, only the notes in the first column have no side.
            if (cell.alignment?.horizontal !== "left") continue;
            assert.equal(cell.alignment.indent ?? 0, after ? 1 : 0, `${at}, row ${row}`);
            if (row > header && typeof cell.value === "string") longest = Math.max(longest, cell.value.length);
          }
          if (after) assert.ok(width >= Math.max(heading.length * 1.15 + 5.5, longest * 1.3 + 2) + 2 - 1e-9, `${at}: ${width} has no room for the indent`);
        });
      }
    }
    assert.deepEqual(Object.fromEntries(Object.entries(indented).map(([name, headings]) => [name, [...headings]])), { "Sale lines": ["Unit", "Sold by"], "How my stock fared": ["Unit"], "Stock now": ["Unit"], "Money spent": ["Entered by"] });
  });

  test(`${look}: the new tables are drawn as the look has it`, async () => {
    for (const { screen, report, sheet, last } of tablesIn(await booksOf(look))) {
      const headings = headingsOf(sheet, 4);
      const dated = headings[0] === "Date";
      const what = `${screen}, ${sheet.name}`;
      report.rows.forEach((row, index) => {
        const number = FIRST + index;
        const weekend = dated && ["Sat", "Sun"].includes(row.day);
        const pair = colours.shops?.[report.shops.indexOf(row.shop) % 3];
        headings.forEach((heading, position) => {
          const cell = sheet.getCell(number, position + 1);
          const at = `${what} ${cell.address} ${heading}`;
          if (plain) {
            const again = dated && ["Date", "Day"].includes(heading) && report.rows[index - 1]?.date === row.date;
            const endOfDay = dated && report.rows[index + 1]?.date !== row.date;
            assert.deepEqual([fillOf(cell), inkOf(cell), edge(cell.border.bottom)], [undefined, heading === "Currency" ? "595959" : again ? "A6A6A6" : "262626", ["thin", endOfDay ? "7F7F7F" : "E7E7E7"]], at);
          } else {
            const day = heading === "Day" && weekend;
            const ink = day ? colours.weekend.ink : heading === "Shop" ? pair.ink : heading === "Money spent" ? colours.spent : "1F2937";
            assert.deepEqual([fillOf(cell), inkOf(cell)], [day ? colours.weekend.fill : pair.fill, ink], at);
          }
        });
      });
      const totalRow = last + (plain ? 1 : 2);
      headings.forEach((_, position) => {
        const [head, foot] = [sheet.getCell(4, position + 1), sheet.getCell(totalRow, position + 1)].map(fillOf);
        assert.deepEqual([head, foot], plain ? ["F2F2F2", "F2F2F2"] : [colours.header, colours.title], what);
      });
      if (!plain) assert.equal(fillOf(sheet.getCell("A1")), colours.title, what);
    }
  });

  test(`${look}: without the right to see profit, the words cost and profit are nowhere; no phone number and no note about a customer`, async () => {
    const reports = screenReports({ profit: false });
    for (const [books, list] of [[await booksOf(look, reports), reports], [await booksOf(look), REPORTS]]) {
      for (const [screen, book] of Object.entries(books)) {
        const words = [...allTexts(book), buildCsv(list[screen])].join("\n");
        if (list === reports) assert.doesNotMatch(words, /cost|profit/i, screen);
        for (const kept of Object.values(PRIVATE)) assert.ok(!words.includes(kept), `${screen}: ${kept}`);
      }
    }
  });

  test(`${look}: names, notes and suppliers that start with = + - @ are text, in the sheets and in the CSV`, async () => {
    for (const sign of ["=", "+", "-", "@"]) {
      const reports = screenReports({ sign });
      const books = await booksOf(look, reports);
      const valuesOf = (screen, name, heading) => {
        const sheet = books[screen].getWorksheet(name);
        return Array.from({ length: sheet.rowCount }, (_, row) => sheet.getCell(row + 1, columnOf(sheet, 4, heading)).value);
      };
      for (const [screen, name, heading, value] of [
        ["whatSells", "Sales", "Customer", "Ama Mensah"], ["whatSells", "Sales", "Sold by", "Kofi Boateng"], ["whatSells", "Sales", "Shop", "My shop"],
        ["whatSells", "Sale lines", "Item", "Rice"], ["whatSells", "Sale lines", "Item", "Old lamp"], ["stock", "Stock now", "Item", "Rice"],
        ["customers", "Money spent", "Supplier", "Yaw Wholesale"], ["customers", "Money spent", "Note", "Two months"], ["allShops", "Money spent", "Note", "Payment to Yaw"]
      ]) assert.ok(valuesOf(screen, name, heading).includes(`'${sign}${value}`), `${name}, ${heading}: ${sign}${value}`);
      for (const [screen, book] of Object.entries(books)) {
        for (const text of allTexts(book)) assert.doesNotMatch(text, /^[=+\-@]/, `${screen}: ${text}`);
        for (const line of buildCsv(reports[screen]).slice(1).trimEnd().split("\r\n")) for (const field of line.split(",")) assert.doesNotMatch(field, /^"?(?:[=+@]|-(?!\d))/, `${screen}: ${field}`);
      }
    }
  });
}

test("the numbers in the cells: a kilo item, an item with no cost, a stock below zero, an item not counted", async () => {
  const books = await booksOf("green");
  const read = (sheet, row) => Object.fromEntries(headingsOf(sheet, 4).map((heading, index) => [heading, shownIn(sheet.getCell(row, index + 1))]));
  const lines = books.whatSells.getWorksheet("Sale lines");
  const report = REPORTS.whatSells[2];
  report.rows.forEach((row, index) => {
    const cells = read(lines, FIRST + index);
    assert.deepEqual([cells.Item, cells.Quantity, cells.Unit], [row.item, row.quantity === null ? "–" : row.quantity / 1000, row.unit ?? "–"]);
    assert.deepEqual([cells["Cost for one"], cells.Profit].map((value) => value === "–"), [row.costOfOne === null, row.lineProfit === null], "no cost: a dash, never 0");
  });
  assert.ok(report.rows.some(({ quantity, unit }) => quantity % 1000 !== 0 && unit === "Kg"));
  assert.ok(report.rows.some(({ item, costOfOne }) => item === "Washing soap" && costOfOne === null));
  assert.ok(report.rows.some(({ item }) => item === "Sales with no item"));
  assert.ok(report.rows.every(({ date }) => date !== `2026-12-${NO_SALES_ON}`));
  const stock = books.stock.getWorksheet("Stock now");
  const items = Object.fromEntries([5, 6, 7, 8].map((row) => [stock.getCell(row, 2).value, read(stock, row)]));
  assert.deepEqual(Object.keys(items), ["Bread", "Cooking oil", "Rice", "Washing soap"], "by category, then item; the removed one is not here");
  assert.deepEqual([items["Cooking oil"]["In stock"], items["Cooking oil"]["Value at cost"], items["Cooking oil"]["Days left"]], [-1, "–", "–"]);
  assert.deepEqual([items.Bread["In stock"], items.Bread["Value at cost"], items.Bread["Days left"]], ["–", "–", "–"]);
  assert.ok(items.Rice["In stock"] > 0 && items.Rice["Value at cost"] > 0 && items.Rice["Days left"] > 14 && items.Rice["Last sold"] instanceof Date);
});

test("Stock now of All shops: the items of all three shops, by shop, category and item; the line under the title has today and not the period", async () => {
  for (const [look, book] of [["green", (await booksOf("green")).allShops], ["plain", (await booksOf("plain")).allShops]]) {
    const sheet = book.getWorksheet("Stock now");
    const rows = Array.from({ length: 12 }, (_, index) => [1, 2].map((column) => sheet.getCell(FIRST + index, column).value));
    const items = ["Bread", "Cooking oil", "Rice", "Washing soap"];
    assert.deepEqual(rows, ["My shop", "Ama’s Shop", "Kofi’s Shop"].flatMap((shop) => items.map((item) => [shop, item])), look);
    assert.equal(sheet.getCell("A2").value, "22 Dec 2026  ·  3 shops  ·  12 items", look);
  }
});

test("Read me: the sheets and the columns of this file and no others; a column with the name of a sheet is called a column", async () => {
  const expected = {
    whatSells: ["Daily summary", "Sales", "Sale lines", "Column Sales", "Debts paid", "Estimated profit", "Items", "Cost for one", "Profit", "Colours", "CSV"],
    stock: ["How my stock fared", "Stock now", "Quantity", "Lost", "Profit", "In stock", "Cost for one", "Value at cost", "Days left", "Last sold", "Colours", "CSV"],
    customers: ["Money spent", "Cash", "Column Money spent", "Colours", "CSV"],
    allShops: [
      "Daily summary", "By shop", "Money spent", "Stock now", "My shop", "Ama’s Shop", "Kofi’s Shop",
      "Sales", "Debts paid", "Estimated profit", "Cash", "Column Money spent", "In stock", "Cost for one", "Value at cost", "Days left", "Last sold", "Colours", "CSV"
    ]
  };
  for (const [screen, book] of Object.entries(await booksOf("green"))) {
    const sheet = book.getWorksheet("Read me");
    const rows = Array.from({ length: sheet.rowCount - 2 }, (_, index) => [1, 2].map((column) => sheet.getCell(3 + index, column).value));
    assert.deepEqual(rows.map(([name]) => name), expected[screen], screen);
    const { Colours: colours, CSV: csv, ...texts } = Object.fromEntries(rows);
    if (screen === "allShops") assert.deepEqual(["My shop", "Ama’s Shop", "Kofi’s Shop"].map((name) => texts[name]), FRESHNESS);
    assert.equal(/Estimated profit|Profit goes/.test(colours), ["whatSells", "allShops"].includes(screen), screen);
    assert.equal(/Weekends/.test(colours), screen !== "stock", screen);
    assert.match(csv, screen !== "customers" ? /^The first sheet as/ : /^The same table as/, screen);
  }
});
