import { formatDayMonthYear } from "../lib/formatDate.js";
import { itemPricePesewas } from "../lib/itemPrice.js";
import { currentCosts } from "../lib/itemProfit.js";
import { localDayKey } from "../pos/myMoneyPeriod.js";
import { daysLeftOf } from "../utils/runOut.js";
import { shelfValue } from "../utils/shelfValue.js";
import { CURRENCY_COLUMN, fileNames, textCell, unitWord } from "./records.js";
import { subtitleLine } from "./tableSheet.js";

// The table Stock now (the Stock screen, and My money with All shops): one row per item that is not removed, as the stock is at this moment. Value at
// cost and Days left are the figures of that screen (Money on your shelf and Running out soon), item by item, so the
// total of the values is its total. An empty cell is "not known", never a zero.

export const STOCK_NOW_TABLE = Object.freeze({
  name: "Stock now",
  rowsAre: "one row per item",
  about: "One row per item, as your stock was when this file was made. Items hidden from Sell are in it, removed ones are not.",
  frozen: 2,
  subtitle: ({ from, shops, rows }) => subtitleLine(formatDayMonthYear(from), shops.length === 1 ? shops[0] : `${shops.length} shops`,`${rows.length} ${rows.length === 1 ? "item" : "items"}`),
  columns: Object.freeze([
    { key: "shop", heading: "Shop", type: "shop" },
    { key: "item", heading: "Item", type: "text" },
    { key: "category", heading: "Category", type: "text" },
    { key: "inStock", heading: "In stock", type: "quantity", note: "Empty for an item you do not count. Below zero: more was sold than was recorded coming in." },
    { key: "unit", heading: "Unit", type: "text" },
    { key: "price", heading: "Price", type: "money" },
    { key: "costOfOne", heading: "Cost for one", type: "money", profit: true, note: "The item’s cost now. Empty when no cost is known." },
    { key: "value", heading: "Value at cost", type: "money", total: true, profit: true, note: "What the goods here cost you, by what you paid for each delivery. Goods with no cost are not counted. A shop’s total is its Money on your shelf." },
    { key: "daysLeft", heading: "Days left", type: "count", note: "How long it lasts at the rate it sold in the last 30 days. Empty when there are not enough sales to tell." },
    { key: "lastSold", heading: "Last sold", type: "date", note: "The day of its last sale. Empty when it was never sold." },
    CURRENCY_COLUMN
  ].map(Object.freeze))
});

const NOT_COUNTED = Object.freeze({ onHandMilli: null });
const compareText = (left, right) => Number(left === null) - Number(right === null) || String(left).localeCompare(String(right));

// The rows of one shop, by category, then item. name: the shop's name in the file.
function shopRows({ currency, products, items, lastSaleAt }, name, profit) {
  const values = profit ? new Map(shelfValue(items, new Map(products.map((item) => [item.id, item.name]))).rows.map(({ id, pesewas }) => [id, Number(pesewas)])) : null;
  const costs = profit ? currentCosts(products) : null;
  const rows = products.map((product) => {
    const figures = items.get(product.id);
    const soldAt = lastSaleAt.get(product.id) ?? null;
    return {
      id: product.id,
      shop: name,
      item: textCell(product.name),
      category: textCell(product.category),
      inStock: (figures ?? NOT_COUNTED).onHandMilli,
      unit: unitWord(product.unit),
      price: itemPricePesewas(product),
      ...(profit && { costOfOne: costs.get(product.id) ?? null, value: values.get(product.id) ?? null }),
      daysLeft: figures ? daysLeftOf(figures) : null,
      lastSold: soldAt === null ? null : localDayKey(new Date(soldAt)),
      currency
    };
  });
  rows.sort((left, right) => compareText(left.category, right.category) || compareText(left.item, right.item) || (left.id < right.id ? -1 : 1));
  return rows.map(({ id: _id, ...row }) => row);
}

/**
 * shops: [{ name, currency, products, items, lastSaleAt, freshness }], products, items and lastSaleAt as loadStockNow
 * gives them. freshness (My money with All shops): how fresh the shop's stock is on this phone, in words, for Read me.
 * profit: may the person see costs (then the figures were read with their costs). now: the moment it was read.
 * The rows are by shop in the order of `shops` (the one of every sheet), then by category and item.
 */
export function stockNowReport({ shops, now, profit = false }) {
  const names = fileNames(shops);
  const today = localDayKey(new Date(now));
  return {
    table: STOCK_NOW_TABLE,
    from: today,
    to: today,
    profit,
    shops: names,
    leftOut: [],
    freshness: shops.map(({ freshness }, index) => ({ name: names[index], line: freshness })).filter(({ line }) => line),
    uncounted: { sales: 0, other: 0 },
    rows: shops.flatMap((shop, index) => shopRows(shop, names[index], profit))
  };
}
