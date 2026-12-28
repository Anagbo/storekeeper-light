import { currentCosts, lineCostPesewas, lineProfit, saleLines } from "../lib/itemProfit.js";
import { isRecordId } from "../lib/ids.js";
import { isSaleRecord } from "../lib/money.js";
import { isQuantityMilli } from "../lib/quantity.js";
import { posText as t } from "../pos/i18n.js";
import { priceLevelName } from "../pos/priceLevelName.js";
import { paymentMixOf } from "../pos/salesMoney.js";
import { lineSales } from "../utils/whatSells.js";
import { CURRENCY_COLUMN, fileNames, itemName, itemsById, nameCell, personOf, RECORD_COLUMNS, recordRows, textCell, unitWord } from "./records.js";

// The tables Sales (one row per sale) and Sale lines (one row per line) of the What sells file. Every amount comes from
// the functions the screens use, given one sale at a time: how it was paid from paymentMixOf (What sells), the money of a
// line from lineSales (Best sellers), its cost and profit from lineCostPesewas and lineProfit (My money). So the Sales
// table adds up to the Daily summary, the lines to the Sales table, and their profit to Profit from items (counted).

const SOLD_BY = { key: "soldBy", heading: "Sold by", type: "text" };

export const SALES_TABLE = Object.freeze({
  name: "Sales",
  rowsAre: "one row per sale",
  about: "One row per sale, oldest first. Undone sales are left out.",
  frozen: 4,
  columns: Object.freeze([
    ...RECORD_COLUMNS,
    { key: "customer", heading: "Customer", type: "text" },
    SOLD_BY,
    { key: "items", heading: "Items", type: "count", note: "How many lines the sale has." },
    { key: "sales", heading: "Sales", type: "money", total: true, sumOf: ["cash", "momo", "credit"], note: "Cash + MoMo + Given on credit." },
    { key: "cash", heading: "Cash", type: "money", total: true },
    { key: "momo", heading: "MoMo", type: "money", total: true },
    { key: "credit", heading: "Given on credit", type: "money", total: true },
    CURRENCY_COLUMN,
    // The last column (28 Dec 2026). The level is in this file only: a receipt or invoice never names it.
    { key: "priceLevel", heading: t("customers.priceLevel"), type: "text" }
  ])
});

export const SALE_LINES_TABLE = Object.freeze({
  name: "Sale lines",
  rowsAre: "one row per line of a sale",
  about: `One row per line of a sale, in the order of the sales. “${t("whatSells.noItem")}” is a sale, or the part of one, that names no item.`,
  frozen: 4,
  columns: Object.freeze([
    ...RECORD_COLUMNS,
    { key: "item", heading: "Item", type: "text" },
    { key: "category", heading: "Category", type: "text" },
    { key: "quantity", heading: "Quantity", type: "quantity" },
    { key: "unit", heading: "Unit", type: "text" },
    { key: "price", heading: "Price", type: "money" },
    { key: "sales", heading: "Sales", type: "money", total: true },
    { key: "costOfOne", heading: "Cost for one", type: "money", profit: true, note: "The cost saved with the sale, else the item’s cost now. – when no cost is known." },
    { key: "lineProfit", heading: "Profit", type: "money", total: true, profit: true, note: "Sales less the cost of the goods, for the lines that have a cost. The total is Profit from items (counted) on My money, before Corrected." },
    SOLD_BY,
    CURRENCY_COLUMN
  ])
});

// sale.priceLevelId -> the level's name in the sheet. A sale with none was made at the base level; a level this phone
// holds no record of leaves the cell empty.
function levelNames(levels) {
  const byId = new Map(levels.map((level) => [level.id, level]));
  const base = levels.find((level) => level.isBase);
  const baseName = base ? priceLevelName(base) : t("priceLevels.retail");
  return (id) => {
    if (!id) return textCell(baseName);
    const level = byId.get(id);
    if (!level) return null;
    const name = priceLevelName(level);
    return textCell(level.archivedAt ? t("priceLevels.archivedName", { name }) : name);
  };
}

// What a person with no right to see cost and profit gets has neither in its rows.
const withProfit = (row, cost, profit, allowed) => (allowed ? { ...row, costOfOne: cost, lineProfit: profit } : row);

// One row per line with an item, then one for what no such line explains: a keypad sale, an Other amount, goods that are
// only described (as Best sellers has them), so the rows of a sale always add up to the sale.
function lineRows(sale, total, start, { items, costs }, profit) {
  let unexplained = BigInt(total);
  const rows = [];
  for (const line of saleLines(sale)) {
    if (!isRecordId(line?.productId)) continue;
    const sales = lineSales(line);
    unexplained -= sales;
    const item = items.get(line.productId);
    const earned = lineProfit(line, costs);
    rows.push(withProfit({
      ...start,
      item: textCell(itemName(item, line.name)),
      category: textCell(item?.category),
      quantity: isQuantityMilli(line.quantityMilli) ? line.quantityMilli : null,
      unit: unitWord(line.unit),
      price: Number.isSafeInteger(line.unitPricePesewas) && line.unitPricePesewas >= 0 ? line.unitPricePesewas : null,
      sales: Number(sales)
    }, earned === null ? null : lineCostPesewas(line, costs), earned, profit));
  }
  if (unexplained !== 0n) {
    rows.push(withProfit({ ...start, item: t("whatSells.noItem"), category: null, quantity: null, unit: null, price: null, sales: Number(unexplained) }, null, null, profit));
  }
  return rows;
}

/**
 * shops: see records.js. period: { from, to }. profit: may the person see cost and profit.
 * Returns { sales, lines }: the two reports. uncounted: the sales left out because their amounts do not match.
 */
export function saleReports({ shops, period, profit = false }) {
  const saleRows = [];
  const known = new Map(shops.map((shop) => [shop, { items: itemsById(shop.products), costs: currentCosts(shop.products), levelName: levelNames(shop.levels ?? []) }]));
  const { rows, skipped } = recordRows({
    shops,
    period,
    wanted: isSaleRecord,
    rowsOf(sale, { undos, shop, start }) {
      const mix = paymentMixOf([sale, ...undos]);
      // An undone sale, as in Number of sales.
      if (mix.total <= 0) return [];
      const soldBy = personOf(sale, shop.sellers);
      const summary = {
        ...start,
        customer: nameCell(shop.customers?.get(sale.customerId) || (sale.customer_name ?? sale.customerName)),
        soldBy,
        items: saleLines(sale).length,
        sales: mix.total, cash: mix.cash, momo: mix.momo, credit: mix.owe,
        priceLevel: known.get(shop).levelName(sale.priceLevelId)
      };
      return [{ summary, lines: lineRows(sale, mix.total, { ...start, soldBy }, known.get(shop), profit) }];
    }
  });
  const lines = [];
  for (const { summary, lines: own } of rows) {
    saleRows.push(summary);
    for (const line of own) lines.push(line);
  }
  const file = { from: period.from, to: period.to, profit, shops: fileNames(shops), leftOut: [], uncounted: { sales: skipped.length, other: 0 } };
  return { sales: { ...file, table: SALES_TABLE, rows: saleRows }, lines: { ...file, table: SALE_LINES_TABLE, rows: lines } };
}
