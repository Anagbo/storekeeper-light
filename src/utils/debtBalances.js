import { getInstallmentsLeft } from "./installments.js";
import { debtPersonName } from "../lib/debtName.js";

// customers: the people behind the debts; the name is the person's current one (an older debt's copy
// only when its person is missing).
export function getLargestUnpaidBalances(debts, customers = []) {
  const balancesByCustomer = new Map();
  const customersById = new Map(customers.map((customer) => [customer.id, customer]));

  for (const debt of debts) {
    const customerName = debtPersonName(debt, debt.customerId ? customersById.get(debt.customerId) : null);
    // Grouped by person id, never by name (data model 1C).
    const key = debt.customerId || `unnamed:${debt.id}`;
    const balance = balancesByCustomer.get(key);

    if (balance) {
      balance.amountPesewas += debt.amountPesewas ?? 0;
      balance.phone ||= debt.phone || debt.customer_phone || "";
      balance.ghanaCardNumber ||= debt.ghanaCardNumber || "";
      if (!balance.isInstallmentPlan && debt.isInstallmentPlan) {
        Object.assign(balance, {
          isInstallmentPlan: true,
          installmentAmount: debt.installmentAmount,
          frequency: debt.frequency,
          nextDueDate: debt.nextDueDate,
          installmentsRemaining: getInstallmentsLeft(debt),
          totalInstallments: debt.totalInstallments
        });
      }
    } else {
      balancesByCustomer.set(key, {
        id: key,
        customerName: customerName || "Unnamed customer",
        phone: debt.phone || debt.customer_phone || "",
        ghanaCardNumber: debt.ghanaCardNumber || "",
        amountPesewas: debt.amountPesewas ?? 0,
        ...(debt.isInstallmentPlan && {
          isInstallmentPlan: true,
          installmentAmount: debt.installmentAmount,
          frequency: debt.frequency,
          nextDueDate: debt.nextDueDate,
          installmentsRemaining: getInstallmentsLeft(debt),
          totalInstallments: debt.totalInstallments
        })
      });
    }
  }

  return [...balancesByCustomer.values()]
    .sort((a, b) => b.amountPesewas - a.amountPesewas)
    .slice(0, 3);
}
