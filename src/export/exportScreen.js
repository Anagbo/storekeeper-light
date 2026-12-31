import { actorIdNow } from "../db/envelope.js";
import { META_KEY } from "../db/meta.js";
import { assertCan } from "../db/ownerOnly.js";
import { readShopMoney, shopNameAndCurrency } from "../db/shopMoneyReader.js";
import { getShopState } from "../db/shopState.js";
import { canSeeBatchCosts, loadStockNow } from "../db/stockBatches.js";
import { getItemProfit } from "../lib/itemProfit.js";
import { NOT_IN_TOTAL, readShopEntries, reasonFor, showsProfit } from "../pos/combinedMoney.js";
import { reasonLine, rowLine, shopLabel } from "../pos/MyMoneyShops.jsx";
import { upToToday } from "../pos/myMoneyPeriod.js";
import { keptSellerNames, readStockBefore } from "../pos/myMoneyReport.js";
import { rememberedStaffNames } from "../pos/staffNames.js";
import { can } from "../sync/role.js";
import { buildCsv } from "./buildCsv.js";
import { buildWorkbook } from "./buildWorkbook.js";
import { dailySummary } from "./dailySummary.js";
import { moneySpentReport } from "./moneySpentTable.js";
import { giveFile } from "./giveFile.js";
import { SALE_LINES_TABLE, saleReports, SALES_TABLE } from "./saleTables.js";
import { stockFaredReport } from "./stockFaredTable.js";
import { stockNowReport } from "./stockNowTable.js";

// The most rows of Sales and Sale lines, together, in one Excel file (rules_global.export_standard, AFTER RUN 2). Measured
// on 23 Dec 2026 with tests/exportBigShopEdge.test.js (Edge, CPU 6x slower): 14,000 rows take 12 seconds and 95 MB with 3
// lines in each sale, 15 seconds and 126 MB with one. The bounds are 20 seconds and 150 MB.
export const MAX_SALE_ROWS = 14_000;
export class TooManyRowsError extends Error {
  name = "TooManyRowsError";
}

const saleRowsOf = (reports) => reports.reduce((sum, { table, rows }) => sum + ([SALES_TABLE, SALE_LINES_TABLE].includes(table) ? rows.length : 0), 0);

const BUILDERS = Object.freeze({
  xlsx: { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", build: buildWorkbook },
  csv: { type: "text/csv;charset=utf-8", build: buildCsv }
});

const openShopOnly = () => {
  const { shopId } = getShopState();
  return { shops: [{ id: shopId, name: "" }], openId: shopId };
};

// The names a table has, read with the shop's money. Of a customer and a supplier only the id and the name: a phone
// number goes no further than this. The names of sellers are the ones this phone keeps (nothing is asked or written).
const NAMES = Object.freeze({
  tables: ["customers", "suppliers", "meta", "priceLevels"],
  async read(database) {
    const namesOf = async (table) => new Map((await table.toArray()).map(({ id, name }) => [id, name]));
    const [customers, suppliers, staff, kept, meta, levels] = await Promise.all([
      namesOf(database.customers), namesOf(database.suppliers), rememberedStaffNames(database), keptSellerNames(database), database.meta.get(META_KEY),
      database.priceLevels.toArray()
    ]);
    return { customers, suppliers, levels, sellers: { ownerId: meta ? actorIdNow(meta) : null, names: new Map([...kept, ...staff]) } };
  }
});
// The names and the stock of now, as the Stock screen has it.
const namesAndStock = (stockOptions) => ({
  tables: [...NAMES.tables, "stockEvents"],
  async read(database) {
    const [names, stock] = await Promise.all([NAMES.read(database), loadStockNow(stockOptions, database)]);
    return { ...names, stock };
  }
});

// The shops of a file over a period. combined: the shops of My money, All shops, as loadCombinedShops gives them; without
// it the open shop alone. Each shop is read once, one after the other, with the read-only reader of My money, and the
// shops in the file are the ones in its total (reasonFor); the others are named in the file with their reason.
// withStock: also each shop's stock, in the same read, so a shop whose stock cannot be read is left out of every sheet.
// daily: also what No profit yet needs of each shop (readStockBefore), for the Daily summary.
async function readShops(period, combined, { withStock, daily }) {
  const now = Date.now();
  const { tables, read: readMore } = withStock ? namesAndStock({ withCost: await canSeeBatchCosts(), now }) : NAMES;
  const read = (shopId, range, options) => readShopMoney(shopId, range, {
    ...options,
    more: {
      tables,
      read: async (database, { transactions, products }) => ({
        ...await readMore(database),
        ...(daily && can("view_profit") && await readStockBefore(range.start, getItemProfit(transactions, products), database))
      })
    }
  });
  const { shops, openId, listedIds, sessionShops } = combined ?? openShopOnly();
  const { entries, openRead, openCurrency } = await readShopEntries({ period, shops, openId, listedIds, sessionShops, read });
  const all = entries.map((entry) => {
    const reason = reasonFor(entry, openCurrency);
    return { ...entry.read, reason, name: shopLabel(entry.name || entry.read?.name, reason === NOT_IN_TOTAL.parked) };
  });
  const included = all.filter(({ reason }) => !reason);
  if (included.length === 0) throw new Error("No shop could be read for the file.");
  return {
    now,
    period,
    shops: included,
    leftOut: all.filter(({ reason }) => reason).map(({ name, reason }) => ({ name, why: reasonLine(reason) })),
    // As the profit cards of My money: the right to see profit, and the Show estimated profit switch. Hide amounts does
    // not change a file: the owner asked for it by a tap.
    profit: can("view_profit") && showsProfit(openRead)
  };
}

const overPeriod = (name, reports, { stock = false } = {}) => async ({ period: shown, combined, tables }) => {
  const period = upToToday(shown);
  const read = await readShops(period, combined, { withStock: stock && tables === "all", daily: name === "Daily summary" });
  return { name: `${name} ${period.from} to ${period.to}`, reports: reports(read, tables) };
};

const stockOfShops = ({ shops, now, profit }) => stockNowReport({
  shops: shops.map(({ name, currency, stock, sync }) => ({ ...stock, name, currency, freshness: rowLine({ sync }, undefined, new Date(now)) })),
  now,
  profit
});

// What each screen gives: the name of its file and its reports, the sheets in order. The CSV is the first of them, so the
// others are not made for it (tables: "all" or "first").
const SCREENS = Object.freeze({
  whatSells: overPeriod("Daily summary", (read, tables) => {
    const daily = dailySummary(read);
    if (tables === "first") return [daily];
    const { sales, lines } = saleReports(read);
    return [daily, sales, lines];
  }),
  allShops: overPeriod("Daily summary", (read, tables) => [dailySummary(read), ...(tables === "first" ? [] : [moneySpentReport(read), stockOfShops(read)])], { stock: true }),
  customers: overPeriod("Money spent", (read) => [moneySpentReport(read)]),
  // The deliveries of the period, then the stock of now: both from one read (rules_global.stock_page_order point 2).
  async stock({ period: shown, tables }) {
    const now = Date.now();
    // The costs of the Stock screen: the same right and the same switch as the profit.
    const profit = await canSeeBatchCosts();
    const { shop: record, ...stock } = await loadStockNow({ shopId: getShopState().shopId, withCost: profit, now });
    const { name, currency } = shopNameAndCurrency(record);
    const shop = { ...stock, name: shopLabel(name), currency };
    const fared = stockFaredReport({ shop, shown, days: upToToday(shown), profit });
    return { name: `${fared.table.name} ${fared.from} to ${fared.to}`, reports: [fared, ...(tables === "first" ? [] : [stockNowReport({ shops: [shop], now, profit })])] };
  }
});

// The tables of a screen, built on this phone and saved as a file. screen: a key of SCREENS. format: "xlsx" (one sheet for
// each table, drawn in `look`) or "csv" (the first table). period: the one the screen shows ({ kind, from, to, start,
// end }); the days after today are left out. combined: see readShops.
// The data is read now, once, and nothing is written. The file is handed over only when it is whole; whatever goes wrong
// before that leaves nothing behind. An Excel file with more than maxRows rows of Sales and Sale lines is not made
// at all (TooManyRowsError), and that is known before the library is loaded. False: the share sheet of an iPhone was closed.
export async function exportScreen({ screen, format, look, period = null, combined = null, maxRows = MAX_SALE_ROWS }) {
  assertCan("view_reports");
  const { type, build } = BUILDERS[format];
  const { name, reports } = await SCREENS[screen]({ period, combined, tables: format === "csv" ? "first" : "all" });
  if (format === "xlsx" && saleRowsOf(reports) > maxRows) throw new TooManyRowsError();
  const content = await build(reports, look);
  return giveFile(content, type, `${name}.${format}`);
}
