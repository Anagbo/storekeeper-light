import { posText as t } from "../pos/i18n.js";
import { localDayKey } from "../pos/myMoneyPeriod.js";
import { arrivedIn, deliveriesOf } from "../utils/deliveries.js";
import { CURRENCY_COLUMN, fileNames, textCell, unitWord } from "./records.js";
import { daysOf } from "./tableSheet.js";

// The table How my stock fared (the Stock screen, rules_global.stock_page_order point 2): one row per delivery that arrived
// in the period, all of them, in the order of the screen. The deliveries and their figures are the ones of its cards
// (utils/deliveries.js, the batch engine), so the money is the same to the pesewa. A dash is "not known", never a zero.

export const STOCK_FARED_TABLE = Object.freeze({
  name: t("stockFared.heading"),
  rowsAre: "one row per delivery",
  // The days are those of the period on the screen; the figures are of now, as there.
  about: ({ from, to, rows }) => `${t("money.showingDates", { dates: daysOf({ from, to }) })}. ${rows.length ? "One row per delivery that arrived in these days, newest first. Sold, Lost, Left and Sales are up to when this file was made." : t("stockFared.empty")}`,
  frozen: 2,
  // No delivery: the headings alone (rules_global.stock_page_order), no line of dashes and no total.
  headingsAlone: true,
  columns: Object.freeze([
    { key: "shop", heading: "Shop", type: "shop" },
    { key: "item", heading: "Item", type: "text" },
    { key: "arrived", heading: t("deliveries.arrived"), type: "date" },
    { key: "quantity", heading: t("deliveries.quantity"), type: "quantity", note: "What arrived. – in a row where the unit of the item was changed: its deliveries have no figures." },
    { key: "unit", heading: "Unit", type: "text" },
    // Quantity = Sold + Lost + Left. No quantity has a total: the items have different units.
    { key: "sold", heading: t("deliveries.sold"), type: "quantity" },
    { key: "lost", heading: t("deliveries.lost"), type: "quantity", note: "What left your stock without being sold." },
    { key: "left", heading: t("deliveries.left"), type: "quantity" },
    { key: "sales", heading: t("deliveries.sales"), type: "money", total: true },
    { key: "profit", heading: t("deliveries.profit"), type: "money", total: true, profit: true, note: "Sales less what the sold goods cost you. – when the cost was not entered." },
    CURRENCY_COLUMN
  ].map(Object.freeze))
});

const NO_FIGURES = Object.freeze({ quantityMilli: null, soldMilli: null, lostMilli: null, leftMilli: null, salesPesewas: null, profitPesewas: null });

/**
 * shop: { name, currency, products, items }, products (the ones that are not removed) and items as loadStockNow gives
 * them. shown: the period of the screen ({ start, end }). days: { from, to }, its days up to today, for the words.
 * profit: may the person see costs (then the figures were read with their costs).
 */
export function stockFaredReport({ shop, shown, days, profit = false }) {
  const [name] = fileNames([shop]);
  const names = new Map(shop.products.map((product) => [product.id, product.name]));
  const rows = arrivedIn(deliveriesOf(shop.items, names), shown).map(({ name: item, unit, unitChanged, batch }) => {
    const figures = unitChanged ? NO_FIGURES : batch;
    return {
      shop: name,
      item: textCell(item),
      arrived: localDayKey(new Date(batch.arrivedAt)),
      quantity: figures.quantityMilli,
      unit: unitWord(unit),
      sold: figures.soldMilli,
      lost: figures.lostMilli,
      left: figures.leftMilli,
      sales: figures.salesPesewas,
      ...(profit && { profit: figures.profitPesewas }),
      currency: shop.currency
    };
  });
  return { table: STOCK_FARED_TABLE, from: days.from, to: days.to, profit, shops: [name], leftOut: [], uncounted: { sales: 0, other: 0 }, rows };
}
