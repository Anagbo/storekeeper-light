// Returns (2.5.0), the counting rules that stock and debt need (tests/fixtures/contract/README.md "Returns").
// Pure, and small: it is in the first load. The rules of a new return are in src/pos/returns/, which is not.
//
// A return is a transaction of its own (type return) that names its sale; its undo is another (return_undo). What
// counts of the returns of ONE sale, in the order they were made (createdAt, then id):
// - a refused one (refused: this phone's own mark, src/sync/push.js) and an undone one count for nothing;
// - each line counts up to what is left to return of the sale's line, so two phones that returned the same pieces
//   never give goods or debt back twice. The money paid back is not cut: it really left the till, and it stays on
//   the record (paidBackPesewas);
// - a sale that was undone, or that is not on this phone yet, gives nothing back: it takes nothing either.
export const RETURN = "return";
export const RETURN_UNDO = "return_undo";

export const isReturnRecord = (record) => record?.type === RETURN || record?.type === RETURN_UNDO;

export function jsonLines(json) {
  try {
    const lines = JSON.parse(json || "[]");
    return Array.isArray(lines) ? lines : [];
  } catch {
    return [];
  }
}

const isWhole = (value) => Number.isSafeInteger(value) && value > 0;

// What a sale line sold. A line without a quantity (Other amount) is one piece.
export const soldMilliOf = (line) => (isWhole(line?.quantityMilli) ? line.quantityMilli : 1000);

// total x part / whole, half up, in whole numbers only (as lineTotalPesewas).
export function shareOf(total, part, whole) {
  const divisor = BigInt(whole);
  return Number((2n * BigInt(total) * BigInt(part) + divisor) / (2n * divisor));
}

// The returns that stand (not refused, not undone), by sale id, oldest first.
export function liveReturnsBySale(records) {
  const bySale = new Map();
  const undone = new Set();
  for (const record of records) {
    if (record.refused) continue;
    if (record.type === RETURN_UNDO) undone.add(record.returnId);
    else if (record.type === RETURN) bySale.set(record.saleId, [...(bySale.get(record.saleId) ?? []), record]);
  }
  for (const [saleId, returns] of bySale) {
    const live = returns.filter(({ id }) => !undone.has(id));
    if (live.length) bySale.set(saleId, live.sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1)));
    else bySale.delete(saleId);
  }
  return bySale;
}

// A return of this sale stands: the sale itself cannot be undone until that return is.
export const hasLiveReturn = (saleId, { transactions = [] }) => liveReturnsBySale(transactions).has(saleId);

// What counts of each return of a sale: { record, lines, refundPesewas, offDebtPesewas }. lines: the parts that
// count, with the item of the sale's own line. The debt goes first, as when the return was made.
export function countSaleReturns(sale, returns = []) {
  const sold = jsonLines(sale.items_json);
  const returned = new Map();
  return returns.map((record) => {
    const lines = [];
    let refundPesewas = 0;
    for (const line of jsonLines(record.lines_json)) {
      const from = sold[line?.lineIndex];
      if (!from || !isWhole(line.quantityMilli)) continue;
      const before = returned.get(line.lineIndex) ?? 0;
      const quantityMilli = Math.min(line.quantityMilli, soldMilliOf(from) - before);
      if (quantityMilli <= 0) continue;
      returned.set(line.lineIndex, before + quantityMilli);
      const refund = Number.isSafeInteger(line.refundPesewas) ? shareOf(line.refundPesewas, quantityMilli, line.quantityMilli) : 0;
      refundPesewas += refund;
      // sold, beforeMilli: the sale's line, and how much of it was back already (its cost comes back by the same shares).
      lines.push({ ...line, productId: from.productId ?? null, quantityMilli, refundPesewas: refund, sold: from, beforeMilli: before });
    }
    return { record, lines, refundPesewas, offDebtPesewas: isWhole(record.offDebtPesewas) ? Math.min(record.offDebtPesewas, refundPesewas) : 0 };
  });
}

// The same for every sale in a list of records.
export function countedReturns(records) {
  const bySale = liveReturnsBySale(records);
  if (!bySale.size) return [];
  const undoneSales = new Set(records.map(({ reversalOfTransactionId }) => reversalOfTransactionId).filter(Boolean));
  return records.filter(({ id }) => bySale.has(id) && !undoneSales.has(id)).flatMap((sale) => countSaleReturns(sale, bySale.get(sale.id)));
}

// What the returns take off each debt, given what is owed on it without them (Map debtId -> pesewas): never more
// than that, so a return never takes a debt below zero. A Map debtId -> pesewas.
export function returnsOffDebts(counted, owedByDebt) {
  const off = new Map();
  for (const { record: { debtId }, offDebtPesewas } of counted) {
    if (!debtId || !offDebtPesewas) continue;
    const before = off.get(debtId) ?? 0;
    off.set(debtId, before + Math.min(offDebtPesewas, Math.max(0, (owedByDebt.get(debtId) ?? 0) - before)));
  }
  return off;
}
