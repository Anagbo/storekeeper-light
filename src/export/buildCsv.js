import { DAILY_TABLE } from "./dailySummary.js";
import { columnsOf } from "./tableSheet.js";

// A table as a CSV file (docs/handoff/export-standard.md rule 8): UTF-8 with a BOM, so a spreadsheet reads the letters
// right; one line of headings; ISO dates; plain numbers with a dot; no Day column; Currency last.
const BOM = "\uFEFF";

// 151349 pesewas is "1513.49": whole numbers only, never through a fraction.
function plainAmount(pesewas) {
  const digits = String(Math.abs(pesewas)).padStart(3, "0");
  return `${pesewas < 0 ? "-" : ""}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

const WRITERS = {
  money: plainAmount,
  // A whole percentage, 71 for 71%.
  share: (part) => String(Math.round(part * 100)),
  // Thousandths: 2500 is "2.5".
  quantity: (milli) => String(milli / 1000)
};

const field = (text) => (/[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);

// given: a report (tableSheet.js), or the reports of a screen: the CSV is the first of them. What is not known is empty.
export function buildCsv(given) {
  const { table = DAILY_TABLE, rows, profit } = [given].flat()[0];
  const columns = columnsOf(table, { profit, csv: true });
  const lines = [
    columns.map(({ heading }) => heading),
    ...rows.map((row) => columns.map(({ key, type }) => (row[key] === null || row[key] === undefined ? "" : (WRITERS[type] ?? String)(row[key]))))
  ];
  return BOM + lines.map((line) => `${line.map(field).join(",")}\r\n`).join("");
}
