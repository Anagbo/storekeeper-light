import { db as defaultDb, resolveDatabase } from "./db.js";
import { isDeleted } from "./envelope.js";
import { getPreference } from "./preferences.js";
import { visitSaleBatches } from "./onHand.js";
import { isRecordId } from "../lib/ids.js";
import { can, isViewer } from "../sync/role.js";
import { collectSaleReversals } from "../utils/derivedStock.js";
import { liveReturnsBySale, RETURN, RETURN_UNDO } from "../utils/returnsCounted.js";
import { recentSales } from "../utils/runOut.js";
import { allocateStockBatches, collectSaleLines } from "../utils/stockBatches.js";

// rules_global.batch_engine points 8 and 9: reads what allocateStockBatches needs. Nothing is stored; a
// screen keeps the result in memory while it is open.

// May the person see what a delivery cost and earned? The same two rules as the profit on My money: the
// capability, and the Settings switch that hides profit (not from the owner who may only look, rules_global.view_only_owner
// point 6). The caller of loadStockBatches asks this.
export async function canSeeBatchCosts() {
  return can("view_profit") && (isViewer() || (await getPreference("showEstimatedProfit", true)) !== false);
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
    return readFigures(shop, found.filter((product) => product?.trackStock === true), { withCost, now });
  });
}

// The figures of these items, inside the read transaction of the caller.
async function readFigures(shop, products, { withCost, now }) {
  if (!products.length) return new Map();
  const wanted = new Set(products.map(({ id }) => id));
  const eventsByProduct = new Map(products.map(({ id }) => [id, []]));
  for (const event of await shop.stockEvents.where("productId").anyOf([...wanted]).toArray()) {
    eventsByProduct.get(event.productId).push(event);
  }
  // What undoes or returns a sale is read first, as soldMilliFor (onHand.js) does.
  const later = await shop.transactions.where("type").anyOf("income_reversal", RETURN, RETURN_UNDO).toArray();
  const reversedSaleIds = collectSaleReversals(later);
  const returnsBySale = liveReturnsBySale(later);
  const linesByProduct = new Map();
  await visitSaleBatches(shop, (sales) => collectSaleLines(linesByProduct, sales, wanted, returnsBySale));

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
}

// The whole stock at one moment, for a file of it: every item that is not removed, the figures loadStockBatches gives
// for the counted ones, and the last sale of each (also of an item that is not counted), in one read transaction.
// { shop: the record of shopId (null without one), products, items: Map(productId -> figures), lastSaleAt: Map(productId
// -> time or null) }.
export async function loadStockNow({ shopId = null, withCost = false, now = Date.now() } = {}, database = defaultDb) {
  const shop = resolveDatabase(database);
  return shop.transaction("r", shop.products, shop.stockEvents, shop.transactions, shop.shop, async () => {
    const products = (await shop.products.toArray()).filter((product) => !isDeleted(product));
    const all = await readFigures(shop, products, { withCost, now });
    return {
      shop: (shopId && await shop.shop.get(shopId)) || null,
      products,
      items: new Map(products.filter(({ trackStock }) => trackStock === true).map(({ id }) => [id, all.get(id)])),
      lastSaleAt: new Map(products.map(({ id }) => [id, all.get(id).lastSaleAt]))
    };
  });
}
