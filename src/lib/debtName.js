// The name to show for a debt: the person's current name (customerId -> customers). A new debt keeps
// no copy of the name, so a rename shows everywhere with no debt rewrite. Older debts may still carry a
// copy (customerName / customer_name): it is used only when the person is missing.
export function debtPersonName(debt, customer) {
  const current = typeof customer?.name === "string" ? customer.name.trim() : "";
  if (current) return current;
  return String(debt?.customerName ?? debt?.customer_name ?? "").trim();
}
