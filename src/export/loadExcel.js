// The ONLY file that names the spreadsheet library (exceljs, MIT), and only in a dynamic import: it is its own
// chunk, loaded when an Excel button is tapped and never at the start (tests/exportLazy.test.js). The service
// worker keeps that chunk on the phone of a person who may export (keepExportFile.js), not on every phone.
export async function loadExcel() {
  const library = await import("exceljs");
  return library.default ?? library;
}
