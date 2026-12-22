import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { buildCsv } from "../src/export/buildCsv.js";
import { buildWorkbook } from "../src/export/buildWorkbook.js";
import { EXPORT_LOOKS } from "../src/export/looks.js";
import { posText } from "../src/pos/i18n.js";
import { readBook, sampleReport } from "./helpers/exportSample.js";
import { screenReports } from "./helpers/exportScreens.js";

// The files of two made-up samples, to be opened and looked at: EXPORT_SAMPLES_DIR=<folder> writes them there.
// Without it they are only built.
const FOLDER = process.env.EXPORT_SAMPLES_DIR;

function keep(name, content) {
  if (!FOLDER) return;
  mkdirSync(FOLDER, { recursive: true });
  writeFileSync(join(FOLDER, name), content);
}

test("the eight Excel files and the CSV of one sample", async () => {
  const report = sampleReport();
  // What the sample is there to show: three shops, 14 days, a day without sales, one shop with a cost for less than half.
  assert.deepEqual([report.shops.length, new Set(report.rows.map(({ date }) => date)).size], [3, 14]);
  assert.ok(report.rows.some(({ sales, countedOn }) => sales === 0 && countedOn === null));
  const covered = report.shops.map((name) => {
    const rows = report.rows.filter(({ shop }) => shop === name);
    return rows.reduce((sum, { sales, countedOn }) => sum + sales * (countedOn ?? 0), 0) / rows.reduce((sum, { sales }) => sum + sales, 0);
  });
  assert.deepEqual(covered.map((part) => part >= 0.5), [true, true, false], covered.join(", "));
  for (const look of Object.keys(EXPORT_LOOKS)) {
    const bytes = new Uint8Array(await buildWorkbook(report, look));
    assert.equal((await readBook(bytes)).worksheets.length, 3, look);
    keep(`Daily summary - ${posText(`exportLook.${look}`)}.xlsx`, bytes);
  }
  const csv = buildCsv(report);
  assert.equal(csv.trimEnd().split("\r\n").length, 1 + 3 * 14);
  keep("Daily summary.csv", csv);
});

test("the files of the four screens, in Plain and in Green, and the CSV of Stock now and of Money spent", async () => {
  const reports = screenReports();
  const names = { whatSells: "What sells", stock: "Stock", customers: "Customers and sellers", allShops: "All shops" };
  for (const [screen, name] of Object.entries(names)) {
    for (const look of ["plain", "green"]) keep(`${name} - ${posText(`exportLook.${look}`)}.xlsx`, new Uint8Array(await buildWorkbook(reports[screen], look)));
  }
  keep("Stock now.csv", buildCsv(reports.stock));
  keep("Money spent.csv", buildCsv(reports.customers));
  // What the sample is there to show (helpers/exportScreens.js); the rest is checked in exportWorkbookTables.test.js.
  const [, sales, lines] = reports.whatSells;
  assert.ok(sales.rows.some(({ cash, momo }) => cash > 0 && momo > 0) && sales.rows.some(({ credit, customer }) => credit > 0 && customer === "Ama Mensah"));
  assert.ok(!sales.rows.some(({ sales: amount }) => amount === 9 * 4_800), "the undone sale");
  assert.ok(lines.rows.some(({ item }) => item === "Old lamp") && sales.rows.some(({ items }) => items === 0));
});
