import { dailyColumns } from "./dailySummary.js";

// The Daily summary as a CSV file (docs/handoff/export-standard.md rule 8): UTF-8 with a BOM, so a spreadsheet reads
// the letters right; one line of headings; ISO dates; plain numbers with a dot; no Day column; Currency last.
const BOM = "\uFEFF";

// 151349 pesewas is "1513.49": whole numbers only, never through a fraction.
function plainAmount(pesewas) {
  const digits = String(Math.abs(pesewas)).padStart(3, "0");
  return `${pesewas < 0 ? "-" : ""}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

const WRITERS = {
  money: plainAmount,
  // A whole percentage, 71 for 71%; nothing on a day with no sales.
  share: (part) => (part === null ? "" : String(Math.round(part * 100))),
  count: String
};

const field = (text) => (/[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);

export function buildCsv(report) {
  const columns = dailyColumns({ profit: report.profit, day: false });
  const lines = [
    columns.map(({ heading }) => heading),
    ...report.rows.map((row) => columns.map(({ key, type }) => (WRITERS[type] ?? String)(row[key])))
  ];
  return BOM + lines.map((line) => `${line.map(field).join(",")}\r\n`).join("");
}
