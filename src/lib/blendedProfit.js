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

export function blendedProfit({ sales, countedSales, countedProfit, otherCosts, stockBought, corrected = 0 }) {
  const S = toBig(sales, "Sales");
  const Sc = toBig(countedSales ?? 0, "Counted sales");
  const Pc = toBig(countedProfit ?? 0, "Counted profit");
  const other = toBig(otherCosts, "Other costs");
  const stock = toBig(stockBought, "Stock bought");
  const lowered = toBig(corrected ?? 0, "Corrected");
  // Shown nowhere: Sc / S for tests and the report, from the checked whole-pesewa inputs.
  const coverage = sales > 0 ? (countedSales ?? 0) / sales : null;
  if (S > 0n && Sc > 0n && Sc * 2n >= S) {
    const scaleBy = Sc > S ? S : Sc;
    const amount = roundHalfUpDiv(Pc * S, scaleBy) - other - lowered;
    return { amount: toSafeNumber(amount), method: "blended", coverage };
  }
  return { amount: toSafeNumber(S - stock - other - lowered), method: "cash", coverage };
}

// The Estimated profit of one shop and period: summary from summarizeMyMoneyChecked, itemProfit from
// getItemProfit (BEFORE withCorrections: Pc is the counted profit before Corrected).
export function estimatedProfitOf(summary, itemProfit) {
  return blendedProfit({
    sales: summary.sales,
    countedSales: itemProfit?.countedSalesPesewas ?? 0,
    countedProfit: itemProfit?.profitPesewas ?? 0,
    otherCosts: summary.otherCosts,
    stockBought: summary.stockBought,
    corrected: summary.corrected
  });
}
