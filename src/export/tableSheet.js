import { formatDayMonthYear } from "../lib/formatDate.js";
import { formatGhsAmount } from "../lib/formatGhs.js";
import { flagRule, scaleRule } from "./sheetStyles.js";

// One sheet for any table of an exported file (docs/handoff/export-standard.md). A table is a description:
// - name: the sheet; rowsAre: what one row is; frozen: how many columns stay in sight; subtitle(report), when the line
//   under the title is not the period.
// - columns: { key, heading, type }, and when it applies: profit (only for a person who may see costs and profit), total
//   (its money or count is added up under the table), sumOf (the keys it is the sum of: a formula), scale and flagBelow
//   (colours, Daily summary only), csv: false (not in the CSV), emptyCell (no value is an empty cell, not the dash).
// A report is a table with its rows: { table, rows, shops, profit, from, to }. A row has a value for each key: money in
// whole pesewas, a quantity in thousandths, a day as "yyyy-mm-dd", null where there is no value (writeEntry). Every total is a formula
// written WITH its result, so a preview that does not calculate still shows the numbers.

export const HEADER_ROW = 4;
export const FIRST_ROW = HEADER_ROW + 1;
const DASH_FOR_ZERO = '#,##0.00;-#,##0.00;"–"';
// A quantity has no format of its own: 2, 2.5 and 0.125 as they are (a format with places to spare draws "2.").
const FORMATS = { date: "dd/mm/yyyy", money: DASH_FOR_ZERO, share: "0%", part: "0.0%", count: "#,##0" };
const CENTRED = ["share", "count", "code"];
const RIGHT = ["money", "part", "quantity"];

const isLeft = ({ type }) => !CENTRED.includes(type) && !RIGHT.includes(type);
// The columns side by side as they are in a sheet: one that is left-aligned directly after a right-aligned one gets an
// indent, so its text does not touch the number.
export const sideBySide = (columns) => columns.map((column, index) => (index > 0 && isLeft(column) && RIGHT.includes(columns[index - 1].type) ? { ...column, indent: 1 } : column));

// The columns of a file: without the Day column in the CSV, without the cost and profit ones where they may not be seen.
export const columnsOf = (table, { profit, csv = false }) => sideBySide(table.columns.filter((column) => (profit || !column.profit) && (!csv || column.csv !== false)));

export const letterOf = (index) => String.fromCharCode(65 + index);
export const lettersOf = (columns) => Object.fromEntries(columns.map(({ key }, index) => [key, letterOf(index)]));
export const cedis = (pesewas) => pesewas / 100;
export const sumOf = (rows, key) => rows.reduce((sum, row) => sum + (row[key] ?? 0), 0);
export const hasValue = (rows, key) => rows.some((row) => (row[key] ?? null) !== null);
export const manyShops = (report) => report.shops.length > 1;

// --- Headings and widths (rule 4). A heading is one line; its column has room for it and the filter arrow. ---
export const HEADING_CHAR = 1.15;
const HEADING_ROOM = 5.5;
const DATA_CHAR = 1.3;
const DATA_ROOM = 2;
const DATE_WIDTH = 14;
// What one step of indent takes of a column.
const INDENT_ROOM = 2;
// A spreadsheet has no wider column than this.
const WIDEST = 255;
// The library takes a width of exactly 9 for "not set" and leaves it out of the file; a spreadsheet then draws its own,
// narrower one. (The heading Day comes to 9.)
const NOT_WRITTEN = 9;
function writtenWidth(room) {
  const width = Math.ceil(Math.min(WIDEST, room) * 10) / 10;
  return width === NOT_WRITTEN ? width + 0.1 : width;
}

const longestOf = (texts) => texts.reduce((longest, text) => Math.max(longest, text.length), 0);
export const widthOf = (heading, texts = []) => writtenWidth(Math.max(heading.length * HEADING_CHAR + HEADING_ROOM, longestOf(texts) * DATA_CHAR + DATA_ROOM));

// Of a money column only the largest, the smallest and the total can be the longest text.
function amountTexts(rows, { key, total }) {
  let [least, most] = [0, 0];
  for (const row of rows) {
    const amount = row[key] ?? 0;
    if (amount < least) least = amount;
    if (amount > most) most = amount;
  }
  return [least, most, ...(total ? [sumOf(rows, key)] : [])].map((pesewas) => formatGhsAmount(pesewas));
}

function columnWidth(column, { rows, shops }) {
  const { key, type, heading, total } = column;
  if (type === "date") return Math.max(DATE_WIDTH, widthOf(heading));
  if (type === "money") return widthOf(heading, amountTexts(rows, column));
  if (type === "shop") return widthOf(heading, shops);
  if (type === "text" || type === "quantity") return widthOf(heading, rows.map((row) => String(valueOf(column, row) ?? "")));
  if (type === "count") return widthOf(heading, total ? [String(sumOf(rows, key))] : []);
  return widthOf(heading);
}

function alignmentOf({ type, indent }, heading = false) {
  if (CENTRED.includes(type)) return { horizontal: "center", vertical: "middle" };
  if (RIGHT.includes(type)) return { horizontal: "right", vertical: "middle", ...(heading && { indent: 2 }) };
  return { horizontal: "left", vertical: "middle", ...(indent && { indent }) };
}

// --- Cells. ---
// A style with the alignment and the number format of a column: one object for every cell that looks the same.
export const styleFor = (style, column) => ({ ...style, alignment: alignmentOf(column), ...(FORMATS[column.type] && { numFmt: FORMATS[column.type] }) });

export function writeCell(cell, value, style) {
  cell.value = value;
  cell.style = style;
}

// A cell of a table with no value or entry shows the dash, as text, so a total or an average passes over it and it is
// never a zero. Spaces alone are no entry.
export const NO_ENTRY = "–";
export function writeEntry(cell, value, style) {
  const none = value === null || value === undefined || (typeof value === "string" && value.trim() === "");
  writeCell(cell, none ? NO_ENTRY : value, style);
}

export function addSheet(book, name, view = {}, pageSetup = {}) {
  return book.addWorksheet(name, {
    views: [{ showGridLines: false, ...view }],
    pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, ...pageSetup }
  });
}

// A line of text above a table; over the whole table in the looks with a title bar (the cells joined take its style).
export function textAcross(sheet, row, text, { style, height }, styles, columnCount) {
  writeCell(sheet.getCell(row, 1), text, style);
  if (styles.bars) sheet.mergeCells(row, 1, row, columnCount);
  if (height) sheet.getRow(row).height = height;
}

export function headings(sheet, rowNumber, columns, styles) {
  const row = sheet.getRow(rowNumber);
  row.height = styles.headerHeight;
  columns.forEach((column, index) => writeCell(row.getCell(index + 1), column.heading, { ...styles.heading, alignment: alignmentOf(column, true) }));
}

// --- The table. ---
function titleOf({ table, shops }, look) {
  const who = shops.length > 1 ? (look.plain ? "all shops" : "All shops") : shops[0];
  return look.plain ? `${table.name}, ${who}` : `${table.name}: ${who}`;
}

const SEPARATOR = "  ·  ";
export const subtitleLine = (...parts) => parts.join(SEPARATOR);
export const daysOf = ({ from, to }) => (from === to ? formatDayMonthYear(from) : `${formatDayMonthYear(from)} to ${formatDayMonthYear(to)}`);
function periodLine({ table, from, to, shops }) {
  return subtitleLine(daysOf({ from, to }),`${shops.length} ${shops.length === 1 ? "shop" : "shops"}`, table.rowsAre);
}

// Under the table. With one shop there is no shop to choose.
function notesOf(report, look) {
  const follows = !manyShops(report) ? "The total follows the filter."
    : `The total follows the filter: ${look.plain ? "choose" : "pick"} one shop in the Shop column and it shows that shop only.`;
  const flagged = report.profit && report.table.columns.some(({ flagBelow }) => flagBelow);
  return look.plain && flagged
    ? [follows, "Shaded grey and bold: Profit counted on is below 70% of sales, so Estimated profit is less reliable that day."]
    : [follows];
}

// A day as the spreadsheet keeps it: midnight with no time zone, so it is the same day everywhere.
const excelDay = (key) => new Date(`${key}T00:00:00Z`);
const isWeekend = (key) => [0, 6].includes(excelDay(key).getUTCDay());

function valueOf({ key, type }, row) {
  const value = row[key] ?? null;
  if (value === null) return null;
  if (type === "money") return cedis(value);
  if (type === "quantity") return value / 1000;
  return type === "date" ? excelDay(value) : value;
}

// The styles of a row's cells, one list for all the rows that look the same.
function rowStyles(columns, styles) {
  const known = new Map();
  return (place) => {
    const look = [place.shop, place.weekend, place.again, place.endOfDay].join("|");
    if (!known.has(look)) known.set(look, columns.map((column) => styleFor(styles.body(column, place), column)));
    return known.get(look);
  };
}

export function tableSheet(book, report, look, styles) {
  const { table, rows, shops } = report;
  const columns = columnsOf(table, report);
  const at = lettersOf(columns);
  // A table with no rows keeps one line, of dashes, so its formulas and its filter have a range that is not the heading;
  // one with headingsAlone is its headings then, with no formula.
  const lines = rows.length || table.headingsAlone ? rows : [{}];
  const last = HEADER_ROW + lines.length;
  const sheet = addSheet(book, table.name, { state: "frozen", xSplit: table.frozen, ySplit: HEADER_ROW }, { printTitlesRow: `${HEADER_ROW}:${HEADER_ROW}` });
  textAcross(sheet, 1, titleOf(report, look), styles.title, styles, columns.length);
  textAcross(sheet, 2, table.subtitle?.(report) ?? periodLine(report), styles.subtitle, styles, columns.length);
  headings(sheet, HEADER_ROW, columns, styles);

  const shopIndex = new Map(shops.map((name, index) => [name, index]));
  const stylesAt = rowStyles(columns, styles);
  lines.forEach((data, index) => {
    const number = FIRST_ROW + index;
    const row = sheet.getRow(number);
    if (styles.rowHeight) row.height = styles.rowHeight;
    const { date } = data;
    const cellStyles = stylesAt({
      shop: shopIndex.get(data.shop) ?? 0,
      weekend: date !== undefined && isWeekend(date),
      again: date !== undefined && rows[index - 1]?.date === date,
      endOfDay: date !== undefined && rows[index + 1]?.date !== date
    });
    columns.forEach((column, position) => {
      const plain = valueOf(column, data);
      const value = column.sumOf && rows.length ? { formula: column.sumOf.map((key) => `${at[key]}${number}`).join("+"), result: plain } : plain;
      (column.emptyCell && value === null ? writeCell : writeEntry)(row.getCell(position + 1), value, cellStyles[position]);
    });
  });

  if (lines.length && columns.some(({ total }) => total)) totalRowUnder(sheet, report, columns, look, styles, last);

  columns.forEach((column, position) => {
    const width = columnWidth(column, report);
    sheet.getColumn(position + 1).width = column.indent ? writtenWidth(width + INDENT_ROOM) : width;
  });
  sheet.autoFilter = `A${HEADER_ROW}:${letterOf(columns.length - 1)}${last}`;
  colourRules(sheet, columns, look, at, last);
  return { at, last };
}

// The totals follow the filter; under them, the notes. A table with nothing to add up has neither.
function totalRowUnder(sheet, report, columns, look, styles, last) {
  const totalRow = last + styles.totalGap + 1;
  if (styles.totalHeight) sheet.getRow(totalRow).height = styles.totalHeight;
  columns.forEach((column, position) => {
    const letter = letterOf(position);
    const value = position === 0 ? (manyShops(report) && !look.plain ? "Total, all shops" : "Total")
      : !column.total || (column.emptyCell && !hasValue(report.rows, column.key)) ? null
        : { formula: `SUBTOTAL(109,${letter}${FIRST_ROW}:${letter}${last})`, result: valueOf(column, { [column.key]: sumOf(report.rows, column.key) }) };
    writeCell(sheet.getCell(totalRow, position + 1), value, styleFor(styles.total, column));
  });
  notesOf(report, look).forEach((text, index) => writeCell(sheet.getCell(totalRow + styles.noteGap + 1 + index, 1), text, styles.note));
}

// The colour scale (not in Plain), and the flag of a percentage below a limit, as the cell shows it (rounded: 69.5% is
// shown as 70% and has no flag), never on a dash (a day with no sales).
function colourRules(sheet, columns, look, at, last) {
  for (const { key, scale, flagBelow } of columns) {
    const first = `${at[key]}${FIRST_ROW}`;
    const ref = `${first}:${at[key]}${last}`;
    if (scale && look.scale) sheet.addConditionalFormatting({ ref, rules: [scaleRule(look)] });
    if (flagBelow) sheet.addConditionalFormatting({ ref, rules: [flagRule(look, `AND(ISNUMBER(${first}),ROUND(${first},2)<${flagBelow})`)] });
  }
}
