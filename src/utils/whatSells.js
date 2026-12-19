import { isRecordId } from "../lib/ids.js";
import { saleLines } from "../lib/itemProfit.js";
import { isQuantityMilli, lineTotalPesewas } from "../lib/quantity.js";
import { DEFAULT_UNIT } from "../lib/units.js";
import { collectSaleReversals, STOCK_SALE_TYPES } from "./derivedStock.js";

// rules_global.what_sells: the two lists of the What sells screen. Pure: no database, no clock, no can().
// Nothing here knows a cost or a profit.

const isWholeMoney = (value) => Number.isSafeInteger(value) && value >= 0;
const isRemoved = (product) => product.deletedAt !== undefined && product.deletedAt !== null;
const byName = (left, right) => left.name.localeCompare(right.name) || (left.productId < right.productId ? -1 : 1);

// What a line sold for: the one line-total rule, as profit and the batches. A credit sale that only describes
// its goods has no unit price, only its total.
function lineSales(line) {
  if (isWholeMoney(line?.unitPricePesewas) && isQuantityMilli(line.quantityMilli)) return BigInt(lineTotalPesewas(line.unitPricePesewas, line.quantityMilli));
  return isWholeMoney(line?.total_amount) ? BigInt(line.total_amount) : 0n;
}

// Point 2, Best sellers. transactions: the records of the period, with every income_reversal (an undo may come
// after the period ends). products: the shop's items, the removed ones too. Returns
// - rows, most sales money first, ties A to Z: { productId, name, unit, salesPesewas (BigInt), quantityMilli,
//   hasMixedUnit }. quantityMilli is null when a line was not sold in the item's unit of now.
// - noItemPesewas (BigInt): keypad sales, Other amount lines and goods that are only described.
// The lines of a removed item are in neither.
export function bestSellersOf({ transactions = [], products = [] }) {
  const items = new Map(products.filter((product) => !isRemoved(product)).map((product) => [product.id, product]));
  const reversed = collectSaleReversals(transactions);
  const sold = new Map();
  let noItemPesewas = 0n;
  for (const sale of transactions) {
    if (!STOCK_SALE_TYPES.includes(sale.type) || reversed.has(sale.id)) continue;
    const lines = saleLines(sale);
    if (!lines.length) {
      const amount = sale.amountPesewas ?? sale.total_amount;
      if (isWholeMoney(amount)) noItemPesewas += BigInt(amount);
      continue;
    }
    for (const line of lines) {
      if (!isRecordId(line?.productId)) {
        noItemPesewas += lineSales(line);
        continue;
      }
      const item = items.get(line.productId);
      if (!item) continue;
      const total = sold.get(item.id) ?? { salesPesewas: 0n, milli: 0n, hasMixedUnit: false, countable: true };
      total.salesPesewas += lineSales(line);
      if ((line.unit ?? DEFAULT_UNIT) !== (item.unit ?? DEFAULT_UNIT)) total.hasMixedUnit = true;
      if (isQuantityMilli(line.quantityMilli)) total.milli += BigInt(line.quantityMilli);
      else total.countable = false;
      sold.set(item.id, total);
    }
  }
  const rows = [...sold].map(([productId, { salesPesewas, milli, hasMixedUnit, countable }]) => {
    const { name, unit } = items.get(productId);
    const shown = countable && !hasMixedUnit && milli <= BigInt(Number.MAX_SAFE_INTEGER);
    return { productId, name, unit, salesPesewas, quantityMilli: shown ? Number(milli) : null, hasMixedUnit };
  });
  rows.sort((left, right) => (left.salesPesewas === right.salesPesewas ? byName(left, right) : left.salesPesewas > right.salesPesewas ? -1 : 1));
  return { rows, noItemPesewas };
}
