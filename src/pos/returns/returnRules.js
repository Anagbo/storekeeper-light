import { lineTotalPesewas } from "../../lib/quantity.js";
import { deriveBalances } from "../../utils/derivedBalances.js";
import { isSaleRecord } from "../../utils/financials.js";
import { countedReturns, countSaleReturns, hasLiveReturn, jsonLines, liveReturnsBySale, shareOf, soldMilliOf } from "../../utils/returnsCounted.js";
import { dayOf, isAddition } from "../owedByAge.js";
import { DESTINATIONS, RETURN_METHODS } from "./returnRecord.js";

// The rules of a new return and of its undo (docs/handoff/returns-design.md, R3 to R5 and S1). Pure: no database, no
// words. Not in the first load. What a saved return does to stock and debt is in src/utils/returnsCounted.js.
// records: { transactions, payments }, all of the sale's person (with the undos), or of the sale when nobody owes.

const DAY_MS = 24 * 60 * 60 * 1000;

// The owner's two settings, fields of the shop's record like requireItems: absent, or not what it should be, means
// that salespersons may not, and 14 days. The server keeps them and enforces nothing: planReturn does.
export const DEFAULT_RETURNS_DAYS = 14;
export function returnsSettingsOf(shopRecord) {
  const days = shopRecord?.returnsDays;
  return {
    returnsSalespersonsAllowed: shopRecord?.returnsSalespersonsAllowed === true,
    returnsDays: Number.isSafeInteger(days) && days >= 0 ? days : DEFAULT_RETURNS_DAYS
  };
}

// Why a sale cannot be returned, or a return cannot be undone.
export const RETURN_REFUSAL = Object.freeze({
  notAllowed: "notAllowed",
  notASale: "notASale",
  saleUndone: "saleUndone",
  noLines: "noLines",
  allReturned: "allReturned",
  tooOld: "tooOld",
  nothingChosen: "nothingChosen",
  tooMany: "tooMany",
  itemDeleted: "itemDeleted",
  noDestination: "noDestination",
  noMethod: "noMethod",
  notNewest: "notNewest"
});
const refused = (reason, lineIndex) => ({ ok: false, reason, ...(lineIndex !== undefined && { lineIndex }) });

// (a) What is given back for nowMilli of a sale's line after beforeMilli of it: the part of the line's total up to
// now, less the part before. So the parts of a line always add up to exactly what was paid for it.
export function lineRefund(line, beforeMilli, nowMilli) {
  const sold = soldMilliOf(line);
  const total = line.total_amount ?? lineTotalPesewas(line.unitPricePesewas, sold);
  return shareOf(total, beforeMilli + nowMilli, sold) - shareOf(total, beforeMilli, sold);
}

// (b) How much of each line came back already: a Map lineIndex -> quantityMilli.
export function returnedBefore(sale, { transactions = [] }) {
  const returned = new Map();
  for (const { lines } of countSaleReturns(sale, liveReturnsBySale(transactions).get(sale.id))) {
    for (const { lineIndex, quantityMilli } of lines) returned.set(lineIndex, (returned.get(lineIndex) ?? 0) + quantityMilli);
  }
  return returned;
}

const newestFirst = (left, right) => dayOf(right).localeCompare(dayOf(left)) || right.createdAt - left.createdAt || (left.id < right.id ? 1 : -1);

// (c) What is still owed of ONE sale. Payments, corrections and what was forgiven clear the oldest credit of the debt
// first (the rule of owedByAge.js), so what is owed now is the newest credit. A return came off its own sale, so
// each credit is counted without what was returned of it.
export function owedOnSale(sale, { transactions = [], payments = [] }) {
  if (!sale.debtId || !isAddition(sale)) return 0;
  let left = deriveBalances({ transactions, payments }).byDebt.get(sale.debtId) ?? 0;
  for (const { id, pesewas } of creditsOf(sale.debtId, transactions)) {
    const owed = Math.min(left, pesewas);
    if (id === sale.id) return owed;
    left -= owed;
  }
  return 0;
}

// What returns took off the debt of each sale: a Map saleId -> pesewas.
function offBySale(transactions) {
  const off = new Map();
  for (const { record, offDebtPesewas } of countedReturns(transactions)) off.set(record.saleId, (off.get(record.saleId) ?? 0) + offDebtPesewas);
  return off;
}

// Every credit of a debt without what was returned of it, newest first.
function creditsOf(debtId, transactions) {
  const off = offBySale(transactions);
  return transactions.filter((record) => record.debtId === debtId && isAddition(record)).sort(newestFirst)
    .map(({ id, signedAmountPesewas }) => ({ id, pesewas: Math.max(0, signedAmountPesewas - (off.get(id) ?? 0)) }));
}

// Total less returned less paid less corrected is owed, of ONE credit sale as it is now. What cleared the debt (payments
// that stand, and corrections down, forgiven amounts too) is poured in the order it came over the credits, oldest first:
// corrected is the part of this sale that corrections filled. The rest that is gone was paid, at the sale or later.
export function saleFigures(sale, { transactions = [], payments = [] }) {
  const totalPesewas = sale.amountPesewas;
  const owedPesewas = owedOnSale(sale, { transactions, payments });
  const returnedPesewas = offBySale(transactions).get(sale.id) ?? 0;
  const undone = new Set(transactions.map(({ reversalOf }) => reversalOf).filter(Boolean));
  const clearing = [...payments.filter(({ id }) => !undone.has(id)), ...transactions.filter(({ type }) => type === "debt_adjustment")]
    .filter((record) => record.debtId === sale.debtId && record.signedAmountPesewas < 0)
    .sort((left, right) => left.createdAt - right.createdAt || (left.id < right.id ? -1 : 1));
  const credits = sale.debtId ? creditsOf(sale.debtId, transactions).reverse() : [];
  const at = credits.findIndex(({ id }) => id === sale.id);
  let correctedPesewas = 0;
  if (at >= 0) {
    const from = credits.slice(0, at).reduce((sum, { pesewas }) => sum + pesewas, 0);
    const to = from + credits[at].pesewas - owedPesewas;
    let start = 0;
    for (const { type, signedAmountPesewas } of clearing) {
      const end = start - signedAmountPesewas;
      if (type === "debt_adjustment") correctedPesewas += Math.max(0, Math.min(end, to) - Math.max(start, from));
      start = end;
    }
  }
  return { totalPesewas, returnedPesewas, paidPesewas: Math.max(0, totalPesewas - returnedPesewas - correctedPesewas - owedPesewas), correctedPesewas, owedPesewas };
}

// Undo this sale is refused while a return of it stands: the return is undone first (src/db/sales.js asks it too).
export { hasLiveReturn };

const isUndone = (saleId, transactions) => transactions.some(({ reversalOfTransactionId }) => reversalOfTransactionId === saleId);

// Why nobody, or not this person, can return anything of this sale now; null when they can.
// who: { owner, mayReturn }: the owner is the one no limit holds; mayReturn is can("record_returns").
// settings: { returnsSalespersonsAllowed, returnsDays } (useReturnsSettings.js).
export function returnRefusal({ sale, now = Date.now(), who, settings, records }) {
  if (!who.mayReturn || (!who.owner && !settings.returnsSalespersonsAllowed)) return RETURN_REFUSAL.notAllowed;
  if (!isSaleRecord(sale)) return RETURN_REFUSAL.notASale;
  if (isUndone(sale.id, records.transactions)) return RETURN_REFUSAL.saleUndone;
  const sold = jsonLines(sale.items_json);
  if (!sold.length) return RETURN_REFUSAL.noLines;
  const before = returnedBefore(sale, records);
  if (sold.every((line, index) => (before.get(index) ?? 0) >= soldMilliOf(line))) return RETURN_REFUSAL.allReturned;
  if (!who.owner && now - sale.createdAt > settings.returnsDays * DAY_MS) return RETURN_REFUSAL.tooOld;
  return null;
}

// (d) lines: [{ lineIndex, quantityMilli, destination }], what the person chose. method: how the rest is paid back.
// products: the shop's items (or those of the sale). Gives { ok: true, lines, refundPesewas, offDebtPesewas,
// paidBackPesewas, paidBackMethod }, what returnRecord takes, or { ok: false, reason, lineIndex }.
export function planReturn({ sale, lines = [], method = null, now = Date.now(), who, settings, records, products = [] }) {
  const reason = returnRefusal({ sale, now, who, settings, records });
  if (reason) return refused(reason);
  if (!lines.length) return refused(RETURN_REFUSAL.nothingChosen);
  const sold = jsonLines(sale.items_json);
  const returned = returnedBefore(sale, records);
  const inShop = new Set(products.filter(({ deletedAt }) => deletedAt === undefined || deletedAt === null).map(({ id }) => id));
  const planned = [];
  for (const { lineIndex, quantityMilli, destination } of lines) {
    const line = sold[lineIndex];
    if (!line || !Number.isSafeInteger(quantityMilli) || quantityMilli <= 0) return refused(RETURN_REFUSAL.nothingChosen, lineIndex);
    const before = returned.get(lineIndex) ?? 0;
    if (before + quantityMilli > soldMilliOf(line)) return refused(RETURN_REFUSAL.tooMany, lineIndex);
    // A line without an item is money only.
    if (line.productId && !inShop.has(line.productId)) return refused(RETURN_REFUSAL.itemDeleted, lineIndex);
    if (line.productId && !DESTINATIONS.includes(destination)) return refused(RETURN_REFUSAL.noDestination, lineIndex);
    returned.set(lineIndex, before + quantityMilli);
    planned.push({
      lineIndex, productId: line.productId ?? null, quantityMilli, refundPesewas: lineRefund(line, before, quantityMilli),
      ...(line.productId && { destination })
    });
  }
  const refundPesewas = planned.reduce((sum, line) => sum + line.refundPesewas, 0);
  const offDebtPesewas = Math.min(refundPesewas, owedOnSale(sale, records));
  const paidBackPesewas = refundPesewas - offDebtPesewas;
  if (paidBackPesewas > 0 && !RETURN_METHODS.includes(method)) return refused(RETURN_REFUSAL.noMethod);
  return { ok: true, lines: planned, refundPesewas, offDebtPesewas, paidBackPesewas, paidBackMethod: paidBackPesewas > 0 ? method : null };
}

// (e) Only the owner (mayUndo: can("undo_returns"), and nobody else chosen on a shared phone), and only the newest
// return of the sale that still stands. One that was undone or refused after it does not stand in the way. Gives
// null, or why not.
export function undoReturnRefusal({ returned, who, records }) {
  if (!who.mayUndo) return RETURN_REFUSAL.notAllowed;
  const newest = liveReturnsBySale(records.transactions).get(returned.saleId)?.at(-1);
  return newest?.id === returned.id ? null : RETURN_REFUSAL.notNewest;
}
export const canUndoReturn = (args) => undoReturnRefusal(args) === null;
