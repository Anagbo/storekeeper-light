import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../../db/db.js";
import { productIdsOfLines } from "../../db/onHand.js";
import { recordsOfSale, returnAsker } from "../../db/returns.js";
import { getShopRecord } from "../../db/shops.js";
import { useCan } from "../../sync/role.js";
import { jsonLines, liveReturnsBySale, soldMilliOf } from "../../utils/returnsCounted.js";
import { useOtherSellerChosen } from "../otherSeller.js";
import { canUndoReturn, returnedBefore, returnRefusal, returnsSettingsOf, RETURN_REFUSAL } from "./returnRules.js";

// What the return screens know of one sale. The rules are in returnRules.js; here they are only asked.

// The reasons a person can act on: the button is there and says them. For any other there is no button.
export const REFUSAL_WORDS = Object.freeze({
  [RETURN_REFUSAL.tooOld]: "returns.tooOld",
  [RETURN_REFUSAL.allReturned]: "returns.allReturned"
});

// The lines of a sale with what is left of each. left is 0 for an item that was deleted: the save would refuse it.
export function returnLines({ sale, records, products }) {
  const before = returnedBefore(sale, records);
  const inShop = new Set(products.filter(({ deletedAt }) => deletedAt === undefined || deletedAt === null).map(({ id }) => id));
  return jsonLines(sale.items_json).map((line, lineIndex) => {
    const sold = soldMilliOf(line);
    const returned = before.get(lineIndex) ?? 0;
    const gone = Boolean(line.productId) && !inShop.has(line.productId);
    return { line, lineIndex, sold, returned, gone, left: gone ? 0 : Math.max(0, sold - returned) };
  });
}

// One step of − and +: whole pieces, and the rest of a measured line (2.5 kg goes 1, 2, 2.5 and back 2, 1, 0).
export function stepMilli(quantityMilli, by, left) {
  return by > 0 ? Math.min(left, quantityMilli + 1000) : Math.max(0, (Math.ceil(quantityMilli / 1000) - 1) * 1000);
}

// The return of the sale that this person can undo now, or null.
export function undoableReturn({ sale, who, records }) {
  const newest = liveReturnsBySale(records.transactions).get(sale.id)?.at(-1);
  return newest && canUndoReturn({ returned: newest, who, records }) ? newest : null;
}

export async function loadSaleReturns(saleId) {
  const sale = await db.transactions.get(saleId);
  if (!sale) return null;
  const [who, shop, records, products, customer] = await Promise.all([
    returnAsker(), getShopRecord(), recordsOfSale(sale),
    db.products.bulkGet(productIdsOfLines(jsonLines(sale.items_json))),
    sale.customerId ? db.customers.get(sale.customerId) : null
  ]);
  const settings = returnsSettingsOf(shop);
  return {
    sale, who, settings, records, products: products.filter(Boolean),
    customerName: customer?.name || sale.customer_name || "",
    nowOwesPesewas: customer?.totalDebtPesewas ?? 0,
    refusal: returnRefusal({ sale, who, settings, records })
  };
}

// Live: a return pulled from another phone, a setting or a person chosen on a shared phone changes it at once.
// undefined while it is read; null without such a sale.
export function useSaleReturns(saleId) {
  const mayReturn = useCan("record_returns");
  const mayUndo = useCan("undo_returns");
  const otherSeller = useOtherSellerChosen();
  return useLiveQuery(() => loadSaleReturns(saleId).catch((error) => {
    console.error(`Could not read the returns of sale ${saleId}.`, error);
    return null;
  }), [saleId, mayReturn, mayUndo, otherSeller]);
}
