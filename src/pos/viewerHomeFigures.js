// The figures of Home of the owner who may only look (rules_global.view_only_owner point 6). Nothing is worked out here a
// second time: sales, profit and which shop is left out come from combineShopMoney (My money, All shops), the levels from
// the tiles of Items (countStockLevels) and the value of the stock from Money on your shelf (shelfValue).
import { isDeleted } from "../db/envelope.js";
import { readShopMoney } from "../db/shopMoneyReader.js";
import { loadStockNow } from "../db/stockBatches.js";
import { currentCosts } from "../lib/itemProfit.js";
import { countStockLevels } from "../lib/stockLevel.js";
import { shelfValue } from "../utils/shelfValue.js";
import { combineShopMoney, readShopEntries, readWithStockBefore } from "./combinedMoney.js";

// How many items a shop has, how many of them are low or gone, and how many have a cost.
export function stockOf(products) {
  const items = products.filter((product) => !isDeleted(product));
  const { low, none } = countStockLevels(items);
  return { items: items.length, low, none, withCost: currentCosts(items).size };
}

/**
 * Pure, the ONE place that decides what the cards say. rows: the shops shown and counted (combineShopMoney's rows with
 * figures) with their stock; seesProfit: the switch. One kind of each for the whole screen, never mixed.
 * profit: null (the switch is off) | "counted" | "estimated". Counted when the counted lines are at least half of the
 *   sales money, the floor of blended_profit, in every shop shown that has sales, and at least one line is counted.
 * stock: "amount" | "number". The amount when at least half of the items have a cost in every shop shown that has items.
 */
export function decideKinds(rows, seesProfit) {
  if (!seesProfit) return { profit: null, stock: "number" };
  const selling = rows.filter(({ figures }) => figures.summary.sales > 0);
  const stocked = rows.filter(({ stock }) => stock.items > 0);
  return {
    profit: selling.length > 0 && selling.every(({ figures }) => figures.estimated.method !== "cash") ? "counted" : "estimated",
    stock: stocked.length > 0 && stocked.every(({ stock }) => stock.withCost * 2 >= stock.items) ? "amount" : "number"
  };
}

const sum = (rows, valueOf) => rows.reduce((total, row) => total + valueOf(row), 0);

/**
 * Pure. entries, openCurrency: from readShopEntries, the shops shown. values: Map(shop id -> the value of its stock in
 * pesewas, null when nothing of it can be valued), or null while it is not read yet.
 * Returns { rows, kinds, sales, salesCount, profit, estimated, lines, stock, uncounted }: rows as combineShopMoney gives
 * them, each counted one with { sales, salesCount, profit, stock }; the rest is their sum. stock.value is undefined while
 * it is being read.
 */
export function viewerHomeFigures({ entries, openCurrency, seesProfit, values = null }) {
  const combined = combineShopMoney(entries, { openCurrency, countSales: true });
  const products = new Map(entries.map(({ id, read }) => [id, read?.products ?? []]));
  const rows = combined.rows.map((row) => (row.reason ? row : { ...row, stock: stockOf(products.get(row.id)) }));
  const counted = rows.filter((row) => !row.reason);
  const kinds = decideKinds(counted, seesProfit);
  // null: No profit yet, the shop has no amount.
  const profitOf = ({ figures }) => {
    if (figures.noProfitYet) return null;
    return kinds.profit === "counted" ? figures.itemProfit.profitPesewas : figures.estimated.amount;
  };
  // A shop with No profit yet is not in the profit: the total is the sum of the amounts in the rows, all of one kind, and
  // the sum under it (profitSummary) is that of the same shops.
  const withProfit = counted.filter(({ figures }) => !figures.noProfitYet);
  return withStockValues({
    kinds,
    rows: rows.map((row) => (row.reason ? row : {
      ...row, sales: row.figures.summary.sales, salesCount: row.figures.salesCount, profit: kinds.profit && profitOf(row)
    })),
    sales: combined.summary.sales,
    salesCount: sum(counted, ({ figures }) => figures.salesCount),
    profit: kinds.profit && sum(withProfit, profitOf),
    estimatedMethod: withProfit.every(({ figures }) => figures.estimated.method === "cash") ? "cash" : "blended",
    profitSummary: Object.fromEntries(["sales", "returned", "stockBought", "otherCosts", "corrected"].map((field) => [field, sum(withProfit, ({ figures }) => figures.summary[field])])),
    noProfitYet: combined.noProfitYet,
    // For the line under the profit: how many sales lines are counted, or what the estimate is made of.
    lines: combined.itemProfit,
    summary: combined.summary,
    stock: {
      items: sum(counted, ({ stock }) => stock.items),
      low: sum(counted, ({ stock }) => stock.low),
      none: sum(counted, ({ stock }) => stock.none)
    },
    uncounted: combined.uncounted
  }, values);
}

/**
 * Pure. The figures with the value of the stock in them, which is read after the rest. It stays the number of items when
 * nothing on hand has a value, as on Stock, and when the stock of a shop could not be read: a sum without it is too low.
 */
export function withStockValues(figures, values) {
  if (!values || figures.kinds.stock !== "amount") return figures;
  const counted = figures.rows.filter((row) => !row.reason);
  const known = counted.map(({ id }) => values.get(id));
  if (known.includes(undefined) || known.every((value) => value === null)) return { ...figures, kinds: { ...figures.kinds, stock: "number" } };
  const valueOf = ({ id }) => values.get(id) ?? 0;
  return {
    ...figures,
    rows: figures.rows.map((row) => (row.reason ? row : { ...row, stock: { ...row.stock, value: valueOf(row) } })),
    stock: { ...figures.stock, value: sum(counted, valueOf) }
  };
}

/**
 * The shops that are whole on this phone, read for one period. shops: loadViewerShops' list. The currency is the open
 * shop's; while that one is loading, the first shop's that is here.
 */
export async function readViewerShops({ period, shops, openId }) {
  const whole = shops.filter((shop) => shop.whole).map(({ id, name }) => ({ id, name, parked: false }));
  const { entries, openCurrency } = await readShopEntries({ period, shops: whole, openId, read: readWithStockBefore });
  return { entries, openCurrency: openCurrency ?? entries.find(({ read }) => read?.found)?.read.currency ?? null };
}

// The value of the stock of each shop, as Money on your shelf has it: Map(shop id -> pesewas, or null). A shop that could
// not be read is not in it.
const STOCK = { tables: ["stockEvents"], read: async (database) => ({ stockNow: await loadStockNow({ withCost: true }, database) }) };
// The value does not follow the period: no sales are asked for.
const NO_PERIOD = { start: 0, end: 1 };

export async function readStockValues({ shops, openId }) {
  const read = (shopId, range, options) => readShopMoney(shopId, range, { ...options, more: STOCK });
  const whole = shops.filter((shop) => shop.whole).map(({ id, name }) => ({ id, name, parked: false }));
  const { entries } = await readShopEntries({ period: NO_PERIOD, shops: whole, openId, read });
  return new Map(entries.filter((entry) => entry.read?.stockNow).map(({ id, read: found }) => {
    const { items, products } = found.stockNow;
    const { totalPesewas, rows } = shelfValue(items, new Map(products.map((product) => [product.id, product.name])));
    const value = Number(totalPesewas);
    return [id, rows.length > 0 && Number.isSafeInteger(value) ? value : null];
  }));
}
