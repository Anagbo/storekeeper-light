// The date an invoice asks to be paid by, fixed at the sale (owner, 25 Dec 2026): an invoice made again after a
// payment shows the same one. A sale with one date has its own dueDate. The first date of an instalment plan
// is on the debt as planStartDueDate, which a payment never moves (nextDueDate does). A plan set by another
// sale or by Add to debt starts at another moment (planStartedAt): its date is not this sale's, so there is none.
export function invoicePayBy(sale, debt) {
  if (sale.dueDate) return sale.dueDate;
  return debt?.planStartDueDate && debt.planStartedAt === sale.createdAt ? debt.planStartDueDate : "";
}
