import { db } from "./db.js";
import { writeCache } from "./envelope.js";
import { deriveBalances } from "../utils/derivedBalances.js";
import { derivePlanProgress } from "../utils/installments.js";
import { RETURN, RETURN_UNDO } from "../utils/returnsCounted.js";

// The part of the debt ledger that the first load needs (a pull and a credit sale end with it). What only the owed
// screens write (Add to debt, a correction, a profile edit) is in debtLedger.js, which is not in the first load:
// nothing the first load imports may import debtLedger.js (npm run weight).

// The fields of a debt that are caches (target-data-model.md section 5): written only by
// recomputeDebtCache, through writeCache. A writer never puts them in an edit of the debt.
// Data model 1H-2: the plan's carry and next due date are caches too (derivePlanProgress), and so is
// isInstallmentPlan (delta fix 11: plan terms and a balance above zero, isPlanActive).
export const DEBT_CACHE_FIELDS = Object.freeze([
  "amountPesewas", "status", "isInstallmentPlan", "installmentsRemaining", "totalInstallments",
  "installmentPaymentCarryPesewas", "nextDueDate"
]);

export function withoutDebtCacheFields(changes) {
  const copy = { ...changes };
  for (const field of DEBT_CACHE_FIELDS) delete copy[field];
  return copy;
}

// Data model 1C: a person is found by id only, never by name (two people may share one).
export async function findCustomer({ customerId }, database = db) {
  if (!customerId) return null;
  return (await database.customers.get(customerId)) ?? null;
}

// A person's transactions, as deriveBalances needs them: with the undos of their returns, which name the return and
// the sale but no person.
export async function personTransactions(customerId, database = db) {
  const records = await database.transactions.where("customerId").equals(customerId).toArray();
  const returnIds = new Set(records.filter(({ type }) => type === RETURN).map(({ id }) => id));
  if (!returnIds.size) return records;
  const undos = await database.transactions.where("type").equals(RETURN_UNDO).filter(({ returnId }) => returnIds.has(returnId)).toArray();
  return [...records, ...undos];
}

// The one rule (data model 1D): sums the person's records that carry signedAmountPesewas and writes,
// only through writeCache, customers.totalDebtPesewas and each of their debts' balance
// (amountPesewas, the one balance field since 1H-1), status (paid at zero) and plan progress (installmentsRemaining = balance ÷ installment
// rounded up; totalInstallments = getPlanProgress paid + left, owner rule 11 Nov 2026), the plan's carry
// and next due date (derivePlanProgress, 1H-2), and isInstallmentPlan (true while the debt has plan terms
// and a balance above zero, delta fix 11). Every write that changes what a person owes or a plan
// ends with this call, and so do restore and the undo of a payment. Not derived: the plan terms and the
// due date (the agreement); a paid debt keeps its due date (readers ignore it once paid).
// Returns the person and their debts as saved.
export async function recomputeDebtCache(customerId, database = db) {
  const customer = await findCustomer({ customerId }, database);
  if (!customer) throw new Error("The customer could not be found.");
  const [debts, transactions, payments] = await Promise.all([
    database.debts.where("customerId").equals(customer.id).toArray(),
    personTransactions(customer.id, database),
    database.payments.where("customerId").equals(customer.id).toArray()
  ]);
  const derived = deriveBalances({ transactions, payments });
  // A payment row undone by an income_reversal (reversalOf is the payment's id) no longer counts.
  const reversedPaymentIds = new Set(transactions
    .filter((record) => record.type === "income_reversal" && record.reversalOf)
    .map((record) => record.reversalOf));
  const savedDebts = [];
  for (const debt of debts) {
    const balancePesewas = derived.byDebt.get(debt.id) ?? 0;
    if (balancePesewas < 0) throw new RangeError(`Debt ${debt.id} would be paid more than it owes.`);
    const changes = {
      amountPesewas: balancePesewas,
      status: balancePesewas > 0 ? "unpaid" : "paid",
      // Plan counts, carry and next due date (derivePlanProgress): the same on every phone.
      ...derivePlanProgress({
        debt,
        balancePesewas,
        paidPesewas: derived.paidByDebt.get(debt.id) ?? 0,
        payments,
        reversedPaymentIds
      })
    };
    const changed = Object.fromEntries(Object.entries(changes).filter(([field, value]) => debt[field] !== value));
    // cache: worked out from the events, so updatedAt stays.
    if (Object.keys(changed).length) await writeCache(database.debts, debt.id, changed);
    savedDebts.push({ ...debt, ...changes });
  }
  const totalDebtPesewas = derived.totalPesewas;
  if (totalDebtPesewas < 0) throw new RangeError("The customer would be paid more than they owe.");
  if (customer.totalDebtPesewas !== totalDebtPesewas) {
    await writeCache(database.customers, customer.id, { totalDebtPesewas });
  }
  return { customer: { ...customer, totalDebtPesewas }, debts: savedDebts };
}
