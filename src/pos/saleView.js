import { MOMO_VERIFICATION } from "./momoMapping.js";

// layout_v2 points 9 and 11 (V2-4): the sales that end on Sell with the strip, open 30 in view mode from the strip
// (Details) and are tappable rows on 24: a CASH sale, a MoMo sale confirmed by the merchant, or a Cash + MoMo split
// with no Owe part. Everything 30 shows for them is in the stored record (lines, payment parts, receipt number);
// a credit sale is not (its Now owes, Total owed and 31's plan text come from the debt as it stood at the save).
// Not one of them: credit sales and part payments (paymentType credit, an owed part, installment types), a sale
// with a phone-request (verified) MoMo part, payment, expense, debt and correction rows, a record whose parts do
// not add up to its amount.
export function isViewableSale(record) {
  if (!record || record.type !== "sale" || record.paymentType === "credit") return false;
  if ((record.creditExtendedPesewas ?? 0) !== 0) return false;
  const method = record.payment_method ?? record.paymentType;
  if (!["cash", "momo", "split"].includes(method)) return false;
  const { cashReceivedPesewas: cash, momoReceivedPesewas: momo, amountPesewas: amount } = record;
  if (![cash, momo, amount].every(Number.isSafeInteger) || cash < 0 || momo < 0 || amount <= 0 || cash + momo !== amount) return false;
  return momo === 0 || record.momoVerification === MOMO_VERIFICATION.merchantConfirmed;
}

// rules_global.undo_cash_sale point 1: the one test for a sale the owner may undo, for every screen and for the save
// (undoCashSale, src/db/sales.js): a viewable sale paid in cash only, with or without items. Whether it was already
// undone, when, and by whom is not asked here.
export function isUndoableCashSale(record) {
  return isViewableSale(record) && record.payment_method === "cash" && record.momoReceivedPesewas === 0;
}
