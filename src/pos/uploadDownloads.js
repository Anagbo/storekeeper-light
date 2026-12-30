import { safeText } from "../export/safeText.js";
import { giveFile } from "../export/giveFile.js";
import { templateText } from "../upload/template.js";
import { posText as t } from "./i18n.js";

// The two files of Upload items (95), given to the phone as the exports are (src/export/giveFile.js).
const CSV = "text/csv;charset=utf-8";
const BOM = String.fromCharCode(0xfeff);

const isReason = (heading) => heading.trim().toLowerCase() === t("event.reason").toLowerCase();

// A cell that starts with = + - or @ never runs as a formula, as in the export; the reader takes the quote off a name.
function written(cell, separator) {
  const text = safeText(cell);
  return text.includes(separator) || /["\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

// The rows that were left out, as they were in the file (`read` of readUpload.js), with the reason in a last column.
// `reasons`: Map(row number -> its words) of the rows to give (downloadReasons of uploadRows.js). The reason
// column of an earlier download is not kept beside the new one. Cells after the last heading go after the reason: under
// the reason they would be read as part of the row, and a price of 1,250 without quotes would be a price of 1.
export function leftOutText({ source: { heading, rows, separator } }, reasons) {
  const kept = heading.map((_, index) => index).filter((index) => !isReason(heading[index]));
  const lines = [[...kept.map((index) => heading[index]), t("event.reason")]];
  for (const { row, cells } of rows) {
    if (reasons.has(row)) lines.push([...kept.map((at) => cells[at] ?? ""), reasons.get(row), ...cells.slice(heading.length)]);
  }
  return BOM + lines.map((cells) => `${cells.map((cell) => written(cell, separator)).join(separator)}\r\n`).join("");
}

export function downloadExample(kind) {
  return giveFile(templateText(kind), CSV, `${t(kind === "stock" ? "upload.stockTitle" : "upload.title")}.csv`);
}

export function downloadLeftOut(read, reasons) {
  return giveFile(leftOutText(read, reasons), CSV, `${t("upload.leftOutFile")}.csv`);
}
