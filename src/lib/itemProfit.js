import { isSaleRecord } from "../utils/financials.js";
import { isRecordId } from "./ids.js";
import { isQuantityMilli, lineTotalPesewas } from "./quantity.js";

// Wiring 33 PROFIT VIEW: profit from the cost of each sale line (lineCostPesewas: its own
// cost_at_sale_pesewas, else the item's current cost).
// It counts sale LINES, not quantities: a line with a known cost is counted (N); a line with no
// cost, an "Other amount" line and a keypad-only sale (no item line, counted as one) are not, and
// make up M - N. An unknown cost is never treated as zero. Reversed sales are left out, as in the
// money summary. All amounts are integer pesewas.
export function saleLines(sale) {
  try {
    const lines = JSON.parse(sale.items_json || "[]");
    return Array.isArray(lines) ? lines : [];
  } catch {
    return [];
  }
}

// The items' current costs by id, for lineCostPesewas.
export function currentCosts(products = []) {
  const costs = new Map();
  for (const product of products) {
    const cost = product?.cost_price_pesewas;
    if (isRecordId(product?.id) && Number.isSafeInteger(cost) && cost >= 0) costs.set(product.id, cost);
  }
  return costs;
}

// The one rule for the cost of a sale line (owner decision 12 Dec 2026, wiring 33 PROFIT DETAILS 8 and
// PROFIT VIEW): its own cost_at_sale_pesewas when it has one (frozen), else the item's CURRENT cost
// when the item has one, else unknown (null), never zero. Worked out when read: the sale records are
// never changed and nothing new syncs. `costs`: currentCosts(products).
export function lineCostPesewas(line, costs) {
  const own = line?.cost_at_sale_pesewas;
  if (Number.isSafeInteger(own) && own >= 0) return own;
  const current = costs?.get(line?.productId);
  return Number.isSafeInteger(current) && current >= 0 ? current : null;
}

// Data model 1E: the line total and the line cost use the same rule (lineTotalPesewas), so profit on
// 1.5 kg is the rounded sale line less the rounded cost, and agrees with the saved total_amount.
export function lineProfit(line, costs) {
  const cost = lineCostPesewas(line, costs);
  const price = line?.unitPricePesewas;
  const quantityMilli = line?.quantityMilli;
  if (!isRecordId(line?.productId)) return null;
  if (!Number.isSafeInteger(cost) || cost < 0) return null;
  if (!Number.isSafeInteger(price) || price < 0 || !isQuantityMilli(quantityMilli)) return null;
  return lineTotalPesewas(price, quantityMilli) - lineTotalPesewas(cost, quantityMilli);
}

// products: the shop's items, for the current cost of a line that has none of its own.
export function getItemProfit(transactions = [], products = []) {
  const costs = currentCosts(products);
  const reversed = new Set(transactions
    .filter((record) => record?.type === "income_reversal")
    .map((record) => record.reversalOfTransactionId)
    .filter(Boolean));
  let profitPesewas = 0;
  // rules_global.blended_profit Sc: the sales money of the counted lines (the one line-total rule).
  let countedSalesPesewas = 0;
  let countedLines = 0;
  let totalLines = 0;
  for (const sale of transactions) {
    if (!isSaleRecord(sale) || reversed.has(sale.id)) continue;
    const lines = saleLines(sale);
    if (!lines.length) {
      totalLines += 1;
      continue;
    }
    for (const line of lines) {
      totalLines += 1;
      const profit = lineProfit(line, costs);
      if (profit === null) continue;
      profitPesewas += profit;
      countedSalesPesewas += lineTotalPesewas(line.unitPricePesewas, line.quantityMilli);
      countedLines += 1;
    }
  }
  if (!Number.isSafeInteger(profitPesewas) || !Number.isSafeInteger(countedSalesPesewas)) throw new RangeError("The profit total is too large.");
  return { profitPesewas, countedSalesPesewas, countedLines, totalLines };
}
