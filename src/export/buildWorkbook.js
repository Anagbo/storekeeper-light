import { formatDayMonthYear } from "../lib/formatDate.js";
import { formatGhsAmount } from "../lib/formatGhs.js";
import { dailyColumns } from "./dailySummary.js";
import { loadExcel } from "./loadExcel.js";
import { EXPORT_LOOKS, PLAIN_LOOK } from "./looks.js";

// The Daily summary as an Excel file (docs/handoff/export-standard.md; the colours and Plain's own layout:
// export-looks.md): the table, By shop when there is more than one shop, and Read me. Totals and By shop are
// formulas, each written WITH its result, so a preview that does not calculate still shows the numbers.

const DAILY = "Daily summary";
const BY_SHOP = "By shop";
const READ_ME = "Read me";
const HEADER_ROW = 4;
const FIRST_ROW = HEADER_ROW + 1;
const LOW_COVER = 0.7;
const DASH_FOR_ZERO = '#,##0.00;-#,##0.00;"–"';
const FORMATS = { money: DASH_FOR_ZERO, share: "0%", part: "0.0%", count: "#,##0" };
const CENTRED = ["share", "count", "code"];
const RIGHT = ["money", "part"];
const ADDED_UP = ["money", "count"];

const letterOf = (index) => String.fromCharCode(65 + index);
const lettersOf = (columns) => Object.fromEntries(columns.map(({ key }, index) => [key, letterOf(index)]));
const cedis = (pesewas) => pesewas / 100;
const sumOf = (rows, key) => rows.reduce((sum, row) => sum + row[key], 0);

const argb = (hex) => ({ argb: `FF${hex}` });
const solid = (hex) => ({ type: "pattern", pattern: "solid", fgColor: argb(hex) });
const line = (style, hex) => ({ style, color: argb(hex) });
const arial = (size, hex, more) => ({ name: "Arial", size, color: argb(hex), ...more });

// --- Headings and widths (rule 4). A heading is one line; its column has room for it and the filter arrow. ---
const HEADING_CHAR = 1.15;
const HEADING_ROOM = 5.5;
const DATA_CHAR = 1.3;
const DATA_ROOM = 2;
const upToTenth = (width) => Math.ceil(width * 10) / 10;
// The library takes a width of exactly 9 for "not set" and leaves it out of the file; a spreadsheet then draws its own,
// narrower one. (The heading Day comes to 9.)
const NOT_WRITTEN = 9;

function widthOf(heading, texts = []) {
  const longest = Math.max(0, ...texts.map((text) => text.length));
  const width = upToTenth(Math.max(heading.length * HEADING_CHAR + HEADING_ROOM, longest * DATA_CHAR + DATA_ROOM));
  return width === NOT_WRITTEN ? width + 0.1 : width;
}

function alignmentOf(type, heading = false) {
  if (CENTRED.includes(type)) return { horizontal: "center", vertical: "middle" };
  if (RIGHT.includes(type)) return { horizontal: "right", vertical: "middle", ...(heading && { indent: 2 }) };
  return { horizontal: "left", vertical: "middle" };
}

// --- The two ways a file is drawn: the colour looks, and Plain. The sheets below ask for a part by its name. ---
function colouredStyles(look) {
  const shopOf = (index) => look.shops[index % look.shops.length];
  const bar = (cell, size, height) => {
    cell.font = arial(size, look.onFill, { bold: true });
    cell.fill = solid(look.title);
    cell.alignment = { vertical: "middle", indent: 1 };
    cell.worksheet.getRow(cell.row).height = height;
  };
  return {
    day: true, frozenColumns: 3, dateFormat: "dd/mm/yyyy", dateWidth: 14, headerHeight: 30, rowHeight: 21, totalHeight: 28, bars: true,
    // Rows left empty between the table and its total, and between the total and the note.
    totalGap: 1, noteGap: 0, readMeWidth: 95,
    byShop: { title: "Each shop and all shops together", subtitle: null, headerRow: 3, share: false, rowHeight: 26, totalHeight: 30 },
    title: (cell) => bar(cell, 20, 40),
    sheetTitle: (cell) => bar(cell, 18, 36),
    subtitle(cell) {
      cell.font = arial(11, look.subtitle.ink, { italic: true });
      cell.fill = solid(look.subtitle.fill);
      cell.alignment = { vertical: "middle", indent: 1 };
      cell.worksheet.getRow(cell.row).height = 22;
    },
    heading(cell) {
      cell.font = arial(11, look.onFill, { bold: true });
      cell.fill = solid(look.header);
    },
    body(cell, { key }, { shop, weekend = false }) {
      const day = key === "day" && weekend;
      const ink = { shop: shopOf(shop).ink, debtsPaid: look.debtsPaid, spent: look.spent }[key] ?? (day ? look.weekend.ink : look.ink);
      cell.font = arial(11, ink, day || ["shop", "sales", "debtsPaid"].includes(key) ? { bold: true } : {});
      cell.fill = solid(day ? look.weekend.fill : shopOf(shop).fill);
      cell.border = { bottom: line("thin", "FFFFFF") };
    },
    total(cell) {
      cell.font = arial(12, look.onFill, { bold: true });
      cell.fill = solid(look.title);
    },
    note(cell) { cell.font = arial(10, look.subtitle.ink, { italic: true }); },
    readMe(name, text, index) {
      const fill = solid(index % 2 ? "FFFFFF" : look.subtitle.fill);
      name.font = arial(11, look.subtitle.ink, { bold: true });
      text.font = arial(11, look.ink);
      name.fill = fill;
      text.fill = fill;
    }
  };
}

function plainStyles(look) {
  const total = { top: line("thin", look.ink), bottom: line("double", look.ink) };
  const title = (cell) => { cell.font = arial(14, look.ink, { bold: true }); };
  return {
    day: false, frozenColumns: 2, dateFormat: "ddd dd mmm yyyy", dateWidth: 18, headerHeight: 26, bars: false, totalGap: 0, noteGap: 1, readMeWidth: 90,
    byShop: { title: BY_SHOP, subtitle: "Formulas read the first sheet: change a number there and this page updates.", headerRow: 4, share: true },
    title,
    sheetTitle: title,
    subtitle(cell) { cell.font = arial(10, look.soft); },
    heading(cell) {
      cell.font = arial(10, look.ink, { bold: true });
      cell.fill = solid(look.grey);
      cell.border = { bottom: line("medium", look.ink) };
    },
    body(cell, { key }, { again = false, endOfDay = false }) {
      if (key === "currency") cell.font = arial(9, look.soft);
      else cell.font = arial(10, key === "date" && again ? look.again : look.ink, ["shop", "sales", "profit"].includes(key) ? { bold: true } : {});
      cell.border = { bottom: line("thin", endOfDay ? look.dayLine : look.hair) };
    },
    total(cell) {
      cell.font = arial(10, look.ink, { bold: true });
      cell.fill = solid(look.grey);
      cell.border = total;
    },
    note(cell) { cell.font = arial(9, look.soft, { italic: true }); },
    readMe(name, text) {
      name.font = arial(10, look.ink, { bold: true });
      text.font = arial(10, look.ink);
      for (const cell of [name, text]) cell.border = { bottom: line("thin", look.hair) };
    }
  };
}

// --- The words that depend on what is in the file. ---
const manyShops = (report) => report.shops.length > 1;

function titleOf(report, look) {
  const who = manyShops(report) ? (look.plain ? "all shops" : "All shops") : report.shops[0];
  return look.plain ? `${DAILY}, ${who}` : `${DAILY}: ${who}`;
}

function subtitleOf({ from, to, shops }) {
  const days = from === to ? formatDayMonthYear(from) : `${formatDayMonthYear(from)} to ${formatDayMonthYear(to)}`;
  return `${days}  ·  ${shops.length} ${shops.length === 1 ? "shop" : "shops"}  ·  one row per shop per day`;
}

// Under the table. With one shop there is no shop to choose.
function notesOf(report, look) {
  const follows = !manyShops(report) ? "The total follows the filter."
    : `The total follows the filter: ${look.plain ? "choose" : "pick"} one shop in the Shop column and it shows that shop only.`;
  return look.plain && report.profit
    ? [follows, "Shaded grey and bold: Profit counted on is below 70% of sales, so Estimated profit is less reliable that day."]
    : [follows];
}

// What the look really does, colour by colour.
function coloursText(look, { profit }) {
  if (look.plain) return `None. Black text on white, grey header and total row.${profit ? " A day where Profit counted on is below 70% is shaded grey and bold." : ""}`;
  const { words } = look;
  const rowColours = look.shops.some(({ fill }) => fill !== "FFFFFF");
  return [
    rowColours ? "Each shop has its own row colour." : "Each shop has its own colour on its name.",
    `Debts paid is ${words.debtsPaid} and bold. Money spent is ${words.spent}.`,
    ...(profit ? [`Profit goes from ${words.low} (low) to ${words.high} (high). A Profit counted on below 70% turns ${words.flag}.`] : []),
    `Weekends are ${words.weekend}.`
  ].join(" ");
}

function readMeRows(report, look) {
  const many = manyShops(report);
  return [
    [DAILY, many
      ? `One row per shop per day. ${look.plain ? "Filter by Shop for one shop" : "Filter by Shop to see one shop"}, or leave it to see all shops together.`
      : "One row per shop per day."],
    ...(many ? [[BY_SHOP, look.plain
      ? "Totals for each shop and for all shops, by formula."
      : "Totals for each shop and for all shops. Formulas: change a number on the first sheet and these update."]] : []),
    // A shop of the owner that is not in the file, and why, in the words of My money.
    ...report.leftOut.map(({ name, why }) => [name, why]),
    ["Sales", "Cash + MoMo + Given on credit."],
    ["Debts paid", "Money collected from customers that day for older debts. Not part of Sales."],
    ...(report.profit ? [["Estimated profit", `Only goods with a cost are counted. ${look.plain ? "" : "The column "}Profit counted on shows how much of the sales that covers.`]] : []),
    [look.plain ? "Colour" : "Colours", coloursText(look, report)],
    ["CSV", look.plain
      ? "The same table as a plain CSV file: ISO dates, plain numbers, a Currency column, for accountants and other tools."
      : "The same table as a plain CSV file (one row per shop per day, ISO dates, plain numbers, Currency column) for accountants and other tools."]
  ];
}

// --- The sheets. ---
function addSheet(book, name, view = {}, pageSetup = {}) {
  return book.addWorksheet(name, {
    views: [{ showGridLines: false, ...view }],
    pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, ...pageSetup }
  });
}

// A line of text above a table; over the whole table in the looks with a title bar.
function textAcross(sheet, row, text, style, styles, columnCount) {
  const cell = sheet.getCell(row, 1);
  cell.value = text;
  if (styles.bars) sheet.mergeCells(row, 1, row, columnCount);
  style(cell);
}

function headings(sheet, rowNumber, columns, styles) {
  const row = sheet.getRow(rowNumber);
  row.height = styles.headerHeight;
  columns.forEach(({ heading, type }, index) => {
    const cell = row.getCell(index + 1);
    cell.value = heading;
    styles.heading(cell);
    cell.alignment = alignmentOf(type, true);
  });
}

function writeCell(cell, column, value, style) {
  cell.value = value;
  style(cell);
  cell.alignment = alignmentOf(column.type);
  if (FORMATS[column.type]) cell.numFmt = FORMATS[column.type];
}

// A day as the spreadsheet keeps it: midnight with no time zone, so it is the same day everywhere.
const excelDay = (key) => new Date(`${key}T00:00:00Z`);
const isWeekend = (key) => [0, 6].includes(excelDay(key).getUTCDay());

function dailySheet(book, report, look, styles) {
  const columns = dailyColumns({ profit: report.profit, day: styles.day });
  const at = lettersOf(columns);
  const { rows } = report;
  const last = HEADER_ROW + rows.length;
  const sheet = addSheet(book, DAILY, { state: "frozen", xSplit: styles.frozenColumns, ySplit: HEADER_ROW }, { printTitlesRow: `${HEADER_ROW}:${HEADER_ROW}` });
  textAcross(sheet, 1, titleOf(report, look), styles.title, styles, columns.length);
  textAcross(sheet, 2, subtitleOf(report), styles.subtitle, styles, columns.length);
  headings(sheet, HEADER_ROW, columns, styles);

  const shopIndex = new Map(report.shops.map((name, index) => [name, index]));
  rows.forEach((data, index) => {
    const number = FIRST_ROW + index;
    const row = sheet.getRow(number);
    if (styles.rowHeight) row.height = styles.rowHeight;
    const place = {
      shop: shopIndex.get(data.shop),
      weekend: isWeekend(data.date),
      again: rows[index - 1]?.date === data.date,
      endOfDay: rows[index + 1]?.date !== data.date
    };
    columns.forEach((column, position) => {
      const { key, type } = column;
      const value = key === "sales" ? { formula: `${at.cash}${number}+${at.momo}${number}+${at.credit}${number}`, result: cedis(data.sales) }
        : type === "money" ? cedis(data[key])
          : type === "date" ? excelDay(data.date)
            : data[key];
      const cell = row.getCell(position + 1);
      writeCell(cell, column, value, (target) => styles.body(target, column, place));
      if (type === "date") cell.numFmt = styles.dateFormat;
    });
  });

  const totalRow = last + styles.totalGap + 1;
  if (styles.totalHeight) sheet.getRow(totalRow).height = styles.totalHeight;
  columns.forEach((column, position) => {
    const letter = letterOf(position);
    const sum = ADDED_UP.includes(column.type) ? sumOf(rows, column.key) : null;
    const value = position === 0 ? (manyShops(report) && !look.plain ? "Total, all shops" : "Total")
      : sum === null ? null
        : { formula: `SUBTOTAL(109,${letter}${FIRST_ROW}:${letter}${last})`, result: column.type === "money" ? cedis(sum) : sum };
    writeCell(sheet.getCell(totalRow, position + 1), column, value, styles.total);
  });
  notesOf(report, look).forEach((text, index) => {
    const cell = sheet.getCell(totalRow + styles.noteGap + 1 + index, 1);
    cell.value = text;
    styles.note(cell);
  });

  columns.forEach((column, position) => {
    const { key, type, heading } = column;
    const texts = type === "money" ? [...rows.map((row) => formatGhsAmount(row[key])), formatGhsAmount(sumOf(rows, key))]
      : key === "shop" ? report.shops
        : key === "salesCount" ? [String(sumOf(rows, key))]
          : [];
    sheet.getColumn(position + 1).width = type === "date" ? styles.dateWidth : widthOf(heading, texts);
  });
  sheet.autoFilter = `A${HEADER_ROW}:${letterOf(columns.length - 1)}${last}`;
  if (report.profit) profitRules(sheet, look, at, last);
  return { at, last };
}

// Estimated profit on its colour scale (not in Plain), and the one flag: Profit counted on below 70%, never on an
// empty cell (a day with no sales).
function profitRules(sheet, look, at, last) {
  if (look.scale) {
    sheet.addConditionalFormatting({
      ref: `${at.profit}${FIRST_ROW}:${at.profit}${last}`,
      rules: [{ type: "colorScale", priority: 1, cfvo: [{ type: "min" }, { type: "percentile", value: 50 }, { type: "max" }], color: look.scale.map(argb) }]
    });
  }
  const first = `${at.countedOn}${FIRST_ROW}`;
  sheet.addConditionalFormatting({
    ref: `${first}:${at.countedOn}${last}`,
    rules: [{
      type: "expression",
      priority: 2,
      formulae: [`AND(${first}<>"",${first}<${LOW_COVER})`],
      style: { fill: { type: "pattern", pattern: "solid", bgColor: argb(look.flag.fill) }, font: { color: argb(look.flag.ink), bold: true } }
    }]
  });
}

const BY_SHOP_COLUMNS = [
  { key: "shop", heading: "Shop", type: "shop" },
  { key: "sales", heading: "Sales", type: "money", from: "sales" },
  { key: "share", heading: "Share of sales", type: "part" },
  { key: "credit", heading: "Given on credit", type: "money", from: "credit" },
  { key: "debtsPaid", heading: "Debts paid", type: "money", from: "debtsPaid" },
  { key: "spent", heading: "Money spent", type: "money", from: "spent" },
  { key: "profit", heading: "Estimated profit", type: "money", from: "profit", profit: true },
  { key: "best", heading: "Best day (sales)", type: "money" },
  { key: "per100", heading: "Profit per 100 of sales", type: "money", profit: true }
];

// SUMIFS reads a name as a rule when it starts with < or > or has * ? or ~ in it: such a name is asked for letter by letter.
function nameRule(name, cell) {
  if (!/^[<>]|[*?~]/.test(name)) return cell;
  return `"="&SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(${cell},"~","~~"),"*","~*"),"?","~?")`;
}

function byShopSheet(book, report, look, styles, { at: daily, last: lastDaily }) {
  const { title, subtitle, headerRow, share, rowHeight, totalHeight } = styles.byShop;
  const columns = BY_SHOP_COLUMNS.filter((column) => (report.profit || !column.profit) && (share || column.key !== "share"));
  const at = lettersOf(columns);
  const first = headerRow + 1;
  const totalRow = first + report.shops.length;
  const range = (key) => `'${DAILY}'!$${daily[key]}$${FIRST_ROW}:$${daily[key]}$${lastDaily}`;
  const sheet = addSheet(book, BY_SHOP);
  textAcross(sheet, 1, title, styles.sheetTitle, styles, columns.length);
  if (subtitle) textAcross(sheet, 2, subtitle, styles.subtitle, styles, columns.length);
  headings(sheet, headerRow, columns, styles);

  const money = report.shops.map((name) => {
    const rows = report.rows.filter((row) => row.shop === name);
    return { ...Object.fromEntries(columns.filter(({ from }) => from).map(({ key, from }) => [key, sumOf(rows, from)])), best: Math.max(0, ...rows.map((row) => row.sales)) };
  });
  const all = { ...Object.fromEntries(columns.filter(({ from }) => from).map(({ key }) => [key, sumOf(money, key)])), best: Math.max(...money.map(({ best }) => best)) };
  const per100 = ({ sales, profit }) => (sales === 0 ? 0 : (profit / sales) * 100);
  const per100Formula = (row) => `IF(${at.sales}${row}=0,0,${at.profit}${row}/${at.sales}${row}*100)`;
  const shareOf = ({ sales }) => (all.sales === 0 ? 0 : sales / all.sales);

  report.shops.forEach((name, index) => {
    const row = first + index;
    const figures = money[index];
    const rule = nameRule(name, `$A${row}`);
    const values = {
      shop: name,
      share: { formula: `IF($${at.sales}$${totalRow}=0,0,${at.sales}${row}/$${at.sales}$${totalRow})`, result: shareOf(figures) },
      best: { formula: `_xlfn.MAXIFS(${range("sales")},${range("shop")},${rule})`, result: cedis(figures.best) },
      per100: { formula: per100Formula(row), result: per100(figures) }
    };
    if (rowHeight) sheet.getRow(row).height = rowHeight;
    columns.forEach((column, position) => {
      const value = column.from ? { formula: `SUMIFS(${range(column.from)},${range("shop")},${rule})`, result: cedis(figures[column.key]) } : values[column.key];
      writeCell(sheet.getCell(row, position + 1), column, value, (cell) => styles.body(cell, column, { shop: index }));
    });
  });

  if (totalHeight) sheet.getRow(totalRow).height = totalHeight;
  columns.forEach((column, position) => {
    const { key } = column;
    const cells = `${letterOf(position)}${first}:${letterOf(position)}${totalRow - 1}`;
    const value = {
      shop: "All shops",
      share: { formula: `SUM(${cells})`, result: all.sales === 0 ? 0 : 1 },
      best: { formula: `MAX(${cells})`, result: cedis(all.best) },
      per100: { formula: per100Formula(totalRow), result: per100(all) }
    }[key] ?? { formula: `SUM(${cells})`, result: cedis(all[key]) };
    writeCell(sheet.getCell(totalRow, position + 1), column, value, styles.total);
  });
  if (report.profit) {
    const note = sheet.getCell(totalRow + 2, 1);
    note.value = look.plain
      ? "Profit counts only goods that have a cost. See “Profit counted on” on the first sheet."
      : "Profit is counted only on goods that have a cost; see the column “Profit counted on” on the first sheet.";
    styles.note(note);
  }
  columns.forEach(({ key, heading, type }, position) => {
    const texts = key === "shop" ? [...report.shops, "All shops"]
      : type === "money" && key !== "per100" ? [...money.map((figures) => formatGhsAmount(figures[key])), formatGhsAmount(all[key])]
        : [];
    sheet.getColumn(position + 1).width = widthOf(heading, texts);
  });
}

const READ_ME_NAMES = 20;
function readMeSheet(book, report, look, styles) {
  const sheet = addSheet(book, READ_ME);
  textAcross(sheet, 1, "What is in this file", styles.sheetTitle, styles, 2);
  readMeRows(report, look).forEach(([name, text], index) => {
    const row = sheet.getRow(3 + index);
    row.getCell(1).value = name;
    row.getCell(2).value = text;
    styles.readMe(row.getCell(1), row.getCell(2), index);
    for (const cell of [row.getCell(1), row.getCell(2)]) cell.alignment = { vertical: "top", wrapText: true };
    const linesOf = (words, width) => Math.ceil((words.length * HEADING_CHAR) / width);
    row.height = 10 + 15 * Math.max(linesOf(name, READ_ME_NAMES), linesOf(text, styles.readMeWidth));
  });
  sheet.getColumn(1).width = READ_ME_NAMES;
  sheet.getColumn(2).width = styles.readMeWidth;
}

// report: what dailySummary gives. lookKey: a key of EXPORT_LOOKS. Returns the bytes of the .xlsx file.
export async function buildWorkbook(report, lookKey) {
  const { Workbook } = await loadExcel();
  const look = EXPORT_LOOKS[lookKey] ?? EXPORT_LOOKS[PLAIN_LOOK];
  const styles = look.plain ? plainStyles(look) : colouredStyles(look);
  const book = new Workbook();
  const daily = dailySheet(book, report, look, styles);
  if (manyShops(report)) byShopSheet(book, report, look, styles, daily);
  readMeSheet(book, report, look, styles);
  return book.xlsx.writeBuffer();
}
