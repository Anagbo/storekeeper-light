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

// The nine files of one made-up sample, to be opened and looked at: EXPORT_SAMPLES_DIR=<folder> writes them there.
// Without it they are only built.
const FOLDER = process.env.EXPORT_SAMPLES_DIR;

function keep(name, content) {
  if (!FOLDER) return;
  mkdirSync(FOLDER, { recursive: true });
  writeFileSync(join(FOLDER, name), content);
}

test("the eight Excel files and the CSV of one sample", async () => {
  const report = sampleReport();
  for (const look of Object.keys(EXPORT_LOOKS)) {
    const bytes = new Uint8Array(await buildWorkbook(report, look));
    assert.equal((await readBook(bytes)).worksheets.length, 3, look);
    keep(`Daily summary - ${posText(`exportLook.${look}`)}.xlsx`, bytes);
  }
  const csv = buildCsv(report);
  assert.equal(csv.trimEnd().split("\r\n").length, 1 + 3 * 14);
  keep("Daily summary.csv", csv);
});
