import { formatGhsAmount } from "../lib/formatGhs.js";
import { DAILY_TABLE } from "./dailySummary.js";
import { loadExcel } from "./loadExcel.js";
import { EXPORT_LOOKS, PLAIN_LOOK } from "./looks.js";
import { readMeSheet } from "./readMeSheet.js";
import { stylesOf } from "./sheetStyles.js";
import { addSheet, cedis, FIRST_ROW, hasValue, headings, letterOf, lettersOf, manyShops, sideBySide, styleFor, sumOf, tableSheet, textAcross, widthOf, writeCell, writeEntry } from "./tableSheet.js";

// The Excel file of a screen (docs/handoff/export-standard.md; the colours and Plain's own layout: export-looks.md): one
// sheet for each table (tableSheet.js), By shop after the Daily summary when there is more than one shop, and Read me.

const BY_SHOP = "By shop";
const BY_SHOP_COLUMNS = [
  { key: "shop", heading: "Shop", type: "shop" },
  { key: "sales", heading: "Sales", type: "money", from: "sales" },
  { key: "share", heading: "Share of sales", type: "part" },
  { key: "credit", heading: "Given on credit", type: "money", from: "credit" },
  { key: "debtsPaid", heading: "Debts paid", type: "money", from: "debtsPaid" },
  { key: "returned", heading: "Returned", type: "money", from: "returned" },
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

// daily: where the Daily summary sheet has its columns and its last row (tableSheet).
function byShopSheet(book, report, styles, { at: daily, last: lastDaily }) {
  const { title, subtitle, headerRow, share, rowHeight, totalHeight } = styles.byShop;
  const columns = sideBySide(BY_SHOP_COLUMNS.filter((column) => (report.profit || !column.profit) && (share || column.key !== "share")));
  const at = lettersOf(columns);
  const first = headerRow + 1;
  const totalRow = first + report.shops.length;
  const range = (key) => `'${DAILY_TABLE.name}'!$${daily[key]}$${FIRST_ROW}:$${daily[key]}$${lastDaily}`;
  const sheet = addSheet(book, BY_SHOP);
  textAcross(sheet, 1, title, styles.sheetTitle, styles, columns.length);
  if (subtitle) textAcross(sheet, 2, subtitle, styles.subtitle, styles, columns.length);
  headings(sheet, headerRow, columns, styles);

  const money = report.shops.map((name) => {
    const rows = report.rows.filter((row) => row.shop === name);
    return { ...Object.fromEntries(columns.filter(({ from }) => from).map(({ key, from }) => [key, sumOf(rows, from)])), best: Math.max(0, ...rows.map((row) => row.sales)), without: report.profit && !hasValue(rows, "profit") };
  });
  // A shop with No profit yet has empty profit cells here too, and its sales are not in the total's Profit per 100.
  const withProfit = money.filter(({ without }) => !without);
  const isEmpty = (key, without) => without && ["profit", "per100"].includes(key);
  const all = { ...Object.fromEntries(columns.filter(({ from }) => from).map(({ key }) => [key, sumOf(money, key)])), best: Math.max(...money.map(({ best }) => best)) };
  const per100 = ({ sales, profit }) => (sales === 0 ? 0 : (profit / sales) * 100);
  const per100Formula = (row, sales = `${at.sales}${row}`) => `IF(${sales}=0,0,${at.profit}${row}/${sales}*100)`;
  const shopCells = (key) => `${at[key]}${first}:${at[key]}${totalRow - 1}`;
  const salesWithProfit = withProfit.length < money.length ? `SUMIFS(${shopCells("sales")},${shopCells("profit")},"<>")` : undefined;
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
      const empty = isEmpty(column.key, figures.without);
      (empty ? writeCell : writeEntry)(sheet.getCell(row, position + 1), empty ? null : value, styleFor(styles.body(column, { shop: index }), column));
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
      per100: { formula: per100Formula(totalRow, salesWithProfit), result: per100({ ...all, sales: sumOf(withProfit, "sales") }) }
    }[key] ?? { formula: `SUM(${cells})`, result: cedis(all[key]) };
    writeCell(sheet.getCell(totalRow, position + 1), isEmpty(key, withProfit.length === 0) ? null : value, styleFor(styles.total, column));
  });
  if (report.profit) writeCell(sheet.getCell(totalRow + 2, 1), "Profit counted on is the part of the sales that has a cost.", styles.note);
  columns.forEach(({ key, heading, type }, position) => {
    const texts = key === "shop" ? [...report.shops, "All shops"]
      : type === "money" && key !== "per100" ? [...money.map((figures) => formatGhsAmount(figures[key])), formatGhsAmount(all[key])]
        : [];
    sheet.getColumn(position + 1).width = widthOf(heading, texts);
  });
}

// given: a report (a table with its rows: tableSheet.js), or a list of them, one sheet each in that order. lookKey: a key
// of EXPORT_LOOKS. Returns the bytes of the .xlsx file.
export async function buildWorkbook(given, lookKey) {
  const reports = [given].flat();
  const { Workbook } = await loadExcel();
  const look = EXPORT_LOOKS[lookKey] ?? EXPORT_LOOKS[PLAIN_LOOK];
  const styles = stylesOf(look);
  const book = new Workbook();
  let byShop = null;
  for (const report of reports) {
    const placed = tableSheet(book, report, look, styles);
    if (report.table !== DAILY_TABLE || !manyShops(report)) continue;
    byShopSheet(book, report, styles, placed);
    byShop = BY_SHOP;
  }
  readMeSheet(book, reports, look, styles, byShop);
  return book.xlsx.writeBuffer();
}
