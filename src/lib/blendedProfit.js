// rules_global.blended_profit (wiring 33, decided 15 Dec 2026): the one rule for the Estimated profit
// amount, called by My money for one shop and by All shops for each shop. Integer pesewas in and out;
// the maths is BigInt and rounds ONCE.
// - S sales (the Sales figure: credit part included, reversed sales left out), Sc the sales money of the
//   counted lines, Pc their profit (before Corrected), Other the other costs, Corrected as today.
// - Floor: S > 0, Sc > 0 and Sc × 2 >= S (coverage by money at least one half) gives the BLENDED figure
//   roundHalfUp(Pc × S / Sc) − Other − Corrected; otherwise the CASH-BASED figure S − stock − Other −
//   Corrected, exactly as before.
// - Build decision 4: half up is toward plus infinity (−2.5 → −2, 2.5 → 3).
// - Build decision 5: an Sc above S (data that does not tie) scales by 1, never down (Sc taken as S).

function toBig(value, name) {
  if (!Number.isSafeInteger(value)) throw new RangeError(`${name} must be a whole number of pesewas.`);
  return BigInt(value);
}

// A BigInt result back to whole pesewas, checked as safe first.
function toSafeNumber(big) {
  if (big > BigInt(Number.MAX_SAFE_INTEGER) || big < BigInt(Number.MIN_SAFE_INTEGER)) throw new RangeError("The estimated profit exceeds the safe integer range.");
  return Number(big);
}

// floor(a / b) for b > 0 (BigInt division truncates toward zero).
function floorDiv(a, b) {
  const q = a / b;
  return a % b !== 0n && a < 0n ? q - 1n : q;
}

// a / b rounded to the nearest whole number, an exact half toward plus infinity; b > 0.
export function roundHalfUpDiv(a, b) {
  if (b <= 0n) throw new RangeError("The divisor must be above zero.");
  return floorDiv(2n * a + b, 2n * b);
}

// Build decision 5: the sales money the counted profit is scaled by.
const scaleOf = (S, Sc) => (Sc > S ? S : Sc);

// - Returns (2.5.0): what was refunded comes off both figures, as Corrected does, and is never scaled. The cost of the
//   goods that went back on the shelf (costBack) comes back in the BLENDED figure only: the cash-based one counted the
//   stock when it was bought, and it is still in the shop.
export function blendedProfit({ sales, countedSales, countedProfit, otherCosts, stockBought, corrected = 0, returned = 0, costBack = 0 }) {
  const refunded = toBig(returned, "Returned");
  const S = toBig(sales, "Sales");
  const Sc = toBig(countedSales ?? 0, "Counted sales");
  const Pc = toBig(countedProfit ?? 0, "Counted profit");
  const other = toBig(otherCosts, "Other costs");
  const stock = toBig(stockBought, "Stock bought");
  const lowered = toBig(corrected ?? 0, "Corrected");
  // Shown nowhere: Sc / S for tests and the report, from the checked whole-pesewa inputs.
  const coverage = sales > 0 ? (countedSales ?? 0) / sales : null;
  if (S > 0n && Sc > 0n && Sc * 2n >= S) {
    const scaleBy = scaleOf(S, Sc);
    const amount = roundHalfUpDiv(Pc * S, scaleBy) - other - lowered - refunded + toBig(costBack, "Cost back");
    return { amount: toSafeNumber(amount), method: "blended", coverage };
  }
  return { amount: toSafeNumber(S - stock - other - lowered - refunded), method: "cash", coverage };
}

// The Estimated profit of one shop and period: summary from summarizeMyMoneyChecked, itemProfit from
// getItemProfit (BEFORE withCorrections: Pc is the counted profit before Corrected).
export function estimatedProfitOf(summary, itemProfit) {
  return blendedProfit(inputsOf(summary, itemProfit));
}

const inputsOf = (summary, itemProfit) => ({
  sales: summary.sales,
  countedSales: itemProfit?.countedSalesPesewas ?? 0,
  countedProfit: itemProfit?.profitPesewas ?? 0,
  otherCosts: summary.otherCosts,
  stockBought: summary.stockBought,
  corrected: summary.corrected,
  returned: summary.returned ?? 0,
  costBack: itemProfit?.returns?.costBack ?? 0
});

// No profit yet: the shop has sales in the period, no counted cost, and bought no stock in the period nor in the four
// weeks before it (stockBefore). Its Estimated profit would be its sales, so no amount is shown. Without stockBefore
// (not read): false.
export const noProfitYet = ({ sales, countedLines, stockBought, stockBefore }) => sales > 0 && countedLines === 0 && stockBought === 0 && stockBefore === 0;

/**
 * The Estimated profit of one shop and period divided over its days (rules_global.export_standard, DAILY SUMMARY
 * BUILD DECISIONS 1). days: [{ summary, itemProfit }] in order, each worked out from that day's records alone, as for
 * estimatedProfitOf. Returns whole pesewas per day; they add up EXACTLY to the period's own figure.
 * The method is chosen once, for the whole period. Cash-based: the day's cash-based figure. Blended: the day's counted
 * profit plus the PERIOD's counted margin on the day's sales without a cost, minus the day's other costs and Corrected.
 * The running total is rounded, not the day, so the last day ends on the period's one rounding.
 */
export function estimatedProfitByDay(days) {
  const inputs = days.map(({ summary, itemProfit }) => inputsOf(summary, itemProfit));
  const period = { sales: 0, countedSales: 0, countedProfit: 0, otherCosts: 0, stockBought: 0, corrected: 0, returned: 0, costBack: 0 };
  for (const day of inputs) for (const key of Object.keys(period)) period[key] += day[key];
  if (blendedProfit(period).method === "cash") return days.map(({ summary }) => summary.profit);
  const [S, Sc, Pc] = [BigInt(period.sales), BigInt(period.countedSales), BigInt(period.countedProfit)];
  const scaleBy = scaleOf(S, Sc);
  let exact = 0n;
  let given = 0n;
  return inputs.map((day) => {
    // Counted sales above the sales (build decision 5): the counted profit is not scaled, so there is nothing to add.
    const withoutCost = Sc > S ? 0n : BigInt(day.sales) - BigInt(day.countedSales);
    exact += BigInt(day.countedProfit) * scaleBy + Pc * withoutCost;
    const upToHere = roundHalfUpDiv(exact, scaleBy);
    const amount = upToHere - given - BigInt(day.otherCosts) - BigInt(day.corrected) - BigInt(day.returned) + BigInt(day.costBack);
    given = upToHere;
    return toSafeNumber(amount);
  });
}
