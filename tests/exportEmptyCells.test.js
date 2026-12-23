import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCsv } from "../src/export/buildCsv.js";
import { buildWorkbook } from "../src/export/buildWorkbook.js";
import { dailySummary } from "../src/export/dailySummary.js";
import { EXPORT_LOOKS } from "../src/export/looks.js";
import { moneySpentReport } from "../src/export/moneySpentTable.js";
import { saleReports } from "../src/export/saleTables.js";
import { stockNowReport } from "../src/export/stockNowTable.js";
import { columnsOf } from "../src/export/tableSheet.js";
import { calculate, readBook, sampleReport } from "./helpers/exportSample.js";
import { PERIOD, screenReports } from "./helpers/exportScreens.js";

// Empty cells (rules_global.export_standard): in every sheet and look, a table cell with no value or entry shows the dash
// as text; a real 0 stays 0; the total row stays blank where a column has no total; the CSV keeps its empty fields.
const LOOKS = Object.keys(EXPORT_LOOKS);
const DASH = "–";

// A shop with nothing: every list of records has no rows.
function nothing() {
  const shops = [{ name: "My shop", currency: "GHS", products: [], transactions: [], customers: new Map(), suppliers: new Map(), sellers: {}, items: new Map(), lastSaleAt: new Map() }];
  const { sales, lines } = saleReports({ shops, period: PERIOD, profit: true });
  return [dailySummary({ shops, period: PERIOD, profit: true }), sales, lines, moneySpentReport({ shops, period: PERIOD }), stockNowReport({ shops, now: new Date(2026, 11, 22).getTime(), profit: true })];
}

// Every file of the four screens, with and without profit, the sample of three shops, and a file with no records.
const FILES = {
  ...screenReports(),
  ...Object.fromEntries(Object.entries(screenReports({ profit: false })).map(([name, reports]) => [`${name}, no profit`, reports])),
  sample: [sampleReport()],
  nothing: nothing()
};

// The tables of a built file: the sheet, its heading row, its data rows and, for a table of rows, the report.
function tablesOf(book, reports) {
  return book.worksheets.filter(({ name }) => name !== "Read me").map((sheet) => {
    const report = reports.find(({ table = { name: "Daily summary" } }) => table.name === sheet.name);
    const header = [3, 4].find((row) => ["Date", "Shop"].includes(sheet.getCell(row, 1).value));
    const count = report ? Math.max(1, report.rows.length) : reports[0].shops.length;
    return { sheet, report, header, rows: Array.from({ length: count }, (_, index) => header + 1 + index), columns: sheet.getRow(header).values.length - 1 };
  });
}

for (const look of LOOKS) {
  test(`${look}: in every file no cell between the heading row and the total row is blank; no value is the dash, as text, aligned as its column`, async () => {
    for (const [file, reports] of Object.entries(FILES)) {
      const book = await readBook(await buildWorkbook(reports, look));
      for (const { sheet, report, header, rows, columns } of tablesOf(book, reports)) {
        const keys = report && columnsOf(report.table, report);
        rows.forEach((number, index) => {
          for (let column = 1; column <= columns; column += 1) {
            const cell = sheet.getCell(number, column);
            const at = `${file}, ${sheet.name}, ${cell.address}`;
            assert.ok(cell.formula || typeof cell.value === "number" || cell.value instanceof Date || String(cell.value ?? "").trim() !== "", `${at} is blank`);
            assert.equal(cell.alignment.horizontal, sheet.getCell(header, column).alignment.horizontal, at);
            if (!keys) continue;
            const value = report.rows[index]?.[keys[column - 1].key] ?? null;
            assert.equal(cell.value === DASH, value === null, `${at}: ${cell.value} for ${value}`);
            if (value === 0 && !cell.formula) assert.equal(cell.value, 0, `${at}: a real 0 stays 0`);
          }
        });
      }
    }
  });

  test(`${look}: a dash changes no total: the stored result of every formula is what a spreadsheet works out, and no + meets a dash`, async () => {
    let formulas = 0;
    for (const [file, reports] of Object.entries(FILES)) {
      const book = await readBook(await buildWorkbook(reports, look));
      for (const sheet of book.worksheets) {
        sheet.eachRow((row) => row.eachCell((cell) => {
          if (!cell.formula) return;
          formulas += 1;
          // calculate() fails on a + over text, and passes over it in SUM, SUBTOTAL, SUMIFS and MAXIFS.
          const result = calculate(book, sheet, cell.formula);
          assert.ok(Math.abs(result - (cell.result ?? 0)) < 1e-6, `${file}, ${sheet.name} ${cell.address}: ${result}, stored ${cell.result}`);
        }));
      }
    }
    assert.ok(formulas > 100, `${formulas}`);
  });

  test(`${look}: the total row is blank where its column has no total`, async () => {
    for (const [file, reports] of Object.entries(FILES)) {
      const book = await readBook(await buildWorkbook(reports, look));
      for (const { sheet, report, rows, columns } of tablesOf(book, reports)) {
        if (!report) continue;
        const keys = columnsOf(report.table, report);
        if (!keys.some(({ total }) => total)) continue;
        const totalRow = rows.at(-1) + (look === "plain" ? 1 : 2);
        for (let column = 2; column <= columns; column += 1) {
          assert.equal(sheet.getCell(totalRow, column).value === null, !keys[column - 1].total, `${file}, ${sheet.name} ${sheet.getCell(totalRow, column).address}`);
        }
      }
    }
  });
}

test("spaces alone are no entry, and a real quantity of 0 shows 0", async () => {
  const reports = screenReports();
  const [, , lines] = reports.whatSells;
  lines.rows[0].category = "   ";
  lines.rows[0].quantity = 0;
  const sheet = (await readBook(await buildWorkbook(reports.whatSells, "plain"))).getWorksheet("Sale lines");
  const headings = sheet.getRow(4).values;
  assert.deepEqual(["Category", "Quantity"].map((heading) => sheet.getCell(5, headings.indexOf(heading)).value), [DASH, 0]);
});

test("the CSV has no dash: a field with no value stays empty", () => {
  for (const [file, reports] of Object.entries(FILES)) assert.ok(!buildCsv(reports).includes(DASH), file);
  assert.match(buildCsv(FILES.customers), /,,/);
});
