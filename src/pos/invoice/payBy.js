// The date an invoice asks to be paid by, fixed at the sale (owner, 25 Dec 2026): an invoice made again after a
// payment or a later plan shows the same one. The sale keeps it as firstDueDate. A sale made before that field
// has its own dueDate, or, for an instalment plan, the plan's first date on the debt (planStartDueDate, which a
// payment never moves). A plan set by another sale or by Add to debt starts at another moment (planStartedAt):
// its date is not this sale's, so there is none.
export function invoicePayBy(sale, debt) {
  if (sale.firstDueDate || sale.dueDate) return sale.firstDueDate || sale.dueDate;
  return debt?.planStartDueDate && debt.planStartedAt === sale.createdAt ? debt.planStartDueDate : "";
}
