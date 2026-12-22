// The ONLY file that names the spreadsheet library (exceljs, MIT), and only in a dynamic import: it is its own
// chunk, loaded when an Excel button is tapped and never at the start (tests/exportLazy.test.js). The service
// worker keeps that chunk with the rest of the app, so the first export works with no network too.
export async function loadExcel() {
  const library = await import("exceljs");
  return library.default ?? library;
}
