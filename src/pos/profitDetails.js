import { isSaleRecord } from "../lib/money.js";
import { isRecordId } from "../lib/ids.js";
import { currentCosts, lineCostPesewas, lineProfit, saleLines } from "../lib/itemProfit.js";
import { isQuantityMilli, lineTotalPesewas } from "../lib/quantity.js";
import { DEFAULT_UNIT } from "../lib/units.js";
import { tieToFigure } from "./myMoneyBreakdowns.js";

// Wiring 33 PROFIT DETAILS: what the line "Profit counts N of M sales lines" is made of, from the same
// sale lines as the profit card (getItemProfit) and the same counted records as the Sales figure.
// - counted: one row per item, unit and cost, for lines with a known cost (lineCostPesewas, the same
//   rule as the card: the line's own cost at sale, else the item's current cost): quantity, sold
//   amount, cost each and profit. Their lines are N.
// - notCounted: one row per item and unit, for item lines with no known cost (never treated as 0).
// - typed: amounts typed without an item (a keypad sale, its keypad line, an Other amount line): how
//   many LINES (decided 8 Dec 2026: one line for a keypad sale, an Other amount line in a basket adds
//   1) and the money. notCounted and typed lines are M - N. Each section is biggest sold amount first.
// The sold amounts of all rows add up to the Sales figure (tieToFigure: if they ever do not, it is
// logged and `matches` is false, and the screen shows no rows). Profit counted is the card amount: the
// counted profits less what was Corrected in the period (money_rules.estimated_profit). Integer pesewas.

function saleAmountPesewas(sale) {
  return sale.amountPesewas ?? sale.total_amount;
}

// The money of one line: the one line-total rule, or the saved total of a keypad line; null when the
// line holds no amount that can be read.
function lineSoldPesewas(line) {
  const price = line?.unitPricePesewas;
  if (Number.isSafeInteger(price) && price >= 0 && isQuantityMilli(line?.quantityMilli)) return lineTotalPesewas(price, line.quantityMilli);
  const total = line?.total_amount;
  return Number.isSafeInteger(total) && total >= 0 ? total : null;
}

const byMoneyThenName = (a, b) => b.soldPesewas - a.soldPesewas || a.name.localeCompare(b.name);

// countable: the period's counted records (with their reversals). products: the shop's items, for the
// current name and whether Add cost can open the item (it still exists).
// returned: what the returns of the period take off the counted profits (getItemProfit's returns.offCounted).
export function buildProfitDetails(countable, { sales, corrected = 0, returned = 0, products = [] } = {}) {
  const items = new Map(products.filter((product) => isRecordId(product?.id)).map((product) => [product.id, product]));
  const costs = currentCosts(products);
  const reversed = new Set(countable
    .filter((record) => record?.type === "income_reversal")
    .map((record) => record.reversalOfTransactionId)
    .filter(Boolean));
  const counted = new Map();
  const notCounted = new Map();
  const typed = { lines: 0, pesewas: 0 };
  let unreadable = 0;
  let canAddCosts = false;
  // Sales are read oldest first, so a row keeps the name of its latest sale when the item is gone.
  const saleRecords = countable.filter((record) => isSaleRecord(record) && !reversed.has(record.id))
    .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));

  const rowFor = (map, key, line) => {
    const product = items.get(line.productId);
    const live = product && !product.deletedAt;
    const row = map.get(key) ?? {
      key,
      productId: line.productId,
      unit: line.unit ?? DEFAULT_UNIT,
      quantityMilli: 0,
      lines: 0,
      soldPesewas: 0,
      canAddCost: Boolean(live)
    };
    row.name = String((live && product.name) || line.name || "").trim();
    map.set(key, row);
    return row;
  };

  for (const sale of saleRecords) {
    const lines = saleLines(sale);
    if (!lines.length) {
      const amount = saleAmountPesewas(sale);
      typed.lines += 1;
      if (Number.isSafeInteger(amount) && amount >= 0) typed.pesewas += amount;
      else unreadable += 1;
      continue;
    }
    for (const line of lines) {
      const sold = lineSoldPesewas(line);
      if (sold === null) unreadable += 1;
      if (!isRecordId(line?.productId)) {
        typed.lines += 1;
        typed.pesewas += sold ?? 0;
        continue;
      }
      const profit = lineProfit(line, costs);
      const cost = lineCostPesewas(line, costs);
      const unit = line.unit ?? DEFAULT_UNIT;
      const row = profit === null
        ? rowFor(notCounted, `${line.productId}|${unit}`, line)
        : rowFor(counted, `${line.productId}|${unit}|${cost}`, line);
      // Wiring 33 PROFIT COST BUTTON: only a line of a CURRENT item with no cost can be fixed by adding
      // a cost (not a typed amount, a deleted item, or a line that cannot be read while its item has one).
      if (profit === null && !costs.has(line.productId)) {
        const product = items.get(line.productId);
        if (product && !product.deletedAt) canAddCosts = true;
      }
      row.lines += 1;
      row.soldPesewas += sold ?? 0;
      if (isQuantityMilli(line.quantityMilli)) row.quantityMilli += line.quantityMilli;
      if (profit !== null) {
        row.costEachPesewas = cost;
        row.profitPesewas = (row.profitPesewas ?? 0) + profit;
      }
    }
  }

  const countedRows = [...counted.values()].sort(byMoneyThenName);
  const notCountedRows = [...notCounted.values()].sort(byMoneyThenName);
  const countedLines = countedRows.reduce((sum, row) => sum + row.lines, 0);
  const totalLines = countedLines + notCountedRows.reduce((sum, row) => sum + row.lines, 0) + typed.lines;
  const itemProfit = countedRows.reduce((sum, row) => sum + row.profitPesewas, 0);
  const profitCountedPesewas = itemProfit - Math.max(0, corrected) - returned;
  const moneyRows = [...countedRows, ...notCountedRows, ...(typed.lines ? [typed] : [])].map((row) => ({ pesewas: row.soldPesewas ?? row.pesewas }));
  if (![itemProfit, profitCountedPesewas, ...moneyRows.map((row) => row.pesewas)].every(Number.isSafeInteger)) {
    throw new RangeError("A profit details total exceeds the safe integer range.");
  }
  if (unreadable > 0) console.error(`My money: ${unreadable} sales lines in Profit details have no amount that can be read.`);
  const { matches } = tieToFigure(moneyRows, sales, "Profit details");
  return {
    counted: countedRows,
    notCounted: notCountedRows,
    typed: typed.lines ? { lines: typed.lines, pesewas: typed.pesewas } : null,
    corrected: corrected > 0 ? corrected : 0,
    ...(returned !== 0 && { returned }),
    profitCountedPesewas,
    countedLines,
    totalLines,
    canAddCosts,
    matches: matches && unreadable === 0
  };
}
