import { db as defaultDb, resolveDatabase } from "./db.js";
import { getPreference } from "./preferences.js";
import { visitSaleBatches } from "./stock.js";
import { isRecordId } from "../lib/ids.js";
import { can } from "../sync/role.js";
import { collectSaleReversals } from "../utils/derivedStock.js";
import { recentSales } from "../utils/runOut.js";
import { allocateStockBatches, collectSaleLines } from "../utils/stockBatches.js";

// rules_global.batch_engine points 8 and 9: reads what allocateStockBatches needs. Nothing is stored; a
// screen keeps the result in memory while it is open.

// May the person see what a delivery cost and earned? The same two rules as the profit on My money: the
// capability, and the Settings switch that hides profit. The caller of loadStockBatches asks this.
export async function canSeeBatchCosts() {
  return can("view_profit") && (await getPreference("showEstimatedProfit", true)) !== false;
}

function withoutCost(records, field) {
  return records.map((record) => ({ ...record, [field]: undefined }));
}

// Each also says what it sold lately (utils/runOut.js recentSales, against `now`), from the same records.
// Map(productId -> ItemBatches). productIds null = every counted item; an item that is not counted is left
// out. A removed item is not: its deliveries and sales stay. Sale lines are text inside the sale, so the
// sales are read once for all the items, never once per item.
// withCost: the caller decides (canSeeBatchCosts). Without it the costs are taken away before the engine
// sees them: a phone that also held the owner's data still has them in its database.
export async function loadStockBatches({ productIds = null, withCost = false, now = Date.now() } = {}, database = defaultDb) {
  // The shop that is open now, for the whole read: `db` would follow a shop switch halfway.
  const shop = resolveDatabase(database);
  // One read transaction, so a sale saved meanwhile is in all of the result or in none of it.
  return shop.transaction("r", shop.products, shop.stockEvents, shop.transactions, async () => {
    const found = productIds === null
      ? await shop.products.toArray()
      : await shop.products.bulkGet([...new Set(productIds.filter(isRecordId))]);
    const products = found.filter((product) => product?.trackStock === true);
    if (!products.length) return new Map();

    const wanted = new Set(products.map(({ id }) => id));
    const eventsByProduct = new Map(products.map(({ id }) => [id, []]));
    for (const event of await shop.stockEvents.where("productId").anyOf([...wanted]).toArray()) {
      eventsByProduct.get(event.productId).push(event);
    }
    const reversedSaleIds = collectSaleReversals(await shop.transactions.where("type").equals("income_reversal").toArray());
    const linesByProduct = new Map();
    await visitSaleBatches(shop, (sales) => collectSaleLines(linesByProduct, sales, wanted));

    return new Map(products.map(({ id, unit }) => {
      const stockEvents = eventsByProduct.get(id);
      const saleLines = linesByProduct.get(id) ?? [];
      return [id, {
        ...allocateStockBatches({
          productId: id,
          unit,
          stockEvents: withCost ? stockEvents : withoutCost(stockEvents, "unitCostPesewas"),
          saleLines: withCost ? saleLines : withoutCost(saleLines, "cost_at_sale_pesewas"),
          reversedSaleIds
        }),
        ...recentSales({ stockEvents, saleLines, reversedSaleIds, now })
      }];
    }));
  });
}
