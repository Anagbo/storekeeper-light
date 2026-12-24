import { posText as t } from "../pos/i18n.js";
import { addSheet, columnsOf, HEADING_CHAR, manyShops, textAcross, writeCell } from "./tableSheet.js";

// The Read me sheet: what is in THIS file, and nothing that is not: its sheets, the columns that need a word, the shops
// left out, the colours of its look, and the CSV. The words of a table are its own (table.about, column.note).

export const READ_ME = "Read me";

// The columns of the file, each heading once.
const columnsIn = (reports) => reports.flatMap((report) => columnsOf(report.table, report));

// What the look really does, colour by colour.
function coloursText(reports, look) {
  const columns = columnsIn(reports);
  const has = (test) => columns.some(test);
  const flagged = has(({ flagBelow }) => flagBelow);
  // A table that is only its headings has no total row (tableSheet.js).
  const totals = columnsIn(reports.filter(({ table, rows }) => rows.length || !table.headingsAlone)).some(({ total }) => total);
  if (look.plain) return `None. Black text on white, grey header${totals ? " and total row" : ""}.${flagged ? " A day where Profit counted on is below 70% is shaded grey and bold." : ""}`;
  const { words } = look;
  const rowColours = look.shops.some(({ fill }) => fill !== "FFFFFF");
  // More sheets may have a Profit of their own, which has no scale.
  const scaled = reports.length > 1 ? "Estimated profit" : "Profit";
  return [
    rowColours ? "Each shop has its own row colour." : "Each shop has its own colour on its name.",
    ...(has(({ key }) => key === "debtsPaid") ? [`Debts paid is ${words.debtsPaid} and bold.`] : []),
    ...(has(({ key }) => key === "spent") ? [`Money spent is ${words.spent}.`] : []),
    ...(flagged ? [`${scaled} goes from ${words.low} (low) to ${words.high} (high). A Profit counted on below 70% turns ${words.flag}.`] : []),
    ...(has(({ key }) => key === "day") ? [`Weekends are ${words.weekend}.`] : [])
  ].join(" ");
}

function csvText([{ table }, ...more], look) {
  const what = more.length ? "The first sheet" : "The same table";
  return look.plain
    ? `${what} as a plain CSV file: ISO dates, plain numbers, a Currency column, for accountants and other tools.`
    : `${what} as a plain CSV file (${table.rowsAre}, ISO dates, plain numbers, Currency column) for accountants and other tools.`;
}

// sheetNames: every sheet of the file. A column with the name of a sheet is called a column.
function columnNotes(reports, sheetNames) {
  const notes = new Map();
  for (const { heading, note } of columnsIn(reports)) {
    if (note && !notes.has(heading)) notes.set(heading, [sheetNames.includes(heading) ? `Column ${heading}` : heading, note]);
  }
  return [...notes.values()];
}

// Records left out because their amounts do not match, in the words of the screens. The tables of a file are of the same
// records, so each kind is counted once.
function uncountedText(reports) {
  const most = (kind) => Math.max(...reports.map(({ uncounted }) => uncounted?.[kind] ?? 0));
  const [sales, other] = [most("sales"), most("other")];
  return [
    ...(sales > 0 ? [sales === 1 ? t("money.uncountedSale") : t("money.uncountedSales", { n: sales })] : []),
    ...(other > 0 ? [other === 1 ? t("money.uncountedRecord") : t("money.uncountedRecords", { n: other })] : [])
  ].join(" ");
}

// table.about: the words, or what gives them for this file (its days).
const aboutOf = (report) => (typeof report.table.about === "function" ? report.table.about(report) : report.table.about);

function readMeRows(reports, look, byShop) {
  const uncounted = uncountedText(reports);
  const [first] = reports;
  const filter = `${look.plain ? "Filter by Shop for one shop" : "Filter by Shop to see one shop"}, or leave it to see all shops together.`;
  return [
    ...reports.flatMap((report, index) => [
      [report.table.name, index === 0 && manyShops(report) ? `${aboutOf(report)} ${filter}` : aboutOf(report)],
      ...(index === 0 && byShop ? [[byShop, look.plain
        ? "Totals for each shop and for all shops, by formula."
        : "Totals for each shop and for all shops. Formulas: change a number on the first sheet and these update."]] : []),
      // How fresh each shop is on this phone, under the table that is as of now.
      ...(report.freshness ?? []).map(({ name, line }) => [name, line])
    ]),
    // A shop of the owner that is not in the file, and why, in the words of My money.
    ...first.leftOut.map(({ name, why }) => [name, why]),
    ...(uncounted ? [[t("stock.notCounted"), uncounted]] : []),
    ...columnNotes(reports, reports.map(({ table }) => table.name)),
    [look.plain ? "Colour" : "Colours", coloursText(reports, look)],
    ["CSV", csvText(reports, look)]
  ];
}

const NAMES_WIDTH = 20;
// byShop: the name of the By shop sheet, when the file has one.
export function readMeSheet(book, reports, look, styles, byShop) {
  const sheet = addSheet(book, READ_ME);
  textAcross(sheet, 1, "What is in this file", styles.sheetTitle, styles, 2);
  const alignment = { vertical: "top", wrapText: true };
  readMeRows(reports, look, byShop).forEach((texts, index) => {
    const row = sheet.getRow(3 + index);
    const widths = [NAMES_WIDTH, styles.readMeWidth];
    styles.readMe(index).forEach((style, position) => writeCell(row.getCell(position + 1), texts[position], { ...style, alignment }));
    row.height = 10 + 15 * Math.max(...texts.map((text, position) => Math.ceil((text.length * HEADING_CHAR) / widths[position])));
  });
  sheet.getColumn(1).width = NAMES_WIDTH;
  sheet.getColumn(2).width = styles.readMeWidth;
}
